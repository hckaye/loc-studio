/**
 * 集計の計算列（SummaryDef の calcs）の計算式。行数、原文の量、数える条件の数から、率や差を計算する。
 *
 * 書き方:
 * - 数（12、0.5）
 * - 列の名前: rows（行数）、characters（原文の文字数）、words（原文の語数）、数える条件と計算列の見出し。
 *   空白や記号（+ - * / かっこ、カンマ）を含む見出しは "…" で囲む
 * - + - * / とかっこ（× と ÷ も使える）
 * - total(式): 合計の行での値。subtotal(式): 先頭の列（言語か、1 つ目の区切り）の値が同じ行を合わせた値
 *
 * 0 で割った結果と、それを使った計算の結果は「値なし」（null）になる。
 */
import type { SummaryCalc, SummaryDef } from "@loc-studio/sdk";

export type CalcScope = "row" | "subtotal" | "total";

export type CalcNode =
  | { type: "number"; value: number }
  | { type: "ref"; name: string }
  | { type: "neg"; arg: CalcNode }
  | { type: "binary"; op: "+" | "-" | "*" | "/"; left: CalcNode; right: CalcNode }
  | { type: "scope"; scope: "subtotal" | "total"; arg: CalcNode };

/** いつも使える列（行数と原文の量）。id は式に書く名前、label は表の見出し（見出しでも書ける）。 */
export const SUMMARY_BASE_COLUMNS = [
  { id: "rows", label: "行数" },
  { id: "characters", label: "原文の文字数" },
  { id: "words", label: "原文の語数" },
] as const;

export type SummaryBaseId = (typeof SUMMARY_BASE_COLUMNS)[number]["id"];

/** 式の中で、合計の行や小計を見る関数。 */
export const SUMMARY_CALC_FUNCTIONS = [
  { name: "total", label: "合計の行での値" },
  { name: "subtotal", label: "先頭の列の値が同じ行を合わせた値" },
] as const;

export const MAX_SUMMARY_CALCS = 30;
const MAX_EXPR_LENGTH = 500;
const MAX_DEPTH = 40;
/** 小数点以下の桁数の上限。 */
export const MAX_CALC_DIGITS = 6;

type Token = { kind: "number"; value: number; at: number } | { kind: "name"; text: string; quoted: boolean; at: number } | { kind: "op"; text: "+" | "-" | "*" | "/" | "(" | ")" | ","; at: number };

