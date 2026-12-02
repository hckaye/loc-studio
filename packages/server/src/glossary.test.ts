/**
 * 用語集（用語集のリソースの行、用語の印の付いた行、用語ソースの用語）と、それを使う記法・検証・生成器・サービス層の glossary。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GlossaryEntry, Plugin, TextToken } from "@loc-studio/sdk";
import type { CallContext, Workspace } from "./api-types.js";
import { dispatch } from "./rpc.js";
import { CHAPTER, makeTestProject, UI } from "./testing.js";
import type { TestProject } from "./testing.js";

const GLOSSARY = "Assets/Glossary/terms.csv";
const GLOSSARY_CSV = ["ID,JP,EN,CN,KR", "TERM_HERB,薬草,herb,药草,약초", "TERM_CLINIC, 診療所 ,clinic,,", "TERM_EMPTY,,,,", ""].join("\n");

/** 用語ソースの返す値と、呼ばれた回数（テストごとに入れ替える）。 */
const provider = {
  calls: 0,
  fail: false,
  entries: [] as unknown[],
  cacheSeconds: 300 as number | undefined,
};
/** 用語の確認のバリデータを呼んだ回数（検証の結果を使い回しているかを数える）。 */
const spyCalls = { n: 0 };
/** 用語集を受け取った生成器の記録。 */
const genSeen: { withGlossary: boolean[]; plain: boolean[] } = { withGlossary: [], plain: [] };

const testPlugin: Plugin = {
  name: "glossary-test",
  // プロジェクトのプラグインの記法（同梱の記法よりあとに登録される）。{{名前}} を変数にする。
  syntaxes: [
    {
      id: "test.mustache",
      tokenize: (text) =>
        [...text.matchAll(/\{\{[^{}]*\}\}/g)].map((m) => ({ kind: "variable" as const, value: m[0], range: { start: m.index, end: m.index + m[0].length } })),
    },
  ],
  // 読めないリソースを作るフォーマット（設定で選んだリソースだけに使う）。
  formats: [
    {
      id: "test.broken",
      match: () => false,
      parse: () => {
        throw new Error("このファイルは壊れています");
      },
      apply: () => new Uint8Array(),
    },
  ],
  glossaries: [
    {
      id: "test.terms",
      get cacheSeconds() {
        return provider.cacheSeconds;
      },
      async terms(ctx) {
        provider.calls++;
        if (provider.fail) throw new Error("API が 503 を返しました");
        expect(ctx.options).toEqual({ region: "jp" });
        expect(ctx.languages.map((l) => l.id)).toEqual(["ja", "JaEnglish", "zh-Hans", "ko"]);
        return provider.entries as GlossaryEntry[];
      },
    },
  ],
  validators: [
    {
      // 本文の中の用語ごとに指摘を出す（検証に用語のトークンが渡ることと、用語集が変わったら確かめ直すことを見る）。
      id: "test.termSpy",
      label: "用語の確認",
      version: "1",
      severity: "info",
      validate: ({ tokens, entry }) => [
        ...(spyCalls.n++, []),
        ...tokens.filter((t) => t.term).map((t) => ({ code: "term", message: `用語 ${t.value}（${t.term!.key}）` })),
        ...(entry.term ? [{ code: "term-row", message: "この行は用語" }] : []),
      ],
    },
  ],
  generators: [
    {
      id: "test.termGen",
      version: "1",
      usesGlossary: true,
      cacheParams: () => ({}),
      input(ctx) {
        genSeen.withGlossary.push(ctx.glossary !== undefined);
        if (!ctx.language) return null;
        const text = ctx.row.text(ctx.language.id) ?? "";
        const keys = ctx.glossary?.find(text, ctx.language.id).map((m) => m.term.key) ?? [];
        return { text, language: ctx.language.id, ...(keys.length > 0 ? { extra: { keys } } : {}) };
      },
      run: async (inputs) => inputs.map((i) => ({ value: JSON.stringify(i.extra?.["keys"] ?? []) })),
    },
    {
      id: "test.plainGen",
      version: "1",
      cacheParams: () => ({}),
      input(ctx) {
        genSeen.plain.push(ctx.glossary !== undefined);
        return null;
      },
      run: async () => [],
    },
  ],
};

let tp: TestProject;
let ws: Workspace;

