// ラベルの JSON のフォーマット。1 つのファイルに、複数のラベルが入る。
//
//   [
//     {
//       "label": "GREETING_MORNING",
//       "languages": [
//         { "kind": "ja", "text": "おはよう", "status": "approved", "modifiedAt": "2026-11-20T09:00:00.000Z" },
//         { "kind": "en", "text": "Good morning", "status": "in-review", "modifiedAt": "2026-12-01T10:30:00.000Z" }
//       ]
//     }
//   ]
//
// - label が行のキー、languages の要素の kind が言語の ID、text が本文。
// - languages の要素の、kind と text 以外の値（status、modifiedAt など）は、言語ごとの列の値（languageMeta）になる。
// - 要素の、label と languages 以外の値は、行に 1 つの列の値（meta）になる。
// - 設定の言語にない kind の要素は、読まないが、消しもしない（ファイルにそのまま残る）。
// - 書くときは、変える値のところだけを差し替える（字下げ、改行、キーの並びは変えない）。
import type { Change, Diagnostic, EntryData, Format, FormatContext } from "@loc-studio/sdk";
import { addItem, addMember, indentAt, indentUnit, inline, newlineOf, removeItem, replaceValue, scanJson } from "./json-edit";
import type { JArray, JNode, JObject } from "./json-edit";

const dec = new TextDecoder("utf-8", { fatal: true });
const enc = new TextEncoder();
const BOM = "﻿";

const member = (obj: JObject, key: string): JNode | undefined => obj.members.find((m) => m.key === key)?.value;
const stringOf = (node: JNode | undefined): string | undefined => (node?.kind === "scalar" && typeof node.value === "string" ? node.value : undefined);

/** バイト列を文字にする。先頭の BOM は外して、あったかどうかを返す。 */
function decode(input: Uint8Array, where: string): { src: string; bom: boolean } {
  let text: string;
  try {
    text = dec.decode(input);
  } catch {
    throw new Error(`${where} は UTF-8 として読めません。`);
  }
  return text.startsWith(BOM) ? { src: text.slice(1), bom: true } : { src: text, bom: false };
}

