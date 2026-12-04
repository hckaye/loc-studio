/**
 * llm.translate: その言語の本文を、LLM で別の言語に翻訳する生成器（逆翻訳や機械翻訳の列に使う）。
 * 訳し先とプロンプトは、プラグインの設定（設定の画面の「プラグインの設定」）で変えられ、生成器の options で使う場所ごとに上書きできる。
 * 本文に用語集の用語が出てくれば、その用語と訳語（訳し先の言語の表記）をプロンプトに足す。
 */
import type { Generator, GeneratorCellContext, GeneratorInput, GeneratorOutput, GeneratorRunContext, Options, PluginSettingsReader } from "@loc-studio/sdk";
import { chat, chatParams, effortOf, itemsById, parseJsonReply, resolveChatOptions, textOption } from "./chat.js";

export const TRANSLATE_ID = "llm.translate";

/** 訳し先の言語の名前の既定（プラグインの設定 translateTo の既定）。 */
export const DEFAULT_TRANSLATE_TO = "日本語";

/** プロンプトの既定（プラグインの設定 translatePrompt の既定）。{to} は訳し先の言語の名前に置き換わる。 */
export const DEFAULT_TRANSLATE_PROMPT = [
  "ユーザーが送る文章を{to}に翻訳してください。",
  "{name} のようなプレースホルダーや <b> のようなタグは、一切変更せずそのまま残してください。",
  "翻訳結果だけを出力し、説明や引用符、前置きは付けないでください。",
].join("\n");

/** 用語集の指示の既定（プラグインの設定 translateGlossaryPrompt の既定）。この後ろに、用語の一覧が付く。 */
export const DEFAULT_TRANSLATE_GLOSSARY_PROMPT = "次の用語は、用語集の訳語を使って翻訳してください。";

/**
 * 入力（GeneratorInput.extra.glossary）に入れる、本文に出てくる用語。source は本文の言語の表記。
 * 訳し先の言語（toLanguage）が決まっていれば target にその言語の表記を、決まっていなければ forms にほかの言語の表記を入れる。
 */
export interface TranslateGlossaryItem {
  source: string;
  target?: string;
  forms?: Record<string, string>;
}

/** 複数の文章をまとめて送るときに、プロンプトの後ろに足す、入出力の形の指示。 */
const BATCH_FORMAT = [
  "ユーザーは、複数の文章を JSON の配列（[{\"id\": 1, \"text\": \"...\"}, ...]）で送ります。",
  "それぞれの text を、上の指示に従って翻訳してください。",
  "返事は、JSON の配列（[{\"id\": 1, \"translation\": \"...\"}, ...]）だけにしてください。id は入力と同じ値にし、すべての id を 1 回ずつ含めてください。",
].join("\n");

interface Resolved {
  to: string;
  prompt: string;
  instructions: string | undefined;
  /** 用語集の訳語として使う言語の ID（なければ、ほかの言語の表記をすべて渡す）。 */
  toLanguage: string | undefined;
  /** 用語集を使うか。 */
  glossary: boolean;
  glossaryPrompt: string;
}

const booleanOption = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);

