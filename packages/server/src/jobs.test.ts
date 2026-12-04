import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GeneratorInput, Plugin } from "@loc-studio/sdk";
import type { Workspace } from "./api-types.js";
import { CHAPTER, makeTestProject, sleep, UI } from "./testing.js";
import type { TestProject } from "./testing.js";

const gen = { calls: 0, inputs: [] as GeneratorInput[], failTimes: 0, delayMs: 0 };
/** fake.tuned（実行のたびに変えられる値と、まとめての生成で対象にしないセルのある生成器）の記録。 */
const tuned = { calls: 0, inputs: [] as GeneratorInput[], prefix: "", badParams: false };
const fakePlugin: Plugin = {
  name: "fake-jobs",
  generators: [
    {
      id: "fake.reverse",
      version: "1",
      batchSize: 2,
      retries: 2,
      cacheParams: (o) => ({ suffix: o.suffix }),
      input: (ctx) => {
        const text = ctx.language ? ctx.row.text(ctx.language.id) : undefined;
        return text ? { text, language: ctx.language!.id } : null;
      },
      async run(inputs, ctx) {
        gen.calls++;
        if (gen.delayMs > 0) await sleep(gen.delayMs);
        if (gen.failTimes > 0) {
          gen.failTimes--;
          throw new Error("一時的な失敗");
        }
        gen.inputs.push(...inputs);
        return inputs.map((i) => ({ value: `${[...i.text].reverse().join("")}${String(ctx.options.suffix ?? "")}` }));
      },
    },
    {
      // 値の末尾に options の mark を足す。upper が true なら、大文字にする。UI_CANCEL の行は、まとめての生成では対象にしない。
      id: "fake.tuned",
      version: "1",
      batchSize: 5,
      cacheParams: (o) => ({ mark: o.mark ?? null }),
      params: (o) =>
        tuned.badParams
          ? ([{ key: "", label: "名前のない項目", type: "string" }] as never)
          : [
              { key: "mark", label: "末尾に足す印", type: "string", default: String(o.mark ?? "") },
              { key: "upper", label: "大文字にする", type: "boolean", default: false },
            ],
      input: (ctx) => {
        const text = ctx.language ? ctx.row.text(ctx.language.id) : undefined;
        if (!text) return null;
        return {
          text,
          language: ctx.language!.id,
          ...(ctx.options.upper === true ? { extra: { upper: true } } : {}),
          ...(ctx.entry.key === "UI_CANCEL" ? { bulk: false } : {}),
        };
      },
      async run(inputs, ctx) {
        tuned.calls++;
        tuned.inputs.push(...inputs);
        return inputs.map((i) => ({ value: `${tuned.prefix}${i.extra?.["upper"] === true ? i.text.toUpperCase() : i.text}${String(ctx.options.mark ?? "")}` }));
      },
    },
  ],
  actions: [
    {
      id: "fake.upper",
      label: "大文字",
      target: "cell",
      columns: ["text"],
      async run(ctx) {
        return {
          patches: [
            { resourceId: ctx.entry!.resource.id, entryKey: ctx.entry!.key, columnId: "text", language: ctx.language!.id, value: String(ctx.value).toUpperCase() },
          ],
          message: `${ctx.entry!.key} を変えました`,
        };
      },
    },
    {
      id: "fake.mark",
      label: "作業中にする",
      target: "row",
      when: (ctx) => ctx.entry!.key !== "UI_CANCEL",
      async run(ctx) {
        return { patches: [{ resourceId: ctx.entry!.resource.id, entryKey: ctx.entry!.key, columnId: "textStatus", language: "ko", value: "wip" }] };
      },
    },
    {
      id: "fake.count",
      label: "数える",
      target: "selection",
      async run(ctx) {
        return { message: `${ctx.entries!.length} 行`, open: { url: "https://example.com/" } };
      },
    },
    {
      id: "fake.file",
      label: "ファイル",
      target: "file",
      async run(ctx) {
        return { message: `${ctx.entries!.length} 行`, patches: [{ resourceId: UI, entryKey: "UI_OK", columnId: "nope", value: 1 }] };
      },
    },
  ],
};

