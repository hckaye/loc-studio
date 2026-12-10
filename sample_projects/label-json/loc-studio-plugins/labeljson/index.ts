// ラベルの JSON のプロジェクト向けのプラグイン。次のものを登録する。
//
// - ツリー（labeljson.tree）: フォルダの階層のまま JSON を並べる。対象にする名前は、プラグインの設定で決める。
// - フォーマット（labeljson.format）: 1 ファイルに複数のラベルが入る JSON。
// - 記法（labeljson.markup）: 独自のタグとルビ。
// - 検証（labeljson.tagCount）: 訳文と、基にする言語の本文で、タグの数が合っているか（ルビは数えない）。
// - フック（labeljson.statusOnSave）: 訳文を保存したら、その言語のステータスを「レビュー待ち」にし、更新日時を入れる。
// - 生成器（labeljson.backTranslate）: 訳文を、LLM で日本語に逆翻訳する。
// - 生成器（labeljson.judge）: 訳文を、LLM に原文と比べさせて、正しいかどうかを判定させる。
//   どちらも、セルや行を選んでの生成は、ステータスによらず実行できる。リソース全体やプロジェクト全体の生成では、
//   ステータスが「レビュー待ち」（プラグインの設定で変えられる）の訳文だけを対象にする。
//   プロンプト、単語帳を渡すか、モデル、推論の強さは、プラグインの設定で決め、生成を確かめる画面で、その実行だけ変えられる。
// - 絞り込み（labeljson.notGenerated）: 訳文が入っていて、生成列（逆翻訳など）をまだ生成していない行。
//   どの生成列を見るかは、設定の filters の options の column で決める。
// - 列: ステータス、更新日時（どちらも JSON の中の値）、逆翻訳、LLM の判定。
// - 独自描画（labeljson.text）: ルビを実際のルビに、タグと単語帳の単語に色を付けて出す。
//
// 逆翻訳と判定のセルを開いたときの画面（翻訳元、逆翻訳の結果、逆翻訳した文章を横に並べ、その下に LLM の判定）は、
// プラグインでは描かない。プロジェクト設定の、列の open の cards（アプリの「カードを並べた画面」）で決めている。
import { definePlugin } from "@loc-studio/sdk";
import type { CellPatch, Generator, GeneratorParamDef, GeneratorRunContext, Options, PluginSettingsReader, PluginSetupContext, RowFilterDef, TextSyntax, TextToken, ValidationIssue, Validator, WorkflowHook } from "@loc-studio/sdk";
import { labelJsonFormat } from "./format";
import { labelJsonTree } from "./tree";
import { markupTokens, tagName } from "./web/markup.js";

/** 記法: タグ（kind: "tag"）と、ルビの印（kind: "control"）。親文字と、ほかの文字は、本文のまま（あとの記法が用語を探す）。 */
const markupSyntax: TextSyntax = {
  id: "labeljson.markup",
  // markupTokens は JavaScript のファイル（ブラウザにも配る）なので、型をここで付ける。
  tokenize: (text) => markupTokens(text) as TextToken[],
};

