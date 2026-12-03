/**
 * 言語の「基にする列」（basedOnColumn）、計算列を row.get で読むこと、計算列の検証。
 * リソース（ツリーとフォーマット）と列をプラグインが出すプロジェクトで確かめる。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { validateProject } from "@loc-studio/core";
import type { Format, Plugin, TreeProvider, ValidateContext } from "@loc-studio/sdk";
import type { Workspace } from "./api-types.js";
import { makeTestProject } from "./testing.js";
import type { TestProject } from "./testing.js";

const enc = new TextEncoder();
const dec = new TextDecoder();
const RID = "a.pipe";

/** メモリ上のリソース。 */
const store = new Map<string, Uint8Array>();

const memTree: TreeProvider = {
  id: "t.tree",
  list: async () => [...store.keys()].sort().map((id) => ({ id, name: id, kind: "resource" as const, resource: { id, path: id, name: id } })),
  read: async (resource) => store.get(resource.id)!.slice(),
  write: async (resource, data) => void store.set(resource.id, data.slice()),
};

/** 1 行 1 エントリの "key=言語 1|言語 2|…" 形式。 */
const pipeFormat: Format = {
  id: "t.pipe",
  match: (r) => r.path.endsWith(".pipe"),
  parse(input, ctx) {
    const langs = ctx.languages.map((l) => l.id);
    const entries = dec
      .decode(input)
      .split("\n")
      .filter((l) => l.includes("="))
      .map((line) => {
        const at = line.indexOf("=");
        const parts = line.slice(at + 1).split("|");
        return { key: line.slice(0, at), text: Object.fromEntries(langs.map((l, j) => [l, parts[j] ?? ""])) };
      });
    return { entries };
  },
  apply(original, changes, ctx) {
    const langs = ctx.languages.map((l) => l.id);
    const lines = dec.decode(original).split("\n");
    for (const c of changes) {
      if (c.type !== "set" || c.field.kind !== "text") throw new Error("未対応の変更");
      const i = lines.findIndex((l) => l.startsWith(`${c.key}=`));
      const parts = lines[i]!.slice(c.key.length + 1).split("|");
      parts[langs.indexOf(c.field.language)] = String(c.value);
      lines[i] = `${c.key}=${parts.join("|")}`;
    }
    return enc.encode(lines.join("\n"));
  },
};

/** バリデータが受け取った値の記録。 */
interface Seen {
  key: string;
  column: string;
  language: string | undefined;
  value: string;
  tokens: string[];
  base: { language: string; value: string; tokens: string[] } | undefined;
  /** 同じ行の計算列を row.get で読んだ値。 */
  upperJa: unknown;
  loop: unknown;
  keyNote: unknown;
}
let seen: Seen[] = [];
const record = (ctx: ValidateContext): void => {
  seen.push({
    key: ctx.entry.key,
    column: ctx.column.id,
    language: ctx.language?.id,
    value: ctx.value,
    tokens: ctx.tokens.map((t) => t.kind),
    base: ctx.base ? { language: ctx.base.language.id, value: ctx.base.value, tokens: ctx.base.tokens.map((t) => t.kind) } : undefined,
    upperJa: ctx.row.get("upper", "ja"),
    loop: ctx.row.get("loopA"),
    keyNote: ctx.row.get("keyNote"),
  });
};

const plugin: Plugin = {
  name: "base-column-test",
  trees: [memTree],
  formats: [pipeFormat],
  columns: [
    // タグを除いた本文。
    { id: "t.plain", kind: "computed", scope: "language", compute: ({ text }) => ({ value: (text ?? "").replace(/<[^>]*>/g, "") }) },
    // ほかの計算列（plain）を読んで、大文字にする。
    { id: "t.upper", kind: "computed", scope: "language", compute: ({ row, language }) => ({ value: String(row.get("plain", language!.id)).toUpperCase() }) },
    // 本文をそのまま返す（タグが残る）。
    { id: "t.echo", kind: "computed", scope: "language", compute: ({ text }) => ({ value: text ?? "" }) },
    { id: "t.keyNote", kind: "computed", scope: "entry", compute: ({ entry }) => ({ value: `${entry.key}!` }) },
    // 互いを読む計算列。
    { id: "t.loopA", kind: "computed", scope: "entry", compute: ({ row }) => ({ value: `A:${String(row.get("loopB"))}` }) },
    { id: "t.loopB", kind: "computed", scope: "entry", compute: ({ row }) => ({ value: `B:${String(row.get("loopA"))}` }) },
  ],
  validators: [
    { id: "t.probe", label: "記録", version: "1", validate: (ctx) => (record(ctx), []) },
    {
      id: "t.sameAsBase",
      label: "基の値と同じ",
      version: "1",
      validate: (ctx) => (ctx.base && ctx.value !== "" && ctx.value === ctx.base.value ? [{ code: "same-as-base", message: `基の値「${ctx.base.value}」と同じです` }] : []),
    },
    {
      id: "t.noTags",
      label: "タグなし",
      version: "1",
      columns: ["echo", "plain"],
      validate: (ctx) => ctx.tokens.filter((t) => t.kind === "tag").map((t) => ({ code: "has-tag", message: `タグ ${t.value} があります`, range: t.range })),
    },
  ],
};

