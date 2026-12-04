# @loc-studio/plugin-llm の実装

`packages/plugin-llm` のコードを変更する人に向けて、ファイル構成、処理の流れ、テスト、変更時に揃えるものをまとめます。守っている決まりは [design.md](design.md) を、生成器の拡張ポイントそのものの説明は [plugins/generator.md](../../plugins/generator.md) を参照してください。

## パッケージ

| 項目 | 内容 |
| --- | --- |
| 場所 | `packages/plugin-llm` |
| パッケージ名 | `@loc-studio/plugin-llm` |
| 依存 | `@loc-studio/sdk`（型のみ） |
| エクスポート | `llmPlugin`（`Plugin` を返す関数。デフォルトエクスポートも同じ）、`LLM_PLUGIN_NAME`、各ファイルの関数と定数 |
| ビルド | ルートの `npm run build`（`tsc -b`）。出力は `packages/plugin-llm/dist` |

HTTP クライアントのパッケージは使用していません。リクエストはホストの `fetch`（`ctx.host.fetch`）で送信します。

## ファイルの構成

| ファイル | 内容 | テスト |
| --- | --- | --- |
| `src/index.ts` | `llmPlugin`。プラグイン設定の宣言、秘密情報の宣言（API キー）、生成器 2 つ、列 2 つ | `translate.test.ts` の「plugin」 |
| `src/chat.ts` | `chat/completions` の呼び出しと応答の読み取り。2 つの生成器が共通で使う | `translate.test.ts`、`evaluate.test.ts` |
| `src/translate.ts` | 生成器 `llm.translate`（`createTranslateGenerator`）と既定のプロンプト | `translate.test.ts` |
| `src/evaluate.ts` | 生成器 `llm.evaluate`（`createEvaluateGenerator`）、既定のプロンプト、判定の値 | `evaluate.test.ts` |
| `src/testing.ts` | テスト用のヘルパー。`index.ts` からはエクスポートせず、ビルド対象からも除外している（`tsconfig.json` の `exclude`） | |

## プラグインの組み立て（index.ts）

`llmPlugin` は `Plugin` オブジェクトではなく、`Plugin` を返す関数です。プラグイン設定の値を読み取るオブジェクト（`setup.settings`）を受け取るためです。この関数は、プロジェクトを開く（再読み込みする）たびに呼ばれます。

```ts
export function llmPlugin(setup: PluginSetupContext): Plugin {
  return {
    name: LLM_PLUGIN_NAME, // "@loc-studio/plugin-llm"
    version: "0.2.0",
    settings: [ /* translateTo, translatePrompt, translateGlossary, translateToLanguage, translateGlossaryPrompt, evaluateSource, evaluatePrompt, reasoningEffort */ ],
    generators: [createTranslateGenerator(setup.settings), createEvaluateGenerator(setup.settings)],
    columns: [ /* llm.translation, llm.evaluation */ ],
  };
}
```

`setup.settings.get(key)` は、関数の中（プラグインの組み立て中）では呼び出せません。生成器はこのオブジェクトを保持しておき、`cacheParams`、`input`、`run` が呼ばれた時点で値を読みます。そのため、設定画面で値を保存すると、次の呼び出しから新しい値が使われます。

プラグインを登録するのは、サービス層（`packages/server/src/workspace.ts`）と CLI（`apps/cli/src/commands.ts`）です。どちらも `openProject` の `builtins` に、`builtinPlugin` に続けて `llmPlugin` を渡します。画面の本番ビルドでは、`apps/web/next.config.mjs` のサーバー側パッケージの一覧にも、このパッケージ名が含まれています。

## chat.ts

