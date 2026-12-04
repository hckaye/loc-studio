# label-json: 独自の JSON と言語コードのプロジェクトの例

スタジオ独自の JSON テキストファイルを、プロジェクト向けのプラグイン 1 つ（`loc-studio-plugins/labeljson`）と設定だけで扱えるかを確認するためのサンプルプロジェクトです。アプリのコードには、このプロジェクト用の分岐を追加していません。

想定した使い方は次のとおりです。

- テキストは JSON で、1 つのファイルに複数のラベルが入ります。フォルダ階層のままツリーに並べます。
- 対象にするフォルダとファイルは名前で絞り込みます（プラグイン設定）。
- 言語はプロジェクト独自のコード（`Japanese`、`Korean`、`British`、`English`、`Spanish`、`Chinese`、`Taiwanese`）で持ちます。
- ある言語の訳文を入力して保存すると、その言語の `status` が変わります。
- 翻訳チェックの担当者は、1 日に 1 回、逆翻訳を一括で実行します。一括実行の対象は `status` がレビュー待ちの訳文だけです。セルを選んで行う逆翻訳と判定は `status` に関係なく実行でき、生成済みのセルは再生成できます。翻訳元（日本語）、逆翻訳の結果、逆翻訳した文章を横に並べて見比べ、承認または差し戻しにします。
- 逆翻訳とは別に、訳文が正しいかどうかを LLM に原文と比較して判定させます。判定と理由は、見比べる画面に並べたカードの下に表示します。
- 本文には独自のタグとルビの記法があります。ルビはルビとして、タグは色付きで表示します。単語帳ファイルの単語にも印を付けます。
- 訳文とその基準言語の本文で、タグの数（ルビは除く）が一致しているかを検証します。

## ファイルの形

```json
[
  {
    "label": "GREETING_MORNING",
    "languages": [
      { "kind": "Japanese", "text": "おはよう、{勇者|ゆうしゃ}よ。", "status": "approved", "modifiedAt": "2026-11-20T09:00:00.000Z" },
      { "kind": "Korean", "text": "좋은 아침이다, 용사여.", "status": "in-review", "modifiedAt": "2026-12-02T08:40:00.000Z" }
    ]
  }
]
```

`label` が行のキー、`languages` の `kind` が言語 ID、`text` が本文です。`status` と `modifiedAt` は言語ごとの列の値になります。ある言語の要素がないラベルはその言語が空の行になり、本文を入力して保存すると要素が追加されます。

本文の記法は、ルビが `{親文字|読み}`、タグが `<名前>`、`<名前=値>`、`</名前>` です。

## フォルダの中身

| 場所 | 内容 |
| --- | --- |
| `loc-studio.project.json` | プロジェクト設定。言語、列、ステータスの名前と種類、検証、逆翻訳の接続先 |
| `loc-studio-plugin-settings/labeljson.json` | プラグイン設定の値（チームで共有する値）。除外するフォルダ名を既定から変更してある |
| `loc-studio-plugins/labeljson/` | プロジェクト向けのプラグイン（TypeScript。ビルド不要） |
| `texts/` | テキストの JSON。`glossary/terms.json` が単語帳。`ui/_draft/`、`debug/`、`*.backup.json`、`readme.txt` は、名前の条件によってツリーに表示されないことを確認するためのファイル |
| `mock-llm/server.mjs` | 逆翻訳と判定を試すための、OpenAI 互換 API のモック。逆翻訳は、送られた文章の先頭に「（逆翻訳のまね）」を付けて返すだけで、翻訳はしない。判定は、原文と訳文のタグの数が同じなら OK、違えば NG を返すだけで、意味は見ない |

プラグインが登録する実装は次のとおりです。

