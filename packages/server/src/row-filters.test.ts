/**
 * プラグインが登録する絞り込み（RowFilterDef）と、列の値の「空 / 空でない」の絞り込み。
 * サンプルのプロジェクトの chapter01.csv に対する期待値を、ここに書き下す。
 * 韓国語の本文が空なのは CH01_CHOICE_001B だけ。キーに SHOP を含むのは CH01_SHOP_001 と CH01_SHOP_002。
 */
import type { Plugin, RowFilterContext } from "@loc-studio/sdk";
import { afterEach, describe, expect, it } from "vitest";
import type { Workspace } from "./api-types.js";
import { CHAPTER, makeTestProject } from "./testing.js";
import type { TestProject } from "./testing.js";

const ALL = ["ja", "JaEnglish", "zh-Hans", "ko"];
const CH_ALL = ["CH01_INTRO_001", "CH01_INTRO_002", "CH01_INTRO_003", "CH01_CHOICE_001A", "CH01_CHOICE_001B", "CH01_ITEM_001", "CH01_SHOP_001", "CH01_SHOP_002"];
const B = "CH01_CHOICE_001B";
const SHOPS = ["CH01_SHOP_001", "CH01_SHOP_002"];

/** テスト用のプラグイン。絞り込みが受け取ったものを seen に記録する。 */
function filterPlugin(seen: { peeked: unknown[]; languages: (string | undefined)[] }): Plugin {
  return {
    name: "filter-test",
    filters: [
      {
        // 言語ごと: その言語の本文が空。
        id: "test.emptyText",
        label: "本文が空",
        description: "本文が空の行",
        scope: "language",
        columns: (options) => [String(options["text"] ?? "text")],
        test(ctx: RowFilterContext) {
          seen.languages.push(ctx.language?.id);
          const cell = ctx.row.cell(String(ctx.options["text"] ?? "text"));
          return cell !== undefined && (cell.value === "" || cell.value === undefined);
        },
      },
      {
        // 行に 1 回: キーに、設定の part を含む。
        id: "test.keyHas",
        label: "キーに含む",
        scope: "entry",
        columns: () => [],
        test: (ctx) => ctx.entry.key.includes(String(ctx.options["part"] ?? "")),
      },
      {
        // 知らせていない列（textStatus）を読もうとする。読めたものを記録して、いつも合う。
        id: "test.peek",
        label: "のぞく",
        scope: "language",
        columns: () => ["text"],
        test(ctx) {
          seen.peeked.push(ctx.row.cell("textStatus"), ctx.row.cell("nope"));
          return true;
        },
      },
      {
        id: "test.throws",
        label: "失敗する",
        scope: "entry",
        columns: () => [],
        test() {
          throw new Error("こわれた");
        },
      },
      {
        // 行に 1 回の絞り込みが、言語ごとの列（本文）を読もうとする。読めたものを記録して、いつも合う。
        id: "test.entryPeek",
        label: "行からのぞく",
        scope: "entry",
        columns: () => ["text", "key"],
        test(ctx) {
          seen.peeked.push(ctx.row.cell("text"));
          return ctx.row.cell("key")?.value === ctx.entry.key;
        },
      },
    ],
  };
}

const FILTERS = [
  { use: "test.emptyText", id: "emptyText", label: "未翻訳の本文", options: { text: "text" } },
  { use: "test.keyHas", id: "shopKey", options: { part: "SHOP" } },
  "test.peek",
  { use: "test.throws", id: "broken" },
];

let tp: TestProject;
let ws: Workspace;
const seen = { peeked: [] as unknown[], languages: [] as (string | undefined)[] };

async function open(filters: unknown[] = FILTERS): Promise<void> {
  seen.peeked = [];
  seen.languages = [];
  tp = await makeTestProject({ plugins: [filterPlugin(seen)] });
  await tp.patchConfig({ filters });
  ws = await tp.open();
}
afterEach(async () => {
  await tp.cleanup();
});

const keys = async (extra: Record<string, unknown>, languages: string[] = ALL): Promise<string[]> =>
  (await ws.rows({ resourceId: CHAPTER, languages, offset: 0, limit: 100, ...extra })).rows.map((r) => r.key);

