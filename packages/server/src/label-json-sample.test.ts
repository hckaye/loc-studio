/**
 * サンプルプロジェクト sample_projects/label-json（1 ファイルに複数のラベルが入る JSON を、プロジェクト向けのプラグインで扱う）を、
 * サービス層から通して動かす。プラグイン、設定、JSON のファイルは、サンプルのものをそのまま一時フォルダに写して使う。
 * 外部の HTTP だけを、手元に立てた OpenAI 互換のサーバーに置き換える。
 */
import http from "node:http";
import type { AddressInfo } from "node:net";
import { cp } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TreeNodeInfo, Workspace } from "./api-types.js";
import { makeTestProject } from "./testing.js";
import type { TestProject } from "./testing.js";

const SAMPLE = fileURLToPath(new URL("../../../sample_projects/label-json", import.meta.url));
const CH1 = "texts/scenario/chapter01.json";
const CH2 = "texts/scenario/chapter02.json";
const MENU = "texts/ui/menu.json";
const TERMS = "texts/glossary/terms.json";

/**
 * 手元の OpenAI 互換のサーバー。受けた要求を覚える。
 * - 判定（モデルが "mock-judge"）: judge が決めた返事を返す（既定は、訳文に「포션」があれば NG、なければ OK）。
 * - 逆翻訳（それ以外のモデル）: 「訳:<本文>」を返す（prefix を変えると、「訳:」の代わりにその文字）。
 * calls には、受けた順に、モデルと推論の強さ（reasoning_effort。なければ undefined）を覚える。
 */