async function setup(extra: Record<string, unknown> = {}): Promise<void> {
  await tp.write(GLOSSARY, GLOSSARY_CSV);
  const config = JSON.parse(await tp.read("loc-studio.project.json")) as Record<string, any>;
  const format = config.formats[0];
  await tp.patchConfig({
    tree: { use: "builtin.globTree", options: { include: ["Assets/Text/**/*.csv", "Assets/Glossary/**/*.csv"], glossary: ["Assets/Glossary/**"] } },
    formats: [{ ...format, options: { ...format.options, term: { keys: ["UI_GOLD"] } } }],
    syntaxes: ["builtin.braces", "builtin.tags", "builtin.glossary"],
    glossaries: [{ use: "test.terms", options: { region: "jp" } }],
    validators: [{ use: "test.termSpy", languages: ["ja"] }],
    generators: { tg: "test.termGen", pg: "test.plainGen" },
    columns: [...config.columns, { id: "tg", kind: "generated", scope: "language", generator: "tg", languages: ["ja"] }, { id: "pg", kind: "generated", scope: "language", generator: "pg", languages: ["ja"] }],
    ...extra,
  });
  ws = await tp.open();
}

beforeEach(async () => {
  provider.calls = 0;
  provider.fail = false;
  provider.cacheSeconds = 300;
  provider.entries = [{ key: "EXT_CAPITAL", text: { ja: "王都", JaEnglish: "capital", fr: "capitale" } }];
  genSeen.withGlossary = [];
  genSeen.plain = [];
  tp = await makeTestProject({ plugins: [testPlugin] });
});
afterEach(async () => {
  await tp.cleanup();
});

/** 生成を始めて、ジョブがあれば終わるまで待つ。失敗がないことも確かめる。 */
const generateAll = async (columnId: string, resourceId: string): Promise<void> => {
  const res = await ws.generate({ columnId, scope: "resource", resourceId, languages: ["ja"] });
  if (res.jobId) {
    const job = await ws.waitForJob(res.jobId);
    expect([job.status, job.failed]).toEqual(["done", 0]);
  }
};

const issuesOf = async (resourceId: string, key: string, cellId: string): Promise<string[]> => {
  const res = await ws.rows({ resourceId, languages: ["ja"], offset: 0, limit: 100 });
  return (res.rows.find((r) => r.key === key)?.cells[cellId]?.issues ?? []).map((i) => i.message);
};

