/**
 * 本文のセルのバリデーション。結果は本文と基の本文が同じ間、ドキュメントごとに覚えておく。
 */
import { cellValueText, computedRowReader, runResourceValidators, runValidators, stableStringify, validatedMetaColumns } from "@loc-studio/core";
import type { ComputedRowReader, ValidationTarget } from "@loc-studio/core";
import type { CellValue, ColumnDef, EntryData, LanguageDef, LanguageId, RowReader, TextToken } from "@loc-studio/sdk";
import { ApiError } from "./api-types.js";
import type { IssueInfo } from "./api-types.js";
import type { WsContext } from "./context.js";
import { defaultValue, errorText, isFileColumn } from "./context.js";
import type { DocState } from "./documents.js";
import { cachedIssues, storeIssues } from "./documents.js";
import { loadSourceValues, rowCellKey } from "./cells.js";

export const issueKey = (key: string, language: string): string => `${key}\u0000${language}`;

/**
 * ファイルから読める値（本文とファイル内の列）と、計算列の値を返す RowReader。
 * 列ソースの列は、extra が返した値（なければ、列の既定値）。
 */
export function basicRowReader(ctx: WsContext, doc: DocState, data: EntryData, extra?: (columnId: string, language?: string) => unknown): ComputedRowReader {
  const rid = doc.resource.id;
  const plain: RowReader = {
    text: (language) => ctx.effectiveText(rid, data, language),
    get: (columnId, language) => {
      const column = ctx.column(columnId);
      if (column?.kind === "text") return language === undefined ? undefined : ctx.effectiveText(rid, data, language);
      if (column?.kind === "key") return data.key;
      if (!column || isFileColumn(column)) {
        return language === undefined ? data.meta?.[columnId] : data.languageMeta?.[language]?.[columnId];
      }
      const v = extra?.(columnId, language);
      return v === undefined ? defaultValue(column) : v;
    },
  };
  // 計算列は、読んだときにその場で計算する。
  return computedRowReader(plain, { column: (id) => ctx.column(id), language: (id) => ctx.language(id), entry: () => ctx.toEntry(doc, data) });
}

/**
 * 本文のセルの「基の値」の読み方。言語の basedOnColumn があればその列の値、なければ基にする言語の本文（未保存の編集を含む）。
 * 基にする列が列ソースの列なら、その値を、行をまとめて先に読む。
 */
export async function baseValueReader(
  ctx: WsContext,
  doc: DocState,
  entries: EntryData[],
  languages: LanguageDef[],
): Promise<{
  /** 基の言語と値。原文の言語と、基の値がない行では undefined。 */
  baseOf(data: EntryData, language: LanguageDef, row?: RowReader): { language: LanguageDef; value: string } | undefined;
  /** 同じ行の値を読む窓口（基にする列の、列ソースの値を含む）。 */
  rowOf(data: EntryData): RowReader;
}> {
  const rid = doc.resource.id;
  const columnOf = new Map<LanguageId, ColumnDef>();
  const specs = new Map<string, { column: ColumnDef; languages: Set<LanguageId | undefined> }>();
  for (const language of languages) {
    const column = language.basedOn !== undefined ? ctx.project.baseColumn(language) : undefined;
    if (!column) continue;
    columnOf.set(language.id, column);
    if (!ctx.columnSource(column)) continue;
    let s = specs.get(column.id);
    if (!s) specs.set(column.id, (s = { column, languages: new Set() }));
    s.languages.add(column.scope === "language" ? language.basedOn : undefined);
  }
  const values: Map<string, CellValue> =
    specs.size > 0 && entries.length > 0
      ? await loadSourceValues(ctx, rid, entries.map((e) => e.key), [...specs.values()].map((s) => ({ column: s.column, languages: [...s.languages] })))
      : new Map();
  const rowOf = (data: EntryData): RowReader =>
    basicRowReader(ctx, doc, data, (columnId, language) => {
      const column = ctx.column(columnId);
      return column ? values.get(rowCellKey(data.key, ctx.cellId(column, language)))?.value : undefined;
    });
  return {
    rowOf,
    baseOf(data, language, row) {
      const baseLang = language.basedOn !== undefined ? ctx.language(language.basedOn) : undefined;
      if (!baseLang) return undefined;
      const column = columnOf.get(language.id);
      if (!column) {
        const text = ctx.effectiveText(rid, data, baseLang.id);
        return text === undefined ? undefined : { language: baseLang, value: text };
      }
      const raw = (row ?? rowOf(data)).get(column.id, column.scope === "language" ? baseLang.id : undefined);
      return raw === undefined || raw === null ? undefined : { language: baseLang, value: cellValueText(raw) };
    },
  };
}

