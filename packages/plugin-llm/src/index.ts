import type { Plugin, PluginSetupContext } from "@loc-studio/sdk";
import { DEFAULT_API_KEY_SECRET, EFFORT_OPTIONS, EFFORT_SETTING } from "./chat.js";
import { createEvaluateGenerator, DEFAULT_EVALUATE_PROMPT, EVALUATE_ID } from "./evaluate.js";
import { createTranslateGenerator, DEFAULT_TRANSLATE_GLOSSARY_PROMPT, DEFAULT_TRANSLATE_PROMPT, DEFAULT_TRANSLATE_TO, TRANSLATE_ID } from "./translate.js";

export * from "./chat.js";
export * from "./evaluate.js";
export * from "./translate.js";

export const LLM_PLUGIN_NAME = "@loc-studio/plugin-llm";

/**
 * LLM（OpenAI 互換の API）を使う同梱のプラグイン。
 * - 生成器 llm.translate: 本文を別の言語に翻訳する。
 * - 生成器 llm.evaluate: 訳文を原文と比べて、OK / WARNING / NG で判定する。
 * - 列 llm.translation / llm.evaluation: 上の生成器を使う生成列（設定の columns に use で足せる）。
 * プロンプトなどは、設定（settings）で宣言し、設定の画面の「プラグインの設定」で変えられる。
 * 接続先（endpoint、model）は、プロジェクト設定の generators の options に書く（外部につなぐ値なので、信頼の確認の対象）。
 */
export function llmPlugin(setup: PluginSetupContext): Plugin {
  return {
    name: LLM_PLUGIN_NAME,
    version: "0.2.0",
    settings: [
      {
        key: "translateTo",
        label: "機械翻訳: 翻訳先の言語",
        description: "プロンプト内の {to} に展開される言語名。生成器の options.to が指定されている場合はそちらを優先します。",
        type: "string",
        default: DEFAULT_TRANSLATE_TO,
      },
      {
        key: "translatePrompt",
        label: "機械翻訳: プロンプト",
        description: "モデルへ渡す指示文。{to} は翻訳先の言語名に置換されます。変更すると生成済み結果に「変更あり」が付き、再生成できます。",
        type: "string",
        multiline: true,
        default: DEFAULT_TRANSLATE_PROMPT,
      },
      {
        key: "translateGlossary",
        label: "機械翻訳: 用語集を使用",
        description: "本文に用語集の語が含まれる場合、その訳語をプロンプトへ追加します。生成器の options.glossary がある場合はそちらを優先します。",
        type: "boolean",
        default: true,
      },
      {
        key: "translateToLanguage",
        label: "機械翻訳: 用語集の訳語言語",
        description: "用語集から訳語として渡す言語 ID（翻訳先言語）。空欄時は他言語の表記をすべて渡します。options.toLanguage がある場合はそちらを優先します。",
        type: "string",
      },
      {
        key: "translateGlossaryPrompt",
        label: "機械翻訳: 用語集の指示文",
        description: "用語一覧の前に挿入する指示文。変更すると用語を含む行の生成済み結果に「変更あり」が付きます。",
        type: "string",
        multiline: true,
        default: DEFAULT_TRANSLATE_GLOSSARY_PROMPT,
      },
      {
        key: "evaluateSource",
        label: "翻訳の評価: 比較元の原文言語",
        description: "原文として比較する言語 ID。空欄時は評価対象言語の基準言語（basedOn）の本文を使用します。",
        type: "string",
      },
      {
        key: "evaluatePrompt",
        label: "翻訳の評価: プロンプト",
        description: "判定基準の指示文。応答形式（OK / WARNING / NG と理由の JSON）の指示は末尾に自動付与されます。変更すると生成済み結果に「変更あり」が付きます。",
        type: "string",
        multiline: true,
        default: DEFAULT_EVALUATE_PROMPT,
      },
      {
        key: EFFORT_SETTING,
        label: "推論レベル（effort）",
        description:
          "機械翻訳・翻訳の評価で指定する reasoning_effort。「指定しない」の場合はリクエストに含めません。options.reasoningEffort がある場合はそちらを優先します。変更すると生成済み結果に「変更あり」が付きます。",
        type: "enum",
        options: EFFORT_OPTIONS,
        default: "default",
      },
    ],
    secrets: [
      {
        name: DEFAULT_API_KEY_SECRET,
        label: "LLM API キー",
        description:
          "リクエストヘッダーの Authorization: Bearer として送信されます（未設定時は省略）。options.apiKeySecret で名前を変更している場合はその名前で設定してください。",
      },
    ],
    generators: [createTranslateGenerator(setup.settings), createEvaluateGenerator(setup.settings)],
    columns: [
      { id: "llm.translation", kind: "generated", scope: "language", label: "機械翻訳", generator: TRANSLATE_ID },
      {
        id: "llm.evaluation",
        kind: "generated",
        scope: "language",
        label: "翻訳の評価",
        generator: EVALUATE_ID,
        type: {
          enum: [
            { value: "OK", label: "OK", color: "green" },
            { value: "WARNING", label: "WARNING", color: "amber" },
            { value: "NG", label: "NG", color: "red" },
          ],
        },
      },
    ],
  };
}

export default llmPlugin;