| 種類 | ID | 機能 |
| --- | --- | --- |
| ツリー | `labeljson.tree` | `texts/` 配下の JSON をフォルダ階層のまま並べる。名前の条件（プラグイン設定）で絞り込み、単語帳にする名前のファイルを用語集のリソースにする |
| フォーマット | `labeljson.format` | 上記の形の JSON を読み書きする。書き込み時は変更した値の箇所だけを書き換え、他のインデントと並び順は変えない |
| 記法 | `labeljson.markup` | ルビとタグをトークンに分ける |
| 独自描画 | `labeljson.text` | 本文のセルで、ルビをルビとして、タグを色付きのバッジとして、単語帳の単語を下線付きで表示する |
| 列 | `labeljson.status`、`labeljson.modifiedAt`、`labeljson.backTranslation`、`labeljson.judgement` | ステータス（未翻訳、レビュー待ち、承認、差し戻し）、更新日時、逆翻訳、LLM の判定 |
| フック | `labeljson.statusOnSave` | 本文を保存した言語の更新日時を記録する。基準言語を持つ言語（訳文）はステータスをレビュー待ちにする（空にした場合は未翻訳） |
| 生成器 | `labeljson.backTranslate` | 訳文を LLM で日本語に翻訳する。リソース全体やプロジェクト全体の生成では、ステータスがレビュー待ちの訳文だけが対象。セルや行を選んだ場合はステータスに関係なく実行する |
| 生成器 | `labeljson.judge` | 訳文を LLM に原文（日本語）と比較させる（対象の決め方は逆翻訳と同じ）。応答の 1 行目（OK / NG）が値になり、2 行目以降の理由が値に添える説明になる |
| バリデータ | `labeljson.tagCount` | 訳文と基準言語の本文で、タグごとの数を比較する。ルビは数えない |
| 絞り込み | `labeljson.notGenerated` | 訳文が入力済みで、生成列をまだ生成していない行を選ぶ。参照する生成列は設定の `filters` の `options.column` で指定する（このプロジェクトでは逆翻訳の列） |

## 言語

言語 ID は JSON の `kind` と同じ文字列です。アプリは ID の内容を解釈しないため、標準の言語コードでなくても構いません。

| ID | 表示名 | 基準言語 |
| --- | --- | --- |
| `Japanese` | 日本語 | なし（原文） |
| `English` | 英語 | `Japanese` |
| `British` | イギリス英語 | `English` |
| `Korean` | 韓国語 | `English` |
| `Spanish` | スペイン語 | `English` |
| `Chinese` | 中国語 | `Japanese` |
| `Taiwanese` | 台湾華語 | `Chinese` |

基準言語はこの例のために決めた値で、設定の `languages` の `basedOn` で変更できます。条件式と CLI では、`status@Korean` のように列 ID のあとに言語 ID を書きます。

## 本文と、ステータスの名前と種類

本文は、種類が `text` の列（設定の `{ "use": "builtin.text", "id": "text" }`）です。この列の値は列ソースではなくフォーマットが読み込みます。フォーマットの `parse` が返す行（`EntryData`）の `text` に言語 ID ごとの本文を入れると、それが本文の列に表示されます。このプロジェクトのフォーマット（`loc-studio-plugins/labeljson/format.ts`）は、`languages` の要素の `kind` を言語 ID、`text` を本文として読み込みます。`kind` と `text` 以外の値（`status`、`modifiedAt`）は、同じ名前を持つ言語ごとの列（`source: "file"`）の値になります。

ステータスの名前と種類はプロジェクト設定で定義しています。プラグインのコードは変更せず、次の 3 か所を書き換えます。

| 変更するもの | 設定箇所 |
| --- | --- |
| 種類（JSON に書き込む値）、表示名、色、進捗に計上する種類（`complete`）、どの種類から変更できるか（`from`）、値がないときの種類（`default`） | `loc-studio.project.json` のステータス列の `label` と `type` |
| 訳文を保存したときに設定する種類と、空にしたときの種類 | `hooks` の `labeljson.statusOnSave` の `options`（`status`、`emptyStatus`） |
| 一括生成で逆翻訳と判定の対象にする種類 | プラグイン設定の「一括生成の対象ステータス」（空にするとすべての種類） |

```json
{
  "use": "labeljson.status",
  "id": "status",
  "label": "進行",
  "type": {
    "default": "new",
    "enum": [
      { "value": "new", "label": "未着手", "color": "gray" },
      { "value": "translated", "label": "翻訳済み", "color": "amber" },
      { "value": "hold", "label": "保留", "color": "blue", "from": ["translated"] },
      { "value": "ng", "label": "要修正", "color": "red", "from": ["translated", "hold"] },
      { "value": "checked", "label": "チェック済み", "color": "green", "complete": true, "from": ["translated", "hold"] }
    ]
  }
}
```

列の `type` は、設定ファイルのほか、設定画面の「列」の「詳細」でも JSON のまま記述できます（選択肢を 1 つずつ編集する欄はありません）。種類を変更しても、すでに JSON に入っている以前の種類の値は書き換わりません。サービス層は以前の値をそのまま返します。