| 関数 | 機能 |
| --- | --- |
| `textOption(value)` | 空でない文字列（空白のみでない）ならその値を返す。それ以外は `undefined` |
| `resolveChatOptions(id, options, settings?)` | 接続に使う options（`endpoint`、`model`、`apiKeySecret`、`temperature`、`timeoutMs`）を読み込む。`endpoint` と `model` がなければ、対処方法を記した例外を投げる。`settings` を渡すと、推論レベル（`effortOf`）も読み込む |
| `effortOf(options, settings)` | 推論レベル。`options` の `reasoningEffort`、なければプラグイン設定の値。`low` / `medium` / `high` のいずれでもなければ `undefined`（未指定） |
| `chatParams(options, settings)` | 実行ごとに変更できる値（`Generator.params`）のうち、モデル（`options` の `models` がある場合のみ）と推論レベルの宣言 |
| `chat(id, opts, messages, ctx)` | リクエストを 1 回送信し、`choices[0].message.content`（前後の空白を除いたもの）と、結果に記録する情報（応答の `model` と `usage`）を返す |
| `parseJsonReply(id, content)` | モデルの応答から JSON を読み取る。コードフェンスと前後の文章は除く |
| `itemsById(id, reply, count)` | まとめて送った応答を、`id`（1 から `count`）順の配列にする。配列でない、`id` が不足している、同じ `id` が 2 回ある場合は例外を投げる |

`chat` の処理の流れは次のとおりです。

1. URL を作成する（`endpoint` の末尾の `/` を除き、`/chat/completions` を付ける）。
2. 中断シグナルを作成する。タイムアウトのシグナル（`AbortSignal.timeout`）と呼び出し側のシグナル（`ctx.signal`。あれば）を `AbortSignal.any` で 1 つにまとめる。
3. 秘密情報（`ctx.secrets.get(opts.apiKeySecret)`）があれば `Authorization: Bearer …` を付ける。
4. `ctx.host.fetch` で POST する。ボディは `{ model, temperature, messages }`。推論レベルを指定した場合は `reasoning_effort` を追加する。
5. 失敗を原因ごとの例外にする。呼び出し側が中断していれば、元の例外をそのまま投げる。タイムアウトなら「… が 60000ms 以内に応答しませんでした。」（数値は `timeoutMs`）、それ以外は「… への接続に失敗しました: 理由」。
6. 応答が 2xx でなければ、ステータスと本文の先頭 300 文字（`BODY_PREVIEW_LENGTH`）を含む例外を投げる。JSON でない応答、`content` のない応答も例外にする。

例外のメッセージは、いずれも生成器の ID で始めます。サービス層はこのメッセージをジョブのエラーとして利用者に表示します。

## translate.ts

`createTranslateGenerator(settings)` が返す生成器は、次の値を持ちます。

| 項目 | 値 |
| --- | --- |
| `id` | `llm.translate`（`TRANSLATE_ID`） |
| `version` | `"1"` |
| `batchSize` / `concurrency` / `retries` | `1` / `2` / `2` |
| `usesGlossary` | `true`（`input` で用語集を受け取る） |

- `resolve(options)` が翻訳先とプロンプトを決定します。優先順は、生成器の `options`、プラグイン設定、既定の定数（`DEFAULT_TRANSLATE_TO`、`DEFAULT_TRANSLATE_PROMPT`）です。
- `systemPrompt(r, batch, glossary, ctx)` がモデルに送信する指示を組み立てます。プロンプトの `{to}` をすべて翻訳先に置換し、`instructions` と、まとめて送る場合の形式の指示（`BATCH_FORMAT`）を改行で連結します。
- `cacheParams(options)` は、`endpoint`、`model`、翻訳先、`instructions`、`temperature` を返します。プロンプトは既定と異なる場合のみ含めます。
- `input(ctx)` は `ctx.row.text(言語 ID)` で本文を読み、空でなければ `{ text, language }` を返します。用語集を使用する設定で `ctx.glossary` がある場合は、`glossaryItems` が本文中の用語（`ctx.glossary.find`）を `TranslateGlossaryItem` に変換し、1 つ以上あれば `extra.glossary` に入れます。用語集の指示文が既定（`DEFAULT_TRANSLATE_GLOSSARY_PROMPT`）と異なる場合は、`extra.glossaryPrompt` にも入れます。
- `run` は `glossaryOf(inputs)` で入力の用語を重複なく集め、`systemPrompt` が `instructions` のあとに用語集の指示文と用語の一覧を追加します。言語 ID は `ctx.host.project.languages` の表示名に置き換えます（取得できなければ ID のまま）。
- `run(inputs, ctx)` は、1 件の場合は本文をそのまま送信し、応答を結果にします。2 件以上の場合は `[{ id, text }]` の JSON を送信し、`parseJsonReply` と `itemsById` で読み取って、各要素の `translation` を結果にします。結果の `meta` には応答の `model` と `usage` を入れ、まとめて送った場合は件数（`batch`）も入れます。