let tp: TestProject;
let ws: Workspace;
beforeEach(async () => {
  Object.assign(gen, { calls: 0, inputs: [], failTimes: 0, delayMs: 0 });
  Object.assign(tuned, { calls: 0, inputs: [], prefix: "", badParams: false });
  tp = await makeTestProject({ plugins: [fakePlugin] });
  const config = JSON.parse(await tp.read("loc-studio.project.json")) as { columns: unknown[] };
  await tp.patchConfig({
    columns: [
      ...config.columns,
      { id: "back", kind: "generated", scope: "language", generator: "backTr", languages: ["JaEnglish", "ko"] },
      { id: "tuned", kind: "generated", scope: "language", generator: "tunedGen", languages: ["ko", "zh-Hans"] },
    ],
    generators: { backTr: { use: "fake.reverse", options: { suffix: "!" } }, tunedGen: { use: "fake.tuned", options: { mark: "#" } } },
    actions: ["fake.upper", "fake.mark", "fake.count", "fake.file"],
  });
  ws = await tp.open();
});
afterEach(async () => {
  await tp.cleanup();
});

describe("generate", () => {
  it("dryRun は件数だけ、生成のあとは fresh、2 回目はキャッシュ", async () => {
    const dry = await ws.generate({ columnId: "back", scope: "resource", resourceId: UI, dryRun: true });
    expect(dry).toEqual({ total: 8, cached: 0, toRun: 8, skipped: 0, batchSize: 2 });
    expect(gen.calls).toBe(0);
    let r = await ws.rows({ resourceId: UI, languages: ["ko"], offset: 0, limit: 1 });
    expect(r.rows[0]!.cells["back@ko"]).toEqual({ value: undefined, generated: "missing" });

    const run = await ws.generate({ columnId: "back", scope: "resource", resourceId: UI });
    expect(run).toMatchObject({ total: 8, cached: 0, toRun: 8 });
    const job = await ws.waitForJob(run.jobId!);
    expect(job).toMatchObject({ status: "done", done: 8, failed: 0, kind: "generate", startedBy: "tester" });
    expect(gen.calls).toBe(4); // batchSize 2
    r = await ws.rows({ resourceId: UI, languages: ["ko"], offset: 0, limit: 1 });
    expect(r.rows[0]!.cells["back@ko"]).toEqual({ value: "인확!", generated: "fresh" });

    const again = await ws.generate({ columnId: "back", scope: "resource", resourceId: UI });
    expect(again).toEqual({ total: 8, cached: 8, toRun: 0, skipped: 0, batchSize: 2 });
    expect(gen.calls).toBe(4);
    expect((await ws.jobs()).map((j) => j.id)).toContain(run.jobId);
    expect(await ws.job({ id: run.jobId! })).toMatchObject({ status: "done" });
  });

  it("入力が変わると stale、生成し直すと fresh", async () => {
    const run = await ws.generate({ columnId: "back", scope: "cell", resourceId: UI, keys: ["UI_OK"], languages: ["ko"] });
    expect(run.toRun).toBe(1);
    await ws.waitForJob(run.jobId!);
    await ws.setText({ resourceId: UI, key: "UI_OK", language: "ko", value: "좋아" });
    let c = (await ws.rowDetail({ resourceId: UI, key: "UI_OK" })).row.cells["back@ko"]!;
    expect(c).toEqual({ value: "인확!", generated: "stale", stale: true });
    const stale = await ws.rows({ resourceId: UI, languages: ["ko"], offset: 0, limit: 10, onlyStale: true });
    expect(stale.rows.map((x) => x.key)).toEqual(["UI_OK"]);
    // 元に戻すとキャッシュの結果がまた使える。
    await ws.setText({ resourceId: UI, key: "UI_OK", language: "ko", value: "확인" });
    c = (await ws.rowDetail({ resourceId: UI, key: "UI_OK" })).row.cells["back@ko"]!;
    expect(c.generated).toBe("fresh");
    await ws.setText({ resourceId: UI, key: "UI_OK", language: "ko", value: "좋아" });
    const r2 = await ws.generate({ columnId: "back", scope: "selection", resourceId: UI, keys: ["UI_OK"], languages: ["ko"] });
    await ws.waitForJob(r2.jobId!);
    c = (await ws.rowDetail({ resourceId: UI, key: "UI_OK" })).row.cells["back@ko"]!;
    expect(c).toEqual({ value: "아좋!", generated: "fresh" });
  });

  it("失敗したら retries の回数まで試す", async () => {
    gen.failTimes = 2;
    const run = await ws.generate({ columnId: "back", scope: "cell", resourceId: UI, keys: ["UI_OK"], languages: ["ko"] });
    expect(await ws.waitForJob(run.jobId!)).toMatchObject({ status: "done", done: 1 });
    expect(gen.calls).toBe(3);
  });

  it("retries を超えて失敗したら failed（済んだ分は残る）", async () => {
    gen.failTimes = 100;
    const run = await ws.generate({ columnId: "back", scope: "cell", resourceId: UI, keys: ["UI_OK"], languages: ["ko"] });
    const job = await ws.waitForJob(run.jobId!);
    expect(job).toMatchObject({ status: "failed", done: 0, failed: 1 });
    expect(job.error).toContain("一時的な失敗");
  });

  it("cancelJob はバッチの合間に止める", async () => {
    gen.delayMs = 40;
    const run = await ws.generate({ columnId: "back", scope: "project" });
    expect(run.total).toBe(23); // 12 行 × 2 言語。空の本文（CH01_CHOICE_001B の ko）は入力なし
    await sleep(60);
    const c = await ws.cancelJob({ id: run.jobId! });
    expect(["running", "queued"]).toContain(c.status);
    const job = await ws.waitForJob(run.jobId!);
    expect(job.status).toBe("cancelled");
    expect(job.done).toBeGreaterThan(0);
    expect(job.done).toBeLessThan(23);
    // 済んだ分はキャッシュに残る。
    const dry = await ws.generate({ columnId: "back", scope: "project", dryRun: true });
    expect(dry.cached).toBe(job.done);
  });

  it("生成列でない列・知らない列", async () => {
    await expect(ws.generate({ columnId: "textStatus", scope: "project" })).rejects.toMatchObject({ code: "invalid" });
    await expect(ws.generate({ columnId: "nope", scope: "project" })).rejects.toMatchObject({ code: "not-found" });
    await expect(ws.cancelJob({ id: "nope" })).rejects.toMatchObject({ code: "not-found" });
  });
});

