# @loc-studio/builtin の使い方

`@loc-studio/builtin` は、プロジェクトフォルダ内の CSV / TSV の読み書き、本文中の変数とタグの識別、本文の検証、進捗ステータスとレビューの共有 DB への記録を行う実装をまとめた同梱プラグインです。設定に指定できる値の一覧は [settings.md](settings.md) を参照してください。

コマンドは loc-studio リポジトリのルートで実行します（事前に `npm install` と `npm run build` を済ませておきます）。`<プロジェクト>` は `loc-studio.project.json` が置かれたフォルダのパスです。

## 登録される実装

| 種類 | ID | 機能 |
| --- | --- | --- |
| ツリー | `builtin.globTree` | プロジェクトフォルダを走査してリソース（ファイル）の階層を構築し、リソースの読み書きと作成を行う |
| フォーマット | `builtin.csv`、`builtin.tsv` | CSV（`.csv`）と TSV（`.tsv`）を行単位で解析し、変更したフィールドだけを書き戻す |
| 記法 | `builtin.braces`、`builtin.printf`、`builtin.tags`、`builtin.glossary` | 本文中の `{name}`、`%s`、`<b>` などを変数やタグとして識別する。`builtin.glossary` は用語集の用語に印を付ける |
| バリデータ | `builtin.placeholders`、`builtin.tagBalance`、`builtin.maxLength`、`builtin.whitespace`、`builtin.untranslated` | 変数とタグの過不足、タグの対応、文字数上限、空白、未翻訳を指摘する |
| 列ソース | `builtin.db`、`builtin.reviews` | 列の値を共有 DB に保存する。レビュー投稿を共有 DB に追記する |
| 列 | `builtin.key`、`builtin.text`、`builtin.textStatus`、`builtin.reviewStatus`、`builtin.length` | キー、本文、進捗ステータス、レビュー、文字数の各列定義 |
| 用語ソース | `builtin.csvGlossary` | ツリー外に置いた CSV / TSV を用語集として読み込む |
| ツールバーの部品 | `builtin.toolbar.search` など 23 個 | 標準のツールバーの部品（検索欄、条件、列で絞り込む、行の追加と削除、行の高さなど）。設定に何も書かなくても並び、設定の `toolbar` の `hide` で消せる |

ツリーの `glossary`（用語集にするリソース）と CSV / TSV の `term`（行の用語の印）もこのプラグインの options です。用語集の使い方は [GLOSSARY.md](../../GLOSSARY.md) を参照してください。

フック、アクション、生成器、独自描画はこのプラグインには含まれません。

## 設定を書かずに使える範囲

言語定義だけを書いた設定ファイルでもプロジェクトを開けます。ツリー、フォーマット、記法は設定を省略すると同梱の実装が自動的に使われるためです。

`<プロジェクト>/loc-studio.project.json`:

```json
{
  "languages": [
    { "id": "ja", "label": "日本語" },
    { "id": "en", "label": "English", "basedOn": "ja" }
  ]
}
```

`<プロジェクト>/text/main.csv`:

```csv
key,ja,en
HELLO,こんにちは、{name}さん,"Hello, {name}"
BYE,さようなら,
BOLD,<b>重要</b>,<b>Important
SPACE,保存しますか？, Save?
```

この状態では次の挙動が既定として適用されます。

- プロジェクトフォルダ配下の拡張子 `.csv` と `.tsv`（小文字）のファイルがリソースになります（`node_modules`、`.git`、`.loc-studio`、`loc-studio-plugins` 配下は除外されます）。
- CSV の先頭列がキーになり、見出しが言語 ID と一致する列がその言語の本文として読み込まれます。
- 表には「キー」と「本文」の 2 列が表示されます。
- バリデータは未選択のため、検証を行っても指摘は出ません。

```
$ node apps/cli/dist/index.js tree --project <プロジェクト>
minimal/
  text/
    main.csv  4 件  [builtin.csv]
$ node apps/cli/dist/index.js validate --project <プロジェクト>
検証したセル: 8（問題のあるセル: 0）、リソース: 1
error 0 / warning 0 / info 0
```

（`minimal` はこの例におけるプロジェクトフォルダ名です。）

## ツールバーに並べる部品を選ぶ

