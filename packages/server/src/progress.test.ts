/**
 * 進捗の計算（ProgressCalculator。設定の grid.progress）。ツリーに出す進捗を、プラグインの計算で出す。
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Plugin, ProgressContext, ProgressValue } from "@loc-studio/sdk";
import type { Workspace } from "./api-types.js";
import { makeTestProject, UI } from "./testing.js";
import type { TestProject } from "./testing.js";

/** 計算が受け取った値の記録。 */
let calls: { resource: string; rows: number; languages: string[]; columns: string[]; options: unknown }[] = [];
/** テストごとに差し替える、計算の中身。 */
let result: (ctx: ProgressContext) => unknown = () => ({});

/** 訳文が空でない行を「済み」と数える（原文の言語は出さない）。options.only があれば、その言語だけ。 */
const translated = (ctx: ProgressContext): Record<string, ProgressValue> => {
  const only = Array.isArray(ctx.options["only"]) ? (ctx.options["only"] as string[]) : undefined;
  const out: Record<string, ProgressValue> = {};
  for (const l of ctx.languages) {
    if (l.basedOn === undefined || (only && !only.includes(l.id))) continue;
    out[l.id] = { complete: ctx.rows.filter((r) => (r.row.text(l.id) ?? "") !== "").length, total: ctx.rows.length };
  }
  return out;
};

const plugin: Plugin = {
  name: "progress-test",
  progress: [
    {
      id: "t.progress",
      unit: "行（訳文あり）",
      calculate(ctx) {
        calls.push({ resource: ctx.resource.id, rows: ctx.rows.length, languages: ctx.languages.map((l) => l.id), columns: ctx.columns.map((c) => c.id), options: ctx.options });
        return result(ctx) as Record<string, ProgressValue>;
      },
    },
    { id: "t.noUnit", calculate: () => ({ ko: { complete: 1, total: 2 } }) },
  ],
};

let tp: TestProject;
let ws: Workspace;
const open = async (grid: Record<string, unknown> | null): Promise<Workspace> => {
  await tp.patchConfig({ grid });
  ws = await tp.open({ extraBuiltins: [plugin] });
  return ws;
};
const statsOf = async (id = UI) => (await ws.stats({ resourceIds: [id] }))[0]!;
const progressWarnings = async (): Promise<string[]> => (await ws.info()).warnings.filter((w) => w.includes("進捗の計算"));

beforeEach(async () => {
  calls = [];
  result = translated;
  tp = await makeTestProject();
});
afterEach(async () => {
  await tp.cleanup();
});

