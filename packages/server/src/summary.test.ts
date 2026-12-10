/**
 * 集計（summary / exportSummary）と、設定の ui、favorites、toolbar。
 * サンプルのプロジェクトの中身に対する期待値を、ここに書き下す（原文は全体で 12 行、129 文字、15 語）。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Workspace } from "./api-types.js";
import { CHAPTER, makeTestProject, UI } from "./testing.js";
import type { TestProject } from "./testing.js";

const ALL = ["ja", "JaEnglish", "zh-Hans", "ko"];

let tp: TestProject;
let ws: Workspace;
beforeEach(async () => {
  tp = await makeTestProject();
  ws = await tp.open();
});
afterEach(async () => {
  await tp.cleanup();
});

/** 韓国語のステータスを、確定 2 行、作業中 1 行にする（残りの 9 行は未着手）。 */
async function setStatuses(): Promise<void> {
  await ws.setCell({ resourceId: CHAPTER, key: "CH01_INTRO_001", cellId: "textStatus@ko", value: "done" });
  await ws.setCell({ resourceId: CHAPTER, key: "CH01_INTRO_002", cellId: "textStatus@ko", value: "wip" });
  await ws.setCell({ resourceId: UI, key: "UI_OK", cellId: "textStatus@ko", value: "done" });
}