const baseConfig = {
  name: "BaseColumn",
  languages: [
    { id: "ja", label: "日本語" },
    { id: "en", label: "英語", basedOn: "ja", basedOnColumn: "plain" },
    { id: "ko", label: "韓国語", basedOn: "ja" },
  ],
  tree: "t.tree",
  formats: [{ use: "t.pipe" }],
  syntaxes: ["builtin.tags"],
  columns: [
    { use: "builtin.key", id: "key" },
    { use: "builtin.text", id: "text" },
    { use: "t.plain", id: "plain" },
    { use: "t.upper", id: "upper" },
    { use: "t.echo", id: "echo" },
    { use: "t.keyNote", id: "keyNote" },
    { use: "t.loopA", id: "loopA" },
    { use: "t.loopB", id: "loopB" },
    { id: "srcNote", kind: "meta", scope: "language", type: "string", source: "builtin.db" },
  ],
  validators: ["t.probe", "t.sameAsBase", "t.noTags"],
};

let tp: TestProject;
const open = async (config: Record<string, unknown> = baseConfig): Promise<Workspace> => {
  await tp.write("loc-studio.project.json", JSON.stringify(config));
  return tp.open();
};
const seenOf = (key: string, language: string, column = "text"): Seen => {
  const found = seen.filter((s) => s.key === key && s.language === language && s.column === column);
  expect(found.length).toBeGreaterThan(0);
  return found[found.length - 1]!;
};

beforeEach(async () => {
  seen = [];
  store.clear();
  store.set(RID, enc.encode("hello=<b>こんにちは</b>|こんにちは|<b>こんにちは</b>\nbye=さようなら|Bye|\n"));
  tp = await makeTestProject({ sample: false, plugins: [plugin] });
});
afterEach(async () => {
  await tp.cleanup();
});

