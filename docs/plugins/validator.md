# バリデータを書く

バリデータは、セルの値（通常は本文）を検査して問題の一覧を返します。結果は、表の問題の印、編集モーダルの下線、CLI の `validate` に表示されます。ファイルには何も書き込みません。

配置場所、設定での指定方法、読み込みの確認手順は [PLUGINS.md の「作る手順」](../PLUGINS.md#作る手順)を参照してください。

## 実装する項目（Validator）

| 項目 | 必須 | 型 | 意味 |
| --- | --- | --- | --- |
| `id` | 必須 | `string` | 登録 ID。設定の `use` に指定する |
| `label` | 必須 | `string` | 表示名 |
| `version` | 必須 | `string` | 検証結果が変わる修正をしたら上げる。結果のキャッシュキーに含まれる |
| `validate` | どちらか必須 | `(ctx) => ValidationIssue[]`（`Promise` でもよい） | セルを 1 つずつ検査して問題の配列を返す。問題がなければ空の配列 |
| `validateResource` | どちらか必須 | `(ctx) => ResourceIssue[]`（`Promise` でもよい） | リソース全体を対象に検査する（[下の節](#リソース全体を見る検証validateresource)） |
| `severity` | 任意 | `"error" \| "warning" \| "info"` | 既定の重要度。省略時は `"error"` |
| `columns` | 任意 | `string[]` | `validate` の対象列の ID。省略時は本文の列（`kind: "text"`）が対象。値を持つ列（`kind: "meta"`。ステータスや、ファイル内の列）と計算列（`kind: "computed"`）の ID を指定すると、その列のセルが対象になる |
| `languages` | 任意 | `string[]` | 対象言語の ID。省略時は全言語 |

`columns` に指定するのは、設定の `columns[].id` に書いた列の ID です（列の登録 ID ではありません）。本文以外で対象にできるのは、値を持つ列（`kind: "meta"`）と計算列（`kind: "computed"`）です。生成列、レビュー列、キーの列は対象になりません。計算列のセルでは、計算結果を文字列にした値が `value` に、それを本文と同じ記法で分割したトークンが `tokens` に入ります（本文から作った計算列の値にタグが残っていないかを検査する、といった用途に使えます）。バリデータ自身の `columns` は、設定の `validators` の `columns` で置き換えられます。

本文以外の列の問題は、その列のセルに印が付き、絞り込み（問題あり）、ツリーの問題件数、`validate` の結果にも含まれます。本文に問題があると完了状態にできなくなる設定（`validation.blockComplete`）が対象にするのは、本文の問題だけです。

## validate が受け取る値（ValidateContext）

| 項目 | 型 | 内容 |
| --- | --- | --- |
| `value` | `string` | 検査する値を文字列にしたもの。本文はそのまま。本文以外の列では、数値や真偽値を文字列に変換したもの（値のないセルは `""`） |
| `raw` | 任意の値 | 本文以外の列の値そのもの（数値や真偽値のまま）。値のないセルと本文では `undefined` |
| `tokens` | `TextToken[]` | 記法が `value` を分割したトークン（変数、タグ、制御コード、本文） |
| `base` | `{ language, value, tokens }` または `undefined` | 基準言語（設定の `basedOn`）の値。本文の列のセルにだけ入る。言語に `basedOnColumn`（[CONFIG.md の基にする列](../CONFIG.md#基にする列basedoncolumn)）があれば基準言語のその列の値（文字列にしたもの）、なければ本文。原文の言語や、基の値がない場合は `undefined` |
| `language` | `LanguageDef` または `undefined` | 言語の定義（`id`、`basedOn` など）。型の上では `undefined` になりうるが、本文の列のセルでは常に入る |
| `entry` | `Entry` | 行の情報（`key`、`resource`、`meta`） |
| `column` | `ColumnDef` | 検査中の列の定義 |
| `row` | `RowReader` | 同じ行のほかの値を読む。`row.text(言語 ID)` で本文、`row.get(列 ID, 言語 ID?)` で列の値。本文の検証と CLI の `validate` で読めるのは、ファイル内の列の値（CSV の `MaxLen` など）と計算列の値だけ。本文以外の列の検証（画面と、サービス層を通すコマンド）では、共有 DB や外部の列ソースにある値（ステータスなど）も読める |
| `options` | `Record<string, unknown>` | 設定の `options` に指定した値。指定がなければ空のオブジェクト |

## validate が返す値（ValidationIssue）

| 項目 | 必須 | 型 | 意味 |
| --- | --- | --- | --- |
| `code` | 必須 | `string` | 問題の種類を表す短い名前。絞り込みと集計に使う |
| `message` | 必須 | `string` | 利用者に表示する説明 |
| `severity` | 任意 | `"error" \| "warning" \| "info"` | この問題だけの重要度 |
| `range` | 任意 | `{ start: number, end: number }` | 本文中の位置。UTF-16 の添字で、`end` の位置の文字は含まない。編集モーダルの「該当箇所を選択」で使われる |
| `fix` | 任意 | `{ label: string, value: string }` | ワンクリックで修正できる場合の修正案。`value` は本文全体を置き換える値 |

## リソース全体を見る検証（validateResource）

キーの重複、同じ原文に対する訳の揺れ、用語の統一のように、ほかの行と比較しないと分からない問題は `validateResource` で検査します。`validateResource` はリソース 1 つにつき 1 回呼ばれ、全行を受け取ります。

受け取る値（`ResourceValidateContext`）は次のとおりです。

| 項目 | 内容 |
| --- | --- |
| `resource` | 検査対象のリソース |
| `rows` | 全行（リソース内の並び順）。各要素は `{ entry, row }` で、`row.text(言語 ID)` と `row.get(列 ID, 言語 ID?)` で値を読む。本文は未保存の編集を含み、列ソースの値（ステータスなど）も読める |
| `languages`、`columns` | プロジェクトの言語と解決済みの列 |
| `options` | 設定の `options` |

戻り値は `ResourceIssue` の配列です。`ValidationIssue` の項目（`code`、`message`、`severity?`、`range?`、`fix?`）に、どのセルの問題かを示す次の項目を加えます。

| 項目 | 意味 |
| --- | --- |
| `key` | 行のキー。必須 |
| `language` | 言語 ID。言語ごとの列のセルでは必須 |
| `columnId` | 列 ID。省略時は本文の列 |

```ts
{
  id: "mystudio.consistent",
  label: "訳の揺れ",
  version: "1",
  severity: "warning",
  // 同じ原文（ja）なのに、訳（ko）が行によって違うものを見つける。
  validateResource({ rows }) {
    const groups = new Map<string, { key: string; ko: string }[]>();
    for (const { entry, row } of rows) {
      const ja = row.text("ja") ?? "";
      if (ja === "") continue;
      groups.set(ja, [...(groups.get(ja) ?? []), { key: entry.key, ko: row.text("ko") ?? "" }]);
    }
    const issues = [];
    for (const [ja, list] of groups) {
      if (new Set(list.map((r) => r.ko)).size < 2) continue;
      for (const r of list) issues.push({ key: r.key, language: "ko", code: "inconsistent", message: `「${ja}」の訳が行によって違います` });
    }
    return issues;
  },
}
```

この例の言語 ID（`ja`、`ko`）は、プロジェクトの言語に合わせて書き換えてください。設定の `options` で渡すようにすれば、プロジェクトごとに書き換えずに使い回せます。

`validateResource` の動作は次のとおりです。

- 結果は、リソース、未保存の編集、共有 DB の値、設定のいずれかが変わるまでキャッシュされます。変わると、リソース全体に対して再度呼ばれます。大きなリソースでは、1 回の検査が行数に比例する時間で終わるように実装してください。
- 行、列、言語を特定できない問題（リソースにないキー、設定にない列、言語ごとの列なのに `language` がない）は破棄され、その件数が警告に表示されます。
- 例外を投げると警告になります。セルごとの検証とほかのバリデータは継続します。
- 設定の `severity`、`languages`、`columns` は、検出した問題のセルに対して適用されます（`languages` を指定すると、その言語のセルの問題だけが残ります）。
- 入力中の検証（編集モーダルで入力している間の検証）では呼ばれません。確定すると反映されます。

## 例

英語の本文に `...` があれば警告し、`…` への置換を修正案として提示します。

`loc-studio-plugins/ascii-ellipsis.ts`:

```ts
import { definePlugin } from "@loc-studio/sdk";
import type { ValidationIssue } from "@loc-studio/sdk";

export default definePlugin({
  name: "mystudio-ellipsis",
  version: "1.0.0",
  validators: [
    {
      id: "mystudio.asciiEllipsis",
      label: "「...」の使用",
      version: "1", // 検証の結果が変わる修正をしたら上げる（キャッシュの鍵に入る）
      severity: "warning",
      validate({ value, options }) {
        const replacement = typeof options.replacement === "string" ? options.replacement : "…";
        const issues: ValidationIssue[] = [];
        for (const m of value.matchAll(/\.{3,}/g)) {
          const start = m.index;
          issues.push({
            code: "ascii-ellipsis",
            message: `「${m[0]}」の代わりに「${replacement}」を使ってください`,
            range: { start, end: start + m[0].length },
            fix: { label: `「${replacement}」に置き換える`, value: value.replace(/\.{3,}/g, replacement) },
          });
        }
        return issues;
      },
    },
  ],
});
```

## 設定

`loc-studio.project.json` の `validators` 配列に追加します。要素は、文字列（`id` だけ）か次の形のオブジェクトです。

```json
"validators": [
  "builtin.placeholders",
  { "use": "mystudio.asciiEllipsis", "languages": ["JaEnglish"] }
]
```

| キー | 意味 |
| --- | --- |
| `use` | バリデータの `id` |
| `options` | `ctx.options` として渡す値 |
| `severity` | 重要度の上書き |
| `languages` | 対象言語。指定すると、バリデータ自身の `languages` の代わりに使われる |
| `columns` | 対象を絞る本文の列の ID。指定すると、バリデータ自身の `columns` の代わりに使われる |

同じバリデータを、`options` や `languages` を変えて複数回指定できます。サンプルプロジェクトでは、`mystudio.lineWidth` を言語ごとに異なる `maxWidth` で 2 回指定しています。

## 確かめ方

```sh
node apps/cli/dist/index.js validate --project <プロジェクト> --resources "**/chapter01.csv"
```

サンプルプロジェクトのコピーに上の例を配置して設定を追加すると、出力に次の 2 行が加わります。

```
  warning CH01_INTRO_002  JaEnglish  mystudio.asciiEllipsis  ascii-ellipsis  「...」の代わりに「…」を使ってください
  warning CH01_CHOICE_001B  JaEnglish  mystudio.asciiEllipsis  ascii-ellipsis  「...」の代わりに「…」を使ってください
```

各行は、重要度、行のキー、言語、バリデータの `id`、`code`、`message` の順に並びます。`--json` を付けると、`range` を含む機械可読な出力になります。`--languages <ID>` で検証する言語を絞り込めます。

## 動きの決まり

- 重要度は、設定の `severity`、指摘の `severity`、バリデータの `severity`、`"error"` の順に調べ、最初に見つかった値になります。上の例では、設定にも指摘にも `severity` がないため、バリデータの `warning` になります。
- `validate` が例外を投げると、その例外は `validator-failed`（error）の指摘として扱われ、ほかのバリデータは引き続き実行されます。
- 設定で指定していないバリデータは、登録されていても呼ばれません。
- 検証結果はキャッシュされます。キャッシュキーには `version` が含まれるため、`validate` の実装を変更したら `version` を上げてください。
- バリデータには `ctx.host` が渡されません。DB や外部 API は使えません。
- CLI の `validate` は、共有 DB を開かずに検証します。本文、ファイル内の列（`source` が `file` の列）のセル、計算列のセル、`validateResource` は検証しますが、列ソースの列（ステータスなど）のセルごとの検証は行いません。言語の `basedOnColumn` が列ソースの列を指している場合、CLI の `validate` ではその値を読めないため、基の値がないものとして検証します。列ソースの列まで含めた件数は、サービス層を通す `status` コマンドと画面で確認できます。

## 参考になる実装

- `examples/sample-project/loc-studio-plugins/line-width.ts`: `options` を使い、行ごとの `range` を返す
- `examples/sample-project/loc-studio-plugins/studio-pack/index.mjs`: 素の JavaScript で書いたフォルダ形式のプラグイン
- `packages/builtin/src/validators.ts`: 同梱のバリデータ。`tokens` と `base` を使う `builtin.placeholders` など
- 同梱の実装が従っている規約と、処理の流れの説明: [bundled-plugins/builtin/design.md](../bundled-plugins/builtin/design.md)、[bundled-plugins/builtin/implementation.md](../bundled-plugins/builtin/implementation.md)