describe("集計（summary）", () => {
  it("区切りも条件もなければ、条件に合う行の数と原文の量を、1 行で返す", async () => {
    const r = await ws.summary({ languages: ALL });
    expect(r.columns).toEqual([
      { kind: "rows", id: "rows", label: "行数" },
      { kind: "characters", id: "characters", label: "原文の文字数" },
      { kind: "words", id: "words", label: "原文の語数" },
    ]);
    expect(r.rows).toEqual([{ values: [12, 129, 15], labels: ["12", "129", "15"] }]);
    expect(r.total).toEqual({ values: [12, 129, 15], labels: ["12", "129", "15"] });
    expect(r.resources).toBe(2);
    expect(r.unreadable).toEqual([]);
  });

  it("区切りの欄の値ごとに、行数、原文の量、条件ごとの数を返す。選択式の列は選択肢の順に並び、表示名が付く。合計の行も返す", async () => {
    await setStatuses();
    const r = await ws.summary({
      languages: ALL,
      groupBy: ["textStatus@ko"],
      counts: [
        { label: "韓国語が空", where: "text@ko is empty" },
        { label: "問題あり", where: "issues@ko >= warning" },
      ],
    });
    expect(r.columns.map((c) => [c.kind, c.id, c.label])).toEqual([
      ["group", "textStatus@ko", "テキスト（韓国語）"],
      ["rows", "rows", "行数"],
      ["characters", "characters", "原文の文字数"],
      ["words", "words", "原文の語数"],
      ["count", "韓国語が空", "韓国語が空"],
      ["count", "問題あり", "問題あり"],
    ]);
    expect(r.rows).toEqual([
      { values: ["todo", 9, 102, 12, 1, 3], labels: ["未着手", "9", "102", "12", "1", "3"] },
      { values: ["wip", 1, 9, 1, 0, 0], labels: ["作業中", "1", "9", "1", "0", "0"] },
      { values: ["done", 2, 18, 2, 0, 0], labels: ["確定", "2", "18", "2", "0", "0"] },
    ]);
    expect(r.total).toEqual({ values: [null, 12, 129, 15, 1, 3], labels: ["合計", "12", "129", "15", "1", "3"] });
  });

  it("値のない行（空のセル）は、「（空）」の 1 つの組にまとめて、最後に並べる", async () => {
    // ファイルの MaxLen の列を、文字の列として足す。ui.csv の MaxLen は、4、6、12 と、空が 1 行。
    const config = JSON.parse(await tp.read("loc-studio.project.json")) as { columns: unknown[] };
    await tp.patchConfig({ columns: [...config.columns, { id: "maxLength", kind: "meta", scope: "entry", type: "string" }] });
    ws = await tp.open();
    const r = await ws.summary({ languages: ALL, resourceIds: [UI], groupBy: ["maxLength"] });
    expect(r.rows.map((row) => [row.values[0], row.labels[0], row.values[1]])).toEqual([
      ["4", "4", 1],
      ["6", "6", 1],
      ["12", "12", 1],
      [null, "（空）", 1],
    ]);
    const csv = await ws.exportSummary({ languages: ALL, resourceIds: [UI], groupBy: ["maxLength"], format: "csv" });
    expect(csv.text.split("\r\n").map((line) => line.split(",").slice(0, 2).join(","))).toEqual(["maxLength,rows", "4,1", "6,1", "12,1", ",1", ""]);
  });

  it("絞り込みの条件（where、リソース）に合う行だけを数える", async () => {
    await setStatuses();
    const r = await ws.summary({ languages: ALL, resourceIds: [UI], where: "textStatus@ko = done", counts: [{ label: "未着手", where: "textStatus@ko = todo" }] });
    // ui.csv の「決定」（2 文字、1 語）だけが合う。合った行に、未着手の行はない。
    expect(r.rows).toEqual([{ values: [1, 2, 1, 0], labels: ["1", "2", "1", "0"] }]);
    expect(r.resources).toBe(1);
  });

  it("言語ごとの集計は、言語を 1 つずつ見て、言語ごとの行を返す。言語を省いた列は、その言語の列になる", async () => {
    await setStatuses();
    const r = await ws.summary({
      languages: ["JaEnglish", "zh-Hans", "ko"],
      perLanguage: true,
      counts: [
        { label: "未翻訳", where: "text is empty" },
        { label: "確定", where: "textStatus = done" },
      ],
    });
    expect(r.columns.map((c) => [c.kind, c.id])).toEqual([
      ["language", "language"],
      ["rows", "rows"],
      ["characters", "characters"],
      ["words", "words"],
      ["count", "未翻訳"],
      ["count", "確定"],
    ]);
    // 未翻訳は韓国語の 1 行だけ、確定は韓国語の 2 行だけ。
    expect(r.rows).toEqual([
      { values: ["JaEnglish", 12, 129, 15, 0, 0], labels: ["英語（日本語から翻訳）", "12", "129", "15", "0", "0"] },
      { values: ["zh-Hans", 12, 129, 15, 0, 0], labels: ["中国語（簡体）", "12", "129", "15", "0", "0"] },
      { values: ["ko", 12, 129, 15, 1, 2], labels: ["韓国語", "12", "129", "15", "1", "2"] },
    ]);
    expect(r.total).toEqual({ values: [null, 36, 387, 45, 1, 2], labels: ["合計", "36", "387", "45", "1", "2"] });
  });

  it("言語ごとの集計では、絞り込みの条件も、区切りの欄も、その言語で確かめる", async () => {
    await setStatuses();
    const r = await ws.summary({ languages: ["JaEnglish", "ko"], perLanguage: true, groupBy: ["textStatus"], where: "text is not empty" });
    expect(r.columns.slice(0, 2)).toEqual([
      { kind: "language", id: "language", label: "言語" },
      { kind: "group", id: "textStatus", label: "テキスト" },
    ]);
    // 英語は 12 行とも訳文があり、未着手。韓国語は訳文のある 11 行（未着手 8、作業中 1、確定 2）。
    expect(r.rows.map((row) => row.values)).toEqual([
      ["JaEnglish", "todo", 12, 129, 15],
      ["ko", "todo", 8, 94, 11],
      ["ko", "wip", 1, 9, 1],
      ["ko", "done", 2, 18, 2],
    ]);
    expect(r.total.labels).toEqual(["合計", "", "23", "250", "29"]);
  });

  it("言語ごとの集計で、区切りがないときは、合う行のない言語も 0 の行で返す。区切りがあるときは、合う行のない組は返さない", async () => {
    const none = await ws.summary({ languages: ["JaEnglish", "ko"], perLanguage: true, where: "text is empty" });
    expect(none.rows.map((row) => row.values)).toEqual([
      ["JaEnglish", 0, 0, 0],
      ["ko", 1, 8, 1],
    ]);
    const grouped = await ws.summary({ languages: ["ko"], perLanguage: true, resourceIds: [UI], groupBy: ["resource"], onlyUntranslated: true });
    expect(grouped.rows).toEqual([]);
    expect(grouped.total.values).toEqual([null, null, 0, 0, 0]);
  });

  it("言語ごとの集計でなければ、区切りの欄に、言語を省いた言語ごとの列は使えない", async () => {
    await expect(ws.summary({ languages: ALL, groupBy: ["textStatus"] })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("言語ごとの集計（perLanguage）") });
    await expect(ws.summary({ languages: ALL, groupBy: ["textStatus@any"] })).rejects.toMatchObject({ code: "invalid" });
    // 言語ごとの集計でも、"@any" のように言語を 1 つに決めない書き方は、対象が 1 言語なので通る。知らない欄は断る。
    await expect(ws.summary({ languages: ["ko"], perLanguage: true, groupBy: ["nope"] })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining('"nope"') });
  });

  it("形の誤った定義と、誤った条件式は、どの条件かを添えて断る", async () => {
    await expect(ws.summary({ languages: ALL, counts: [{ label: "x", where: "nope = 1" }] })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("counts[0]（x）") });
    await expect(ws.summary({ languages: ALL, counts: [{ label: "", where: "key = a" }] })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("counts[0]") });
    await expect(
      ws.summary({
        languages: ALL,
        counts: [
          { label: "同じ", where: "key = a" },
          { label: "同じ", where: "key = b" },
        ],
      }),
    ).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining('同じ見出し "同じ"') });
    await expect(ws.summary({ languages: ALL, groupBy: ["key", "resource", "issues", "stale", "unsaved"] })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("4 個まで") });
    await expect(ws.summary({ languages: ALL, perLanguage: "yes" as never })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("perLanguage") });
    await expect(ws.summary({ languages: ["nope"] })).rejects.toMatchObject({ code: "invalid" });
    await expect(ws.summary({ languages: ALL, resourceIds: ["nope.csv"] })).rejects.toMatchObject({ code: "not-found" });
  });

  it("計算列は、行数と数える条件の数から、率や差を計算して列に出す。百分率と桁数を選べ、合計の行は合計の値から計算する", async () => {
    await setStatuses();
    const r = await ws.summary({
      languages: ["JaEnglish", "ko"],
      perLanguage: true,
      counts: [
        { label: "未翻訳", where: "text is empty" },
        { label: "確定", where: "textStatus = done" },
      ],
      calcs: [
        { label: "翻訳率", expr: "(rows - 未翻訳) / rows", format: "percent" },
        { label: "確定率", expr: "確定 / 行数", format: "percent", digits: 0 },
        { label: "残り", expr: "rows - 確定" },
        { label: "確定の内訳", expr: "確定 / total(確定)", format: "percent" },
        { label: "確定あたりの未翻訳", expr: "未翻訳 / 確定" },
        { label: "残りの率", expr: "残り / rows", format: "percent", digits: 2 },
      ],
    });
    expect(r.columns.slice(4)).toEqual([
      { kind: "count", id: "未翻訳", label: "未翻訳" },
      { kind: "count", id: "確定", label: "確定" },
      { kind: "calc", id: "翻訳率", label: "翻訳率", format: "percent" },
      { kind: "calc", id: "確定率", label: "確定率", format: "percent" },
      { kind: "calc", id: "残り", label: "残り", format: "number" },
      { kind: "calc", id: "確定の内訳", label: "確定の内訳", format: "percent" },
      { kind: "calc", id: "確定あたりの未翻訳", label: "確定あたりの未翻訳", format: "number" },
      { kind: "calc", id: "残りの率", label: "残りの率", format: "percent" },
    ]);
    // 英語は 12 行で、未翻訳も確定も 0（確定で割る列は、値なし）。韓国語は 12 行で、未翻訳 1、確定 2。
    expect(r.rows).toEqual([
      { values: ["JaEnglish", 12, 129, 15, 0, 0, 1, 0, 12, 0, null, 1], labels: ["英語（日本語から翻訳）", "12", "129", "15", "0", "0", "100.0%", "0%", "12", "0.0%", "-", "100.00%"] },
      { values: ["ko", 12, 129, 15, 1, 2, 11 / 12, 2 / 12, 10, 1, 0.5, 10 / 12], labels: ["韓国語", "12", "129", "15", "1", "2", "91.7%", "17%", "10", "100.0%", "0.5", "83.33%"] },
    ]);
    // 合計の行は、率を足さずに、合計の値（24 行、未翻訳 1、確定 2）から計算する。
    expect(r.total).toEqual({ values: [null, 24, 258, 30, 1, 2, 23 / 24, 2 / 24, 22, 1, 0.5, 22 / 24], labels: ["合計", "24", "258", "30", "1", "2", "95.8%", "8%", "22", "100.0%", "0.5", "91.67%"] });
  });

  it("計算列の subtotal( ) は、先頭の列（言語）の値が同じ行を合わせた値、total( ) は合計の行の値で計算する", async () => {
    await setStatuses();
    const r = await ws.summary({
      languages: ["JaEnglish", "ko"],
      perLanguage: true,
      groupBy: ["textStatus"],
      where: "text is not empty",
      calcs: [
        { label: "言語内の割合", expr: "rows / subtotal(rows)", format: "percent" },
        { label: "全体の割合", expr: "rows / total(rows)", format: "percent", digits: 2 },
        { label: "言語内の割合（数）", expr: "言語内の割合 * 100" },
      ],
    });
    // 英語は未着手 12 行だけ。韓国語は訳文のある 11 行（未着手 8、作業中 1、確定 2）。全体は 23 行。
    expect(r.rows.map((row) => [...row.values.slice(0, 3), ...row.labels.slice(5)])).toEqual([
      ["JaEnglish", "todo", 12, "100.0%", "52.17%", "100"],
      ["ko", "todo", 8, "72.7%", "34.78%", "72.73"],
      ["ko", "wip", 1, "9.1%", "4.35%", "9.09"],
      ["ko", "done", 2, "18.2%", "8.70%", "18.18"],
    ]);
    expect(r.rows[1]!.values.slice(5)).toEqual([8 / 11, 8 / 23, (8 / 11) * 100]);
    expect(r.total.labels.slice(5)).toEqual(["100.0%", "100.00%", "100"]);

    // 先頭の列（言語も区切りも）がなければ、subtotal は合計と同じ。区切りが 1 つだけなら、その値ごとの行そのもの。
    const flat = await ws.summary({ languages: ALL, calcs: [{ label: "割合", expr: "rows / subtotal(rows)" }] });
    expect(flat.rows).toEqual([{ values: [12, 129, 15, 1], labels: ["12", "129", "15", "1"] }]);
    const byResource = await ws.summary({ languages: ALL, groupBy: ["resource"], calcs: [{ label: "小計", expr: "subtotal(rows)" }, { label: "割合", expr: "rows / total(rows)", format: "percent" }] });
    expect(byResource.rows.map((row) => [row.values[1], row.values[4], row.labels[5]])).toEqual([
      [8, 8, "66.7%"],
      [4, 4, "33.3%"],
    ]);
  });

  it("誤った計算列（式の誤り、列にない名前、重なった見出し、輪になった参照）は、どの計算列かを添えて断る", async () => {
    const counts = [{ label: "未翻訳", where: "text@ko is empty" }];
    await expect(ws.summary({ languages: ALL, counts, calcs: [{ label: "率", expr: "未翻訳 /" }] })).rejects.toMatchObject({
      code: "invalid",
      message: 'summary の calcs[0]（率）の式 "未翻訳 /" に誤りがあります。式が途中で終わっています。数か、列の名前を続けてください。',
    });
    await expect(ws.summary({ languages: ALL, counts, calcs: [{ label: "率", expr: "nope / rows" }] })).rejects.toMatchObject({
      code: "invalid",
      message: 'summary の calcs[0]（率）の式にある "nope" は、列の名前ではありません（使える名前: rows, characters, words, 未翻訳）。',
    });
    await expect(ws.summary({ languages: ALL, counts, calcs: [{ label: "未翻訳", expr: "rows" }] })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining('ほかの列と同じ見出し "未翻訳"') });
    await expect(ws.summary({ languages: ALL, calcs: [{ label: "a", expr: "b" }, { label: "b", expr: "a" }] })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("輪になっています（a → b → a）") });
    await expect(ws.summary({ languages: ALL, calcs: [{ label: "a", expr: "rows", format: "ratio" as never }] })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("format") });
    await expect(ws.summary({ languages: ALL, calcs: "rows" as never })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("calcs") });
  });

  it("exportSummary: 計算列は、画面と同じ桁の文字（百分率は %）で出し、値なしは空にする", async () => {
    await setStatuses();
    const csv = await ws.exportSummary({
      languages: ["JaEnglish", "ko"],
      perLanguage: true,
      counts: [
        { label: "未翻訳", where: "text is empty" },
        { label: "確定", where: "textStatus = done" },
      ],
      calcs: [
        { label: "翻訳率", expr: "(rows - 未翻訳) / rows", format: "percent" },
        { label: "確定あたりの未翻訳", expr: "未翻訳 / 確定" },
      ],
      format: "csv",
    });
    expect(csv.text).toBe(["language,rows,characters,words,未翻訳,確定,翻訳率,確定あたりの未翻訳", "JaEnglish,12,129,15,0,0,100.0%,", "ko,12,129,15,1,2,91.7%,0.5", ""].join("\r\n"));
  });

  it("exportSummary: 集計の表を CSV / TSV にする。見出しは、言語、区切りの欄、行数と原文の量、条件の見出し。値は表示名でなく、そのままの値", async () => {
    await setStatuses();
    const req = { languages: ["JaEnglish", "ko"], perLanguage: true, groupBy: ["textStatus"], counts: [{ label: "未翻訳", where: "text is empty" }] };
    const csv = await ws.exportSummary({ ...req, format: "csv" });
    expect(csv.text).toBe(["language,textStatus,rows,characters,words,未翻訳", "JaEnglish,todo,12,129,15,0", "ko,todo,9,102,12,1", "ko,wip,1,9,1,0", "ko,done,2,18,2,0", ""].join("\r\n"));
    expect(csv.rows).toBe(4);
    const tsv = await ws.exportSummary({ languages: ALL, format: "tsv", counts: [{ label: "韓国語が空", where: "text@ko is empty" }] });
    expect(tsv.text).toBe("rows\tcharacters\twords\t韓国語が空\r\n12\t129\t15\t1\r\n");
    await expect(ws.exportSummary({ ...req, format: "xlsx" as never })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("format") });
  });
});

