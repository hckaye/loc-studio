/**
 * 用語集。用語は、用語集のリソース（ResourceRef.glossary）の行と、用語の印の付いた行（EntryData.term）。
 * 用語の集め方と、本文の中の用語の探し方を、ここ 1 か所で決める（記法、生成器、サービス層、コマンドラインが同じものを使う）。
 */
import { createHash } from "node:crypto";
import type { EntryData, Glossary, GlossaryMatch, GlossaryProvider, GlossaryProviderContext, GlossaryTerm, LanguageId, ResourceRef } from "@loc-studio/sdk";
import { stableStringify } from "./validation.js";

/** その行が用語か（リソースが用語集か、フォーマットが term を付けた）。 */
export function isTermEntry(resource: ResourceRef, data: EntryData): boolean {
  return resource.glossary === true || data.term === true;
}

/**
 * 1 つのリソースの用語。textOf はその言語の本文（未保存の編集を含めるときに渡す。省略時はリソースの本文）。
 * 表記の前後の空白は除き、空の表記は入れない。どの言語の表記もない行は、用語にしない。
 */
export function termsOfResource(
  resource: ResourceRef,
  entries: EntryData[],
  languages: LanguageId[],
  textOf: (data: EntryData, language: LanguageId) => string | undefined = (data, language) => data.text[language],
): GlossaryTerm[] {
  const out: GlossaryTerm[] = [];
  for (const data of entries) {
    if (!isTermEntry(resource, data)) continue;
    const text: Partial<Record<LanguageId, string>> = {};
    for (const language of languages) {
      const v = textOf(data, language)?.trim();
      if (v) text[language] = v;
    }
    if (Object.keys(text).length > 0) out.push({ resourceId: resource.id, key: data.key, text });
  }
  return out;
}

/** 語の頭を確かめる文字（ラテン文字・ギリシャ文字・キリル文字・数字）。 */
const WORDISH = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}]/u;

interface Form {
  term: GlossaryTerm;
  /** 表記（UTF-16 の長さで照合する）。 */
  raw: string;
  lower: string;
  /** 語の頭でだけ見つける表記か。 */
  boundary: boolean;
}

/** 位置 i の直前の 1 文字（サロゲートペアは 1 文字として扱う）。 */
function charBefore(text: string, i: number): string {
  if (i <= 0) return "";
  const low = text.charCodeAt(i - 1);
  if (low >= 0xdc00 && low <= 0xdfff && i >= 2) {
    const high = text.charCodeAt(i - 2);
    if (high >= 0xd800 && high <= 0xdbff) return text.slice(i - 2, i);
  }
  return text.slice(i - 1, i);
}

const headOf = (s: string): string => s.charAt(0).toLowerCase().charAt(0);

/** 用語の一覧から用語集を作る。言語ごとの索引は、その言語で初めて探すときに作る。 */
export function createGlossary(terms: readonly GlossaryTerm[]): Glossary {
  const frozen = Object.freeze([...terms]);
  const indexes = new Map<LanguageId, Map<string, Form[]>>();
  const indexFor = (language: LanguageId): Map<string, Form[]> => {
    let index = indexes.get(language);
    if (index) return index;
    index = new Map();
    for (const term of frozen) {
      const raw = term.text[language];
      if (!raw) continue;
      const form: Form = { term, raw, lower: raw.toLowerCase(), boundary: WORDISH.test(Array.from(raw)[0] ?? "") };
      const head = headOf(raw);
      const list = index.get(head);
      if (list) list.push(form);
      else index.set(head, [form]);
    }
    // 長い表記を先に試す（同じ長さなら、用語の並び順。sort は安定）。
    for (const list of index.values()) list.sort((a, b) => b.raw.length - a.raw.length);
    indexes.set(language, index);
    return index;
  };
  return {
    terms: frozen,
    find(text: string, language: LanguageId): GlossaryMatch[] {
      if (typeof text !== "string" || text === "") return [];
      const index = indexFor(language);
      if (index.size === 0) return [];
      const out: GlossaryMatch[] = [];
      let i = 0;
      while (i < text.length) {
        const candidates = index.get(headOf(text.charAt(i)));
        let matched = 0;
        if (candidates) {
          for (const form of candidates) {
            const end = i + form.raw.length;
            if (end > text.length) continue;
            if (text.slice(i, end).toLowerCase() !== form.lower) continue;
            if (form.boundary && WORDISH.test(charBefore(text, i))) continue;
            out.push({ term: form.term, range: { start: i, end } });
            matched = form.raw.length;
            break;
          }
        }
        i += matched > 0 ? matched : 1;
      }
      return out;
    },
  };
}

