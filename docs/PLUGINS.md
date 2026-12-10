# プラグインガイド

スタジオごとに異なる部分（検証規則、ファイル形式、本文の記法、ステータスやレビューの保存先、セルの表示、外部サービスとの連携）は、プラグインで差し替えます。プラグインは、拡張ポイントの実装に `id` を付けて登録するファイルです。登録された実装のうちどれを使うかは、プロジェクト設定（`loc-studio.project.json`）の `use` で指定します。同梱の機能（`@loc-studio/builtin`）も同じ interface の実装です。

型定義は `packages/sdk/src/types.ts` が正です。この文書と食い違う場合は、型定義に従ってください。

## 文書の構成

プラグインを書くときは、このページを読んでから、作る種類のページを 1 つ読みます。ほかのページは、必要になったときに参照すれば十分です。

| 文書 | 内容 |
| --- | --- |
| このページ | 種類の選び方、作る手順、守る決まり、ID と名前、うまく動かないときの直し方 |
| [plugins/validator.md](plugins/validator.md) | バリデータ（本文、列の値、リソース全体の検証） |
| [plugins/syntax.md](plugins/syntax.md) | 本文の記法（変数、タグ、制御コードの検出方法） |
| [plugins/format.md](plugins/format.md) | フォーマット（ファイル形式の読み書き） |
| [plugins/tree.md](plugins/tree.md) | ツリープロバイダー（リソースの一覧と読み書き。外部 API など） |
| [plugins/column.md](plugins/column.md) | 列の定義と計算列 |
| [plugins/source.md](plugins/source.md) | 列ソース（ホストの DB、外部 API、レビュー） |
| [plugins/generator.md](plugins/generator.md) | 生成器（生成列の値） |
| [plugins/action.md](plugins/action.md) | アクション（ボタンやコマンドから実行する操作） |
| [plugins/hook.md](plugins/hook.md) | フック（書き込みの前後に呼ばれる処理） |
| [plugins/renderer.md](plugins/renderer.md) | 独自描画（セルの表示を差し替えるブラウザ用モジュール） |
| [plugins/glossary.md](plugins/glossary.md) | 用語ソース（用語集の用語をリソースとは別の場所から読み込む） |
| [plugins/progress.md](plugins/progress.md) | 進捗の計算（ツリーに表示するリソースの進捗率を、スタジオのルールで計算する） |
| [plugins/filter.md](plugins/filter.md) | 絞り込み（列の値の比較では表現できない条件で行を選ぶ） |
| [plugins/toolbar.md](plugins/toolbar.md) | ツールバーの部品（ツールバーに部品を追加するブラウザ用モジュール） |
| [plugins/host.md](plugins/host.md) | ホストの機能（`ctx.host`。DB、秘密情報、`fetch` など） |
| [plugins/settings.md](plugins/settings.md) | プラグインの設定（項目の宣言、プラグインごとの設定ファイル、設定画面での編集） |
| [plugins/loading.md](plugins/loading.md) | 読み込みのルール（プラグインフォルダと層、`plugin.json`、TypeScript、SDK の import） |
| [plugins/trust.md](plugins/trust.md) | 画面での信頼の確認、import の条件、個人のプラグインの制限 |
| [plugins/llm-authoring.md](plugins/llm-authoring.md) | LLM にプラグインを書かせるときに、そのまま読ませるルール（書き出し方、import、npm パッケージのバンドル、確認方法） |
| [bundled-plugins/](bundled-plugins/README.md) | 同梱のプラグイン（`@loc-studio/builtin`、`@loc-studio/plugin-llm`）の使い方、設定項目、設計、実装。同じ種類のプラグインを書くときの実装例としても読める |

## 拡張ポイントの種類

拡張ポイントは 13 種類あります。独自描画のモジュールだけはブラウザで動作し、ほかはサーバー側（Node）で動作します。

