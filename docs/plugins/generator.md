# 生成器を書く

生成器は、生成列（`kind: "generated"`）の値を出力する仕組みです。逆翻訳や機械翻訳のように、ほかの値から時間をかけて生成する処理に向いています。生成結果は共有 DB にキャッシュされ、入力が変わったセルには「変更あり」マークが表示されます（以前の生成結果はそのまま残ります）。

LLM による翻訳や訳文評価だけであれば、同梱の `llm.translate` と `llm.evaluate` を利用できます（[CONFIG.md の generators](../CONFIG.md#llm-で機械翻訳と翻訳の評価をする)）。結果を保存せず毎回算出する軽量な処理には、計算列を使用してください（[column.md](column.md#計算列)）。

配置場所や読み込みの確認手順は [PLUGINS.md の「作る手順」](../PLUGINS.md#作る手順)を参照してください。

## 実装する項目（Generator）

| 項目 | 必須 | 型 | 意味 |
| --- | --- | --- | --- |
| `id` | 必須 | `string` | 登録 ID。設定の `generators.<名前>` に指定する |
| `version` | 必須 | `string` | 結果が変わる修正を行ったときに更新する。キャッシュキーに含まれる |
| `cacheParams` | 必須 | `(options) => object` | 設定の `options` のうち、出力結果に影響する値（モデル、翻訳先、指示文など）を返す。キャッシュキーに含まれる。API キーなどの認証情報は含めない。対象がなければ `() => ({})` |
| `input` | 必須 | `(ctx) => GeneratorInput \| null` | 対象セルの入力データを返す。生成対象外のセルは `null` を返す |
| `run` | 必須 | `(inputs, ctx) => Promise<GeneratorOutput[]>` | 入力配列に対応する結果配列を返す |
| `batchSize` | 任意 | `number` | `run` へ 1 回に渡す入力件数の既定値。省略時は 10。実行時に利用者が変更できる（後述の「バッチサイズ」を参照） |
| `concurrency` | 任意 | `number` | 同時に実行する `run` の並列数。既定値は 1 |
| `retries` | 任意 | `number` | `run` が失敗したときのリトライ回数。既定値は 0 |
| `params` | 任意 | `(options) => GeneratorParamDef[]` | 実行のたびに変更できる値（プロンプト、モデルなど）の宣言。生成ダイアログに入力欄として表示される（[実行のたびに変えられる値](#実行のたびに変えられる値)） |
| `usesGlossary` | 任意 | `boolean` | `true` にすると、`input` の `ctx.glossary` に用語集が渡される（[用語集を使う](#用語集を使う)） |

## input

`input(ctx)` はセルごとに呼び出されます。`ctx`（`GeneratorCellContext`）の内容は次のとおりです。`input` には `ctx.host` は渡されません。

| 項目 | 内容 |
| --- | --- |
| `entry` | 行の情報（`key`、`resource`、`meta`） |
| `column` | 生成列の定義 |
| `language` | 言語ごとの列の場合、その言語の定義 |
| `row` | 同じ行のほかの値を参照するインターフェース。`row.text(言語 ID)` で本文、`row.get(列 ID, 言語 ID?)` で列の値を取得できる |
| `options` | 設定の `generators.<名前>.options` に記述された値 |
| `glossary` | 用語集（`usesGlossary: true` の生成器のみ） |

戻り値（`GeneratorInput`）は `{ text, language?, extra?, bulk? }` です。`bulk` を除く入力全体がキャッシュキーに含まれるため、出力結果に影響する値はすべてここに含めてください。

### まとめての生成で対象にしないセル（bulk）

入力オブジェクトに `bulk: false` を設定すると、そのセルは一括生成（対象範囲がリソース全体またはプロジェクト全体）の対象から除外されます。一方で、セルや行を個別に選択して実行する生成（このセルのみ、または選択した行）では通常どおり生成されます。「レビュー待ちの訳文だけを毎日一括生成し、ほかの訳文も手動で選べば生成できるようにする」といった運用に使えます。

- `null` を返したセルはどの範囲でも生成されません（本文が空のセルなど、生成できないセルに使います）。
- `bulk` は出力結果に影響しないため、キャッシュキーにも `run` へ渡す入力にも含まれません。個別に選択して生成した結果と一括生成の結果は同じキャッシュキーになります。
- 生成ダイアログと CLI の `generate --dry-run` では、対象外になったセル（`null` を返したセルと、一括生成で `bulk: false` となったセル）の件数が「対象外」として表示されます。

`input` は生成を実行するときだけでなく、表を描画するときにも呼び出されます（キャッシュ済みの結果が最新か古いかを現在の入力から判定するためです）。次の点に注意して実装してください。

- 同期関数として実装し、軽量な処理にとどめる。
- 同じ行の値に対して常に同じ入力を返す。現在時刻や乱数を含めるとキャッシュキーが毎回変わり、生成済みの結果が最新と判定されなくなります。

## run

`run(inputs, ctx)` に渡される `ctx`（`GeneratorRunContext`）には、`options`、`secrets`、`host`、`signal`（中断シグナル）が含まれます。

- 結果（`{ value, comment?, meta? }`）の配列を、入力と同じ順序かつ同じ要素数で返します。要素数が一致しない場合、そのバッチは失敗になります。
- `value` には文字列を指定します。
- `comment`（任意の文字列）は値に添える補足説明（判定の理由など）です。値と一緒にキャッシュされ、表のセル内で値の横に表示されます。
- 入力が完全に同じセルは 1 つに重複排除され、`run` には 1 回だけ渡されます。
- 例外を投げるとそのバッチは失敗扱いになり、`retries` で指定した回数までリトライされます。
- 外部 API を呼び出すときは `ctx.host.fetch` を使用し、`ctx.signal` を渡して中断できるようにします。API キーなどは `ctx.secrets.get(...)` から取得してください。

### 生成し直す

同じ入力に対する結果がキャッシュにあるセルは、通常は再実行されません（`run` には渡されません）。利用者が「キャッシュ済みのセルも再生成する」を選択した場合（画面の生成ダイアログ、CLI の `generate --force`、サービス層の `generate` の `force` オプション）、キャッシュ済みのセルも `run` に渡され、返された結果で既存のキャッシュが上書きされます。生成器側で特別な処理を書く必要はありません。

### 実行のたびに変えられる値

`params(options)` を実装すると、利用者が実行のたびに変更できるパラメータを宣言できます。宣言の形式は[プラグイン設定の項目](settings.md)と同じです（`key`、`label`、`description`、`type`、`options`、`multiline`、`default`）。

```ts
params: (options) => [
  { key: "prompt", label: "プロンプト", type: "string", multiline: true, default: promptOf(options) },
  { key: "glossary", label: "用語集の訳語をプロンプトに渡す", type: "boolean", default: true },
],
```

- 生成ダイアログに「今回の実行のみの設定」として、宣言した項目の入力欄が表示されます。初期値には `default` が入ります。変更しなかったときに使われる値（現在の設定値）を `default` に指定してください。
- 利用者が変更した値は、設定の `options` に同じキーで上書きマージされて `cacheParams`、`input`、`run` に渡されます。生成器側では常に `options` から値を参照すれば、設定ファイル上の値と今回の実行のみの設定の両方に対応できます。結果に影響する値は `cacheParams` または入力に含めてください（今回の実行のみの設定で生成した結果は、設定ファイルの値での結果とは別のキャッシュキーで保存されます）。
- プラグイン設定（`settings.get`）を既定値としている項目を実行のたびに変更できるようにする場合は、`options` のキーを優先して読み、未指定のときにプラグイン設定を参照します。`options` の既存キーと意味が衝突しないキー名を選んでください。
- 接続先 URL のように利用者に変更させてはいけない値は宣言しないでください。宣言していないキーを `overrides` に渡すと、サービス層が `invalid` エラーで拒否します。モデルを選択させたい場合は、設定に列挙した候補のみを選択肢（`type: "enum"`）として公開します（同梱の `llm.translate` では、設定の `options.models` が定義されている場合のみモデルを選択できるようにしています）。
- 今回の実行のみの設定で生成したセルは、本文と設定が変化しない間は「最新」として表示されます。
- CLI では `generate --param キー=値`、サービス層では `generate` の `overrides` で指定します。宣言された項目は `generate` の `dryRun` 結果の `params` に含まれます。
- 宣言の形式に誤りがある場合は警告が出力され、宣言がないものとして扱われます（生成自体は実行できます）。

### バッチサイズ

`run` に 1 回で渡す入力の件数は実行時に変更できます。画面の生成ダイアログの「バッチサイズ（1 回のリクエスト件数）」、一括アクションの「バッチサイズ（1 回のリクエスト行数）」、CLI の `generate --batch-size`、サービス層の `generate` の `batchSize` で指定します。指定がない場合は生成器の `batchSize`（未設定なら 10）が使われます。

- `run` は渡される入力件数がいくつであっても動作するように実装します（1 件の場合も既定値より多い場合もあります。上限は 1000 件です）。
- 外部 API へ複数の入力を 1 回のリクエストで送信する生成器では、`inputs` 全体を 1 回のリクエストで送ります。1 件ずつ送信したいスタジオではバッチサイズを 1 に設定します。
- 同梱の `llm.translate` と `llm.evaluate` は既定値を 1（1 件ずつ）にしています。

### 選択式の生成列

生成列に `type: { enum: [...] }` を指定すると、生成された値を選択肢の色と表示名で表示できます（品質評価の判定のように、決まった値のいずれかを返す生成器に向いています）。条件式でも選択式の列と同様に値や表示名で比較でき、大小関係は選択肢の定義順に従います。同梱の `llm.evaluation` 列がこの形式を採用しています。

### 用語集を使う

`usesGlossary: true` を設定すると、`input` の `ctx.glossary` に用語集（[GLOSSARY.md](../GLOSSARY.md)）が渡されます。機械翻訳の生成器で、本文中に登場する用語とその訳語を API に渡す用途で使います。生成結果は利用者間で共有されるため、Web モードでも役割の `resources` で非表示になっているリソースの用語を含む用語集が渡されます（誰が閲覧・生成しても同じ入力になるようにするためです）。

- 結果に影響する用語（本文に登場する用語とその訳語）は、`input` の戻り値（`extra` など）に含めてください。入力全体がキャッシュキーになるため、用語の訳語が変わった行は自動的に「変更あり」になります。
- 本文に用語が含まれない場合は入力に余計な項目を追加しないようにすると、用語集を導入する前のキャッシュ結果をそのまま活かせます。
- 用語集を構築するにはすべてのリソースを読み込む必要があるため、用語集を使わない生成器には `usesGlossary: true` を指定しないでください。

```ts
input({ language, row, glossary }) {
  if (!language) return null;
  const text = row.text(language.id);
  if (!text) return null;
  // 本文に出てくる用語の、英語（en）の表記
  const terms = (glossary?.find(text, language.id) ?? []).flatMap((m) => (m.term.text.en ? [[m.term.text[language.id], m.term.text.en]] : []));
  return terms.length > 0 ? { text, language: language.id, extra: { terms } } : { text, language: language.id };
},
```

この構造の生成器（用語を入力に含める実装）について、用語集が渡されること、用語のない行の入力が変わらないこと、訳語の変更で「変更あり」になることをサービス層のテスト（`packages/server/src/glossary.test.ts`）で確認しています。上のコードそのものは直接実行していません。同梱の `llm.translate`（`packages/plugin-llm/src/translate.ts`）も同じ構造で実装されています。

## 例

逆翻訳の代わりに本文を逆順にするだけの生成器です。外部 API を使わずに生成器の動作を確認できます。

`loc-studio-plugins/reverse-generator.ts`:

```ts
import { definePlugin } from "@loc-studio/sdk";

// 逆翻訳の代わりに、本文を逆順にするだけの生成器（形を確かめるための例）。
export default definePlugin({
  name: "mystudio-reverse",
  generators: [
    {
      id: "mystudio.reverse",
      version: "1", // 結果が変わる修正をしたら上げる
      cacheParams: () => ({}), // 結果に影響する options があればここで返す（接続キーは入れない）
      input({ language, row }) {
        if (!language) return null;
        const text = row.text(language.id);
        return text ? { text, language: language.id } : null;
      },
      async run(inputs) {
        return inputs.map((i) => ({ value: Array.from(i.text).reverse().join("") }));
      },
    },
  ],
});
```

## 設定

設定は 2 か所に行います。`generators` で生成器に名前を付け、`columns` に生成列を追加して、その名前を `generator` に指定します。

```json
"generators": { "rev": "mystudio.reverse" },
"columns": [
  { "use": "builtin.key", "id": "key" },
  { "use": "builtin.text", "id": "text" },
  { "id": "reverse", "kind": "generated", "scope": "language", "label": "逆順", "languages": ["ko"], "generator": "rev" }
]
```

ここでは 3 つの名前を使い分けます。

| 名前 | 例 | 使用箇所 |
| --- | --- | --- |
| 生成器の登録 ID | `mystudio.reverse` | `generators` の値（`use`） |
| 生成器の名前 | `rev` | 生成列の `generator` |
| 生成列の ID | `reverse` | CLI の `generate <列 ID>`、セル ID（`reverse@ko`） |

`options` を渡す場合は `"generators": { "rev": { "use": "mystudio.reverse", "options": { ... } } }` のように記述します。

## 確かめ方

`generate` コマンドの引数には生成列の ID（`reverse`）を指定します。生成器の名前（`rev`）や登録 ID ではありません。`--dry-run` を付けると生成器を実行せずに件数だけを確認できます。

```sh
node apps/cli/dist/index.js generate reverse --project <プロジェクト> --dry-run
node apps/cli/dist/index.js generate reverse --project <プロジェクト> --resources "**/ui.csv"
node apps/cli/dist/index.js generate reverse --project <プロジェクト> --resources "**/ui.csv" --json
```

サンプルプロジェクトのコピー（`ui.csv` に 2 行を追加した状態）では、順に次の出力が得られました。3 回目は 2 回目の結果がキャッシュされているため生成件数は 0 件になります。

```
reverse（ドライラン）: 全体 13 / キャッシュ済み 0 / 実行する分 13
reverse: 全体 6 / キャッシュ済み 0 / 生成 6 / 失敗 0
{
  "columnId": "reverse",
  "total": 6,
  "cached": 6,
  "generated": 0,
  "failed": 0,
  "errors": []
}
```

生成後、サービス層の `rows` ではセル `reverse@ko` が `generated: "fresh"` で返り、`UI_OK` の韓国語 `확인` に対する値は逆順の `인확` になっていました。なお、`generate` を実行するとプロジェクトフォルダに `.loc-studio/`（共有 DB）が作成されます。

## 参考になる実装

- `packages/plugin-llm`: 同梱の `llm.translate`（機械翻訳）と `llm.evaluate`（翻訳評価）。OpenAI 互換 API を呼び出し、`cacheParams` にモデルやプロンプトを含めています。複数入力を 1 回のリクエストにまとめる処理、値に補足説明（`comment`）を添える処理、プラグイン設定（プロンプト）を参照する処理の参考になります
- 同梱 LLM プラグインの設計と処理の流れ: [bundled-plugins/llm/design.md](../bundled-plugins/llm/design.md)、[bundled-plugins/llm/implementation.md](../bundled-plugins/llm/implementation.md)