/**
 * そのリソースの本文を分ける関数と、使う用語集の中身の値（用語集を使う記法がなければ ""）。
 * 用語集を使う記法があるときだけ、用語集を用意する（作るには、すべてのリソースを読む）。
 */
export async function textTokenizer(ctx: WsContext, doc: DocState): Promise<{ tokenize: (text: string, language?: LanguageDef) => TextToken[]; glossary: string }> {
  if (!doc.tokenize.usesGlossary) return { tokenize: (text, language) => doc.tokenize(text, language ? { language } : undefined), glossary: "" };
  const glossary = await ctx.glossary();
  return { tokenize: (text, language) => doc.tokenize(text, language ? { language, glossary } : undefined), glossary: ctx.glossaryHash(glossary) };
}

/** 行のキー → セルの ID → 問題。 */
export type IssuesByEntry = Map<string, Map<string, IssueInfo[]>>;

const NO_ISSUES: IssuesByEntry = new Map();

/**
 * リソース全体を見るバリデータ（validateResource）の結果。リソース、未保存の編集、共有 DB、設定のどれかが
 * 変わるまで覚えておく。そういうバリデータを使っていなければ、何も読まずに空を返す。
 */
export async function resourceIssues(ctx: WsContext, doc: DocState): Promise<IssuesByEntry> {
  const validators = ctx.project.resolveValidators().filter((rv) => typeof rv.validator.validateResource === "function");
  if (validators.length === 0) return NO_ISSUES;
  const rid = doc.resource.id;
  const stamp = `${ctx.drafts.version(rid)}:${await ctx.shared.changeSeq()}:${ctx.sourceSeq}:${ctx.configGen}`;
  if (doc.resourceIssues?.stamp === stamp) return doc.resourceIssues.byEntry;
  const byEntry: IssuesByEntry = new Map();
  try {
    const rows = await ctx.project.host.project.rows(rid);
    const { issues, problems } = await runResourceValidators({ resource: doc.resource, rows, languages: ctx.project.languages, columns: ctx.columns() }, validators);
    for (const p of problems) ctx.warn(p);
    for (const { key, columnId, language, ...issue } of issues) {
      const column = ctx.column(columnId);
      if (!column) continue;
      let cells = byEntry.get(key);
      if (!cells) byEntry.set(key, (cells = new Map()));
      const cellId = ctx.cellId(column, language);
      const list = cells.get(cellId);
      if (list) list.push(toIssueInfo(issue));
      else cells.set(cellId, [toIssueInfo(issue)]);
    }
  } catch (err) {
    ctx.warn(`リソース ${doc.resource.path} の全体の検証に失敗しました: ${errorText(err)}`);
  }
  doc.resourceIssues = { stamp, byEntry };
  return byEntry;
}

/** 本文以外の列のうち、検証の結果が付きうる列（セルごとのバリデータが名指しした列と、リソース全体の検証で問題が出た列）。 */
export async function validatedColumns(ctx: WsContext, doc: DocState): Promise<ColumnDef[]> {
  const named = validatedMetaColumns(ctx.columns(), ctx.project.resolveValidators());
  const fromResource = new Set<string>();
  for (const cells of (await resourceIssues(ctx, doc)).values()) {
    for (const cellId of cells.keys()) fromResource.add(ctx.parseCellId(cellId).column.id);
  }
  const ids = new Set(named.map((c) => c.id));
  return ctx.columns().filter((c) => c.kind !== "text" && (ids.has(c.id) || fromResource.has(c.id)));
}

/**
 * 本文以外の列のセルを確かめる。valueOf はセルのいまの値（列ソースの値を含む）、rowOf は同じ行のほかの値を読む窓口。
 * 戻り値は「行のキー → セルの ID → 問題」。問題のないセルは入れない。
 */