| やりたいこと | 種類 | 書き方 |
| --- | --- | --- |
| 本文や列の値を検査して問題を指摘する。ほかの行と比較して検査する | validator | [validator.md](plugins/validator.md) |
| 本文中の変数、タグ、制御コードを識別する | syntax | [syntax.md](plugins/syntax.md) |
| CSV / TSV 以外のファイル形式を読み書きする | format | [format.md](plugins/format.md) |
| リソースをフォルダ以外（外部の API など）から読み書きする | tree | [tree.md](plugins/tree.md) |
| 列を追加する。ほかの値から計算した値を列に表示する | column | [column.md](plugins/column.md) |
| 列の値をファイル以外（共有 DB、外部の API）に保存する。レビューの投稿を受け付ける | source | [source.md](plugins/source.md) |
| 生成列の値を作る（逆翻訳など） | generator | [generator.md](plugins/generator.md) |
| ボタンやコマンドでセルの値を変更する。外部のチケットへのリンクを作る | action | [action.md](plugins/action.md) |
| 書き込みの前後にスタジオのルールを追加する（書き込みを止める、状態を戻す、書き込む前にチェックアウトする） | hook | [hook.md](plugins/hook.md) |
| セルの表示を、自分で描画して差し替える | renderer | [renderer.md](plugins/renderer.md) |
| 用語集の用語を、リソースとは別の場所（外部の API、ほかの形式のファイル）から読み込む | glossary | [glossary.md](plugins/glossary.md) |
| ツリーに表示するリソースの進捗率を、スタジオのルール（何をもって完了とするか、重み）で計算する | progress | [progress.md](plugins/progress.md) |
| 列の値の比較では表現できない条件（同じ言語の 2 つの列を比較する、生成列がまだない）で行を絞り込む | filter | [filter.md](plugins/filter.md) |
| ツールバーに、スタジオのワークフローに合わせた選択欄やボタンを追加する | toolbar | [toolbar.md](plugins/toolbar.md) |

1 つのプラグインに、複数の種類の実装を含められます。種類ごとの `Plugin` のプロパティと、設定での指定場所は次のとおりです。

| 種類 | `Plugin` のプロパティ | interface | 設定（`loc-studio.project.json`）で選ぶ場所 |
| --- | --- | --- | --- |
| validator | `validators` | `Validator` | `validators: ["<id>"]`、または `validators: [{ "use": "<id>", "options": {}, "severity", "languages", "columns" }]` |
| syntax | `syntaxes` | `TextSyntax` | `syntaxes: ["<id>"]` |
| format | `formats` | `Format` | `formats: [{ "use": "<id>", "match": "<glob>", "options": {} }]` |
| tree | `trees` | `TreeProvider` | `tree: { "use": "<id>", "options": {} }` |
| column | `columns` | `ColumnDef` | `columns: [{ "use": "<id>", "id": "<列 ID>", ...上書き }]` |
| source | `sources` | `ColumnSource` | 列の `source: "<id>"`。`sources: { "<名前>": { "use": "<id>", "options": {} } }` で名前と `options` を付け、列の `source` にその名前を指定してもよい |
| generator | `generators` | `Generator` | `generators: { "<名前>": { "use": "<id>", "options": {} } }` と、生成列の `generator: "<名前>"` |
| action | `actions` | `Action` | `actions: ["<id>"]`。レビューの転載先は `review.targets: ["<id>"]` |
| hook | `hooks` | `WorkflowHook` | `hooks: ["<id>"]`、または `hooks: [{ "use": "<id>", "options": {} }]` |
| renderer | `renderers` | `CellRenderer` | 列の `renderer: "<id>"`（セルの表示）。列の `open: { "renderer": "<id>" }`（セルを開いた画面） |
| glossary | `glossaries` | `GlossaryProvider` | `glossaries: [{ "use": "<id>", "options": {} }]` |
| progress | `progress` | `ProgressCalculator` | `grid: { "progress": "<id>" }`、または `grid: { "progress": { "use": "<id>", "options": {} } }` |
| filter | `filters` | `RowFilterDef` | `filters: ["<id>"]`、または `filters: [{ "use": "<id>", "id": "<欄の名前>", "label": "<ボタンの名前>", "options": {} }]` |
| toolbar | `toolbarItems` | `ToolbarItem` | `toolbar: { "show": ["<id>"] }`、または `toolbar: { "show": [{ "use": "<id>", "group": "<まとまり>", "options": {} }] }`（標準の部品 `builtin.toolbar.*` は書かなくても並ぶ。消すときは `hide`） |