上の 5 種類に変更したプロジェクトで、保存時に `translated` が設定されること、逆翻訳が `translated` の訳文だけを対象にすること、`from` のとおりに変更できること、設定にない値は書き込めないこと、進捗が `checked` の数になることを、サービス層のテストで確認しています（画面では未確認です）。

## 動かす

プロジェクトを開くとフォルダに `.loc-studio/` が作成され、編集すると JSON が書き換わります。コピーを作成してから開いてください。

```sh
cp -r sample_projects/label-json /tmp/label-json

# 逆翻訳のまねのサーバー（別のターミナルで）
node /tmp/label-json/mock-llm/server.mjs --port 4011

# 画面
npm run build:web
LOC_STUDIO_PROJECT=/tmp/label-json \
LOC_STUDIO_USER_DATA_DIR=/tmp/loc-studio-user \
PORT=3000 \
npm run start:web
```

設定ファイルに `"trust": "always"` を指定しているため、信頼確認ダイアログを表示せずにプラグインを読み込んで開きます（[docs/CONFIG.md の trust](../../docs/CONFIG.md#trust)）。確認してから開く動作にするには、この行を削除します。

本物の LLM を使う場合は、`loc-studio.project.json` の `generators` にある `backJa` と `judge` の `options` の `endpoint` と `model` を書き換え、API キーを設定画面の「秘密情報」の「逆翻訳用の LLM API キー」に入力します。本物の LLM では動かしていません。

## 画面での 1 日の流れ

1. アプリを起動してプロジェクトを開きます。
2. ツールバーの「一括アクション ▾」から「逆翻訳 を生成（表示中のすべての言語）」を選び、対象範囲を「プロジェクト全体」にして実行します。LLM に送信されるのはレビュー待ちの訳文だけです。以前に逆翻訳してから本文が変わっていない訳文は、DB に残っている結果を使うため送信されません。LLM に判定もさせる場合は、同じメニューの「LLM の判定 を生成（表示中のすべての言語）」を実行します。
3. ステータスがレビュー待ちの行を確認します。逆翻訳または LLM の判定のセルをダブルクリックすると、カードを並べた画面が開きます。上段には翻訳元（日本語）、逆翻訳の結果、逆翻訳した文章の 3 枚が横に並び、下段には LLM の判定（OK / NG と理由）が表示されます。逆翻訳した文章のカードには、その本文に対する検証の指摘（タグの数の違いなど）も表示されます。「次の行」で、同じ並びのまま次の行に移動できます。
4. 「本文を編集」で編集画面に移り、ステータスを「承認」または「差し戻し」にします。本文を修正して保存するとステータスはレビュー待ちに戻り、次回の逆翻訳の対象になります。

### 逆翻訳が未生成の行だけを表示する

ツールバーの「状態で絞り込む」にある「逆翻訳未生成」を押すと、訳文が入力済みで、まだ逆翻訳していない行だけが表示されます。表示中の言語のいずれかが該当する行が対象です。見たい言語だけを表示すれば、その言語だけで絞り込めます。

- 訳文が空の言語と、逆翻訳の列がない言語（日本語）は対象になりません。
- 逆翻訳したあとで訳文を変更した行（逆翻訳が「変更あり」）は対象になりません。「要確認」で探せます。
- この絞り込みは、プラグインの `labeljson.notGenerated` を `loc-studio.project.json` の `filters` で選択したものです。`options` の `column` を `judge` にした絞り込みをもう 1 つ追加すると、「判定未生成」も作成できます（[docs/plugins/filter.md](../../docs/plugins/filter.md)）。

同じ条件は、言語を 1 つ決めれば、ツールバーの「列で絞り込む」でも作成できます。「ほかの列」から「本文」を選んでその言語を「空でない」にし、「逆翻訳」を選んで同じ言語を「空」にします。

### 1 つのセルだけ、逆翻訳や判定をする

逆翻訳または LLM の判定のセルの「⟳」を押すと、生成ダイアログが開きます。

- ステータスがレビュー待ちでない訳文（承認済みの訳文など）も、セルを選べば実行できます。一括生成（このリソース全体、プロジェクト全体）では、レビュー待ちでない訳文は「対象外」に計上されます。
- 生成済みのセルは再生成できます。セルの「⟳」から開いた場合は最初から「キャッシュ済みのセルも再生成する」がオンになっており、実行すると同じ訳文をもう一度 LLM に送信して結果を置き換えます。
- 「今回の実行のみの設定」で、プロンプト、単語帳の訳語を渡すかどうか、モデル、推論レベル（effort）を、その実行に限って変更できます。初期値は現在の設定値です。モデルの選択肢は、`loc-studio.project.json` の `generators` の `options` の `models` に列挙したものです。

## 見比べる画面の並べ方

逆翻訳と判定のセルを開いたときの画面は、プラグインが描画しているのではなく、プロジェクト設定の列の `open` の `cards` で定義しています（アプリの「カードを並べた画面」。[docs/CONFIG.md](../../docs/CONFIG.md#カードを並べた画面cards)）。並べるセル、段、見出しを変更するには、`loc-studio.project.json` の `backJa` と `judge` の列の `open` を書き換えます。

```json
"open": {
  "cards": [
    [
      { "column": "text", "language": "Japanese", "label": "翻訳元（{language}）" },
      { "column": "backJa", "label": "逆翻訳の結果" },
      { "column": "text", "label": "逆翻訳した文章（{language}）" }
    ],
    [
      { "column": "judge", "label": "LLM の判定" }
    ]
  ]
}
```

外側の配列が段、内側の配列がその段に横に並べるカードです。`language` を指定しないカードには、開いたセルと同じ言語のセルが表示されます。本文のカードは本文列の独自描画（`labeljson.text`）が描画するため、ルビ、タグ、単語帳の単語の表示は表と同じです。たとえば基準言語（韓国語なら英語）の本文も並べたい場合は、上段に `{ "column": "text", "basedOn": true }` を追加します。

## プラグインの設定

設定画面の「プラグイン設定」で変更できます。値は `loc-studio-plugin-settings/labeljson.json` に保存されます。

| 項目 | 既定 | 内容 |
| --- | --- | --- |
| 対象ファイル名 | `*.json` | ツリーに並べるファイルの名前 |
| 除外ファイル名 | `*.backup.json` | 並べないファイルの名前 |
| 対象フォルダ名 | 空（すべて） | 指定すると、名前が一致するフォルダの配下だけを並べる |
| 除外フォルダ名 | `_*, .*`（このプロジェクトでは `_*, .*, debug`） | 並べないフォルダの名前 |
| 単語帳として扱う名前 | `glossary*` | 単語帳（用語集）にするファイルとフォルダの名前 |
| 一括生成の対象ステータス | `in-review` | リソース全体やプロジェクト全体の生成（逆翻訳と LLM の判定）では、このステータスの訳文だけを対象にする。空にするとすべてのステータスが対象。セルや行を選んで行う生成はステータスに関係なく実行する |
| 逆翻訳のプロンプト | プラグインの既定の文 | LLM への指示。`{to}` は翻訳先の言語名に置き換わる |
| 単語帳の訳語をプロンプトに渡す | オン | 逆翻訳では、訳文に含まれる単語帳の単語と日本語の表記をプロンプトに追加する。判定では、原文に含まれる単語と訳文の言語の表記を追加する |
| 単語帳の指示文 | プラグインの既定の文 | 逆翻訳で、単語と訳語の一覧の前に置く指示 |
| 逆翻訳のモデル | 空 | 逆翻訳に使うモデル。空の場合は `generators` の `backJa` の `options` の `model` |
| 翻訳の判定のモデル | 空 | 判定に使うモデル。空の場合は `generators` の `judge` の `options` の `model` |
| 推論レベル（effort） | 指定しない | LLM に指定する推論レベル（リクエストの `reasoning_effort`）。「指定しない」ではリクエストに含めない |
| 翻訳の判定のプロンプト | プラグインの既定の文 | 判定用の LLM への指示。`{from}` は原文の言語名、`{to}` は訳文の言語の表示名に置き換わる。応答の 1 行目が OK か NG、2 行目以降が理由になるように書く |

ここで変更した値は、次回の逆翻訳と判定から常に使われます。プロンプト、単語帳を渡すかどうか、モデル、推論レベルは、生成ダイアログの「今回の実行のみの設定」で、その実行に限って変更することもできます（上の「1 つのセルだけ、逆翻訳や判定をする」）。

## コマンドライン

画面と同じ操作を CLI でも実行できます。デスクトップ版の配布物では、`node apps/cli/dist/index.js` の代わりに配布物フォルダの `loc-studio-cli.cmd` を使います（[docs/CLI.md](../../docs/CLI.md#デスクトップ版の配布物から使う)）。

```sh
P="--project /tmp/label-json"

# 訳文が入力済みで、逆翻訳が未生成の行を数える（設定の filters の id が条件式の欄になる）
node apps/cli/dist/index.js query $P --where notBackTranslated
# 条件に一致する行: 9 / 10 行（原文 208 文字 / 9 語）
#   texts/glossary/terms.json: 3 / 3
#   texts/scenario/chapter01.json: 3 / 3
#   texts/scenario/chapter02.json: 1 / 2
#   texts/ui/menu.json: 2 / 2

# 逆翻訳（プロジェクト全体。レビュー待ちの訳文だけ。結果は、プロジェクトの DB に残る）
node apps/cli/dist/index.js generate backJa $P
# backJa: 全体 6 / キャッシュ済み 0 / 生成 6 / 失敗 0
# 対象外（生成器が生成しないと判断したセル）: 54
node apps/cli/dist/index.js generate backJa $P
# backJa: 全体 6 / キャッシュ済み 6 / 生成 0 / 失敗 0
# 対象外（生成器が生成しないと判断したセル）: 54

# 行を選んでの逆翻訳（ステータスによらない。中国語の SHOP_WELCOME は、承認の済んだ訳文）
node apps/cli/dist/index.js generate backJa $P --keys SHOP_WELCOME --languages Chinese
# backJa: 全体 1 / キャッシュ済み 0 / 生成 1 / 失敗 0

# 中国語で逆翻訳が未生成の行（上で逆翻訳した SHOP_WELCOME は対象から外れる）
node apps/cli/dist/index.js query $P --languages Chinese --where notBackTranslated@Chinese
# 条件に一致する行: 5 / 10 行（原文 29 文字 / 5 語）
#   texts/glossary/terms.json: 3 / 3
#   texts/scenario/chapter01.json: 1 / 3
#   texts/ui/menu.json: 1 / 2

# 生成し直す（--force）。モデルと推論の強さを、この実行だけ変える（--param）
node apps/cli/dist/index.js generate backJa $P --keys SHOP_WELCOME --languages Chinese --force --param runModel=mock-large --param runEffort=high
# backJa: 全体 1 / キャッシュ済み 0 / 生成 1 / 失敗 0

# 逆翻訳の結果を読む
node apps/cli/dist/index.js query $P --languages Korean --where 'status@Korean = "in-review"' --columns text@Korean,backJa@Korean --limit 10
# 条件に一致する行: 3 / 10 行（原文 82 文字 / 3 語）
#   texts/scenario/chapter01.json  GREETING_MORNING
#     text@Korean: 좋은 아침이다, 용사여.
#     backJa@Korean: （逆翻訳のまね）좋은 아침이다, 용사여.
#   （あとの 2 行は省略）

# LLM の判定（プロジェクト全体。レビュー待ちの訳文だけ。結果は、プロジェクトの DB に残る）
node apps/cli/dist/index.js generate judge $P
# judge: 全体 6 / キャッシュ済み 0 / 生成 6 / 失敗 0
# 対象外（生成器が生成しないと判断したセル）: 54

# 判定が NG の行を読む
node apps/cli/dist/index.js query $P --languages English --where 'judge@English = NG' --columns judge@English --limit 10
#   texts/scenario/chapter01.json  POTION_DESC
#     judge@English: NG

# 検証（問題があると、終了コードが 1。--json で、機械が読める形）
node apps/cli/dist/index.js validate $P
#   error   POTION_DESC  English  labeljson.tagCount  tag-count  タグ <b> の数が日本語の本文と一致しません（日本語 1 個、この本文 0 個）。
#   error   MENU_ITEMS  Korean  labeljson.tagCount  tag-count  タグ <icon> の数が英語の本文と一致しません（英語 1 個、この本文 0 個）。
#   （ほかの行は省略）
# 検証したセル: 70（問題のあるセル: 9）、リソース: 4
# error 5 / warning 6 / info 0

# 進捗（ステータスが承認の割合。--json で、機械が読める形）
node apps/cli/dist/index.js status $P --resources "**/chapter01.json"
#   status: Japanese 3/3 (100%)  Korean 0/3 (0%)  British 1/3 (33.3%)  English 1/3 (33.3%)  Spanish 1/3 (33.3%)  Chinese 2/3 (66.7%)  Taiwanese 1/3 (33.3%)
```

サンプルデータには、検証で検出される誤り（タグの数の違い）と未翻訳の訳文を意図的に含めています。

## 確かめたこと

2026-12-03 と 2026-12-04 に、Windows 11 上でこのフォルダのコピーを使って確認しました。LLM にはすべて `mock-llm/server.mjs`（モック）を使っています。モックサーバーは、モデル名と推論レベルによって応答を変えません（受け取った値を標準出力の `PARAMS` の行に出力するだけです）。

- サービス層のテスト（`packages/server/src/label-json-sample.test.ts`、38 個。セルを選んで行う生成がステータスに関係なく実行できること、再生成、今回の実行のみの設定で送信するプロンプト・モデル・推論レベルを含む）: ツリーと名前の条件、JSON の読み書き（変更した値以外を書き換えないこと、行の追加、キーの変更、削除、新しいファイル）、保存時のステータスと更新日時、本文のトークン（タグ、ルビ、単語）、単語帳、タグの数の検証、逆翻訳（レビュー待ちだけ、キャッシュ、プロンプトと単語帳の設定）、LLM の判定（レビュー待ちだけ、原文と訳文の送り方、判定と理由の読み取り方、プロンプトと単語帳）、見比べる画面のカードの設定、ステータスの遷移、ステータスの名前と種類を設定で変更すること、進捗、`trust` の値ごとの動作。
- 画面（`npm run check:browser` の「サンプルプロジェクト label-json」。本番ビルドと headless の Chrome）: ツリー、独自の言語コードの見出し、ルビとタグと単語の表示、検証の印、「表示中のすべての言語」での逆翻訳（6 件を送信し、2 回目は送信しないこと）と LLM の判定、カードを並べた画面（3 枚が横に並び、下に判定と理由が表示されること、検証の指摘が表示されること）、編集画面の参照と用語、ステータスの承認、訳文を保存したあとのステータスと JSON の内容、プラグイン設定の画面、`trust: "always"` で確認ダイアログが表示されないこと。
- 画面（同じ `npm run check:browser`）では、2026-12-04 に、検証の印にカーソルを合わせるとすぐに説明が表示されること、検証結果を列として表示すること、承認済みの訳文のセルを選んで逆翻訳すること、今回の実行に限ってモデルと推論レベルを変更して送信すること、生成済みのセルを再生成すること、リソース全体では対象外に計上されることも確認しました。同じ日に、「列で絞り込む」の「ほかの列」から本文と逆翻訳を選んで値の有無で絞り込むこと、「状態で絞り込む」の「逆翻訳未生成」で残る行が、絞り込まない行から別に計算した行と一致すること、逆翻訳を生成した行が絞り込みから外れることも確認しました。
- CLI: 上の出力のとおりです。配布物の `loc-studio-cli.cmd` でも `generate`（逆翻訳と判定）と `query` を実行しました（`npm run check:desktop`）。

## できないこと、確かめていないこと

- 本物の LLM での逆翻訳と判定は確認していません。モックサーバーの判定はタグの数を比較するだけです。既定のプロンプトで本物の LLM が 1 行目に OK か NG を返すかどうかも未確認です（どちらでもない応答は「不明」になり、応答全体が理由に残ります）。
- 「全逆翻訳」専用のボタンはありません。画面では一括アクションのメニューから選択し、範囲を「プロジェクト全体」にします。一括アクションの「表示中のすべての言語」が対象にするのは、表に表示している言語です。CLI の `generate backJa` は、表示に関係なくすべての言語が対象です。
- プロンプト、単語帳を渡すかどうか、モデル、推論レベルは、設定画面のほか、生成ダイアログの「今回の実行のみの設定」でも変更できます。モデルは、`loc-studio.project.json` の `generators` の `options.models` に並べた候補からだけ選べます。
- 承認後の訳文は、一括生成の対象から外れます。以前に作成した逆翻訳の結果はセルに残り、本文が変わっていなければ「最新」のままです。
- 言語 ID に空白または条件式の記号（`( ) , " ' = < > ~ !`）を含めると、条件式（`where`）でその言語を指定できません。CLI の `--languages` はコンマ区切りのため、コンマを含む ID も使えません。設定画面の言語の欄で入力できる ID は、英数字と `_` と `-` の 40 文字までです（設定ファイルにはその他の文字も書けます）。日本語の文字、`-`、`_`、`@` を含む ID は、CLI の `validate`、`status`、`query` で動作することを確認しました。画面では、このサンプルの 7 つの ID だけを確認しています。
- macOS と Linux では動かしていません。
