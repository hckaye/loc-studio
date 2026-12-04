// 壊し方の一覧: 生成の、生成し直し（force）、まとめての生成の対象（入力の bulk）、対象外の件数（skipped）、
// その実行だけの値（生成器の params と、generate の overrides）。サービス層、生成を確かめる画面、コマンドライン、
// 同梱の LLM のプラグイン、サンプルプロジェクト label-json のプラグイン。
// 使い方: node scripts/mutation-check.mjs scripts/mutations/generate-run-options.mjs
// 実装を直して from の文字列が変わったら、ここも合わせる（合わないものは SKIP と出る）。
const GENERATE = "packages/server/src/generate.ts";
const CELLS = "packages/server/src/cells.ts";
const JOBS_TEST = "packages/server/src/jobs.test.ts";
const DIALOG = "apps/web/components/GenerateDialog.tsx";
const DIALOG_TEST = "apps/web/components/GenerateDialog.test.tsx";
const CLI = "apps/cli/src/batch.ts";
const CLI_ARGS = "apps/cli/src/args.ts";
const CLI_TEST = "apps/cli/src/batch.test.ts";
const CHAT = "packages/plugin-llm/src/chat.ts";
const TRANSLATE = "packages/plugin-llm/src/translate.ts";
const EVALUATE = "packages/plugin-llm/src/evaluate.ts";
const LLM_TESTS = "packages/plugin-llm/src/translate.test.ts packages/plugin-llm/src/evaluate.test.ts";
const LLM_SERVICE_TEST = "packages/server/src/llm.test.ts";
const SAMPLE = "sample_projects/label-json/loc-studio-plugins/labeljson/index.ts";
const SAMPLE_TEST = "packages/server/src/label-json-sample.test.ts";