describe("generate: 生成し直す、まとめての生成の対象、その実行だけの値", () => {
  const cell = async (key: string, cellId = "tuned@ko") => (await ws.rowDetail({ resourceId: UI, key })).row.cells[cellId];
  const run = async (params: Parameters<Workspace["generate"]>[0]) => {
    const r = await ws.generate(params);
    if (r.jobId) expect(await ws.waitForJob(r.jobId)).toMatchObject({ status: "done", failed: 0 });
    return r;
  };
  const one = { columnId: "tuned", scope: "cell" as const, resourceId: UI, languages: ["ko"] };

  it("force を付けると、キャッシュ済みのセルも生成し直し、結果を新しい結果で置き換える。付けなければ、キャッシュ済みのセルは実行しない", async () => {
    await run({ ...one, keys: ["UI_OK"] });
    expect(await cell("UI_OK")).toEqual({ value: "확인#", generated: "fresh" });
    expect(tuned.calls).toBe(1);
    // 付けない: キャッシュ済みなので、実行しない（ジョブも始めない）。
    tuned.prefix = "2:";
    expect(await ws.generate({ ...one, keys: ["UI_OK"] })).toEqual({ total: 1, cached: 1, toRun: 0, skipped: 0, batchSize: 5 });
    expect(tuned.calls).toBe(1);
    expect(await cell("UI_OK")).toEqual({ value: "확인#", generated: "fresh" });
    // 付ける: 件数は、キャッシュ済みの 1 件を、実行する 1 件として数える。
    expect(await ws.generate({ ...one, keys: ["UI_OK"], force: true, dryRun: true })).toMatchObject({ total: 1, cached: 1, toRun: 1 });
    expect(tuned.calls).toBe(1);
    expect(await run({ ...one, keys: ["UI_OK"], force: true })).toMatchObject({ total: 1, cached: 1, toRun: 1 });
    expect(tuned.calls).toBe(2);
    expect(await cell("UI_OK")).toEqual({ value: "2:확인#", generated: "fresh" });
  });

  it("force が true / false でなければ invalid で、生成しない", async () => {
    await expect(ws.generate({ ...one, keys: ["UI_OK"], force: "yes" as never })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("force は true か false") });
    expect(tuned.calls).toBe(0);
  });

  it("入力の bulk が false のセルは、まとめての生成（リソース全体、プロジェクト全体）では対象にせず、skipped に数える。セルや行を名指しすれば、生成する", async () => {
    // ui.csv は 4 行。UI_CANCEL だけ、bulk が false。
    expect(await ws.generate({ columnId: "tuned", scope: "resource", resourceId: UI, languages: ["ko"], dryRun: true })).toMatchObject({ total: 3, cached: 0, toRun: 3, skipped: 1 });
    await run({ columnId: "tuned", scope: "resource", resourceId: UI, languages: ["ko"] });
    expect(await cell("UI_OK")).toEqual({ value: "확인#", generated: "fresh" });
    expect(await cell("UI_CANCEL")).toEqual({ value: undefined, generated: "missing" });
    // 名指し（このセル、選択した行）では、対象になる。
    expect(await ws.generate({ ...one, keys: ["UI_CANCEL"], dryRun: true })).toMatchObject({ total: 1, toRun: 1, skipped: 0 });
    expect(await ws.generate({ ...one, scope: "selection", keys: ["UI_CANCEL", "UI_OK"], dryRun: true })).toMatchObject({ total: 2, cached: 1, toRun: 1, skipped: 0 });
    await run({ ...one, keys: ["UI_CANCEL"] });
    // 結果は、最新として出る（表示のときも、bulk は鍵に入らない）。run に渡す入力にも、bulk は入らない。
    expect(await cell("UI_CANCEL")).toEqual({ value: "취소#", generated: "fresh" });
    expect(tuned.inputs.map((i) => "bulk" in i)).toEqual([false, false, false, false]);
    // まとめての生成の件数は、変わらない（名指しで生成したセルは、数えない）。
    expect(await ws.generate({ columnId: "tuned", scope: "resource", resourceId: UI, languages: ["ko"], dryRun: true })).toMatchObject({ total: 3, cached: 3, toRun: 0, skipped: 1 });
  });

  it("生成器の input が null を返したセルも、skipped に数える", async () => {
    // 中国語（簡体字）の本文を空にした行は、入力がない。
    await ws.setText({ resourceId: UI, key: "UI_OK", language: "zh-Hans", value: "" });
    expect(await ws.generate({ columnId: "tuned", scope: "selection", resourceId: UI, keys: ["UI_OK", "UI_GOLD"], languages: ["zh-Hans"], dryRun: true })).toMatchObject({ total: 1, toRun: 1, skipped: 1 });
  });

  it("dryRun は、生成器が宣言した、実行のたびに変えられる値を返す（default は、いまの設定の値）。宣言のない生成器では、返さない", async () => {
    const dry = await ws.generate({ ...one, keys: ["UI_OK"], dryRun: true });
    expect(dry.params).toEqual([
      { key: "mark", label: "末尾に足す印", type: "string", default: "#" },
      { key: "upper", label: "大文字にする", type: "boolean", default: false },
    ]);
    expect("params" in (await ws.generate({ columnId: "back", scope: "cell", resourceId: UI, keys: ["UI_OK"], languages: ["ko"], dryRun: true }))).toBe(false);
    // 実行の結果には、入れない。
    expect("params" in (await run({ ...one, keys: ["UI_OK"] }))).toBe(false);
  });

  it("overrides の値は、生成器の options に重ねて、cacheParams、input、run に渡る。その結果は、本文と設定が変わらないあいだ、最新として出る", async () => {
    await run({ ...one, keys: ["UI_GOLD"] });
    expect(await cell("UI_GOLD")).toEqual({ value: "소지금: {gold} G#", generated: "fresh" });
    // 印（cacheParams に入る）と、大文字（入力に入る）を、この実行だけ変える。設定の値での結果とは、別の鍵になる。
    expect(await ws.generate({ ...one, keys: ["UI_GOLD"], overrides: { mark: "?", upper: true }, dryRun: true })).toMatchObject({ total: 1, cached: 0, toRun: 1 });
    await run({ ...one, keys: ["UI_GOLD"], overrides: { mark: "?", upper: true } });
    expect(tuned.inputs.at(-1)).toEqual({ text: "소지금: {gold} G", language: "ko", extra: { upper: true } });
    expect(await cell("UI_GOLD")).toEqual({ value: "소지금: {GOLD} G?", generated: "fresh" });
    // 同じ値でもう一度: キャッシュ済み。
    expect(await ws.generate({ ...one, keys: ["UI_GOLD"], overrides: { mark: "?", upper: true }, dryRun: true })).toMatchObject({ total: 1, cached: 1, toRun: 0 });
    // 本文が変わると、その結果は「変更あり」になる。
    await ws.setText({ resourceId: UI, key: "UI_GOLD", language: "ko", value: "골드: {gold} G" });
    expect(await cell("UI_GOLD")).toEqual({ value: "소지금: {GOLD} G?", generated: "stale", stale: true });
    // 値を変えずに生成し直すと、設定の値での結果になる。
    await run({ ...one, keys: ["UI_GOLD"] });
    expect(await cell("UI_GOLD")).toEqual({ value: "골드: {gold} G#", generated: "fresh" });
  });

  it("overrides に、宣言にないキーや、種類の合わない値があれば、invalid で、生成しない", async () => {
    await expect(ws.generate({ ...one, keys: ["UI_OK"], overrides: { suffix: "!" } })).rejects.toMatchObject({
      code: "invalid",
      message: '生成器 "fake.tuned" には、実行のたびに変えられる値 "suffix" がありません（変えられる値: mark、upper）。',
    });
    await expect(ws.generate({ ...one, keys: ["UI_OK"], overrides: { upper: "yes" } })).rejects.toMatchObject({ code: "invalid", message: 'overrides の "upper"（大文字にする）: true か false ではありません。' });
    await expect(ws.generate({ ...one, keys: ["UI_OK"], overrides: ["mark"] as never })).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("overrides はオブジェクト") });
    // 宣言のない生成器には、渡せない。
    await expect(ws.generate({ columnId: "back", scope: "cell", resourceId: UI, keys: ["UI_OK"], languages: ["ko"], overrides: { suffix: "?" } })).rejects.toMatchObject({
      code: "invalid",
      message: expect.stringContaining("この生成器は、変えられる値を宣言していません"),
    });
    expect(tuned.calls).toBe(0);
    expect(gen.calls).toBe(0);
    expect(await cell("UI_OK")).toEqual({ value: undefined, generated: "missing" });
  });

  it("params の宣言の形が誤っている生成器は、警告にして、変えられる値がないものとして扱う（生成はできる）", async () => {
    tuned.badParams = true;
    const dry = await ws.generate({ ...one, keys: ["UI_OK"], dryRun: true });
    expect("params" in dry).toBe(false);
    expect((await ws.info()).warnings.join("\n")).toContain('生成器 "fake.tuned" の params の宣言に誤りがあります');
    await expect(ws.generate({ ...one, keys: ["UI_OK"], overrides: { mark: "?" } })).rejects.toMatchObject({ code: "invalid" });
    await run({ ...one, keys: ["UI_OK"] });
    expect(await cell("UI_OK")).toEqual({ value: "확인#", generated: "fresh" });
  });
});

