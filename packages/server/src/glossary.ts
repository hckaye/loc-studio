/**
 * 用語集の一覧（サービス層の glossary）。用語は、用語集のリソースの行と、用語の印の付いた行。
 * 役割の resources で見えないリソースの用語は返さない（WsContext.glossary が見えるリソースだけから作る）。
 */
import type { GlossaryTerm, LanguageId } from "@loc-studio/sdk";
import { ApiError } from "./api-types.js";
import type { GlossaryRequest, GlossaryResponse } from "./api-types.js";
import type { WsContext } from "./context.js";

/** 1 回の glossary で探す本文の、長さの上限。 */
const MAX_TEXT_CHARS = 1_000_000;

export async function glossary(ctx: WsContext, params: GlossaryRequest = {}): Promise<GlossaryResponse> {
  const p = params ?? {};
  let languages: LanguageId[] | undefined;
  if (p.languages !== undefined) {
    if (!Array.isArray(p.languages) || p.languages.some((l) => typeof l !== "string")) throw new ApiError("invalid", "languages は言語の ID の配列で指定してください。");
    languages = p.languages.map((l) => ctx.requireLanguage(l).id);
  }
  if (p.text !== undefined && typeof p.text !== "string") throw new ApiError("invalid", "text は文字列で指定してください。");
  if (p.text !== undefined && p.text.length > MAX_TEXT_CHARS) throw new ApiError("invalid", `text は ${MAX_TEXT_CHARS} 文字までにしてください。`);
  if (p.text !== undefined && p.language === undefined) throw new ApiError("invalid", "text を指定するときは、その本文の言語（language）も指定してください。");
  if (p.language !== undefined && p.text === undefined) throw new ApiError("invalid", "language は、text と一緒に指定してください。");
  const textLanguage = p.language !== undefined ? ctx.requireLanguage(p.language).id : undefined;

  const g = await ctx.glossary();
  const pick = (term: GlossaryTerm): GlossaryTerm => {
    const text: GlossaryTerm["text"] = {};
    for (const l of languages ?? Object.keys(term.text)) if (term.text[l] !== undefined) text[l] = term.text[l];
    const out: GlossaryTerm = { key: term.key, text };
    if (term.resourceId !== undefined) out.resourceId = term.resourceId;
    if (term.source !== undefined) out.source = term.source;
    return out;
  };

  if (p.text === undefined || textLanguage === undefined) return { terms: g.terms.map(pick) };

  // 本文に出てくる用語を、出てくる順に 1 回ずつ。matches は、見つけた位置と、terms の中の添字。
  const terms: GlossaryTerm[] = [];
  const indexOf = new Map<GlossaryTerm, number>();
  const matches: NonNullable<GlossaryResponse["matches"]> = [];
  for (const m of g.find(p.text, textLanguage)) {
    let i = indexOf.get(m.term);
    if (i === undefined) {
      i = terms.length;
      indexOf.set(m.term, i);
      terms.push(pick(m.term));
    }
    matches.push({ start: m.range.start, end: m.range.end, term: i });
  }
  return { terms, matches };
}
