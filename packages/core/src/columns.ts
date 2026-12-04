import type {
  ColumnDef,
  ColumnSource,
  ColumnUse,
  ComputeContext,
  ComputedValue,
  Entry,
  LanguageDef,
  LanguageId,
  Options,
  ProjectConfig,
  RowReader,
  UseRef,
} from "@loc-studio/sdk";
import type { PluginRegistry } from "./registry.js";

/** 設定の `columns` を省略したときの列。 */
export const DEFAULT_COLUMNS: ColumnDef[] = [
  { id: "key", kind: "key", scope: "entry" },
  { id: "text", kind: "text", scope: "language" },
];

/** 値を列ソースから読まない列の種類。値はフォーマット、計算、アクション、生成器から来る。 */
const KINDS_WITHOUT_SOURCE = new Set<ColumnDef["kind"]>(["key", "text", "computed", "actions", "generated"]);

/** 予約された出所の名前。値はリソースの中にあり、フォーマット経由で読み書きする。 */
export const FILE_SOURCE = "file";

/**
 * 列の定義の深い複製。compute のような関数は structuredClone で複製できない（例外になる）ので、参照のまま残す。
 */
export function cloneColumn<T>(value: T): T {
  if (typeof value === "function" || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => cloneColumn(v)) as T;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) out[k] = cloneColumn(v);
  return out as T;
}

const isColumnUse = (item: ColumnDef | ColumnUse): item is ColumnUse =>
  typeof (item as ColumnUse).use === "string" && (item as Partial<ColumnDef>).kind === undefined;

const normalizeUse = (ref: UseRef): { use: string; options: Options } =>
  typeof ref === "string" ? { use: ref, options: {} } : { use: ref.use, options: ref.options ?? {} };

/**
 * 設定の `columns` を列の定義の並びにする。
 * 問題のある列は飛ばして警告にする（プロジェクトは開けるようにするため）。
 */
export function resolveColumns(config: ProjectConfig, registry: PluginRegistry): { columns: ColumnDef[]; warnings: string[] } {
  const warnings: string[] = [];
  if (config.columns === undefined) return { columns: DEFAULT_COLUMNS.map((c) => ({ ...c })), warnings };

  const merged: { column: ColumnDef; where: string }[] = [];
  config.columns.forEach((item, i) => {
    const where = `columns[${i}]`;
    if (typeof item !== "object" || item === null) {
      warnings.push(`設定の ${where} はオブジェクトにしてください。この列は表示しません。`);
      return;
    }
    let column: Partial<ColumnDef>;
    if (isColumnUse(item)) {
      const registered = registry.get("column", item.use);
      if (!registered) {
        const ids = registry.list("column").map((e) => `"${e.id}"`).join(", ") || "なし";
        warnings.push(`設定の ${where} の列 "${item.use}" は登録されていません（使える列: ${ids}）。この列は表示しません。`);
        return;
      }
      const { use: _use, ...overrides } = item;
      column = cloneColumn(registered);
      for (const [k, v] of Object.entries(overrides)) {
        if (v !== undefined) (column as Record<string, unknown>)[k] = cloneColumn(v);
      }
      column.id = item.id ?? registered.id;
    } else {
      column = { ...item };
    }
    const label = typeof column.id === "string" ? `${where}（"${column.id}"）` : where;
    if (typeof column.id !== "string" || column.id === "") {
      warnings.push(`設定の ${where} に id がありません。この列は表示しません。`);
      return;
    }
    if (typeof column.kind !== "string") {
      warnings.push(`設定の ${label} に kind がありません。この列は表示しません。`);
      return;
    }
    if (column.scope !== "entry" && column.scope !== "language") {
      warnings.push(`設定の ${label} の scope は "entry" か "language" にしてください。この列は表示しません。`);
      return;
    }
    merged.push({ column: column as ColumnDef, where: label });
  });

  const seen = new Set<string>();
  const unique: { column: ColumnDef; where: string }[] = [];
  for (const item of merged) {
    if (seen.has(item.column.id)) {
      warnings.push(`設定の ${item.where} の id は前の列と重なっています。前の列だけを使います。`);
      continue;
    }
    seen.add(item.column.id);
    unique.push(item);
  }

  const columns: ColumnDef[] = [];
  for (const { column, where } of unique) {
    if (column.kind === "review" && (column.of === undefined || column.of === column.id || !seen.has(column.of))) {
      warnings.push(
        `設定の ${where} はレビュー列ですが、of がほかの列を指していません（of: ${column.of === undefined ? "なし" : `"${column.of}"`}）。この列は表示しません。`,
      );
      continue;
    }
    if (column.kind === "computed" && typeof column.compute !== "function") {
      // 列は出すが値は空。関数は設定（JSON）に書けないので、プラグインが登録した列を use で選ぶ。
      warnings.push(`設定の ${where} は計算列（kind: "computed"）ですが、compute 関数がありません。プラグインが登録した計算列を use で選んでください。`);
    }
    if (column.renderer !== undefined && registry.get("renderer", column.renderer) === undefined) {
      const ids = registry.list("renderer").map((e) => `"${e.id}"`).join(", ") || "なし";
      warnings.push(`設定の ${where} の renderer "${column.renderer}" は登録されていません（使える renderer: ${ids}）。既定の見せ方で表示します。`);
    }
    if (column.open !== undefined) {
      const problem = openProblem(column, config, registry);
      if (problem !== undefined) {
        // 書き方の誤った open は使わず、列の種類ごとの既定の動きにする。
        warnings.push(`設定の ${where} の open は使えません: ${problem}。この列は、既定の動きにします。`);
        delete column.open;
      }
    }
    if (needsSource(column) && column.source !== undefined && lookupSource(column.source, config, registry) === undefined) {
      // 列は出すが、値は読み書きできない。
      warnings.push(`設定の ${where} の出所 "${column.source}" は、設定の sources にも登録された列ソースにもありません。`);
    }
    columns.push(column);
  }
  return { columns, warnings };
}

