/**
 * 集計（summary）: 条件に合う行を、言語ごと・区切りの欄の値ごとに数え、条件ごとの数も出す。CSV / TSV への書き出しも行う。
 * 行の選び方は rows / query と同じ（RowFilter を prepareFilter と matchEntries に通す）。集計の画面、プロジェクトのお気に入り、
 * コマンドラインの query --count が使う。
 */
import { SUMMARY_BASE_COLUMNS, cellValueText, evalCalc, formatCalcValue, parseCalc, parseSummaryDef, resolveCalcName, stableStringify } from "@loc-studio/core";
import type { CalcNode, CalcScope } from "@loc-studio/core";
import type { LanguageDef, SummaryDef } from "@loc-studio/sdk";
import { ApiError } from "./api-types.js";
import type { ExportQueryResponse, ExportSummaryRequest, SummaryTableColumn, SummaryRequest, SummaryResponse, SummaryTableRow } from "./api-types.js";
import type { WsContext } from "./context.js";
import { errorText } from "./context.js";
import type { DocState } from "./documents.js";
import { compileQuery, emptyNeeds, mergeNeeds, readFacts, resolveGroupField } from "./query.js";
import type { CompiledQuery } from "./query.js";
import { groupLabel, groupOrder, isEmptyGroupValue, targetResources, toDelimited, volumeOf } from "./query-api.js";
import { matchEntries, prepareFilter, requireLanguages } from "./rows.js";
import type { PreparedFilter } from "./rows.js";

type GroupField = ReturnType<typeof resolveGroupField>;

/** 組み込みの欄の、表の見出し。 */
const BUILTIN_LABELS: Record<string, string> = { key: "キー", resource: "リソース", issues: "検証の問題", issueCode: "問題の種類", stale: "要確認", unsaved: "未保存" };

/** 1 回の集計の単位。言語ごとの集計では言語ごとに 1 つ、そうでなければ全体で 1 つ。 */
interface Pass {
  language?: LanguageDef;
  filter: PreparedFilter;
  groupFields: GroupField[];
  counts: CompiledQuery[];
  needs: ReturnType<typeof emptyNeeds>;
}

interface Bucket {
  values: unknown[];
  rows: number;
  characters: number;
  words: number;
  counts: number[];
}

const emptyBucket = (values: unknown[], counts: number): Bucket => ({ values, rows: 0, characters: 0, words: 0, counts: Array.from({ length: counts }, () => 0) });

function addBucket(into: Bucket, from: Bucket): void {
  into.rows += from.rows;
  into.characters += from.characters;
  into.words += from.words;
  from.counts.forEach((n, j) => (into.counts[j]! += n));
}

/**
 * 計算列の値を出す関数を作る。式は、定義の確認（parseSummaryDef）を通っている。
 * 戻り値の関数は、その行、先頭の列の値が同じ行を合わせた小計、合計の行から、計算列ごとの値（値なしは null）を返す。
 */
function calcEvaluator(def: SummaryDef): (row: Bucket, subtotal: Bucket, total: Bucket) => (number | null)[] {
  const nodes = (def.calcs ?? []).map((c): CalcNode => {
    const parsed = parseCalc(c.expr);
    if ("problem" in parsed) throw new ApiError("invalid", `calcs（${c.label}）: ${parsed.problem}`);
    return parsed.node;
  });
  return (row, subtotal, total) => {
    const read = (name: string, scope: CalcScope): number | null => {
      const target = resolveCalcName(name, def);
      if (!target) return null;
      if (target.kind === "calc") return evalCalc(nodes[target.index]!, read, scope);
      const bucket = scope === "total" ? total : scope === "subtotal" ? subtotal : row;
      return target.kind === "count" ? (bucket.counts[target.index] ?? null) : bucket[target.id];
    };
    return nodes.map((node) => evalCalc(node, read));
  };
}

/** 要求の集計の定義（perLanguage、groupBy、counts、calcs）の形を確かめる。 */
function definitionOf(req: SummaryRequest): SummaryDef {
  const parsed = parseSummaryDef(
    {
      ...(req.perLanguage !== undefined ? { perLanguage: req.perLanguage } : {}),
      ...(req.groupBy !== undefined ? { groupBy: req.groupBy } : {}),
      ...(req.counts !== undefined ? { counts: req.counts } : {}),
      ...(req.calcs !== undefined ? { calcs: req.calcs } : {}),
    },
    "summary",
  );
  if ("problem" in parsed) throw new ApiError("invalid", parsed.problem);
  return parsed.summary;
}