describe("設定の filters で選んだ絞り込み", () => {
  it("info().filters に、設定の順で、id、表示名（設定の label が先）、説明、確かめ方が並ぶ。警告は出ない", async () => {
    await open();
    const info = await ws.info();
    expect(info.filters).toEqual([
      { id: "emptyText", label: "未翻訳の本文", description: "本文が空の行", scope: "language" },
      { id: "shopKey", label: "キーに含む", scope: "entry" },
      { id: "test.peek", label: "のぞく", scope: "language" },
      { id: "broken", label: "失敗する", scope: "entry" },
    ]);
    expect(info.warnings.filter((w) => w.includes("filters"))).toEqual([]);
  });

  it("named: 言語ごとに確かめる絞り込みは、対象の言語のどれかが合う行。対象の言語にしか確かめない", async () => {
    await open();
    expect(await keys({ named: ["emptyText"] })).toEqual([B]);
    // 韓国語が対象の言語にないと、空の本文はない。
    seen.languages = [];
    expect(await keys({ named: ["emptyText"] }, ["ja", "JaEnglish"])).toEqual([]);
    expect([...new Set(seen.languages)].sort()).toEqual(["JaEnglish", "ja"]);
    expect(await keys({ named: [] })).toEqual(CH_ALL);
  });

  it("named: 行に 1 回の絞り込みは、設定の options を受け取る。並べた絞り込みと、ほかの条件は「かつ」で重なる", async () => {
    await open();
    expect(await keys({ named: ["shopKey"] })).toEqual(SHOPS);
    expect(await keys({ named: ["shopKey", "emptyText"] })).toEqual([]);
    expect(await keys({ named: ["shopKey"], where: 'text@ja ~ "毒"' })).toEqual(["CH01_SHOP_002"]);
    expect(await keys({ named: ["shopKey"], search: "potion" })).toEqual(["CH01_SHOP_001"]);
  });

  it("named: 設定にない ID、配列でない値は、使える ID を添えて invalid で断る", async () => {
    await open();
    await expect(keys({ named: ["nope"] })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining('絞り込み "nope" は設定の filters にありません（使える絞り込み: emptyText, shopKey, test.peek, broken）') });
    // プラグインの ID（use）ではなく、設定の id で選ぶ。
    await expect(keys({ named: ["test.emptyText"] })).rejects.toMatchObject({ code: "invalid" });
    await expect(keys({ named: "emptyText" })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("絞り込みの ID の配列") });
  });

  it("条件式: 設定の id を欄として書ける。言語を名指しする、どれか（省略と @any）、すべて（@all）、否定、true / false", async () => {
    await open();
    expect(await keys({ where: "emptyText@ko" })).toEqual([B]);
    expect(await keys({ where: "emptyText@ja" })).toEqual([]);
    expect(await keys({ where: "emptyText" })).toEqual([B]);
    expect(await keys({ where: "emptyText@any" })).toEqual([B]);
    expect(await keys({ where: "emptyText@all" })).toEqual([]);
    expect(await keys({ where: "emptyText@all" }, ["ko"])).toEqual([B]);
    expect(await keys({ where: "not emptyText@ko" })).toEqual(CH_ALL.filter((k) => k !== B));
    expect(await keys({ where: "emptyText@ko = true" })).toEqual([B]);
    expect(await keys({ where: "emptyText@ko = false" })).toEqual(CH_ALL.filter((k) => k !== B));
    expect(await keys({ where: "emptyText@ko != true" })).toEqual(CH_ALL.filter((k) => k !== B));
    expect(await keys({ where: "shopKey and text@ko ~ 해독" })).toEqual(["CH01_SHOP_002"]);
    expect(await keys({ where: "test.peek@ko" })).toEqual(CH_ALL);
  });

  it("条件式: 行に 1 回の絞り込みに言語を付ける、true / false 以外と比べる、は、理由を添えて invalid で断る", async () => {
    await open();
    await expect(keys({ where: "shopKey@ko" })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining('絞り込み "shopKey" は行に 1 回だけ判定するので、"@言語" は付けられません') });
    await expect(keys({ where: "emptyText@ko = yes" })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining('絞り込み "emptyText" は true か false と "=" / "!=" で比べます') });
    await expect(keys({ where: "emptyText@ko ~ t" })).rejects.toMatchObject({ code: "invalid" });
    // ない欄の説明に、使える絞り込みが並ぶ。
    await expect(keys({ where: "nope@ko" })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("絞り込み: emptyText@言語, shopKey, test.peek@言語, broken。") });
  });

  it("絞り込みは、columns で知らせた列だけ読める（知らせていない列と、ない列は undefined）", async () => {
    await open();
    await keys({ named: ["test.peek"] }, ["ko"]);
    expect(seen.peeked.length).toBe(CH_ALL.length * 2);
    expect(seen.peeked.every((c) => c === undefined)).toBe(true);
    // 同じ条件式のほかの条件が、その列（textStatus）を読み込んでいても、絞り込みには渡さない。
    seen.peeked = [];
    expect(await keys({ where: "test.peek@ko and textStatus@ko is not empty" }, ["ko"])).toEqual(CH_ALL);
    expect(seen.peeked.length).toBe(CH_ALL.length * 2);
    expect(seen.peeked.every((c) => c === undefined)).toBe(true);
  });

  it("行に 1 回の絞り込みは、行に 1 つの列だけ読める（言語ごとの列は undefined）", async () => {
    await open([{ use: "test.entryPeek", id: "entryPeek" }]);
    expect(await keys({ named: ["entryPeek"] })).toEqual(CH_ALL);
    expect(seen.peeked).toEqual(CH_ALL.map(() => undefined));
  });

  it("絞り込みが例外を投げたら、設定の id、プラグインの ID、行のキーを添えて failed にする", async () => {
    await open();
    await expect(keys({ named: ["broken"] })).rejects.toMatchObject({ code: "failed", message: expect.stringContaining('絞り込み "broken"（test.throws）が行 "CH01_INTRO_001" で失敗しました: こわれた') });
  });

  it("query（リソースをまたぐ問い合わせ）でも、同じ絞り込みで数える", async () => {
    await open();
    const res = await ws.query({ languages: ALL, named: ["shopKey"] });
    expect(res.matched.rows).toBe(2);
    expect(res.resources.find((r) => r.resourceId === CHAPTER)?.matched).toBe(2);
    const byWhere = await ws.query({ languages: ALL, where: "shopKey" });
    expect(byWhere.matched.rows).toBe(2);
  });

  it("使えない設定は、警告を出して外す: 登録されていない、列と同じ id、同じ id が 2 つ、欄に書けない id、形の違うもの", async () => {
    await open([
      "test.nope",
      { use: "test.keyHas", id: "text" },
      { use: "test.keyHas", id: "dup" },
      { use: "test.emptyText", id: "dup" },
      { use: "test.keyHas", id: "a b" },
      { use: "test.keyHas", id: "not" },
      42,
      { use: "test.emptyText", id: "noColumn", options: { text: "ghost" } },
    ]);
    const info = await ws.info();
    // 読む列が設定にないものは、警告を出すが、使える（その列は、値がないものとして扱う）。
    expect(info.filters.map((f) => f.id)).toEqual(["dup", "noColumn"]);
    expect(info.filters[0]).toMatchObject({ id: "dup", label: "キーに含む", scope: "entry" });
    const warnings = info.warnings.filter((w) => w.includes("filters["));
    expect(warnings).toHaveLength(7);
    expect(warnings[0]).toContain('設定の filters[0] にある絞り込み "test.nope" は登録されていません（使える絞り込み: "test.emptyText", "test.keyHas", "test.peek", "test.throws", "test.entryPeek"）');
    expect(warnings[1]).toContain('filters[1]（絞り込み "test.keyHas"）の id "text" は列の ID と同じです');
    expect(warnings[2]).toContain('filters[3]（絞り込み "test.emptyText"）の id "dup" は前の絞り込みと同じです');
    expect(warnings[3]).toContain('filters[4]（絞り込み "test.keyHas"）の id "a b" は条件式の欄の名前に使えません');
    expect(warnings[4]).toContain('filters[5]（絞り込み "test.keyHas"）の id "not" は条件式の欄の名前に使えません');
    expect(warnings[5]).toContain("設定の filters[6] は絞り込みの ID か");
    expect(warnings[6]).toContain('filters[7]（絞り込み "test.emptyText"）が参照する列 "ghost" は設定の列にありません');
    // 外した絞り込みは、条件式でも named でも使えない。
    await expect(keys({ where: "test.nope" })).rejects.toMatchObject({ code: "invalid" });
    expect(await keys({ named: ["noColumn"] })).toEqual([]);
  });

  it("filters を書かないプロジェクトでは、絞り込みは 1 つもない", async () => {
    tp = await makeTestProject({ plugins: [filterPlugin(seen)] });
    ws = await tp.open();
    expect((await ws.info()).filters).toEqual([]);
    await expect(keys({ where: "test.emptyText" })).rejects.toMatchObject({ code: "invalid" });
  });
});

