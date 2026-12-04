// 本文の独自の記法（タグとルビ）の見分け方と、本文のセルの独自描画。
//
// 記法:
//   タグ   <color=red> … </color>、<wait=0.5>、<b> … </b>  （< 名前 [= 値] >、</ 名前 >）
//   ルビ   {漢字|かんじ}                                   （{ 親文字 | 読み }）
//
// このファイルは、2 か所で使う。
// - ブラウザ: 既定の書き出し（default）が、独自描画のモジュール（表のセルと、セルを開いた画面に描く）。
// - サーバー: プラグインの入口（index.ts）が markupTokens を import して、記法（TextSyntax）と検証で使う。
// ブラウザには、このファイルだけが配られるので、ほかのファイルを import しない。

const MARKUP = /<\/?[A-Za-z][A-Za-z0-9_-]*(?:=[^<>]*)?>|\{([^{}|<>]+)\|([^{}|<>]+)\}/g;

/**
 * 本文の中の、タグとルビの印を見つける（本文の部分は返さない。位置は UTF-16 の添字）。
 * タグは kind: "tag"。ルビは、始まりの「{」と、「|読み}」を kind: "control" にする（親文字は本文のまま残す）。
 */
export function markupTokens(text) {
  const tokens = [];
  for (const m of text.matchAll(MARKUP)) {
    const start = m.index;
    if (m[1] === undefined) {
      tokens.push({ kind: "tag", value: m[0], range: { start, end: start + m[0].length } });
      continue;
    }
    const bar = start + 1 + m[1].length;
    tokens.push({ kind: "control", value: "{", range: { start, end: start + 1 } });
    tokens.push({ kind: "control", value: text.slice(bar, start + m[0].length), range: { start: bar, end: start + m[0].length } });
  }
  return tokens;
}

/** タグの名前（<color=red> と </color> は "color"）。 */
export function tagName(tag) {
  const m = /^<\/?([A-Za-z][A-Za-z0-9_-]*)/.exec(tag);
  return m ? m[1] : tag;
}

/** 印のあいだを本文で埋めて、本文の全体を覆うトークンの並びにする（アプリがトークンを渡さないときに使う）。 */
function fill(text, marks) {
  const out = [];
  let pos = 0;
  for (const t of marks) {
    if (t.range.start > pos) out.push({ kind: "text", value: text.slice(pos, t.range.start), range: { start: pos, end: t.range.start } });
    out.push(t);
    pos = t.range.end;
  }
  if (pos < text.length) out.push({ kind: "text", value: text.slice(pos), range: { start: pos, end: text.length } });
  return out;
}

const isRubyOpen = (t) => t.kind === "control" && t.value === "{";
const isRubyClose = (t) => t.kind === "control" && t.value.startsWith("|") && t.value.endsWith("}");

const COLORS = {
  light: { tag: "#8a5300", tagBg: "#fdf2dc", term: "#1a63d6", ruby: "#57606a" },
  dark: { tag: "#f0b860", tagBg: "#3a2f1a", term: "#7fb0ff", ruby: "#a5adb8" },
};

/**
 * 本文を、ルビは実際のルビ（<ruby>）に、タグは色を付けた札に、用語集の用語は下線つきにして、el に描く。
 * tokens は、アプリが渡すトークン（プロジェクトの記法で分けたもの。用語の印を含む）。なければ、このファイルの見分け方で、タグとルビだけを描く。
 */
function paint(el, text, given, colors) {
  const tokens = Array.isArray(given) && given.length > 0 ? given : fill(text, markupTokens(text));
  el.replaceChildren();
  el.style.whiteSpace = "pre-wrap";
  el.style.wordBreak = "break-word";

  /** 本文の部分。用語は、下線を付けて、用語であることが分かるようにする。 */
  const textNode = (t) => {
    if (!t.term) return document.createTextNode(t.value);
    const span = document.createElement("span");
    span.textContent = t.value;
    span.dataset.markup = "term";
    span.title = "単語帳の単語（" + t.term.key + "）";
    span.style.textDecoration = "underline dotted " + colors.term;
    span.style.textDecorationThickness = "2px";
    span.style.textUnderlineOffset = "3px";
    return span;
  };
  /** タグ。小さめの等幅の字で、色を付ける。 */
  const tagNode = (t) => {
    const span = document.createElement("span");
    span.textContent = t.value;
    span.dataset.markup = "tag";
    span.style.color = colors.tag;
    span.style.background = colors.tagBg;
    span.style.borderRadius = "3px";
    span.style.padding = "0 2px";
    span.style.fontFamily = "ui-monospace, SFMono-Regular, Consolas, monospace";
    span.style.fontSize = "0.85em";
    return span;
  };

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (isRubyOpen(t)) {
      // 「{」から「|読み}」までを、1 つのルビにする。閉じる印が見つからなければ、そのまま文字として出す。
      const close = tokens.findIndex((x, j) => j > i && isRubyClose(x));
      const next = tokens.findIndex((x, j) => j > i && isRubyOpen(x));
      if (close > i && (next < 0 || close < next)) {
        const ruby = document.createElement("ruby");
        ruby.dataset.markup = "ruby";
        for (const base of tokens.slice(i + 1, close)) ruby.append(base.kind === "tag" ? tagNode(base) : textNode(base));
        const rt = document.createElement("rt");
        rt.textContent = tokens[close].value.slice(1, -1);
        rt.style.color = colors.ruby;
        ruby.append(rt);
        el.append(ruby);
        i = close;
        continue;
      }
    }
    el.append(t.kind === "tag" ? tagNode(t) : textNode(t));
  }
}

export default {
  /** 本文のセル（表、見比べる画面、カードを並べた画面）で、本文を、ルビ、タグ、用語に色を付けて描く。 */
  render(el, ctx) {
    paint(el, typeof ctx.value === "string" ? ctx.value : String(ctx.value ?? ""), ctx.tokens, COLORS[ctx.theme === "dark" ? "dark" : "light"]);
  },
};