describe("設定の ui（使わない画面の部品を出さない）", () => {
  it("書かなければ、何も隠さない", async () => {
    expect((await ws.info()).ui).toEqual({ hidden: [] });
  });

  it("ui.hide の部品の ID を、そのまま返す。知らない ID は、使える ID を添えて警告し、無視する", async () => {
    await tp.patchConfig({ ui: { hide: ["status.storage", "tree.progress", "tree.progress", "tree.nope", 3] } });
    const info = await (await tp.open()).info();
    expect(info.ui).toEqual({ hidden: ["status.storage", "tree.progress"] });
    expect(info.warnings).toEqual([
      '設定の ui.hide にある "tree.nope", 3 は画面の部品の ID ではないため無視します（使える ID: topbar.plugins, tree.search, tree.create, tree.progress, tree.issues, tree.matchCounts, sidebar.favorites, status.storage, status.resourceIssues）。',
    ]);
  });

  it("ui.hide に、ツールバーの部品は書けない。警告で、設定の toolbar の hide に書くよう案内する", async () => {
    await tp.patchConfig({ ui: { hide: ["toolbar.undo", "tree.issues"] } });
    const info = await (await tp.open()).info();
    expect(info.ui).toEqual({ hidden: ["tree.issues"] });
    expect(info.warnings).toEqual([
      '設定の ui.hide にある "toolbar.undo" は画面の部品の ID ではないため無視します（使える ID: topbar.plugins, tree.search, tree.create, tree.progress, tree.issues, tree.matchCounts, sidebar.favorites, status.storage, status.resourceIssues）。' +
        'ツールバーの部品は、設定の toolbar の hide に、部品の ID（"builtin.toolbar.undo" など）を書いて消します。',
    ]);
    // 消していないので、ツールバーの部品は、標準の並びのまま。
    expect(info.toolbarItems.map((t) => t.id)).toContain("builtin.toolbar.undo");
  });

  it("形の誤った ui は、警告して、すべて表示する", async () => {
    await tp.patchConfig({ ui: { hide: "tree.search" } });
    const info = await (await tp.open()).info();
    expect(info.ui).toEqual({ hidden: [] });
    expect(info.warnings.join("\n")).toContain("設定の ui.hide は部品の ID の配列にしてください");
  });
});