describe("用語集の中身", () => {
  it("用語集のリソースの行、用語の印の付いた行、用語ソースの用語を、この順に返す（空の表記と、表記のない行は入れない）", async () => {
    await setup();
    expect((await ws.glossary()).terms).toEqual([
      { resourceId: GLOSSARY, key: "TERM_HERB", text: { ja: "薬草", JaEnglish: "herb", "zh-Hans": "药草", ko: "약초" } },
      { resourceId: GLOSSARY, key: "TERM_CLINIC", text: { ja: "診療所", JaEnglish: "clinic" } },
      { resourceId: UI, key: "UI_GOLD", text: { ja: "所持金：{gold} G", JaEnglish: "Gold: {gold} G", "zh-Hans": "持有金：{gold} G", ko: "소지금: {gold} G" } },
      // 用語ソースの用語。プロジェクトにない言語（fr）の表記は捨てる。
      { source: "test.terms", key: "EXT_CAPITAL", text: { ja: "王都", JaEnglish: "capital" } },
    ]);
  });

  it("text と language を渡すと、本文に出てくる用語だけを、出てくる順に 1 回ずつ返し、見つけた位置も返す", async () => {
    await setup();
    const res = await ws.glossary({ text: "王都の診療所で薬草と薬草を買う", language: "ja", languages: ["ja", "ko"] });
    expect(res.terms).toEqual([
      { source: "test.terms", key: "EXT_CAPITAL", text: { ja: "王都" } },
      { resourceId: GLOSSARY, key: "TERM_CLINIC", text: { ja: "診療所" } },
      { resourceId: GLOSSARY, key: "TERM_HERB", text: { ja: "薬草", ko: "약초" } },
    ]);
    expect(res.matches).toEqual([
      { start: 0, end: 2, term: 0 },
      { start: 3, end: 6, term: 1 },
      { start: 7, end: 9, term: 2 },
      { start: 10, end: 12, term: 2 },
    ]);
  });

  it("引数の誤りは invalid で断り、直し方を伝える", async () => {
    await setup();
    await expect(ws.glossary({ languages: ["fr"] })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("言語 \"fr\" はプロジェクトにありません") });
    await expect(ws.glossary({ text: "王都" })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("（language）も指定してください") });
    await expect(ws.glossary({ language: "ja" })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("text と一緒に") });
  });

  it("用語の行の未保存の編集は、そのまま用語集の表記になる", async () => {
    await setup();
    await ws.setText({ resourceId: GLOSSARY, key: "TERM_HERB", language: "JaEnglish", value: "medicinal herb" });
    expect((await ws.glossary({ languages: ["JaEnglish"] })).terms[0]).toEqual({ resourceId: GLOSSARY, key: "TERM_HERB", text: { JaEnglish: "medicinal herb" } });
  });

  it("用語集のファイルを外で書き換えると、次の読み出しから新しい用語になる", async () => {
    await setup();
    expect((await ws.glossary()).terms.map((t) => t.key)).toContain("TERM_CLINIC");
    await tp.write(GLOSSARY, ["ID,JP,EN,CN,KR", "TERM_HERB,薬草,herb,药草,약초", "TERM_CAVE,洞窟,cave,,", ""].join("\n"));
    expect((await ws.glossary()).terms.filter((t) => t.resourceId === GLOSSARY).map((t) => t.key)).toEqual(["TERM_HERB", "TERM_CAVE"]);
  });

  it("ツリーのリソースに用語集の印が、行に用語の印が付く", async () => {
    await setup();
    const tree = await ws.tree();
    const glossaryNode = tree[0]?.children?.find((n) => n.name === "Glossary")?.children?.[0];
    expect(glossaryNode?.resource).toEqual({ id: GLOSSARY, path: GLOSSARY, name: "terms.csv", glossary: true });
    const rows = (await ws.rows({ resourceId: UI, languages: ["ja"], offset: 0, limit: 10 })).rows;
    expect(rows.filter((r) => r.term).map((r) => r.key)).toEqual(["UI_GOLD"]);
    const glossaryRows = (await ws.rows({ resourceId: GLOSSARY, languages: ["ja"], offset: 0, limit: 10 })).rows;
    expect(glossaryRows.map((r) => [r.key, r.term === true])).toEqual([
      ["TERM_HERB", true],
      ["TERM_CLINIC", true],
      ["TERM_EMPTY", true],
    ]);
  });
});

describe("用語ソース", () => {
  it("用語ソースの結果は cacheSeconds のあいだ覚えておき、0 なら毎回呼ぶ", async () => {
    await setup();
    await ws.glossary();
    await ws.glossary();
    expect(provider.calls).toBe(1);
    provider.cacheSeconds = 0;
    await ws.glossary();
    await ws.glossary();
    expect(provider.calls).toBe(3);
  });

  it("プラグインを読み直すと、覚えていた結果を捨てて呼び直す", async () => {
    await setup();
    await ws.glossary();
    provider.entries = [{ key: "EXT_FOREST", text: { ja: "森" } }];
    expect((await ws.glossary()).terms.at(-1)?.key).toBe("EXT_CAPITAL");
    await ws.reloadPlugins();
    expect((await ws.glossary()).terms.at(-1)).toEqual({ source: "test.terms", key: "EXT_FOREST", text: { ja: "森" } });
    expect(provider.calls).toBe(2);
  });

  it("失敗したら警告にして、前に読めた用語を使う", async () => {
    await setup();
    provider.cacheSeconds = 0;
    await ws.glossary();
    provider.fail = true;
    expect((await ws.glossary()).terms.at(-1)?.key).toBe("EXT_CAPITAL");
    expect((await ws.info()).warnings.join("\n")).toContain('用語ソース "test.terms" の terms が失敗しました: API が 503 を返しました（前に読めた用語を使います）');
  });

  it("初めから失敗したら、その用語ソースの用語なしで用語集を作る", async () => {
    provider.fail = true;
    await setup();
    expect((await ws.glossary()).terms.map((t) => t.key)).toEqual(["TERM_HERB", "TERM_CLINIC", "UI_GOLD"]);
    expect((await ws.info()).warnings.join("\n")).toContain("（この用語ソースの用語は使いません）");
  });

  it("ID が空か重複した用語と、プロジェクトの言語の表記がない用語は捨てて、数を警告に出す", async () => {
    provider.entries = [
      { key: "EXT_CAPITAL", text: { ja: "王都" } },
      { key: "", text: { ja: "空" } },
      { key: "EXT_CAPITAL", text: { ja: "重複" } },
      { key: "EXT_FR", text: { fr: "rien" } },
      { key: "EXT_BLANK", text: { ja: "  " } },
      "形の違う値",
    ];
    await setup();
    expect((await ws.glossary()).terms.filter((t) => t.source !== undefined)).toEqual([{ source: "test.terms", key: "EXT_CAPITAL", text: { ja: "王都" } }]);
    expect((await ws.info()).warnings.join("\n")).toContain('用語ソース "test.terms" が返した用語のうち 5 件は');
  });

  it("登録されていない用語ソースを設定に書くと、警告が出る", async () => {
    await setup({ glossaries: [{ use: "test.nope" }] });
    expect((await ws.info()).warnings.join("\n")).toContain('設定の glossaries[0] にある glossary "test.nope" は登録されていません');
    expect((await ws.glossary()).terms.some((t) => t.source !== undefined)).toBe(false);
  });
});