const OP_ALIASES: Record<string, "*" | "/"> = { "×": "*", "÷": "/" };
const DELIMITER = /[\s+\-*/(),"×÷]/;

class CalcError extends Error {}

function tokenize(expr: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < expr.length) {
    const ch = expr[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const at = i;
    if ("+-*/(),".includes(ch)) {
      i++;
      out.push({ kind: "op", text: ch as "+", at });
    } else if (OP_ALIASES[ch] !== undefined) {
      i++;
      out.push({ kind: "op", text: OP_ALIASES[ch]!, at });
    } else if (ch === '"') {
      i++;
      let text = "";
      for (;;) {
        if (i >= expr.length) throw new CalcError(`${at + 1} 文字目の " が閉じていません。`);
        const c = expr[i]!;
        if (c === '"') break;
        if (c === "\\" && i + 1 < expr.length) {
          text += expr[i + 1]!;
          i += 2;
        } else {
          text += c;
          i++;
        }
      }
      i++;
      if (text === "") throw new CalcError(`${at + 1} 文字目の "" は空です。列の名前を書いてください。`);
      out.push({ kind: "name", text, quoted: true, at });
    } else {
      while (i < expr.length && !DELIMITER.test(expr[i]!)) i++;
      const text = expr.slice(at, i);
      if (/^\d+(\.\d+)?$/.test(text)) out.push({ kind: "number", value: Number(text), at });
      else out.push({ kind: "name", text, quoted: false, at });
    }
  }
  return out;
}

const describe = (t: Token | undefined): string => (t === undefined ? "式の終わり" : t.kind === "number" ? String(t.value) : t.kind === "name" ? `"${t.text}"` : `"${t.text}"`);

/** 計算式を解釈する。誤りがあれば、その説明を返す。 */
export function parseCalc(expr: string): { node: CalcNode } | { problem: string } {
  if (expr.trim() === "") return { problem: "計算式が空です。" };
  if (expr.length > MAX_EXPR_LENGTH) return { problem: `計算式は ${MAX_EXPR_LENGTH} 文字までにしてください。` };
  try {
    const tokens = tokenize(expr);
    let pos = 0;
    const peek = (): Token | undefined => tokens[pos];
    const isOp = (t: Token | undefined, text: string): boolean => t?.kind === "op" && t.text === text;
    const where = (t: Token | undefined): string => (t === undefined ? "式の終わり" : `${t.at + 1} 文字目`);

    const primary = (depth: number): CalcNode => {
      if (depth > MAX_DEPTH) throw new CalcError("かっこの入れ子が深すぎます。");
      const t = peek();
      if (t === undefined) throw new CalcError("式が途中で終わっています。数か、列の名前を続けてください。");
      if (t.kind === "number") {
        pos++;
        return { type: "number", value: t.value };
      }
      if (t.kind === "name") {
        pos++;
        const fn = !t.quoted && isOp(peek(), "(") ? SUMMARY_CALC_FUNCTIONS.find((f) => f.name === t.text.toLowerCase()) : undefined;
        if (fn) {
          pos++;
          const arg = sum(depth + 1);
          if (!isOp(peek(), ")")) throw new CalcError(`${where(peek())}: ${fn.name}( を閉じる ")" がありません。`);
          pos++;
          return { type: "scope", scope: fn.name, arg };
        }
        if (!t.quoted && isOp(peek(), "(")) throw new CalcError(`${t.at + 1} 文字目: "${t.text}" は関数ではありません（使える関数: ${SUMMARY_CALC_FUNCTIONS.map((f) => f.name).join(", ")}）。`);
        return { type: "ref", name: t.text };
      }
      if (t.text === "(") {
        pos++;
        const inner = sum(depth + 1);
        if (!isOp(peek(), ")")) throw new CalcError(`${where(peek())}: ${t.at + 1} 文字目の "(" を閉じる ")" がありません。`);
        pos++;
        return inner;
      }
      if (t.text === "-") {
        pos++;
        return { type: "neg", arg: primary(depth + 1) };
      }
      throw new CalcError(`${t.at + 1} 文字目: ${describe(t)} の位置には、数か、列の名前を書いてください。`);
    };
    const product = (depth: number): CalcNode => {
      let left = primary(depth);
      for (;;) {
        const t = peek();
        if (!isOp(t, "*") && !isOp(t, "/")) return left;
        pos++;
        left = { type: "binary", op: (t as { text: "*" | "/" }).text, left, right: primary(depth) };
      }
    };
    const sum = (depth: number): CalcNode => {
      let left = product(depth);
      for (;;) {
        const t = peek();
        if (!isOp(t, "+") && !isOp(t, "-")) return left;
        pos++;
        left = { type: "binary", op: (t as { text: "+" | "-" }).text, left, right: product(depth) };
      }
    };

    const node = sum(0);
    const rest = peek();
    if (rest !== undefined) throw new CalcError(`${rest.at + 1} 文字目: ${describe(rest)} の前に、演算子（+ - * /）が必要です。`);
    return { node };
  } catch (err) {
    if (err instanceof CalcError) return { problem: err.message };
    throw err;
  }
}

/** 式が参照している列の名前（重なりは除く）。 */
export function calcRefs(node: CalcNode): string[] {
  const out = new Set<string>();
  const walk = (n: CalcNode): void => {
    if (n.type === "ref") out.add(n.name);
    else if (n.type === "neg" || n.type === "scope") walk(n.arg);
    else if (n.type === "binary") {
      walk(n.left);
      walk(n.right);
    }
  };
  walk(node);
  return [...out];
}

const WIDER: Record<CalcScope, number> = { row: 0, subtotal: 1, total: 2 };

/**
 * 式を計算する。read は、列の名前と、どの範囲の値か（その行、小計、合計）から、値を返す。
 * 0 で割ったとき、参照した値がないとき、結果が有限でないときは null。
 */
export function evalCalc(node: CalcNode, read: (name: string, scope: CalcScope) => number | null, scope: CalcScope = "row"): number | null {
  const run = (n: CalcNode, s: CalcScope): number | null => {
    if (n.type === "number") return n.value;
    if (n.type === "ref") return read(n.name, s);
    if (n.type === "neg") {
      const v = run(n.arg, s);
      return v === null ? null : -v;
    }
    // 広い範囲の中に書いた狭い範囲は、広いほうのまま（total(subtotal(x)) は total(x)）。
    if (n.type === "scope") return run(n.arg, WIDER[n.scope] > WIDER[s] ? n.scope : s);
    const l = run(n.left, s);
    const r = run(n.right, s);
    if (l === null || r === null) return null;
    if (n.op === "/" && r === 0) return null;
    const v = n.op === "+" ? l + r : n.op === "-" ? l - r : n.op === "*" ? l * r : l / r;
    return Number.isFinite(v) ? v : null;
  };
  return run(node, scope);
}

export type CalcTarget = { kind: "base"; id: SummaryBaseId } | { kind: "count"; index: number } | { kind: "calc"; index: number };

/**
 * 式に書いた名前が、どの列かを決める。数える条件の見出し、計算列の見出し、いつも使える列の名前（rows など）、その見出し（行数 など）の順に探す。
 */
export function resolveCalcName(name: string, def: Pick<SummaryDef, "counts" | "calcs">): CalcTarget | undefined {
  const count = (def.counts ?? []).findIndex((c) => c.label === name);
  if (count >= 0) return { kind: "count", index: count };
  const calc = (def.calcs ?? []).findIndex((c) => c.label === name);
  if (calc >= 0) return { kind: "calc", index: calc };
  const base = SUMMARY_BASE_COLUMNS.find((b) => b.id === name.toLowerCase()) ?? SUMMARY_BASE_COLUMNS.find((b) => b.label === name);
  return base ? { kind: "base", id: base.id } : undefined;
}

/** 式に書ける形の名前にする（空白や記号を含む名前、数に見える名前、関数と同じ名前は "…" で囲む）。 */
export function quoteCalcName(name: string): string {
  const plain = name !== "" && !DELIMITER.test(name) && !/^\d+(\.\d+)?$/.test(name) && !name.includes("\\") && !SUMMARY_CALC_FUNCTIONS.some((f) => f.name === name.toLowerCase());
  return plain ? name : `"${name.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** 計算の結果を、表に出す文字にする。値なしは "-"。百分率は既定で小数 1 桁、数は既定で小数 2 桁まで（末尾の 0 は出さない）。 */
export function formatCalcValue(value: number | null, calc: Pick<SummaryCalc, "format" | "digits">): string {
  if (value === null) return "-";
  const fixed = (v: number, digits: number): string => {
    const text = v.toFixed(digits);
    // 丸めて 0 になった負の数を "-0" にしない。
    return Number(text) === 0 ? (0).toFixed(digits) : text;
  };
  if (calc.format === "percent") return `${fixed(value * 100, calc.digits ?? 1)}%`;
  return calc.digits !== undefined ? fixed(value, calc.digits) : String(Number(fixed(value, 2)));
}

/**
 * 計算列の定義の形と式を確かめる。誤りがあれば、その説明を返す。
 * counts は、同じ定義の数える条件（見出しの重なりと、式の中の名前を確かめるのに使う）。where は、誤りの文に出す場所。
 */
export function parseSummaryCalcs(value: unknown, counts: { label: string }[], where: string): { calcs: SummaryCalc[] } | { problem: string } {
  const form = '{ "label": "見出し", "expr": "計算式", "format": "percent" }';
  if (!Array.isArray(value)) return { problem: `${where} の calcs は ${form} の配列にしてください。` };
  if (value.length > MAX_SUMMARY_CALCS) return { problem: `${where} の calcs は ${MAX_SUMMARY_CALCS} 個までにしてください。` };
  const calcs: SummaryCalc[] = [];
  const nodes: CalcNode[] = [];
  for (const [i, item] of value.entries()) {
    const at = `${where} の calcs[${i}]`;
    if (item === null || typeof item !== "object" || Array.isArray(item)) return { problem: `${at} は ${form} の形にしてください。` };
    const { label: rawLabel, expr, format, digits } = item as Record<string, unknown>;
    if (typeof rawLabel !== "string" || rawLabel.trim() === "" || typeof expr !== "string" || expr.trim() === "") {
      return { problem: `${at} は ${form} の形にしてください（label と expr は空にできません）。` };
    }
    const label = rawLabel.trim();
    if (counts.some((c) => c.label === label) || calcs.some((c) => c.label === label)) {
      return { problem: `${where} の calcs に、ほかの列と同じ見出し "${label}" があります（見出しは、表の列の名前になります）。` };
    }
    if (format !== undefined && format !== "number" && format !== "percent") return { problem: `${at}（${label}）の format は "number" か "percent" にしてください（${JSON.stringify(format)}）。` };
    if (digits !== undefined && (typeof digits !== "number" || !Number.isInteger(digits) || digits < 0 || digits > MAX_CALC_DIGITS)) {
      return { problem: `${at}（${label}）の digits は 0 以上 ${MAX_CALC_DIGITS} 以下の整数にしてください（${JSON.stringify(digits)}）。` };
    }
    const parsed = parseCalc(expr);
    if ("problem" in parsed) return { problem: `${at}（${label}）の式 ${JSON.stringify(expr)} に誤りがあります。${parsed.problem}` };
    nodes.push(parsed.node);
    calcs.push({ label, expr, ...(format === "percent" ? { format: "percent" as const } : {}), ...(digits !== undefined ? { digits: digits as number } : {}) });
  }
  // 式の中の名前が、列の名前であること。
  const def = { counts: counts.map((c) => ({ label: c.label, where: "" })), calcs };
  const usable = [...SUMMARY_BASE_COLUMNS.map((b) => b.id), ...counts.map((c) => quoteCalcName(c.label)), ...calcs.map((c) => quoteCalcName(c.label))];
  for (const [i, node] of nodes.entries()) {
    const unknown = calcRefs(node).find((name) => resolveCalcName(name, def) === undefined);
    if (unknown !== undefined) {
      return { problem: `${where} の calcs[${i}]（${calcs[i]!.label}）の式にある "${unknown}" は、列の名前ではありません（使える名前: ${usable.filter((n) => n !== quoteCalcName(calcs[i]!.label)).join(", ")}）。` };
    }
  }
  // 計算列どうしの参照が、輪になっていないこと。
  const state = new Map<number, "visiting" | "done">();
  const visit = (i: number, path: string[]): string | undefined => {
    if (state.get(i) === "done") return undefined;
    const trail = [...path, calcs[i]!.label];
    if (state.get(i) === "visiting") return trail.slice(trail.indexOf(calcs[i]!.label)).join(" → ");
    state.set(i, "visiting");
    for (const name of calcRefs(nodes[i]!)) {
      const target = resolveCalcName(name, def);
      if (target?.kind !== "calc") continue;
      const loop = visit(target.index, trail);
      if (loop !== undefined) return loop;
    }
    state.set(i, "done");
    return undefined;
  };
  for (let i = 0; i < calcs.length; i++) {
    const loop = visit(i, []);
    if (loop !== undefined) return { problem: `${where} の calcs の計算列が、互いを参照して輪になっています（${loop}）。` };
  }
  return { calcs };
}
