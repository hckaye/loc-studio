# 生成器を書く

生成器は、生成列（`kind: "generated"`）の値を作ります。逆翻訳や機械翻訳のように、ほかの値から作る、時間のかかる値に使います。結果は共有 DB にキャッシュされ、入力が変わったセルには「変更あり」の印が出ます（前の結果は、そのまま残ります）。

LLM で翻訳する、訳文を評価するだけなら、同梱の `llm.translate` と `llm.evaluate` が使えます（[CONFIG.md の generators](../CONFIG.md#llm-で機械翻訳と翻訳の評価をする)）。値を保存せずに毎回計算する軽い処理は、計算列に向いています（[column.md](column.md#計算列)）。

置き場所と読み込みの確かめ方は [PLUGINS.md の「作る手順」](../PLUGINS.md#作る手順)にあります。

## 実装する項目（Generator）

| 項目 | 必須 | 型 | 意味 |
| --- | --- | --- | --- |
| `id` | 必須 | `string` | 登録 ID。設定の `generators.<名前>` に書く |
| `version` | 必須 | `string` | 結果が変わる修正をしたら上げる。キャッシュの鍵に入る |
| `cacheParams` | 必須 | `(options) => object` | 設定の `options` のうち、結果に影響する値（モデル、訳し先、指示文など）を返す。キャッシュの鍵に入る。接続キーは含めない。なければ `() => ({})` |
| `input` | 必須 | `(ctx) => GeneratorInput \| null` | そのセルの入力を返す。生成しないセルは `null` |
| `run` | 必須 | `(inputs, ctx) => Promise<GeneratorOutput[]>` | 入力の配列に対する結果の配列を返す |
| `batchSize` | 任意 | `number` | `run` に 1 回で渡す入力の数の既定。省略時は 10。実行のときに、利用者が変えられる（下の「バッチサイズ」） |
| `concurrency` | 任意 | `number` | 同時に走らせる `run` の数。既定 1 |
| `retries` | 任意 | `number` | `run` が失敗したときに、やり直す回数。既定 0 |
| `params` | 任意 | `(options) => GeneratorParamDef[]` | 実行のたびに変えられる値（プロンプト、モデルなど）の宣言。生成を確かめる画面に、入力欄として出る（[実行のたびに変えられる値](#実行のたびに変えられる値)） |
| `usesGlossary` | 任意 | `boolean` | `true` なら、`input` の `ctx.glossary` に用語集が渡る（[用語集を使う](#用語集を使う)） |

## input

`input(ctx)` は、セルごとに呼ばれます。`ctx`（`GeneratorCellContext`）は次のとおりです。`input` には `ctx.host` が渡されません。

| 項目 | 内容 |
| --- | --- |
| `entry` | 行の情報（`key`、`resource`、`meta`） |
| `column` | 生成列の定義 |
| `language` | 言語ごとの列では、その言語の定義 |
| `row` | 同じ行のほかの値を読む。`row.text(言語 ID)` で本文、`row.get(列 ID, 言語 ID?)` で列の値 |
| `options` | 設定の `generators.<名前>.options` に書いた値 |
| `glossary` | 用語集（`usesGlossary: true` の生成器だけ） |

戻り値（`GeneratorInput`）は `{ text, language?, extra?, bulk? }` です。`bulk` を除いた入力の全体がキャッシュの鍵に入るので、結果に影響する値は、すべてここに入れます。

### まとめての生成で対象にしないセル（bulk）

入力に `bulk: false` を付けると、そのセルは、まとめての生成（範囲が、リソース全体かプロジェクト全体）では生成されません。セルや行を選んでの生成（範囲が、このセルか選択した行）では、生成されます。「レビュー待ちの訳文だけを、毎日まとめて生成する。ほかの訳文も、選べば生成できる」のような決まりに使います。

- `null` を返したセルは、どの範囲でも生成されません（本文が空のセルなど、生成のしようがないセルに使います）。
- `bulk` は、結果に影響しないので、キャッシュの鍵にも、`run` に渡す入力にも入りません。選んで生成した結果と、まとめての生成の結果は、同じ鍵になります。
- 生成を確かめる画面と、コマンドラインの `generate --dry-run` は、対象にならなかったセル（`null` のセルと、まとめての生成での `bulk: false` のセル）の数を「対象外」として出します。

`input` は、生成を実行するときだけでなく、表を表示するときにも呼ばれます（セルの結果が新しいか古いかを、いまの入力から判定するためです）。次のようにします。

- 同期の関数にして、軽い処理にとどめる。
- 同じ行の値に対して、いつも同じ入力を返す。現在時刻や乱数を入れると、キャッシュの鍵が呼ぶたびに変わり、生成済みの結果が新しいと判定されなくなります。

## run

`run(inputs, ctx)` の `ctx`（`GeneratorRunContext`）は、`options`、`secrets`、`host`、`signal`（中断の合図）です。

- 結果（`{ value, comment?, meta? }`）の配列を、入力と同じ順、同じ数で返します。数が合わないと、そのバッチは失敗になります。
- `value` は文字列にします。
- `comment`（任意の文字列）は、値に添える説明です（判定の理由など）。値と一緒にキャッシュされ、表のセルで値の横に出ます。
- 入力が同じセルは、1 つにまとめて 1 回だけ渡されます。
- 例外を投げると、そのバッチが失敗になります（`retries` の回数までやり直します）。
- 外部の API を呼ぶときは `ctx.host.fetch` を使い、`ctx.signal` を渡して中断できるようにします。接続キーは `ctx.secrets.get(...)` で読みます。

### 生成し直す

同じ入力の結果がキャッシュにあるセルは、ふつうは実行されません（`run` に渡りません）。生成を実行する人が「キャッシュ済みのセルも、生成し直す」を選ぶと（画面の生成の確認、コマンドラインの `generate --force`、サービス層の `generate` の `force`）、そのセルの入力も `run` に渡り、返した結果が、前の結果を置き換えます。生成器の側で、することはありません。

### 実行のたびに変えられる値

`params(options)` で、実行する人がその実行だけ変えられる値を宣言できます。宣言の形は、[プラグインの設定の項目](settings.md)と同じです（`key`、`label`、`description`、`type`、`options`、`multiline`、`default`）。

```ts
params: (options) => [
  { key: "prompt", label: "プロンプト", type: "string", multiline: true, default: promptOf(options) },
  { key: "glossary", label: "用語集の訳語をプロンプトに渡す", type: "boolean", default: true },
],
```

- 生成を確かめる画面に、「この実行だけの設定」として、宣言した項目の入力欄が出ます。初めに入っているのは `default` です。変えなかったときに使う値（いまの設定の値）を、`default` に入れます。
- 実行する人が変えた値は、設定の `options` に同じキーで重なって、`cacheParams`、`input`、`run` に渡ります。生成器は、いつも `options` から値を読めば、設定の値と、その実行だけの値の両方に対応できます。結果が変わる値は、`cacheParams` か入力に入れます（その実行だけの値での結果は、設定の値での結果とは別の鍵でキャッシュされます）。
- プラグインの設定の値（`settings.get`）を既定にしている値を、実行のたびに変えられるようにするときは、`options` のキーを先に、プラグインの設定をあとに読みます。`options` のほかのキーと意味が重なるときは、重ならないキーにします。
- 接続先のように、実行する人に変えさせてはいけない値は、宣言しません。宣言していないキーを `overrides` に渡すと、サービス層が `invalid` で断ります。モデルを選ばせるときは、設定に並べた候補だけを選択肢（`type: "enum"`）にします（同梱の `llm.translate` は、設定の `options` の `models` があるときだけ、モデルを選べるようにしています）。
- その実行だけの値で生成したセルは、本文と設定が変わらないあいだ、「最新」として出ます。
- コマンドラインでは `generate --param キー=値`、サービス層では `generate` の `overrides` で渡します。宣言は、`generate` の `dryRun` の結果の `params` に入ります。
- 宣言の形が誤っていると、警告を出して、宣言がないものとして扱います（生成はできます）。

### バッチサイズ

`run` に 1 回で渡す入力の数は、生成を実行する人が変えられます。画面の生成の確認の「まとめて送る件数」、一括アクションの「まとめて送る行数」、コマンドラインの `generate --batch-size`、サービス層の `generate` の `batchSize` です。指定がなければ、生成器の `batchSize`（なければ 10）を使います。

- `run` は、渡された入力の数がいくつでも動くように書きます（1 件のときも、既定より多いときもあります。上限は 1000 件です）。
- 外部の API に、複数の入力を 1 回の要求で送る生成器は、`inputs` の全体を 1 回で送ります。1 件ずつ送りたいスタジオは、バッチサイズを 1 にします。
- 同梱の `llm.translate` と `llm.evaluate` は、既定を 1（1 件ずつ）にしています。

### 選択式の生成列

生成列に `type: { enum: [...] }` を書くと、値を選択肢の色と表示名で出せます（判定のように、決まった値のどれかを返す生成器に使います）。条件式では、選択式の列と同じく、値か表示名で比べられ、大小は選択肢の並び順です。同梱の `llm.evaluation` の列が、この形です。

### 用語集を使う

`usesGlossary: true` を書くと、`input` の `ctx.glossary` に用語集（[GLOSSARY.md](../GLOSSARY.md)）が渡ります。機械翻訳の生成器で、本文に出てくる用語と訳語を API に渡すときに使います。生成結果は利用者をまたいで共有するので、Web モードでも、役割の `resources` で見えないリソースの用語を含む用語集が渡ります（どの利用者が見ても、生成しても、同じ入力になります）。

- 結果に影響する用語（本文に出てくる用語と、その訳語）は、`input` の戻り値（`extra` など）に入れます。入力がキャッシュの鍵になるので、訳語が変わった行の結果は「変更あり」になります。
- 本文に用語がないときは、入力に何も足さないようにします。用語集を使う前に作った結果を、そのまま使えます。
- 用語集を作るには、すべてのリソースを読みます。用語集を使わない生成器には書きません。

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

この形の生成器（用語を入力に入れるもの）で、用語集が渡ること、用語のない行の入力が変わらないこと、訳語が変わると「変更あり」になることを、サービス層のテスト（`packages/server/src/glossary.test.ts`）で確かめています。上のコードそのものは、動かしていません。同梱の `llm.translate` の実装（`packages/plugin-llm/src/translate.ts`）も、同じ形です。

## 例

逆翻訳の代わりに、本文を逆順にするだけの生成器です。外部の API を使わずに、生成器の形を確かめられます。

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

設定は 2 か所です。`generators` で生成器に名前を付け、`columns` に生成列を足して、その名前を `generator` に書きます。

```json
"generators": { "rev": "mystudio.reverse" },
"columns": [
  { "use": "builtin.key", "id": "key" },
  { "use": "builtin.text", "id": "text" },
  { "id": "reverse", "kind": "generated", "scope": "language", "label": "逆順", "languages": ["ko"], "generator": "rev" }
]
```

ここには 3 つの名前があります。

| 名前 | 例 | 使う場所 |
| --- | --- | --- |
| 生成器の登録 ID | `mystudio.reverse` | `generators` の値（`use`） |
| 生成器の名前 | `rev` | 生成列の `generator` |
| 生成列の ID | `reverse` | CLI の `generate <列 ID>`、セル ID（`reverse@ko`） |

`options` を渡すときは、`"generators": { "rev": { "use": "mystudio.reverse", "options": { ... } } }` と書きます。

## 確かめ方

`generate` の引数は、生成列の ID（`reverse`）です。生成器の名前（`rev`）でも、登録 ID でもありません。`--dry-run` は、生成器を呼ばずに件数だけを出します。

```sh
node apps/cli/dist/index.js generate reverse --project <プロジェクト> --dry-run
node apps/cli/dist/index.js generate reverse --project <プロジェクト> --resources "**/ui.csv"
node apps/cli/dist/index.js generate reverse --project <プロジェクト> --resources "**/ui.csv" --json
```

サンプルプロジェクトのコピー（`ui.csv` に 2 行を足した状態）では、順に次の出力になりました。3 回目は、2 回目の結果がキャッシュにあるので、生成は 0 件です。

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

生成のあと、サービス層の `rows` は、セル `reverse@ko` を `generated: "fresh"` で返し、`UI_OK` の韓国語 `확인` に対する値は、逆順の `인확` でした。`generate` は、プロジェクトのフォルダに `.loc-studio/`（共有 DB）を作ります。

## 参考になる実装

- `packages/plugin-llm`: 同梱の `llm.translate`（機械翻訳）と `llm.evaluate`（翻訳の評価）。OpenAI 互換の API を呼び、`cacheParams` にモデルやプロンプトを入れる。複数の入力を 1 回の要求にまとめる書き方、値に説明（`comment`）を添える書き方、プラグインの設定（プロンプト）を読む書き方の例になる
- 同梱の LLM のプラグインが守っている決まりと、処理の流れの説明: [bundled-plugins/llm/design.md](../bundled-plugins/llm/design.md)、[bundled-plugins/llm/implementation.md](../bundled-plugins/llm/implementation.md)