describe("用語集を使う記法と検証", () => {
  it("tokens に language を渡すと、用語に term が付く（渡さなければ付かない）", async () => {
    await setup();
    const [withLang] = await ws.tokens({ resourceId: CHAPTER, texts: ["王都の診療所だ、{player}。"], language: "ja" });
    expect(withLang!.map((t: TextToken) => [t.kind, t.value, t.term ?? null])).toEqual([
      ["text", "王都", { source: "test.terms", key: "EXT_CAPITAL" }],
      ["text", "の", null],
      ["text", "診療所", { resourceId: GLOSSARY, key: "TERM_CLINIC" }],
      ["text", "だ、", null],
      ["variable", "{player}", null],
      ["text", "。", null],
    ]);
    const [noLang] = await ws.tokens({ resourceId: CHAPTER, texts: ["王都の診療所だ"] });
    expect(noLang!.some((t) => t.term)).toBe(false);
    await expect(ws.tokens({ resourceId: CHAPTER, texts: ["x"], language: "fr" })).rejects.toMatchObject({ code: "invalid" });
  });

  it("検証に用語のトークンと行の用語の印が渡り、用語集が変わると確かめ直す", async () => {
    await setup();
    // CH01_INTRO_003 の日本語は「王都の外れにある診療所だ。…」
    expect(await issuesOf(CHAPTER, "CH01_INTRO_003", "text@ja")).toEqual(["用語 王都（EXT_CAPITAL）", "用語 診療所（TERM_CLINIC）"]);
    expect(await issuesOf(UI, "UI_GOLD", "text@ja")).toEqual(["この行は用語"]);
    // 用語集から「診療所」を消すと、本文は変わらなくても結果が変わる。
    await tp.write(GLOSSARY, ["ID,JP,EN,CN,KR", "TERM_HERB,薬草,herb,药草,약초", ""].join("\n"));
    expect(await issuesOf(CHAPTER, "CH01_INTRO_003", "text@ja")).toEqual(["用語 王都（EXT_CAPITAL）"]);
  });

  it("設定の syntaxes に用語の記法がなければ、用語集を作らない（用語ソースも呼ばない）", async () => {
    await setup({ syntaxes: ["builtin.braces"], generators: {}, columns: null });
    expect(await issuesOf(CHAPTER, "CH01_INTRO_003", "text@ja")).toEqual([]);
    expect(provider.calls).toBe(0);
  });
});

describe("設定に syntaxes がないとき", () => {
  it("登録された記法のうち、用語集を使わないものだけを使い、用語集は作らない（用語ソースも呼ばない）", async () => {
    await setup({ syntaxes: null, generators: {}, columns: null });
    // プロジェクトのプラグインの記法と同梱の記法は使い、「王都」（用語ソースの用語）には印を付けない。
    const [tokens] = await ws.tokens({ resourceId: CHAPTER, texts: ["{{王都}}と王都{x}"], language: "ja" });
    expect(tokens!.map((t: TextToken) => [t.kind, t.value, t.term?.key ?? null])).toEqual([
      ["variable", "{{王都}}", null],
      ["text", "と王都", null],
      ["variable", "{x}", null],
    ]);
    expect(await issuesOf(CHAPTER, "CH01_INTRO_003", "text@ja")).toEqual([]);
    expect(provider.calls).toBe(0);
  });
});

