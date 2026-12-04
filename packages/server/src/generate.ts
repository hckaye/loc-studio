/**
 * 生成列の生成。結果は kv("core.generated") に鍵（生成器 id + version + cacheParams + 入力）で置き、
 * セルごとに最後に使った鍵と入力の版を cells("core.generated-cells") に置く。
 */
import type { CellRef, CellWrite, ColumnDef, EntryData, Generator, GeneratorInput, GeneratorOutput, GeneratorParamDef, LanguageId, Options } from "@loc-studio/sdk";
import { settingValueProblem, stableStringify, validateSettingDefs } from "@loc-studio/core";
import { ApiError } from "./api-types.js";
import type { GenerateParams, GenerateResult } from "./api-types.js";
import { batchSizeOf } from "./batch-size.js";
import { keyedInput, loadSourceValues, pageRowReader } from "./cells.js";
import type { GeneratedCellRecord, GeneratedValue } from "./cells.js";
import type { WsContext } from "./context.js";
import { errorText, GENERATED_CELLS_NS, GENERATED_NS } from "./context.js";
import type { DocState } from "./documents.js";
import { generatorCacheKey, textHash } from "./hash.js";
import type { JobHandle } from "./jobs.js";
import { assertCanRun } from "./permissions.js";
import { matchEntries, prepareFilter, requireLanguages } from "./rows.js";
import type { PreparedFilter } from "./rows.js";

const DEFAULT_BATCH_SIZE = 10;

interface Item {
  ref: CellRef;
  input: GeneratorInput;
  cacheKey: string;
  inputHash: string;
}

/** 同じ入力をまとめた、生成器に渡す 1 件。 */
interface Unique {
  input: GeneratorInput;
  cacheKey: string;
  inputHash: string;
  refs: CellRef[];
}

/**
 * 生成器が宣言した、実行のたびに変えられる値。宣言の形が誤っていれば、警告にして、宣言がないものとして扱う
 * （その生成器には、その実行だけの値を渡せない）。
 */
export function generatorParams(ctx: WsContext, generator: Generator, options: Options): GeneratorParamDef[] {
  if (typeof generator.params !== "function") return [];
  let defs: unknown;
  try {
    defs = generator.params(options);
  } catch (err) {
    ctx.warn(`生成器 "${generator.id}" の params が失敗しました: ${errorText(err)}`);
    return [];
  }
  const problems = validateSettingDefs(defs);
  if (problems.length > 0) {
    ctx.warn(`生成器 "${generator.id}" の params の宣言に誤りがあります（実行のたびに変えられる値は、使えません）: ${problems.join(" ").replaceAll("settings", "params")}`);
    return [];
  }
  return (defs as GeneratorParamDef[] | undefined) ?? [];
}

