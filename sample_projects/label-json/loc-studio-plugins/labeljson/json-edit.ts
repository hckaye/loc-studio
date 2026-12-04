// JSON の文字列を、位置を覚えながら読み、変えるところだけを書き換えるための道具。
// JSON.parse → JSON.stringify で書き直すと、字下げや改行、キーの並びが変わって、触っていない行まで差分に出る。
// ここでは、値の始まりと終わりの位置を覚えておき、変える値のところだけを差し替える。

export type JNode = JScalar | JArray | JObject;

interface Span {
  /** 値の始まりの位置（含む）と、終わりの位置（含まない）。 */
  start: number;
  end: number;
}
export interface JScalar extends Span {
  kind: "scalar";
  value: string | number | boolean | null;
}
export interface JArray extends Span {
  kind: "array";
  items: JNode[];
}
export interface JMember {
  key: string;
  /** キーの文字列（引用符を含む）の始まりの位置。 */
  keyStart: number;
  value: JNode;
}
export interface JObject extends Span {
  kind: "object";
  members: JMember[];
}

const WS = /[ \t\r\n]/;

/** JSON を読んで、位置つきの木にする。書き方の誤りは、行番号を添えた例外にする。 */
export function scanJson(src: string): JNode {
  let i = 0;
  const fail = (what: string): never => {
    const line = src.slice(0, i).split("\n").length;
    throw new Error(`JSON として読めません（${line} 行目）: ${what}`);
  };
  const skip = (): void => {
    while (i < src.length && WS.test(src[i]!)) i++;
  };
  const string = (): { text: string; start: number; end: number } => {
    const start = i;
    i++; // 始まりの引用符
    while (i < src.length && src[i] !== '"') i += src[i] === "\\" ? 2 : 1;
    if (i >= src.length) fail("文字列が閉じていません");
    i++; // 終わりの引用符
    let text = "";
    try {
      text = JSON.parse(src.slice(start, i)) as string;
    } catch {
      fail("文字列の書き方が正しくありません");
    }
    return { text, start, end: i };
  };
  const value = (): JNode => {
    skip();
    const start = i;
    const ch = src[i];
    if (ch === "{") {
      i++;
      const members: JMember[] = [];
      skip();
      if (src[i] === "}") {
        i++;
        return { kind: "object", start, end: i, members };
      }
      for (;;) {
        skip();
        if (src[i] !== '"') fail("キーの文字列がありません");
        const key = string();
        skip();
        if (src[i] !== ":") fail("キーのあとに : がありません");
        i++;
        members.push({ key: key.text, keyStart: key.start, value: value() });
        skip();
        if (src[i] === ",") {
          i++;
          continue;
        }
        if (src[i] === "}") {
          i++;
          return { kind: "object", start, end: i, members };
        }
        fail("オブジェクトが閉じていません");
      }
    }
    if (ch === "[") {
      i++;
      const items: JNode[] = [];
      skip();
      if (src[i] === "]") {
        i++;
        return { kind: "array", start, end: i, items };
      }
      for (;;) {
        items.push(value());
        skip();
        if (src[i] === ",") {
          i++;
          continue;
        }
        if (src[i] === "]") {
          i++;
          return { kind: "array", start, end: i, items };
        }
        fail("配列が閉じていません");
      }
    }
    if (ch === '"') {
      const s = string();
      return { kind: "scalar", start: s.start, end: s.end, value: s.text };
    }
    const m = /^(?:-?\d+(?:\.\d+)?(?:[eE][-+]?\d+)?|true|false|null)/.exec(src.slice(i));
    if (!m) return fail(`値がありません（${JSON.stringify(src.slice(i, i + 10))}）`);
    i += m[0].length;
    return { kind: "scalar", start, end: i, value: JSON.parse(m[0]) as number | boolean | null };
  };
  const root = value();
  skip();
  if (i < src.length) fail("値のあとに、余分な文字があります");
  return root;
}