describe("読めないリソース", () => {
  it("読めないリソースがあっても、ほかのリソースの表示と検証は続け、そのリソースの用語は入れずに警告を出す", async () => {
    const BROKEN = "Assets/Text/broken.csv";
    await tp.write(BROKEN, "ID,JP\nX,壊れた\n");
    const config = JSON.parse(await tp.read("loc-studio.project.json")) as Record<string, any>;
    await setup({ formats: [{ use: "test.broken", match: "**/broken.csv" }, ...config.formats] });
    expect(await issuesOf(CHAPTER, "CH01_INTRO_003", "text@ja")).toEqual(["用語 王都（EXT_CAPITAL）", "用語 診療所（TERM_CLINIC）"]);
    expect((await ws.glossary()).terms.map((t) => t.key)).toEqual(["TERM_HERB", "TERM_CLINIC", "EXT_CAPITAL"]);
    expect((await ws.info()).warnings.join("\n")).toContain(`用語集を作るときに、リソース "${BROKEN}" を読めなかったため、その用語は使いません: このファイルは壊れています`);
    // 読めないリソースそのものは、これまでどおり失敗として伝える。
    await expect(ws.rows({ resourceId: BROKEN, languages: ["ja"], offset: 0, limit: 10 })).rejects.toMatchObject({ code: "failed", message: expect.stringContaining("このファイルは壊れています") });
  });
});

describe("用語集を使う生成器", () => {
  it("usesGlossary の生成器にだけ用語集を渡し、本文に出てくる用語を入力に入れられる", async () => {
    await setup();
    await generateAll("tg", CHAPTER);
    const rows = (await ws.rows({ resourceId: CHAPTER, languages: ["ja"], offset: 0, limit: 100 })).rows;
    const value = (key: string) => rows.find((r) => r.key === key)?.cells["tg@ja"]?.value;
    expect(value("CH01_INTRO_003")).toBe(JSON.stringify(["EXT_CAPITAL", "TERM_CLINIC"]));
    expect(value("CH01_INTRO_001")).toBe("[]");
    expect(genSeen.withGlossary.length).toBeGreaterThan(0);
    expect(genSeen.withGlossary.every(Boolean)).toBe(true);
    expect(genSeen.plain.length).toBeGreaterThan(0);
    expect(genSeen.plain.some(Boolean)).toBe(false);
  });

  it("用語の訳語が変わると、その用語の出てくる行の生成結果は「変更あり」になる", async () => {
    await setup();
    await generateAll("tg", CHAPTER);
    provider.entries = [];
    await ws.reloadPlugins();
    const rows = (await ws.rows({ resourceId: CHAPTER, languages: ["ja"], offset: 0, limit: 100 })).rows;
    expect(rows.find((r) => r.key === "CH01_INTRO_003")?.cells["tg@ja"]?.generated).toBe("stale");
    // 用語の出てこない行の入力は変わらない。
    expect(rows.find((r) => r.key === "CH01_INTRO_001")?.cells["tg@ja"]?.generated).toBe("fresh");
  });
});