/** タグの数（開くタグと閉じるタグを分けて、名前ごとに数える）。ルビの印は kind が "control" なので、数に入らない。 */
function tagCounts(tokens: { kind: string; value: string }[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const t of tokens) {
    if (t.kind !== "tag") continue;
    const name = `<${t.value.startsWith("</") ? "/" : ""}${tagName(t.value)}>`;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return counts;
}

/** 検証: 訳文と、基にする言語の本文で、タグの数が合っているか。 */
const tagCount: Validator = {
  id: "labeljson.tagCount",
  label: "タグ数（基準言語と比較）",
  version: "1",
  severity: "error",
  validate(ctx) {
    // 基の本文がないセル（原文の言語）と、まだ訳していないセルは、確かめない。
    if (!ctx.base || ctx.value === "") return [];
    const mine = tagCounts(ctx.tokens);
    const base = tagCounts(ctx.base.tokens);
    const issues: ValidationIssue[] = [];
    for (const name of new Set([...base.keys(), ...mine.keys()])) {
      const want = base.get(name) ?? 0;
      const got = mine.get(name) ?? 0;
      if (want !== got) {
        issues.push({ code: "tag-count", message: `タグ ${name} の数が${ctx.base.language.label}の本文と一致しません（${ctx.base.language.label} ${want} 個、この本文 ${got} 個）。` });
      }
    }
    return issues;
  },
};

/**
 * フック: 本文を保存したら、その言語の更新日時を入れる。基にする言語のある言語（訳文）は、ステータスも変える。
 * 設定の options で、列の ID（statusColumn、modifiedAtColumn）と、入れる値（status、emptyStatus）を変えられる。
 */
const statusOnSave: WorkflowHook = {
  id: "labeljson.statusOnSave",
  events: ["text.save"],
  after(event, ctx) {
    if (event.type !== "text.save") return;
    const option = (name: string, fallback: string): string => (typeof ctx.options[name] === "string" ? (ctx.options[name] as string) : fallback);
    const statusColumn = option("statusColumn", "status");
    const modifiedAtColumn = option("modifiedAtColumn", "modifiedAt");
    const now = new Date().toISOString();
    const patches: CellPatch[] = [];
    for (const change of event.changes) {
      const language = ctx.host.project.languages.find((l) => l.id === change.cell.language);
      if (!language) continue;
      const cell = { resourceId: change.cell.resourceId, entryKey: change.cell.entryKey, language: language.id };
      patches.push({ ...cell, columnId: modifiedAtColumn, value: now });
      // 訳文（基にする言語のある言語）: 本文が入ったら「レビュー待ち」、空にしたら「未翻訳」。
      if (language.basedOn !== undefined) {
        patches.push({ ...cell, columnId: statusColumn, value: String(change.newValue ?? "") === "" ? option("emptyStatus", "todo") : option("status", "in-review") });
      }
    }
    return { patches };
  },
};

const DEFAULT_PROMPT = [
  "ユーザーが送る文章を{to}に翻訳してください。",
  "<…> の形のタグと、{親文字|読み} の形のルビは、消さずに残してください。",
  "翻訳した文章だけを返してください。",
].join("\n");
const DEFAULT_GLOSSARY_PROMPT = "次の単語は、単語帳の訳語を使って翻訳してください。";

/** 訳文に出てくる単語帳の単語と、その訳語（訳し先の言語の表記）。 */
interface TermPair {
  source: string;
  target: string;
}

const nonEmpty = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);

/**
 * LLM（OpenAI 互換の API の chat/completions）に、指示（system）と文章（user）を送って、返事の文章を受け取る。
 * effort が "default" でなければ、推論の強さ（reasoning_effort）を添える。
 */