describe("進捗の計算（grid.progress）", () => {
  it("選んだ計算の結果が、リソースの集計の custom に入り、プロジェクトの情報に計算の ID と単位が出る", async () => {
    await open({ progress: "t.progress" });
    expect((await ws.info()).grid.progress).toEqual({ id: "t.progress", unit: "行（訳文あり）" });
    const s = await statsOf();
    // ui.csv は 4 行。3 つの訳し先の言語は、どの行にも訳文がある。原文（ja）は出さない。
    expect(s.custom).toEqual({ JaEnglish: { complete: 4, total: 4 }, "zh-Hans": { complete: 4, total: 4 }, ko: { complete: 4, total: 4 } });
    expect(calls).toEqual([{ resource: UI, rows: 4, languages: ["ja", "JaEnglish", "zh-Hans", "ko"], columns: ["key", "text", "textStatus", "reviewStatus"], options: {} }]);
    // 列の選択肢から数える進捗も、これまでどおり返す（画面は、計算を選んでいれば custom を出す）。
    expect(s.progress["textStatus"]!["ko"]).toEqual({ complete: 0, total: 4 });
    expect(await progressWarnings()).toEqual([]);
  });

  it("計算は、未保存の編集を含む本文を受け取る。本文を変えると、計算し直す", async () => {
    await open({ progress: "t.progress" });
    expect((await statsOf()).custom!["ko"]).toEqual({ complete: 4, total: 4 });
    await ws.setText({ resourceId: UI, key: "UI_OK", language: "ko", value: "" });
    expect((await statsOf()).custom!["ko"]).toEqual({ complete: 3, total: 4 });
    expect(calls.length).toBe(2);
    // 何も変わっていなければ、覚えた結果を返して、計算は呼ばない。
    await statsOf();
    expect(calls.length).toBe(2);
  });

  it("設定の options を、計算に渡す", async () => {
    await open({ progress: { use: "t.progress", options: { only: ["ko"] } } });
    expect((await statsOf()).custom).toEqual({ ko: { complete: 4, total: 4 } });
    expect(calls[0]!.options).toEqual({ only: ["ko"] });
  });

  it("単位を出さない計算では、プロジェクトの情報に単位が入らない", async () => {
    await open({ progress: "t.noUnit" });
    expect((await ws.info()).grid.progress).toEqual({ id: "t.noUnit" });
    expect((await statsOf()).custom).toEqual({ ko: { complete: 1, total: 2 } });
  });

  it("計算を選んでいなければ、custom は入らず、計算も呼ばない", async () => {
    await open(null);
    expect((await ws.info()).grid.progress).toBeUndefined();
    const s = await statsOf();
    expect("custom" in s).toBe(false);
    expect(calls).toEqual([]);
  });

  it("登録されていない計算を選んだら、警告にして、custom は入れない（列から数える進捗を出す）", async () => {
    await open({ progress: "t.nothing" });
    const info = await ws.info();
    expect(info.grid.progress).toBeUndefined();
    expect(await progressWarnings()).toEqual([
      '設定の grid.progress にある進捗の計算 "t.nothing" は登録されていません（使える進捗の計算: "t.progress", "t.noUnit"）。列の選択肢から数える、既定の進捗を出します。',
    ]);
    expect("custom" in (await statsOf())).toBe(false);
  });

  it("書き方の誤った grid.progress は、警告にして、使わない", async () => {
    await open({ progress: 5 });
    expect((await ws.info()).grid.progress).toBeUndefined();
    expect(await progressWarnings()).toEqual([expect.stringContaining('設定の grid.progress は、進捗の計算の ID か { "use": "ID", "options": { … } } の形にしてください')]);
    expect("custom" in (await statsOf())).toBe(false);
  });

  it("計算が失敗したら、プラグインの ID とリソースを添えて警告にし、そのリソースの custom は空にする（列から数える進捗に戻さない）", async () => {
    await open({ progress: "t.progress" });
    result = () => {
      throw new Error("数えられません");
    };
    const s = await statsOf();
    expect(s.custom).toEqual({});
    expect(await progressWarnings()).toEqual([`進捗の計算 "t.progress"（リソース ${UI}）が失敗しました: 数えられません`]);
    // ほかの集計は返す。
    expect(s.entries).toBe(4);
  });

  it("オブジェクトでない結果は、失敗として扱う", async () => {
    await open({ progress: "t.progress" });
    result = () => [1, 2];
    expect((await statsOf()).custom).toEqual({});
    expect(await progressWarnings()).toEqual([expect.stringContaining("結果が、言語の ID をキーにしたオブジェクトではありません")]);
  });

  it("正しくない数と、プロジェクトにない言語は、その言語だけ捨てて警告にし、ほかの言語は出す", async () => {
    await open({ progress: "t.progress" });
    result = () => ({
      ko: { complete: 2, total: 4 },
      JaEnglish: { complete: 5, total: 4 },
      "zh-Hans": { complete: -1, total: 4 },
      ja: { complete: "1", total: 4 },
      fr: { complete: 1, total: 1 },
    });
    expect((await statsOf()).custom).toEqual({ ko: { complete: 2, total: 4 } });
    const warnings = await progressWarnings();
    expect(warnings).toHaveLength(4);
    for (const lang of ["JaEnglish", "zh-Hans", "ja"]) {
      expect(warnings).toContainEqual(expect.stringContaining(`が言語 "${lang}" に返した値が、{ complete, total }（0 以上の数で、complete は total 以下）の形ではありません`));
    }
    expect(warnings).toContainEqual(expect.stringContaining('が返した言語 "fr" は、プロジェクトにありません'));
  });

  it("プラグインの一覧に、進捗の計算が出る", async () => {
    await open(null);
    const p = (await ws.plugins()).plugins.find((x) => x.name === "progress-test")!;
    expect(p.provides.progress).toEqual(["t.progress", "t.noUnit"]);
  });
});