/** 用語集の中身を表す値（中身が同じなら同じ値）。検証の結果のキャッシュの鍵に使う。 */
export function glossaryHash(glossary: Glossary): string {
  return createHash("sha256").update(stableStringify(glossary.terms), "utf8").digest("hex");
}

/** 用語ソースの結果を覚えておく秒数の既定。 */
export const DEFAULT_GLOSSARY_CACHE_SECONDS = 300;

/**
 * 用語ソースが返した値を、用語の一覧にする。プロジェクトにない言語、空の表記、形の違う要素は捨てて、捨てた数を返す。
 * 同じ ID（key）が 2 回出てきたら、あとのものを捨てる。
 */
export function termsFromProvider(source: string, entries: unknown, languages: LanguageId[]): { terms: GlossaryTerm[]; dropped: number } {
  if (!Array.isArray(entries)) throw new Error("terms の結果が配列ではありません");
  const known = new Set(languages);
  const seen = new Set<string>();
  const terms: GlossaryTerm[] = [];
  let dropped = 0;
  for (const raw of entries as unknown[]) {
    const e = raw as { key?: unknown; text?: unknown } | null;
    if (typeof e !== "object" || e === null || typeof e.key !== "string" || e.key === "" || seen.has(e.key) || typeof e.text !== "object" || e.text === null) {
      dropped++;
      continue;
    }
    const text: Partial<Record<LanguageId, string>> = {};
    for (const [language, value] of Object.entries(e.text as Record<string, unknown>)) {
      if (!known.has(language) || typeof value !== "string") continue;
      const v = value.trim();
      if (v !== "") text[language] = v;
    }
    if (Object.keys(text).length === 0) {
      dropped++;
      continue;
    }
    seen.add(e.key);
    terms.push({ source, key: e.key, text });
  }
  return { terms, dropped };
}

/** 用語ソースを呼んで、用語の一覧にする。捨てた要素があれば、warn で知らせる。 */
export async function loadProviderTerms(
  provider: GlossaryProvider,
  ctx: GlossaryProviderContext,
  warn: (message: string) => void,
): Promise<GlossaryTerm[]> {
  let raw: unknown;
  try {
    raw = await provider.terms(ctx);
  } catch (err) {
    throw new Error(`用語ソース "${provider.id}" の terms が失敗しました: ${err instanceof Error ? err.message : String(err)}`);
  }
  let result;
  try {
    result = termsFromProvider(provider.id, raw, ctx.languages.map((l) => l.id));
  } catch (err) {
    throw new Error(`用語ソース "${provider.id}" の ${err instanceof Error ? err.message : String(err)}`);
  }
  if (result.dropped > 0) {
    warn(`用語ソース "${provider.id}" が返した用語のうち ${result.dropped} 件は、ID（key）が空か重複している、またはプロジェクトの言語の表記がないため、破棄しました。`);
  }
  return result.terms;
}

export interface CollectGlossaryDeps {
  /** 用語を探すリソース。 */
  resources(): Promise<ResourceRef[]>;
  /** リソースの行。 */
  entries(resource: ResourceRef): Promise<EntryData[]>;
  /** その言語の本文（未保存の編集を含めるときに渡す）。 */
  textOf?(resourceId: string, data: EntryData, language: LanguageId): string | undefined;
  languages: LanguageId[];
  /** 用語ソースの用語（リソースの用語のあとに足す）。 */
  extraTerms?: () => Promise<GlossaryTerm[]>;
  /**
   * リソースを読めなかったときに呼ぶ。渡すと、そのリソースを飛ばして続ける（1 つのリソースが読めないために、用語集全体を作れなくしない）。
   * 渡さなければ、例外をそのまま投げる。
   */
  onResourceError?(resource: ResourceRef, err: unknown): void;
}

/** すべてのリソースを読んで、用語集を作る。用語ソースの用語は、リソースの用語のあとに足す。 */
export async function collectGlossary(deps: CollectGlossaryDeps): Promise<Glossary> {
  const terms: GlossaryTerm[] = [];
  for (const resource of await deps.resources()) {
    let entries: EntryData[];
    try {
      entries = await deps.entries(resource);
    } catch (err) {
      if (!deps.onResourceError) throw err;
      deps.onResourceError(resource, err);
      continue;
    }
    const textOf = deps.textOf ? (data: EntryData, language: LanguageId) => deps.textOf!(resource.id, data, language) : undefined;
    terms.push(...termsOfResource(resource, entries, deps.languages, textOf));
  }
  if (deps.extraTerms) terms.push(...(await deps.extraTerms()));
  return createGlossary(terms);
}