設定の `options` は、実装の関数が呼ばれるたびに `ctx.options` として渡されます。設定の書き方の詳細は [CONFIG.md](CONFIG.md#use-と-options) を参照してください。

次のことは、プラグインを書かなくても設定だけで実現できます。

| やりたいこと | 設定 |
| --- | --- |
| ステータスやレビューの選択肢、表示名、色を変更する | 列の `type.enum` を上書きする（[CONFIG.md の列挙の選択肢](CONFIG.md#列挙enumの選択肢)） |
| どの状態からどの状態に変更できるか、その値を誰が選べるかを決める | 選択肢の `from` と `roles`（同じ節） |
| 役割を追加する。役割ごとに、操作できる列、見えるリソース、実行できるアクションを制限する | `roles`（[CONFIG.md の roles](CONFIG.md#roles)） |
| 編集画面で参照する言語と列、本文の長さの数え方を変更する | `editor`（[CONFIG.md の editor](CONFIG.md#editor)） |
| 値をリンク、進捗バー、色見本、タグで表示する | 列の `display`（[CONFIG.md の同梱の見せ方](CONFIG.md#同梱の見せ方display)） |
| CSV / TSV の見出しと言語を対応づける | `formats[].options`（[CONFIG.md の formats](CONFIG.md#formats)） |
| 共有 DB に保存する列を追加する | `{ "id": "...", "kind": "meta", "scope": "entry", "type": "string", "source": "builtin.db" }`（[CONFIG.md の columns](CONFIG.md#columns)） |
| 文字数の列を表示する | `{ "use": "builtin.length", "id": "length" }` |
| LLM で翻訳した値を生成列に表示する（機械翻訳、逆翻訳） | `llm.translation` の列と `llm.translate`（[CONFIG.md の generators](CONFIG.md#llm-で機械翻訳と翻訳の評価をする)） |
| LLM に、訳文を原文と比較して OK / WARNING / NG で判定させる | `llm.evaluation` の列と `llm.evaluate`（同じ節） |
| LLM に渡すプロンプトを変更する | 設定画面の「プラグイン設定」（[CONFIG.md](CONFIG.md#プロンプトなどの設定プラグインの設定)） |
| 用語集を作る（用語集のリソース、行の用語の印、ツリー外の CSV / TSV）。本文の用語を色分けし、機械翻訳に訳語を渡す | `tree.options.glossary`、`formats[].options.term`、`glossaries` の `builtin.csvGlossary`、記法 `builtin.glossary`（[GLOSSARY.md](GLOSSARY.md)） |

## 作る手順

英語の本文に `...` があれば警告するバリデータを例に、ファイルを配置してから動作を確認するまでの手順を示します。ほかの種類でも、手順 2 のコードと手順 3 の設定箇所が変わるだけで、流れは同じです。

コマンドは loc-studio のリポジトリのルートで実行します。事前に `npm install` と `npm run build` を実行しておいてください（Node.js 22.13 以上）。`<プロジェクト>` は、`loc-studio.project.json` があるフォルダのパスです。

試すときは `examples/sample-project` のコピーを使います。元のフォルダに対して `status` などを実行すると、データベースのフォルダ `.loc-studio/` が作成されてしまうためです。

```sh
# bash
cp -r examples/sample-project /tmp/sample-project
```

```powershell
# PowerShell
Copy-Item -Recurse examples/sample-project $env:TEMP/sample-project
```

### 1. 種類を決める

[拡張ポイントの種類](#拡張ポイントの種類)の表から選びます。この例は本文の検査なので、validator です。

### 2. プラグインのファイルを置く

`<プロジェクト>/loc-studio-plugins/` の直下にファイルを 1 つ作成します。サブフォルダ内に置いたファイルは読み込まれません。ファイル名は自由です（`_` か `.` で始まる名前、`.d.ts`、`*.test.*` は無視されます）。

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

このファイルの要点は 3 つです。

- 既定のエクスポート（`export default`）で、プラグインのオブジェクトを書き出します。
- `validators` プロパティに、バリデータの実装を並べます。プロパティ名は種類ごとに決まっています（上の表）。
- 実装に `id` を付けます。設定では、この `id` で実装を選びます。

TypeScript のファイルはそのまま読み込まれます。ビルドは不要です。

### 3. 設定で選ぶ

`<プロジェクト>/loc-studio.project.json` の `validators` 配列に、手順 2 の `id` を追加します。

```json
"validators": [
  "builtin.placeholders",
  { "use": "mystudio.asciiEllipsis", "languages": ["JaEnglish"] }
]
```

ファイルを配置しただけでは、実装は使われません。手順 2 だけを済ませた状態では、プラグインは読み込まれて `plugins` の一覧に表示されますが、`validate` はこのバリデータの指摘を 1 件も出力しません。

記法とフォーマットだけは扱いが異なります。設定に `syntaxes` を書いていないプロジェクトでは登録されたすべての記法（用語集を使う記法を除く）が、`formats` を書いていないプロジェクトでは登録されたすべてのフォーマットが使われます。サンプルプロジェクトのように `syntaxes` と `formats` を書いているプロジェクトでは、ほかの種類と同じく、設定への追加が必要です。

### 4. コマンドラインで確かめる

読み込まれたことを `plugins` で確認します。

```sh
node apps/cli/dist/index.js plugins --project <プロジェクト>
```

出力の「プラグイン」に手順 2 の `name` が、「登録された実装」の `validator` に手順 2 の `id` が表示されていれば、読み込まれています。

```
プラグイン:
  ...
  mystudio-ellipsis  1.0.0  [project]  <プロジェクト>/loc-studio-plugins/ascii-ellipsis.ts

登録された実装:
  ...
  validator:
    ...
    mystudio.asciiEllipsis  <- mystudio-ellipsis [project]
```

読み込めなかったプラグインは「読み込みエラー」に、設定の誤りは「警告」に表示されます。読み込みエラーがあると、`plugins` の終了コードは 1 になります。

続けて、動作を確認します。確認方法は種類ごとに異なり、各ページの「確かめ方」に記載しています。バリデータは `validate` で確認します。

```sh
node apps/cli/dist/index.js validate --project <プロジェクト> --resources "**/chapter01.csv"
```

サンプルプロジェクトでは、次の 2 行が出力に追加されます。

```
  warning CH01_INTRO_002  JaEnglish  mystudio.asciiEllipsis  ascii-ellipsis  「...」の代わりに「…」を使ってください
  warning CH01_CHOICE_001B  JaEnglish  mystudio.asciiEllipsis  ascii-ellipsis  「...」の代わりに「…」を使ってください
```

`validate` は、重要度が error の指摘が 1 件でもあると終了コード 1 で終了します。サンプルプロジェクトには同梱のバリデータが検出する error が元からあるため、この例でも終了コードは 1 です。

### 5. 画面で信頼する

ローカルモードの画面は、プロジェクトのフォルダと個人のフォルダにあるプラグインを、利用者が信頼するまで読み込みません。プロジェクトを開くと確認ダイアログが表示されるので、ファイルの一覧を確認して信頼します。あとから信頼する場合は、上部バーの「プラグイン」で開くダイアログにある「未信頼のプラグイン」の「信頼する」を押します。

プラグインのファイルを書き換えると、もう一度確認が必要になります。CLI と Web モードでは、確認なしで読み込みます。信頼の確認には import の書き方に関する条件があり、[plugins/trust.md](plugins/trust.md) にまとめています。

## 守る決まり

1. 入口のファイルは、`export default` でプラグインを書き出します。書き出せるのは、`Plugin` のオブジェクト、`Plugin` を返す関数（`async` でもよい）、`Plugin` の配列のいずれかです。
2. プラグインの `name` を指定します。省略すると、ファイル名（拡張子なし）またはフォルダ名になります。
3. 実装の `id` は、`mystudio.lineWidth` のように「スタジオ名 + `.` + 実装名」の形式にします。`builtin.` と `llm.` で始まる `id` は、同梱のプラグインが使用しています。同じ種類で同じ `id` を登録すると、あとから読み込まれた層の実装が前の実装を上書きし、警告が出ます。
4. 種類ごとの必須項目（下の表）をすべて指定します。1 つでも不足していると、そのファイルのプラグイン全体が登録されません。
5. 実装を使うには、設定の `use` で選びます（[作る手順の 3](#3-設定で選ぶ)）。
6. 本文中の位置（`range`）は、UTF-16 のインデックスで指定します。`end` の位置の文字は範囲に含まれません。JavaScript の文字列のインデックス（`String.prototype.slice` の引数）と同じです。
7. バリデータと生成器の `version` は、結果が変わる修正をしたら上げます。`version` は結果のキャッシュキーに含まれるため、上げないと古い結果が残ります。
8. 接続キーなどの秘密情報は、設定ファイルやコードに書かず、`ctx.host.secrets.get("<名前>")` で取得します。プラグインの `secrets` に名前を宣言すると、設定画面の「秘密情報」に入力欄が表示されます（[plugins/host.md](plugins/host.md#秘密情報を宣言する設定の画面に欄を出す)）。ログやエラーメッセージにも出力しません（[host.md](plugins/host.md)）。
9. 1 つのプラグインを複数のファイルに分ける場合は、フォルダ形式（`loc-studio-plugins/<名前>/index.ts`）にするか、補助ファイルの名前を `_` で始めます（`_shared.ts` など）。プラグインフォルダの直下にあるコードのファイルは、名前が `_` か `.` で始まるものを除いて、それぞれが 1 つのプラグインとして読み込まれるためです。補助ファイルをそのまま置くと、「既定のエクスポート（export default）がありません。」という読み込みエラーになります。
10. import できるのは、プラグインフォルダ内のファイル（相対 import）、Node の組み込みモジュール、`@loc-studio/sdk`、プラグイン自身の `node_modules` にあるパッケージです。画面のローカルモードは、これ以外の import を含むプラグインを読み込みません（[trust.md](plugins/trust.md)）。
11. 独自描画とツールバーの部品のブラウザ用モジュールは、JavaScript（`.js` / `.mjs`）で書き、フォルダ形式のプラグインの中に置きます（[renderer.md](plugins/renderer.md)、[toolbar.md](plugins/toolbar.md)）。

種類ごとの必須項目は次のとおりです。どの種類でも、このほかに `id`（空でない文字列）が必要です。

| 種類 | 必須の関数 | 必須の文字列 |
| --- | --- | --- |
| validator | `validate` か `validateResource` のどちらか | `label` `version` |
| syntax | `tokenize` | |
| format | `match` `parse` `apply` | |
| tree | `list` `read` `write` | |
| column | | `kind` `scope` |
| source | `load` `save` | `saveMode` |
| generator | `cacheParams` `input` `run` | `version` |
| action | `run` | `label` `target` |
| hook | `before` か `after` のどちらか | |
| renderer | | `module`（プラグインフォルダからの相対パス） |
| glossary | `terms` | |
| progress | `calculate` | |
| filter | `columns` `test` | `label` `scope`（`entry` か `language`） |
| toolbar | | `label` と、`module`（プラグインフォルダからの相対パス）か `component`（アプリに組み込みの部品の名前）のどちらか一方 |

## ID と名前

設定とコードには、役割の似た名前がいくつか登場します。取り違えると、「登録されていません」という警告が出たり、値を読めなくなったりします。

| 名前 | 決める場所 | 使う場所 | 例 |
| --- | --- | --- | --- |
| プラグインの `name` | プラグインのコード | `plugins` の一覧と警告の表示 | `mystudio-ellipsis` |
| 実装の `id`（登録 ID） | プラグインのコードの各実装 | 設定の `use` | `mystudio.asciiEllipsis` |
| 列の ID | 設定の `columns[].id`。省略すると列の登録 ID | セル ID、レビュー列の `of`、バリデータとアクションの `columns`、CLI の `generate <列 ID>`、DB の記録 | `text`、`textStatus` |
| セル ID | 列の ID と言語の ID から決まる。言語ごとの列は `<列 ID>@<言語 ID>`、行に 1 つの列は `<列 ID>` | CLI の `set`、サービス層の `setCell` など | `textStatus@ko`、`priority` |
| 列ソースの名前 | 設定の `sources` のキー | 列の `source`。この名前が `sources` になければ、列ソースの登録 ID として検索される | `tracker` |
| 生成器の名前 | 設定の `generators` のキー | 生成列の `generator`。この名前が `generators` になければ、生成器の登録 ID として検索される | `rev` |
| 名前空間 | プラグインのコード | `ctx.host.db.cells("<名前空間>")` などの引数。共有 DB 内の保存場所を分ける | `mystudio.memo` |
| 言語の ID | 設定の `languages[].id` | `languages` の指定、セル ID | `ja`、`JaEnglish` |

列の ID は、登録 ID とは別のものです。設定で `{ "use": "builtin.text", "id": "text" }` と書いた列の ID は `text` であり、バリデータやアクションの `columns: ["text"]` が指すのはこの ID です。

## うまく動かないとき

まず `plugins` を実行して、「読み込みエラー」と「警告」を確認します。`--json` を付けると、機械可読な形式で出力されます。

```sh
node apps/cli/dist/index.js plugins --project <プロジェクト>
```

| 症状 | 原因 | 直し方 |
| --- | --- | --- |
| `plugins` の「プラグイン」に表示されず、エラーもない | 配置場所が対象外。プラグインフォルダのサブフォルダ内にある、名前が `_` か `.` で始まる、`*.test.*` や `.d.ts` である、フォルダに `plugin.json` も `index.*` もない、のいずれか | `<プロジェクト>/loc-studio-plugins/` の直下に置く。フォルダ形式なら `index.ts` を作る。「探したプラグインフォルダ」に表示されるパスが、配置した場所と一致するか確認する |
| 読み込みエラー「既定のエクスポート（export default）がありません。」 | `export const plugin = ...` のように、名前付きエクスポートで書き出している | `export default` で書き出す |
| `plugins` の「プラグイン」に、ファイル名かフォルダ名を名前とする、版が `-` のプラグインとして表示され、「登録された実装」には何も表示されない。エラーもない | 既定のエクスポートが、プラグインを包んだオブジェクトになっている。`export default { plugin: ... }` と書いた、CommonJS に変換したファイル（`exports.default = ...`）を `.cjs` で置いた、CommonJS 形式でバンドルした、のいずれか | プラグインのオブジェクトそのものを `export default` で書き出す。バンドルは ES モジュール形式にする（[llm-authoring.md](plugins/llm-authoring.md#入口のファイルの書き方)） |
| 読み込みエラー「validators[0]（"x"） に関数 validate がありません。」「validators[0]（"x"） の version は文字列にしてください。」 | 必須項目が不足している | [守る決まり](#守る決まり)の表の項目を追加する |
| 読み込みエラー「validators は配列にしてください。」 | プロパティに配列以外の値を指定している | `validators: [ ... ]` のように配列にする |
| 読み込みエラー「Cannot find module '...'」 | import したパッケージまたはファイルが見つからない | 相対パスを確認する。パッケージはプラグイン自身の `node_modules` に置く |
| 読み込みエラー「プラグイン API の版 2 には対応していません（このアプリの版は 1）。」 | `apiVersion` がアプリの版と異なる | `apiVersion` を `1` にするか、省略する |
| `plugins` の「登録された実装」には表示されるが、検証や表に反映されない | 設定で選んでいない | 設定の `use` に `id` を指定する（[拡張ポイントの種類](#拡張ポイントの種類)の表） |
| 警告「設定の validators[5] にある validator "x" は登録されていません（使える validator: ...）。」 | 設定の `id` の書き間違い。または、そのプラグインが読み込みエラーになっている | 警告の「使える validator」の一覧にある `id` と照らし合わせる。読み込みエラーがあれば先に修正する |
| 警告「設定の columns[4] の列 "x" は登録されていません（使える列: ...）。この列は表示しません。」 | `columns` の `use` が列の登録 ID と異なる | プラグインの `columns` の `id` と同じ文字列にする |
| 警告「設定の columns[7]（"m1"） の出所 "x" は、設定の sources にも登録された列ソースにもありません。」 | 列の `source` が、`sources` のキーにも列ソースの登録 ID にもない | `source` を、`sources` のキーか列ソースの `id` に合わせる |
| `run` が「アクション "x" は設定の actions にありません（使えるアクション: ...）。」で終了する（終了コード 2） | 登録はされているが、設定の `actions` に指定していない | 設定の `actions` に `id` を追加する |
| `generate` が「生成列 "x" の生成器 "y" が見つかりません（設定の generators と登録された生成器を確認してください）。」で終了する（終了コード 2） | 生成列の `generator` が、`generators` のキーにも生成器の登録 ID にもない | 生成列の `generator` を `generators` のキーに合わせる |
| 警告「validator "x" をプラグイン "A" が上書きしました（元はプラグイン "B"）。」 | 同じ種類の同じ `id` が 2 回登録された | 意図した上書きでなければ、`id` を変更する |
| CLI では動くが、画面では動かない | 画面のローカルモードで、プラグインを信頼していない | 「プラグイン」ダイアログで「信頼する」を押す |
| 読み込みエラー「信頼の確認の条件を満たさないため読み込みません: ...」（画面だけ） | import の書き方が、信頼の確認の条件を満たしていない | エラーに示された行を、[trust.md](plugins/trust.md) の条件に合わせて修正する |
| ファイルを書き換えたのに、画面に反映されない | 画面は、開いたときに読み込んだプラグインを使い続ける | 「プラグイン」ダイアログの「プラグインを再読み込み」を押す（Web モードでは manager だけが実行できます）。CLI は毎回読み込み直します |

CLI の `plugins` の「警告」に表示されるのは、`tree`、`formats`、`syntaxes`、`validators`、`hooks`、`glossaries`、`sources`、`columns` の `use`、列の `source` と `renderer` の誤りです。`actions`、`review.targets`、生成列の `generator` の誤りは、`plugins` には表示されません。CLI では `run` や `generate` を実行したときにエラーになり、画面では「警告とエラー」に「設定の actions にあるアクション "x" は登録されていません。」のように表示されます。

壊れたプラグインがあっても、ほかのプラグインは読み込まれます。実行時の失敗は、次のように表示されます。

- バリデータが例外を投げると、`validator-failed`（error）の指摘になります。ほかのバリデータは動作を続けます。
- アクションや生成器の例外は、アクションの名前や行のキーを含むメッセージとして、画面の通知と CLI の標準エラー出力に表示されます。`LOC_STUDIO_DEBUG=1` を設定すると、CLI はスタックトレースも出力します。
- 計算列の `compute` が投げた例外は、そのセルにエラーの印として表示されます。
- 独自描画が失敗すると、そのセルだけが既定の表示に戻り、`!` の印が付きます。印にマウスカーソルを合わせると理由が表示されます。後片付けの失敗は、ブラウザのコンソールに出力されます。
- `ctx.host.log(message)` は、標準エラー出力に書き込みます。

画面では、上部バーの「プラグイン」で、`plugins` と同じ内容（読み込んだプラグイン、探したフォルダ、エラーと警告）を確認できます。下部のステータスバーの「設定とファイルの警告」にも、プラグインのエラーと設定の警告が表示されます。

## 例を確かめた範囲

この文書群のコード例は、`examples/sample-project` の一時コピーに配置し、設定を追加して、実際に動かして確認したものです。2026-11-15 に Windows 11（Node.js 26.5.1）で、文書からコードを取り出して配置し直し、下の表の「Windows」の列の内容をもう一度実行しました。結果は、各ページの「確かめ方」に記載した出力と同じでした。

| 例 | ページ | 確かめ方 | Windows でのやり直し |
| --- | --- | --- | --- |
| バリデータ | [validator.md](plugins/validator.md) | CLI: `plugins`、`validate` | 同じ |
| 記法 | [syntax.md](plugins/syntax.md) | CLI: `plugins`、`validate` | 同じ |
| フォーマット | [format.md](plugins/format.md) | CLI: `tree`、`validate`、`run`、`save` | 同じ |
| ツリー（フォルダ 1 つを並べる例） | [tree.md](plugins/tree.md) | CLI: `tree`。サービス層: `setText`、`save`（外部で書き換えたあとの保存を含む） | Windows で初めて確認した |
| ツリー、外部 API の列ソース | [tree.md](plugins/tree.md)、[source.md](plugins/source.md) | モック API と CLI: `tree`、`status`。保存と競合は `packages/server/src/remote-example.test.ts` | CLI の `tree` と `status`、トークンがないときのエラー |
| 計算列 | [column.md](plugins/column.md) | サービス層: `rows`。CLI: `plugins`。CLI の `query` で値を読む確認方法は、2026-11-30 に追加して確認した（`max` が 1 の場合） | 同じ（`max` が 0 の場合） |
| 列と列ソース | [source.md](plugins/source.md) | CLI: `set`。サービス層: `rows` | 同じ |
| レビューの列ソース | [source.md](plugins/source.md) | サービス層: `postReview`、`reviews`、`rows` | 同じ |
| 生成器 | [generator.md](plugins/generator.md) | CLI: `generate`（`--dry-run`、本実行、再実行） | 同じ |
| アクション（セル） | [action.md](plugins/action.md) | CLI: `run`、`save` | 同じ |
| アクション（レビューの転載先） | [action.md](plugins/action.md) | サービス層: `postReview`（`forward: true`） | 同じ |
| 独自描画 | [renderer.md](plugins/renderer.md) | 本番ビルドのサーバー: `trustPlugins`、`info`、`GET /api/renderer/<id>`。jsdom で `render`。headless の Chrome で表示 | 信頼のあとに `info().renderers` に含まれることと、列の値の保存だけ |
| ツールバーの部品 | [toolbar.md](plugins/toolbar.md) | 2026-12-09 に追加。文書からコードを取り出して配置し、CLI: `plugins`。サービス層: `info().toolbarItems`、`rendererModule(id, "toolbar")`。同じモジュールを登録した `sample_projects/label-json` を、本番ビルドのサーバーと headless の Chrome で操作（言語を選んで絞り込む、解除する）。同日、標準の部品を同梱のプラグインの部品にし、設定の `toolbar` を並べる部品の一覧に変えて、同じ確認をやり直した | 同じ（追加時に Windows で確認） |
| フォルダ形式での npm パッケージの import | [loading.md](plugins/loading.md) | CLI: `plugins`、`validate`。サービス層: 信頼の確認付きの読み込み | Windows で初めて確認した |
| npm パッケージのバンドルと、ES モジュールだけを配布するパッケージ（string-width 9.0.0）の import | [llm-authoring.md](plugins/llm-authoring.md) | CLI: `plugins`、`validate`。コア: 信頼の確認付きの読み込み（`loadPluginDirs`） | 2026-11-30 に Windows で初めて確認した |

サービス層を `pluginTrust: "prompt"`（画面のローカルモードと同じ）で開き、設定ファイルとプラグインを信頼したあとに、この文書群のすべての例と、`examples/sample-project`、`examples/remote-project` のプラグインが読み込みエラーなしで読み込まれることも確認しました。TypeScript の例は、`strict`、`noUncheckedIndexedAccess`、`verbatimModuleSyntax` を有効にした `tsc` で、SDK の型に対する型チェックが通ることを確認しています。どちらも、Windows でやり直して同じ結果でした。

次のことは、実際に動かして確認していません。

- 画面（ブラウザ）での、これらのプラグインの動作と、信頼のダイアログの操作。説明はコードに基づいています。独自描画は、headless の Chrome で表示だけを確認しました。
- 自作のツリープロバイダーと外部 API の列ソースの、実際の外部サービスに対する動作。確認したのはモック API だけです。
- 別のコピーの SDK が読み込まれる環境（バンドルした画面のビルドなど）での、エラークラスの照合（[loading.md](plugins/loading.md#sdk-の-import)）。