export default [
  // ---- サービス層: 生成し直し
  { name: "force を付けても、キャッシュ済みのセルを実行しない", file: GENERATE, from: "  const runItems = force ? items : items.filter((i) => !(i.cacheKey in existing));", to: "  const runItems = items.filter((i) => !(i.cacheKey in existing));", tests: JOBS_TEST },
  { name: "force を付けなくても、キャッシュ済みのセルを実行する", file: GENERATE, from: "  const runItems = force ? items : items.filter((i) => !(i.cacheKey in existing));", to: "  const runItems = items;", tests: JOBS_TEST },
  { name: "force の形（true / false）を確かめない", file: GENERATE, from: 'if (params.force !== undefined && typeof params.force !== "boolean") throw', to: "if (false) throw", tests: JOBS_TEST },
  // ---- サービス層: まとめての生成の対象と、対象外の件数
  { name: "まとめての生成でも、入力の bulk が false のセルを生成する", file: GENERATE, from: "        if (!raw || (bulk && raw.bulk === false)) {", to: "        if (!raw) {", tests: JOBS_TEST },
  { name: "名指しの生成でも、入力の bulk が false のセルを生成しない", file: GENERATE, from: "        if (!raw || (bulk && raw.bulk === false)) {", to: "        if (!raw || raw.bulk === false) {", tests: JOBS_TEST },
  { name: "選択した行の生成を、まとめての生成として扱う", file: GENERATE, from: '  const bulk = params.scope === "resource" || params.scope === "project";', to: '  const bulk = params.scope !== "cell";', tests: JOBS_TEST },
  { name: "対象にならなかったセルを、数えない", file: GENERATE, from: "          skipped++;\n", to: "", tests: JOBS_TEST },
  { name: "bulk を、キャッシュの鍵と、run に渡す入力に入れる（生成のとき）", file: GENERATE, from: "        const input = keyedInput(raw);", to: "        const input = raw;", tests: JOBS_TEST },
  { name: "bulk を、キャッシュの鍵に入れる（表示のとき。名指しで生成した結果が、最新にならない）", file: CELLS, from: "      if (input) c.key = generatorCacheKey(generator.id, generator.version, params, keyedInput(input));", to: "      if (input) c.key = generatorCacheKey(generator.id, generator.version, params, input);", tests: JOBS_TEST },
  // ---- サービス層: その実行だけの値
  { name: "overrides を、生成器の options に重ねない", file: GENERATE, from: "  const options = overrides ? { ...spec.options, ...overrides } : spec.options;", to: "  const options = spec.options;", tests: JOBS_TEST },
  { name: "宣言にないキーの overrides を、そのまま通す", file: GENERATE, from: "    if (!def) {\n      const known", to: "    if (false) {\n      const known", tests: JOBS_TEST },
  { name: "overrides の値の種類を確かめない", file: GENERATE, from: "    if (problem !== undefined) throw new ApiError(\"invalid\", `overrides の", to: "    if (false) throw new ApiError(\"invalid\", `overrides の", tests: JOBS_TEST },
  { name: "overrides の形（オブジェクト）を確かめない", file: GENERATE, from: '  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new ApiError("invalid", "overrides はオブジェクト', to: '  if (false) throw new ApiError("invalid", "overrides はオブジェクト', tests: JOBS_TEST },
  { name: "dryRun の結果に、生成器が宣言した値を入れない", file: GENERATE, from: "  if (params.dryRun) return { ...result, ...(paramDefs.length > 0 ? { params: paramDefs } : {}) };", to: "  if (params.dryRun) return result;", tests: JOBS_TEST },
  { name: "宣言の形が誤っていても、そのまま使う", file: GENERATE, from: "  if (problems.length > 0) {\n    ctx.warn(`生成器", to: "  if (false) {\n    ctx.warn(`生成器", tests: JOBS_TEST },
  { name: "その実行だけの値で生成したことを、セルの記録に残さない（結果が「変更あり」になる）", file: GENERATE, from: "        const rec: GeneratedCellRecord = { key: u.cacheKey, inputHash: u.inputHash, ...(overrides ? { overrides } : {}) };", to: "        const rec: GeneratedCellRecord = { key: u.cacheKey, inputHash: u.inputHash };", tests: JOBS_TEST },
  { name: "その実行だけの値で生成した結果を、本文が変わっても最新として出す", file: CELLS, from: "    if (rec?.overrides && rec.key in cached && customKey(c, rec.overrides) === rec.key) {", to: "    if (rec?.overrides && rec.key in cached) {", tests: JOBS_TEST },
  { name: "その実行だけの値で生成した結果を、最新として出さない", file: CELLS, from: "    if (rec?.overrides && rec.key in cached && customKey(c, rec.overrides) === rec.key) {", to: "    if (false) {", tests: JOBS_TEST },

  // ---- 生成を確かめる画面
  { name: "1 つのセルを選んで開いても、生成し直す側にしない", file: DIALOG, from: '  const [force, setForce] = useState(req.scope === "cell");', to: "  const [force, setForce] = useState(false);", tests: DIALOG_TEST },
  { name: "選択した行で開いても、生成し直す側にする", file: DIALOG, from: '  const [force, setForce] = useState(req.scope === "cell");', to: "  const [force, setForce] = useState(true);", tests: DIALOG_TEST },
  { name: "範囲をまとめての生成に変えても、生成し直す側のままにする", file: DIALOG, from: '                setForce(s === "cell");\n', to: "", tests: DIALOG_TEST },
  { name: "生成し直す側でも、force を送らない", file: DIALOG, from: "    ...(force ? { force: true } : {}),", to: "", tests: DIALOG_TEST },
  { name: "変えていない値も、overrides に入れる", file: DIALOG, from: "    if (draft === undefined || draft === draftOf(def)) continue;", to: "    if (draft === undefined) continue;", tests: DIALOG_TEST },
  { name: "変えた値を、overrides に入れて送らない", file: DIALOG, from: "    ...(overrides && changedCount > 0 ? { overrides } : {}),", to: "", tests: DIALOG_TEST },
  { name: "数値の欄の、数値でない文字を、そのまま送る", file: DIALOG, from: "      if (String(draft).trim() === \"\" || !Number.isFinite(n)) return { error:", to: "      if (false) return { error:", tests: DIALOG_TEST },
  { name: "この実行だけの値を変えるたびに、すぐ数え直す（入力のたびに、サーバーを呼ぶ）", file: DIALOG, from: "    const timer = typed ? setTimeout(count, RECOUNT_DELAY_MS) : undefined;\n    if (!typed) count();", to: "    const timer = undefined;\n    count();", tests: DIALOG_TEST },
  { name: "数え直す前の件数のまま、生成を始められる", file: DIALOG, from: "  const upToDate = counts !== null && counted === countKey;", to: "  const upToDate = counts !== null;", tests: DIALOG_TEST },
  { name: "対象外の件数を出さない", file: DIALOG, from: "                <td>{counts.skipped} 件（生成器が、生成しないとしたセル）</td>", to: "                <td>（生成器が、生成しないとしたセル）</td>", tests: DIALOG_TEST },
  { name: "実行するセルがない理由を出さない", file: DIALOG, from: "          {nothing !== undefined && (", to: "          {false && (", tests: DIALOG_TEST },
  { name: "「設定の値に戻す」を押しても、値を戻さない", file: DIALOG, from: "onClick={() => set(draftOf(def))}", to: "onClick={() => {}}", tests: DIALOG_TEST },

  // ---- コマンドライン
  { name: "--force を付けても、force を渡さない", file: CLI, from: "    ...(opts.force ? { force: true } : {}),", to: "", tests: CLI_TEST },
  { name: "--param の値を、生成に渡さない", file: CLI, from: "  const extra = overrides ? { overrides } : {};", to: "  const extra = {};", tests: CLI_TEST },
  { name: "--param の、宣言にないキーを通す", file: CLI, from: "      if (!def) {\n        throw new UsageError(", to: "      if (false) {\n        throw new UsageError(", tests: CLI_TEST },
  { name: "--param の真偽の値を、文字のまま渡す", file: CLI, from: '        if (text !== "true" && text !== "false") throw', to: "        if (false) throw", tests: CLI_TEST },
  { name: "--param の数値の値を、確かめない", file: CLI, from: '        if (text.trim() === "" || !Number.isFinite(n)) throw', to: "        if (false) throw", tests: CLI_TEST },
  { name: "--param の「キー=値」の形を確かめない", file: CLI_ARGS, from: "      if (at <= 0) throw new UsageError(`--param は", to: "      if (false) throw new UsageError(`--param は", tests: CLI_TEST },
  { name: "ドライランの JSON に、対象外の件数を入れない", file: CLI, from: "      totals.skipped += r.skipped;\n    }\n    if (opts.json) json(io, { columnId, dryRun: true, ...totals });", to: "    }\n    if (opts.json) json(io, { columnId, dryRun: true, total: totals.total, cached: totals.cached, toRun: totals.toRun });", tests: CLI_TEST },

  { name: "対象にならなかったセルの数を、出力に出さない", file: CLI, from: "    if (n > 0) io.stdout(`対象外（生成器が、生成しないとしたセル）", to: "    if (false) io.stdout(`対象外（生成器が、生成しないとしたセル）", tests: CLI_TEST },
  { name: "対象にならなかったセルがなくても、対象外の行を出す", file: CLI, from: "    if (n > 0) io.stdout(`対象外（生成器が、生成しないとしたセル）", to: "    if (true) io.stdout(`対象外（生成器が、生成しないとしたセル）", tests: CLI_TEST },
  // ---- 同梱の LLM のプラグイン
  { name: "推論の強さを、要求に付けない", file: CHAT, from: "...(opts.reasoningEffort !== undefined ? { reasoning_effort: opts.reasoningEffort } : {}), messages", to: "messages", tests: `${LLM_TESTS} ${LLM_SERVICE_TEST}` },
  { name: "知らない推論の強さも、そのまま使う", file: CHAT, from: '  return value === "low" || value === "medium" || value === "high" ? value : undefined;', to: "  return value;", tests: LLM_TESTS },
  { name: "推論の強さを、options より、プラグインの設定から先に読む", file: CHAT, from: '  const value = textOption(options["reasoningEffort"]) ?? textOption(settings.get(EFFORT_SETTING));', to: '  const value = textOption(settings.get(EFFORT_SETTING)) ?? textOption(options["reasoningEffort"]);', tests: LLM_TESTS },
  { name: "設定に候補がなくても、モデルを、その実行だけ変えられる", file: CHAT, from: "    ...(listed.length > 0 && model !== undefined\n", to: "    ...(model !== undefined\n", tests: `${LLM_TESTS} ${LLM_SERVICE_TEST}` },
  { name: "機械翻訳: 推論の強さを、キャッシュの鍵に入れない", file: TRANSLATE, from: "        ...(effortOf(options, settings) !== undefined ? { reasoningEffort: effortOf(options, settings) } : {}),", to: "", tests: LLM_TESTS },
  { name: "機械翻訳: 推論の強さを読まない（プラグインの設定を渡さない）", file: TRANSLATE, from: "      const opts = resolveChatOptions(TRANSLATE_ID, ctx.options, settings);", to: "      const opts = resolveChatOptions(TRANSLATE_ID, ctx.options);", tests: LLM_TESTS },
  { name: "機械翻訳: モデルと推論の強さを、実行のたびに変えられる値に入れない", file: TRANSLATE, from: "        ...chatParams(options, settings),\n      ];\n    },\n\n    input(ctx: GeneratorCellContext): GeneratorInput | null {\n      if (!ctx.language) return null;\n      const text = ctx.row.text(ctx.language.id);\n      if (text === undefined", to: "      ];\n    },\n\n    input(ctx: GeneratorCellContext): GeneratorInput | null {\n      if (!ctx.language) return null;\n      const text = ctx.row.text(ctx.language.id);\n      if (text === undefined", tests: LLM_TESTS },
  { name: "翻訳の評価: 推論の強さを、キャッシュの鍵に入れない", file: EVALUATE, from: "        ...(effortOf(options, settings) !== undefined ? { reasoningEffort: effortOf(options, settings) } : {}),", to: "", tests: LLM_TESTS },
  { name: "翻訳の評価: 推論の強さを読まない（プラグインの設定を渡さない）", file: EVALUATE, from: "      const opts = resolveChatOptions(EVALUATE_ID, ctx.options, settings);", to: "      const opts = resolveChatOptions(EVALUATE_ID, ctx.options);", tests: LLM_TESTS },

  // ---- サンプルプロジェクト label-json のプラグイン
  { name: "サンプル: ステータスが対象でない訳文を、セルを選んでも生成しない（入力なしにする）", file: SAMPLE, from: "  return statuses.length === 0 || statuses.includes(String(status ?? \"\")) ? {} : { bulk: false };", to: "  return {};", tests: SAMPLE_TEST },
  { name: "サンプル: 対象のステータスを空にしても、すべてのステータスを対象にしない", file: SAMPLE, from: "  return statuses.length === 0 || statuses.includes(String(status ?? \"\")) ? {} : { bulk: false };", to: "  return statuses.includes(String(status ?? \"\")) ? {} : { bulk: false };", tests: SAMPLE_TEST },
  { name: "サンプル: その実行だけのプロンプトを使わない", file: SAMPLE, from: "nonEmpty(options[RUN.prompt]) ?? nonEmpty(settings.get(keys.prompt)) ?? keys.defaultPrompt;", to: "nonEmpty(settings.get(keys.prompt)) ?? keys.defaultPrompt;", tests: SAMPLE_TEST },
  { name: "サンプル: その実行だけの「単語帳を渡すか」を使わない", file: SAMPLE, from: '(typeof options[RUN.glossary] === "boolean" ? options[RUN.glossary] === true : settings.get("useGlossary") === true);', to: '(settings.get("useGlossary") === true);', tests: SAMPLE_TEST },
  { name: "サンプル: その実行だけのモデルを使わない", file: SAMPLE, from: 'nonEmpty(options[RUN.model]) ?? nonEmpty(settings.get(keys.model)) ?? nonEmpty(options["model"]);', to: 'nonEmpty(settings.get(keys.model)) ?? nonEmpty(options["model"]);', tests: SAMPLE_TEST },
  { name: "サンプル: プラグインの設定のモデルを使わない", file: SAMPLE, from: 'nonEmpty(options[RUN.model]) ?? nonEmpty(settings.get(keys.model)) ?? nonEmpty(options["model"]);', to: 'nonEmpty(options[RUN.model]) ?? nonEmpty(options["model"]);', tests: SAMPLE_TEST },
  { name: "サンプル: 推論の強さを、要求に付けない", file: SAMPLE, from: '      ...(tuned.effort !== "default" ? { reasoning_effort: tuned.effort } : {}),\n', to: "", tests: SAMPLE_TEST },
  { name: "サンプル: 設定に候補（models）があっても、モデルを選択式にしない", file: SAMPLE, from: "      listed.length > 0\n        ? { key: RUN.model", to: "      false\n        ? { key: RUN.model", tests: SAMPLE_TEST },
];