## evaluate.ts

`createEvaluateGenerator(settings)` が返す生成器の `id` は `llm.evaluate`（`EVALUATE_ID`）で、`version`、`batchSize`、`concurrency`、`retries` は `llm.translate` と同じです。

- `sourceOf(ctx)` が比較する原文の言語を決定します。優先順は、生成器の `options.source`、プラグイン設定の `evaluateSource`、そのセルの言語の `basedOn` です。
- `input(ctx)` は訳文と原文を読み、`{ text: 訳文, language, extra: { source: 原文, sourceLanguage } }` を返します。原文を `extra` に入れているため、サービス層が作成するキャッシュキーと入力の版にも原文が含まれます。
- `cacheParams(options)` は、`endpoint`、`model`、プロンプト、`instructions`、`temperature` を返します。`llm.translate` と異なり、プロンプトは常に含めます。
- `systemPrompt(r, batch)` は、プロンプト、`instructions`、応答形式の指示（1 件の場合は `SINGLE_FORMAT`、まとめて送る場合は `BATCH_FORMAT`）を連結します。
- `toOutput(item, meta, where)` が応答の 1 件を結果に変換します。`verdict` を大文字に揃え、`VERDICTS`（`OK`、`WARNING`、`NG`）に含まれなければ例外を投げます。`reason` が空でなければ、結果の `comment` に入れます。
- `run(inputs, ctx)` は、1 件の場合は `{ source, translation }` を、2 件以上の場合は `[{ id, source, translation }]` を送信します。

判定の値（`VERDICTS`）と `index.ts` の列 `llm.evaluation` の選択肢の値は、同じ 3 つを別々に定義しています。一方を変更する場合は、もう一方も変更します。

## サービス層とのつながり

生成器を呼び出すのは、サービス層の `packages/server/src/generate.ts` です。このプラグインを変更する際に前提としている動作は次のとおりです。

- キャッシュキーは、生成器の `id`、`version`、`cacheParams(options)` の戻り値、`input` の戻り値から作成されます。セルごとに、最後に使ったキーと入力のハッシュを記録します。「変更あり」の判定にはキーを使います。現在のキーの結果がキャッシュになく、記録したキーの結果が残っているセルが「変更あり」です（入力のハッシュは記録するだけで、判定には使いません）。
- 同じ入力のセルは 1 つにまとめられ、`run` には 1 回だけ渡されます。
- `run` に 1 回で渡される件数は、実行時に指定されたバッチサイズで、指定がなければ生成器の `batchSize` です。
- `run` が例外を投げるか、入力と件数の合わない配列を返すと、そのバッチを `retries` の回数までリトライします。それでも失敗すると、「生成器 "llm.translate" が失敗しました（3 回試行）: …」として最後の例外のメッセージを記録します。
- 結果の `value` が文字列でなければ失敗になります。`comment` と `meta` は結果と一緒に保存されます。

## テスト

```sh
npx vitest run packages/plugin-llm                 # 生成器の単体のテスト
npx vitest run packages/server/src/llm.test.ts     # サービス層を通したテスト
```

- 単体テスト（`translate.test.ts`、`evaluate.test.ts`）は、外部の HTTP（`host.fetch`）だけを差し替え、生成器は本物を動かします。ヘルパーは `src/testing.ts` にあります（`makeCtx` が `fetch` の呼び出しを記録し、`settingsOf` がプラグイン設定の値を、`cellOf` が `input` に渡す値を作成します）。
- サービス層のテスト（`packages/server/src/llm.test.ts`）は、手元で起動した OpenAI 互換のサーバーを相手に、生成、キャッシュ、「変更あり」、条件に一致する行だけの生成、バッチサイズ、プラグイン設定を確認します。
- 画面の操作は、`npm run check:browser`（`apps/web/scripts/browser-check.mjs`）が同様に手元のサーバーを相手に確認します。
- ミューテーションの一覧は `scripts/mutations/llm-and-batch.mjs` です。このパッケージの 3 つのファイルと、サービス層、CLI、画面のうち、生成とバッチサイズに関わる条件が含まれています。