describe("プラグインのリソースと列での、基になる言語の値", () => {
  it("basedOn だけを書いた言語は、プラグインのツリーとフォーマットのリソースでも、基になる言語の本文が、行の値と検証の基の値に出る", async () => {
    const ws = await open();
    const detail = await ws.rowDetail({ resourceId: RID, key: "hello" });
    expect(detail.row.cells["text@ja"]).toMatchObject({ value: "<b>こんにちは</b>" });
    // 韓国語は basedOn だけ。基の値は、日本語の本文そのまま（タグを含む）。
    expect(seenOf("hello", "ko").base).toEqual({ language: "ja", value: "<b>こんにちは</b>", tokens: ["tag", "text", "tag"] });
    // 本文が基の本文と同じなので、問題になる。
    expect(detail.row.cells["text@ko"]!.issues?.map((i) => i.code)).toEqual(["same-as-base"]);
    expect((await ws.info()).warnings).toEqual([]);
  });

  it("basedOnColumn を書いた言語は、基にする言語のその列（計算列）の値が、検証の基の値になり、記法でトークンに分かれる", async () => {
    const ws = await open();
    expect((await ws.info()).baseColumns).toEqual({ en: "plain" });
    const r = await ws.rows({ resourceId: RID, languages: ["ja", "en", "ko"], offset: 0, limit: 10 });
    expect(r.rows[0]!.cells["plain@ja"]).toEqual({ value: "こんにちは" });
    // 英語の基の値は、日本語の plain（タグを除いた本文）。本文そのもの（"<b>こんにちは</b>"）ではない。
    expect(seenOf("hello", "en").base).toEqual({ language: "ja", value: "こんにちは", tokens: ["text"] });
    // 英語の本文「こんにちは」は、基の値（plain）と同じなので問題になる。日本語の本文とは違うので、本文が基なら問題にならない。
    expect(r.rows[0]!.cells["text@en"]!.issues?.map((i) => i.code)).toEqual(["same-as-base"]);
    expect(r.rows[1]!.cells["text@en"]!.issues).toEqual([]);
    // 原文の言語には、基の値がない。
    expect(seenOf("hello", "ja").base).toBeUndefined();
  });

  it("入力中の本文の検証（validateText）も、基にする列の値を基の値にする", async () => {
    const ws = await open();
    expect((await ws.validateText({ resourceId: RID, key: "hello", language: "en", value: "こんにちは" })).map((i) => i.code)).toEqual(["same-as-base"]);
    expect(await ws.validateText({ resourceId: RID, key: "hello", language: "en", value: "<b>こんにちは</b>" })).toEqual([]);
    expect(seenOf("hello", "en").base).toEqual({ language: "ja", value: "こんにちは", tokens: ["text"] });
  });

  it("基にする言語の本文を編集すると（未保存でも）、基にする列の値が変わり、検証し直す", async () => {
    const ws = await open();
    await ws.rows({ resourceId: RID, languages: ["en"], offset: 0, limit: 10 });
    await ws.setText({ resourceId: RID, key: "hello", language: "ja", value: "<i>やあ</i>" });
    const r = await ws.rows({ resourceId: RID, languages: ["en"], offset: 0, limit: 10 });
    expect(seenOf("hello", "en").base).toEqual({ language: "ja", value: "やあ", tokens: ["text"] });
    expect(r.rows[0]!.cells["text@en"]!.issues).toEqual([]);
  });

  it("基にする列が列ソースの列なら、列ソースの値が基の値になる。値のない行には、基の値がない", async () => {
    const config = { ...baseConfig, languages: [baseConfig.languages[0], { id: "en", label: "英語", basedOn: "ja", basedOnColumn: "srcNote" }, baseConfig.languages[2]] };
    const ws = await open(config);
    await ws.setCell({ resourceId: RID, key: "hello", cellId: "srcNote@ja", value: "こんにちは" });
    const r = await ws.rows({ resourceId: RID, languages: ["en"], offset: 0, limit: 10 });
    expect(seenOf("hello", "en").base).toEqual({ language: "ja", value: "こんにちは", tokens: ["text"] });
    expect(r.rows[0]!.cells["text@en"]!.issues?.map((i) => i.code)).toEqual(["same-as-base"]);
    expect(seenOf("bye", "en").base).toBeUndefined();
  });

  it("使えない basedOnColumn は、警告にして、本文を基の値にする", async () => {
    const lang = (basedOnColumn: unknown, basedOn: string | null = "ja") => ({ id: "en", label: "英語", ...(basedOn !== null ? { basedOn } : {}), basedOnColumn });
    for (const [language, message] of [
      [lang("nothing"), '言語 "en" の basedOnColumn "nothing" という列は、設定の columns にありません'],
      [lang("plain", null), '言語 "en" には basedOn がないため、basedOnColumn "plain" は使いません'],
    ] as const) {
      seen = [];
      const ws = await open({ ...baseConfig, languages: [baseConfig.languages[0], language, baseConfig.languages[2]] });
      const info = await ws.info();
      expect(info.warnings.filter((w) => w.includes("basedOnColumn"))).toEqual([expect.stringContaining(message)]);
      expect(info.baseColumns).toEqual({});
      await ws.rows({ resourceId: RID, languages: ["en"], offset: 0, limit: 10 });
      // basedOn があれば本文が基の値。なければ（原文の扱い）基の値はない。
      expect(seenOf("hello", "en").base).toEqual("basedOn" in language ? { language: "ja", value: "<b>こんにちは</b>", tokens: ["tag", "text", "tag"] } : undefined);
      await ws.close();
    }
  });

  it("basedOnColumn が本文の列を指しているときは、指定がないのと同じ（警告は出さない）", async () => {
    const ws = await open({ ...baseConfig, languages: [baseConfig.languages[0], { id: "en", label: "英語", basedOn: "ja", basedOnColumn: "text" }, baseConfig.languages[2]] });
    const info = await ws.info();
    expect(info.warnings).toEqual([]);
    expect(info.baseColumns).toEqual({});
  });
});

