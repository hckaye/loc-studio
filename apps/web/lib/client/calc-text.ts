import type { SummaryCalc, SummaryDef } from "@loc-studio/sdk";
import type { SuggestResult, Suggestion } from "@/lib/client/query-text";

/*
 * 集計の計算列の式を、書き方を知らなくても作れるようにするための部品。
 * - 式に書ける列（行数、原文の量、数える条件、ほかの計算列）
 * - 式を手で書くときの補完
 * - 「率」「差」などの形から、列を選んで式を作る
 * 式を解釈して計算するのはサーバー（packages/core/src/summary-calc.ts）。ここは式を作るだけ。
 */

/** 式に書ける列。name は式に書く名前、label は表の見出し。 */
export interface CalcColumn {
  name: string;
  label: string;
  kind: "base" | "count" | "calc";
}

/** いつも使える列（サーバーの SUMMARY_BASE_COLUMNS と同じ）。 */
const BASE_COLUMNS: CalcColumn[] = [
  { name: "rows", label: "行数", kind: "base" },
  { name: "characters", label: "原文の文字数", kind: "base" },
  { name: "words", label: "原文の語数", kind: "base" },
];

const FUNCTIONS = [
  { name: "total", label: "合計の行での値" },
  { name: "subtotal", label: "先頭の列（言語など）が同じ行の小計での値" },
];