describe("設定の favorites（プロジェクトのお気に入り）", () => {
  it("書かなければ、空", async () => {
    expect((await ws.info()).favorites).toEqual([]);
  });

  it("絞り込みと集計のお気に入りを、設定の順に返す。集計の定義があれば、画面は集計になる", async () => {
    await tp.patchConfig({
      favorites: [
        { id: "untranslated", label: "未翻訳", description: "訳文が空の行", where: "text@any is empty", toolbar: true },
        { id: "koDone", label: "韓国語の確定", where: "textStatus@ko = done", languages: ["ja", "ko"], view: "search" },
        { id: "byLanguage", label: "言語ごとの進み具合", summary: { perLanguage: true, groupBy: ["textStatus"], counts: [{ label: "未翻訳", where: "text is empty" }] }, toolbar: false },
        { id: "plain", label: "集計だけ", view: "summary" },
      ],
    });
    const info = await (await tp.open()).info();
    expect(info.favorites).toEqual([
      { id: "untranslated", label: "未翻訳", description: "訳文が空の行", where: "text@any is empty", toolbar: true },
      { id: "koDone", label: "韓国語の確定", where: "textStatus@ko = done", languages: ["ja", "ko"], view: "search" },
      { id: "byLanguage", label: "言語ごとの進み具合", summary: { perLanguage: true, groupBy: ["textStatus"], counts: [{ label: "未翻訳", where: "text is empty" }] }, view: "summary" },
      { id: "plain", label: "集計だけ", summary: {}, view: "summary" },
    ]);
    expect(info.warnings.filter((w) => w.includes("favorites"))).toEqual([]);
  });

  it("使えないお気に入り（形の誤り、ID の重なり、ない言語、誤った条件式、言語ごとでない集計の、言語を省いた区切り）は、理由を警告して外す。ほかは残る", async () => {
    await tp.patchConfig({
      favorites: [
        { id: "ok", label: "使える", where: "key ~ UI" },
        { id: "ok", label: "同じ ID", where: "key ~ UI" },
        { label: "ID なし" },
        { id: "lang", label: "ない言語", languages: ["xx"] },
        { id: "where", label: "誤った式", where: "nope = 1" },
        { id: "group", label: "区切りの誤り", summary: { groupBy: ["textStatus"] } },
        { id: "count", label: "条件の誤り", summary: { counts: [{ label: "x", where: "text@ko is" }] } },
        { id: "view", label: "画面の誤り", view: "table" },
      ],
    });
    const info = await (await tp.open()).info();
    expect(info.favorites).toEqual([{ id: "ok", label: "使える", where: "key ~ UI" }]);
    const warnings = info.warnings.filter((w) => w.includes("favorites")).join("\n");
    expect(warnings).toContain('favorites[1] の id "ok" は前のお気に入りと同じです');
    expect(warnings).toContain("favorites[2] は");
    expect(warnings).toContain('言語 "xx" はプロジェクトにありません');
    expect(warnings).toContain('favorites の "where"（誤った式）は使えません');
    expect(warnings).toContain('favorites の "group"（区切りの誤り）は使えません');
    expect(warnings).toContain('favorites の "count"（条件の誤り）は使えません: counts[0]（x）');
    expect(warnings).toContain('view は "grid" / "search" / "summary" のいずれかにしてください');
  });

  it("集計のお気に入りには、計算列も書ける。誤った計算列（式の誤り、列にない名前）のお気に入りは、理由を警告して外す", async () => {
    const counts = [{ label: "未翻訳", where: "text is empty" }];
    await tp.patchConfig({
      favorites: [
        { id: "rate", label: "翻訳率", summary: { perLanguage: true, counts, calcs: [{ label: "翻訳率", expr: "(rows - 未翻訳) / rows", format: "percent", digits: 0 }, { label: "残り", expr: "rows - 未翻訳", format: "number" }] } },
        { id: "syntax", label: "式の誤り", summary: { counts, calcs: [{ label: "率", expr: "未翻訳 / " }] } },
        { id: "name", label: "名前の誤り", summary: { counts, calcs: [{ label: "率", expr: "翻訳済み / rows" }] } },
      ],
    });
    const info = await (await tp.open()).info();
    expect(info.favorites).toEqual([
      {
        id: "rate",
        label: "翻訳率",
        summary: { perLanguage: true, counts, calcs: [{ label: "翻訳率", expr: "(rows - 未翻訳) / rows", format: "percent", digits: 0 }, { label: "残り", expr: "rows - 未翻訳" }] },
        view: "summary",
      },
    ]);
    expect(info.warnings.filter((w) => w.includes("favorites"))).toEqual([
      '設定の favorites[1]（"syntax"）の summary の calcs[0]（率）の式 "未翻訳 / " に誤りがあります。式が途中で終わっています。数か、列の名前を続けてください。 このお気に入りは使いません。',
      '設定の favorites[2]（"name"）の summary の calcs[0]（率）の式にある "翻訳済み" は、列の名前ではありません（使える名前: rows, characters, words, 未翻訳）。 このお気に入りは使いません。',
    ]);
  });

  it("形の誤った favorites は、警告して、使わない", async () => {
    await tp.patchConfig({ favorites: { id: "a" } });
    const info = await (await tp.open()).info();
    expect(info.favorites).toEqual([]);
    expect(info.warnings.join("\n")).toContain("設定の favorites は");
  });
});

