import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createWorkspace } from "@loc-studio/server";
import type { Workspace } from "@loc-studio/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run } from "./commands.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");
const sample = path.join(repoRoot, "examples", "sample-project");
const sdkPath = path.join(repoRoot, "packages", "sdk", "src", "index.ts");

const UI = "Assets/Text/system/ui.csv";
const CHAPTER = "Assets/Text/chapter01.csv";

const FAKE_PLUGIN = `
import { appendFileSync, existsSync } from "node:fs";
export default {
  name: "fake-batch",
  generators: [{
    id: "fake.reverse",
    version: "1",
    // 実行のたびに変えられる値: 末尾に足す文字、繰り返す回数、大文字にするか。
    cacheParams: (o) => ({ tail: o.tail ?? "", times: o.times ?? 1, upper: o.upper === true }),
    params: () => [
      { key: "tail", label: "末尾に足す文字", type: "string", default: "" },
      { key: "times", label: "繰り返す回数", type: "number", default: 1 },
      { key: "upper", label: "大文字にする", type: "boolean", default: false },
    ],
    input: (ctx) => {
      const text = ctx.language ? ctx.row.text(ctx.language.id) : undefined;
      return text ? { text, language: ctx.language.id } : null;
    },
    async run(inputs, ctx) {
      appendFileSync(ctx.options.counter, "x");
      if (ctx.options.delayMs) await new Promise((r) => setTimeout(r, ctx.options.delayMs));
      if (ctx.options.failFile && existsSync(ctx.options.failFile)) throw new Error("生成に失敗");
      return inputs.map((i) => {
        const reversed = [...i.text].reverse().join("").repeat(ctx.options.times ?? 1);
        return { value: (ctx.options.upper === true ? reversed.toUpperCase() : reversed) + (ctx.options.tail ?? "") };
      });
    },
  }],
  actions: [
    {
      id: "fake.mark",
      label: "作業中にする",
      target: "cell",
      columns: ["textStatus"],
      async run(ctx) {
        return { patches: [{ resourceId: ctx.entry.resource.id, entryKey: ctx.entry.key, columnId: "textStatus", language: ctx.language.id, value: "wip" }] };
      },
    },
    {
      id: "fake.count",
      label: "数える",
      target: "file",
      async run(ctx) { return { message: ctx.entries.length + " 行あります" }; },
    },
    {
      // 行をまとめて受け取れるアクション。まとまりの行数を、options.batchLog のファイルに 1 行ずつ残す。
      id: "fake.markBatch",
      label: "まとめて作業中にする",
      target: "cell",
      columns: ["textStatus"],
      async run(ctx) {
        appendFileSync(ctx.options.batchLog, "run\\n");
        return { patches: [{ resourceId: ctx.entry.resource.id, entryKey: ctx.entry.key, columnId: "textStatus", language: ctx.language.id, value: "wip" }] };
      },
      async runBatch(items) {
        appendFileSync(items[0].options.batchLog, items.length + "\\n");
        return { patches: items.map((item) => ({ resourceId: item.entry.resource.id, entryKey: item.entry.key, columnId: "textStatus", language: item.language.id, value: "wip" })) };
      },
    },
  ],
};
`;

let tmp: string;
let project: string;
let userDataDir: string;
let counter: string;
let failFile: string;
let batchLog: string;
const opened: Workspace[] = [];

async function cli(args: string[], extra: string[] = []) {
  let stdout = "";
  let stderr = "";
  const code = await run([...args, "--project", project, "--user-data-dir", userDataDir, ...extra], {
    stdout: (s) => void (stdout += s),
    stderr: (s) => void (stderr += s),
    env: { LOC_STUDIO_SDK_PATH: sdkPath, LOC_STUDIO_SETTINGS: path.join(tmp, "none", "settings.json") },
    cwd: repoRoot,
  });
  return { code, stdout, stderr };
}

const openWs = async (): Promise<Workspace> => {
  const ws = await createWorkspace({ projectRoot: project, userDataDir, env: {}, sdkPath, pluginTrust: "always" });
  opened.push(ws);
  return ws;
};

const calls = async (): Promise<number> => (await readFile(counter, "utf8").catch(() => "")).length;
/** fake.markBatch の呼ばれ方（まとまりの行数。行ごとに呼ばれたら "run"）。 */
const batches = async (): Promise<string[]> => (await readFile(batchLog, "utf8").catch(() => "")).split("\n").filter((s) => s !== "");

interface StatusJson {
  resources: {
    path: string;
    entries: number;
    unsaved: number;
    issues: { error: number; warning: number; info: number };
    progress: Record<string, Record<string, { complete: number; total: number; percent: number }>>;
  }[];
}

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "loc-studio-cli-batch-"));
  project = path.join(tmp, "project");
  userDataDir = path.join(tmp, "user");
  counter = path.join(tmp, "calls.txt");
  failFile = path.join(tmp, "fail.flag");
  batchLog = path.join(tmp, "batches.txt");
  await cp(sample, project, { recursive: true });
  await writeFile(path.join(project, "loc-studio-plugins", "fake-batch.mjs"), FAKE_PLUGIN);
  const file = path.join(project, "loc-studio.project.json");
  const config = JSON.parse(await readFile(file, "utf8")) as { columns: unknown[] };
  config.columns.push({ id: "back", kind: "generated", scope: "language", generator: "backTr", languages: ["JaEnglish", "ko"] });
  Object.assign(config, {
    generators: { backTr: { use: "fake.reverse", options: { counter, failFile } } },
    actions: ["fake.mark", "fake.count", { use: "fake.markBatch", options: { batchLog } }],
  });
  await writeFile(file, JSON.stringify(config, null, 2));
});

afterEach(async () => {
  for (const ws of opened.splice(0)) await ws.close();
  await rm(tmp, { recursive: true, force: true });
});