/** その位置のある行の、行頭の空白（字下げ）。 */
export function indentAt(src: string, pos: number): string {
  const lineStart = src.lastIndexOf("\n", pos - 1) + 1;
  return /^[ \t]*/.exec(src.slice(lineStart, pos))![0];
}

/** ファイルの字下げの 1 段分（最初に見つけた、字下げのある行から。なければ空白 2 つ）。 */
export function indentUnit(src: string): string {
  const m = /\n([ \t]+)\S/.exec(src);
  return m ? m[1]! : "  ";
}

/** ファイルの改行（CRLF か LF）。 */
export const newlineOf = (src: string): string => (src.includes("\r\n") ? "\r\n" : "\n");

/** 値を差し替える。 */
export function replaceValue(src: string, node: JNode, value: unknown): string {
  return src.slice(0, node.start) + JSON.stringify(value) + src.slice(node.end);
}

/** オブジェクトに、キーと値を足す（最後のキーのあと）。区切り方は、いまあるキーの並べ方に合わせる。 */
export function addMember(src: string, obj: JObject, key: string, value: unknown): string {
  const text = `${JSON.stringify(key)}: ${JSON.stringify(value)}`;
  const last = obj.members[obj.members.length - 1];
  if (!last) return `${src.slice(0, obj.start)}{ ${text} }${src.slice(obj.end)}`;
  // 1 つ前のキーとの間の区切り（", " や、",\n      "）をまねる。キーが 1 つだけなら、"{" とキーの間の空白から決める。
  const prev = obj.members[obj.members.length - 2];
  const gap = prev ? src.slice(prev.value.end, last.keyStart) : `,${src.slice(obj.start + 1, last.keyStart) || " "}`;
  return src.slice(0, last.value.end) + gap + text + src.slice(last.value.end);
}

/**
 * 配列に、要素（JSON の文字列）を足す。after はその後ろに足す要素の位置（省略すると最後）。
 * 区切り方は、いまある要素の並べ方に合わせる。空の配列には、1 段字下げして 1 行で足す。
 */
export function addItem(src: string, arr: JArray, text: string, after?: number): string {
  if (arr.items.length === 0) {
    const nl = newlineOf(src);
    const base = indentAt(src, arr.start);
    return `${src.slice(0, arr.start)}[${nl}${base}${indentUnit(src)}${text}${nl}${base}]${src.slice(arr.end)}`;
  }
  const index = after === undefined ? arr.items.length - 1 : after;
  const item = arr.items[index]!;
  const gap = arr.items.length > 1 ? src.slice(arr.items[0]!.end, arr.items[1]!.start) : `,${src.slice(arr.start + 1, item.start) || " "}`;
  return src.slice(0, item.end) + gap + text + src.slice(item.end);
}

/** 配列から、要素を 1 つ消す（区切りのコンマも一緒に消す）。 */
export function removeItem(src: string, arr: JArray, index: number): string {
  const item = arr.items[index]!;
  const prev = arr.items[index - 1];
  const next = arr.items[index + 1];
  if (prev) return src.slice(0, prev.end) + src.slice(item.end);
  if (next) return src.slice(0, item.start) + src.slice(next.start);
  return `${src.slice(0, arr.start)}[]${src.slice(arr.end)}`;
}

/** 値を、字下げを付けた JSON にする（2 行目からは、base の字下げを前に付ける）。 */
export function pretty(value: unknown, unit: string, base: string, nl: string): string {
  return JSON.stringify(value, null, unit).split("\n").join(nl + base);
}

/** オブジェクトを、1 行の JSON にする（{ "a": 1, "b": 2 } の形）。 */
export function inline(value: Record<string, unknown>): string {
  const parts = Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}: ${JSON.stringify(v)}`);
  return parts.length === 0 ? "{}" : `{ ${parts.join(", ")} }`;
}
