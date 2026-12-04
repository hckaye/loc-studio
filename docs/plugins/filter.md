# 絞り込みを書く

絞り込みは、行を選ぶ条件に名前を付けて登録するものです。設定の `filters` で指定すると、ツールバーの「状態で絞り込む」にボタンが表示されます。条件式（[QUERY.md](../QUERY.md)）でも、設定の `id` を欄として使えます。

列の値を比較するだけの条件であれば、ツールバーの「列で絞り込む」と条件式で対応できます。絞り込みは、それでは表現できない条件に使います。

- 同じ言語の 2 つの列を見比べる（訳文は入っているが、逆翻訳がまだない）。
- 生成列の状態（未生成、変更あり）で選ぶ。
- スタジオ独自のルールで行を選ぶ（キーの付け方、行の種類）。

配置場所や読み込みの確認手順は [PLUGINS.md の「作る手順」](../PLUGINS.md#作る手順)を参照してください。

## 実装する項目（RowFilterDef）

プラグインの `filters` に、次の形のオブジェクトを並べます。

| 項目 | 必須 | 型 | 意味 |
| --- | --- | --- | --- |
| `id` | 必須 | `string` | 登録 ID。設定の `filters` の `use` に指定する |
| `label` | 必須 | `string` | ボタンの名前。設定の `label` で上書きできる |
| `description` | 任意 | `string` | ボタンのツールチップ。設定の `description` で上書きできる |
| `scope` | 必須 | `"language" \| "entry"` | `language` は言語ごとに判定する。`entry` は行ごとに 1 回だけ判定する |
| `columns(options)` | 必須 | `(options) => string[]` | `test` が読む列の ID。ここで返した列だけが読み込まれる |
| `test(ctx)` | 必須 | `(ctx) => boolean` | その行（`language` では、その行のその言語）が条件に一致する場合は `true` |

`ctx`（`RowFilterContext`）は次のとおりです。

| 項目 | 内容 |
| --- | --- |
| `entry` | 行（`key`、`resource`、`meta`、`term`） |
| `language` | 判定中の言語の定義（`scope: "language"` の場合のみ） |
| `row.cell(列 ID)` | 同じ行のセル。`{ value, stale?, generated? }` を返す。読めないセルは `undefined` |
| `options` | 設定の `filters` の `options` に指定した値 |

`row.cell` で読めるセルには、次の制約があります。

- `columns` が返した列だけを読めます。返していない列は `undefined` になります。
- 言語ごとの列は、判定中の言語のセルだけを読めます。その言語にない列は `undefined` になります。`scope: "entry"` の絞り込みが読めるのは、行に 1 つの列だけです。
- 本文の `value` は、未保存の編集があればその値になります。
- `generated` は生成列だけに付き、`"fresh"`（最新）、`"stale"`（入力や設定が変わった）、`"missing"`（未生成）のいずれかです。
- Web モードでは、利用者の役割で見えない列は `undefined` になります。

`ctx` にホストの機能（`host`）はありません。絞り込みは、渡された行の値だけで判定します。`test` は行ごと、言語ごとに呼ばれるため、重い処理は避けてください。

## 言語ごとの絞り込みの合い方

`scope: "language"` の絞り込みでは、言語ごとに `test` が呼ばれます。どの言語で判定するかは、使用箇所によって決まります。

| 使用箇所 | 一致する行 |
| --- | --- |
| ツールバーのボタン | 表示中の言語のいずれかが一致する行 |
| 条件式の `id` | 対象言語のいずれかが一致する行（`id@any` と同じ） |
| 条件式の `id@言語 ID` | その言語が一致する行 |
| 条件式の `id@all` | 対象言語のすべてが一致する行 |

`scope: "entry"` の絞り込みに `@言語` は付けられません。条件式では `not id`、`id = false` のように否定も書けます。

その言語に対象の列がない場合にどちらを返すかは、絞り込みの実装で決めます。下の例は、生成列のない言語（原文の言語など）では `false` を返します。

## 設定で選ぶ

```json
"filters": [
  { "use": "mystudio.notGenerated", "id": "notTranslated", "label": "機械翻訳がまだ", "options": { "column": "mt" } }
]
```

| 項目 | 意味 |
| --- | --- |
| `use` | 絞り込みの登録 ID |
| `id` | 条件式の欄の名前。省略すると `use` と同じ。列の ID と同じ名前、空白や `( ) , " ' = < > ~ ! @` を含む名前、`and` / `or` / `not` / `is` / `in` / `empty` は使えない |
| `label`、`description` | ボタンの名前とツールチップ（省略すると、絞り込みの宣言の値） |
| `options` | `columns` と `test` に渡す値 |

文字列だけ（`"mystudio.notGenerated"`）でも指定できます。同じ絞り込みを、`id` と `options` を変えて複数指定できます。使えない設定（登録されていない、`id` が重複している、など）は、警告を出してその絞り込みだけを除外します。

組み込みの欄（`stale` など）と同じ `id` を付けると、条件式ではその絞り込みが優先されます。

## 例

本文が入っていて、生成列をまだ生成していない行を選ぶ例です。対象の生成列は `options.column` で指定します。

```ts
import { definePlugin } from "@loc-studio/sdk";

export default definePlugin({
  name: "mystudio-filters",
  filters: [
    {
      id: "mystudio.notGenerated",
      label: "未生成",
      description: "本文が入っていて、まだ生成していない行のみ表示",
      scope: "language",
      columns: (options) => ["text", String(options.column ?? "mt")],
      test({ row, options }) {
        const text = row.cell("text")?.value;
        if (typeof text !== "string" || text === "") return false;
        return row.cell(String(options.column ?? "mt"))?.generated === "missing";
      },
    },
  ],
});
```

この例では、本文の列の ID（`text`）を固定で書いています。設定で列の ID を変えているプロジェクトでは、`options` で渡してください。

## 確認方法

登録されたことは、CLI の `plugins` で確認します。条件に一致する行は、`query` で数えられます。

```sh
node apps/cli/dist/index.js plugins --project <プロジェクト>
node apps/cli/dist/index.js query --project <プロジェクト> --where "notTranslated"
node apps/cli/dist/index.js query --project <プロジェクト> --where "notTranslated@en"
```

絞り込んだ行だけを生成するときは、`generate` に同じ条件を渡します。

```sh
node apps/cli/dist/index.js generate mt --project <プロジェクト> --where "notTranslated"
```

## 確認した範囲

2026-12-04 に Windows 11（Node.js 26.5.1）で、次のことを確認しました。

- 上の例のファイルと設定を、[CONFIG.md の「すべてのキーを書いた例」](../CONFIG.md#すべてのキーを書いた例)のプロジェクトに配置し、CLI の `plugins`（`--json` の `errors` / `warnings` が空）と、`query --where "notTranslated"`、`query --where "notTranslated@en"` が行を数えること。
- 同じ作りの絞り込み（`labeljson.notGenerated`）を持つサンプルプロジェクト（`sample_projects/label-json`）を画面の本番ビルドで開き、「逆翻訳がまだ」のボタンで行が絞り込まれ、逆翻訳を生成したセルの行が外れること（`npm run check:browser`）。
- サービス層のテスト（`packages/server/src/row-filters.test.ts`、`label-json-sample.test.ts`）で、言語ごとの合い方、`options` の受け渡し、`columns` が返していない列が読めないこと、使えない設定の警告、`test` が失敗したときのエラー。

確認していないこと: 数万行のリソースで絞り込みにかかる時間。Web モードで、役割によって見えない列を読む絞り込みの動作。