const needsSource = (column: ColumnDef): boolean => !KINDS_WITHOUT_SOURCE.has(column.kind) && column.source !== FILE_SOURCE;

const OPEN_MODES = ["edit", "view", "text", "expand", "none"] as const;

/** 列の open（セルを開いたときの動き）の書き方を確かめる。問題があれば理由を返す。 */
function openProblem(column: ColumnDef, config: ProjectConfig, registry: PluginRegistry): string | undefined {
  const open: unknown = column.open;
  const forms = `${OPEN_MODES.map((m) => `"${m}"`).join(" / ")} か、{ "action": "アクションの ID" }、{ "renderer": "独自描画の ID" }、{ "cards": [[カード, …], …] }`;
  if (typeof open === "string") {
    if (!(OPEN_MODES as readonly string[]).includes(open)) return `"${open}" という動きはありません（${forms} のどれかにしてください）`;
    if (open === "edit" && column.scope !== "language") return `"edit"（本文の編集画面）は、言語ごとの列（scope: "language"）にだけ使えます`;
    return undefined;
  }
  if (typeof open !== "object" || open === null || Array.isArray(open)) return `${forms} のどれかにしてください`;
  const { action, renderer, cards } = open as { action?: unknown; renderer?: unknown; cards?: unknown };
  if ([action, renderer, cards].filter((v) => v !== undefined).length !== 1) return `action、renderer、cards のどれか 1 つを書いてください`;
  if (cards !== undefined) return cardsProblem(cards, config, registry);
  if (action !== undefined) {
    if (typeof action !== "string" || action === "") return "action はアクションの ID（文字列）にしてください";
    const registered = registry.get("action", action);
    if (!registered) {
      const ids = registry.list("action").map((e) => `"${e.id}"`).join(", ") || "なし";
      return `アクション "${action}" は登録されていません（使えるアクション: ${ids}）`;
    }
    if (registered.target !== "cell" && registered.target !== "row") return `アクション "${action}" の対象（target: "${registered.target}"）は、セルにも行にも実行できません（"cell" か "row" のアクションにしてください）`;
    const configured = (config.actions ?? []).some((ref) => normalizeUse(ref).use === action);
    if (!configured) return `アクション "${action}" が設定の actions にありません（actions に足してください）`;
    return undefined;
  }
  if (typeof renderer !== "string" || renderer === "") return "renderer は独自描画の ID（文字列）にしてください";
  if (registry.get("renderer", renderer) === undefined) {
    const ids = registry.list("renderer").map((e) => `"${e.id}"`).join(", ") || "なし";
    return `独自描画 "${renderer}" は登録されていません（使える renderer: ${ids}）`;
  }
  return undefined;
}