2026-11-18 に、Windows 11（Node.js 26.5.1）で `npx vitest run packages/plugin-llm` を実行し、2 ファイルの 38 件が通りました。サービス層のテスト、`check:browser`、ミューテーションの確認は、この文書のためには実行していません。実際の LLM の API に接続するテストはありません。

## 変えるときに揃えるもの

- **プロンプトの既定や応答形式の指示を変更する。** 生成器の `version` を上げるかどうかを決めます。`llm.evaluate` はプロンプトが `cacheParams` に含まれるため、既定を変更すると、既定のまま使っているプロジェクトの結果が「変更あり」になります。`llm.translate` は既定のプロンプトをキャッシュキーに含めていないため、既定を変更しても「変更あり」にはなりません。再生成させたい場合は `version` を上げます。応答形式の指示（`BATCH_FORMAT` など）はキャッシュキーに含まれないため、結果が変わる変更であれば `version` を上げます。
- **実行ごとに変更できる値を追加する。** 生成器の `params` の宣言に追加し、キーを `options` と同じにします（変更した値は `options` に上書きマージされて渡されるため、`options` を先に、プラグイン設定をあとに読みます）。結果が変わる値は `cacheParams` か入力に含めます。実行する人に変更させるわけにはいかない値（接続先）は宣言しません。期待する宣言を直接記述したテスト（`translate.test.ts` の「実行のたびに変えられる値と、推論の強さ」）と、[settings.md](settings.md#この実行だけ変えられる値) の表を更新します。
- **options を追加する。** 結果が変わる値であれば `cacheParams` に含め、API キーのように結果を変えない値は含めません。[settings.md](settings.md) と [CONFIG.md の接続先の表](../../CONFIG.md#接続先generators-の-options)を更新します。外部の接続先を決める値は、プラグイン設定ではなく生成器の `options` に置きます。
- **秘密情報の名前や説明を変更する。** `index.ts` の `secrets` の宣言（設定画面の「秘密情報」に表示される名前と説明）と、`chat.ts` の既定の名前 `DEFAULT_API_KEY_SECRET` は同じ定数を使っています。表示名と説明を変更したら、期待する一覧を直接記述したテスト（`packages/server/src/project-local.test.ts` の「秘密情報の一覧」）と、[guide.md](guide.md)、[settings.md](settings.md) を更新します。
- **プラグイン設定の項目を追加する。** `index.ts` の `settings` に宣言を追加し、生成器の中で `settings.get` で読みます。[settings.md](settings.md) の表と、期待する宣言を直接記述したテスト（`translate.test.ts` の「生成器 2 つ、列 2 つ、設定 8 つを公開する」）を更新します。
- **判定の値を変更する。** `VERDICTS` と列 `llm.evaluation` の選択肢の両方を変更します。判定の値は、生成済みの結果として共有 DB に残り、条件式（`mtCheck@ko = NG` など）にも記述されています。変更する場合は、[ARCHITECTURE.md の 8 章](../../ARCHITECTURE.md#8-決め打ちにしているもの)の表も更新します。
- **既定（バッチサイズ、同時送信数、リトライ回数）を変更する。** 期待値を直接記述したテスト（「既定は 1 件ずつ送る（バッチサイズ 1、並列 2、やり直し 2 回）」）と、ARCHITECTURE.md の 8 章の表、CLI の使い方の説明（`apps/cli/src/args.ts`）を更新します。
- **依存を追加する。** サービス層に含まれるパッケージのため、配布物に含まれることを確認します（`npm run build:web` のあと `npm run smoke:web`。[AGENTS.md](../../../AGENTS.md#新しいプロジェクトの作成と配布物に入る依存を変えるとき)）。
- **振る舞いを追加したら、ミューテーションも追加する。** `scripts/mutations/llm-and-batch.mjs` に、その振る舞いを決めている条件のミューテーションを追加します。実装を変更して `from` の文字列が一致しなくなった場合は、一覧の側を修正します。

## この文書を書いたときに確かめたこと

ファイル構成、関数名、処理の流れは、2026-11-18 時点のソースを読んで記載しました。コードを実行して確認したのは、[guide.md の「確かめた範囲」](guide.md#確かめた範囲)と上記のテストの実行です。