export async function validateMetaCells(
  ctx: WsContext,
  doc: DocState,
  entries: EntryData[],
  languages: LanguageDef[],
  columns: ColumnDef[],
  valueOf: (data: EntryData, column: ColumnDef, language: LanguageId | undefined) => unknown,
  rowOf: (data: EntryData) => RowReader,
): Promise<IssuesByEntry> {
  const out: IssuesByEntry = new Map();
  if (columns.length === 0 || entries.length === 0) return out;
  const add = (key: string, cellId: string, issues: IssueInfo[]): void => {
    if (issues.length === 0) return;
    let cells = out.get(key);
    if (!cells) out.set(key, (cells = new Map()));
    cells.set(cellId, [...(cells.get(cellId) ?? []), ...issues]);
  };
  const validators = ctx.project.resolveValidators();
  const named = new Set(validatedMetaColumns(columns, validators).map((c) => c.id));
  const tk = await textTokenizer(ctx, doc);
  const pending: { key: string; cellId: string; cacheKey: string; value: string; target: ValidationTarget }[] = [];
  for (const data of entries) {
    let entry;
    let row: RowReader | undefined;
    for (const column of columns) {
      if (!named.has(column.id)) continue;
      const langs = column.scope === "entry" ? [undefined] : languages.filter((l) => ctx.applies(column, l.id));
      for (const language of langs) {
        const cellId = ctx.cellId(column, language?.id);
        const raw = valueOf(data, column, language?.id);
        // 値が同じ間は結果を使い回す（数値の 1 と文字列の "1" は別の値として扱う）。
        const value = stableStringify(raw);
        const cacheKey = `\u0001${data.key}\u0000${cellId}`;
        const cached = cachedIssues(doc, cacheKey, value, undefined, tk.glossary);
        if (cached) {
          add(data.key, cellId, cached);
          continue;
        }
        entry ??= ctx.toEntry(doc, data);
        row ??= rowOf(data);
        const target: ValidationTarget = { entry, column, value: cellValueText(raw), row };
        if (raw !== undefined && raw !== null) target.raw = raw;
        if (language) target.language = language;
        pending.push({ key: data.key, cellId, cacheKey, value, target });
      }
    }
  }
  if (pending.length > 0) {
    const results = await runValidators(pending.map((p) => p.target), validators, { tokenize: tk.tokenize });
    results.forEach((r, i) => {
      const p = pending[i]!;
      const issues = r.issues.map(toIssueInfo);
      storeIssues(doc, p.cacheKey, p.value, undefined, tk.glossary, issues);
      add(p.key, p.cellId, issues);
    });
  }
  // リソース全体の検証で見つかった、本文以外の列の問題。
  const wanted = new Set(columns.map((c) => c.id));
  const langIds = new Set(languages.map((l) => l.id));
  const fromResource = await resourceIssues(ctx, doc);
  if (fromResource.size > 0) {
    for (const data of entries) {
      for (const [cellId, issues] of fromResource.get(data.key) ?? []) {
        const { column, language } = ctx.parseCellId(cellId);
        if (!wanted.has(column.id) || (language && !langIds.has(language.id))) continue;
        add(data.key, cellId, issues);
      }
    }
  }
  return out;
}

/**
 * 行 × 言語の本文を確かめる。戻り値のキーは issueKey(key, language)。
 * 本文の列がその言語に出ない場合は含めない。リソース全体の検証で見つかった本文の問題も含む。
 */
export async function validateEntries(
  ctx: WsContext,
  doc: DocState,
  entries: EntryData[],
  languages: LanguageDef[],
): Promise<Map<string, IssueInfo[]>> {
  const out = new Map<string, IssueInfo[]>();
  const textCol = ctx.textColumn();
  if (!textCol) return out;
  const validators = ctx.project.resolveValidators();
  const rid = doc.resource.id;
  const langs = languages.filter((l) => ctx.applies(textCol, l.id));
  const pending: { k: string; value: string; base: string | undefined; target: ValidationTarget }[] = [];
  const tk = await textTokenizer(ctx, doc);
  const bases = await baseValueReader(ctx, doc, entries, langs);

  for (const data of entries) {
    let entry;
    let row: RowReader | undefined;
    for (const language of langs) {
      const k = issueKey(data.key, language.id);
      const value = ctx.effectiveText(rid, data, language.id) ?? "";
      const found = bases.baseOf(data, language);
      const baseLang = found?.language;
      const base = found?.value;
      const cached = cachedIssues(doc, k, value, base, tk.glossary);
      if (cached) {
        out.set(k, cached);
        continue;
      }
      if (validators.length === 0) {
        out.set(k, []);
        continue;
      }
      entry ??= ctx.toEntry(doc, data);
      row ??= bases.rowOf(data);
      const target: ValidationTarget = { entry, column: textCol, language, value, row };
      if (baseLang && base !== undefined) target.base = { language: baseLang, value: base };
      pending.push({ k, value, base, target });
    }
  }

  if (pending.length > 0) {
    const results = await runValidators(
      pending.map((p) => p.target),
      validators,
      { tokenize: tk.tokenize },
    );
    results.forEach((r, i) => {
      const p = pending[i]!;
      const issues: IssueInfo[] = r.issues.map(toIssueInfo);
      storeIssues(doc, p.k, p.value, p.base, tk.glossary, issues);
      out.set(p.k, issues);
    });
  }
  // リソース全体の検証で見つかった本文の問題を足す（セルごとの結果のキャッシュは書き換えない）。
  const fromResource = await resourceIssues(ctx, doc);
  if (fromResource.size > 0) {
    for (const data of entries) {
      const cells = fromResource.get(data.key);
      if (!cells) continue;
      for (const language of langs) {
        const extra = cells.get(ctx.cellId(textCol, language.id));
        if (!extra) continue;
        const k = issueKey(data.key, language.id);
        out.set(k, [...(out.get(k) ?? []), ...extra]);
      }
    }
  }
  return out;
}