function preparePass(ctx: WsContext, req: SummaryRequest, def: SummaryDef, targets: LanguageDef[], language: LanguageDef | undefined): Pass {
  const needs = emptyNeeds();
  const groupFields = (def.groupBy ?? []).map((raw) => resolveGroupField(ctx, raw, targets, needs, "groupBy", language !== undefined));
  const counts = (def.counts ?? []).map((c, i) => {
    let compiled: CompiledQuery | undefined;
    try {
      compiled = compileQuery(ctx, c.where, targets);
    } catch (err) {
      // どの条件の誤りかが分かるよう、見出しを添える。
      if (err instanceof ApiError) throw new ApiError(err.code, `counts[${i}]（${c.label}）: ${err.message}`);
      throw err;
    }
    if (!compiled) throw new ApiError("invalid", `counts[${i}]（${c.label}）の where が空です。条件式を指定してください。`);
    mergeNeeds(needs, compiled.needs);
    return compiled;
  });
  return { ...(language ? { language } : {}), filter: prepareFilter(ctx, req, targets), groupFields, counts, needs };
}

/** 区切りの欄の、表の見出し（列の表示名。言語を名指しした欄は、言語の表示名を添える）。 */
function groupColumnLabel(ctx: WsContext, field: GroupField): string {
  const name = field.raw.split("@")[0]!;
  const base =
    field.kind === "column"
      ? (field.column?.label ?? field.column?.id ?? field.raw)
      : field.kind === "filter"
        ? (ctx.project.rowFilters().find((f) => f.id === name)?.label ?? name)
        : (BUILTIN_LABELS[field.kind] ?? field.raw);
  // 言語ごとの集計では、言語は先頭の列に出るので、見出しには添えない。
  return field.language && field.raw.includes("@") ? `${base}（${field.language.label}）` : base;
}

/** 集計の要求の形と、条件式、区切りの欄を確かめて、言語ごと（または全体で 1 つ）の集計の単位にする。リソースは読まない。 */
function prepare(ctx: WsContext, req: SummaryRequest): { def: SummaryDef; passes: Pass[] } {
  if (typeof req !== "object" || req === null) throw new ApiError("invalid", "summary の引数がありません。");
  const languages = requireLanguages(ctx, req.languages);
  const def = definitionOf(req);
  // 書き方の誤りは、リソースを読む前に、すべての言語について断る。
  const passes = def.perLanguage === true ? languages.map((l) => preparePass(ctx, req, def, [l], l)) : [preparePass(ctx, req, def, languages, undefined)];
  return { def, passes };
}

/** 集計の定義が使えるかを確かめる（設定の favorites の確認に使う）。使えなければ、理由を付けて投げる。 */
export function checkSummary(ctx: WsContext, req: SummaryRequest): void {
  prepare(ctx, req);
}