describe("runAction", () => {
  it("cell: 行ごとに実行し、本文の変更点はドラフトに積む（cause: action）", async () => {
    const r = await ws.runAction({ actionId: "fake.upper", resourceId: UI, keys: ["UI_OK", "UI_CANCEL"], cellId: "text@JaEnglish" });
    expect(r).toMatchObject({ patched: 2, message: "UI_OK を変えました\nUI_CANCEL を変えました" });
    const rows = await ws.rows({ resourceId: UI, languages: ["JaEnglish"], offset: 0, limit: 2 });
    expect(rows.rows.map((x) => x.cells["text@JaEnglish"]!.value)).toEqual(["OK", "CANCEL"]);
    expect(rows.rows[1]!.cells["text@JaEnglish"]!.draft).toBe(true);
    await ws.save({ resourceId: UI });
    const h = await ws.history({ resourceId: UI, key: "UI_CANCEL" });
    expect(h[0]).toMatchObject({ cause: "action", causeRef: "fake.upper", newValue: "CANCEL" });
  });

  it("row: when が false の行は飛ばし、列の変更点は setCell と同じ規則で反映する", async () => {
    const r = await ws.runAction({ actionId: "fake.mark", resourceId: UI, keys: ["UI_OK", "UI_CANCEL"] });
    expect(r.patched).toBe(1);
    const d = await ws.rowDetail({ resourceId: UI, key: "UI_OK" });
    expect(d.row.cells["textStatus@ko"]).toMatchObject({ value: "wip", version: 1 });
    expect((await ws.rowDetail({ resourceId: UI, key: "UI_CANCEL" })).row.cells["textStatus@ko"]!.value).toBe("todo");
    expect((await ws.history({ resourceId: UI, key: "UI_OK" }))[0]).toMatchObject({ cause: "action", causeRef: "fake.mark" });
  });

  it("selection / file は 1 回だけ。反映できない変更点は errors に出す", async () => {
    const s = await ws.runAction({ actionId: "fake.count", resourceId: CHAPTER, keys: ["CH01_INTRO_001", "CH01_INTRO_002"] });
    expect(s).toEqual({ patched: 0, message: "2 行", open: { url: "https://example.com/" } });
    const f = await ws.runAction({ actionId: "fake.file", resourceId: CHAPTER });
    expect(f.message).toBe("8 行");
    expect(f.patched).toBe(0);
    expect(f.errors).toHaveLength(1);
  });

  it("20 行を超えるとジョブにする", async () => {
    const lines = ["ID,JP,EN,CN,KR,MaxLen", ...Array.from({ length: 30 }, (_, i) => `K${i},本文${i},text${i},,,`)];
    await tp.write("Assets/Text/big.csv", lines.join("\n") + "\n");
    const keys = Array.from({ length: 30 }, (_, i) => `K${i}`);
    const r = await ws.runAction({ actionId: "fake.upper", resourceId: "Assets/Text/big.csv", keys, cellId: "text@JaEnglish" });
    expect(r.patched).toBe(0);
    expect(r.jobId).toBeDefined();
    const job = await ws.waitForJob(r.jobId!);
    expect(job).toMatchObject({ kind: "action", status: "done", done: 30, total: 30 });
    expect((await ws.tree()).find((n) => n.unsaved)?.unsaved).toBe(30);
  });

  it("filter: 条件に合う行だけに、行ごとに実行する（合わない行は変えない）", async () => {
    const r = await ws.runAction({ actionId: "fake.upper", resourceId: UI, cellId: "text@JaEnglish", filter: { languages: ["JaEnglish"], where: "key ~ GOLD or text@JaEnglish = OK" } });
    expect(r).toEqual({ patched: 2, matched: 2, message: "UI_OK を変えました\nUI_GOLD を変えました" });
    const rows = await ws.rows({ resourceId: UI, languages: ["JaEnglish"], offset: 0, limit: 10 });
    expect(rows.rows.map((x) => x.cells["text@JaEnglish"]!.value)).toEqual(["OK", "Cancel", "Save your progress?", "GOLD: {GOLD} G"]);
  });

  it("filter: 表の絞り込みと同じ条件（search、filters）が使え、selection には合う行だけを渡す", async () => {
    const s = await ws.runAction({ actionId: "fake.count", resourceId: UI, filter: { languages: ["JaEnglish"], search: "save" } });
    expect(s).toEqual({ patched: 0, matched: 1, message: "1 行", open: { url: "https://example.com/" } });
    await ws.setCell({ resourceId: UI, key: "UI_GOLD", cellId: "textStatus@ko", value: "done" });
    const m = await ws.runAction({ actionId: "fake.mark", resourceId: UI, filter: { languages: ["ko"], filters: [{ cellId: "textStatus@ko", values: ["todo"] }] } });
    // 合う 3 行のうち、when が false の UI_CANCEL は飛ばす。done にした UI_GOLD は条件に合わない。
    expect(m).toEqual({ patched: 2, matched: 3 });
    const status = async (key: string) => (await ws.rowDetail({ resourceId: UI, key })).row.cells["textStatus@ko"]!.value;
    expect([await status("UI_OK"), await status("UI_CANCEL"), await status("UI_SAVE_CONFIRM"), await status("UI_GOLD")]).toEqual(["wip", "todo", "wip", "done"]);
  });

  it("filter: 合う行がなければ、アクションを呼ばずに matched: 0 を返す", async () => {
    const s = await ws.runAction({ actionId: "fake.count", resourceId: UI, filter: { languages: ["JaEnglish"], where: "key = NOPE" } });
    expect(s).toEqual({ patched: 0, matched: 0 });
    const c = await ws.runAction({ actionId: "fake.upper", resourceId: UI, cellId: "text@JaEnglish", filter: { languages: ["JaEnglish"], where: "key = NOPE" } });
    expect(c).toEqual({ patched: 0, matched: 0 });
    expect((await ws.tree()).some((n) => n.unsaved)).toBe(false);
  });

  it("filter: 合う行が 20 行を超えるとジョブにする（合わない行は変えない）", async () => {
    const lines = ["ID,JP,EN,CN,KR,MaxLen", ...Array.from({ length: 30 }, (_, i) => `K${i},本文${i},${i < 25 ? "go" : "stay"}${i},,,`)];
    await tp.write("Assets/Text/big.csv", lines.join("\n") + "\n");
    const r = await ws.runAction({ actionId: "fake.upper", resourceId: "Assets/Text/big.csv", cellId: "text@JaEnglish", filter: { languages: ["JaEnglish"], where: "text@JaEnglish ~ go" } });
    expect(r).toMatchObject({ patched: 0, matched: 25 });
    const job = await ws.waitForJob(r.jobId!);
    expect(job).toMatchObject({ kind: "action", status: "done", done: 25, total: 25 });
    const rows = await ws.rows({ resourceId: "Assets/Text/big.csv", languages: ["JaEnglish"], offset: 0, limit: 30 });
    expect(rows.rows.filter((x) => x.cells["text@JaEnglish"]!.draft).map((x) => x.key)).toEqual(Array.from({ length: 25 }, (_, i) => `K${i}`));
    expect(rows.rows[29]!.cells["text@JaEnglish"]!.value).toBe("stay29");
  });

  it("filter の誤り: keys との併用、ファイル全体が対象のアクション、条件式の誤りは invalid で、何も変えない", async () => {
    await expect(ws.runAction({ actionId: "fake.mark", resourceId: UI, keys: ["UI_OK"], filter: { languages: ["ko"] } })).rejects.toMatchObject({
      code: "invalid",
      message: expect.stringContaining("keys と filter は、どちらか一方だけ"),
    });
    await expect(ws.runAction({ actionId: "fake.file", resourceId: UI, filter: { languages: ["ko"] } })).rejects.toMatchObject({
      code: "invalid",
      message: expect.stringContaining("filter（条件に合う行）は指定できません"),
    });
    await expect(ws.runAction({ actionId: "fake.mark", resourceId: UI, filter: { languages: ["ko"], where: "nope = 1" } })).rejects.toMatchObject({ code: "invalid" });
    await expect(ws.runAction({ actionId: "fake.mark", resourceId: UI, filter: { languages: ["zz"] } })).rejects.toMatchObject({
      code: "invalid",
      message: expect.stringContaining('言語 "zz" はプロジェクトにありません'),
    });
    await expect(ws.runAction({ actionId: "fake.mark", resourceId: UI, filter: {} as never })).rejects.toMatchObject({ code: "invalid" });
    await expect(ws.runAction({ actionId: "fake.mark", resourceId: UI, filter: null as never })).rejects.toMatchObject({
      code: "invalid",
      message: "filter はオブジェクトで指定してください。",
    });
    expect((await ws.rowDetail({ resourceId: UI, key: "UI_OK" })).row.cells["textStatus@ko"]!.value).toBe("todo");
  });

  it("引数の誤り", async () => {
    await expect(ws.runAction({ actionId: "nope", resourceId: UI })).rejects.toMatchObject({ code: "not-found" });
    await expect(ws.runAction({ actionId: "fake.upper", resourceId: UI, keys: ["UI_OK"] })).rejects.toMatchObject({ code: "invalid" });
    await expect(ws.runAction({ actionId: "fake.upper", resourceId: UI, keys: ["UI_OK"], cellId: "textStatus@ko" })).rejects.toMatchObject({
      code: "invalid",
    });
    await expect(ws.runAction({ actionId: "fake.mark", resourceId: UI })).rejects.toMatchObject({ code: "invalid" });
  });
});