/** 列の open の cards（カードを並べた画面）の書き方を確かめる。問題があれば理由を返す。 */
function cardsProblem(cards: unknown, config: ProjectConfig, registry: PluginRegistry): string | undefined {
  if (!Array.isArray(cards) || cards.length === 0) return "cards は、段の配列にしてください（段は、カードの配列。例: [[{ \"column\": \"text\" }]]）";
  // 設定の列の ID（use で選んで id を書かない列は、登録の ID）と、操作の列。
  const configured = config.columns ?? DEFAULT_COLUMNS;
  const idOf = (c: ColumnDef | { use: string; id?: string }): string => c.id ?? (c as { use: string }).use;
  const ids = new Set(configured.map(idOf));
  const isActions = (id: string): boolean => {
    const c = configured.find((x) => idOf(x) === id);
    if (!c) return false;
    const kind = "kind" in c ? c.kind : registry.get("column", (c as { use: string }).use)?.kind;
    return kind === "actions";
  };
  const languages = new Set((config.languages ?? []).map((l) => l.id));
  for (const [r, row] of cards.entries()) {
    const where = `cards の ${r + 1} 段目`;
    if (!Array.isArray(row) || row.length === 0) return `${where}は、カードの配列にしてください（1 枚以上）`;
    for (const [c, card] of row.entries()) {
      const at = `${where}の ${c + 1} 枚目`;
      if (typeof card !== "object" || card === null || Array.isArray(card)) return `${at}は、{ "column": "列の ID" } の形にしてください`;
      const { column, language, basedOn, label, renderer } = card as Record<string, unknown>;
      if (typeof column !== "string" || column === "") return `${at}の column は、列の ID（文字列）にしてください`;
      if (!ids.has(column)) return `${at}の列 "${column}" は、設定の columns にありません（使える列: ${[...ids].map((id) => `"${id}"`).join(", ")}）`;
      if (isActions(column)) return `${at}の列 "${column}" は操作の列（kind: "actions"）なので、カードにできません`;
      if (language !== undefined && (typeof language !== "string" || !languages.has(language))) {
        return `${at}の language ${JSON.stringify(language)} という言語はありません（使える言語: ${[...languages].map((id) => `"${id}"`).join(", ")}）`;
      }
      if (basedOn !== undefined && typeof basedOn !== "boolean") return `${at}の basedOn は true か false にしてください`;
      if (basedOn === true && language !== undefined) return `${at}に、language と basedOn の両方は書けません（どちらか 1 つ）`;
      if (label !== undefined && typeof label !== "string") return `${at}の label は文字列にしてください`;
      if (renderer !== undefined) {
        if (typeof renderer !== "string" || renderer === "") return `${at}の renderer は独自描画の ID（文字列）にしてください`;
        if (registry.get("renderer", renderer) === undefined) {
          const known = registry.list("renderer").map((e) => `"${e.id}"`).join(", ") || "なし";
          return `${at}の独自描画 "${renderer}" は登録されていません（使える renderer: ${known}）`;
        }
      }
    }
  }
  return undefined;
}

/**
 * 言語の「基にする列」（LanguageDef.basedOnColumn）を、列の定義に解決する。
 * 指定がない、本文の列を指している、basedOn がない場合は column が undefined（基の値は本文）。
 * 使えない指定は、本文を基の値にして、problem に理由を入れる。
 */
export function resolveBaseColumn(language: LanguageDef, columns: ColumnDef[]): { column?: ColumnDef; problem?: string } {
  const id: unknown = language.basedOnColumn;
  if (id === undefined) return {};
  const fallback = "基の値には、本文を使います。";
  if (typeof id !== "string" || id === "") return { problem: `言語 "${language.id}" の basedOnColumn は、列の ID（文字列）にしてください。${fallback}` };
  if (language.basedOn === undefined) return { problem: `言語 "${language.id}" には basedOn がないため、basedOnColumn "${id}" は使いません（basedOn に、基にする言語を書いてください）。` };
  const column = columns.find((c) => c.id === id);
  if (!column) {
    const ids = columns.filter((c) => c.kind !== "actions" && c.kind !== "generated").map((c) => `"${c.id}"`).join(", ") || "なし";
    return { problem: `言語 "${language.id}" の basedOnColumn "${id}" という列は、設定の columns にありません（使える列: ${ids}）。${fallback}` };
  }
  // アクション列は値を持たない。生成列の値は、行の値を読む窓口（RowReader）からは読めないので、検証の基の値にできない。
  if (column.kind === "actions" || column.kind === "generated") {
    return { problem: `言語 "${language.id}" の basedOnColumn "${id}" は${column.kind === "actions" ? "アクション列で、値を持ちません" : "生成列で、基の値には使えません"}。${fallback}` };
  }
  if (column.scope === "language" && !columnAppliesTo(column, language.basedOn)) {
    return { problem: `言語 "${language.id}" の basedOnColumn "${id}" は、基にする言語 "${language.basedOn}" にはない列です（列の languages を確かめてください）。${fallback}` };
  }
  if (column.kind === "text") return {};
  return { column };
}