/** 同梱のプラグインが登録する、標準のツールバーの部品（ID、まとまり、アプリに組み込みの部品の名前）。標準の並び。 */
const STANDARD_TOOLBAR: [string, string, string][] = [
  ["builtin.toolbar.search", "find", "search"],
  ["builtin.toolbar.scope", "find", "scope"],
  ["builtin.toolbar.query", "find", "query"],
  ["builtin.toolbar.summary", "find", "summary"],
  ["builtin.toolbar.favorites", "find", "favorites"],
  ["builtin.toolbar.shortcuts", "shortcuts", "shortcuts"],
  ["builtin.toolbar.columnFilters", "columnFilters", "columnFilters"],
  ["builtin.toolbar.rowStates.untranslated", "rowStates", "rowStates.untranslated"],
  ["builtin.toolbar.rowStates.issues", "rowStates", "rowStates.issues"],
  ["builtin.toolbar.rowStates.stale", "rowStates", "rowStates.stale"],
  ["builtin.toolbar.rowStates.unsaved", "rowStates", "rowStates.unsaved"],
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
];

describe("設定の toolbar（ツールバーに並べる部品）", () => {
  beforeEach(async () => {
    await tp.write(
      "loc-studio-plugins/bar/index.mjs",
      `export default { name: "bar", toolbarItems: [{ id: "bar.count", label: "数", module: "web/count.mjs" }, { id: "bar.css", label: "CSS", module: "web/style.css" }, { id: "bar.unused", label: "選ばない", module: "web/count.mjs" }, { id: "bar.find", label: "探す", component: "search", group: "view" }] };`,
    );
    await tp.write("loc-studio-plugins/bar/web/count.mjs", "export default { render(el, ctx) { el.textContent = ctx.options.text; } };\n");
    await tp.write("loc-studio-plugins/bar/web/style.css", "body{}");
  });

  it("設定に toolbar がなければ、同梱のプラグインの部品を、標準の並びで返す（スタジオのプラグインの部品は、選ぶまで並ばない）", async () => {
    const opened = await tp.open();
    const info = await opened.info();
    expect(info.toolbarItems.map((t) => [t.id, t.group, t.component])).toEqual(STANDARD_TOOLBAR);
    expect(info.toolbarItems.map((t) => [t.pluginName, t.hash, t.options])).toEqual(STANDARD_TOOLBAR.map(() => ["@loc-studio/builtin", undefined, {}]));
    expect(info.toolbarItems.find((t) => t.id === "builtin.toolbar.search")?.label).toBe("検索欄");
    expect(info.warnings).toEqual([]);
    // 標準の部品は、同梱のプラグインが登録したもの。アプリに組み込みの部品には、配るモジュールがない。
    expect((await opened.plugins()).plugins.find((p) => p.name === "@loc-studio/builtin")?.provides.toolbar).toEqual(STANDARD_TOOLBAR.map(([id]) => id));
    expect(await opened.rendererModule("builtin.toolbar.search", "toolbar")).toBeUndefined();
  });

  /** 登録されている部品の ID（警告の「使える部品」に並ぶ順）。 */
  const registered = () => [...STANDARD_TOOLBAR.map(([id]) => id), "bar.count", "bar.css", "bar.unused", "bar.find"].map((id) => `"${id}"`).join(", ");
  const ENTRY_FORM = 'ツールバーの部品の ID か { "use": "ID", "options": { … }, "group": "まとまり" }';

  it("show に書いた部品を、標準の並びのあとに足す。配列で書いても同じ。何も書いていない toolbar は、標準の並びのまま", async () => {
    await tp.patchConfig({ toolbar: { show: [{ use: "bar.count", group: "rowStates", options: { text: "A" } }, "bar.count"] } });
    const info = await (await tp.open()).info();
    expect(info.toolbarItems.slice(0, 23).map((t) => [t.id, t.group, t.component])).toEqual(STANDARD_TOOLBAR);
    expect(info.toolbarItems.slice(23).map((t) => [t.id, t.group, t.component, t.options])).toEqual([
      ["bar.count", "rowStates", undefined, { text: "A" }],
      ["bar.count", "plugins", undefined, {}],
    ]);
    expect(info.warnings).toEqual([]);

    await tp.patchConfig({ toolbar: ["bar.count"] });
    const listed = await (await tp.open()).info();
    expect(listed.toolbarItems.map((t) => t.id)).toEqual([...STANDARD_TOOLBAR.map(([id]) => id), "bar.count"]);
    expect(listed.warnings).toEqual([]);

    for (const toolbar of [[], {}, { show: [], hide: [] }, { base: "standard" }]) {
      await tp.patchConfig({ toolbar });
      const same = await (await tp.open()).info();
      expect(same.toolbarItems.map((t) => [t.id, t.group, t.component])).toEqual(STANDARD_TOOLBAR);
      expect(same.warnings).toEqual([]);
    }
  });

  it("hide に書いた部品を、標準の並びから消す。ID の前半（階層）を書くと、その下の部品をまとめて消す", async () => {
    await tp.patchConfig({ toolbar: { hide: ["builtin.toolbar.rowStates", "builtin.toolbar.undo"] } });
    const info = await (await tp.open()).info();
    expect(info.toolbarItems.map((t) => t.id)).toEqual([
      "builtin.toolbar.search",
      "builtin.toolbar.scope",
      "builtin.toolbar.query",
      "builtin.toolbar.summary",
      "builtin.toolbar.favorites",
      "builtin.toolbar.shortcuts",
      "builtin.toolbar.columnFilters",
      "builtin.toolbar.namedFilters",
      "builtin.toolbar.rows",
      "builtin.toolbar.bulkActions",
      "builtin.toolbar.fileActions",
      "builtin.toolbar.reload",
      "builtin.toolbar.columns",
      "builtin.toolbar.languages",
      "builtin.toolbar.density",
      "builtin.toolbar.issueDisplay",
      "builtin.toolbar.detail",
      "builtin.toolbar.discard",
    ]);
    expect(info.warnings).toEqual([]);

    // 階層の区切りで比べる。"builtin.toolbar.row" は、"builtin.toolbar.rows" にも "builtin.toolbar.rowStates.stale" にも当てはまらない。
    await tp.patchConfig({ toolbar: { hide: ["builtin.toolbar.row", 3, "builtin.toolbar.reload"] } });
    const partial = await (await tp.open()).info();
    expect(partial.toolbarItems.map((t) => t.id)).toEqual(STANDARD_TOOLBAR.map(([id]) => id).filter((id) => id !== "builtin.toolbar.reload"));
    expect(partial.warnings).toEqual([
      `設定の toolbar の hide[0] の "builtin.toolbar.row" に当てはまるツールバーの部品は登録されていません（使える部品: ${registered()}）。`,
      "設定の toolbar の hide[1] は、部品の ID の文字列にしてください。",
    ]);

    // 標準の部品をすべて消すこともできる（「保存」と「絞り込みを解除」は、画面がいつも出す）。
    await tp.patchConfig({ toolbar: { hide: ["builtin.toolbar"] } });
    const none = await (await tp.open()).info();
    expect(none.toolbarItems).toEqual([]);
    expect(none.warnings).toEqual([]);
  });

  it("標準の部品を show に書くと、書いた位置に移す（group で、まとまりも変えられる）。show に書いた部品は、hide に当てはまっても並ぶ", async () => {
    await tp.patchConfig({
      toolbar: { hide: ["builtin.toolbar.rowStates"], show: ["builtin.toolbar.rowStates.stale", { use: "builtin.toolbar.search", group: "operations" }] },
    });
    const info = await (await tp.open()).info();
    expect(info.toolbarItems.map((t) => [t.id, t.group])).toEqual([
      ["builtin.toolbar.scope", "find"],
      ["builtin.toolbar.query", "find"],
      ["builtin.toolbar.summary", "find"],
      ["builtin.toolbar.favorites", "find"],
      ["builtin.toolbar.shortcuts", "shortcuts"],
      ["builtin.toolbar.columnFilters", "columnFilters"],
      ["builtin.toolbar.namedFilters", "rowStates"],
      ["builtin.toolbar.rows", "operations"],
      ["builtin.toolbar.bulkActions", "operations"],
      ["builtin.toolbar.fileActions", "operations"],
      ["builtin.toolbar.undo", "operations"],
      ["builtin.toolbar.reload", "operations"],
      ["builtin.toolbar.columns", "view"],
      ["builtin.toolbar.languages", "view"],
      ["builtin.toolbar.density", "view"],
      ["builtin.toolbar.issueDisplay", "view"],
      ["builtin.toolbar.detail", "view"],
      ["builtin.toolbar.discard", "save"],
      ["builtin.toolbar.rowStates.stale", "rowStates"],
      ["builtin.toolbar.search", "operations"],
    ]);
    expect(info.warnings).toEqual([]);
  });

  it("足す部品を標準の部品の途中に置くには、後ろに置く標準の部品を、続けて show に書く", async () => {
    await tp.patchConfig({
      toolbar: { show: [{ use: "bar.count", group: "rowStates" }, "builtin.toolbar.rowStates.unsaved", "builtin.toolbar.namedFilters"] },
    });
    const info = await (await tp.open()).info();
    expect(info.toolbarItems.filter((t) => t.group === "rowStates").map((t) => t.id)).toEqual([
      "builtin.toolbar.rowStates.untranslated",
      "builtin.toolbar.rowStates.issues",
      "builtin.toolbar.rowStates.stale",
      "bar.count",
      "builtin.toolbar.rowStates.unsaved",
      "builtin.toolbar.namedFilters",
    ]);
    // ほかのまとまりの部品は、数も順も変わらない。
    expect(info.toolbarItems.filter((t) => t.group !== "rowStates").map((t) => t.id)).toEqual(STANDARD_TOOLBAR.filter(([, group]) => group !== "rowStates").map(([id]) => id));
    expect(info.warnings).toEqual([]);
  });

  it('base が "empty" なら、show に書いた部品だけを、書いた順に返す。同梱の部品とプラグインの部品を混ぜられる', async () => {
    await tp.patchConfig({
      toolbar: { base: "empty", show: ["builtin.toolbar.detail", { use: "bar.count", group: "find", options: { text: "A" } }, { use: "builtin.toolbar.search", group: "operations" }, "bar.count"] },
    });
    const info = await (await tp.open()).info();
    expect(info.toolbarItems.map((t) => [t.id, t.group, t.component, t.options])).toEqual([
      ["builtin.toolbar.detail", "view", "detail", {}],
      ["bar.count", "find", undefined, { text: "A" }],
      ["builtin.toolbar.search", "operations", "search", {}],
      ["bar.count", "plugins", undefined, {}],
    ]);
    expect(info.warnings).toEqual([]);

    await tp.patchConfig({ toolbar: { base: "empty" } });
    const empty = await (await tp.open()).info();
    expect(empty.toolbarItems).toEqual([]);
    expect(empty.warnings).toEqual([]);

    // 知らない base は、警告して、標準の並びを土台にする。
    await tp.patchConfig({ toolbar: { base: "none", show: ["bar.count"] } });
    const unknown = await (await tp.open()).info();
    expect(unknown.toolbarItems.map((t) => t.id)).toEqual([...STANDARD_TOOLBAR.map(([id]) => id), "bar.count"]);
    expect(unknown.warnings).toEqual(['設定の toolbar の base "none" は使えません（"standard" か "empty" にしてください）。標準の並びを土台にします。']);
  });

  it("アプリに組み込みの部品は 1 回だけ並べられる。知らない group は、警告して、部品の既定のまとまりに並べる", async () => {
    await tp.patchConfig({
      toolbar: { base: "empty", show: ["builtin.toolbar.search", "bar.find", "builtin.toolbar.search", { use: "builtin.toolbar.reload", group: "top" }, { use: "bar.count", group: 3 }] },
    });
    const info = await (await tp.open()).info();
    expect(info.toolbarItems.map((t) => [t.id, t.group])).toEqual([
      ["builtin.toolbar.search", "find"],
      ["builtin.toolbar.reload", "operations"],
      ["bar.count", "plugins"],
    ]);
    expect(info.warnings).toEqual([
      '設定の toolbar の show[1] の部品 "bar.find" は、アプリに組み込みの部品 "search" を描きますが、同じ部品が前にも並んでいます（"builtin.toolbar.search"）。アプリに組み込みの部品は 1 回だけ並べられるため、この部品は出しません。',
      '設定の toolbar の show[2] の部品 "builtin.toolbar.search" は、アプリに組み込みの部品 "search" を描きますが、同じ部品が前にも並んでいます（"builtin.toolbar.search"）。アプリに組み込みの部品は 1 回だけ並べられるため、この部品は出しません。',
      '設定の toolbar の show[3]（"builtin.toolbar.reload"）の group "top" は、ツールバーのまとまりの名前ではありません（使える名前: find, shortcuts, columnFilters, rowStates, operations, view, plugins, save）。部品の既定のまとまり "operations" に並べます。',
      '設定の toolbar の show[4]（"bar.count"）の group 3 は、ツールバーのまとまりの名前ではありません（使える名前: find, shortcuts, columnFilters, rowStates, operations, view, plugins, save）。部品の既定のまとまり "plugins" に並べます。',
    ]);

    // プラグインが、アプリに組み込みの部品を、別のまとまりに置く部品として登録し直せる。show に書くと、同じ部品を描く標準の部品と入れ替わる。
    await tp.patchConfig({ toolbar: ["bar.find"] });
    const replaced = await (await tp.open()).info();
    expect(replaced.toolbarItems.map((t) => t.id)).toEqual([...STANDARD_TOOLBAR.map(([id]) => id).filter((id) => id !== "builtin.toolbar.search"), "bar.find"]);
    expect(replaced.toolbarItems.filter((t) => t.component === "search").map((t) => [t.id, t.group, t.pluginName])).toEqual([["bar.find", "view", "bar"]]);
    expect(replaced.warnings).toEqual([]);
  });

  it("形の誤った toolbar は、警告して、誤った部分を使わない（標準の並びは残る）", async () => {
    const standard = STANDARD_TOOLBAR.map(([id]) => id);
    await tp.patchConfig({ toolbar: "builtin.toolbar.search" });
    const text = await (await tp.open()).info();
    expect(text.toolbarItems.map((t) => [t.id, t.group, t.component])).toEqual(STANDARD_TOOLBAR);
    expect(text.warnings).toEqual(['設定の toolbar は { "show": [足す部品], "hide": [消す部品の ID], "base": "standard" か "empty" } の形か、足す部品の配列にしてください。標準のツールバーを出します。']);

    await tp.patchConfig({ toolbar: { show: "bar.count", hide: "builtin.toolbar.undo", only: ["bar.count"] } });
    const wrong = await (await tp.open()).info();
    expect(wrong.toolbarItems.map((t) => t.id)).toEqual(standard);
    expect(wrong.warnings).toEqual([
      '設定の toolbar の "only" は使えないキーのため無視します（使えるキー: base, show, hide）。',
      '設定の toolbar の hide は、消す部品の ID の配列にしてください（例: ["builtin.toolbar.rowStates"]）。何も消しません。',
      `設定の toolbar の show は、${ENTRY_FORM} の配列にしてください。部品を足しません。`,
    ]);
  });

  it("show に書いた部品を、options と一緒に返す。モジュールは、登録された .js / .mjs だけを返す", async () => {
    await tp.patchConfig({ toolbar: [{ use: "bar.count", options: { text: "A" } }, "bar.count"] });
    const opened = await tp.open();
    const info = await opened.info();
    const added = info.toolbarItems.filter((t) => t.component === undefined);
    expect(added.map((t) => [t.id, t.label, t.pluginName, t.options])).toEqual([
      ["bar.count", "数", "bar", { text: "A" }],
      ["bar.count", "数", "bar", {}],
    ]);
    const mod = await opened.rendererModule("bar.count", "toolbar");
    expect(mod).toEqual({ source: expect.stringContaining("ctx.options.text"), hash: added[0]!.hash, contentType: "text/javascript" });
    // 独自描画としては登録されていないので、種類を変えると読めない。選んでいない部品も、登録されていれば読める。
    expect(await opened.rendererModule("bar.count")).toBeUndefined();
    expect(await opened.rendererModule("bar.css", "toolbar")).toBeUndefined();
    expect(await opened.rendererModule("nope", "toolbar")).toBeUndefined();
    expect((await opened.plugins()).plugins.find((p) => p.name === "bar")?.provides.toolbar).toEqual(["bar.count", "bar.css", "bar.unused", "bar.find"]);
  });

  it("登録されていない部品と、モジュールを配れない部品は、警告して出さない", async () => {
    await tp.patchConfig({ toolbar: { show: ["bar.nope", "bar.css", { options: {} }, "bar.count"] } });
    const info = await (await tp.open()).info();
    expect(info.toolbarItems.map((t) => t.id)).toEqual([...STANDARD_TOOLBAR.map(([id]) => id), "bar.count"]);
    const warnings = info.warnings.join("\n");
    expect(warnings).toContain(`設定の toolbar の show[0] にあるツールバーの部品 "bar.nope" は登録されていません（使える部品: ${registered()}）`);
    expect(warnings).toContain('ツールバーの部品 "bar.css"（プラグイン "bar"）のモジュール "web/style.css" は使えません');
    expect(warnings).toContain(`設定の toolbar の show[2] は、${ENTRY_FORM} の形にしてください。この部品は出しません。`);
  });

  it("プラグインのフォルダの外を指すモジュールの部品は、プラグインごと読み込まない", async () => {
    await tp.write("loc-studio-plugins/bad/index.mjs", `export default { name: "bad", toolbarItems: [{ id: "bad.out", label: "外", module: "../bar/web/count.mjs" }] };`);
    const opened = await tp.open();
    const info = await opened.info();
    expect(info.pluginErrors.map((e) => e.message).join("\n")).toContain("プラグインのフォルダの外を指しています");
    expect(await opened.rendererModule("bad.out", "toolbar")).toBeUndefined();
  });
});