class MockLlm {
  readonly requests: { system: string; user: string }[] = [];
  readonly judgeRequests: { system: string; user: string }[] = [];
  readonly calls: { model: string; effort: string | undefined }[] = [];
  prefix = "訳:";
  judge: (user: string) => string = (user) => (user.includes("포션") ? "NG\n「체력」の訳が不自然です。\n言い換えを検討してください。" : "OK\n意味は合っています。");
  private server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk: Buffer) => (raw += chunk.toString("utf8")));
    req.on("end", () => {
      const body = JSON.parse(raw) as { model: string; reasoning_effort?: string; messages: { content: string }[] };
      this.calls.push({ model: body.model, effort: body.reasoning_effort });
      const request = { system: body.messages[0]?.content ?? "", user: body.messages[1]?.content ?? "" };
      const judging = body.model === "mock-judge";
      (judging ? this.judgeRequests : this.requests).push(request);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ message: { content: judging ? this.judge(request.user) : `${this.prefix}${request.user}` } }] }));
    });
  });
  url = "";
  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/v1`;
  }
  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}

let tp: TestProject;
let llm: MockLlm;
let ws: Workspace;
beforeEach(async () => {
  llm = new MockLlm();
  await llm.start();
  tp = await makeTestProject({ sample: false });
  await cp(SAMPLE, tp.root, { recursive: true });
  // 逆翻訳と判定の接続先だけを、手元のサーバーにする。
  await tp.patchConfig({
    generators: {
      backJa: { use: "labeljson.backTranslate", options: { endpoint: llm.url, model: "mock", target: "日本語", targetLanguage: "Japanese" } },
      judge: { use: "labeljson.judge", options: { endpoint: llm.url, model: "mock-judge", source: "日本語", sourceLanguage: "Japanese" } },
    },
  });
  ws = await tp.open();
});
afterEach(async () => {
  await tp.cleanup();
  await llm.stop();
});

/** ツリーを、字下げした名前の並びにする（フォルダは末尾に "/"、単語帳は「（単語帳）」）。 */
const outline = (nodes: TreeNodeInfo[], depth = 0): string[] =>
  nodes.flatMap((n) => [`${"  ".repeat(depth)}${n.name}${n.kind === "folder" ? "/" : ""}${n.resource?.glossary ? "（単語帳）" : ""}`, ...outline(n.children ?? [], depth + 1)]);

const LANGUAGES = ["Japanese", "Korean", "British", "English", "Spanish", "Chinese", "Taiwanese"];
const rowsOf = async (resourceId: string, languages = LANGUAGES) => (await ws.rows({ resourceId, languages, offset: 0, limit: 100 })).rows;
const cellsOf = async (resourceId: string, cellId: string) => Object.fromEntries((await rowsOf(resourceId)).map((r) => [r.key, r.cells[cellId]]));
const linesOf = async (rel: string): Promise<string[]> => (await tp.read(rel)).split("\n");
/** 生成を始め、ジョブがあれば終わるまで待つ。 */
async function generateAll(): Promise<{ total: number; cached: number; toRun: number }> {
  const r = await ws.generate({ columnId: "backJa", scope: "project", languages: LANGUAGES });
  if (r.jobId) {
    const job = await ws.waitForJob(r.jobId);
    expect(job.error).toBeUndefined();
  }
  return { total: r.total, cached: r.cached, toRun: r.toRun };
}

describe("サンプルプロジェクト label-json", () => {
  it("警告なしで開き、プロジェクトのプラグインの実装を使う", async () => {
    const info = await ws.info();
    expect(info.warnings).toEqual([]);
    expect(info.pluginErrors).toEqual([]);
    expect(info.columns.map((c) => `${c.id}:${c.kind}`)).toEqual(["key:key", "text:text", "status:meta", "modifiedAt:meta", "backJa:generated", "judge:generated"]);
    expect(info.renderers.map((r) => r.id)).toEqual(["labeljson.text"]);
    expect(info.filters).toEqual([
      { id: "notBackTranslated", label: "逆翻訳未生成", description: "訳文が入力済みで逆翻訳が未生成の行のみ表示", scope: "language" },
      { id: "backPending", label: "逆翻訳が必要", description: "訳文が入力済みで、逆翻訳が未生成か、生成後に訳文が変更された行のみ表示", scope: "language" },
      { id: "backDone", label: "逆翻訳済み", description: "訳文が入力済みで、逆翻訳が最新の行のみ表示", scope: "language" },
    ]);
  });

  describe("ツリー", () => {
    it("フォルダの階層のまま JSON を並べる。プラグインの設定の名前の条件に合わないフォルダとファイルは出さず、単語帳のフォルダのファイルに印を付ける", async () => {
      // 出さないもの: _draft/（既定の「_*」）、debug/（設定ファイルで足した）、chapter01.backup.json（除くファイルの名前）、readme.txt（JSON でない）。
      expect(outline(await ws.tree())).toEqual(["glossary/", "  terms.json（単語帳）", "scenario/", "  chapter01.json", "  chapter02.json", "ui/", "  menu.json"]);
    });

    it("プラグインの設定を変えると、ツリーの対象が変わる（除くフォルダを減らす、対象にするフォルダを絞る、単語帳にする名前を変える）", async () => {
      await ws.setPluginSettings({ plugin: "labeljson", values: { excludeDirs: "_*" } });
      expect(outline(await ws.tree())).toEqual(["debug/", "  test.json", "glossary/", "  terms.json（単語帳）", "scenario/", "  chapter01.json", "  chapter02.json", "ui/", "  menu.json"]);
      await ws.setPluginSettings({ plugin: "labeljson", values: { includeDirs: "ui, glossary", glossaryNames: "menu.*" } });
      expect(outline(await ws.tree())).toEqual(["glossary/", "  terms.json", "ui/", "  menu.json（単語帳）"]);
      await ws.setPluginSettings({ plugin: "labeljson", values: { includeDirs: "", excludeFiles: "chapter0?.json", glossaryNames: "glossary*" } });
      expect(outline(await ws.tree())).toEqual(["debug/", "  test.json", "glossary/", "  terms.json（単語帳）", "scenario/", "  chapter01.backup.json", "ui/", "  menu.json"]);
    });
  });

  describe("フォーマット", () => {
    it("1 つのファイルの複数のラベルを行にし、言語ごとの本文と、ステータスと更新日時を読む", async () => {
      const rows = await rowsOf(CH1);
      expect(rows.map((r) => r.key)).toEqual(["GREETING_MORNING", "SHOP_WELCOME", "POTION_DESC"]);
      const row = rows[0]!;
      expect(row.cells["text@Japanese"]!.value).toBe("おはよう、{勇者|ゆうしゃ}よ。");
      expect(row.cells["text@Korean"]!.value).toBe("좋은 아침이다, 용사여.");
      expect(row.cells["status@Korean"]).toMatchObject({ value: "in-review" });
      expect(row.cells["modifiedAt@Korean"]).toMatchObject({ value: "2026-12-02T08:40:00.000Z" });
      // 言語の要素のない言語は、空の本文と、既定のステータス。
      const thanks = (await rowsOf(CH2)).find((r) => r.key === "GATE_THANKS")!;
      expect(thanks.cells["text@Korean"]!.value).toBe("");
      expect(thanks.cells["status@Korean"]!.value).toBe("todo");
    });

    it("本文を保存すると、その言語の要素の、変えた値だけを書き換える（ほかの行は 1 文字も変えない）。フックが、ステータスをレビュー待ちにし、更新日時を入れる", async () => {
      const before = await linesOf(CH1);
      await ws.setText({ resourceId: CH1, key: "SHOP_WELCOME", language: "Korean", value: "<color=yellow>왕도</color>의 도구점에 어서 오세요.<wait=0.5>무엇을 찾으세요?" });
      // 確定しただけでは、ファイルもステータスも変わらない。
      expect(await linesOf(CH1)).toEqual(before);
      expect(await ws.save({ resourceId: CH1 })).toEqual({ saved: 1, conflicts: [] });
      const after = await linesOf(CH1);
      const changed = after.flatMap((line, i) => (line === before[i] ? [] : [i]));
      expect(after).toHaveLength(before.length);
      expect(changed).toHaveLength(1);
      expect(before[changed[0]!]).toBe('      { "kind": "Korean", "text": "", "status": "todo" },');
      expect(after[changed[0]!]).toMatch(
        /^ {6}\{ "kind": "Korean", "text": "<color=yellow>왕도<\/color>의 도구점에 어서 오세요.<wait=0.5>무엇을 찾으세요\?", "status": "in-review", "modifiedAt": "\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z" \},$/,
      );
      const cells = (await rowsOf(CH1))[1]!.cells;
      expect(cells["status@Korean"]!.value).toBe("in-review");
      // 変えていない言語のステータスは、そのまま。
      expect(cells["status@English"]!.value).toBe("in-review");
      expect(cells["status@Japanese"]!.value).toBe("approved");
    });

    it("原文の言語の本文を保存したときは、更新日時だけを入れ、ステータスは変えない", async () => {
      await ws.setText({ resourceId: CH1, key: "GREETING_MORNING", language: "Japanese", value: "おはよう、{勇者|ゆうしゃ}。" });
      await ws.save({ resourceId: CH1 });
      const cells = (await rowsOf(CH1))[0]!.cells;
      expect(cells["status@Japanese"]!.value).toBe("approved");
      expect(cells["modifiedAt@Japanese"]!.value).not.toBe("2026-11-20T09:00:00.000Z");
      expect(String(cells["modifiedAt@Japanese"]!.value)).toMatch(/^\d{4}-\d\d-\d\dT/);
    });

    it("言語の要素のない行に訳文を入れると、その言語の要素を、ほかの要素と同じ並べ方で足す", async () => {
      await ws.setText({ resourceId: CH2, key: "GATE_THANKS", language: "Korean", value: "고마워. 조심해." });
      await ws.save({ resourceId: CH2 });
      const lines = await linesOf(CH2);
      const at = lines.findIndex((l) => l.includes('"kind": "Korean", "text": "고마워. 조심해."'));
      expect(lines[at - 1]).toBe('      { "kind": "English", "text": "", "status": "todo" },');
      expect(lines[at]).toMatch(/^ {6}\{ "kind": "Korean", "text": "고마워. 조심해.", "modifiedAt": "[^"]+", "status": "in-review" \}$/);
      expect(lines[at + 1]).toBe("    ]");
      // 書いたファイルは、JSON として読める。
      expect(() => JSON.parse(lines.join("\n"))).not.toThrow();
    });

    it("行の追加、キーの変更、削除を、ファイルの字下げに合わせて書く", async () => {
      await ws.editEntries({ resourceId: MENU, changes: [{ type: "add", key: "MENU_SAVE", after: "MENU_START", text: { Japanese: "セーブ" } }] });
      await ws.editEntries({ resourceId: MENU, changes: [{ type: "rename", key: "MENU_ITEMS", newKey: "MENU_BAG" }] });
      await ws.editEntries({ resourceId: MENU, changes: [{ type: "remove", key: "MENU_START" }] });
      expect(await tp.read(MENU)).toBe(
        [
          "[",
          "  {",
          '    "label": "MENU_SAVE",',
          '    "languages": [',
          '      { "kind": "Japanese", "text": "セーブ" }',
          "    ]",
          "  },",
          "  {",
          '    "label": "MENU_BAG",',
          '    "languages": [',
          '      { "kind": "Japanese", "text": "<icon=bag>もちもの", "status": "approved", "modifiedAt": "2026-11-18T09:01:00.000Z" },',
          '      { "kind": "Korean", "text": "소지품", "status": "in-review", "modifiedAt": "2026-12-02T08:50:00.000Z" },',
          '      { "kind": "English", "text": "<icon=bag>Items", "status": "in-review", "modifiedAt": "2026-12-02T03:30:00.000Z" }',
          "    ]",
          "  }",
          "]",
          "",
        ].join("\n"),
      );
      expect((await rowsOf(MENU)).map((r) => r.key)).toEqual(["MENU_SAVE", "MENU_BAG"]);
    });

    it("新しいリソースを作ると、空の配列のファイルができ、行を足せる。対象にならない名前の場所には作れない", async () => {
      await ws.createResource({ path: "texts/ui/shop.json" });
      expect(await tp.read("texts/ui/shop.json")).toBe("[]\n");
      await ws.editEntries({ resourceId: "texts/ui/shop.json", changes: [{ type: "add", key: "SHOP_BUY", text: { Japanese: "買う" } }] });
      expect(JSON.parse(await tp.read("texts/ui/shop.json"))).toEqual([{ label: "SHOP_BUY", languages: [{ kind: "Japanese", text: "買う" }] }]);
      await expect(ws.createResource({ path: "texts/debug/new.json" })).rejects.toThrow(/ツリーの対象外の名前/);
    });
  });

  describe("記法、単語帳、独自描画に渡すトークン", () => {
    it("本文のセルに、タグ、ルビの印、単語帳の単語の印の付いたトークンを添える（本文の列に独自描画があるため）", async () => {
      const row = (await rowsOf(CH1)).find((r) => r.key === "SHOP_WELCOME")!;
      // "<color=yellow>{王都|おうと}</color>の{道具屋|どうぐや}へようこそ。<wait=0.5>何をお探しですか？"
      expect(row.cells["text@Japanese"]!.tokens!.map((t) => [t.kind, t.value, t.term?.key ?? null])).toEqual([
        ["tag", "<color=yellow>", null],
        ["control", "{", null],
        ["text", "王都", "TERM_CAPITAL"],
        ["control", "|おうと}", null],
        ["tag", "</color>", null],
        ["text", "の", null],
        ["control", "{", null],
        ["text", "道具屋", null],
        ["control", "|どうぐや}", null],
        ["text", "へようこそ。", null],
        ["tag", "<wait=0.5>", null],
        ["text", "何をお探しですか？", null],
      ]);
      // 単語は、その言語の表記で探す（英語の本文では "Royal Capital"）。
      expect(row.cells["text@English"]!.tokens!.filter((t) => t.term).map((t) => [t.value, t.term!.key])).toEqual([["Royal Capital", "TERM_CAPITAL"]]);
      // 空の本文と、独自描画のない列には、トークンを添えない。
      expect(row.cells["text@Korean"]!.tokens).toBeUndefined();
      expect(row.cells["status@Japanese"]!.tokens).toBeUndefined();
    });

    it("単語帳のファイルの行は、すべて単語になる", async () => {
      expect((await rowsOf(TERMS)).map((r) => [r.key, r.term])).toEqual([
        ["TERM_CAPITAL", true],
        ["TERM_POTION", true],
        ["TERM_HERO", true],
      ]);
      expect((await rowsOf(CH1)).some((r) => r.term)).toBe(false);
      const glossary = await ws.glossary({ languages: ["Japanese", "Korean"] });
      expect(glossary.terms.map((t) => [t.key, t.text])).toEqual([
        ["TERM_CAPITAL", { Japanese: "王都", Korean: "왕도" }],
        ["TERM_POTION", { Japanese: "ポーション", Korean: "포션" }],
        ["TERM_HERO", { Japanese: "勇者", Korean: "용사" }],
      ]);
    });
  });

  describe("検証", () => {
    it("訳文と、基にする言語の本文で、タグの数が合わないセルを指摘する。ルビの印は、数に入れない", async () => {
      const issues = async (resourceId: string, key: string, cellId: string) => ((await cellsOf(resourceId, cellId))[key]!.issues ?? []).map((i) => `${i.code}: ${i.message}`);
      // 英語は、基にする日本語にある <b> と </b> がない。
      expect(await issues(CH1, "POTION_DESC", "text@English")).toEqual([
        "tag-count: タグ <b> の数が日本語の本文と一致しません（日本語 1 個、この本文 0 個）。",
        "tag-count: タグ </b> の数が日本語の本文と一致しません（日本語 1 個、この本文 0 個）。",
      ]);
      // 韓国語は、基にする言語が英語なので、英語と比べる。
      expect(await issues(CH1, "POTION_DESC", "text@Korean")).toEqual([
        "tag-count: タグ <b> の数が英語の本文と一致しません（英語 0 個、この本文 1 個）。",
        "tag-count: タグ </b> の数が英語の本文と一致しません（英語 0 個、この本文 1 個）。",
      ]);
      // 日本語にはルビが 4 つあり、英語にはないが、タグの数（<b> と </b>）は同じなので、指摘しない。
      expect(await issues(CH2, "GATE_GUARD", "text@English")).toEqual([]);
      // タグの値（<color=yellow> の yellow）と並びは見ない。数が同じなら、指摘しない。
      expect(await issues(CH1, "SHOP_WELCOME", "text@English")).toEqual([]);
    });
  });

  describe("逆翻訳（まとめての生成は、ステータスがレビュー待ちの訳文だけ）", () => {
    it("プロジェクト全体の生成で、レビュー待ちの訳文だけを LLM に送り、結果を逆翻訳の列に出す。同じ訳文は、もう送らない", async () => {
      // レビュー待ち: 英語 3 件（SHOP_WELCOME、POTION_DESC、MENU_ITEMS）、韓国語 3 件（GREETING_MORNING、POTION_DESC、MENU_ITEMS）。
      expect(await generateAll()).toEqual({ total: 6, cached: 0, toRun: 6 });
      expect(llm.requests.map((r) => r.user).sort()).toEqual(
        [
          "<b>포션</b>은 체력을 <color=green>50</color> 회복한다.",
          "<icon=bag>Items",
          "A Potion restores <color=green>50</color> HP.",
          "Welcome to the item shop of the <color=yellow>Royal Capital</color>.<wait=0.5>What are you looking for?",
          "소지품",
          "좋은 아침이다, 용사여.",
        ].sort(),
      );
      expect(llm.requests[0]!.system).toContain("ユーザーが送る文章を日本語に翻訳してください。");
      const ko = await cellsOf(CH1, "backJa@Korean");
      expect(ko["GREETING_MORNING"]).toMatchObject({ value: "訳:좋은 아침이다, 용사여.", generated: "fresh" });
      // 承認済みの訳文（GREETING_MORNING の英語）と、訳文のないセルは、生成しない。
      const en = await cellsOf(CH1, "backJa@English");
      expect(en["GREETING_MORNING"]!.value).toBeUndefined();
      expect(en["POTION_DESC"]).toMatchObject({ value: "訳:A Potion restores <color=green>50</color> HP.", generated: "fresh" });
      // 2 回目は、すべてキャッシュにあるので、何も送らない。
      expect(await generateAll()).toEqual({ total: 6, cached: 6, toRun: 0 });
      expect(llm.requests).toHaveLength(6);
    });

    it("訳文を保存すると（ステータスがレビュー待ちになり）、次の生成で、その訳文だけを送る", async () => {
      await generateAll();
      llm.requests.length = 0;
      // GATE_THANKS の英語は、未翻訳だった。
      await ws.setText({ resourceId: CH2, key: "GATE_THANKS", language: "English", value: "Thank you. Take care." });
      await ws.save({ resourceId: CH2 });
      expect((await cellsOf(CH2, "status@English"))["GATE_THANKS"]!.value).toBe("in-review");
      expect(await generateAll()).toEqual({ total: 7, cached: 6, toRun: 1 });
      expect(llm.requests.map((r) => r.user)).toEqual(["Thank you. Take care."]);
      expect((await cellsOf(CH2, "backJa@English"))["GATE_THANKS"]).toMatchObject({ value: "訳:Thank you. Take care.", generated: "fresh" });
    });

    it("訳文に出てくる単語帳の単語と、日本語の表記を、プロンプトに足して送る（単語のない訳文には足さない）", async () => {
      await generateAll();
      const systemOf = (user: string): string => llm.requests.find((r) => r.user === user)!.system;
      expect(systemOf("좋은 아침이다, 용사여.")).toBe(
        ["ユーザーが送る文章を日本語に翻訳してください。", "<…> の形のタグと、{親文字|読み} の形のルビは、消さずに残してください。", "翻訳した文章だけを返してください。", "次の単語は、単語帳の訳語を使って翻訳してください。", "- 용사 → 勇者"].join("\n"),
      );
      expect(systemOf("A Potion restores <color=green>50</color> HP.")).toContain("次の単語は、単語帳の訳語を使って翻訳してください。\n- Potion → ポーション");
      expect(systemOf("Welcome to the item shop of the <color=yellow>Royal Capital</color>.<wait=0.5>What are you looking for?")).toContain("- Royal Capital → 王都");
      // 単語帳の単語のない訳文には、単語帳の指示を足さない。
      expect(systemOf("소지품")).toBe(["ユーザーが送る文章を日本語に翻訳してください。", "<…> の形のタグと、{親文字|読み} の形のルビは、消さずに残してください。", "翻訳した文章だけを返してください。"].join("\n"));
    });

    it("プラグインの設定で、単語帳をプロンプトに渡さないようにできる。渡し方を変えた訳文の結果は「変更あり」になり、生成し直すと、新しい渡し方で送る", async () => {
      await generateAll();
      await ws.setPluginSettings({ plugin: "labeljson", values: { useGlossary: false } });
      const ko = await cellsOf(CH1, "backJa@Korean");
      // 単語のある訳文（용사、포션）は、入力が変わったので「変更あり」。前の結果は残る。
      expect(ko["GREETING_MORNING"]).toMatchObject({ value: "訳:좋은 아침이다, 용사여.", generated: "stale" });
      // 単語のない訳文（소지품）は、入力が変わらないので「最新」のまま。
      expect((await cellsOf(MENU, "backJa@Korean"))["MENU_ITEMS"]).toMatchObject({ generated: "fresh" });
      llm.requests.length = 0;
      await generateAll();
      // 単語のあった 4 件（韓国語 2 件、英語 2 件）だけを、単語帳の指示なしで送り直す。
      expect(llm.requests).toHaveLength(4);
      expect(llm.requests.every((r) => !r.system.includes("単語帳"))).toBe(true);
    });

    it("プラグインの設定で、プロンプトと、単語帳の指示を変えられる", async () => {
      await ws.setPluginSettings({ plugin: "labeljson", values: { backTranslatePrompt: "{to}に直訳してください。", glossaryPrompt: "用語は次のとおり。" } });
      await generateAll();
      expect(llm.requests.find((r) => r.user === "좋은 아침이다, 용사여.")!.system).toBe("日本語に直訳してください。\n用語は次のとおり。\n- 용사 → 勇者");
      expect(llm.requests.find((r) => r.user === "소지품")!.system).toBe("日本語に直訳してください。");
    });

    it("プラグインの設定の「まとめての生成で対象にするステータス」で、まとめての生成の対象のステータスを変えられる", async () => {
      await ws.setPluginSettings({ plugin: "labeljson", values: { reviewStatuses: "in-review, approved" } });
      // 承認済みの訳文も対象になる。レビュー待ちと承認の訳文は、韓国語 5、イギリス英語 2、英語 6、スペイン語 2、中国語 3、台湾華語 2。
      const r = await ws.generate({ columnId: "backJa", scope: "project", languages: LANGUAGES, dryRun: true });
      expect(r.total).toBe(20);
    });
  });

  describe("セルを選んでの生成（ステータスによらない）、生成し直し、その実行だけの値", () => {
    // 中国語（簡体字）の SHOP_WELCOME は、ステータスが承認。
    const one = { columnId: "backJa", scope: "cell" as const, resourceId: CH1, keys: ["SHOP_WELCOME"], languages: ["Chinese"] };
    const SHOP_ZH = "欢迎来到<color=yellow>王都</color>的道具店。<wait=0.5>您在找什么？";
    const run = async (params: Parameters<Workspace["generate"]>[0]) => {
      const r = await ws.generate(params);
      if (r.jobId) expect((await ws.waitForJob(r.jobId)).error).toBeUndefined();
      return r;
    };
    const shopZh = async (cellId = "backJa@Chinese") => (await cellsOf(CH1, cellId))["SHOP_WELCOME"];

    it("ステータスが承認の訳文も、セルを選べば逆翻訳と判定ができる。リソース全体の生成では、対象外に数える", async () => {
      expect((await cellsOf(CH1, "status@Chinese"))["SHOP_WELCOME"]!.value).toBe("approved");
      // リソース全体: 中国語のレビュー待ちの訳文はない。本文のある 2 件（承認）は対象外、本文のない 1 件は入力なし。
      expect(await ws.generate({ columnId: "backJa", scope: "resource", resourceId: CH1, languages: ["Chinese"], dryRun: true })).toMatchObject({ total: 0, toRun: 0, skipped: 3 });
      expect(await ws.generate({ ...one, dryRun: true })).toMatchObject({ total: 1, cached: 0, toRun: 1, skipped: 0 });
      await run(one);
      expect(llm.requests.map((r) => r.user)).toEqual([SHOP_ZH]);
      expect(await shopZh()).toMatchObject({ value: `訳:${SHOP_ZH}`, generated: "fresh" });
      await run({ ...one, columnId: "judge" });
      expect(llm.judgeRequests.map((r) => r.user)).toEqual([`原文（日本語）:\n<color=yellow>{王都|おうと}</color>の{道具屋|どうぐや}へようこそ。<wait=0.5>何をお探しですか？\n\n訳文（中国語）:\n${SHOP_ZH}`]);
      expect(await shopZh("judge@Chinese")).toMatchObject({ value: "OK", comment: "意味は合っています。", generated: "fresh" });
    });

    it("プラグインの設定の「まとめての生成で対象にするステータス」を空にすると、まとめての生成も、すべてのステータスが対象になる", async () => {
      await ws.setPluginSettings({ plugin: "labeljson", values: { reviewStatuses: "" } });
      expect(await ws.generate({ columnId: "backJa", scope: "resource", resourceId: CH1, languages: ["Chinese"], dryRun: true })).toMatchObject({ total: 2, toRun: 2, skipped: 1 });
    });

    it("生成済みのセルは、生成し直せる（force）。結果は、新しい返事に置き換わる", async () => {
      await run(one);
      expect(await ws.generate({ ...one, dryRun: true })).toMatchObject({ total: 1, cached: 1, toRun: 0 });
      llm.prefix = "訳し直し:";
      await run({ ...one, force: true });
      expect(llm.requests).toHaveLength(2);
      expect(await shopZh()).toMatchObject({ value: `訳し直し:${SHOP_ZH}`, generated: "fresh" });
    });

    it("生成を確かめる画面に出す値（プロンプト、単語帳を渡すか、モデル、推論の強さ）を宣言する。初めの値は、いまの設定の値", async () => {
      const dry = await ws.generate({ ...one, dryRun: true });
      expect(dry.params).toEqual([
        {
          key: "runPrompt",
          label: "プロンプト",
          description: "今回の実行のみプロンプトを変更します。",
          type: "string",
          multiline: true,
          default: "ユーザーが送る文章を{to}に翻訳してください。\n<…> の形のタグと、{親文字|読み} の形のルビは、消さずに残してください。\n翻訳した文章だけを返してください。",
        },
        { key: "runGlossary", label: "単語帳の訳語をプロンプトに渡す", type: "boolean", default: true },
        // サンプルの設定の generators には models がある。テストの設定（beforeEach）にはないので、名前を入力する欄になる。
        { key: "runModel", label: "モデル", type: "string", default: "mock" },
        {
          key: "runEffort",
          label: "推論レベル（effort）",
          type: "enum",
          options: [
            { value: "default", label: "指定しない（モデル既定）" },
            { value: "low", label: "low（低）" },
            { value: "medium", label: "medium（中）" },
            { value: "high", label: "high（高）" },
          ],
          default: "default",
        },
      ]);
      // プラグインの設定を変えると、初めの値も変わる。設定の generators の options に models があれば、モデルは、その中から選ぶ。
      await ws.setPluginSettings({ plugin: "labeljson", values: { backTranslatePrompt: "{to}にして。", useGlossary: false, backTranslateModel: "mock-large", effort: "high" } });
      await tp.patchConfig({ generators: { backJa: { use: "labeljson.backTranslate", options: { endpoint: llm.url, model: "mock", models: ["mock", "mock-small"], target: "日本語", targetLanguage: "Japanese" } } } });
      await ws.reloadPlugins();
      const changed = (await ws.generate({ ...one, dryRun: true })).params!;
      expect(changed.map((p) => p.default)).toEqual(["{to}にして。", false, "mock-large", "high"]);
      expect(changed[2]).toEqual({ key: "runModel", label: "モデル", type: "enum", options: [{ value: "mock-large" }, { value: "mock" }, { value: "mock-small" }], default: "mock-large" });
    });

    it("その実行だけ、プロンプト、単語帳を渡すか、モデル、推論の強さを変えて、LLM に送れる。変えなければ、プラグインの設定の値で送る", async () => {
      // GREETING_MORNING の韓国語の訳文には、単語帳の単語（용사）がある（設定のままなら、単語帳の指示が付く）。
      const menu = { columnId: "backJa", scope: "cell" as const, resourceId: CH1, keys: ["GREETING_MORNING"], languages: ["Korean"] };
      await run(menu);
      expect(llm.calls).toEqual([{ model: "mock", effort: undefined }]);
      expect(llm.requests[0]!.system).toContain("次の単語は、単語帳の訳語を使って翻訳してください。");
      await run({ ...menu, overrides: { runPrompt: "{to}に、くだけた調子で訳して。", runGlossary: false, runModel: "mock-large", runEffort: "low" } });
      expect(llm.calls[1]).toEqual({ model: "mock-large", effort: "low" });
      expect(llm.requests[1]).toEqual({ system: "日本語に、くだけた調子で訳して。", user: "좋은 아침이다, 용사여." });
      // この実行だけの値での結果は、最新として出る。
      expect((await cellsOf(CH1, "backJa@Korean"))["GREETING_MORNING"]).toMatchObject({ value: "訳:좋은 아침이다, 용사여.", generated: "fresh" });
      // プラグインの設定のモデルと推論の強さ（設定の画面で変える値）。
      await ws.setPluginSettings({ plugin: "labeljson", values: { backTranslateModel: "mock-large", effort: "medium", judgeModel: "mock-judge" } });
      await run(one);
      expect(llm.calls[2]).toEqual({ model: "mock-large", effort: "medium" });
    });
  });

  describe("絞り込み「逆翻訳未生成」（訳文が入っていて、まだ逆翻訳していない行）", () => {
    // chapter01 の訳文: GREETING_MORNING はすべての言語。SHOP_WELCOME は英語と中国語（韓国語は空）。POTION_DESC は韓国語と英語。
    const keysOf = async (extra: Record<string, unknown>, languages = LANGUAGES): Promise<string[]> =>
      (await ws.rows({ resourceId: CH1, languages, offset: 0, limit: 100, ...extra })).rows.map((r) => r.key);

    it("生成する前は、訳文のある行が合う。言語ごとに確かめ、訳文のない言語と、逆翻訳の列のない言語（日本語）は合わない", async () => {
      expect(await keysOf({ named: ["notBackTranslated"] })).toEqual(["GREETING_MORNING", "SHOP_WELCOME", "POTION_DESC"]);
      expect(await keysOf({ named: ["notBackTranslated"] }, ["Korean"])).toEqual(["GREETING_MORNING", "POTION_DESC"]);
      expect(await keysOf({ named: ["notBackTranslated"] }, ["Chinese"])).toEqual(["GREETING_MORNING", "SHOP_WELCOME"]);
      expect(await keysOf({ named: ["notBackTranslated"] }, ["Japanese"])).toEqual([]);
      // 条件式でも、同じ名前で書ける。
      expect(await keysOf({ where: "notBackTranslated@Korean" })).toEqual(["GREETING_MORNING", "POTION_DESC"]);
      expect(await keysOf({ where: "notBackTranslated@Japanese" })).toEqual([]);
    });

    it("逆翻訳を生成したセルは、合わなくなる。生成していない言語のセルは、合うまま", async () => {
      // まとめての生成は、レビュー待ちの訳文だけ（韓国語の GREETING_MORNING と POTION_DESC、英語の SHOP_WELCOME と POTION_DESC など）。
      await generateAll();
      expect(await keysOf({ named: ["notBackTranslated"] }, ["Korean"])).toEqual([]);
      // 英語の GREETING_MORNING は承認で、まとめての生成の対象外だったので、まだ。
      expect(await keysOf({ named: ["notBackTranslated"] }, ["English"])).toEqual(["GREETING_MORNING"]);
      expect(await keysOf({ named: ["notBackTranslated"] }, ["Chinese"])).toEqual(["GREETING_MORNING", "SHOP_WELCOME"]);
      // 中国語の SHOP_WELCOME を、セルを選んで生成する。
      const r = await ws.generate({ columnId: "backJa", scope: "cell", resourceId: CH1, keys: ["SHOP_WELCOME"], languages: ["Chinese"] });
      if (r.jobId) expect((await ws.waitForJob(r.jobId)).error).toBeUndefined();
      expect(await keysOf({ named: ["notBackTranslated"] }, ["Chinese"])).toEqual(["GREETING_MORNING"]);
      expect(await keysOf({ named: ["notBackTranslated"] })).toEqual(["GREETING_MORNING"]);
    });

    it("絞り込んだ行だけを、まとめて生成できる（generate の filter）。プロジェクト全体でも、同じ絞り込みで数えられる", async () => {
      const q = await ws.query({ languages: ["Chinese"], named: ["notBackTranslated"] });
      // 中国語の訳文: chapter01 の 2 行、menu の MENU_START、単語帳の 3 行。
      expect(q.resources.map((r) => [r.path, r.matched])).toEqual([
        ["texts/glossary/terms.json", 3],
        ["texts/scenario/chapter01.json", 2],
        ["texts/scenario/chapter02.json", 0],
        ["texts/ui/menu.json", 1],
      ]);
      const r = await ws.generate({ columnId: "backJa", scope: "resource", resourceId: CH1, languages: ["Chinese"], filter: { named: ["notBackTranslated"], languages: ["Chinese"] }, dryRun: true });
      // 絞り込みには 2 行が合うが、どちらも承認なので、まとめての生成では対象外（セルを選べば生成できる）。
      expect(r).toMatchObject({ total: 0, toRun: 0, skipped: 2 });
    });
  });

  describe("絞り込み「逆翻訳が必要」「逆翻訳済み」（生成のあとで訳文を変えた行を、必要な側に数える）", () => {
    const keysOf = async (extra: Record<string, unknown>, languages = LANGUAGES): Promise<string[]> =>
      (await ws.rows({ resourceId: CH1, languages, offset: 0, limit: 100, ...extra })).rows.map((r) => r.key);
    /** 逆翻訳をまとめて生成してから、韓国語の GREETING_MORNING の訳文を変えて保存する（逆翻訳は「変更あり」になる）。 */
    async function generateThenEdit(): Promise<void> {
      await generateAll();
      await ws.setText({ resourceId: CH1, key: "GREETING_MORNING", language: "Korean", value: "좋은 아침!" });
      await ws.save({ resourceId: CH1 });
    }

    it("生成する前は、訳文のある行がすべて「逆翻訳が必要」で、「逆翻訳済み」はない", async () => {
      expect(await keysOf({ named: ["backPending"] })).toEqual(["GREETING_MORNING", "SHOP_WELCOME", "POTION_DESC"]);
      expect(await keysOf({ named: ["backDone"] })).toEqual([]);
      // 訳文のない言語と、逆翻訳の列のない言語（日本語）は、どちらにも合わない。
      expect(await keysOf({ named: ["backPending"] }, ["Korean"])).toEqual(["GREETING_MORNING", "POTION_DESC"]);
      expect(await keysOf({ named: ["backPending"] }, ["Japanese"])).toEqual([]);
      expect(await keysOf({ named: ["backDone"] }, ["Japanese"])).toEqual([]);
    });

    it("生成すると「逆翻訳済み」に移る。そのあとで訳文を変えると（逆翻訳が「変更あり」になり）、「逆翻訳が必要」に戻る。「逆翻訳未生成」には戻らない", async () => {
      await generateAll();
      expect(await keysOf({ named: ["backPending"] }, ["Korean"])).toEqual([]);
      expect(await keysOf({ named: ["backDone"] }, ["Korean"])).toEqual(["GREETING_MORNING", "POTION_DESC"]);
      await ws.setText({ resourceId: CH1, key: "GREETING_MORNING", language: "Korean", value: "좋은 아침!" });
      await ws.save({ resourceId: CH1 });
      // 前の逆翻訳は残り、「変更あり」になる。
      expect((await cellsOf(CH1, "backJa@Korean"))["GREETING_MORNING"]).toMatchObject({ value: "訳:좋은 아침이다, 용사여.", generated: "stale" });
      expect(await keysOf({ named: ["backPending"] }, ["Korean"])).toEqual(["GREETING_MORNING"]);
      expect(await keysOf({ named: ["backDone"] }, ["Korean"])).toEqual(["POTION_DESC"]);
      expect(await keysOf({ named: ["notBackTranslated"] }, ["Korean"])).toEqual([]);
    });

    it("JSON のステータスの条件と組み合わせられる（プロジェクトのお気に入りの条件式）", async () => {
      await generateThenEdit();
      const favorite = (await ws.info()).favorites.find((f) => f.id === "koreanReviewPending")!;
      expect(favorite).toMatchObject({ where: "status@Korean = in-review and backPending@Korean", languages: ["Japanese", "Korean"] });
      // 訳文を保存した GREETING_MORNING は、ステータスがレビュー待ちで、逆翻訳が古い。
      expect(await keysOf({ where: favorite.where }, favorite.languages)).toEqual(["GREETING_MORNING"]);
      // ステータスの値での絞り込み（列の値）にも、絞り込みを重ねられる。
      expect(await keysOf({ named: ["backDone"], filters: [{ cellId: "status@Korean", values: ["in-review"] }] }, ["Korean"])).toEqual(["POTION_DESC"]);
      expect(await keysOf({ named: ["backDone"], filters: [{ cellId: "status@Korean", values: ["approved"] }] }, ["Korean"])).toEqual([]);
    });

    it("お気に入り「未翻訳」は、表示中の言語のどれかで訳文が空の行を、プロジェクト全体から探す", async () => {
      const favorite = (await ws.info()).favorites.find((f) => f.id === "untranslated")!;
      const q = await ws.query({ languages: ["Korean", "English"], where: favorite.where });
      expect(q.resources.map((r) => [r.path, r.matched])).toEqual([
        ["texts/glossary/terms.json", 0],
        ["texts/scenario/chapter01.json", 1],
        ["texts/scenario/chapter02.json", 1],
        ["texts/ui/menu.json", 0],
      ]);
    });

    it("お気に入りの集計「言語ごとの進み具合」は、言語ごとに、行数と、未翻訳、逆翻訳、承認の数、そこから計算した翻訳率と承認率を出す", async () => {
      await generateThenEdit();
      const favorite = (await ws.info()).favorites.find((f) => f.id === "progress")!;
      const r = await ws.summary({ languages: LANGUAGES, ...favorite.summary });
      expect(r.columns.map((c) => c.label)).toEqual(["言語", "行数", "原文の文字数", "原文の語数", "未翻訳", "逆翻訳が必要", "逆翻訳済み", "承認", "翻訳率", "承認率"]);
      // どの言語も 10 行（原文 224 文字）。日本語には逆翻訳の列がないので、逆翻訳の数は 0。
      // 翻訳率は（行数 − 未翻訳）÷ 行数、承認率は 承認 ÷ 行数。
      expect(r.rows.map((row) => row.labels)).toEqual([
        ["日本語", "10", "224", "10", "0", "0", "0", "7", "100.0%", "70.0%"],
        ["韓国語", "10", "224", "10", "2", "6", "2", "2", "80.0%", "20.0%"],
        ["イギリス英語", "10", "224", "10", "5", "5", "0", "2", "50.0%", "20.0%"],
        ["英語", "10", "224", "10", "1", "6", "3", "3", "90.0%", "30.0%"],
        ["スペイン語", "10", "224", "10", "5", "5", "0", "2", "50.0%", "20.0%"],
        ["中国語", "10", "224", "10", "4", "6", "0", "3", "60.0%", "30.0%"],
        ["台湾華語", "10", "224", "10", "5", "5", "0", "2", "50.0%", "20.0%"],
      ]);
      // 合計の行の率は、合計の数（70 行、未翻訳 22、承認 21）から計算する。
      expect(r.total.labels).toEqual(["合計", "70", "1568", "70", "22", "33", "5", "21", "68.6%", "30.0%"]);
      // CSV には、言語の ID と、条件と計算列の見出しが入る。計算列は、画面と同じ文字。
      const csv = await ws.exportSummary({ languages: ["Korean", "English"], ...favorite.summary, format: "csv" });
      expect(csv.text).toBe(["language,rows,characters,words,未翻訳,逆翻訳が必要,逆翻訳済み,承認,翻訳率,承認率", "Korean,10,224,10,2,6,2,2,80.0%,20.0%", "English,10,224,10,1,6,3,3,90.0%,30.0%", ""].join("\r\n"));
    });

    it("お気に入りの集計「ステータスごとの行数」は、言語とステータス（JSON の値）で区切る", async () => {
      await generateThenEdit();
      const favorite = (await ws.info()).favorites.find((f) => f.id === "byStatus")!;
      const r = await ws.summary({ languages: ["Korean", "English"], ...favorite.summary });
      expect(r.rows.map((row) => row.labels)).toEqual([
        ["韓国語", "未翻訳", "5", "91", "5"],
        ["韓国語", "レビュー待ち", "3", "82", "3"],
        ["韓国語", "承認", "2", "51", "2"],
        ["英語", "未翻訳", "4", "25", "4"],
        ["英語", "レビュー待ち", "3", "132", "3"],
        ["英語", "承認", "3", "67", "3"],
      ]);
    });
  });

  describe("画面の設定（使わない部品を隠す、お気に入り、ツールバーの部品）", () => {
    it("ステータスの選択肢を変えて、お気に入りの条件式を直さないと、なくなった値を書いたお気に入りだけを、理由を添えて外す", async () => {
      const config = JSON.parse(await tp.read("loc-studio.project.json")) as { columns: { id: string; type?: unknown }[] };
      await tp.patchConfig({
        columns: config.columns.map((c) => (c.id !== "status" ? c : { ...c, type: { default: "new", enum: [{ value: "new", label: "未着手" }, { value: "done", label: "完了", complete: true }] } })),
        hooks: [{ use: "labeljson.statusOnSave", options: { status: "done", emptyStatus: "new" } }],
      });
      ws = await tp.open();
      const info = await ws.info();
      expect(info.favorites.map((f) => f.id)).toEqual(["untranslated", "byStatus"]);
      expect(info.warnings).toEqual([
        '設定の favorites の "koreanReviewPending"（韓国語: レビュー待ちで逆翻訳が必要）は使えません: 条件式の "status@Korean = in-review": 列 "status" に選択肢 "in-review" はありません（選べる値: new, done）。',
        '設定の favorites の "progress"（言語ごとの進み具合）は使えません: counts[3]（承認）: 条件式の "status = approved": 列 "status" に選択肢 "approved" はありません（選べる値: new, done）。',
      ]);
    });

    it("設定の toolbar で、標準の並びから同梱の状態のボタンを消し（hide）、プラグインの部品を「状態で絞り込む」に足す（show）", async () => {
      const info = await ws.info();
      expect(info.toolbarItems.map((t) => [t.id, t.group, t.component ?? "（プラグインのモジュール）"])).toEqual([
        ["builtin.toolbar.search", "find", "search"],
        ["builtin.toolbar.scope", "find", "scope"],
        ["builtin.toolbar.query", "find", "query"],
        ["builtin.toolbar.summary", "find", "summary"],
        ["builtin.toolbar.favorites", "find", "favorites"],
        ["builtin.toolbar.shortcuts", "shortcuts", "shortcuts"],
        ["builtin.toolbar.columnFilters", "columnFilters", "columnFilters"],
        ["builtin.toolbar.namedFilters", "rowStates", "namedFilters"],
        ["builtin.toolbar.rows", "operations", "rows"],
        ["builtin.toolbar.bulkActions", "operations", "bulkActions"],
        ["builtin.toolbar.fileActions", "operations", "fileActions"],
        ["builtin.toolbar.undo", "operations", "undo"],
        ["builtin.toolbar.reload", "operations", "reload"],
        ["builtin.toolbar.columns", "view", "columns"],
        ["builtin.toolbar.languages", "view", "languages"],
        ["builtin.toolbar.density", "view", "density"],
        ["builtin.toolbar.issueDisplay", "view", "issueDisplay"],
        ["builtin.toolbar.detail", "view", "detail"],
        ["builtin.toolbar.discard", "save", "discard"],
        // 足した部品は、標準の部品のあとに並ぶ（画面では、「状態で絞り込む」のまとまりの、設定の filters のボタンのあと）。
        ["labeljson.languageFilter", "rowStates", "（プラグインのモジュール）"],
      ]);
      expect(info.ui).toEqual({ hidden: [] });
      expect(info.warnings).toEqual([]);
    });

    it("設定の favorites の、絞り込みと集計のお気に入りを返す。ツールバーに出すものには印が付く", async () => {
      const info = await ws.info();
      expect(info.favorites.map((f) => [f.id, f.label, f.view ?? "grid", f.toolbar === true])).toEqual([
        ["untranslated", "未翻訳", "grid", true],
        ["koreanReviewPending", "韓国語: レビュー待ちで逆翻訳が必要", "grid", false],
        ["progress", "言語ごとの進み具合", "summary", true],
        ["byStatus", "ステータスごとの行数", "summary", false],
      ]);
    });

    it("設定の toolbar で選んだ、プラグインの部品「言語を選んで絞り込む」を、options と一緒に返し、モジュールを配る", async () => {
      const info = await ws.info();
      const items = info.toolbarItems.filter((t) => t.component === undefined);
      expect(items.map((t) => [t.id, t.label, t.pluginName, t.options])).toEqual([
        ["labeljson.languageFilter", "言語を選んで絞り込む", "labeljson", { label: "未翻訳の言語", where: "text@{language} is empty" }],
      ]);
      const mod = await ws.rendererModule("labeljson.languageFilter", "toolbar");
      expect(mod?.hash).toMatch(/^[0-9a-f]{64}$/);
      expect(mod?.hash).toBe(items[0]!.hash);
      expect(mod?.source).toContain("export default");
      // 部品が作る条件式（{language} を言語の ID に置き換えたもの）で、その言語の未翻訳の行を絞り込める。
      const moduleUrl = pathToFileURL(join(SAMPLE, "loc-studio-plugins", "labeljson", "web", "language-filter.js")).href;
      const { whereFor } = (await import(moduleUrl)) as { whereFor(template: string, language: string): string };
      const where = whereFor(String(items[0]!.options["where"]), "Korean");
      expect(where).toBe("text@Korean is empty");
      expect((await ws.rows({ resourceId: CH1, languages: ["Korean"], offset: 0, limit: 100, where })).rows.map((r) => r.key)).toEqual(["SHOP_WELCOME"]);
    });
  });

  describe("LLM の判定（原文と訳文を比べさせる）", () => {
    /** 判定の列を、プロジェクト全体で生成し、終わるまで待つ。 */
    const judgeAll = async (): Promise<{ total: number; cached: number; toRun: number }> => {
      const r = await ws.generate({ columnId: "judge", scope: "project", languages: LANGUAGES });
      if (r.jobId) {
        const job = await ws.waitForJob(r.jobId);
        expect(job).toMatchObject({ status: "done", failed: 0 });
      }
      return { total: r.total, cached: r.cached, toRun: r.toRun };
    };

    it("レビュー待ちの訳文だけを、原文（日本語）と一緒に LLM に送り、返事の 1 行目を判定、2 行目からを理由にして、判定の列に出す", async () => {
      expect(await judgeAll()).toEqual({ total: 6, cached: 0, toRun: 6 });
      // 送ったのは、レビュー待ちの 6 件（韓国語 3、英語 3）。原文と訳文を、言語の名前を付けて並べる。
      expect(llm.judgeRequests.map((r) => r.user).sort()).toEqual(
        [
          "原文（日本語）:\n<b>ポーション</b>は{体力|たいりょく}を<color=green>50</color>回復する。\n\n訳文（英語）:\nA Potion restores <color=green>50</color> HP.",
          "原文（日本語）:\n<b>ポーション</b>は{体力|たいりょく}を<color=green>50</color>回復する。\n\n訳文（韓国語）:\n<b>포션</b>은 체력을 <color=green>50</color> 회복한다.",
          "原文（日本語）:\n<color=yellow>{王都|おうと}</color>の{道具屋|どうぐや}へようこそ。<wait=0.5>何をお探しですか？\n\n訳文（英語）:\nWelcome to the item shop of the <color=yellow>Royal Capital</color>.<wait=0.5>What are you looking for?",
          "原文（日本語）:\n<icon=bag>もちもの\n\n訳文（英語）:\n<icon=bag>Items",
          "原文（日本語）:\n<icon=bag>もちもの\n\n訳文（韓国語）:\n소지품",
          "原文（日本語）:\nおはよう、{勇者|ゆうしゃ}よ。\n\n訳文（韓国語）:\n좋은 아침이다, 용사여.",
        ].sort(),
      );
      // 逆翻訳の生成器は、呼ばれない。
      expect(llm.requests).toEqual([]);
      const ko = await cellsOf(CH1, "judge@Korean");
      expect(ko["GREETING_MORNING"]).toMatchObject({ value: "OK", comment: "意味は合っています。", generated: "fresh" });
      // 理由が複数行でも、2 行目からの全体を残す。
      expect(ko["POTION_DESC"]).toMatchObject({ value: "NG", comment: "「체력」の訳が不自然です。\n言い換えを検討してください。", generated: "fresh" });
      // 未翻訳の訳文と、承認済みの訳文は、判定しない。
      expect(ko["SHOP_WELCOME"]!.value).toBeUndefined();
      expect((await cellsOf(CH1, "judge@Chinese"))["GREETING_MORNING"]!.value).toBeUndefined();
      // 同じ訳文は、もう一度送らない。
      expect(await judgeAll()).toEqual({ total: 6, cached: 6, toRun: 0 });
      expect(llm.judgeRequests).toHaveLength(6);
    });

    it("プロンプトには、原文と訳文の言語の名前と、原文に出てくる単語帳の単語と、訳文の言語の表記を足す", async () => {
      await judgeAll();
      const system = (user: string): string => llm.judgeRequests.find((r) => r.user.endsWith(user))!.system;
      expect(system("訳文（韓国語）:\n좋은 아침이다, 용사여.")).toBe(
        [
          "あなたは、ゲームの翻訳のレビュー担当です。日本語の原文と、韓国語の訳文を比べて、訳文が原文の意味を正しく伝えているかを判定してください。",
          "<…> の形のタグと、{親文字|読み} の形のルビは、記法です。タグが訳文で抜けていないかも見てください。ルビは、訳文になくても構いません。",
          "1 行目に OK か NG だけを書き、2 行目から、理由を日本語で短く書いてください。",
          "次の単語は、単語帳の訳語が使われているかも見てください。",
          "- 勇者 → 용사",
        ].join("\n"),
      );
      // 原文に単語のない訳文には、単語帳の指示を足さない。
      expect(system("訳文（英語）:\n<icon=bag>Items")).not.toContain("単語帳");
      expect(system("訳文（英語）:\n<icon=bag>Items")).toContain("日本語の原文と、英語の訳文を比べて");
    });

    it("プラグインの設定で、判定のプロンプトを変えられる。OK でも NG でもない返事は「不明」にして、返事の全体を理由に残す", async () => {
      await ws.setPluginSettings({ plugin: "labeljson", values: { judgePrompt: "{from}から{to}への訳を採点してください。", useGlossary: false } });
      llm.judge = () => "たぶん大丈夫だと思います。";
      await judgeAll();
      expect(llm.judgeRequests.find((r) => r.user.endsWith("소지품"))!.system).toBe("日本語から韓国語への訳を採点してください。");
      expect((await cellsOf(MENU, "judge@Korean"))["MENU_ITEMS"]).toMatchObject({ value: "不明", comment: "たぶん大丈夫だと思います。" });
    });

    it("逆翻訳と判定のセルを開いたときの画面は、設定の、カードの並び（翻訳元、逆翻訳の結果、逆翻訳した文章と、その下の LLM の判定）", async () => {
      const cards = [
        [
          { column: "text", language: "Japanese", label: "翻訳元（{language}）" },
          { column: "backJa", label: "逆翻訳の結果" },
          { column: "text", label: "逆翻訳した文章（{language}）" },
        ],
        [{ column: "judge", label: "LLM の判定" }],
      ];
      const info = await ws.info();
      expect(info.columns.find((c) => c.id === "backJa")!.open).toEqual({ cards });
      expect(info.columns.find((c) => c.id === "judge")!.open).toEqual({ cards });
    });
  });

  describe("レビュー（ステータスを承認・差し戻しにする）", () => {
    it("レビュー待ちの訳文だけを、承認や差し戻しにできる。変えたステータスは、JSON のその言語の要素に書く", async () => {
      await ws.setCell({ resourceId: CH1, key: "GREETING_MORNING", cellId: "status@Korean", value: "approved" });
      expect(await tp.read(CH1)).toContain('{ "kind": "Korean", "text": "좋은 아침이다, 용사여.", "status": "approved", "modifiedAt": "2026-12-02T08:40:00.000Z" }');
      await ws.setCell({ resourceId: CH1, key: "POTION_DESC", cellId: "status@Korean", value: "rejected" });
      expect((await cellsOf(CH1, "status@Korean"))["POTION_DESC"]!.value).toBe("rejected");
      // 未翻訳の訳文は、承認にできない（選択肢の from）。
      await expect(ws.setCell({ resourceId: CH1, key: "SHOP_WELCOME", cellId: "status@Korean", value: "approved" })).rejects.toMatchObject({ code: "blocked" });
      expect((await cellsOf(CH1, "status@Korean"))["SHOP_WELCOME"]!.value).toBe("todo");
    });

    it("承認した訳文の逆翻訳は、結果を残したまま、最新として出る（本文が変わっていないため）。まとめての生成の対象からは外れる", async () => {
      await generateAll();
      await ws.setCell({ resourceId: CH1, key: "GREETING_MORNING", cellId: "status@Korean", value: "approved" });
      expect((await cellsOf(CH1, "backJa@Korean"))["GREETING_MORNING"]).toMatchObject({ value: "訳:좋은 아침이다, 용사여.", generated: "fresh" });
      expect(await generateAll()).toEqual({ total: 5, cached: 5, toRun: 0 });
    });

    it("ステータスの名前と種類は、プロジェクト設定だけで変えられる（列の type.enum、フックの options、プラグインの設定。プラグインのコードは変えない）", async () => {
      // 5 種類のステータスにする。訳文を保存したときは「翻訳済み」、チェックが済んだら「チェック済み」（進捗に数える）。
      const config = JSON.parse(await tp.read("loc-studio.project.json")) as { columns: { id: string }[]; favorites: { id: string; where?: string; summary?: { counts?: { label: string; where: string }[] } }[] };
      // ステータスの値を書いているお気に入り（条件式と、集計の数える条件）も、設定で新しい値に書き換える。
      const renamed = (where: string): string => where.replace("in-review", "translated").replace("approved", "checked");
      await tp.patchConfig({
        favorites: config.favorites.map((f) => ({
          ...f,
          ...(f.where !== undefined ? { where: renamed(f.where) } : {}),
          ...(f.summary?.counts ? { summary: { ...f.summary, counts: f.summary.counts.map((c) => ({ ...c, where: renamed(c.where) })) } } : {}),
        })),
        columns: config.columns.map((c) =>
          c.id !== "status"
            ? c
            : {
                use: "labeljson.status",
                id: "status",
                label: "進行",
                type: {
                  default: "new",
                  enum: [
                    { value: "new", label: "未着手", color: "gray" },
                    { value: "translated", label: "翻訳済み", color: "amber" },
                    { value: "hold", label: "保留", color: "blue", from: ["translated"] },
                    { value: "ng", label: "要修正", color: "red", from: ["translated", "hold"] },
                    { value: "checked", label: "チェック済み", color: "green", complete: true, from: ["translated", "hold"] },
                  ],
                },
              },
        ),
        hooks: [{ use: "labeljson.statusOnSave", options: { status: "translated", emptyStatus: "new" } }],
      });
      await tp.write("loc-studio-plugin-settings/labeljson.json", JSON.stringify({ excludeDirs: "_*, .*, debug", reviewStatuses: "translated" }));
      ws = await tp.open();
      const info = await ws.info();
      expect(info.warnings).toEqual([]);
      // お気に入りの条件式も、新しい値で使える。
      expect(info.favorites.map((f) => f.id)).toEqual(["untranslated", "koreanReviewPending", "progress", "byStatus"]);
      const status = info.columns.find((c) => c.id === "status")!;
      expect(status.label).toBe("進行");
      expect((status.type as { enum: { value: string; label: string }[] }).enum.map((o) => `${o.value}=${o.label}`)).toEqual(["new=未着手", "translated=翻訳済み", "hold=保留", "ng=要修正", "checked=チェック済み"]);

      // 訳文を保存すると、フックが、設定で決めた値（translated）を入れる。
      await ws.setText({ resourceId: CH1, key: "SHOP_WELCOME", language: "Korean", value: "<color=yellow>왕도</color>의 도구점.<wait=0.5>" });
      await ws.save({ resourceId: CH1 });
      expect(await tp.read(CH1)).toMatch(/"kind": "Korean", "text": "<color=yellow>왕도<\/color>의 도구점.<wait=0.5>", "status": "translated", "modifiedAt": "/);
      // 逆翻訳の対象は、プラグインの設定で決めたステータス（translated）の訳文だけ。
      expect(await generateAll()).toMatchObject({ total: 1, toRun: 1 });
      expect(llm.requests.map((r) => r.user)).toEqual(["<color=yellow>왕도</color>의 도구점.<wait=0.5>"]);

      // 設定で決めた移り変わり（翻訳済み → 保留 → チェック済み）ができ、値は JSON に書かれる。
      const set = (value: string) => ws.setCell({ resourceId: CH1, key: "SHOP_WELCOME", cellId: "status@Korean", value });
      await set("hold");
      await set("checked");
      expect(await tp.read(CH1)).toMatch(/"kind": "Korean", "text": "<color=yellow>왕도<\/color>의 도구점.<wait=0.5>", "status": "checked", "modifiedAt": "/);
      // チェック済みからは、要修正にできない（from）。設定にない値（前の種類の approved）は、書けない。
      await expect(set("ng")).rejects.toMatchObject({ code: "blocked" });
      await expect(set("approved")).rejects.toMatchObject({ code: "invalid" });
      expect((await cellsOf(CH1, "status@Korean"))["SHOP_WELCOME"]!.value).toBe("checked");
      // 種類を変える前から JSON に入っていた値（in-review）は、書き換えず、そのまま返す。
      expect((await cellsOf(CH1, "status@Korean"))["GREETING_MORNING"]!.value).toBe("in-review");
      expect(await tp.read(CH1)).toContain('{ "kind": "Korean", "text": "좋은 아침이다, 용사여.", "status": "in-review", "modifiedAt": "2026-12-02T08:40:00.000Z" }');
      // 進捗は、complete を付けた種類（チェック済み）の数になる。
      const [stats] = await ws.stats({ resourceIds: [CH1] });
      expect(stats!.progress["status"]!["Korean"]).toEqual({ complete: 1, total: 3 });
    });

    it("ツリーの進捗は、ステータスが承認の訳文の割合になる", async () => {
      const [stats] = await ws.stats({ resourceIds: [CH1] });
      expect(stats!.progress["status"]).toEqual({
        Japanese: { complete: 3, total: 3 },
        Korean: { complete: 0, total: 3 },
        British: { complete: 1, total: 3 },
        English: { complete: 1, total: 3 },
        Spanish: { complete: 1, total: 3 },
        Chinese: { complete: 2, total: 3 },
        Taiwanese: { complete: 1, total: 3 },
      });
    });
  });
});

describe("信頼の確認（設定ファイルの trust）", () => {
  /** 確認のモード（画面のローカルモードと同じ）で開く。 */
  const openPrompt = (): Promise<Workspace> => tp.open({ pluginTrust: "prompt" });
  /** 確認を待っているもの（設定ファイル、プラグイン）を、なくなるまで信頼する。 */
  async function trustAll(w: Workspace): Promise<string[]> {
    const kinds: string[] = [];
    for (let i = 0; i < 5; i++) {
      const { untrusted } = await w.plugins();
      if (untrusted.length === 0) break;
      kinds.push(...untrusted.map((u) => u.kind));
      await w.trustPlugins({ items: untrusted.map((u) => ({ path: u.path, hash: u.hash })) });
    }
    return kinds;
  }

  it('設定ファイルに trust: "always" と書いたプロジェクトは、確認のモードでも、確認なしで、プロジェクトのプラグインを読み込んで開く', async () => {
    // サンプルの設定ファイルは、trust: "always"。
    expect(JSON.parse(await tp.read("loc-studio.project.json")).trust).toBe("always");
    const w = await openPrompt();
    const info = await w.info();
    expect(info.restricted).toBeUndefined();
    expect(info.untrustedPlugins).toBe(0);
    expect((await w.plugins()).untrusted).toEqual([]);
    expect(info.warnings).toEqual([]);
    // プロジェクトのプラグインのツリーとフォーマットで、リソースを読める。
    expect(outline(await w.tree())[0]).toBe("glossary/");
    expect((await w.rows({ resourceId: CH1, languages: ["Japanese"], offset: 0, limit: 10 })).rows.map((r) => r.key)).toEqual(["GREETING_MORNING", "SHOP_WELCOME", "POTION_DESC"]);
  });

  for (const trust of [null, "prompt"]) {
    it(`trust ${trust === null ? "を書かない" : 'が "prompt" の'}プロジェクトは、設定ファイルとプラグインを信頼するまで、プラグインを読み込まない。信頼すると開け、信頼する前の警告は残らない`, async () => {
      await tp.patchConfig({ trust });
      const w = await openPrompt();
      // 設定ファイルを確認するまでは、制限された状態。
      expect((await w.info()).restricted).toBe(true);
      expect([...new Set(await trustAll(w))].sort()).toEqual(["plugin", "settings"]);
      const info = await w.info();
      expect(info.restricted).toBeUndefined();
      expect(info.untrustedPlugins).toBe(0);
      // 設定ファイルだけを信頼した時点では、ツリーを出すプラグインがまだなく、ツリーの監視を始められなかった。
      // プラグインを信頼して読み直したあとは、その警告を残さない。
      expect(info.warnings).toEqual([]);
      expect(outline(await w.tree())[0]).toBe("glossary/");
    });
  }

  it("trust に、知らない値を書いたプロジェクトは、理由を添えて開けない", async () => {
    await tp.patchConfig({ trust: "never" });
    await expect(tp.open()).rejects.toThrow(/trust は "prompt"（信頼の確認をする。既定）か "always"（確認せずに使う）にしてください（"never"）/);
  });
});