const DELIMITER = /[\s+\-*/(),"×÷]/;

/** 式に書ける形の名前にする（空白や記号を含む名前、数に見える名前、関数と同じ名前は "…" で囲む）。サーバーの quoteCalcName と同じ決まり。 */
export function quoteCalcName(name: string): string {
  const plain = name !== "" && !DELIMITER.test(name) && !/^\d+(\.\d+)?$/.test(name) && !name.includes("\\") && !FUNCTIONS.some((f) => f.name === name.toLowerCase());
  return plain ? name : `"${name.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * 式に書ける列の一覧。行数と原文の量、数える条件、計算列の順。except は、いま書いている計算列（自分自身は出さない）。
 * 数える条件や計算列が、いつも使える列と同じ名前のときは、数える条件や計算列が優先される（サーバーの探す順と同じ）。
 */
export function calcColumns(def: Pick<SummaryDef, "counts" | "calcs">, except?: number): CalcColumn[] {
  const own: CalcColumn[] = [
    ...(def.counts ?? []).map((c): CalcColumn => ({ name: c.label, label: c.label, kind: "count" })),
    ...(def.calcs ?? []).flatMap((c, i): CalcColumn[] => (i === except ? [] : [{ name: c.label, label: c.label, kind: "calc" }])),
  ];
  const taken = new Set(own.map((c) => c.name));
  return [...BASE_COLUMNS.filter((b) => !taken.has(b.name) && !taken.has(b.label)), ...own];
}

const KIND_LABELS: Record<CalcColumn["kind"], string> = { base: "", count: "数える条件", calc: "計算列" };

type Lexeme = { kind: "number" | "name" | "op"; text: string; start: number; end: number; open?: boolean };

/** 補完のための、ゆるい字句解析（閉じていない引用符も、1 つの名前として読む）。 */
function lex(text: string): Lexeme[] {
  const out: Lexeme[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const start = i;
    if ("+-*/(),×÷".includes(ch)) {
      i++;
      out.push({ kind: "op", text: ch, start, end: i });
    } else if (ch === '"') {
      i++;
      while (i < text.length && text[i] !== '"') i += text[i] === "\\" ? 2 : 1;
      const closed = i < text.length;
      i = Math.min(text.length, i + 1);
      out.push({ kind: "name", text: text.slice(start, i), start, end: i, open: !closed });
    } else {
      while (i < text.length && !DELIMITER.test(text[i]!)) i++;
      const word = text.slice(start, i);
      out.push({ kind: /^\d+(\.\d+)?$/.test(word) ? "number" : "name", text: word, start, end: i });
    }
  }
  return out;
}

const OPERATOR_ITEMS: Suggestion[] = [
  { label: "/", detail: "割る（率）", insert: "/ " },
  { label: "-", detail: "引く", insert: "- " },
  { label: "+", detail: "足す", insert: "+ " },
  { label: "*", detail: "掛ける", insert: "* " },
];

/**
 * カーソルの位置で入れられるものを返す。
 * 値を書く場所（式の先頭、演算子や "(" のあと）では列と関数、値のあとでは演算子（かっこが開いていれば ")" も）。
 */
export function suggestCalc(text: string, caret: number, columns: CalcColumn[]): SuggestResult {
  const before = text.slice(0, caret);
  const tokens = lex(before);
  const last = tokens[tokens.length - 1];
  // 入力の途中の名前（カーソルが語の終わりにある。閉じた引用符のあとは、書き終えた名前）。
  const typing = last && last.end === before.length && (last.kind === "number" || (last.kind === "name" && (!last.text.startsWith('"') || last.open === true))) ? last : undefined;
  const done = typing ? tokens.slice(0, -1) : tokens;
  const prev = done[done.length - 1];
  const from = typing ? typing.start : caret;
  const expectsValue = prev === undefined || (prev.kind === "op" && prev.text !== ")");
  const depth = done.reduce((n, t) => (t.kind !== "op" ? n : t.text === "(" ? n + 1 : t.text === ")" ? n - 1 : n), 0);

  const lower = (s: string): string => s.toLowerCase();
  const match = (items: Suggestion[], key: string): Suggestion[] => {
    const k = lower(key);
    if (k === "") return items;
    const starts = items.filter((i) => lower(i.label).startsWith(k) || lower(i.label).startsWith(`"${k}`));
    const includes = items.filter((i) => !starts.includes(i) && (lower(i.label).includes(k) || lower(i.detail ?? "").includes(k)));
    return [...starts, ...includes];
  };
  const result = (items: Suggestion[], passive = false): SuggestResult => ({ from, to: caret, items: items.slice(0, 40), ...(passive ? { passive: true } : {}) });

  if (expectsValue) {
    if (typing?.kind === "number") return result([]);
    const columnItems: Suggestion[] = columns.map((c) => {
      const name = quoteCalcName(c.name);
      const detail = c.kind === "base" ? c.label : KIND_LABELS[c.kind];
      return { label: name, detail, insert: `${name} ` };
    });
    const others: Suggestion[] = [...FUNCTIONS.map((f) => ({ label: `${f.name}(`, detail: f.label, insert: `${f.name}(` })), { label: "(", detail: "かっこ", insert: "(" }];
    // 引用符の途中では、引用符を除いた部分で探す。列は見出し（「行数」など）でも探せる。関数とかっこは、名前だけで探す（説明の文では探さない）。
    const key = (typing?.text ?? "").replace(/^"/, "");
    const byName = (items: Suggestion[]): Suggestion[] => [...items.filter((i) => lower(i.label).startsWith(lower(key))), ...items.filter((i) => !lower(i.label).startsWith(lower(key)) && lower(i.label).includes(lower(key)))];
    return result([...match(columnItems, key), ...(key === "" ? others : byName(others))]);
  }
  // 値のあと。書きかけの語があれば（演算子が抜けている）、候補を出さない。
  if (typing) return result([]);
  return result([...OPERATOR_ITEMS, ...(depth > 0 ? [{ label: ")", detail: "かっこを閉じる", insert: ") " }] : [])], true);
}

/** 列を選んで作れる計算の形。 */
export interface CalcTemplate {
  id: "ratio" | "shareOfTotal" | "shareOfSubtotal" | "difference" | "sum";
  label: string;
  description: string;
  /** B の列も選ぶか。 */
  needsB: boolean;
  format?: "percent";
}

export const CALC_TEMPLATES: CalcTemplate[] = [
  { id: "ratio", label: "率（A ÷ B）", description: "A が B に占める割合。例: 翻訳済みの数 ÷ 行数", needsB: true, format: "percent" },
  { id: "shareOfTotal", label: "全体に占める割合（A ÷ 合計の A）", description: "その行の A が、表全体の A に占める割合", needsB: false, format: "percent" },
  { id: "shareOfSubtotal", label: "小計に占める割合（A ÷ 小計の A）", description: "その行の A が、先頭の列（言語など）が同じ行の小計に占める割合", needsB: false, format: "percent" },
  { id: "difference", label: "差（A − B）", description: "A から B を引いた数。例: 行数 − 翻訳済みの数", needsB: true },
  { id: "sum", label: "合計（A ＋ B）", description: "A と B を足した数", needsB: true },
];

/** 選んだ形と列から、計算列を作る。見出しは、ほかの列（taken）と重ならないようにする。 */
export function calcFromTemplate(id: CalcTemplate["id"], a: CalcColumn, b: CalcColumn | undefined, taken: string[]): SummaryCalc {
  const template = CALC_TEMPLATES.find((t) => t.id === id)!;
  const A = quoteCalcName(a.name);
  const B = b ? quoteCalcName(b.name) : "";
  const made: Record<CalcTemplate["id"], { label: string; expr: string }> = {
    ratio: { label: `${a.label} ÷ ${b?.label ?? ""}`, expr: `${A} / ${B}` },
    shareOfTotal: { label: `${a.label}（全体比）`, expr: `${A} / total(${A})` },
    shareOfSubtotal: { label: `${a.label}（小計比）`, expr: `${A} / subtotal(${A})` },
    difference: { label: `${a.label} − ${b?.label ?? ""}`, expr: `${A} - ${B}` },
    sum: { label: `${a.label} ＋ ${b?.label ?? ""}`, expr: `${A} + ${B}` },
  };
  let label = made[id].label;
  for (let n = 2; taken.includes(label); n++) label = `${made[id].label} ${n}`;
  return { label, expr: made[id].expr, ...(template.format ? { format: template.format } : {}) };
}