describe("列の値の絞り込みの「空 / 空でない」", () => {
  it("empty: true は値が空のセル、false は空でないセルの行。ほかの条件とは「かつ」", async () => {
    await open([]);
    expect(await keys({ filters: [{ cellId: "text@ko", empty: true }] })).toEqual([B]);
    expect(await keys({ filters: [{ cellId: "text@ko", empty: false }] })).toEqual(CH_ALL.filter((k) => k !== B));
    expect(await keys({ filters: [{ cellId: "text@ko", empty: false, contains: "약" }] })).toEqual(["CH01_ITEM_001", "CH01_SHOP_001"]);
    // 本文があって（日本語）、韓国語が空。
    expect(
      await keys({
        filters: [
          { cellId: "text@ja", empty: false },
          { cellId: "text@ko", empty: true },
        ],
      }),
    ).toEqual([B]);
    // キーの列と、選択式の列（値のないセルは、空）にも使える。
    expect(await keys({ filters: [{ cellId: "key", empty: false, contains: "shop" }] })).toEqual(SHOPS);
    expect(await keys({ filters: [{ cellId: "key", empty: true }] })).toEqual([]);
  });

  it("empty が true / false でない、条件が 1 つもない、は invalid で断る", async () => {
    await open([]);
    await expect(keys({ filters: [{ cellId: "text@ko", empty: "yes" }] })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("empty は true か false") });
    await expect(keys({ filters: [{ cellId: "text@ko" }] })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("values、contains、empty のいずれか") });
  });
});