describe("計算列を row.get で読む", () => {
  it("バリデータは、同じ行の計算列の値を読める（計算列がほかの計算列を読んでいてもよい）。互いを読む計算列は、止まって undefined になる", async () => {
    const ws = await open();
    const r = await ws.rows({ resourceId: RID, languages: ["ja"], offset: 0, limit: 10 });
    const s = seenOf("hello", "ja");
    expect(s.upperJa).toBe("こんにちは".toUpperCase());
    expect(s.keyNote).toBe("hello!");
    expect(seenOf("bye", "ja").upperJa).toBe("さようなら");
    // loopA は loopB を読み、loopB は loopA を読む。2 回目の loopA は undefined。
    expect(s.loop).toBe("A:B:undefined");
    expect(r.rows[0]!.cells["loopA"]).toEqual({ value: "A:B:undefined" });
    expect(r.rows[0]!.cells["upper@ja"]).toEqual({ value: "こんにちは" });
  });

  it("host.project.rows の行も、計算列の値を読める", async () => {
    const ws = await open({ ...baseConfig, grid: { progress: "t.count" } });
    // 進捗の計算（下の describe）と同じ窓口。ここでは、計算が受け取った値だけを見る。
    expect(counted).toEqual([]);
    await ws.stats({ resourceIds: [RID] });
    expect(counted).toEqual([
      { key: "hello", upper: "こんにちは", keyNote: "hello!" },
      { key: "bye", upper: "さようなら", keyNote: "bye!" },
    ]);
  });
});

let counted: { key: string; upper: unknown; keyNote: unknown }[] = [];
plugin.progress = [
  {
    id: "t.count",
    calculate(ctx) {
      counted = ctx.rows.map((r) => ({ key: r.entry.key, upper: r.row.get("upper", "ja"), keyNote: r.row.get("keyNote") }));
      return {};
    },
  },
];
beforeEach(() => {
  counted = [];
});

describe("計算列の検証", () => {
  it("バリデータが名指しした計算列のセルに、値を記法で分けたトークンを渡し、見つけた問題をそのセルに付ける", async () => {
    const ws = await open();
    const r = await ws.rows({ resourceId: RID, languages: ["ja", "en"], offset: 0, limit: 10 });
    // echo は本文そのまま（タグが残る）。plain はタグを除いてあるので、問題がない。
    expect(r.rows[0]!.cells["echo@ja"]!.issues).toEqual([
      { validatorId: "t.noTags", code: "has-tag", message: "タグ <b> があります", severity: "error", range: { start: 0, end: 3 } },
      { validatorId: "t.noTags", code: "has-tag", message: "タグ </b> があります", severity: "error", range: { start: 8, end: 12 } },
    ]);
    expect(r.rows[0]!.cells["plain@ja"]!.issues).toBeUndefined();
    expect(r.rows[0]!.cells["echo@en"]!.issues).toBeUndefined();
    expect(seenOf("hello", "ja", "text").tokens).toEqual(["tag", "text", "tag"]);
    // リソースの集計にも入る。計算列: hello の echo@ja と echo@ko の 2 セルに 2 件ずつ。本文: hello の英語と韓国語が、基の値と同じ。
    const [stats] = await ws.stats({ resourceIds: [RID] });
    expect(stats!.issues.error).toBe(4 + 2);
  });

  it("本文を編集すると、計算列の問題も変わる", async () => {
    const ws = await open();
    await ws.setText({ resourceId: RID, key: "hello", language: "ja", value: "やあ" });
    const r = await ws.rows({ resourceId: RID, languages: ["ja"], offset: 0, limit: 10 });
    expect(r.rows[0]!.cells["echo@ja"]).toEqual({ value: "やあ" });
  });
});

describe("コマンドラインの validate（コアの validateProject）", () => {
  it("計算列のセルも確かめ、本文の基の値に、基にする列（計算列）の値を使う", async () => {
    const ws = await open();
    seen = [];
    const [validated] = await validateProject(ws.project, { resources: [{ id: RID, path: RID, name: RID }] });
    const found = validated!.results
      .flatMap((r) => r.issues.map((i) => `${r.target.entry.key}/${r.target.column.id}@${r.target.language?.id ?? ""}: ${i.code}`))
      .sort();
    expect(found).toEqual(["hello/echo@ja: has-tag", "hello/echo@ja: has-tag", "hello/echo@ko: has-tag", "hello/echo@ko: has-tag", "hello/text@en: same-as-base", "hello/text@ko: same-as-base"]);
    // 英語の基の値は、日本語の plain（計算列）。韓国語は、日本語の本文。
    expect(seenOf("hello", "en").base).toEqual({ language: "ja", value: "こんにちは", tokens: ["text"] });
    expect(seenOf("hello", "ko").base).toEqual({ language: "ja", value: "<b>こんにちは</b>", tokens: ["tag", "text", "tag"] });
    // バリデータは、行のほかの計算列も読める。
    expect(seenOf("hello", "ja").upperJa).toBe("こんにちは");
    expect(seenOf("hello", "ja").keyNote).toBe("hello!");
  });
});