/** その実行だけの値（generate の overrides）を、宣言と照らして確かめる。なければ undefined。 */
function overridesOf(generator: Generator, defs: GeneratorParamDef[], raw: unknown): Record<string, unknown> | undefined {
  if (raw === undefined) return undefined;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new ApiError("invalid", "overrides はオブジェクト（キーと値）で指定してください。");
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    const def = defs.find((d) => d.key === key);
    if (!def) {
      const known = defs.map((d) => d.key);
      throw new ApiError("invalid", `生成器 "${generator.id}" には、実行のたびに変えられる値 "${key}" がありません（${known.length > 0 ? `変えられる値: ${known.join("、")}` : "この生成器は、変えられる値を宣言していません"}）。`);
    }
    const problem = settingValueProblem(def, value);
    if (problem !== undefined) throw new ApiError("invalid", `overrides の "${key}"（${def.label}）: ${problem}`);
    out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

async function targetDocs(ctx: WsContext, params: GenerateParams): Promise<{ doc: DocState; entries: EntryData[] }[]> {
  // filter: 条件に合う行だけを対象にする（表の絞り込みと同じ RowFilter。行を選ぶのは、ここ）。
  let filter: PreparedFilter | undefined;
  if (params.filter !== undefined) {
    if (typeof params.filter !== "object" || params.filter === null) throw new ApiError("invalid", "filter はオブジェクトで指定してください。");
    if (params.scope === "cell" || params.scope === "selection") {
      throw new ApiError("invalid", `filter（条件に合う行）は、scope が resource か project のときに指定できます（"${params.scope}" では、行を keys で名指しします）。`);
    }
    filter = prepareFilter(ctx, params.filter, requireLanguages(ctx, params.filter.languages));
  }
  const entriesOf = async (doc: DocState): Promise<EntryData[]> => (filter ? matchEntries(ctx, doc, filter) : doc.entries);
  switch (params.scope) {
    case "cell":
    case "selection": {
      if (!Array.isArray(params.keys) || params.keys.length === 0) throw new ApiError("invalid", "keys を指定してください。");
      if (params.scope === "cell" && params.keys.length !== 1) throw new ApiError("invalid", "scope が cell のときは keys を 1 つにしてください。");
      const doc = await ctx.docs.get(params.resourceId ?? "");
      return [{ doc, entries: [...new Set(params.keys)].map((k) => ctx.entryOf(doc, k)) }];
    }
    case "resource": {
      const doc = await ctx.docs.get(params.resourceId ?? "");
      return [{ doc, entries: await entriesOf(doc) }];
    }
    case "project": {
      const out: { doc: DocState; entries: EntryData[] }[] = [];
      for (const r of await ctx.docs.allResources()) {
        const doc = await ctx.docs.get(r.id);
        out.push({ doc, entries: await entriesOf(doc) });
      }
      return out;
    }
    default:
      throw new ApiError("invalid", `scope は cell / selection / resource / project のどれかにしてください（"${String(params.scope)}"）。`);
  }
}

export async function generate(ctx: WsContext, params: GenerateParams): Promise<GenerateResult> {
  const column = ctx.column(params?.columnId);
  if (!column) throw new ApiError("not-found", `列 "${String(params?.columnId)}" はありません。`);
  if (column.kind !== "generated") throw new ApiError("invalid", `列 "${column.id}" は生成列ではありません。`);
  assertCanRun("generator", column.id);
  const spec = ctx.generatorFor(column);
  if (!spec) {
    throw new ApiError("invalid", `生成列 "${column.id}" の生成器 "${column.generator ?? ""}" が見つかりません（設定の generators と登録された生成器を確かめてください）。`);
  }
  const { generator } = spec;
  // その実行だけの値は、設定の options に重ねて、cacheParams、input、run に渡す。
  const paramDefs = generatorParams(ctx, generator, spec.options);
  const overrides = overridesOf(generator, paramDefs, params.overrides);
  const options = overrides ? { ...spec.options, ...overrides } : spec.options;
  // 生成器に 1 回で渡す入力の数。指定がなければ、生成器の既定。
  const batchSize = batchSizeOf(params.batchSize) ?? Math.max(1, Math.floor(generator.batchSize ?? DEFAULT_BATCH_SIZE));
  if (params.force !== undefined && typeof params.force !== "boolean") throw new ApiError("invalid", "force は true か false で指定してください。");
  // キャッシュ済みのセルも、生成し直すか。
  const force = params.force === true;
  // まとめての生成（リソース全体、プロジェクト全体）か。セルや行を名指しした生成では、入力の bulk が false のセルも生成する。
  const bulk = params.scope === "resource" || params.scope === "project";
  let languages: (LanguageId | undefined)[];
  if (column.scope === "entry") languages = [undefined];
  else {
    if (params.languages !== undefined && !Array.isArray(params.languages)) throw new ApiError("invalid", "languages は配列で指定してください。");
    const ids = [...new Set((params.languages ?? ctx.project.languages.map((l) => l.id)).map(String))].map((id) => ctx.requireLanguage(id).id);
    languages = ids.filter((l) => ctx.applies(column, l));
  }
  const cacheParams = generator.cacheParams(options);
  // 用語集を使う生成器にだけ、用語集を渡す（作るには、すべてのリソースを読む）。
  // 生成結果は利用者をまたいで共有するので、見えるリソースによらない用語集にする（表示の「変更あり」の判定と同じ入力にする）。
  const glossary = generator.usesGlossary === true ? await ctx.glossary({ unrestricted: true }) : undefined;

  const items: Item[] = [];
  let skipped = 0;
  for (const { doc, entries } of await targetDocs(ctx, params)) {
    const values = await preloadValues(ctx, doc, entries);
    for (const data of entries) {
      const row = pageRowReader(ctx, doc, data, values);
      const entry = ctx.toEntry(doc, data);
      for (const lang of languages) {
        const language = lang !== undefined ? ctx.language(lang) : undefined;
        let raw: GeneratorInput | null;
        try {
          raw = generator.input({ entry, column, ...(language ? { language } : {}), row, options, ...(glossary ? { glossary } : {}) });
        } catch (err) {
          throw new ApiError("failed", `生成器 "${generator.id}" の input が失敗しました（${doc.resource.id} / ${data.key}）: ${errorText(err)}`);
        }
        if (!raw || (bulk && raw.bulk === false)) {
          skipped++;
          continue;
        }
        const input = keyedInput(raw);
        items.push({
          ref: ctx.cellRef(doc.resource.id, data.key, column, lang),
          input,
          cacheKey: generatorCacheKey(generator.id, generator.version, cacheParams, input),
          inputHash: textHash(stableStringify(input)),
        });
      }
    }
  }

  const kv = ctx.shared.kv(GENERATED_NS);
  const existing = items.length > 0 ? await kv.getMany([...new Set(items.map((i) => i.cacheKey))]) : {};
  const cachedItems = items.filter((i) => i.cacheKey in existing);
  const runItems = force ? items : items.filter((i) => !(i.cacheKey in existing));
  const result = { total: items.length, cached: cachedItems.length, toRun: runItems.length, skipped, batchSize };
  if (params.dryRun) return { ...result, ...(paramDefs.length > 0 ? { params: paramDefs } : {}) };

  // キャッシュにある分（生成し直さないもの）は、セルの記録だけを最新の鍵に合わせる。
  await syncRecords(ctx, force ? [] : cachedItems, overrides);
  if (runItems.length === 0) return result;

  const uniques = new Map<string, Unique>();
  for (const i of runItems) {
    const u = uniques.get(i.cacheKey);
    if (u) u.refs.push(i.ref);
    else uniques.set(i.cacheKey, { input: i.input, cacheKey: i.cacheKey, inputHash: i.inputHash, refs: [i.ref] });
  }
  const label = `生成: ${column.label ?? column.id}（${runItems.length} 件）`;
  const job = ctx.jobs.start("generate", label, runItems.length, (handle) =>
    runGeneration(ctx, column, [...uniques.values()], handle, batchSize, options, overrides),
  );
  return { ...result, jobId: job.id };
}

/** 生成器の input が row.get で読めるよう、列ソースの値を先に読む。 */
async function preloadValues(ctx: WsContext, doc: DocState, entries: EntryData[]) {
  const langs = ctx.project.languages.map((l) => l.id);
  const specs = ctx
    .columns()
    .filter((c) => ctx.columnSource(c) && c.kind !== "review")
    .map((c) => ({ column: c, languages: c.scope === "entry" ? [undefined] : langs.filter((l) => ctx.applies(c, l)) }));
  if (specs.length === 0 || entries.length === 0) return new Map();
  return loadSourceValues(ctx, doc.resource.id, entries.map((e) => e.key), specs);
}

async function syncRecords(ctx: WsContext, items: Item[], overrides: Record<string, unknown> | undefined): Promise<void> {
  if (items.length === 0) return;
  const cells = ctx.shared.cells(GENERATED_CELLS_NS);
  const current = await cells.get(items.map((i) => i.ref));
  const have = new Map(current.map((c) => [`${c.resourceId}\u0000${c.entryKey}\u0000${c.language ?? ""}`, c.value as GeneratedCellRecord | null]));
  const writes: CellWrite[] = [];
  for (const i of items) {
    const rec = have.get(`${i.ref.resourceId}\u0000${i.ref.entryKey}\u0000${i.ref.language ?? ""}`);
    if (rec?.key === i.cacheKey) continue;
    const value: GeneratedCellRecord = { key: i.cacheKey, inputHash: i.inputHash, ...(overrides ? { overrides } : {}) };
    writes.push({ ...i.ref, value });
  }
  if (writes.length > 0) {
    await cells.set(writes);
    ctx.bump();
  }
}

async function runGeneration(
  ctx: WsContext,
  column: ColumnDef,
  uniques: Unique[],
  job: JobHandle,
  batchSize: number,
  options: Options,
  overrides: Record<string, unknown> | undefined,
): Promise<void> {
  const spec = ctx.generatorFor(column);
  if (!spec) throw new Error(`生成列 "${column.id}" の生成器が見つかりません。`);
  const { generator } = spec;
  const concurrency = Math.max(1, Math.floor(generator.concurrency ?? 1));
  const retries = Math.max(0, Math.floor(generator.retries ?? 0));
  const kv = ctx.shared.kv(GENERATED_NS);
  const cells = ctx.shared.cells(GENERATED_CELLS_NS);

  const batches: Unique[][] = [];
  for (let i = 0; i < uniques.length; i += batchSize) batches.push(uniques.slice(i, i + batchSize));

  const runBatch = async (batch: Unique[]): Promise<void> => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt++) {
      job.signal.throwIfAborted();
      let outputs: GeneratorOutput[];
      try {
        outputs = await generator.run(
          batch.map((u) => u.input),
          { options, secrets: ctx.secrets, host: ctx.project.host, signal: job.signal },
        );
        if (!Array.isArray(outputs) || outputs.length !== batch.length) {
          throw new Error(`結果の数が入力と合いません（入力 ${batch.length} 件、結果 ${Array.isArray(outputs) ? outputs.length : "配列ではない"}）。`);
        }
      } catch (err) {
        lastError = err;
        continue;
      }
      // 1 件ずつ書く。途中で止まっても済んだ分は残る。
      for (let k = 0; k < batch.length; k++) {
        const u = batch[k]!;
        const out = outputs[k];
        if (!out || typeof out.value !== "string") {
          job.info.failed += u.refs.length;
          job.info.error = `生成器 "${generator.id}" の結果に value（文字列）がありません。`;
          continue;
        }
        const value: GeneratedValue = { value: out.value, generatorId: generator.id, at: new Date().toISOString() };
        if (typeof out.comment === "string" && out.comment !== "") value.comment = out.comment;
        if (out.meta !== undefined) value.meta = out.meta;
        await kv.set(u.cacheKey, value);
        const rec: GeneratedCellRecord = { key: u.cacheKey, inputHash: u.inputHash, ...(overrides ? { overrides } : {}) };
        await cells.set(u.refs.map((ref) => ({ ...ref, value: rec })));
        job.info.done += u.refs.length;
      }
      ctx.bump();
      return;
    }
    job.info.failed += batch.reduce((n, u) => n + u.refs.length, 0);
    job.info.error = `生成器 "${generator.id}" が失敗しました（${retries + 1} 回試行）: ${errorText(lastError)}`;
  };

  let next = 0;
  const worker = async (): Promise<void> => {
    // 取り消しはバッチの合間に確かめる。
    while (!job.cancelled()) {
      const batch = batches[next++];
      if (!batch) return;
      await runBatch(batch);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, batches.length) }, worker));
}