export function createTranslateGenerator(settings: PluginSettingsReader): Generator {
  /**
   * 本文に出てくる用語（同じ用語は 1 回、出てくる順）。訳し先の言語（toLanguage）が決まっていれば、その言語の表記を訳語にする
   * （その表記のない用語は、訳語を渡せないので入れない）。決まっていなければ、ほかの言語の表記をすべて入れる。
   */
  const glossaryItems = (ctx: GeneratorCellContext, text: string): TranslateGlossaryItem[] => {
    const language = ctx.language!.id;
    const { toLanguage } = resolve(ctx.options);
    const items: TranslateGlossaryItem[] = [];
    const seen = new Set<unknown>();
    for (const m of ctx.glossary!.find(text, language)) {
      if (seen.has(m.term)) continue;
      seen.add(m.term);
      const source = m.term.text[language] ?? text.slice(m.range.start, m.range.end);
      if (toLanguage !== undefined) {
        const target = toLanguage === language ? undefined : m.term.text[toLanguage];
        if (target !== undefined) items.push({ source, target });
        continue;
      }
      const forms: Record<string, string> = {};
      for (const [id, form] of Object.entries(m.term.text)) if (id !== language && form !== undefined) forms[id] = form;
      if (Object.keys(forms).length > 0) items.push({ source, forms });
    }
    return items;
  };

  /** 訳し先とプロンプト。生成器の options が、プラグインの設定より優先される。 */
  const resolve = (options: Options): Resolved => ({
    to: textOption(options["to"]) ?? textOption(settings.get("translateTo")) ?? DEFAULT_TRANSLATE_TO,
    prompt: textOption(options["prompt"]) ?? textOption(settings.get("translatePrompt")) ?? DEFAULT_TRANSLATE_PROMPT,
    instructions: textOption(options["instructions"]),
    toLanguage: textOption(options["toLanguage"]) ?? textOption(settings.get("translateToLanguage")),
    glossary: booleanOption(options["glossary"]) ?? booleanOption(settings.get("translateGlossary")) ?? true,
    glossaryPrompt: textOption(settings.get("translateGlossaryPrompt")) ?? DEFAULT_TRANSLATE_GLOSSARY_PROMPT,
  });

  /** 用語の一覧の行。言語の ID は、プロジェクトの言語の表示名に置き換える（読めなければ ID のまま）。 */
  const glossaryLines = (items: TranslateGlossaryItem[], ctx: GeneratorRunContext): string[] => {
    let labels = new Map<string, string>();
    try {
      labels = new Map(ctx.host.project.languages.map((l) => [l.id, l.label]));
    } catch {
      // プロジェクトにつながっていないホスト（単体で動かすとき）では、ID のまま出す。
    }
    return items.map((item) => {
      if (item.target !== undefined) return `- ${item.source} → ${item.target}`;
      const forms = Object.entries(item.forms ?? {}).map(([id, text]) => `${labels.get(id) ?? id}「${text}」`);
      return `- ${item.source}: ${forms.join("、")}`;
    });
  };

  const systemPrompt = (r: Resolved, batch: boolean, glossary: { items: TranslateGlossaryItem[]; prompt: string | undefined }, ctx: GeneratorRunContext): string => {
    const lines = [r.prompt.split("{to}").join(r.to)];
    if (r.instructions) lines.push(r.instructions);
    if (glossary.items.length > 0) lines.push(glossary.prompt ?? DEFAULT_TRANSLATE_GLOSSARY_PROMPT, ...glossaryLines(glossary.items, ctx));
    if (batch) lines.push(BATCH_FORMAT);
    return lines.join("\n");
  };

  /** 入力に入っている用語（同じものは 1 回）と、用語集の指示（既定から変えたときだけ入力に入っている）。 */
  const glossaryOf = (inputs: GeneratorInput[]): { items: TranslateGlossaryItem[]; prompt: string | undefined } => {
    const seen = new Set<string>();
    const items: TranslateGlossaryItem[] = [];
    let prompt: string | undefined;
    for (const input of inputs) {
      const list = input.extra?.["glossary"];
      if (!Array.isArray(list)) continue;
      const p = input.extra?.["glossaryPrompt"];
      if (typeof p === "string") prompt ??= p;
      for (const item of list as TranslateGlossaryItem[]) {
        const k = JSON.stringify(item);
        if (seen.has(k)) continue;
        seen.add(k);
        items.push(item);
      }
    }
    return { items, prompt };
  };

  return {
    id: TRANSLATE_ID,
    version: "1",
    // 本文に出てくる用語を、入力に入れる（input の ctx.glossary を受け取る）。
    usesGlossary: true,
    // 1 回の要求に入れる文章の数の既定。実行のときに、生成のバッチサイズで変えられる。
    batchSize: 1,
    concurrency: 2,
    retries: 2,

    cacheParams(options) {
      // 接続キーは含めない。結果が変わる値だけを鍵にする。
      const r = resolve(options);
      return {
        endpoint: options["endpoint"],
        model: options["model"],
        to: r.to,
        instructions: options["instructions"],
        temperature: options["temperature"],
        // 既定のプロンプトのままなら鍵に入れない（プロンプトを設定に出す前の結果を、そのまま使えるように）。
        ...(r.prompt !== DEFAULT_TRANSLATE_PROMPT ? { prompt: r.prompt } : {}),
        // 推論の強さも、指定したときだけ鍵に入れる（指定しない設定の結果を、そのまま使えるように）。
        ...(effortOf(options, settings) !== undefined ? { reasoningEffort: effortOf(options, settings) } : {}),
      };
    },

    /**
     * 実行のたびに変えられる値（生成を確かめる画面の「この実行だけの設定」）。キーは、生成器の options と同じ
     * （変えた値は、options に重なって届き、プラグインの設定より優先される）。
     */
    params(options) {
      const r = resolve(options);
      return [
        { key: "prompt", label: "プロンプト", description: "{to} は、訳し先の言語の名前に置き換わります。", type: "string", multiline: true, default: r.prompt },
        { key: "glossary", label: "用語集の訳語をプロンプトに渡す", type: "boolean", default: r.glossary },
        ...chatParams(options, settings),
      ];
    },

    input(ctx: GeneratorCellContext): GeneratorInput | null {
      if (!ctx.language) return null;
      const text = ctx.row.text(ctx.language.id);
      if (text === undefined || text.trim() === "") return null;
      const input: GeneratorInput = { text, language: ctx.language.id };
      const items = resolve(ctx.options).glossary && ctx.glossary ? glossaryItems(ctx, text) : [];
      // 用語がなければ入力に何も足さない（用語集を使う前の結果を、そのまま使えるように）。
      if (items.length > 0) {
        input.extra = { glossary: items };
        const prompt = resolve(ctx.options).glossaryPrompt;
        if (prompt !== DEFAULT_TRANSLATE_GLOSSARY_PROMPT) input.extra["glossaryPrompt"] = prompt;
      }
      return input;
    },

    async run(inputs, ctx) {
      const opts = resolveChatOptions(TRANSLATE_ID, ctx.options, settings);
      const r = resolve(ctx.options);
      ctx.signal?.throwIfAborted();
      if (inputs.length === 0) return [];
      const glossary = glossaryOf(inputs);
      if (inputs.length === 1) {
        // 1 件のときは、本文をそのまま送り、返事をそのまま翻訳結果にする。
        const reply = await chat(TRANSLATE_ID, opts, [{ role: "system", content: systemPrompt(r, false, glossary, ctx) }, { role: "user", content: inputs[0]!.text }], ctx);
        return [{ value: reply.content, meta: reply.meta }];
      }
      // 複数件は、id を付けた JSON の配列で 1 回に送る。
      const user = JSON.stringify(inputs.map((input, i) => ({ id: i + 1, text: input.text })));
      const reply = await chat(TRANSLATE_ID, opts, [{ role: "system", content: systemPrompt(r, true, glossary, ctx) }, { role: "user", content: user }], ctx);
      const items = itemsById(TRANSLATE_ID, parseJsonReply(TRANSLATE_ID, reply.content), inputs.length);
      return items.map((item, i): GeneratorOutput => {
        const translation = item["translation"];
        if (typeof translation !== "string" || translation.trim() === "") {
          throw new Error(`${TRANSLATE_ID}: モデルの返事の id ${i + 1} に翻訳（translation）がありません（${inputs.length} 件をまとめて送りました）。`);
        }
        return { value: translation.trim(), meta: { ...reply.meta, batch: inputs.length } };
      });
    },
  };
}
