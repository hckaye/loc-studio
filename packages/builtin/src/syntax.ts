import type { SyntaxContext, TextSyntax, TextToken } from "@loc-studio/sdk";

/**
 * 正規表現に一致した部分を指定の kind のトークンにし、間を "text" で埋める。
 * range をつなげると本文全体になる（検証と色分けの前提）。
 * accept が false を返した一致は、トークンにせず本文として扱う。
 */
function tokenizeWith(
  text: string,
  pattern: RegExp,
  kind: TextToken["kind"],
  accept: (match: string) => boolean = () => true,
): TextToken[] {
  const tokens: TextToken[] = [];
  let textStart = 0;
  const flushText = (end: number): void => {
    if (end > textStart) {
      tokens.push({ kind: "text", value: text.slice(textStart, end), range: { start: textStart, end } });
    }
  };
  for (const m of text.matchAll(pattern)) {
    const value = m[0];
    if (!accept(value)) continue;
    const start = m.index;
    flushText(start);
    tokens.push({ kind, value, range: { start, end: start + value.length } });
    textStart = start + value.length;
  }
  flushText(text.length);
  return tokens;
}

/** `{name}` `{0}` `{player.name}` 形式の変数。 */
export const bracesSyntax: TextSyntax = {
  id: "builtin.braces",
  tokenize: (text) => tokenizeWith(text, /\{[A-Za-z0-9_.:-]+\}/g, "variable"),
};

// "%%" を先に消費させ、直後の文字が変数と誤認されないようにする。
const PRINTF_PATTERN = /%%|%(?:\d+\$)?[-+#0]*\d*(?:\.\d+)?[sdifuxXeEgGc]/g;

/** printf 形式の変数。`%%`（% そのもの）は本文として扱う。 */
export const printfSyntax: TextSyntax = {
  id: "builtin.printf",
  tokenize: (text) => tokenizeWith(text, PRINTF_PATTERN, "variable", (m) => m !== "%%"),
};

/** `<b>` `</b>` `<color=#ff0000>` `<br/>` 形式のタグ。 */
export const tagsSyntax: TextSyntax = {
  id: "builtin.tags",
  tokenize: (text) => tokenizeWith(text, /<\/?[A-Za-z][^<>]*>/g, "tag"),
};

/**
 * 用語集の用語。本文の言語の表記で用語を探し（探し方は Glossary.find）、見つけた部分に term を付ける（kind は "text" のまま）。
 * 変数やタグの中を用語として扱わないよう、設定の syntaxes では最後に置く（前の記法が本文とした部分だけを受け取る）。
 * 本文の言語か用語集がないとき（言語を指定しない tokens の呼び出しなど）は、何も見つけない。
 */
export const glossarySyntax: TextSyntax = {
  id: "builtin.glossary",
  usesGlossary: true,
  tokenize(text: string, ctx?: SyntaxContext): TextToken[] {
    if (!ctx?.glossary || !ctx.language) return [];
    return ctx.glossary.find(text, ctx.language.id).map((m) => ({
      kind: "text",
      value: text.slice(m.range.start, m.range.end),
      range: { start: m.range.start, end: m.range.end },
      term: {
        ...(m.term.resourceId !== undefined ? { resourceId: m.term.resourceId } : {}),
        ...(m.term.source !== undefined ? { source: m.term.source } : {}),
        key: m.term.key,
      },
    }));
  },
};

export const builtinSyntaxes: TextSyntax[] = [bracesSyntax, printfSyntax, tagsSyntax, glossarySyntax];