describe("status", () => {
  it("JSON の形と件数", async () => {
    const r = await cli(["status", "--json"]);
    expect(r.code).toBe(0);
    const data = JSON.parse(r.stdout) as StatusJson;
    expect(data.resources.map((x) => x.path).sort()).toEqual([CHAPTER, UI]);
    const ui = data.resources.find((x) => x.path === UI)!;
    expect(ui.entries).toBe(4);
    expect(ui.unsaved).toBe(0);
    expect(ui.issues).toEqual(expect.objectContaining({ error: expect.any(Number), warning: expect.any(Number), info: expect.any(Number) }));
    expect(ui.progress["textStatus"]!["ko"]).toEqual({ complete: 0, total: 4, percent: 0 });
    expect(Object.keys(ui.progress["reviewStatus"]!)).toContain("ja");
    // 進捗の計算（設定の grid.progress）を選んでいないプロジェクトでは、その結果の欄を出さない。
    expect("custom" in ui).toBe(false);
    expect("progressCalculator" in data).toBe(false);
  });

  it("--resources と --languages で絞り、テキストにも進捗が出る", async () => {
    const r = await cli(["status"], ["--resources", "**/ui.csv", "--languages", "ko"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(UI);
    expect(r.stdout).not.toContain("chapter01.csv");
    expect(r.stdout).toMatch(/textStatus: ko 0\/4 \(0%\)/);
    expect(r.stdout).not.toMatch(/ja \d/);
    expect(r.stdout).not.toContain("集計しています");
  });

  it("grid.progressUnit が characters なら、進捗を原文の文字数で出し、その旨を示す", async () => {
    const file = path.join(project, "loc-studio.project.json");
    const config = JSON.parse(await readFile(file, "utf8")) as Record<string, unknown>;
    await writeFile(file, JSON.stringify({ ...config, grid: { progressUnit: "characters" } }, null, 2));
    expect((await cli(["set", "textStatus@ko", "done"], ["--resource", UI, "--keys", "UI_OK"])).code).toBe(0);
    const text = await cli(["status"], ["--resources", "**/ui.csv", "--languages", "ko"]);
    expect(text.stdout).toContain("進捗は原文の文字数で集計しています。");
    // ui.csv の原文（ja）は合計 27 文字。「決定」は 2 文字。
    expect(text.stdout).toMatch(/textStatus: ko 2\/27 \(7\.4%\)/);
    const data = JSON.parse((await cli(["status"], ["--resources", "**/ui.csv", "--json"])).stdout) as { progressUnit: string };
    expect(data.progressUnit).toBe("characters");
  });
});

describe("set", () => {
  it("値を設定すると status の進捗が進み、履歴に --user の名前が残る", async () => {
    const r = await cli(["set", "textStatus@ko", "done"], ["--resource", UI, "--keys", "UI_OK,UI_CANCEL", "--user", "batch-bot"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("更新 2");

    const data = JSON.parse((await cli(["status", "--json", "--resources", "**/ui.csv"])).stdout) as StatusJson;
    expect(data.resources[0]!.progress["textStatus"]!["ko"]).toEqual({ complete: 2, total: 4, percent: 50 });

    const ws = await openWs();
    const h = await ws.history({ resourceId: UI, key: "UI_OK", cellId: "textStatus@ko" });
    expect(h[0]).toMatchObject({ by: "batch-bot", newValue: "done", cause: "bulk" });
  });

  it("必須オプションがない・リソースがない・列がない", async () => {
    expect((await cli(["set", "textStatus@ko", "done"], ["--keys", "UI_OK"])).code).toBe(2);
    expect((await cli(["set", "textStatus@ko", "done"], ["--resource", UI])).code).toBe(2);
    expect((await cli(["set", "textStatus@ko", "done"], ["--resource", "none.csv", "--keys", "A"])).code).toBe(2);
    const bad = await cli(["set", "nope@ko", "done"], ["--resource", UI, "--keys", "UI_OK"]);
    expect(bad.code).toBe(2);
    expect(bad.stderr).not.toBe("");
    expect((await cli(["set", "textStatus@ko"], [])).code).toBe(2);
  });
});

describe("save", () => {
  it("ドラフトを書き込み、再実行は 0 件", async () => {
    const ws = await openWs();
    await ws.setText({ resourceId: UI, key: "UI_OK", language: "JaEnglish", value: "Okay" });
    expect((await ws.tree()).some((n) => JSON.stringify(n).includes('"unsaved"'))).toBe(true);
    const r = await cli(["save", "--json"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ resources: 1, saved: 1, conflicts: 0, conflictList: [] });
    expect(await readFile(path.join(project, ...UI.split("/")), "utf8")).toContain("Okay");
    const again = await cli(["save"]);
    expect(again.code).toBe(0);
    expect(again.stdout).toContain("セル 0");
  });
});

describe("save の競合", () => {
  it("競合のセルを一覧に出して終了コード 1", async () => {
    const ws = await openWs();
    await ws.setText({ resourceId: UI, key: "UI_OK", language: "JaEnglish", value: "Mine" });
    const file = path.join(project, ...UI.split("/"));
    await writeFile(file, (await readFile(file, "utf8")).replace("UI_OK,決定,OK,", "UI_OK,決定,Theirs,"));
    const r = await cli(["save"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain(`${UI}  UI_OK  JaEnglish`);
  });
});

describe("generate", () => {
  it("ドライランは生成器を呼ばず件数だけ", async () => {
    const r = await cli(["generate", "back", "--dry-run", "--json"]);
    expect(r.code).toBe(0);
    const d = JSON.parse(r.stdout) as { total: number; cached: number; toRun: number };
    expect(d.total).toBe(23);
    expect(d).toMatchObject({ cached: 0, toRun: 23 });
    expect(await calls()).toBe(0);
    const text = await cli(["generate", "back", "--dry-run", "--resources", "**/ui.csv", "--languages", "ko"]);
    expect(text.stdout).toContain("全体 4 / キャッシュ済み 0 / 実行する分 4");
  });

  it("実行 → 2 回目は全部キャッシュ", async () => {
    const first = await cli(["generate", "back", "--json"]);
    expect(first.code).toBe(0);
    expect(JSON.parse(first.stdout)).toMatchObject({ total: 23, cached: 0, generated: 23, failed: 0 });
    const n = await calls();
    expect(n).toBeGreaterThan(0);

    const second = await cli(["generate", "back", "--json"]);
    expect(second.code).toBe(0);
    expect(JSON.parse(second.stdout)).toMatchObject({ total: 23, cached: 23, generated: 0, failed: 0 });
    expect(await calls()).toBe(n);

    const ws = await openWs();
    const rows = await ws.rows({ resourceId: UI, languages: ["ko"], offset: 0, limit: 1 });
    expect(rows.rows[0]!.cells["back@ko"]).toMatchObject({ value: "인확", generated: "fresh" });
  });

  it("--resources は 1 リソースずつジョブにし、stderr に進捗、テキストの要約", async () => {
    const r = await cli(["generate", "back"], ["--resources", "**/ui.csv", "--languages", "ko"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("生成 4");
    const ws = await openWs();
    const rows = await ws.rows({ resourceId: CHAPTER, languages: ["ko"], offset: 0, limit: 1 });
    expect(rows.rows[0]!.cells["back@ko"]!.generated).toBe("missing");
  });

  it("6 リソースでも、ジョブの上限（1 人 3 つ）に当たらず、全部生成して 0", async () => {
    const file = path.join(project, "loc-studio.project.json");
    const config = JSON.parse(await readFile(file, "utf8")) as { generators: { backTr: { options: Record<string, unknown> } } };
    config.generators.backTr.options["delayMs"] = 200;
    await writeFile(file, JSON.stringify(config, null, 2));
    const uiText = await readFile(path.join(project, ...UI.split("/")), "utf8");
    for (const n of ["a", "b", "c", "d"]) await writeFile(path.join(project, "Assets", "Text", `extra-${n}.csv`), uiText);
    const r = await cli(["generate", "back", "--json"], ["--resources", "**/*.csv"]);
    expect(r.stderr).not.toContain("上限");
    expect(r.code).toBe(0);
    // 同じ入力のリソース（コピー）は、先に済んだ分がキャッシュになる。
    const d = JSON.parse(r.stdout) as { total: number; cached: number; generated: number; failed: number };
    expect(d.total).toBe(23 + 32);
    expect(d.failed).toBe(0);
    expect(d.generated + d.cached).toBe(d.total);
    const ws = await openWs();
    for (const id of [UI, "Assets/Text/extra-d.csv", CHAPTER]) {
      const rows = await ws.rows({ resourceId: id, languages: ["ko"], offset: 0, limit: 1 });
      expect(rows.rows[0]!.cells["back@ko"]!.generated).toBe("fresh");
    }
  });

  it("失敗は終了コード 1", async () => {
    await writeFile(failFile, "1");
    const r = await cli(["generate", "back", "--json"]);
    expect(r.code).toBe(1);
    const d = JSON.parse(r.stdout) as { failed: number; generated: number; errors: string[] };
    expect(d.failed).toBe(23);
    expect(d.generated).toBe(0);
    expect(d.errors[0]).toContain("生成に失敗");
  });

  it("--batch-size で、生成器に 1 回で渡す件数を変える（省略時は生成器の既定）", async () => {
    // 生成器の既定（10 件）では、4 件を 1 回で渡す。
    await cli(["generate", "back"], ["--resources", "**/ui.csv", "--languages", "ko"]);
    expect(await calls()).toBe(1);
    // 1 件ずつなら 4 回、3 件ずつなら 2 回。
    const one = await cli(["generate", "back", "--json"], ["--resources", "**/ui.csv", "--languages", "JaEnglish", "--batch-size", "1"]);
    expect(JSON.parse(one.stdout)).toMatchObject({ total: 4, cached: 0, generated: 4, failed: 0 });
    expect(await calls()).toBe(1 + 4);
    await cli(["generate", "back"], ["--resources", "**/chapter01.csv", "--languages", "JaEnglish", "--batch-size", "3"]);
    // chapter01.csv の英語は 8 行: 3、3、2 の 3 回。
    expect(await calls()).toBe(1 + 4 + 3);
  });

  it("--force: キャッシュ済みのセルも、生成し直す。付けなければ、キャッシュ済みのセルは実行しない", async () => {
    const ui = ["--resources", "**/ui.csv", "--languages", "ko"];
    await cli(["generate", "back"], ui);
    expect(await calls()).toBe(1);
    const again = await cli(["generate", "back", "--json"], ui);
    expect(JSON.parse(again.stdout)).toMatchObject({ total: 4, cached: 4, generated: 0, failed: 0 });
    expect(await calls()).toBe(1);
    // 件数だけ: キャッシュ済みの 4 件を、実行する分に数える。
    const dry = await cli(["generate", "back", "--json", "--dry-run", "--force"], ui);
    expect(JSON.parse(dry.stdout)).toEqual({ columnId: "back", dryRun: true, total: 4, cached: 4, toRun: 4, skipped: 0 });
    expect(await calls()).toBe(1);
    const forced = await cli(["generate", "back", "--json", "--force"], ui);
    expect(forced.code).toBe(0);
    expect(JSON.parse(forced.stdout)).toMatchObject({ total: 4, cached: 4, generated: 4, failed: 0 });
    expect(await calls()).toBe(2);
  });

  it("対象にならなかったセル（生成器が生成しないとしたセル）があれば、件数の行の次に、その数を出す。なければ、出さない", async () => {
    const ui = ["--resources", "**/ui.csv", "--languages", "ko"];
    const none = await cli(["generate", "back", "--dry-run"], ui);
    expect(none.stdout).toBe("back（ドライラン）: 全体 4 / キャッシュ済み 0 / 実行する分 4\n");
    // 韓国語の本文を空にした行（未保存の編集）は、入力がないので、生成しない。
    const ws = await openWs();
    await ws.setText({ resourceId: UI, key: "UI_OK", language: "ko", value: "" });
    const dry = await cli(["generate", "back", "--dry-run"], ui);
    expect(dry.stdout).toBe("back（ドライラン）: 全体 3 / キャッシュ済み 0 / 実行する分 3\n対象外（生成器が生成しないと判断したセル）: 1\n");
    const run = await cli(["generate", "back"], ui);
    expect(run.stdout).toBe("back: 全体 3 / キャッシュ済み 0 / 生成 3 / 失敗 0\n対象外（生成器が生成しないと判断したセル）: 1\n");
    expect(JSON.parse((await cli(["generate", "back", "--json"], ui)).stdout)).toMatchObject({ total: 3, cached: 3, skipped: 1, generated: 0 });
  });

  it("--param: 生成器が宣言した値を、この実行だけ変える（文字、数値、true / false）", async () => {
    const one = ["--resources", "**/ui.csv", "--languages", "JaEnglish", "--keys", "UI_CANCEL"];
    const r = await cli(["generate", "back", "--json"], [...one, "--param", "tail=!", "--param", "times=2", "--param", "upper=true"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ total: 1, cached: 0, generated: 1, failed: 0 });
    const ws = await openWs();
    const rows = await ws.rows({ resourceId: UI, languages: ["JaEnglish"], offset: 0, limit: 10 });
    // "Cancel" を逆にして 2 回繰り返し、大文字にして、末尾に "!" を足す。
    expect(rows.rows.find((row) => row.key === "UI_CANCEL")!.cells["back@JaEnglish"]).toMatchObject({ value: "LECNACLECNAC!", generated: "fresh" });
  });

  it("--param の誤り（宣言にないキー、種類の合わない値、「キー=値」でない書き方）は、終了コード 2 で、生成しない", async () => {
    const one = ["--resources", "**/ui.csv", "--languages", "ko", "--keys", "UI_OK"];
    const unknown = await cli(["generate", "back"], [...one, "--param", "nope=1"]);
    expect(unknown.code).toBe(2);
    expect(unknown.stderr).toContain('--param nope: 生成列 "back" の生成器には、その値がありません（使えるキー: tail（末尾に足す文字）、times（繰り返す回数）、upper（大文字にする））');
    const bool = await cli(["generate", "back"], [...one, "--param", "upper=yes"]);
    expect(bool.code).toBe(2);
    expect(bool.stderr).toContain("--param upper（大文字にする）には true か false を指定してください: yes");
    const num = await cli(["generate", "back"], [...one, "--param", "times=many"]);
    expect(num.code).toBe(2);
    expect(num.stderr).toContain("--param times（繰り返す回数）には数値を指定してください: many");
    const form = await cli(["generate", "back"], [...one, "--param", "tail"]);
    expect(form.code).toBe(2);
    expect(form.stderr).toContain("--param は「キー=値」の形で指定してください: tail");
    expect(await calls()).toBe(0);
  });

  it("--where: 条件に合う行だけを生成する（リソースを絞っても、プロジェクト全体でも）", async () => {
    const one = await cli(["generate", "back", "--json"], ["--resources", "**/ui.csv", "--languages", "ko", "--where", "key = UI_OK or key ~ GOLD"]);
    expect(one.code).toBe(0);
    expect(JSON.parse(one.stdout)).toMatchObject({ total: 2, cached: 0, generated: 2, failed: 0 });
    // まだ生成していない行だけ（プロジェクト全体。韓国語の本文のある行は 11 行で、2 行は生成済み）。
    const rest = await cli(["generate", "back", "--json"], ["--languages", "ko", "--where", "back@ko is empty"]);
    expect(JSON.parse(rest.stdout)).toMatchObject({ total: 9, cached: 0, generated: 9, failed: 0 });
    const ws = await openWs();
    const rows = await ws.rows({ resourceId: UI, languages: ["ko", "JaEnglish"], offset: 0, limit: 10 });
    expect(rows.rows.map((r) => r.cells["back@ko"]!.generated)).toEqual(["fresh", "fresh", "fresh", "fresh"]);
    // 条件の対象でない言語は、生成しない。
    expect(rows.rows.map((r) => r.cells["back@JaEnglish"]!.generated)).toEqual(["missing", "missing", "missing", "missing"]);
    // 条件に合う行がなければ、何も生成せずに 0。
    const none = await cli(["generate", "back"], ["--languages", "ko", "--where", "key = NOPE"]);
    expect(none.code).toBe(0);
    expect(none.stdout).toContain("全体 0 / キャッシュ済み 0 / 生成 0 / 失敗 0");
  });

  it("--keys: そのキーの行だけを、その行のあるリソースで生成する", async () => {
    const r = await cli(["generate", "back", "--json"], ["--languages", "ko", "--keys", "UI_OK,CH01_INTRO_001,NOPE"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ total: 2, cached: 0, generated: 2, failed: 0 });
    const ws = await openWs();
    const ui = await ws.rows({ resourceId: UI, languages: ["ko"], offset: 0, limit: 10 });
    expect(ui.rows.map((row) => [row.key, row.cells["back@ko"]!.generated])).toEqual([
      ["UI_OK", "fresh"],
      ["UI_CANCEL", "missing"],
      ["UI_SAVE_CONFIRM", "missing"],
      ["UI_GOLD", "missing"],
    ]);
    const chapter = await ws.rows({ resourceId: CHAPTER, languages: ["ko"], offset: 0, limit: 2 });
    expect(chapter.rows.map((row) => row.cells["back@ko"]!.generated)).toEqual(["fresh", "missing"]);
  });

  it("--where と --keys の併用、どのリソースにもないキー、誤った式、誤った --batch-size は 2 で、何も生成しない", async () => {
    const both = await cli(["generate", "back"], ["--where", "key = UI_OK", "--keys", "UI_OK"]);
    expect(both.code).toBe(2);
    expect(both.stderr).toContain("--where と --keys はどちらか一方だけを指定してください。");
    const noKey = await cli(["generate", "back"], ["--keys", "NOPE"]);
    expect(noKey.code).toBe(2);
    expect(noKey.stderr).toContain("--keys NOPE の行が対象のリソースにありません。");
    const badWhere = await cli(["generate", "back"], ["--where", "nope = 1"]);
    expect(badWhere.code).toBe(2);
    expect(badWhere.stderr).toContain('条件式の "nope" に対応する列がありません');
    for (const size of ["0", "1.5", "abc"]) {
      const bad = await cli(["generate", "back"], ["--batch-size", size]);
      expect(bad.code).toBe(2);
      expect(bad.stderr).toContain(`--batch-size には 1 以上の整数を指定してください: ${size}`);
    }
    const tooBig = await cli(["generate", "back"], ["--batch-size", "1001"]);
    expect(tooBig.code).toBe(2);
    expect(tooBig.stderr).toContain("batchSize は 1 以上 1000 以下の整数で指定してください");
    expect(await calls()).toBe(0);
  });

  it("生成列でない列・ない列・ない言語・一致しない glob", async () => {
    expect((await cli(["generate", "textStatus"])).code).toBe(2);
    expect((await cli(["generate", "nope"])).code).toBe(2);
    expect((await cli(["generate", "back"], ["--languages", "xx"])).code).toBe(2);
    expect((await cli(["generate", "back"], ["--resources", "**/none.csv"])).code).toBe(2);
    expect((await cli(["generate"])).code).toBe(2);
  });
});

describe("run", () => {
  it("cell 対象: 列 × 言語のセルごとに全行へ。status の進捗が変わり、履歴の causeRef がアクション", async () => {
    const r = await cli(["run", "fake.mark", "--json"], ["--resources", "**/ui.csv", "--languages", "ko"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ actionId: "fake.mark", patched: 4, failed: 0 });
    const ws = await openWs();
    const d = await ws.rowDetail({ resourceId: UI, key: "UI_OK" });
    expect(d.row.cells["textStatus@ko"]!.value).toBe("wip");
    expect(d.row.cells["textStatus@ja"]!.value).toBe("todo");
    const h = await ws.history({ resourceId: UI, key: "UI_OK", cellId: "textStatus@ko" });
    expect(h[0]).toMatchObject({ cause: "action", causeRef: "fake.mark" });
  });

  it("--batch-size: 行をまとめて受け取れるアクションを、その行数ごとにまとめて呼ぶ（省略時は 1 行ずつ）", async () => {
    const r = await cli(["run", "fake.markBatch", "--json"], ["--resources", "**/ui.csv", "--languages", "ko", "--batch-size", "3"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ actionId: "fake.markBatch", patched: 4, failed: 0 });
    // 4 行を 3 行ずつ: 3 行と 1 行。
    expect(await batches()).toEqual(["3", "1"]);
    const ws = await openWs();
    const rows = await ws.rows({ resourceId: UI, languages: ["ko"], offset: 0, limit: 10 });
    expect(rows.rows.map((row) => row.cells["textStatus@ko"]!.value)).toEqual(["wip", "wip", "wip", "wip"]);
    // 省略すると、行ごとに呼ぶ。
    await cli(["run", "fake.markBatch"], ["--resources", "**/ui.csv", "--languages", "JaEnglish", "--keys", "UI_OK,UI_GOLD"]);
    expect(await batches()).toEqual(["3", "1", "run", "run"]);
  });

  it("--batch-size を、行をまとめて受け取れないアクションに付けると 2 で、何も変えない", async () => {
    const plain = await cli(["run", "fake.mark"], ["--resources", "**/ui.csv", "--languages", "ko", "--batch-size", "2"]);
    expect(plain.code).toBe(2);
    expect(plain.stderr).toContain('アクション "fake.mark" は複数の行をまとめて受け取れないので、--batch-size は使えません（1 行ずつ実行します）。');
    const file = await cli(["run", "fake.count"], ["--batch-size", "2"]);
    expect(file.code).toBe(2);
    expect(file.stderr).toContain('アクション "fake.count"（target: file）は、対象の行をまとめて 1 回で受け取るので、--batch-size は使えません。');
    const ws = await openWs();
    const rows = await ws.rows({ resourceId: UI, languages: ["ko"], offset: 0, limit: 10 });
    expect(rows.rows.map((row) => row.cells["textStatus@ko"]!.value)).toEqual(["todo", "todo", "todo", "todo"]);
    // 1 なら、どのアクションでも使える（1 行ずつ）。
    expect((await cli(["run", "fake.mark"], ["--resources", "**/ui.csv", "--languages", "ko", "--batch-size", "1"])).code).toBe(0);
  });

  it("--keys で行を絞る", async () => {
    const r = await cli(["run", "fake.mark"], ["--resources", "**/ui.csv", "--languages", "ko", "--keys", "UI_OK,NOPE"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("反映 1");
  });

  it("--where: 条件に合う行だけに実行し、合う行のないリソースは結果に出さない", async () => {
    const r = await cli(["run", "fake.mark", "--json"], ["--languages", "ko", "--where", "key = UI_GOLD or text@ko = 확인"]);
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({
      actionId: "fake.mark",
      matched: 2,
      patched: 2,
      failed: 0,
      results: [{ resource: UI, cellId: "textStatus@ko", matched: 2, patched: 2, errors: [] }],
    });
    const ws = await openWs();
    const status = async (resourceId: string, key: string) => (await ws.rowDetail({ resourceId, key })).row.cells["textStatus@ko"]!.value;
    expect([await status(UI, "UI_OK"), await status(UI, "UI_CANCEL"), await status(UI, "UI_SAVE_CONFIRM"), await status(UI, "UI_GOLD")]).toEqual(["wip", "todo", "todo", "wip"]);
    expect(await status(CHAPTER, "CH01_INTRO_001")).toBe("todo");
  });

  it("--where: 文字での出力は条件に合った行の数を出し、合う行がなければその旨を出して 0", async () => {
    const r = await cli(["run", "fake.mark"], ["--languages", "ko", "--where", "key = UI_OK"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(`${UI} textStatus@ko: 条件に一致する行 1 / 反映 1\n`);
    expect(r.stdout).toContain("作業中にする（fake.mark）: リソース 1 / 条件に一致する行 1 / 反映 1 / 失敗 0\n");
    expect(r.stdout).not.toContain(CHAPTER);
    // 言語を書かない欄（「どれかの言語」）は、--languages の言語だけを見る。英語の本文にだけ合う条件は、韓国語が対象なら合わない。
    const scoped = await cli(["run", "fake.mark"], ["--languages", "ko", "--where", "text ~ Trust"]);
    expect(scoped.stdout).toContain("条件に一致する行がありません。\n");
    expect((await cli(["run", "fake.mark"], ["--languages", "ko,JaEnglish", "--where", "text ~ Trust"])).stdout).toContain("条件に一致する行 1 / 反映 1");
    const none = await cli(["run", "fake.mark"], ["--languages", "ko", "--where", "key = NOPE"]);
    expect(none.code).toBe(0);
    expect(none.stdout).toBe("条件に一致する行がありません。\n作業中にする（fake.mark）: リソース 0 / 条件に一致する行 0 / 反映 0 / 失敗 0\n");
  });

  it("--where の誤り（--keys との併用、ファイル全体が対象のアクション、式の誤り）は 2 で、何も変えない", async () => {
    const both = await cli(["run", "fake.mark"], ["--languages", "ko", "--where", "key = UI_OK", "--keys", "UI_OK"]);
    expect(both.code).toBe(2);
    expect(both.stderr).toContain("--where と --keys はどちらか一方だけ");
    const file = await cli(["run", "fake.count"], ["--where", "key = UI_OK"]);
    expect(file.code).toBe(2);
    expect(file.stderr).toContain("--where は使えません");
    const bad = await cli(["run", "fake.mark"], ["--languages", "ko", "--where", "nope = 1"]);
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain("nope");
    const ws = await openWs();
    expect((await ws.rowDetail({ resourceId: UI, key: "UI_OK" })).row.cells["textStatus@ko"]!.value).toBe("todo");
  });

  it("file 対象: リソースごとに 1 回、メッセージを表示", async () => {
    const r = await cli(["run", "fake.count"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("4 行あります");
    expect(r.stdout).toContain("8 行あります");
  });

  it("ないアクション・列指定なし・ない言語は 2", async () => {
    expect((await cli(["run", "nope"])).code).toBe(2);
    expect((await cli(["run", "fake.mark"], ["--languages", "xx"])).code).toBe(2);
    expect((await cli(["run", "fake.count"], ["--resources", "**/none.csv"])).code).toBe(2);
    expect((await cli(["run", "fake.mark"], ["--column", "nope"])).code).toBe(2);
  });

  it("アクションが失敗したら 1", async () => {
    const plugin = path.join(project, "loc-studio-plugins", "fake-batch.mjs");
    await writeFile(plugin, (await readFile(plugin, "utf8")).replace("return { message: ctx.entries.length", "throw new Error('壊れた'); return { message: ctx.entries.length"));
    const r = await cli(["run", "fake.count"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("壊れた");
  });
});

describe("entry（行の追加・削除・キーの変更）", () => {
  const lines = async (rel: string): Promise<string[]> => (await readFile(path.join(project, ...rel.split("/")), "utf8")).replace(/\n$/, "").split("\n");

  it("add: 指定した行の後ろに、本文つきで足す（--text は言語ごとに繰り返せ、本文に = があってもよい）", async () => {
    const r = await cli(["entry", "add", "UI_NEW"], ["--resource", UI, "--after", "UI_OK", "--text", "ja=新規", "--text", "ko=a=b"]);
    expect(r).toMatchObject({ code: 0, stderr: "" });
    expect(r.stdout).toBe(`${UI}: 行 UI_NEW を追加（5 行）\n`);
    expect((await lines(UI)).slice(1, 3)).toEqual(["UI_OK,決定,OK,确定,확인,4", "UI_NEW,新規,,,a=b,"]);
    // --after を省くと末尾。--json は当てた変更と行数を返す。
    const j = await cli(["entry", "add", "UI_LAST", "--json"], ["--resource", UI]);
    expect(JSON.parse(j.stdout)).toEqual({ resource: UI, changes: [{ type: "add", key: "UI_LAST" }], entries: 6 });
    expect((await lines(UI)).at(-1)).toBe("UI_LAST,,,,,");
  });

  it("rename: キーを変え、ステータスと履歴が新しいキーに付いてくる", async () => {
    await cli(["set", "textStatus@ko", "done"], ["--resource", UI, "--keys", "UI_OK"]);
    const r = await cli(["entry", "rename", "UI_OK", "UI_CONFIRM"], ["--resource", UI]);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe(`${UI}: キー UI_OK を UI_CONFIRM に変更（4 行）\n`);
    expect((await lines(UI))[1]).toBe("UI_CONFIRM,決定,OK,确定,확인,4");
    const ws = await openWs();
    expect((await ws.rowDetail({ resourceId: UI, key: "UI_CONFIRM" })).row.cells["textStatus@ko"]).toMatchObject({ value: "done" });
    expect(await ws.history({ resourceId: UI, key: "UI_CONFIRM", cellId: "textStatus@ko" })).toHaveLength(1);
  });

  it("remove: --keys の行をまとめて消す", async () => {
    const r = await cli(["entry", "remove"], ["--resource", UI, "--keys", "UI_OK,UI_GOLD"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe(`${UI}: 2 行を削除（UI_OK, UI_GOLD）（2 行）\n`);
    expect((await lines(UI)).map((l) => l.split(",")[0])).toEqual(["ID", "UI_CANCEL", "UI_SAVE_CONFIRM"]);
  });

  it("使い方の誤りは 2、当てられない変更は 1 で、どちらもリソースを変えない", async () => {
    const before = await readFile(path.join(project, ...UI.split("/")), "utf8");
    // 使い方の誤り: 引数やオプションが足りない、知らないサブコマンド、ないリソース、--text の形。
    expect((await cli(["entry", "add"], ["--resource", UI])).code).toBe(2);
    expect((await cli(["entry", "add", "X"], [])).code).toBe(2);
    expect((await cli(["entry", "remove"], ["--resource", UI])).code).toBe(2);
    expect((await cli(["entry", "rename", "UI_OK"], ["--resource", UI])).code).toBe(2);
    expect((await cli(["entry", "move", "UI_OK"], ["--resource", UI])).code).toBe(2);
    expect((await cli(["entry", "add", "X"], ["--resource", "none.csv"])).code).toBe(2);
    expect((await cli(["entry", "add", "X"], ["--resource", UI, "--text", "ja"])).code).toBe(2);
    expect((await cli(["entry", "add", "X"], ["--resource", UI, "--text", "xx=y"])).code).toBe(2); // プロジェクトにない言語
    expect((await cli(["entry", "remove"], ["--resource", UI, "--keys", "A", "--after", "B"])).code).toBe(2); // ほかのサブコマンドのオプション
    // 当てられない変更（すでにあるキー、ない行）は、理由を出して 1。
    const dup = await cli(["entry", "add", "UI_OK"], ["--resource", UI]);
    expect(dup.code).toBe(1);
    expect(dup.stderr).toContain("UI_OK");
    expect((await cli(["entry", "remove"], ["--resource", UI, "--keys", "NOPE"])).code).toBe(1);
    expect((await cli(["entry", "rename", "NOPE", "X"], ["--resource", UI])).code).toBe(1);
    expect(await readFile(path.join(project, ...UI.split("/")), "utf8")).toBe(before);
  });
});

describe("resource create", () => {
  const NEW = "Assets/Text/dlc/new.csv";

  it("見出しだけのリソースを作り、tree に出て、行を足せる", async () => {
    const r = await cli(["resource", "create", NEW]);
    expect(r).toMatchObject({ code: 0, stdout: `リソースを作成しました: ${NEW}\n` });
    expect(await readFile(path.join(project, ...NEW.split("/")), "utf8")).toBe("ID,JP,EN,CN,KR,MaxLen\n");
    expect((await cli(["tree"])).stdout).toContain("new.csv  0 件");
    expect((await cli(["entry", "add", "DLC_1"], ["--resource", NEW, "--text", "ja=追加"])).code).toBe(0);
    expect(await readFile(path.join(project, ...NEW.split("/")), "utf8")).toBe("ID,JP,EN,CN,KR,MaxLen\nDLC_1,追加,,,,\n");
  });

  it("すでにあるリソースは 1、場所の書き方の誤りやフォーマットのない拡張子は 2 で、何も作らない", async () => {
    const before = await readFile(path.join(project, ...UI.split("/")), "utf8");
    expect((await cli(["resource", "create", UI])).code).toBe(1);
    expect(await readFile(path.join(project, ...UI.split("/")), "utf8")).toBe(before);
    expect((await cli(["resource", "create", "../escape.csv"])).code).toBe(2);
    expect((await cli(["resource", "create", "Assets/Text/new.txt"])).code).toBe(2);
    expect((await cli(["resource", "create"])).code).toBe(2);
    await expect(readFile(path.join(tmp, "escape.csv"))).rejects.toThrow();
    await expect(readFile(path.join(project, "Assets", "Text", "new.txt"))).rejects.toThrow();
  });
});

describe("query", () => {
  it("条件に合う行を、リソースごとに数える。原文の量も出す", async () => {
    const r = await cli(["query"], ["--where", "issues >= error"]);
    expect(r).toMatchObject({
      code: 0,
      stdout: ["条件に一致する行: 5 / 12 行（原文 43 文字 / 6 語）", `  ${UI}: 1 / 4`, `  ${CHAPTER}: 4 / 8`, ""].join("\n"),
    });
    // 条件がなければ、すべての行。合う行のないリソースは並べない。
    expect((await cli(["query"])).stdout).toContain("条件に一致する行: 12 / 12 行");
    const none = await cli(["query"], ["--where", "key = NOPE"]);
    expect(none.stdout).toBe("条件に一致する行: 0 / 12 行（原文 0 文字 / 0 語）\n");
  });

  it("--resources と --languages で対象を絞る（式の、言語を省いた欄は、対象の言語のどれか）", async () => {
    const r = await cli(["query"], ["--where", "text is empty", "--resources", "**/chapter01.csv"]);
    expect(r.stdout).toBe(`条件に一致する行: 1 / 8 行（原文 8 文字 / 1 語）\n  ${CHAPTER}: 1 / 8\n`);
    // 日本語には、空の本文がない。
    expect((await cli(["query"], ["--where", "text is empty", "--languages", "ja"])).stdout).toContain("条件に一致する行: 0 / 12 行");
  });

  it("--group-by で、欄の値ごとの行数と原文の量を出す（選択式の列は、選択肢の順と表示名）", async () => {
    await cli(["set", "textStatus@ko", "done"], ["--resource", UI, "--keys", "UI_OK"]);
    const r = await cli(["query"], ["--group-by", "textStatus@ko"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain(["", "集計（textStatus@ko）:", "  未着手: 11 行（127 文字 / 14 語）", "  確定: 1 行（2 文字 / 1 語）", ""].join("\n"));
  });

  it("--limit で行を出し、--columns で出すセルを選ぶ", async () => {
    const r = await cli(["query"], ["--where", 'key ~ "UI_"', "--limit", "1", "--columns", "text@ja,text@ko"]);
    expect(r.stdout).toBe(
      ["条件に一致する行: 4 / 12 行（原文 27 文字 / 5 語）", `  ${UI}: 4 / 4`, "", "行:", `  ${UI}  UI_OK`, "    text@ja: 決定", "    text@ko: 확인", "  …（4 行のうち 1 行。--limit で増やせます）", ""].join("\n"),
    );
  });

  it("--format csv で、条件に合う行を CSV にして標準出力に出す", async () => {
    const r = await cli(["query"], ["--where", 'key ~ "UI_"', "--format", "csv", "--columns", "text@ja,text@JaEnglish"]);
    expect(r).toMatchObject({
      code: 0,
      stdout: ["resource,key,text@ja,text@JaEnglish", `${UI},UI_OK,決定,OK`, `${UI},UI_CANCEL,キャンセル,Cancel`, `${UI},UI_SAVE_CONFIRM,セーブしますか？,Save your progress?`, `${UI},UI_GOLD,所持金：{gold} G,Gold: {gold} G`, ""].join("\r\n"),
    });
  });

  it("--out でファイルに書き、--bom で先頭に BOM を付ける。--group-by があれば集計を書き出す", async () => {
    const out = path.join(tmp, "result.tsv");
    const r = await cli(["query"], ["--where", "key = UI_OK", "--format", "tsv", "--columns", "text@ja", "--out", out, "--bom"]);
    expect(r).toMatchObject({ code: 0, stdout: `1 行を書き出しました: ${out}\n` });
    expect(await readFile(out, "utf8")).toBe(`\uFEFFresource\tkey\ttext@ja\r\n${UI}\tUI_OK\t決定\r\n`);
    const groups = await cli(["query"], ["--format", "csv", "--group-by", "resource"]);
    expect(groups.stdout).toBe(["resource,rows,characters,words", `${CHAPTER},8,102,10`, `${UI},4,27,5`, ""].join("\r\n"));
  });

  it("--count と --per-language で、集計の表を出す（言語ごとの行、条件ごとの数、合計）。言語を省いた列は、その言語の列になる", async () => {
    await cli(["set", "textStatus@ko", "done"], ["--resource", UI, "--keys", "UI_OK"]);
    const r = await cli(["query"], ["--per-language", "--languages", "JaEnglish,ko", "--count", "未翻訳=text is empty", "--count", "確定=textStatus = done"]);
    expect(r).toMatchObject({
      code: 0,
      stdout: [
        "言語 / 行数 / 原文の文字数 / 原文の語数 / 未翻訳 / 確定",
        "  英語（日本語から翻訳） / 12 / 129 / 15 / 0 / 0",
        "  韓国語 / 12 / 129 / 15 / 1 / 1",
        "  合計 / 24 / 258 / 30 / 1 / 1",
        "",
      ].join("\n"),
    });
    // 言語ごとでなければ、条件に合う行を 1 行で数える（1 行だけの表には、合計の行を付けない）。
    const one = await cli(["query"], ["--where", 'key ~ "UI_"', "--count", "韓国語が確定=textStatus@ko = done"]);
    expect(one.stdout).toBe(["行数 / 原文の文字数 / 原文の語数 / 韓国語が確定", "  4 / 27 / 5 / 1", ""].join("\n"));
  });

  it("--count と --per-language の集計の表も、--format と --json で出せる", async () => {
    await cli(["set", "textStatus@ko", "done"], ["--resource", UI, "--keys", "UI_OK"]);
    const args = ["--per-language", "--languages", "ko", "--group-by", "textStatus", "--count", "未翻訳=text is empty"];
    const csv = await cli(["query"], [...args, "--format", "csv"]);
    expect(csv.stdout).toBe(["language,textStatus,rows,characters,words,未翻訳", "ko,todo,11,127,14,1", "ko,done,1,2,1,0", ""].join("\r\n"));
    const r = await cli(["query", "--json"], args);
    const data = JSON.parse(r.stdout) as { columns: { id: string }[]; rows: { values: unknown[] }[]; total: { values: unknown[] } };
    expect(data.columns.map((c) => c.id)).toEqual(["language", "textStatus", "rows", "characters", "words", "未翻訳"]);
    expect(data.rows.map((x) => x.values)).toEqual([
      ["ko", "todo", 11, 127, 14, 1],
      ["ko", "done", 1, 2, 1, 0],
    ]);
    expect(data.total.values).toEqual([null, null, 12, 129, 15, 1]);
  });

  it("--count の書き方の誤りと、行を出すオプションとの併用は、使い方の誤りとして断る", async () => {
    const shape = await cli(["query"], ["--count", "未翻訳"]);
    expect(shape.code).toBe(2);
    expect(shape.stderr).toContain("--count は「見出し=条件式」の形で指定してください");
    const mixed = await cli(["query"], ["--per-language", "--limit", "3"]);
    expect(mixed.code).toBe(2);
    expect(mixed.stderr).toContain("--limit と --columns とは同時に指定できません");
    const bad = await cli(["query"], ["--count", "x=nope = 1"]);
    expect(bad.code).not.toBe(0);
    expect(bad.stderr).toContain("counts[0]（x）");
  });

  it("--calc と --percent で、集計の表に計算列を足す（--calc の列、--percent の列の順）。--format と --json でも出せる", async () => {
    await cli(["set", "textStatus@ko", "done"], ["--resource", UI, "--keys", "UI_OK"]);
    const args = ["--per-language", "--languages", "JaEnglish,ko", "--count", "未翻訳=text is empty", "--percent", "翻訳率=(rows - 未翻訳) / rows", "--calc", "残り=rows - 確定", "--count", "確定=textStatus = done", "--percent", "全体の割合 = rows / total(rows)"];
    const r = await cli(["query"], args);
    expect(r).toMatchObject({
      code: 0,
      stdout: [
        "言語 / 行数 / 原文の文字数 / 原文の語数 / 未翻訳 / 確定 / 残り / 翻訳率 / 全体の割合",
        "  英語（日本語から翻訳） / 12 / 129 / 15 / 0 / 0 / 12 / 100.0% / 50.0%",
        "  韓国語 / 12 / 129 / 15 / 1 / 1 / 11 / 91.7% / 50.0%",
        "  合計 / 24 / 258 / 30 / 1 / 1 / 23 / 95.8% / 100.0%",
        "",
      ].join("\n"),
    });
    const csv = await cli(["query"], [...args, "--format", "csv"]);
    expect(csv.stdout).toBe(["language,rows,characters,words,未翻訳,確定,残り,翻訳率,全体の割合", "JaEnglish,12,129,15,0,0,12,100.0%,50.0%", "ko,12,129,15,1,1,11,91.7%,50.0%", ""].join("\r\n"));
    const data = JSON.parse((await cli(["query", "--json"], args)).stdout) as { columns: { id: string; kind: string; format?: string }[]; rows: { values: unknown[] }[] };
    expect(data.columns.slice(6).map((c) => [c.kind, c.id, c.format])).toEqual([
      ["calc", "残り", "number"],
      ["calc", "翻訳率", "percent"],
      ["calc", "全体の割合", "percent"],
    ]);
    expect(data.rows[1]!.values.slice(6)).toEqual([11, 11 / 12, 0.5]);
    // 計算列だけでも、集計の表になる。
    const only = await cli(["query"], ["--where", 'key ~ "UI_"', "--calc", "1 行あたりの文字数=characters / rows"]);
    expect(only.stdout).toBe(["行数 / 原文の文字数 / 原文の語数 / 1 行あたりの文字数", "  4 / 27 / 5 / 6.75", ""].join("\n"));
  });

  it("--calc と --percent の書き方の誤り、式の誤り、行を出すオプションとの併用は、断る", async () => {
    const shape = await cli(["query"], ["--calc", "残り"]);
    expect(shape.code).toBe(2);
    expect(shape.stderr).toContain('--calc は「見出し=計算式」の形で指定してください（例: --calc "翻訳率=翻訳済み / rows"）: 残り');
    const percent = await cli(["query"], ["--percent", "率="]);
    expect(percent.code).toBe(2);
    expect(percent.stderr).toContain("--percent は「見出し=計算式」の形で指定してください");
    const mixed = await cli(["query"], ["--calc", "x=rows", "--columns", "text@ja"]);
    expect(mixed.code).toBe(2);
    expect(mixed.stderr).toContain("--limit と --columns とは同時に指定できません");
    const bad = await cli(["query"], ["--percent", "率=nope / rows"]);
    expect(bad.code).not.toBe(0);
    expect(bad.stderr).toContain('calcs[0]（率）の式にある "nope" は、列の名前ではありません');
  });

  it("--json は、数、集計、行をそのまま出す", async () => {
    const r = await cli(["query", "--json"], ["--where", "issues >= error", "--group-by", "resource", "--limit", "2", "--columns", "text@ja"]);
    expect(r.code).toBe(0);
    const data = JSON.parse(r.stdout) as { matched: { rows: number }; totalRows: number; groups: { values: unknown[]; rows: number }[]; rows: { path: string; key: string }[] };
    expect(data.matched.rows).toBe(5);
    expect(data.totalRows).toBe(12);
    expect(data.groups.map((g) => [g.values[0], g.rows])).toEqual([
      [CHAPTER, 4],
      [UI, 1],
    ]);
    expect(data.rows.map((x) => [x.path, x.key])).toEqual([
      [UI, "UI_SAVE_CONFIRM"],
      [CHAPTER, "CH01_CHOICE_001A"],
    ]);
  });

  it("式や引数の誤りは終了コード 2 で、何が違うかを出す", async () => {
    const bad = await cli(["query"], ["--where", "nope = 1"]);
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain('条件式の "nope" に対応する列がありません');
    const syntax = await cli(["query"], ["--where", "text@ko ="]);
    expect(syntax.code).toBe(2);
    expect(syntax.stderr).toContain("条件式の 10 文字目");
    expect((await cli(["query"], ["--languages", "xx"])).code).toBe(2);
    expect((await cli(["query"], ["--resources", "nope/**"])).stderr).toContain("--resources に一致するリソースがありません");
    expect((await cli(["query"], ["--format", "xlsx"])).stderr).toContain("--format には csv か tsv");
    expect((await cli(["query"], ["--out", "x.csv"])).stderr).toContain("--format csv か --format tsv と一緒に");
    expect((await cli(["query", "--json"], ["--format", "csv"])).code).toBe(2);
    expect((await cli(["query"], ["--limit", "-1"])).code).toBe(2);
    expect((await cli(["query"], ["--group-by", "textStatus"])).code).toBe(2);
  });
});

describe("glossary", () => {
  beforeEach(async () => {
    const dir = path.join(project, "Assets", "Glossary");
    await import("node:fs/promises").then((fs) => fs.mkdir(dir, { recursive: true }));
    await writeFile(path.join(dir, "terms.csv"), "ID,JP,EN,CN,KR\nTERM_HERB,薬草,herb,药草,약초\nTERM_CLINIC,診療所,clinic,,\n");
    const file = path.join(project, "loc-studio.project.json");
    const config = JSON.parse(await readFile(file, "utf8")) as Record<string, any>;
    config.tree = { use: "builtin.globTree", options: { include: ["Assets/Text/**/*.csv", "Assets/Glossary/**/*.csv"], glossary: ["Assets/Glossary/**"] } };
    await writeFile(file, JSON.stringify(config, null, 2));
  });

  it("用語の一覧を、表記とリソースと一緒に出す", async () => {
    const r = await cli(["glossary"]);
    expect(r).toMatchObject({ code: 0, stderr: "" });
    expect(r.stdout).toBe(
      [
        "用語: 2 件",
        "  TERM_HERB  ja: 薬草  JaEnglish: herb  zh-Hans: 药草  ko: 약초  （Assets/Glossary/terms.csv）",
        "  TERM_CLINIC  ja: 診療所  JaEnglish: clinic  （Assets/Glossary/terms.csv）",
        "",
      ].join("\n"),
    );
  });

  it("--find と --language で、本文に出てくる用語だけを出す。--json では位置も出す", async () => {
    const r = await cli(["glossary", "--find", "診療所の薬草", "--language", "ja", "--languages", "ja,ko", "--json"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({
      terms: [
        { resourceId: "Assets/Glossary/terms.csv", key: "TERM_CLINIC", text: { ja: "診療所" } },
        { resourceId: "Assets/Glossary/terms.csv", key: "TERM_HERB", text: { ja: "薬草", ko: "약초" } },
      ],
      matches: [
        { start: 0, end: 3, term: 0 },
        { start: 4, end: 6, term: 1 },
      ],
    });
  });

  it("--find だけ、知らない言語は、使い方の誤りとして終了コード 2 で終わる", async () => {
    const onlyFind = await cli(["glossary", "--find", "薬草"]);
    expect(onlyFind.code).toBe(2);
    expect(onlyFind.stderr).toContain("--find と --language は一緒に指定してください");
    const unknown = await cli(["glossary", "--find", "薬草", "--language", "fr"]);
    expect(unknown.code).toBe(2);
    expect(unknown.stderr).toContain("fr");
  });
});