async function run(ctx: WsContext, req: SummaryRequest): Promise<SummaryResponse> {
  const { def, passes } = prepare(ctx, req);
  const perLanguage = def.perLanguage === true;
  const resources = await targetResources(ctx, req.resourceIds);
  const sourceLanguage = ctx.project.languages.find((l) => l.basedOn === undefined);
  const countLabels = (def.counts ?? []).map((c) => c.label);
  const calcs = def.calcs ?? [];
  const evaluate = calcEvaluator(def);

  const first = passes[0];
  const columns: SummaryTableColumn[] = [
    ...(perLanguage ? [{ kind: "language" as const, id: "language", label: "言語" }] : []),
    ...(first ? first.groupFields.map((f) => ({ kind: "group" as const, id: f.raw, label: groupColumnLabel(ctx, f) })) : []),
    ...SUMMARY_BASE_COLUMNS.map((b) => ({ kind: b.id, id: b.id, label: b.label })),
    ...countLabels.map((label) => ({ kind: "count" as const, id: label, label })),
    ...calcs.map((c) => ({ kind: "calc" as const, id: c.label, label: c.label, format: c.format ?? ("number" as const) })),
  ];

  const unreadable = new Map<string, { resourceId: string; path: string; error: string }>();
  // 表の行になる組（言語と区切りの値ごと）。計算列は、すべての行を数え終えてから計算する（小計と合計を使うため）。
  const lines: { lead: unknown[]; leadLabels: string[]; bucket: Bucket }[] = [];
  const total = emptyBucket([], countLabels.length);

  for (const pass of passes) {
    const buckets = new Map<string, Bucket>();
    const bucketOf = (values: unknown[]): Bucket => {
      const key = stableStringify(values);
      let b = buckets.get(key);
      if (!b) buckets.set(key, (b = emptyBucket(values, countLabels.length)));
      return b;
    };
    // 区切りがないときは、合う行が 0 でも 1 行出す（言語ごとの集計で、行のない言語が消えないように）。
    if (pass.groupFields.length === 0) bucketOf([]);

    for (const resource of resources) {
      if (unreadable.has(resource.id)) continue;
      let doc: DocState;
      try {
        doc = await ctx.docs.get(resource.id);
      } catch (err) {
        // 読めないリソースがあっても、ほかのリソースは続ける（どれが読めなかったかは返す）。
        unreadable.set(resource.id, { resourceId: resource.id, path: resource.path, error: errorText(err) });
        continue;
      }
      const entries = await matchEntries(ctx, doc, pass.filter);
      if (entries.length === 0) continue;
      const facts = await readFacts(ctx, doc, entries, pass.needs);
      facts.forEach((row, i) => {
        const volume = volumeOf(sourceLanguage ? (ctx.effectiveText(resource.id, entries[i]!, sourceLanguage.id) ?? "") : "");
        // 空の値（未設定、空文字）は、null の 1 つの組にまとめる。
        const bucket = bucketOf(
          pass.groupFields.map((f) => {
            const v = f.read(row);
            return isEmptyGroupValue(v) ? null : v;
          }),
        );
        bucket.rows++;
        bucket.characters += volume.characters;
        bucket.words += volume.words;
        pass.counts.forEach((c, j) => {
          if (c.test(row)) bucket.counts[j]!++;
        });
      });
    }

    const orders = pass.groupFields.map(groupOrder);
    const sorted = [...buckets.values()].sort((a, b) => {
      for (let i = 0; i < orders.length; i++) {
        const c = orders[i]!(a.values[i], b.values[i]);
        if (c !== 0) return c;
      }
      return 0;
    });
    for (const b of sorted) {
      lines.push({
        lead: [...(pass.language ? [pass.language.id] : []), ...b.values],
        leadLabels: [...(pass.language ? [pass.language.label] : []), ...b.values.map((v, i) => groupLabel(pass.groupFields[i]!, v))],
        bucket: b,
      });
      addBucket(total, b);
    }
  }

  // 小計: 先頭の列（言語か、1 つ目の区切り）の値が同じ行を合わせたもの。先頭の列がなければ、合計と同じ。
  const subtotals = new Map<string, Bucket>();
  for (const line of lines) {
    if (line.lead.length === 0) continue;
    const key = stableStringify(line.lead[0]);
    let s = subtotals.get(key);
    if (!s) subtotals.set(key, (s = emptyBucket([], countLabels.length)));
    addBucket(s, line.bucket);
  }
  const numbersOf = (b: Bucket, subtotal: Bucket): { values: (number | null)[]; labels: string[] } => {
    const base = [b.rows, b.characters, b.words, ...b.counts];
    const computed = evaluate(b, subtotal, total);
    return { values: [...base, ...computed], labels: [...base.map(String), ...computed.map((v, i) => formatCalcValue(v, calcs[i]!))] };
  };
  const rows: SummaryTableRow[] = lines.map((line) => {
    const numbers = numbersOf(line.bucket, line.lead.length === 0 ? total : subtotals.get(stableStringify(line.lead[0]))!);
    return { values: [...line.lead, ...numbers.values], labels: [...line.leadLabels, ...numbers.labels] };
  });

  const lead = columns.filter((c) => c.kind === "language" || c.kind === "group").length;
  const totals = numbersOf(total, total);
  return {
    columns,
    rows,
    total: { values: [...Array.from({ length: lead }, () => null), ...totals.values], labels: [...Array.from({ length: lead }, (_, i) => (i === 0 ? "合計" : "")), ...totals.labels] },
    resources: resources.length,
    unreadable: [...unreadable.values()],
  };
}

export async function summary(ctx: WsContext, req: SummaryRequest): Promise<SummaryResponse> {
  return run(ctx, req);
}

/**
 * 集計の表を、区切り文字の文字列にする。見出しは、言語（language）、区切りの欄、rows / characters / words、条件と計算列の見出し。合計の行は入れない。
 * 計算列は、画面と同じ桁の文字（百分率は "50.0%"）で出す。値なしは空。
 */
export async function exportSummary(ctx: WsContext, req: ExportSummaryRequest): Promise<ExportQueryResponse> {
  if (req?.format !== "csv" && req?.format !== "tsv") throw new ApiError("invalid", `format は "csv" か "tsv" にしてください（"${String(req?.format)}"）。`);
  const r = await run(ctx, req);
  const lines = r.rows.map((row) =>
    row.values.map((v, i) => (v === null || v === undefined ? "" : r.columns[i]?.kind === "calc" ? (row.labels[i] ?? "") : Array.isArray(v) ? v.join(" ") : cellValueText(v))),
  );
  return { text: toDelimited([r.columns.map((c) => c.id), ...lines], req.format === "csv" ? "," : "\t"), rows: lines.length, truncated: false };
}