/** 計算列の値を求める。compute が投げても例外にせず、error に理由を入れる。 */
export function computeColumnValue(column: ColumnDef, ctx: Omit<ComputeContext, "options">): ComputedValue {
  if (typeof column.compute !== "function") return { value: undefined };
  try {
    const r = column.compute({ ...ctx, options: column.options ?? {} });
    if (typeof r !== "object" || r === null) throw new Error("compute の戻り値が { value } の形ではありません。");
    return r.error !== undefined ? { value: r.value, error: String(r.error) } : { value: r.value };
  } catch (err) {
    return { value: undefined, error: `計算列 "${column.id}" の計算に失敗しました: ${err instanceof Error ? err.message : String(err)}` };
  }
}

export interface ComputedReaderDeps {
  column(id: string): ColumnDef | undefined;
  language(id: LanguageId): LanguageDef | undefined;
  /** その行の情報（計算列を読んだときにだけ呼ぶ）。 */
  entry(): Entry;
}

/** 計算列も読める RowReader。compute は、計算列のセルの値と、計算に失敗したときの理由を返す。 */
export interface ComputedRowReader extends RowReader {
  /** 計算列のセルを計算する。その言語にない列、計算の途中で自分自身を読んだ列は { value: undefined }。 */
  compute(column: ColumnDef, language?: LanguageId): ComputedValue;
}

/**
 * 計算列（kind: "computed"）も読める RowReader にする。計算列を読むと、その場で compute を呼ぶ。
 * 計算の途中で同じセルをもう一度読んだとき（列どうしが互いを読むとき）は、undefined を返して止める。
 */
export function computedRowReader(base: RowReader, deps: ComputedReaderDeps): ComputedRowReader {
  const running = new Set<string>();
  const reader: ComputedRowReader = {
    text: (language) => base.text(language),
    get(columnId, language) {
      const column = deps.column(columnId);
      if (column?.kind !== "computed") return base.get(columnId, language);
      return reader.compute(column, language).value;
    },
    compute(column, language) {
      const lang = column.scope === "language" ? language : undefined;
      if (column.scope === "language" && (lang === undefined || !columnAppliesTo(column, lang))) return { value: undefined };
      const languageDef = lang !== undefined ? deps.language(lang) : undefined;
      if (lang !== undefined && !languageDef) return { value: undefined };
      const k = `${column.id}\u0000${lang ?? ""}`;
      if (running.has(k)) return { value: undefined };
      running.add(k);
      try {
        const ctx: Omit<ComputeContext, "options"> = { entry: deps.entry(), row: reader };
        if (languageDef) {
          ctx.language = languageDef;
          ctx.text = base.text(languageDef.id) ?? "";
        }
        return computeColumnValue(column, ctx);
      } finally {
        running.delete(k);
      }
    },
  };
  return reader;
}

function lookupSource(
  name: string,
  config: ProjectConfig,
  registry: PluginRegistry,
): { source: ColumnSource; options: Options } | undefined {
  const named = config.sources?.[name];
  if (named !== undefined) {
    const ref = normalizeUse(named);
    const source = registry.get("source", ref.use);
    return source ? { source, options: ref.options } : undefined;
  }
  const source = registry.get("source", name);
  return source ? { source, options: {} } : undefined;
}

/** 列の出所を、列ソースの実装と渡す値に解決したもの。 */
export interface ResolvedColumnSource {
  source: ColumnSource;
  options: Options;
  /** 列の `source` に書かれた名前。 */
  name: string;
}

/**
 * 列の値を読み書きする列ソースを求める。
 * `source` は設定の `sources` の名前、なければ登録された列ソースの id として引く。
 * 列ソースを使わない列（本文、キー、出所 "file" など）と、見つからない場合は undefined。
 */
export function resolveColumnSource(
  column: ColumnDef,
  config: ProjectConfig,
  registry: PluginRegistry,
): ResolvedColumnSource | undefined {
  if (column.source === undefined || !needsSource(column)) return undefined;
  const found = lookupSource(column.source, config, registry);
  return found ? { ...found, name: column.source } : undefined;
}

/** その言語に出す列か。languages を省略した列は全言語に出す。 */
export function columnAppliesTo(column: ColumnDef, languageId: LanguageId): boolean {
  return column.languages === undefined || column.languages.includes(languageId);
}

/** 行に 1 つの列（共通グループ）と、言語ごとの列（言語グループ）に分ける。順番は保つ。 */
export function groupColumns(columns: ColumnDef[]): { common: ColumnDef[]; perLanguage: ColumnDef[] } {
  return {
    common: columns.filter((c) => c.scope === "entry"),
    perLanguage: columns.filter((c) => c.scope === "language"),
  };
}
