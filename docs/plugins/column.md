# 列の定義と計算列を書く

プラグインでは、列定義（`ColumnDef`）に `id` を付けて登録できます。登録した列は、設定の `columns` から `use` で参照して利用します。プラグインで列を登録するのは主に次の 2 つのケースです。

- 計算列を作る場合。計算用の関数（`compute`）は設定 JSON に記述できないため、プラグインから列として登録します。
- 選択肢、列ソース、独自描画の指定などを含む列定義を複数のプロジェクトで使い回す場合。

関数を持たない通常の列であれば、プラグインを作成せず設定の `columns` に直接記述できます（[CONFIG.md の columns](../CONFIG.md#columns)）。

配置場所や読み込みの確認手順は [PLUGINS.md の「作る手順」](../PLUGINS.md#作る手順)を参照してください。

## 実装する項目（ColumnDef）

| 項目 | 必須 | 型 | 意味 |
| --- | --- | --- | --- |
| `id` | 必須 | `string` | 登録 ID。設定の `columns[].use` に指定する |
| `kind` | 必須 | `"key" \| "text" \| "meta" \| "computed" \| "actions" \| "generated" \| "review"` | 列の種類（下の表を参照） |
| `scope` | 必須 | `"entry" \| "language"` | `entry` は行に 1 つ、`language` は言語ごとに 1 つ |
| `label` | 任意 | `string` | 表示名 |
| `languages` | 任意 | `string[]` | 特定の言語のみに表示する場合の言語 ID 一覧。省略時は全言語 |
| `type` | 任意 | `"string" \| "number" \| "boolean" \| { enum, default? }` | 値の型 |
| `source` | 任意 | `string` | 値の取得元・保存先。設定の `sources` のキー、列ソースの登録 ID、または `"file"` |
| `of` | 任意 | `string` | `kind: "review"` の対象となる列の ID |
| `actions` | 任意 | `string[]` | `kind: "actions"` に配置するアクションの ID |
| `generator` | 任意 | `string` | `kind: "generated"` で使用する生成器の名前 |
| `basis` | 任意 | `"text"` | 値を付けた時点の本文のリビジョンを記録する |
| `history` | 任意 | `boolean` | `false` を指定すると変更履歴の記録対象から除外する |
| `options` | 任意 | `object` | 列に渡すオプション値。`compute`、`display`、独自描画が参照する |
| `display` | 任意 | `"link" \| "progress" \| "color" \| "tags"` | 同梱の表示形式 |
| `renderer` | 任意 | `string` | 独自描画の `id`（[renderer.md](renderer.md)） |
| `open` | 任意 | `"edit" \| "view" \| "text" \| "expand" \| "none" \| { action } \| { renderer }` | セルをダブルクリックしたときの動作。省略時は列の種類ごとの既定の動作（[CONFIG.md のセルを開いたときの動き](../CONFIG.md#セルを開いたときの動きopen)）。設定の `columns` で上書きできる |
| `compute` | `kind: "computed"` のとき必須 | `(ctx) => { value, error? }` | セルの値を算出する関数 |

| `kind` | 値の取得元 | 実装方法 |
| --- | --- | --- |
| `key` | フォーマット（行のキー） | 同梱の `builtin.key` を選択する |
| `text` | フォーマット（本文） | 同梱の `builtin.text` を選択する |
| `meta` | `source` が省略または `"file"` ならファイル内の列。それ以外は列ソース | このページ、[source.md](source.md) |
| `computed` | `compute` の戻り値（保存されない） | このページ |
| `review` | `postReview` と `listReviews` を実装した列ソース | [source.md](source.md#レビューに対応した列ソース) |
| `generated` | 生成器の出力結果（キャッシュされる） | [generator.md](generator.md) |
| `actions` | なし（アクションのボタンを配置する） | [action.md](action.md) |

各項目の詳細な意味や種類ごとの画面上の動作については、[CONFIG.md の ColumnDef](../CONFIG.md#columndef) を参照してください。

## 計算列

`kind: "computed"` の列は、`compute(ctx)` で動的に値を算出します。算出された値は保存されず、読み取り専用として扱われます。

`compute` が受け取る `ctx`（`ComputeContext`）のプロパティは次のとおりです。計算列には `ctx.host` は渡されません。

| 項目 | 型 | 内容 |
| --- | --- | --- |
| `entry` | `Entry` | 行の情報（`key`、`resource`、`meta`） |
| `language` | `LanguageDef` または `undefined` | 言語ごとの列（`scope: "language"`）の場合、その言語の定義 |
| `text` | `string` または `undefined` | 言語ごとの列の場合、その言語の本文（未保存の編集を含む） |
| `row` | `RowReader` | 同じ行のほかの値を参照するインターフェース（`row.text(言語 ID)`、`row.get(列 ID, 言語 ID?)`） |
| `options` | `object` | 列の `options`。設定で上書きした場合は設定側の値 |

戻り値は `{ value, error? }` です。`error` にメッセージを指定すると、セルにエラーマークが表示されます。

- `compute` は表示対象の行数分だけ呼ばれるため、軽量な処理にしてください。
- `compute` が例外を投げた場合は、そのセルのエラーマークとして表示されます。表全体の読み込みが失敗することはありません。
- 同期関数として実装する必要があります。外部 API の呼び出しなど `Promise` を返す非同期処理は記述できません。

計算列の値はほかの拡張ポイントや機能からも参照できます。

- バリデータ、アクション、生成器、ほかの計算列、進捗計算は、`row.get(列 ID, 言語 ID?)` で計算列の値を取得できます。参照時にその場で `compute` が実行されます。計算に失敗した列は `undefined` を返します。
- 計算列から別の計算列を参照することも可能です。循環参照が発生した場合（計算途中で自分自身を参照した場合）は、`undefined` を返して打ち切ります。
- バリデータの `columns` で指定すると、計算列のセルも検証対象にできます（[validator.md](validator.md)）。
- 言語の `basedOnColumn`（基準列）に計算列を指定すると、その値が翻訳先言語の基準値として使われます（[CONFIG.md の基にする列](../CONFIG.md#基にする列basedoncolumn)）。
- 計算列のセルをダブルクリックすると、値を比較するダイアログが開きます（列の `open` で変更できます）。値は本文と同じ記法で色分け表示されます。

## 例

本文の行数を数え、上限を超えた場合にエラーマークを付ける計算列の例です。

`loc-studio-plugins/lines-column.ts`:

```ts
import type { Plugin } from "@loc-studio/sdk";

export default {
  name: "mystudio-columns",
  columns: [
    {
      id: "mystudio.lines",
      kind: "computed",
      scope: "language",
      label: "行数",
      options: { max: 3 },
      compute: ({ text, options }) => {
        const n = (text ?? "").split("\n").length;
        return n > Number(options.max) ? { value: n, error: `${options.max} 行を超えています` } : { value: n };
      },
    },
  ],
} satisfies Plugin;
```

## 設定

`loc-studio.project.json` の `columns` 配列に、`use` で登録 ID、`id` で列 ID を指定します。

```json
"columns": [
  { "use": "builtin.key", "id": "key" },
  { "use": "builtin.text", "id": "text" },
  { "use": "mystudio.lines", "id": "lines", "options": { "max": 4 } }
]
```

- `id` を省略すると、列 ID は登録 ID（`mystudio.lines`）になります。列 ID はセル ID や DB のレコードに使われるため、短い ID を付けることを推奨します。
- `use` と併記したキーは、登録された列定義の対応するキーを上書きします。型（`ColumnUse`）で指定可能なキーは `id`、`label`、`languages`、`type`、`source`、`of`、`actions`、`generator`、`options`、`display`、`renderer` です。
- 上書きはキー単位で行われ、オブジェクトの中身はマージされません。設定に `options` を記述すると、列定義側の `options` 全体が置き換わります。上の設定例では、`compute` が受け取る `options` は `{ "max": 4 }` になります。
- `use` と `kind` を両方記述した要素は、登録済みの列の参照ではなく独立した列定義そのものとして扱われます（`use` は無視されます）。登録済みの列を参照する場合は `kind` を書かないでください。
- 設定に `columns` を記述していないプロジェクトでは、キーと本文の 2 列のみが表示されます。列を追加する場合は、キー列と本文列も明示的に `columns` に含めてください。

## 確かめ方

CLI で確認する場合、まず `plugins` コマンドで列が登録されていることを確認します。

```sh
node apps/cli/dist/index.js plugins --project <プロジェクト>
```

```
  column:
    ...
    mystudio.lines  <- mystudio-columns [project]
```

警告に「設定の columns[2] の列 "mystudio.lines" は登録されていません」が出ていなければ、設定の `use` は正しく解決されています。

算出された値は、`query` コマンドに `--limit` と `--columns` を指定して確認します（`--columns` には列 ID と言語 ID を指定します）。計算列が返したエラーは、`--json` オプションを付けるとセルの `error` フィールドに出力されます。設定の `max` を 1 にしたサンプルプロジェクトのコピーでは、本文が 2 行の `CH01_INTRO_003` に対して次の出力が得られました。

```sh
node apps/cli/dist/index.js query --project <プロジェクト> --where 'key = CH01_INTRO_003' --limit 1 --columns lines@ja
```

```
行:
  Assets/Text/chapter01.csv  CH01_INTRO_003
    lines@ja: 2
```

```json
"lines@ja": {
  "value": 2,
  "error": "1 行を超えています"
}
```

`query` を実行すると、プロジェクトフォルダに `.loc-studio/`（共有 DB）が作成されます。画面の表での表示はアプリ上で確認してください。

サービス層の `rows()` を呼び出して確認した結果は次のとおりです。サンプルプロジェクトのコピーで設定を `{ "use": "mystudio.lines", "id": "lines", "options": { "max": 0 } }` と `{ "use": "builtin.length", "id": "len" }` にすると、行 `UI_OK` のセル `lines@ja` は `{"value":1,"error":"0 行を超えています"}`、セル `len@ja` は `{"value":2}` となりました。画面上でのセル表示は未確認です。

## 列ソースや独自描画と組み合わせる

列定義にあらかじめ `source` や `renderer` を指定しておくと、設定ファイル側では `use` と `id` を記述するだけでその列を利用できます。

- 列ソースと組み合わせた列: [source.md の「ホストの DB に置く列ソース」](source.md#ホストの-db-に置く列ソース)
- 独自描画と組み合わせた列: [renderer.md](renderer.md)

## 参考になる実装

- `packages/builtin/src/default-columns.ts`: 同梱の列（`builtin.key`、`builtin.text`、`builtin.textStatus`、`builtin.reviewStatus`、計算列の `builtin.length`）
- 同梱実装の設計と処理の流れ: [bundled-plugins/builtin/design.md](../bundled-plugins/builtin/design.md)、[bundled-plugins/builtin/implementation.md](../bundled-plugins/builtin/implementation.md)
