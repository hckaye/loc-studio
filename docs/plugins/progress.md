# 進捗の計算を書く

進捗の計算は、ツリーに出すリソースの進捗率を、スタジオの決まりで計算します。どの行を数えるか、何をもって済みとするか、行にどんな重みを付けるかを、コードで決められます。

既定の進捗は、列の選択肢から数えます。選択式の列（ステータスやレビュー）の、`complete: true` の選択肢になっているセルを済みとして、行数、原文の文字数、原文の語数のどれかで数えます（[CONFIG.md の grid](../CONFIG.md#languagesets-と-grid)）。この数え方で足りるなら、進捗の計算は要りません。次のようなときに書きます。

- 2 つの列（ステータスとレビュー）がどちらも済んだ行だけを、済みと数える。
- 計算列の値（タグを除いた本文の長さなど）で、行に重みを付ける。
- 数えない行（開発用の行、用語の行）を、分母から外す。

置き場所と読み込みの確かめ方は [PLUGINS.md の「作る手順」](../PLUGINS.md#作る手順)にあります。

## 実装する項目（ProgressCalculator）

プラグインの `progress` に、次の形のオブジェクトを並べます。

| 項目 | 必須 | 型 | 意味 |
| --- | --- | --- | --- |
| `id` | 必須 | `string` | 登録 ID。設定の `grid.progress` に書く |
| `calculate(ctx)` | 必須 | `(ctx) => Record<言語 ID, { complete, total }>`（Promise でもよい） | リソース 1 つ分の進捗を、言語ごとに返す |
| `unit` | 任意 | `string` | 数の単位の名前（例: `"文字"`）。ツリーの進捗の説明と、`status` コマンドに出る。省略すると、単位を出さない |

`ctx`（`ProgressContext`）は次のとおりです。

| 項目 | 内容 |
| --- | --- |
| `resource` | 計算するリソース（`id`、`path`、`name`） |
| `rows` | リソースの全行（リソースの中の並び順）。1 行は `{ entry, row }`。`row.text(言語 ID)` で本文（未保存の編集を含む）、`row.get(列 ID, 言語 ID)` で列の値を読む。計算列の値も `row.get` で読める |
| `languages` | プロジェクトの言語の定義 |
| `columns` | 解決済みの列（設定の並び順） |
| `options` | 設定の `grid.progress` の `options` に書いた値 |

`ctx` に、ホストの機能（`host`）はありません。進捗の計算は、渡された行の値だけで計算します（外部の API を呼んだり、秘密情報を読んだりはしません）。

## 返す値

言語の ID をキーに、`{ complete, total }` を返します。`complete / total` が、その言語の進捗率になります。

- 進捗を出さない言語（原文の言語など）は、キーを入れません。
- `complete` と `total` は 0 以上の数で、`complete` は `total` 以下にします。数の単位は自由です（行数でも、文字数でも、重みを付けた数でも構いません）。
- ツリーは、リソースの進捗に、返した言語の合計（`complete` の合計 / `total` の合計）を出し、言語ごとの内訳をマウスを置いたときの説明に出します。フォルダには、下のリソースの合計を出します。

正しくない値は、次のように扱います。

| 返した値 | 扱い |
| --- | --- |
| プロジェクトにない言語の ID | その言語を捨てて、警告を出す |
| 数でない値、負の数、`complete` が `total` より大きい値 | その言語を捨てて、警告を出す。ほかの言語は出す |
| オブジェクトでない値（配列、文字列など） | 計算の失敗として扱う |

## 設定で選ぶ

プロジェクト設定の `grid.progress` に、`id` を書きます。`options` を渡すときは、`{ "use", "options" }` の形で書きます。

```json
"grid": { "progress": "mystudio.weightedProgress" }
```

```json
"grid": { "progress": { "use": "mystudio.weightedProgress", "options": { "skipKeys": ["DEBUG_*"] } } }
```

選ぶと、ツリーの進捗は、この計算の結果になります。`grid.progressColumn` と `grid.progressUnit` は、ツリーの進捗には使いません。

- 登録されていない `id` を書くと、警告を出して、列の選択肢から数える既定の進捗を出します。
- `grid` は、Web モードで `manage` の役割の人が変えられる項目です。信頼の確認の対象ではありません（選べるのは、すでに読み込まれたプラグインが登録した計算だけです）。

## 呼ばれるとき

サービス層は、リソースの集計（`stats`）を求めるときに、`calculate` を呼びます。結果は、リソース、未保存の編集、列の値、設定のどれかが変わるまで覚えておきます。画面のツリーは、リソースを 1 つずつ順に集計します。

`rows` はリソースの全行なので、大きなリソースでは、`calculate` の中で行ごとに重い処理をしないでください。列ソースの列の値は、行をまとめて 1 回で読んでから渡します。

## 失敗したとき

`calculate` が例外を投げるか、オブジェクトでない値を返すと、プラグインの ID とリソースを添えた警告を出し、そのリソースの進捗は出しません。列の選択肢から数える進捗には、黙って戻しません（別の数え方の数が、同じ場所に混ざらないようにするため）。ほかのリソースの進捗と、リソースのほかの集計（行数、未保存の件数、検証の件数）は、そのまま出ます。

警告は、画面の下のバーの「設定とファイルの警告」と、サービス層の `info().warnings` に出ます。

## 結果が出る場所

| 場所 | 出方 |
| --- | --- |
| 画面のツリー | リソースとフォルダの進捗の棒と割合。マウスを置くと、合計と、言語ごとの内訳（`unit` があれば単位つき） |
| コマンドラインの `status` | リソースごとに `進捗の計算 <id>（<unit>）: <言語> <complete>/<total> (<割合>%)` の行。`--json` では、リソースの `custom` と、全体の `progressCalculator` |
| サービス層 | `stats()` の `custom`（言語の ID から `{ complete, total }`）。`info().grid.progress` に、選んだ計算の `id` と `unit` |

列の選択肢から数えた進捗（`stats()` の `progress`、`status` の列ごとの行）は、進捗の計算を選んでいても、これまでどおり返します。

## 例

原文の、ルビのタグを除いた本文の文字数で数える計算です。訳文のある行を済みとします。ルビのタグを除いた本文は、同じプラグインの計算列（`mystudio.plain`）から `row.get` で読みます。

`loc-studio-plugins/weighted-progress.mjs`:

```js
const plain = (text) => String(text ?? "").replace(/<ruby=[^>]*>|<\/ruby>/g, "");

export default {
  name: "mystudio-weighted-progress",
  columns: [
    // ルビのタグ（<ruby=よみ>漢字</ruby>）を除いた本文。
    { id: "mystudio.plain", kind: "computed", scope: "language", label: "ルビなし", compute: ({ text }) => ({ value: plain(text) }) },
  ],
  progress: [
    {
      id: "mystudio.weightedProgress",
      unit: "文字",
      // 原文のルビなしの文字数で数える。訳文のある行を、済みとする。原文の言語は出さない。
      calculate(ctx) {
        const out = {};
        for (const language of ctx.languages) {
          if (language.basedOn === undefined) continue;
          let complete = 0;
          let total = 0;
          for (const { row } of ctx.rows) {
            const weight = Array.from(String(row.get("plain", language.basedOn) ?? "")).length;
            total += weight;
            if ((row.text(language.id) ?? "") !== "") complete += weight;
          }
          out[language.id] = { complete, total };
        }
        return out;
      },
    },
  ],
};
```

設定:

```json
"columns": [
  { "use": "builtin.key", "id": "key" },
  { "use": "builtin.text", "id": "text" },
  { "use": "mystudio.plain", "id": "plain" }
],
"grid": { "progress": "mystudio.weightedProgress" }
```

計算は、列を `row.get("plain", …)` のように、設定の列の ID で読みます。設定で列の ID を変えるなら、`options` で列の ID を渡して、`ctx.options` から読む形にします。

## 確かめ方

登録されたことは、CLI の `plugins` で確かめます。進捗は、`status` で確かめます。

```sh
node apps/cli/dist/index.js plugins --project <プロジェクト>
node apps/cli/dist/index.js status --project <プロジェクト>
```

## 確かめた範囲

2026-12-03 に、Windows 11（Node.js 26.5.1）で、次のことを確かめました。

- 上の例と同じ計算（計算列を `row.get` で読み、原文の文字数で数える）を、フォルダ形式のプラグインとして一時のプロジェクトに置き、画面の本番ビルドを headless の Chrome で開いて、ツリーに `合計 <文字数> / <文字数> 文字（100%）` と出ること。訳文を編集画面で確定すると（保存の前でも）、済みの数に入ること（`npm run check:browser` の「進捗の計算」の確認）。
- サービス層のテスト（`packages/server/src/progress.test.ts`）で、`options` が渡ること、未保存の編集を含む本文を受け取ること、何も変わらなければ計算を呼ばないこと、失敗と正しくない値の扱い、登録されていない `id` の警告。
- 上の例のファイルを、サンプルプロジェクトのコピーに置き、CLI の `plugins` と `status` を実行した結果は、[CLI.md の status](../CLI.md) にあります。

確かめていないこと: 数万行のリソースでの、計算にかかる時間。