describe("Web モードの見えるリソース", () => {
  it("役割の resources で見えないリソースの用語は返さない（用語ソースの用語は返す）", async () => {
    await setup({ roles: { vendor: { can: ["edit"], resources: ["Assets/Text/**"] } } });
    const vendor: CallContext = { user: { name: "v" }, role: "vendor" };
    const r = await dispatch(ws, "glossary", {}, vendor);
    expect("result" in r ? (r.result as { terms: { key: string }[] }).terms.map((t) => t.key) : r).toEqual(["UI_GOLD", "EXT_CAPITAL"]);
    const t = await dispatch(ws, "tokens", { resourceId: CHAPTER, texts: ["診療所と王都"], language: "ja" }, vendor);
    expect("result" in t ? (t.result as TextToken[][])[0]!.filter((x) => x.term).map((x) => x.value) : t).toEqual(["王都"]);
  });

  it("見える用語集の違う利用者が交互に開いても、それぞれの検証の結果を覚えていて、確かめ直さない", async () => {
    await setup({ roles: { vendor: { can: ["edit"], resources: ["Assets/Text/**"] } }, generators: {}, columns: null });
    const vendor: CallContext = { user: { name: "v" }, role: "vendor" };
    const issues = async (call: CallContext | undefined): Promise<string[]> => {
      const params = { resourceId: CHAPTER, languages: ["ja"], offset: 0, limit: 100 };
      const res = call ? await dispatch(ws, "rows", params, call) : { result: await ws.rows(params) };
      if (!("result" in res)) throw new Error(JSON.stringify(res));
      const row = (res.result as Awaited<ReturnType<Workspace["rows"]>>).rows.find((r) => r.key === "CH01_INTRO_003");
      return (row?.cells["text@ja"]?.issues ?? []).map((i) => i.message);
    };
    const calls = async <T,>(fn: () => Promise<T>): Promise<[T, number]> => {
      const before = spyCalls.n;
      const result = await fn();
      return [result, spyCalls.n - before];
    };
    // vendor には用語集のリソース（Assets/Glossary）が見えないので、「診療所」は用語にならない。
    const [admin1, adminCalls] = await calls(() => issues(undefined));
    expect(admin1).toEqual(["用語 王都（EXT_CAPITAL）", "用語 診療所（TERM_CLINIC）"]);
    expect(adminCalls).toBeGreaterThan(0);
    const [vendor1, vendorCalls] = await calls(() => issues(vendor));
    expect(vendor1).toEqual(["用語 王都（EXT_CAPITAL）"]);
    expect(vendorCalls).toBe(adminCalls);
    // 交互にもう一度開いても、どちらも確かめ直さない。
    expect(await calls(() => issues(undefined))).toEqual([admin1, 0]);
    expect(await calls(() => issues(vendor))).toEqual([vendor1, 0]);
  });

  it("生成器に渡す用語集は、見えるリソースによらない（見えないリソースの用語も入り、ほかの人が生成した結果は「最新」のまま）", async () => {
    await setup({ roles: { vendor: { can: ["edit", "run"], resources: ["Assets/Text/**"] } } });
    const vendor: CallContext = { user: { name: "v" }, role: "vendor" };
    const cellOf = async (call: CallContext | undefined) => {
      const res = call
        ? await dispatch(ws, "rows", { resourceId: CHAPTER, languages: ["ja"], offset: 0, limit: 100 }, call)
        : { result: await ws.rows({ resourceId: CHAPTER, languages: ["ja"], offset: 0, limit: 100 }) };
      if (!("result" in res)) throw new Error(JSON.stringify(res));
      const cell = (res.result as Awaited<ReturnType<Workspace["rows"]>>).rows.find((r) => r.key === "CH01_INTRO_003")?.cells["tg@ja"];
      return [cell?.value, cell?.generated];
    };
    // 管理者（呼び出しの外）が生成した結果は、見えないリソース（Assets/Glossary）の用語 TERM_CLINIC を含み、vendor から見ても「最新」。
    await generateAll("tg", CHAPTER);
    expect(await cellOf(undefined)).toEqual([JSON.stringify(["EXT_CAPITAL", "TERM_CLINIC"]), "fresh"]);
    expect(await cellOf(vendor)).toEqual([JSON.stringify(["EXT_CAPITAL", "TERM_CLINIC"]), "fresh"]);
    // vendor が生成しても、入力は管理者と同じなので、すべて覚えている結果を使い、生成し直さない。
    const gen = await dispatch(ws, "generate", { columnId: "tg", scope: "resource", resourceId: CHAPTER, languages: ["ja"] }, vendor);
    if (!("result" in gen)) throw new Error(JSON.stringify(gen));
    const res = gen.result as { total: number; cached: number; toRun: number };
    expect(res.total).toBeGreaterThan(0);
    expect([res.cached, res.toRun]).toEqual([res.total, 0]);
    expect(await cellOf(undefined)).toEqual([JSON.stringify(["EXT_CAPITAL", "TERM_CLINIC"]), "fresh"]);
  });
});
