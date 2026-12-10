# @loc-studio/builtin の設定項目

`@loc-studio/builtin` の実装に渡せる値を実装ごとにまとめたリファレンスです。値はすべて、プロジェクト設定（`loc-studio.project.json`）の `use` に添える `options` と列の上書きで指定します。このプラグインはプラグイン設定（`Plugin.settings`）を宣言していないため、設定画面の「プラグイン設定」には欄が表示されません。

`use` と `options` の書き方は [CONFIG.md の use と options](../../CONFIG.md#use-と-options) を、使い方の流れは [guide.md](guide.md) を参照してください。

## 設定のどこに書くか

| 実装 | 設定のキー | Web モードで変更できる人 |
| --- | --- | --- |
| `builtin.globTree` | `tree` | サーバーの管理者 |
| `builtin.csv`、`builtin.tsv` | `formats` | サーバーの管理者 |
| `builtin.braces`、`builtin.printf`、`builtin.tags` | `syntaxes` | サーバーの管理者 |
| `builtin.db`、`builtin.reviews` | 列の `source`、`sources` | 列の `source` は `manage` 権限を持つ役割。`sources` はサーバーの管理者 |
| バリデータ 5 つ | `validators` | `manage` 権限を持つ役割 |
| 列 5 つ | `columns` | `manage` 権限を持つ役割 |
| ツールバーの部品 23 個 | `toolbar` | `manage` 権限を持つ役割 |

`tree`、`formats`、`syntaxes`、`sources` は、ファイルや DB の場所とコードの動作を決める基盤項目です。画面のローカルモードでは、これらを含む設定ファイルを初めて開いたときに信頼の確認が表示されます（[CONFIG.md の設定ファイルの確認](../../CONFIG.md#設定ファイルの確認画面のローカルモード)）。

設定画面に入力欄があるのは、列の並びと表示名、検証の選択と重要度、「CSV / TSV 列マッピング」（キー、本文、文字コード）です。それ以外の値は、設定画面の「詳細」の JSON か設定ファイルで指定します。「CSV / TSV 列マッピング」は `formats` にある `builtin.csv` と `builtin.tsv` の項目をまとめて編集するため、項目ごとに対応が異なる設定（フォルダごとに文字コードを変えている場合など）では欄が表示されず、設定ファイルで編集するよう案内されます。

## builtin.globTree

```json
"tree": { "use": "builtin.globTree", "options": { "include": ["Assets/Text/**/*.csv"] } }
```

| options | 型 | 既定 | 意味 |
| --- | --- | --- | --- |
| `include` | `string[]` | `["**/*.csv", "**/*.tsv"]` | リソースにするファイルのパス（glob。プロジェクトフォルダからの相対パスで、区切りは `/`） |
| `exclude` | `string[]` | `["**/node_modules/**", "**/.git/**", "**/.loc-studio/**", "loc-studio-plugins/**"]` | 除外するパス（glob）。指定すると既定を置き換えるため、既定の除外も必要な場合は併せて書く。空の配列は「何も除外しない」 |
| `glossary` | `string[]` | `[]` | 用語集にするリソースのパス（glob）。一致するリソースに `glossary: true` を付ける（すべての行が用語になる）。新しく作成したリソースにも付ける |

- glob は picomatch で照合します。`.` で始まる名前にも一致します。
- 対象のファイルを 1 つも含まないフォルダはツリーに表示されません。並び順はフォルダが先で、その中は名前順（数字は数値として比較）です。
- シンボリックリンク（フォルダへのリンクもファイルへのリンクも）は辿らず、リソースにもしません。
- 文字列の配列以外の値を指定すると、ツリーを読み込めません（「globTree のオプション include は文字列の配列で指定してください。」）。
- 新しいリソースを作成できるのは、`include` に一致し `exclude` に一致しない場所だけです（「… はツリーの対象（include: …）に含まれないパスです。」）。

## builtin.csv と builtin.tsv

2 つの違いは、区切り文字の既定と、一致する拡張子だけです。

| ID | 区切り文字の既定 | `match` 省略時に一致する拡張子 |
| --- | --- | --- |
| `builtin.csv` | `,` | `.csv`（大文字と小文字を区別しない） |
| `builtin.tsv` | タブ | `.tsv`（同じ） |

大文字と小文字を区別しないのはフォーマットの判定だけです。ツリーの `include` の既定（`**/*.csv`、`**/*.tsv`）は区別するため、拡張子が `.CSV` のファイルをリソースにするには `tree` の `include` に `**/*.CSV` を追加します。

```json
"formats": [
  {
    "use": "builtin.csv",
    "match": "**/*.csv",
    "options": {
      "key": "ID",
      "text": { "ja": "JP", "en": "EN" },
      "columns": { "maxLength": "MaxLen", "note@ja": "NoteJA" },
      "stableId": "GUID",
      "encoding": "auto",
      "addColumns": "all-rows"
    }
  }
]
```

| options | 型 | 既定 | 意味 |
| --- | --- | --- | --- |
| `key` | `string` | 先頭の列 | キー列の見出し |
| `text` | `Record<言語 ID, 見出し>` | 言語 ID と同じ見出し | 各言語の本文列の見出し。ここに指定していない言語は、言語 ID と同じ見出しの列を本文として読む（その見出しが他の言語の対応に使われている場合は読まない） |
| `columns` | `Record<string, 見出し>` | なし | 本文以外のファイル内の列。キーは `列 ID`（行に 1 つ）か `列 ID@言語 ID`（言語ごと）。値は文字列として読む |
| `stableId` | `string` | なし | 安定 ID（キーが変わっても変わらない ID）の列の見出し。指定すると、アプリの外でキーが書き換えられた場合もステータスなどを新しいキーに引き継げる |
| `delimiter` | `string` | CSV は `,`、TSV はタブ | 区切り文字。2 文字以上でもよい。空文字列と、引用符または改行を含む文字列は使えない |
| `encoding` | `string` | `"auto"` | 文字コード（下の表） |
| `addColumns` | `"all-rows"` / `"header-only"` / `"never"` | `"all-rows"` | 値を書き込む列が見出しにない場合の扱い（下の表） |

型の合わない値や未知の値を指定すると、そのフォーマットのリソースは読み込めず、理由にリソースのパスが添えられます（「設定の text はオブジェクトで指定してください（…）。」、「区切り文字が不正です（空、引用符、改行は使えません）: …」）。

### encoding

| 値 | 読み込み | 新しいリソース |
| --- | --- | --- |
| `"auto"` | 先頭に UTF-16 の BOM があればその UTF-16、なければ UTF-8 | BOM なしの UTF-8 |
| `"utf-8"`（`"utf8"`） | UTF-8 | BOM なしの UTF-8 |
| `"utf-16le"`（`"utf-16"`、`"utf16"`、`"utf16le"`） | UTF-16（リトルエンディアン） | BOM つき |
| `"utf-16be"`（`"utf16be"`） | UTF-16（ビッグエンディアン） | BOM つき |
| `"shift_jis"`（`"shift-jis"`、`"sjis"`、`"cp932"`、`"windows-31j"`） | Shift_JIS（Windows-31J） | Shift_JIS |

- 名前の大文字と小文字は区別しません。
- 書き戻すときは、読み込んだときの文字コードと BOM の有無を保ちます。
- 指定した文字コードとして読めないバイト列のファイルは、読み込み時にエラーになります。
- Shift_JIS のファイルのうち、読んで書き戻すと元のバイト列に戻らないもの（同じ文字に 2 通りのバイト列がある機種依存文字を含むもの）は、読み込み時にエラーにします。
- Shift_JIS で表せない文字を含む値は保存できず、ファイルは変更されません。

### addColumns

設定にある見出し（`text`、`columns`、`stableId`）がファイルにない場合、読み込み時に警告を出し、その列を空として読みます。その列に空でない値を書き込んだときの動作を `addColumns` で選びます。

| 値 | 動作 |
| --- | --- |
| `"all-rows"` | 見出しの末尾に列を追加し、各行の末尾にも空のフィールドを追加する（表を長方形に保つ）。空の行と、元から見出しより短く変更もしていない行は変えない |
| `"header-only"` | 見出しと、値を書き込む行にだけフィールドを追加する |
| `"never"` | 列を追加せず、保存を失敗させる |

- 追加する列の見出しには、設定で指定した見出しを使います。`text` に対応のない言語は、言語 ID が見出しになります。
- 空の値を書き込むだけでは列を追加しません。
- `columns` に対応のない列（`列 ID`）の値の変更は、どの値でも失敗します（「列「…」に対応する見出しが設定（columns）にありません」）。行を追加するときは、空の値は無視され、空でない値があると同じ理由で失敗します。

### ファイルの読み方の決まり

次の決まりは options では変更できません。

- 空でない最初の行を見出しとして扱います。同じ見出しが 2 つある場合は先のものを使います。
- キーが空の行と、キーが重複した 2 つ目以降の行は、警告を出して読み飛ばします。
- 空の行は読み飛ばし、書き戻すときもそのまま残します。
- フィールドの足りない行は、足りない分を空として読みます。
- 引用符は `"` で、フィールド内の `"` は `""` と書きます。引用符の中の改行と区切り文字は値の一部として扱います。
- 値を書き込むときは、区切り文字、引用符、改行を含む値と、前後に空白のある値に引用符を付けます。元から引用符の付いていたフィールドは引用符を保ちます。
- 行を追加するときの改行は、そのファイルで最も多い改行（LF、CRLF、CR）に合わせます。新しいリソースの改行は LF です。

## 記法

記法には options がありません。使用する記法を、設定の `syntaxes` に適用する順で並べます。省略すると、登録されているすべての記法が使われます。ただし、用語集を使う記法（`builtin.glossary`）は `syntaxes` に指定した場合にだけ使われます。

```json
"syntaxes": ["builtin.braces", "builtin.tags"]
```

| ID | 検出対象 | トークンの種類 | 規則 |
| --- | --- | --- | --- |
| `builtin.braces` | `{name}`、`{0}`、`{player.name}` | `variable` | `{` と `}` の間が、半角英数字、`_`、`.`、`:`、`-` の 1 文字以上。空の `{}` と空白を含むものは本文 |
| `builtin.printf` | `%s`、`%d`、`%1$s`、`%05.2f` | `variable` | `%` に続けて、位置（`1$`）、フラグ（`-` `+` `#` `0`）、幅、精度（`.2`）、変換文字（`s d i f u x X e E g G c`）。位置から精度までは省略できる。`%%` は本文 |
| `builtin.tags` | `<b>`、`</b>`、`<color=#ff0000>`、`<br/>` | `tag` | `<`（終了タグは `</`）の直後が半角英字で始まり、`>` で閉じる。`<` の直後が空白や数字のもの、閉じていないものは本文 |
| `builtin.glossary` | 用語集の用語 | `text`（`term` を付ける） | 本文の言語の表記で探す（[GLOSSARY.md の探し方](../../GLOSSARY.md#本文の中の用語の探し方)）。用語集を使う記法（`usesGlossary`）のため、使用すると用語集の構築のためにすべてのリソースを読む。言語が不明な本文からは何も検出しない。`syntaxes` では最後に置く |

## バリデータ

```json
"validators": [
  "builtin.placeholders",
  { "use": "builtin.maxLength", "options": { "max": 20 }, "severity": "warning", "languages": ["en"] }
]
```

`severity`、`languages`、`columns` は、どのバリデータにも指定できる共通の項目です（[CONFIG.md の validators](../../CONFIG.md#validators)）。

| ID | 既定の重要度 | options | 既定 | 意味 |
| --- | --- | --- | --- | --- |
| `builtin.placeholders` | error | `ignoreTags` | `false` | `true` にするとタグを比較しない（変数と制御コードだけを比較する） |
| `builtin.tagBalance` | error | `voidTags` | `["br"]` | 閉じなくてよいタグ名の配列（大文字と小文字を区別しない）。指定すると既定を置き換える |
| `builtin.maxLength` | error | `max` | なし | 文字数の上限。指定すると行ごとの上限より優先される |
| | | `metaKey` | `"maxLength"` | 行ごとの上限を読み取る行の値の名前（フォーマットの `columns` で対応づけた `列 ID`） |
| | | `count` | 本文だけ | `"all"` にすると変数とタグも数える |
| `builtin.whitespace` | warning | なし | | |
| `builtin.untranslated` | warning | なし | | |

指摘の種類（`code`）は次のとおりです。条件式の `issueCode` や CLI の集計に出力されます。

| バリデータ | `code` | 指摘する条件 | 位置 | 修正案 |
| --- | --- | --- | --- | --- |
| `builtin.placeholders` | `placeholder-missing` | 基準言語にある変数やタグが訳文に不足している（同じ文字列ごとに数を比較する。順序は問わない） | なし | なし |
| | `placeholder-extra` | 基準言語にない変数やタグ、または基準言語より多い変数やタグがある | 余分な最初の 1 つ | なし |
| `builtin.tagBalance` | `tag-unclosed` | 開始タグが閉じられていない | そのタグ | なし |
| | `tag-unexpected-close` | 終了タグに対応する開始タグがない、または入れ子の順序が違う | そのタグ | なし |
| `builtin.maxLength` | `too-long` | 文字数が上限を超えている | `count` が `"all"` のときだけ、上限を超えた位置から末尾まで | なし |
| `builtin.whitespace` | `leading-space` | 先頭に空白（全角空白や改行を含む）がある | その空白 | 先頭の空白を削除 |
| | `trailing-space` | 末尾に空白がある | その空白 | 末尾の空白を削除 |
| | `double-space` | 半角スペースが 2 つ以上続いている（前後の空白を除いた内側） | 最初の 1 か所 | 連続スペースを 1 つにする |
| `builtin.untranslated` | `empty` | 訳文が空または空白だけで、基準言語の本文は空でも空白だけでもない | なし | なし |
| | `same-as-base` | 訳文が基準言語の本文と同じで、基準言語の本文（変数とタグを除いた部分）に文字がある | なし | なし |

- `builtin.placeholders` は、基準言語を持たない言語と空の本文には指摘を出しません。`builtin.untranslated` は、基準言語を持たない言語には指摘を出しません。
- `builtin.tagBalance` はタグ名（`<` の直後の英数字）だけで対応を判定し、属性は比較しません。`<br/>` のように `/>` で終わるタグと `voidTags` のタグは、閉じなくてよいものとして扱います。
- `builtin.maxLength` は Unicode のコードポイント数で数えます（`😀` のようにコードポイント 1 つの絵文字は 1 文字です。複数のコードポイントを結合した絵文字はコードポイントの数だけ数えます）。上限は `max`、行の値（`metaKey`）の順に探し、どちらもなければ指摘を出しません。行の値を数値として読めない場合も指摘を出しません。
- `builtin.untranslated` の `same-as-base` は、数字だけ、記号だけ、変数だけの本文には出ません。

## 列ソース

```json
"sources": {
  "statusB": { "use": "builtin.db", "options": { "namespace": "status.team-b" } },
  "reviewsB": { "use": "builtin.reviews", "options": { "namespace": "reviews.team-b" } }
}
```

| ID | options | 既定 | 意味 |
| --- | --- | --- | --- |
| `builtin.db` | `namespace` | `"builtin.db"` | 共有 DB 内の保存先（名前空間）。値は変更した時点で保存する |
| `builtin.reviews` | `namespace` | `"builtin.reviews"` | 投稿を保存する名前空間。投稿に付けたリンクは `<名前空間>.links` に保存する |

- `namespace` を指定しない場合は、列の `source` に列ソースの ID（`"builtin.db"`）をそのまま書けば十分です。`sources` に名前を付けるのは、保存先を分けたい場合です。
- `namespace` には空でない文字列を指定します。それ以外の値を指定すると、その列の値を読み書きするときにエラーになります（「列ソース "builtin.db" のオプション namespace は空でない文字列で指定してください。」）。
- 同じ名前空間を使う列どうしでも、値は列 ID ごとに分かれます。
- `namespace` を変更すると、以前の名前空間の値は表示されなくなります（DB には残ります）。
- `builtin.reviews` は、レビュー列（`kind: "review"`）の出所として使います。値を直接保存できない列ソースのため、他の種類の列の出所に指定しても、その列の値は変更できません。

共有 DB の場所は設定の `storage` で決まります（[CONFIG.md の storage](../../CONFIG.md#storage)）。

## 列

列は、`columns` に `{ "use": "<登録 ID>", "id": "<列の ID>" }` と書いて選択します。`id` を省略すると列の ID が登録 ID（`builtin.textStatus` など）になるため、短い ID を付けます。

| 登録 ID | `kind` | `scope` | 表示名 | 出所 | 型と既定 |
| --- | --- | --- | --- | --- | --- |
| `builtin.key` | `key` | `entry` | なし | フォーマット | |
| `builtin.text` | `text` | `language` | なし | フォーマット | |
| `builtin.textStatus` | `meta` | `language` | テキスト | `builtin.db` | 選択式。既定値は `todo`。`basis: "text"` |
| `builtin.reviewStatus` | `review` | `language` | レビュー | `builtin.reviews` | 選択式。既定値は `none`。`of: "text"` |
| `builtin.length` | `computed` | `language` | 文字数 | 計算 | `number` |

選択肢の既定は次のとおりです。

| 列 | 値 | 表示名 | 色 | その他 |
| --- | --- | --- | --- | --- |
| `builtin.textStatus` | `todo` | 未着手 | `gray` | |
| | `wip` | 作業中 | `amber` | |
| | `done` | 確定 | `ink` | `complete`（進捗の分子になる） |
| `builtin.reviewStatus` | `none` | 未レビュー | `gray` | |
| | `doing` | レビュー中 | `blue` | |
| | `back` | 差し戻し | `red` | `requireComment`（コメントが必須） |
| | `ok` | 承認 | `green` | `complete` |

`use` と同じオブジェクトに書く上書きとして型（`ColumnUse`）が定めているキーは、`id`、`label`、`languages`、`type`、`source`、`of`、`actions`、`generator`、`options`、`display`、`renderer` です。上書きはキー単位の置き換えで、`type` を書くと選択肢も丸ごと置き換わります。実行時には `use` 以外のキーをそのまま定義にコピーします。そのため `basis` や `history` を JSON に書いても反映されますが、型の上では対象外です。

```json
{
  "use": "builtin.textStatus",
  "id": "textStatus",
  "label": "翻訳",
  "languages": ["en", "ko"],
  "type": {
    "enum": [
      { "value": "todo", "label": "未着手", "color": "gray" },
      { "value": "translated", "label": "翻訳済み", "color": "blue" },
      { "value": "approved", "label": "承認", "color": "green", "complete": true, "from": ["translated"] }
    ],
    "default": "todo"
  }
}
```

- `builtin.textStatus` の `basis: "text"` は、値を設定した時点の本文の版を記録する指定です。本文が変更されると、値に「変更あり」の印が付きます。
- `builtin.reviewStatus` の `of` は、レビュー対象の列の ID です。既定は `text` のため、本文列に別の ID を付けたプロジェクトでは `of` も指定します。
- `builtin.length` は、本文（未保存の編集を含む）のコードポイント数です。読み取り専用で、保存されません。絞り込みと条件式に使えます。
- 選択肢の `from`、`roles`、`complete`、`requireComment` の意味は、[CONFIG.md の列挙の選択肢](../../CONFIG.md#列挙enumの選択肢)を参照してください。

設定で `columns` を省略したプロジェクトに表示される「キー」と「本文」の 2 列は、コアが持つ既定の列です（ID は `key` と `text`）。`builtin.key`、`builtin.text` と同じ種類の列ですが、`use` を経由せずに使われます。

## ツールバーの部品

標準のツールバーの部品です。設定に何も書かなくても、この表の順にすべて並びます。消す部品は設定の `toolbar` の `hide` に、別のまとまりに移す部品は `show` に、ID を書きます（[CONFIG.md の toolbar](../../CONFIG.md#toolbar)）。部品に options はありません。

| 登録 ID | 部品 | 既定のまとまり（`group`） |
| --- | --- | --- |
| `builtin.toolbar.search` | 検索欄 | `find`（検索） |
| `builtin.toolbar.scope` | 検索範囲の切り替え（このファイル / 全体） | `find` |
| `builtin.toolbar.query` | 「条件」（条件式での絞り込み） | `find` |
| `builtin.toolbar.summary` | 「集計」 | `find` |
| `builtin.toolbar.favorites` | 「お気に入り」のメニュー | `find` |
| `builtin.toolbar.shortcuts` | ツールバーに表示したお気に入りのボタン | `shortcuts`（ショートカット） |
| `builtin.toolbar.columnFilters` | 「列で絞り込む」 | `columnFilters`（列で絞り込む） |
| `builtin.toolbar.rowStates.untranslated` | 「未翻訳のみ」 | `rowStates`（状態で絞り込む） |
| `builtin.toolbar.rowStates.issues` | 「問題あり」と、数える重要度の選択欄 | `rowStates` |
| `builtin.toolbar.rowStates.stale` | 「要確認」 | `rowStates` |
| `builtin.toolbar.rowStates.unsaved` | 「未保存」 | `rowStates` |
| `builtin.toolbar.namedFilters` | 設定の `filters` の絞り込みのボタン | `rowStates` |
| `builtin.toolbar.rows` | 「行を追加」「行を削除」 | `operations`（操作） |
| `builtin.toolbar.bulkActions` | 「一括アクション」 | `operations` |
| `builtin.toolbar.fileActions` | 「アクション」（リソース全体が対象のアクション） | `operations` |
| `builtin.toolbar.undo` | 「元に戻す」「やり直す」 | `operations` |
| `builtin.toolbar.reload` | 「再読み込み」 | `operations` |
| `builtin.toolbar.columns` | 「列」（列の表示） | `view`（表示） |
| `builtin.toolbar.languages` | 「言語」（表示する言語） | `view` |
| `builtin.toolbar.density` | 「行の高さ」 | `view` |
| `builtin.toolbar.issueDisplay` | 「検証表示」 | `view` |
| `builtin.toolbar.detail` | 「詳細」（詳細パネル） | `view` |
| `builtin.toolbar.discard` | 「取り消す」（未保存の変更の取り消し） | `save`（右端） |

- 「保存」と「絞り込みを解除」は部品ではありません。`toolbar` に何を書いても表示されます。
- 「状態で絞り込む」の同梱のボタン 4 つは、ID が `builtin.toolbar.rowStates.` で始まります。`hide` に `"builtin.toolbar.rowStates"` と書くと、4 つをまとめて消せます。
- 「元に戻す」と「やり直す」、「行を追加」と「行を削除」は、2 つのボタンで 1 つの部品です。別々には並べられません。
- 部品を消しても、その機能が使えなくなるわけではありません（キーボードの操作、右クリックのメニュー、コマンドラインからは使えます）。操作を禁止する場合は `roles` を使います。
