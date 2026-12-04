# 進捗の計算を書く

進捗の計算では、ツリーに表示するリソースの進捗率をスタジオ独自のルールで計算します。どの行を集計するか、何をもって完了とするか、行にどのような重みを付けるかをコードで決められます。

既定の進捗は、列の選択肢をもとに集計します。選択式の列（ステータスやレビュー）で `complete: true` の選択肢になっているセルを完了とみなし、行数、原文の文字数、原文の語数のいずれかで集計します（[CONFIG.md の grid](../CONFIG.md#languagesets-と-grid)）。この集計方法で足りる場合、進捗の計算は不要です。実装するのは次のような場合です。

- 2 つの列（ステータスとレビュー）の両方が完了した行だけを、完了として数える。
- 計算列の値（タグを除いた本文の長さなど）で行に重みを付ける。
- 集計しない行（開発用の行、用語の行）を分母から除外する。

配置場所や読み込みの確認手順は [PLUGINS.md の「作る手順」](../PLUGINS.md#作る手順)を参照してください。

## 実装する項目（ProgressCalculator）

プラグインの `progress` に、次の形のオブジェクトを並べます。

| 項目 | 必須 | 型 | 意味 |
| --- | --- | --- | --- |
| `id` | 必須 | `string` | 登録 ID。設定の `grid.progress` に指定する |
| `calculate(ctx)` | 必須 | `(ctx) => Record<言語 ID, { complete, total }>`（Promise でもよい） | リソース 1 つ分の進捗を言語ごとに返す |
| `unit` | 任意 | `string` | 数値の単位名（例: `"文字"`）。ツリーの進捗の説明と `status` コマンドに表示される。省略時は単位を表示しない |

`ctx`（`ProgressContext`）は次のとおりです。

| 項目 | 内容 |
| --- | --- |
| `resource` | 計算対象のリソース（`id`、`path`、`name`） |
| `rows` | リソースの全行（リソース内の並び順）。1 行は `{ entry, row }`。`row.text(言語 ID)` で本文（未保存の編集を含む）、`row.get(列 ID, 言語 ID)` で列の値を読む。計算列の値も `row.get` で読める |
| `languages` | プロジェクトの言語の定義 |
| `columns` | 解決済みの列（設定の並び順） |
| `options` | 設定の `grid.progress` の `options` に指定した値 |

`ctx` にホストの機能（`host`）はありません。進捗の計算は、渡された行の値だけを使って計算します（外部 API の呼び出しや秘密情報の読み取りは行いません）。

## 返す値

言語 ID をキーにして `{ complete, total }` を返します。`complete / total` がその言語の進捗率になります。

- 進捗を表示しない言語（原文の言語など）は、キーを含めません。
- `complete` と `total` は 0 以上の数値で、`complete` は `total` 以下にします。数値の単位は自由です（行数、文字数、重みを付けた値のいずれでも構いません）。
- ツリーでは、リソースの進捗として、返した言語の合計（`complete` の合計 / `total` の合計）を表示し、言語ごとの内訳をマウスオーバー時の説明に表示します。フォルダには、配下のリソースの合計を表示します。

不正な値は次のように扱われます。

| 返した値 | 扱い |
| --- | --- |
| プロジェクトにない言語の ID | その言語を破棄して警告を出す |
| 数でない値、負の数、`complete` が `total` より大きい値 | その言語を破棄して警告を出す。ほかの言語は表示する |
| オブジェクトでない値（配列、文字列など） | 計算の失敗として扱う |

## 設定で選ぶ

プロジェクト設定の `grid.progress` に `id` を指定します。`options` を渡す場合は `{ "use", "options" }` の形で指定します。

```json
"grid": { "progress": "mystudio.weightedProgress" }
```

```json
"grid": { "progress": { "use": "mystudio.weightedProgress", "options": { "skipKeys": ["DEBUG_*"] } } }
```

指定すると、ツリーの進捗はこの計算の結果になります。`grid.progressColumn` と `grid.progressUnit` は、ツリーの進捗には使われません。

- 登録されていない `id` を指定すると、警告を出したうえで、列の選択肢から集計する既定の進捗を表示します。
- `grid` は、Web モードで `manage` の役割を持つ利用者が変更できる項目です。信頼の確認の対象ではありません（指定できるのは、すでに読み込まれたプラグインが登録した計算だけです）。

## 呼ばれるとき

サービス層は、リソースの集計（`stats`）を求めるときに `calculate` を呼びます。結果は、リソース、未保存の編集、列の値、設定のいずれかが変わるまでキャッシュされます。画面のツリーは、リソースを 1 つずつ順に集計します。

`rows` にはリソースの全行が入るため、大きなリソースでは `calculate` の中で行ごとに重い処理をしないでください。列ソースの列の値は、行をまとめて 1 回で読み込んでから渡されます。

## 失敗したとき

`calculate` が例外を投げるか、オブジェクトでない値を返すと、プラグインの ID とリソースを添えた警告を出し、そのリソースの進捗は表示しません。列の選択肢から集計する進捗に自動で切り替えることはありません（異なる集計方法の数値が同じ場所に混在しないようにするためです）。ほかのリソースの進捗と、そのリソースのほかの集計（行数、未保存の件数、検証の件数）は、そのまま表示されます。

警告は、画面下部のバーの「設定とファイルの警告」と、サービス層の `info().warnings` で確認できます。

## 結果が出る場所

| 場所 | 表示内容 |
| --- | --- |
| 画面のツリー | リソースとフォルダの進捗バーと割合。マウスオーバーで、合計と言語ごとの内訳（`unit` があれば単位付き） |
| CLI の `status` | リソースごとに `進捗の計算 <id>（<unit>）: <言語> <complete>/<total> (<割合>%)` の行。`--json` では、リソースの `custom` と、全体の `progressCalculator` |
| サービス層 | `stats()` の `custom`（言語 ID から `{ complete, total }` への対応）。`info().grid.progress` に、指定した計算の `id` と `unit` |

列の選択肢から集計した進捗（`stats()` の `progress`、`status` の列ごとの行）は、進捗の計算を指定していても従来どおり返されます。

## 例

原文からルビのタグを除いた本文の文字数で集計する計算の例です。訳文のある行を完了とみなします。ルビのタグを除いた本文は、同じプラグインの計算列（`mystudio.plain`）から `row.get` で読みます。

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

この計算では、列を `row.get("plain", …)` のように設定の列 ID で読んでいます。設定で列 ID を変更する場合は、`options` で列 ID を渡し、`ctx.options` から読む形にしてください。

## 確かめ方

登録されたことは CLI の `plugins` で、進捗は `status` で確認します。

```sh
node apps/cli/dist/index.js plugins --project <プロジェクト>
node apps/cli/dist/index.js status --project <プロジェクト>
```

## 確かめた範囲

2026-12-03 に Windows 11（Node.js 26.5.1）で、次のことを確認しました。

- 上の例と同じ計算（計算列を `row.get` で読み、原文の文字数で集計する）をフォルダ形式のプラグインとして一時プロジェクトに配置し、画面の本番ビルドを headless の Chrome で開いて、ツリーに `合計 <文字数> / <文字数> 文字（100%）` と表示されること。訳文を編集画面で確定すると（保存前でも）、完了の数に含まれること（`npm run check:browser` の「進捗の計算」の確認）。
- サービス層のテスト（`packages/server/src/progress.test.ts`）で、`options` が渡されること、未保存の編集を含む本文を受け取ること、何も変わっていなければ計算を呼ばないこと、失敗と不正な値の扱い、登録されていない `id` の警告。
- 上の例のファイルをサンプルプロジェクトのコピーに配置し、CLI の `plugins` と `status` を実行した結果は、[CLI.md の status](../CLI.md) に記載しています。

確認していないこと: 数万行のリソースで計算にかかる時間。