設定に `toolbar` を書かなければ、標準の部品がすべて並びます。ワークフローで使わない部品は、`toolbar` の `hide` に ID を書いて消します。ほかの部品は、何も書かなくても並んだままです。

```json
"toolbar": { "hide": ["builtin.toolbar.rowStates", "builtin.toolbar.undo"] }
```

この例は、「状態で絞り込む」の同梱のボタン 4 つ（`builtin.toolbar.rowStates.untranslated` など）と、「元に戻す」「やり直す」を消します。ID の前半だけを書くと、その下の部品をまとめて消せます。

スタジオのプラグインの部品を足すときは `show` に書きます。標準の部品を `show` に書くと、別のまとまりに移せます。部品の ID は [settings.md のツールバーの部品](settings.md#ツールバーの部品)、書き方の一覧と決まりは [CONFIG.md の toolbar](../../CONFIG.md#toolbar) にあります。

## 検証を選ぶ

バリデータは設定の `validators` に ID を指定したものだけが動作します。次の設定は 5 つすべてを有効にし、英語の本文にのみ 8 文字の上限を設定する例です。

```json
"validators": [
  "builtin.placeholders",
  "builtin.tagBalance",
  { "use": "builtin.maxLength", "options": { "max": 8 }, "languages": ["en"] },
  "builtin.whitespace",
  "builtin.untranslated"
]
```

```
$ node apps/cli/dist/index.js validate --project <プロジェクト>
text/main.csv
  warning BYE  en  builtin.untranslated  empty  訳文が空です。
  error   BOLD  en  builtin.placeholders  placeholder-missing  原文にある </b> が足りません（原文 1 個、訳文 0 個）。
  error   BOLD  en  builtin.tagBalance  tag-unclosed  <b> が閉じられていません。
  error   BOLD  en  builtin.maxLength  too-long  文字数が上限を超えています（9 文字、上限 8 文字）。
  warning SPACE  en  builtin.whitespace  leading-space  先頭に空白があります。

検証したセル: 8（問題のあるセル: 3）、リソース: 1
error 3 / warning 2 / info 0
```

各バリデータの検査内容は次のとおりです。

| バリデータ | 検査内容 | 上の例で指摘された理由 |
| --- | --- | --- |
| `builtin.placeholders` | 基準言語（`basedOn`）の本文と比較して変数とタグの数が一致するか | `BOLD` の英語に `</b>` がない |
| `builtin.tagBalance` | 開始タグと終了タグが対応し、入れ子の順序が正しいか | `BOLD` の英語の `<b>` が閉じていない |
| `builtin.maxLength` | 文字数が上限を超えていないか。既定では変数とタグを除いた部分を数える | `<b>Important` の本文部分は `Important` の 9 文字 |
| `builtin.whitespace` | 先頭と末尾の空白、連続する半角スペース | `SPACE` の英語が空白で始まっている |
| `builtin.untranslated` | 訳文が空、または原文と同一か | `BYE` の英語が空 |

`builtin.placeholders` と `builtin.untranslated` は基準言語と比較する検証のため、`basedOn` を持たない言語（原文言語）には指摘を行いません。変数とタグの識別方法は設定の `syntaxes` で選んだ記法で決まります（省略時は同梱の 3 記法すべて）。本文中の `%s` を変数として扱いたくない場合は、`"syntaxes": ["builtin.braces", "builtin.tags"]` のように使用する記法だけを列挙します。

行ごとに異なる文字数上限を使うには、CSV に上限列を設けてフォーマットの `columns` でマッピングします（[CSV の見出しを言語と列に対応させる](#csv-の見出しを言語と列に対応させる)）。空白の指摘には修正案が付随しており、画面の編集モーダルでは検証結果の横に「先頭の空白を削除」などのボタンが表示されます。

## 進捗ステータス、レビュー、文字数の列を出す

表には設定の `columns` に並べた列が表示されます。同梱の列は `use` で選択し、短い `id` を付けます。

```json
"columns": [
  { "use": "builtin.key", "id": "key" },
  { "use": "builtin.text", "id": "text" },
  { "use": "builtin.length", "id": "length" },
  { "use": "builtin.textStatus", "id": "textStatus" },
  { "use": "builtin.reviewStatus", "id": "reviewStatus", "of": "text" }
]
```

`columns` を記述すると指定した列だけが表示されます。キーと本文の列も明記しなければ表示されません。

| 列 | 表示名 | 値 | 値の保存先 |
| --- | --- | --- | --- |
| `builtin.textStatus` | テキスト | 未着手（`todo`）、作業中（`wip`）、確定（`done`）。未設定のセルは未着手 | 共有 DB（`builtin.db`） |
| `builtin.reviewStatus` | レビュー | 未レビュー（`none`）、レビュー中（`doing`）、差し戻し（`back`）、承認（`ok`）。未設定のセルは未レビュー | 共有 DB（`builtin.reviews`）。投稿の履歴 |
| `builtin.length` | 文字数 | 本文の文字数（未保存の編集を含む） | 保存しない（表示時に計算） |

進捗ステータスは画面上ではセルのドロップダウンから選択します。変更した時点で共有 DB（既定では `<プロジェクト>/.loc-studio/meta.db`）に保存され、CSV ファイル自体は変更されません。CLI では `set` コマンドで更新できます。

```
$ node apps/cli/dist/index.js set textStatus@en done --resource text/main.csv --keys HELLO,BYE --project <プロジェクト> --user alice
text/main.csv textStatus@en = done: 更新 2 / ブロック 0
$ node apps/cli/dist/index.js status --project <プロジェクト>
text/main.csv
  エントリ 4 / 未保存 0 / 問題 error 3 warning 2 info 0
  textStatus: ja 0/4 (0%)  en 2/4 (50%)
  reviewStatus: ja 0/4 (0%)  en 0/4 (0%)
```

進捗の分子に計上されるのは「確定」と「承認」です（選択肢の `complete`）。選択肢にない値を指定すると「列 "textStatus" に "nope" は選べません（選択肢: todo, wip, done）。」というエラーで拒否されます。

進捗ステータスには設定時点の本文の版が併せて記録されます。後から本文が変更されるとステータスに「変更あり」の印が付き、進捗の分子からは除外されます。

レビューは値を直接上書きする列ではなく、判定とコメントの投稿を積み重ねる列です。画面ではレビュー列のセルから投稿パネルを開いて投稿します（[GETTING-STARTED.md のレビューの投稿](../../GETTING-STARTED.md#レビューの投稿)）。セルには最新投稿の判定、投稿者、コメントが表示されます。「差し戻し」ではコメント入力が必須です。CLI の `set` コマンドでは更新できず、「列 "reviewStatus" はレビュー列です。判定は postReview で投稿してください。」というエラーになります。

選択肢の名前、色、項目数はスタジオの運用に合わせて変更できます。`use` と同じオブジェクトに `type` を書くと選択肢を丸ごと置き換えられます（[CONFIG.md の列挙の選択肢](../../CONFIG.md#列挙enumの選択肢)）。本文列に `text` 以外の `id` を付けた場合は、レビュー列の `of` にも同じ `id` を指定します。

## 自分の列の値を共有 DB に置く

`builtin.db` は同梱のステータス列専用ではありません。列の `source` に `builtin.db` を指定すれば、任意の独自列の値を共有 DB に保存できます。次は行ごとに 1 つのメモを持たせる列の例です。

```json
{ "id": "memo", "kind": "meta", "scope": "entry", "label": "メモ", "type": "string", "source": "builtin.db" }
```

```
$ node apps/cli/dist/index.js set memo "店の看板" --resource text/main.csv --keys BOLD --project <プロジェクト> --user alice
text/main.csv memo = 店の看板: 更新 1 / ブロック 0
$ node apps/cli/dist/index.js query --project <プロジェクト> --where "memo is not empty" --limit 5 --columns memo,length@ja
条件に一致する行: 1 / 4 行（原文 9 文字 / 1 語）
  text/main.csv: 1 / 4

行:
  text/main.csv  BOLD
    memo: 店の看板
    length@ja: 9
```

値はリソース ID、行キー、列 ID、言語の組で記録されます。画面や `entry rename` で行キーを変更すると値は新しいキーへ引き継がれます。行を削除しても値は DB に残るため、同じキーの行を再度追加すると元の値が復元されます。

## CSV の見出しを言語と列に対応させる

ファイルの見出しが言語 ID と一致しない場合は設定の `formats` で対応づけます。次は `examples/sample-project` の設定例です。

```json
"formats": [
  {
    "use": "builtin.csv",
    "match": "**/*.csv",
    "options": {
      "key": "ID",
      "text": { "ja": "JP", "JaEnglish": "EN", "zh-Hans": "CN", "ko": "KR" },
      "columns": { "maxLength": "MaxLen" }
    }
  }
]
```

- `key`: キー列の見出し名です。
- `text`: 言語 ID とその言語の本文列の見出し名の対応表です。
- `columns`: 本文以外のファイル内列の対応表です。ここでは見出し `MaxLen` の列を行の `maxLength` として読み込みます。`builtin.maxLength` は `max` オプションが未指定の場合、この値を行ごとの文字数上限として使用します。

```
$ node apps/cli/dist/index.js validate --project <プロジェクト> --resources "**/ui.csv"
Assets/Text/system/ui.csv
  error   UI_SAVE_CONFIRM  JaEnglish  builtin.maxLength  too-long  文字数が上限を超えています（19 文字、上限 12 文字）。
```

ファイル内の列を表にも表示したい場合は、`columns` に `{ "id": "maxLength", "kind": "meta", "scope": "entry", "type": "string", "source": "file" }` のように同じ ID の列を追加します。言語ごとの列は `"note@ja": "NoteJA"` のように `列 ID@言語 ID` の形式で対応づけます。

設定にある見出しがファイルに存在しない場合、読み込み時には警告が出て該当列は空として扱われます。その列へ値を書き込むと、既定では見出しの末尾に列が追加されます（`addColumns`。[settings.md](settings.md#builtincsv-と-builtintsv)）。

設定画面の「CSV / TSV 列マッピング」でも、キー・本文・文字コードの対応を編集できます。

## 行とリソースを足す

行の追加、削除、キーの変更は即座にファイルへ書き込まれます。書き換わるのは変更対象の行だけで、他の行のバイト列は変わりません。

```
$ node apps/cli/dist/index.js entry add RETRY --resource text/main.csv --after BYE --text ja=もう一度 --text "en=Try again, {name}" --project <プロジェクト>
text/main.csv: 行 RETRY を追加（5 行）
```

実行前後のファイルを `diff` で比較すると、追加されたのは次の 1 行だけです。区切り文字を含む値には自動的に引用符が付きます。

```
3a4
> RETRY,もう一度,"Try again, {name}"
```

新しいリソースは拡張子を含めたパスを指定して作成します。見出し行はプロジェクト設定の言語とフォーマットの対応設定から自動生成されます。

```
$ node apps/cli/dist/index.js resource create text/menu.tsv --project <プロジェクト>
リソースを作成しました: text/menu.tsv
```

生成されるファイルの中身はタブ区切りの `key`、`ja`、`en` の 1 行です。`.csv` と `.tsv` 以外の拡張子は対応フォーマットがないため作成できません（「リソース text/notes.txt を扱えるフォーマットがありません（登録されているフォーマット: "builtin.csv", "builtin.tsv"）。拡張子と設定の formats を確認してください。」）。

## 対象のフォルダ、文字コード、区切り文字を変える

リソースの探索範囲は `tree` の `include` と `exclude` で調整します。

```json
"tree": { "use": "builtin.globTree", "options": { "include": ["Assets/Text/**/*.csv"] } }
```

文字コードの既定は UTF-8 です。先頭に BOM のある UTF-16 は設定なしで読み込めます。Shift_JIS のファイルを扱う場合はフォーマットの `encoding` に `"shift_jis"` を明示します（自動判別は行いません）。フォルダごとに文字コードが異なる場合は `formats` に `match` 条件の異なるエントリを並べます。

```json
"formats": [
  { "use": "builtin.csv", "match": "legacy/**/*.csv", "options": { "encoding": "shift_jis" } },
  { "use": "builtin.csv", "match": "**/*.csv" }
]
```

`formats` は記述順に評価され、最初に一致したエントリが適用されます。区切り文字がカンマやタブ以外の場合は `delimiter` で指定します。

## うまく動かないとき

| 症状 | 原因 | 対処法 |
| --- | --- | --- |
| ツリーにファイルが表示されない | 拡張子が `.csv` / `.tsv` ではない（既定の `include` は大文字と小文字を区別するため `.CSV` も対象外）。`include` に一致しない、または `exclude` に一致している。シンボリックリンクである | `tree` の `include` を確認する。リンクではなく実体ファイルを配置する |
| 「リソース … を扱えるフォーマットがありません」 | `formats` を設定したプロジェクトでどのエントリの `match` にも一致しない。または `formats` 未設定で登録済みフォーマットの拡張子に一致しない（`include` を広げた場合など） | `formats` に該当パスへ一致するエントリを追加する |
| 「キーの列「ID」が見出しにありません」 | フォーマットの `key` とファイルの見出しが一致しない | `key` をファイルの見出しに合わせる。省略すると先頭列がキーになる |
| 「設定にある列「FR」が見出しにありません。」（警告） | `text` / `columns` / `stableId` で指定した見出しがファイルにない | 見出しを合わせる。これから追加する言語であればそのままで構わない（値を書き込んだ時点で列が追加される） |
| 「キー「X」が重複しています（最初は N 行目）。この行は読み飛ばしました。」（警告） | 同じキーの行が複数存在する | ファイルを修正する。2 行目以降は表に表示されず編集もできない |
| 「UTF-8 として読めないファイルです」 | UTF-8 でも BOM 付き UTF-16 でもない | Shift_JIS であれば `encoding` を指定する。その他の文字コードは UTF-8 へ変換する |
| 「… は Shift_JIS として読み込んで書き戻すと元のバイト列に戻りません」 | 同一文字に 2 通りのバイト表現がある文字（機種依存文字の一部）が含まれる | UTF-8 または UTF-16 へ変換する |
| 「文字「확」（U+D655）は Shift_JIS で表せません。」 | Shift_JIS のファイルに表現できない文字を保存しようとした | 該当リソースを UTF-8 または UTF-16 へ変換する |
| 列のセルを読み書きできず「…の列ソース "x" は、設定の sources にも登録済みの列ソースにもありません。」と警告される | 列の `source` の指定誤り | `builtin.db`、`builtin.reviews`、または `sources` のキーに修正する |
| レビュー列が表に表示されない（警告） | `of` が未指定、自分自身を参照している、または設定に存在しない列 ID を指している | `of` に対象列（通常は本文列）の `id` を指定する |
| 変数が色分けされず `builtin.placeholders` も指摘しない | `syntaxes` に該当記法が含まれていない | `syntaxes` に `builtin.braces` などを追加する |

## 確かめた範囲

2026-11-18 に Windows 11（Node.js 26.5.1）上で上記のプロジェクトを作成し、CLI で実行して確認しました。出力は実行時のものです（`--user-data-dir` でローカル設定フォルダを一時ディレクトリに指定しています）。

- 言語設定のみでの `tree` と `validate`
- 5 つのバリデータを有効にした状態での `validate`
- 列を追加した後の `set`（進捗ステータス、メモ、選択肢にない値、レビュー列への `set` 拒否）、`status`、`query`
- `entry add` 前後のファイル差分と `resource create`（TSV および未対応拡張子）
- `examples/sample-project` のコピーにおける `MaxLen` 列を使った `builtin.maxLength`

以下の項目はこのドキュメントの作成にあたっては実行していません。

- 画面上での操作（ドロップダウン、レビュー投稿、修正案、「CSV / TSV 列マッピング」）。記述はコードと [GETTING-STARTED.md](../../GETTING-STARTED.md) に基づきます。`npm run check:browser` で検証している画面操作については [README の「状況」](../../../README.md#状況)を参照してください。
- Shift_JIS と UTF-16 のファイル、`delimiter`、`addColumns` の切り替え。これらはフォーマットのユニットテスト（`packages/builtin/src/csv.test.ts`、`encoding.test.ts`）で検証しています。列の追加については [CONFIG.md の formats](../../CONFIG.md#formats) にサービス層での確認結果があります。
- 「うまく動かないとき」の表のエラーメッセージはソースコードの定義から転記しています。