/** いちばん外側の配列。配列でなければ、読めないファイルとして例外にする。 */
function rootOf(src: string, where: string): JArray {
  let root: JNode;
  try {
    root = scanJson(src);
  } catch (err) {
    throw new Error(`${where}: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (root.kind !== "array") throw new Error(`${where}: 最上位が配列（[ { "label": …, "languages": [ … ] } ]）ではありません。`);
  return root;
}

/** kind と text 以外（または label と languages 以外）の、配列やオブジェクトでない値を、列の値として集める。 */
function scalars(obj: JObject, skip: string[]): Record<string, unknown> | undefined {
  const out: Record<string, unknown> = {};
  for (const m of obj.members) {
    if (skip.includes(m.key) || m.value.kind !== "scalar" || m.value.value === null) continue;
    out[m.key] = m.value.value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** ラベルの要素（label が文字列のオブジェクト）を、位置つきで探す。 */
function findEntry(root: JArray, key: string, where: string): { obj: JObject; index: number } {
  const index = root.items.findIndex((item) => item.kind === "object" && stringOf(member(item, "label")) === key);
  if (index < 0) throw new Error(`${where} にラベル「${key}」がありません。`);
  return { obj: root.items[index] as JObject, index };
}

/** その言語の要素（languages の中の、kind がその言語のオブジェクト）。 */
function findLanguage(entry: JObject, language: string): JObject | undefined {
  const list = member(entry, "languages");
  if (list?.kind !== "array") return undefined;
  return list.items.find((item): item is JObject => item.kind === "object" && stringOf(member(item, "kind")) === language);
}

/** 言語の要素の値を 1 つ変える（要素やキーがなければ足す）。 */
function setLanguageValue(src: string, entry: JObject, language: string, field: string, value: unknown): string {
  const lang = findLanguage(entry, language);
  if (lang) {
    const node = member(lang, field);
    return node ? replaceValue(src, node, value) : addMember(src, lang, field, value);
  }
  // その言語の要素がない: 足す。本文のない要素にならないよう、text も入れる。
  const fresh: Record<string, unknown> = field === "text" ? { kind: language, text: value } : { kind: language, text: "", [field]: value };
  const list = member(entry, "languages");
  if (list?.kind !== "array") return addMember(src, entry, "languages", [fresh]);
  return addItem(src, list, inline(fresh));
}

/** 新しい行の JSON（ファイルの字下げに合わせる。言語の要素は 1 行ずつ）。 */
function entryText(entry: EntryData, unit: string, base: string, nl: string): string {
  const langs = Object.entries(entry.text).map(([kind, text]) => inline({ kind, text: text ?? "", ...(entry.languageMeta?.[kind] ?? {}) }));
  const lines = [`{`, `${unit}"label": ${JSON.stringify(entry.key)},`];
  for (const [k, v] of Object.entries(entry.meta ?? {})) lines.push(`${unit}${JSON.stringify(k)}: ${JSON.stringify(v)},`);
  if (langs.length === 0) lines.push(`${unit}"languages": []`);
  else lines.push(`${unit}"languages": [`, ...langs.map((l, i) => `${unit}${unit}${l}${i < langs.length - 1 ? "," : ""}`), `${unit}]`);
  lines.push(`}`);
  return lines.join(nl + base);
}

function applyOne(src: string, change: Change, where: string): string {
  const root = rootOf(src, where);
  switch (change.type) {
    case "set": {
      const { obj } = findEntry(root, change.key, where);
      const value = change.value === undefined ? null : change.value;
      if (change.field.kind === "text") return setLanguageValue(src, obj, change.field.language, "text", String(change.value ?? ""));
      if (change.field.language !== undefined) return setLanguageValue(src, obj, change.field.language, change.field.column, value);
      const node = member(obj, change.field.column);
      return node ? replaceValue(src, node, value) : addMember(src, obj, change.field.column, value);
    }
    case "add": {
      if (root.items.some((item) => item.kind === "object" && stringOf(member(item, "label")) === change.entry.key)) {
        throw new Error(`${where} にはラベル「${change.entry.key}」がすでにあります。`);
      }
      const after = change.after !== undefined ? findEntry(root, change.after, where).index : undefined;
      const first = root.items[0];
      const base = first ? indentAt(src, first.start) : indentAt(src, root.start) + indentUnit(src);
      return addItem(src, root, entryText(change.entry, indentUnit(src), base, newlineOf(src)), after);
    }
    case "remove":
      return removeItem(src, root, findEntry(root, change.key, where).index);
    case "rename": {
      if (root.items.some((item) => item.kind === "object" && stringOf(member(item, "label")) === change.newKey)) {
        throw new Error(`${where} にはラベル「${change.newKey}」がすでにあります。`);
      }
      return replaceValue(src, member(findEntry(root, change.key, where).obj, "label")!, change.newKey);
    }
  }
}

export const labelJsonFormat: Format = {
  id: "labeljson.format",

  // 拡張子が .json で、いちばん外側が配列のファイル。
  match(resource, head) {
    if (!resource.path.toLowerCase().endsWith(".json")) return false;
    try {
      return /^﻿?\s*\[/.test(new TextDecoder().decode(head));
    } catch {
      return false;
    }
  },

  parse(input, ctx: FormatContext) {
    const where = ctx.resource.path;
    const { src } = decode(input, where);
    const root = rootOf(src, where);
    const known = new Set(ctx.languages.map((l) => l.id));
    const diagnostics: Diagnostic[] = [];
    const entries: EntryData[] = [];
    const seen = new Set<string>();
    const lineOf = (pos: number): number => src.slice(0, pos).split("\n").length;
    root.items.forEach((item, i) => {
      const line = lineOf(item.start);
      const label = item.kind === "object" ? stringOf(member(item, "label")) : undefined;
      if (item.kind !== "object" || label === undefined || label === "") {
        diagnostics.push({ severity: "warning", line, message: `${i + 1} 番目の要素に label（空でない文字列）がありません。この要素は読み飛ばします。` });
        return;
      }
      if (seen.has(label)) {
        diagnostics.push({ severity: "error", line, message: `ラベル「${label}」が重複しています。後の要素は読み飛ばします。` });
        return;
      }
      seen.add(label);
      const entry: EntryData = { key: label, text: {}, location: { line } };
      const meta = scalars(item, ["label", "languages"]);
      if (meta) entry.meta = meta;
      const list = member(item, "languages");
      if (list !== undefined && list.kind !== "array") {
        diagnostics.push({ severity: "warning", line, message: `ラベル「${label}」の languages が配列ではありません。本文は読み込みません。` });
      }
      for (const lang of list?.kind === "array" ? list.items : []) {
        const kind = lang.kind === "object" ? stringOf(member(lang, "kind")) : undefined;
        if (lang.kind !== "object" || kind === undefined) {
          diagnostics.push({ severity: "warning", line: lineOf(lang.start), message: `ラベル「${label}」の languages に kind（文字列）のない要素があります。この要素は読み飛ばします。` });
          continue;
        }
        if (!known.has(kind)) continue; // 設定にない言語は、読まない（ファイルには残る）。
        if (kind in entry.text) {
          diagnostics.push({ severity: "warning", line: lineOf(lang.start), message: `ラベル「${label}」に言語「${kind}」の要素が 2 つあります。後の要素は読み飛ばします。` });
          continue;
        }
        entry.text[kind] = stringOf(member(lang, "text")) ?? "";
        const values = scalars(lang, ["kind", "text"]);
        if (values) (entry.languageMeta ??= {})[kind] = values;
      }
      entries.push(entry);
    });
    return { entries, diagnostics };
  },

  apply(original, changes, ctx: FormatContext) {
    const where = ctx.resource.path;
    const { src, bom } = decode(original, where);
    let out = src;
    for (const change of changes) out = applyOne(out, change, where);
    return enc.encode((bom ? BOM : "") + out);
  },

  // 行のないファイル（空の配列）を作り、行があれば足す。
  create(entries, ctx: FormatContext) {
    let out = "[]\n";
    let after: string | undefined;
    for (const entry of entries) {
      out = applyOne(out, { type: "add", entry, ...(after !== undefined ? { after } : {}) }, ctx.resource.path);
      after = entry.key;
    }
    return enc.encode(out);
  },
};