async function chat(ctx: GeneratorRunContext, who: string, tuned: { model: string | undefined; effort: string }, system: string, user: string): Promise<string> {
  const endpoint = nonEmpty(ctx.options["endpoint"]);
  if (!endpoint || !tuned.model) throw new Error(`${who}: 設定の generators の options に endpoint と model を指定してください。`);
  const key = ctx.secrets.get("labeljson.llmApiKey");
  const res = await ctx.host.fetch(`${endpoint.replace(/\/+$/, "")}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(key ? { Authorization: `Bearer ${key}` } : {}) },
    body: JSON.stringify({
      model: tuned.model,
      ...(tuned.effort !== "default" ? { reasoning_effort: tuned.effort } : {}),
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
    }),
    ...(ctx.signal ? { signal: ctx.signal } : {}),
  });
  if (!res.ok) throw new Error(`${who}: LLM の API が ${res.status} を返しました。`);
  const data = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
  const content = data.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error(`${who}: LLM の応答に結果（choices[0].message.content）がありません。`);
  return content.trim();
}

/** 推論の強さの選択肢（OpenAI 互換の API の reasoning_effort。「指定しない」は、要求に書かない）。 */
const EFFORTS = [
  { value: "default", label: "指定しない（モデル既定）" },
  { value: "low", label: "low（低）" },
  { value: "medium", label: "medium（中）" },
  { value: "high", label: "high（高）" },
];

/**
 * 実行のたびに変えられる値のキー（生成を確かめる画面の入力欄、コマンドラインの --param）。
 * 変えた値は、設定の generators の options に、このキーで重なって届く。options のほかのキー（endpoint、model など）と重ならない名前にする。
 */
const RUN = { prompt: "runPrompt", glossary: "runGlossary", model: "runModel", effort: "runEffort" } as const;

/**
 * プロンプト、単語帳を渡すか、モデル、推論の強さを決める。使う値は、その実行だけの値（options の RUN のキー）、
 * プラグインの設定、設定の generators の options（モデルだけ）の順に探す。
 */
function tuning(settings: PluginSettingsReader, keys: { prompt: string; model: string; defaultPrompt: string }) {
  const prompt = (options: Record<string, unknown>): string => nonEmpty(options[RUN.prompt]) ?? nonEmpty(settings.get(keys.prompt)) ?? keys.defaultPrompt;
  const useGlossary = (options: Record<string, unknown>): boolean => (typeof options[RUN.glossary] === "boolean" ? options[RUN.glossary] === true : settings.get("useGlossary") === true);
  const model = (options: Record<string, unknown>): string | undefined => nonEmpty(options[RUN.model]) ?? nonEmpty(settings.get(keys.model)) ?? nonEmpty(options["model"]);
  const effort = (options: Record<string, unknown>): string => nonEmpty(options[RUN.effort]) ?? nonEmpty(settings.get("effort")) ?? "default";
  /** 生成を確かめる画面に出す欄。default は、変えなかったときに使う値（いまの設定の値）。 */
  const params = (options: Record<string, unknown>): GeneratorParamDef[] => {
    // options の models（文字列の配列）があれば、モデルは、その中から選ぶ。なければ、名前を入力する。
    const listed = Array.isArray(options["models"]) ? options["models"].filter((m): m is string => typeof m === "string" && m !== "") : [];
    const current = model(options);
    const choices = [...new Set([...(current ? [current] : []), ...listed])];
    return [
      { key: RUN.prompt, label: "プロンプト", description: "今回の実行のみプロンプトを変更します。", type: "string", multiline: true, default: prompt(options) },
      { key: RUN.glossary, label: "単語帳の訳語をプロンプトに渡す", type: "boolean", default: useGlossary(options) },
      listed.length > 0
        ? { key: RUN.model, label: "モデル", type: "enum", options: choices.map((value) => ({ value })), ...(current ? { default: current } : {}) }
        : { key: RUN.model, label: "モデル", type: "string", ...(current ? { default: current } : {}) },
      { key: RUN.effort, label: "推論レベル（effort）", type: "enum", options: EFFORTS, default: effort(options) },
    ];
  };
  return { prompt, useGlossary, model, effort, params };
}

/**
 * まとめての生成（リソース全体、プロジェクト全体）で、そのステータスのセルを対象にするか。
 * プラグインの設定の「まとめての生成で対象にするステータス」が空なら、すべてのステータスが対象。
 * 対象でないセルも、セルや行を選んでの生成では生成できる（入力の bulk を false にする）。
 */
function bulkTarget(settings: PluginSettingsReader, status: unknown): { bulk?: false } {
  const statuses = String(settings.get("reviewStatuses") ?? "").split(",").map((x) => x.trim()).filter((x) => x !== "");
  return statuses.length === 0 || statuses.includes(String(status ?? "")) ? {} : { bulk: false };
}

const DEFAULT_JUDGE_PROMPT = [
  "あなたは、ゲームの翻訳のレビュー担当です。{from}の原文と、{to}の訳文を比べて、訳文が原文の意味を正しく伝えているかを判定してください。",
  "<…> の形のタグと、{親文字|読み} の形のルビは、記法です。タグが訳文で抜けていないかも見てください。ルビは、訳文になくても構いません。",
  "1 行目に OK か NG だけを書き、2 行目から、理由を日本語で短く書いてください。",
].join("\n");
const JUDGE_GLOSSARY_PROMPT = "次の単語は、単語帳の訳語が使われているかも見てください。";

/**
 * 生成器: 訳文を、LLM（OpenAI 互換の API）に原文と比べさせて、正しいかどうかを判定させる。値は OK / NG / 不明、理由は値に添える説明（comment）。
 * - セルや行を選んでの生成は、ステータスによらず実行できる。まとめての生成では、プラグインの設定の「まとめての生成で対象にするステータス」の訳文だけ。
 * - 接続先（endpoint）とモデル（model）は、設定の generators の options に書く。API キーは、秘密情報 labeljson.llmApiKey。
 * - プロンプト、単語帳を渡すか、モデル、推論の強さは、プラグインの設定で決め、生成を確かめる画面で、その実行だけ変えられる（params）。
 * - options の sourceLanguage は、原文にする言語の ID（必須。書かないと、どのセルも判定しない）。source は、プロンプトに書くその言語の名前（既定は「日本語」）。
 * - プロンプトは、プラグインの設定の「翻訳の判定のプロンプト」。{from} は原文の言語の名前、{to} は訳文の言語の表示名に置き換わる。
 * - 原文に出てくる単語帳の単語と、訳文の言語の表記を、プロンプトに足す（プラグインの設定の「単語帳の訳語をプロンプトに渡す」がオンのとき）。
 */
function judge(settings: PluginSettingsReader): Generator {
  const tuned = tuning(settings, { prompt: "judgePrompt", model: "judgeModel", defaultPrompt: DEFAULT_JUDGE_PROMPT });
  const sourceName = (options: Record<string, unknown>): string => nonEmpty(options["source"]) ?? "日本語";
  return {
    id: "labeljson.judge",
    version: "1",
    batchSize: 1,
    concurrency: 2,
    retries: 1,
    usesGlossary: true,
    cacheParams: (options) => ({ endpoint: options["endpoint"] ?? null, model: tuned.model(options) ?? null, prompt: tuned.prompt(options), source: sourceName(options), ...(tuned.effort(options) !== "default" ? { effort: tuned.effort(options) } : {}) }),
    params: tuned.params,
    input(ctx) {
      const from = nonEmpty(ctx.options["sourceLanguage"]);
      // 原文の言語と、原文にする言語そのものは、判定しない。
      if (!ctx.language || ctx.language.basedOn === undefined || from === undefined || from === ctx.language.id) return null;
      const body = ctx.row.text(ctx.language.id) ?? "";
      const source = ctx.row.text(from) ?? "";
      if (body.trim() === "" || source.trim() === "") return null;
      const status = ctx.row.get(nonEmpty(ctx.options["statusColumn"]) ?? "status", ctx.language.id);
      // 原文に出てくる単語帳の単語と、訳文の言語の表記。結果に影響するので、入力に入れる（キャッシュの鍵に入る）。
      const terms: TermPair[] = [];
      if (tuned.useGlossary(ctx.options) && ctx.glossary) {
        const seen = new Set<unknown>();
        for (const m of ctx.glossary.find(source, from)) {
          const target = m.term.text[ctx.language.id];
          if (seen.has(m.term) || target === undefined) continue;
          seen.add(m.term);
          terms.push({ source: m.term.text[from] ?? source.slice(m.range.start, m.range.end), target });
        }
      }
      return {
        text: `原文（${sourceName(ctx.options)}）:\n${source}\n\n訳文（${ctx.language.label}）:\n${body}`,
        language: ctx.language.id,
        extra: { to: ctx.language.label, ...(terms.length > 0 ? { terms } : {}) },
        ...bulkTarget(settings, status),
      };
    },
    async run(inputs, ctx) {
      const out = [];
      for (const input of inputs) {
        const lines = [tuned.prompt(ctx.options).replaceAll("{from}", sourceName(ctx.options)).replaceAll("{to}", String(input.extra?.["to"] ?? ""))];
        const terms = (input.extra?.["terms"] as TermPair[] | undefined) ?? [];
        if (terms.length > 0) lines.push(JUDGE_GLOSSARY_PROMPT, ...terms.map((t) => `- ${t.source} → ${t.target}`));
        const content = await chat(ctx, "labeljson.judge", { model: tuned.model(ctx.options), effort: tuned.effort(ctx.options) }, lines.join("\n"), input.text);
        // 1 行目が判定、2 行目からが理由。OK でも NG でもない返事は「不明」にして、返事の全体を理由に残す。
        const [first = "", ...rest] = content.split(/\r?\n/);
        const head = first.trim().toUpperCase();
        const verdict = head.startsWith("OK") ? "OK" : head.startsWith("NG") ? "NG" : "不明";
        const reason = verdict === "不明" ? content : rest.join("\n").trim();
        out.push({ value: verdict, ...(reason !== "" ? { comment: reason } : {}) });
      }
      return out;
    },
  };
}

/**
 * 生成器: 訳文を、LLM（OpenAI 互換の API）で逆翻訳する。
 * - セルや行を選んでの生成は、ステータスによらず実行できる。まとめての生成では、プラグインの設定の「まとめての生成で対象にするステータス」の訳文だけ。
 * - 接続先（endpoint）とモデル（model）は、設定の generators の options に書く。API キーは、秘密情報 labeljson.llmApiKey。
 * - プロンプト、単語帳の訳語をプロンプトに渡すか、モデル、推論の強さは、プラグインの設定（設定の画面の「プラグインの設定」）で決め、
 *   生成を確かめる画面で、その実行だけ変えられる（params）。
 * - options の target は、プロンプトに書く訳し先の言語の名前（既定は「日本語」）。targetLanguage は、単語帳の訳語に使う言語の ID。
 */
function backTranslate(settings: PluginSettingsReader): Generator {
  const text = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);
  const tuned = tuning(settings, { prompt: "backTranslatePrompt", model: "backTranslateModel", defaultPrompt: DEFAULT_PROMPT });
  const prompt = (options: Record<string, unknown>): string => tuned.prompt(options).replaceAll("{to}", text(options["target"]) ?? "日本語");
  const glossaryPrompt = (): string => text(settings.get("glossaryPrompt")) ?? DEFAULT_GLOSSARY_PROMPT;
  return {
    id: "labeljson.backTranslate",
    version: "1",
    batchSize: 1,
    concurrency: 2,
    retries: 1,
    // 単語帳を受け取る（input の ctx.glossary）。渡すかどうかは、設定の「単語帳の訳語をプロンプトに渡す」で決める。
    usesGlossary: true,
    cacheParams: (options) => ({ endpoint: options["endpoint"] ?? null, model: tuned.model(options) ?? null, prompt: prompt(options), ...(tuned.effort(options) !== "default" ? { effort: tuned.effort(options) } : {}) }),
    params: tuned.params,
    input(ctx) {
      // 原文の言語（基にする言語がない）は、逆翻訳しない。
      if (!ctx.language || ctx.language.basedOn === undefined) return null;
      const body = ctx.row.text(ctx.language.id) ?? "";
      if (body.trim() === "") return null;
      // ステータスが対象でないセル（レビューの済んだ訳文など）は、まとめての生成では生成しない（セルや行を選べば、生成できる）。
      const status = ctx.row.get(text(ctx.options["statusColumn"]) ?? "status", ctx.language.id);
      // 訳文に出てくる単語帳の単語と、訳し先の言語の表記。結果に影響するので、入力に入れる（キャッシュの鍵に入る）。
      const to = text(ctx.options["targetLanguage"]);
      const terms: TermPair[] = [];
      if (tuned.useGlossary(ctx.options) && ctx.glossary && to !== undefined && to !== ctx.language.id) {
        const seen = new Set<unknown>();
        for (const m of ctx.glossary.find(body, ctx.language.id)) {
          const target = m.term.text[to];
          if (seen.has(m.term) || target === undefined) continue;
          seen.add(m.term);
          terms.push({ source: m.term.text[ctx.language.id] ?? body.slice(m.range.start, m.range.end), target });
        }
      }
      return { text: body, language: ctx.language.id, ...(terms.length > 0 ? { extra: { terms, glossaryPrompt: glossaryPrompt() } } : {}), ...bulkTarget(settings, status) };
    },
    async run(inputs, ctx) {
      const out = [];
      for (const input of inputs) {
        const lines = [prompt(ctx.options)];
        const terms = (input.extra?.["terms"] as TermPair[] | undefined) ?? [];
        if (terms.length > 0) lines.push(String(input.extra?.["glossaryPrompt"] ?? DEFAULT_GLOSSARY_PROMPT), ...terms.map((t) => `- ${t.source} → ${t.target}`));
        out.push({ value: await chat(ctx, "labeljson.backTranslate", { model: tuned.model(ctx.options), effort: tuned.effort(ctx.options) }, lines.join("\n"), input.text) });
      }
      return out;
    },
  };
}

/** 絞り込みが見る列（設定の filters の options。column: 生成列の ID。text: 本文の列の ID）。 */
const filterColumns = (options: Options): string[] => [String(options["text"] ?? "text"), String(options["column"] ?? "backJa")];

/**
 * 訳文の入っているセルの、生成列の状態。訳文が空のとき、その言語に生成列がないとき（翻訳元の言語など）は undefined。
 * 生成列でない列を選んだときは、値があれば "fresh"、なければ "missing" として扱う。
 */
function generatedState(row: { cell(columnId: string): { value: unknown; generated?: "fresh" | "stale" | "missing" } | undefined }, options: Options): "fresh" | "stale" | "missing" | undefined {
  const [textColumn, column] = filterColumns(options) as [string, string];
  const text = row.cell(textColumn)?.value;
  if (typeof text !== "string" || text === "") return undefined;
  const cell = row.cell(column);
  if (!cell) return undefined;
  if (cell.generated !== undefined) return cell.generated;
  return cell.value === undefined || cell.value === null || cell.value === "" ? "missing" : "fresh";
}

/**
 * 絞り込み: 訳文が入っていて、生成列をまだ生成していない行（言語ごとに確かめる）。
 * 見る列は、設定の filters の options で決める（column: 生成列の ID。text: 本文の列の ID）。
 * その言語に生成列がないとき（翻訳元の言語など）は、合わない。
 * 生成したあとで訳文を変えた行（「変更あり」）は、options の stale が true のときだけ合う（生成し直しが要る行として数える）。
 * 省略時は、生成済みとして扱う。
 */
const notGenerated: RowFilterDef = {
  id: "labeljson.notGenerated",
  label: "未生成",
  description: "訳文が入力済みで未生成の行のみ表示",
  scope: "language",
  columns: filterColumns,
  test({ row, options }) {
    const state = generatedState(row, options);
    return state === "missing" || (options["stale"] === true && state === "stale");
  },
};

/**
 * 絞り込み: 訳文が入っていて、生成列の結果が最新の行（言語ごとに確かめる）。
 * 生成したあとで訳文を変えた行（「変更あり」）と、未生成の行は合わない。見る列は、notGenerated と同じ options で決める。
 */
const generated: RowFilterDef = {
  id: "labeljson.generated",
  label: "生成済み",
  description: "訳文が入力済みで、生成結果が最新の行のみ表示",
  scope: "language",
  columns: filterColumns,
  test: ({ row, options }) => generatedState(row, options) === "fresh",
};

export default (setup: PluginSetupContext) =>
  definePlugin({
    name: "labeljson",
    version: "1.0.0",
    settings: [
      { key: "includeFiles", label: "対象ファイル名", description: "ツリーに表示するファイル名。コンマ区切りで複数指定できます。* は 0 文字以上、? は 1 文字に一致します。", type: "string", default: "*.json" },
      { key: "excludeFiles", label: "除外ファイル名", description: "名前が一致するファイルはツリーに表示しません。", type: "string", default: "*.backup.json" },
      { key: "includeDirs", label: "対象フォルダ名", description: "指定すると、名前が一致するフォルダ配下のファイルのみ表示します。空欄時はすべてのフォルダが対象です。", type: "string", default: "" },
      { key: "excludeDirs", label: "除外フォルダ名", description: "名前が一致するフォルダとその配下はツリーに表示しません。", type: "string", default: "_*, .*" },
      { key: "glossaryNames", label: "単語帳として扱う名前", description: "名前が一致するファイルと、名前が一致するフォルダ配下のファイルを単語帳（用語集）として扱います。単語帳ではすべての行が単語になります。", type: "string", default: "glossary*" },
      { key: "reviewStatuses", label: "一括生成の対象ステータス", description: "リソース全体・プロジェクト全体の生成（逆翻訳と LLM の判定）では、ステータスがこの値の訳文のみを対象にします。コンマ区切りで複数指定できます。空欄時はすべてのステータスが対象です。セルや行を選択して実行する生成は、ステータスに関係なく実行できます。", type: "string", default: "in-review" },
      { key: "backTranslatePrompt", label: "逆翻訳のプロンプト", description: "{to} は翻訳先の言語（設定の generators の options の target。既定は「日本語」）に置換されます。", type: "string", multiline: true, default: DEFAULT_PROMPT },
      { key: "useGlossary", label: "単語帳の訳語をプロンプトに渡す", description: "訳文に含まれる単語帳の単語と、翻訳先言語での表記をプロンプトに追加して送信します。", type: "boolean", default: true },
      { key: "glossaryPrompt", label: "単語帳の指示文", description: "単語と訳語の一覧の前に挿入する指示文。", type: "string", multiline: true, default: DEFAULT_GLOSSARY_PROMPT },
      { key: "backTranslateModel", label: "逆翻訳のモデル", description: "空欄時は設定の generators の options の model を使用します。", type: "string", default: "" },
      { key: "judgeModel", label: "翻訳の判定のモデル", description: "空欄時は設定の generators の options の model を使用します。", type: "string", default: "" },
      { key: "effort", label: "推論レベル（effort）", description: "逆翻訳と翻訳の判定で LLM に指定する reasoning_effort（OpenAI 互換 API）。「指定しない」の場合はリクエストに含めません。", type: "enum", options: EFFORTS, default: "default" },
      { key: "judgePrompt", label: "翻訳の判定のプロンプト", description: "{from} は原文の言語名（設定の generators の options の source。既定は「日本語」）、{to} は訳文の言語の表示名に置換されます。応答の 1 行目が OK か NG、2 行目以降が理由になるように記述します。", type: "string", multiline: true, default: DEFAULT_JUDGE_PROMPT },
    ],
    secrets: [{ name: "labeljson.llmApiKey", label: "逆翻訳用の LLM API キー", description: "逆翻訳と翻訳の判定で使用する OpenAI 互換 API のキー。キーが不要な接続先では空欄のままにします。" }],
    trees: [labelJsonTree(setup.settings)],
    formats: [labelJsonFormat],
    syntaxes: [markupSyntax],
    validators: [tagCount],
    hooks: [statusOnSave],
    generators: [backTranslate(setup.settings), judge(setup.settings)],
    filters: [notGenerated, generated],
    renderers: [{ id: "labeljson.text", module: "web/markup.js" }],
    // ツールバーに出す部品（ブラウザで動くモジュール）。言語を選ぶと、その言語についての条件式を当てる。
    toolbarItems: [{ id: "labeljson.languageFilter", label: "言語を選んで絞り込む", module: "web/language-filter.js" }],
    columns: [
      {
        id: "labeljson.status",
        kind: "meta",
        scope: "language",
        source: "file",
        label: "ステータス",
        type: {
          default: "todo",
          enum: [
            { value: "todo", label: "未翻訳", color: "gray" },
            { value: "in-review", label: "レビュー待ち", color: "amber" },
            // 承認と差し戻しは、レビュー待ちの訳文にだけ付けられる。
            { value: "approved", label: "承認", color: "green", complete: true, from: ["in-review"] },
            { value: "rejected", label: "差し戻し", color: "red", from: ["in-review"] },
          ],
        },
      },
      // 更新日時は、フックが入れる。表では見るだけにする（ダブルクリックで編集を始めない）。
      { id: "labeljson.modifiedAt", kind: "meta", scope: "language", source: "file", label: "更新日時", type: "string", open: "none" },
      // 逆翻訳と、LLM の判定。セルを開いたときの画面は、プロジェクト設定の、列の open（カードを並べた画面）で決める。
      { id: "labeljson.backTranslation", kind: "generated", scope: "language", label: "逆翻訳" },
      { id: "labeljson.judgement", kind: "generated", scope: "language", label: "LLM の判定" },
    ],
  });