/**
 * 保存せずに 1 つのセルの本文を確かめる（入力中の確認用）。
 * ドラフトにも、保存済みの本文の結果のキャッシュにも、履歴にも触らない。
 */
export async function validateText(
  ctx: WsContext,
  params: { resourceId: string; key: string; language: string; value: string },
): Promise<IssueInfo[]> {
  if (typeof params?.value !== "string") throw new ApiError("invalid", "本文（value）は文字列で指定してください。");
  const textCol = ctx.requireTextColumn();
  const language = ctx.language(params.language);
  if (!language) throw new ApiError("not-found", `言語 "${String(params.language)}" はプロジェクトにありません。`);
  if (!ctx.applies(textCol, language.id)) throw new ApiError("not-found", `本文の列は言語 "${language.id}" にはありません。`);
  const doc = await ctx.docs.get(params.resourceId);
  const data = ctx.entryOf(doc, params.key);
  const validators = ctx.project.resolveValidators();
  if (validators.length === 0) return [];
  const bases = await baseValueReader(ctx, doc, [data], [language]);
  const base = bases.rowOf(data);
  // 同じ行のほかの列からは、確かめている値が見えるようにする。
  const row: RowReader = {
    text: (l) => (l === language.id ? params.value : base.text(l)),
    get: (columnId, l) => (columnId === textCol.id && l === language.id ? params.value : base.get(columnId, l)),
  };
  const target: ValidationTarget = { entry: ctx.toEntry(doc, data), column: textCol, language, value: params.value, row };
  const found = bases.baseOf(data, language, base);
  if (found) target.base = found;
  const [result] = await runValidators([target], validators, { tokenize: (await textTokenizer(ctx, doc)).tokenize });
  return (result?.issues ?? []).map(toIssueInfo);
}

/** 1 回の tokens で受け付ける本文の数と、合計の文字数。 */
const MAX_TOKEN_TEXTS = 200;
const MAX_TOKEN_CHARS = 1_000_000;

/**
 * 本文を、そのリソースの記法でトークンに分ける（画面の色分けと、変数の差し込み用）。
 * language を渡すと、本文はその言語のものとして分ける（用語集の用語に term が付く）。
 */
export async function tokens(ctx: WsContext, params: { resourceId: string; texts: string[]; language?: LanguageId }): Promise<TextToken[][]> {
  const texts = params?.texts;
  if (!Array.isArray(texts) || texts.some((t) => typeof t !== "string")) throw new ApiError("invalid", "texts は文字列の配列で指定してください。");
  if (texts.length > MAX_TOKEN_TEXTS) throw new ApiError("invalid", `texts は ${MAX_TOKEN_TEXTS} 個までにしてください。`);
  if (texts.reduce((n, t) => n + t.length, 0) > MAX_TOKEN_CHARS) throw new ApiError("invalid", `texts は合わせて ${MAX_TOKEN_CHARS} 文字までにしてください。`);
  const language = params.language !== undefined ? ctx.requireLanguage(params.language) : undefined;
  const doc = await ctx.docs.get(params.resourceId);
  const { tokenize } = await textTokenizer(ctx, doc);
  return texts.map((t) => tokenize(t, language));
}

function toIssueInfo(iss: { validatorId: string; code: string; message: string; severity: IssueInfo["severity"]; range?: IssueInfo["range"]; fix?: IssueInfo["fix"] }): IssueInfo {
  const info: IssueInfo = { validatorId: iss.validatorId, code: iss.code, message: iss.message, severity: iss.severity };
  if (iss.range) info.range = iss.range;
  if (iss.fix) info.fix = iss.fix;
  return info;
}
