# 設定リファレンス

設定にはプロジェクト設定とローカル設定の 2 種類があります。プロジェクト設定はチームで共有する設定で、プロジェクトフォルダの `loc-studio.project.json`（およびコードで記述する `loc-studio.config.ts`）に保存します。ローカル設定はその PC 固有の設定で、`settings.json` に保存します（ユーザー名、テーマなど）。プロジェクトフォルダに `loc-studio.local.json` を配置すると、その PC のそのプロジェクトに限り、ローカル設定・プラグイン設定・プロジェクト設定の値を上書きできます（[プロジェクトのローカル設定](#プロジェクトのローカル設定)）。Web モードでは、ローカル設定の代わりに利用者ごとの設定をサーバーに保存します（[WEB-MODE.md](WEB-MODE.md)）。Web モードのサーバー設定ファイル `server.json` も WEB-MODE.md で扱います。

本リファレンスは型定義（`packages/sdk/src/types.ts` の `ProjectConfig`）と実装コードに基づいて記述しています。実行して検証した例には、その検証範囲を明記しています。

## 目次

- [プロジェクト設定のファイル](#プロジェクト設定のファイル)
- [ProjectConfig のキー](#projectconfig-のキー)
- [すべてのキーを書いた例](#すべてのキーを書いた例)
- [use と options](#use-と-options)
- [name](#name)
- [trust](#trust)
- [languages](#languages)
- [pluginDirs](#plugindirs)
- [tree](#tree)
- [formats と syntaxes](#formats-と-syntaxes)
- [columns](#columns)
- [sources](#sources)
- [validators](#validators)
- [generators](#generators)
- [actions と review.targets](#actions-と-reviewtargets)
- [hooks](#hooks)
- [glossaries](#glossaries)
- [filters](#filters)
- [favorites](#favorites)
- [toolbar](#toolbar)
- [ui](#ui)
- [roles](#roles)
- [editor](#editor)
- [validation](#validation)
- [storage](#storage)
- [languageSets と grid](#languagesets-と-grid)
- [localSettings](#localsettings)
- [ローカル設定](#ローカル設定)
- [プロジェクトのローカル設定](#プロジェクトのローカル設定)
- [環境変数](#環境変数)

## プロジェクト設定のファイル

| ファイル | 役割 |
| --- | --- |
| `loc-studio.project.json` | JSON 形式の設定ファイル。画面の設定ダイアログが書き換える対象（一部のキーのみ） |
| `loc-studio.config.ts`（なければ `.mts`、`.js`、`.mjs` の順） | コードで記述する設定ファイル。TypeScript もそのまま読み込まれる |
| `loc-studio.local.json` | その PC のみの上書き設定。省略可能。このファイル単体ではプロジェクトとして認識されない（[プロジェクトのローカル設定](#プロジェクトのローカル設定)） |

上の 2 つのうちどちらか一方があればプロジェクトを開けます。どちらも存在しない場合はエラーとなり、探索したファイル名が表示されます。

両方ある場合、コード設定に値がある最上位キーは JSON 側の同じキーを丸ごと置き換えます（キーの中身はマージされません）。値が `undefined` のキーは無視されます。コード設定由来のキーは画面の設定ダイアログで読み取り専用となり、`updateProjectSettings` で変更しようとすると `locked` エラーになります。`loc-studio.local.json` の `project` に書かれたキーは、JSON 設定とコード設定のどちらの同じキーも置き換えます。

コード設定では、デフォルトエクスポートとして設定オブジェクト、またはそれを返す関数（`async` 可）を記述します。

```ts
// loc-studio.config.ts
import { defineConfig } from "@loc-studio/sdk";

export default defineConfig({
  name: "FromCode",
  validators: ["builtin.untranslated"],
});
```

JSON 設定があるプロジェクトに上のファイルを配置すると、`name` と `validators` がコード側の値になり、他のキーは JSON のまま維持されることを CLI（`tree` と `validate`）で確認済みです。関数を返す形式（`export default async () => ({ name: "..." })`）も同様に読み込まれます。`@loc-studio/sdk` はプラグインと同じ仕組みで解決されます（[plugins/loading.md](plugins/loading.md#sdk-の-import)）。

コード設定はプロジェクトフォルダ内の実行可能なコードであるため、プラグインと同様に信頼確認の対象です。画面のローカルモードでは、利用者が信頼するまで読み込まれず、`loc-studio.project.json` のみで開きます。JSON だけでは設定が不足する（JSON がない、`languages` がないなど）場合、プロジェクトは制限状態で開き、信頼するまで編集操作などはできません。コード設定が import できるのは、プロジェクトフォルダ内のファイル（相対 import）、Node 組み込みモジュール、`@loc-studio/sdk`、プロジェクトの `node_modules` にあるパッケージのみです。import の記述方法にも制約があります（[plugins/trust.md](plugins/trust.md#信頼の確認を通る書き方)）。CLI と Web モードでは確認なしで読み込みます。

設定構造の検証に通らない場合はプロジェクトを開けません。検証対象は次の項目です。

- `languages` が空でない配列で、各要素がオブジェクトであること
- 言語の `id` が空でない文字列で重複しないこと、`label` が文字列であること
- `basedOn` が文字列であり、存在する言語を指し、循環しないこと
- `pluginDirs` が文字列の配列であること
- `formats` / `syntaxes` / `columns` / `actions` / `validators` が配列であること

これ以外の不備（未登録の実装の指定など）は警告として扱われ、プロジェクト自体は開きます。警告は画面ではステータスバーの「警告とエラー」に、CLI では `plugins` の「警告」に表示されます。ただし、`actions`、`review.targets`、生成列の生成器、`localSettings.enforce` に関する警告は画面にのみ表示され、CLI の `plugins` には出力されません。

### JSON の書き方の決まり

`loc-studio.project.json` の読み込み仕様は次のとおりです。

- 最上位は JSON オブジェクトです。キーの順序は任意です。
- 厳密な JSON として解析します。コメント、末尾のカンマ、先頭の BOM はいずれも不可で、「設定ファイル … を読めませんでした: …」のエラーとなりプロジェクトを開けません。
- 本リファレンスに記載のない最上位キーは無視されます（警告も出ません）。キー名を書き間違えると、そのキーを省略したときと同じ動作になります。
- `${env:NAME}` の環境変数展開は `storage.path` と `storage.url` でのみ行われます（[storage](#storage)）。他の項目に記述しても展開されません。

BOM 付きファイル、コメント付きファイル、未知のキーを含むファイルについて、CLI の `tree` とサービス層で動作を確認済みです（前 2 つは読み込みエラー、未知のキーは警告なしで開きます）。

### 設定ファイルの確認（画面のローカルモード）

`loc-studio.project.json` も画面のローカルモードでは信頼確認の対象です。設定ファイルはデータ保存先、プラグインフォルダ、生成器などの接続先、参照する環境変数を決めるため、確認なしに適用すると、フォルダを開いただけで任意の接続先へ環境変数を送信させたり、意図しない接続先を生成器に使わせたりする恐れがあります。

確認対象は基盤項目です。`storage`、`pluginDirs`、`tree`、`formats`、`syntaxes`、`sources`、`generators`、`actions`、`hooks`、`glossaries`、`review` の 11 キーの内容（キー順を正規化した表現）と、ファイル全体で参照している `${env:NAME}` の変数名一覧を合わせてハッシュを計算します。信頼状態はこのハッシュ単位で、その PC のローカル設定 `plugins.trust` に記録されます。

- 基盤項目または `${env:NAME}` の参照が 1 つでもあれば、そのプロジェクトを初めて開く際に 1 回確認を求めます。`tree` や `formats` を記述したプロジェクトはすべて確認対象です。いずれもなければ確認は出ません。
- 信頼するまでプロジェクトは制限状態で開きます。環境変数は展開されず、共有 DB を開かず、ネットワーク通信を行わず、ツリーや生成器などの実装もインスタンス化しません。信頼済みのコード設定があっても読み込みません。
- `name`、`languages`、`columns`、`validators`、`filters`、`validation`、`languageSets`、`grid`、`localSettings` を変更してもハッシュは変わりません。他のメンバーが言語や列を編集しても再確認は不要です。
- 画面の「新しいプロジェクトを作成」と CLI の `init` で作成した設定ファイルは、作成時の内容を信頼済みとして記録します（基盤項目が含まれるのは既存 CSV / TSV の列マッピングを行った際の `formats` のみです）。利用者がその場で選んだ内容であるため、作成直後に再確認は出ません。後から基盤項目を書き換えると確認が求められます。
- 画面の設定ダイアログから設定ファイルを保存した場合（プロジェクト名、言語、列、検証、CSV / TSV 列マッピング、保存先、プラグインフォルダ）は、保存前のファイルが信頼済みであった場合に限り、保存後の内容を自動で信頼します。アプリ外部で基盤項目が変更されていた場合は、保存は行いますが自動信頼はせず、プロジェクトは制限状態に切り替わります。
- Git による更新や外部エディタでの編集などで基盤項目が変わると、次回開いたときまたは再読み込み時に再確認を求めます。
- CLI と Web モードでは確認なしで読み込みます。
- 設定ファイルに `"trust": "always"` を記述したプロジェクトは、画面のローカルモードでも確認なしで読み込みます（[trust](#trust)）。
- `loc-studio.local.json` はこのハッシュに含まれません。保存先や秘密情報を指定している場合は個別に確認します（[プロジェクトのローカル設定の確認](#確認画面のローカルモード)）。

確認ダイアログにはすべての基盤項目が `options` の値まで 1 行ずつ表示されます。1 項目あたりの `options` の値が 40 個を超える場合、残りは件数のみ表示されます（URL、パス、環境変数を含む値は省略されません）。500 文字を超える値は途中で切り詰めて残りの文字数を示します。URL として解釈できる値には実際の接続先（ホストとポート）が併記されます。表示の詳細は [GETTING-STARTED.md の「設定とプラグインの信頼」](GETTING-STARTED.md#設定とプラグインの信頼)を参照してください。

この挙動はサンプルプロジェクトのコピーをサービス層で `pluginTrust: "prompt"` として開いて確認済みです（初回は制限状態で開き、設定ファイルを信頼するとプラグインの確認へ進むこと、`name` 変更では再確認が出ず `tree` 変更では出ること、設定ダイアログ相当の `updateProjectSettings` による保存は自動信頼され、外部変更時は制限状態に切り替わってドラフトが保持されること、基盤項目も `${env:}` もない設定ファイルでは確認が出ないこと）。

## ProjectConfig のキー

| キー | 型 | 意味 |
| --- | --- | --- |
| `name` | `string` | プロジェクト名。省略時はフォルダ名 |
| `trust` | `"prompt" \| "always"` | 画面のローカルモードで設定ファイル・コード設定・プラグインの信頼確認を行うか。既定値は `"prompt"`（確認する） |
| `languages` | `LanguageDef[]` | 言語定義。必須 |
| `pluginDirs` | `string[]` | プラグイン探索フォルダ（プロジェクトからの相対パス）。既定値は `["loc-studio-plugins"]`。Web モードではプロジェクトまたはアプリフォルダ配下のみ有効 |
| `tree` | `UseRef` | リソースの一覧取得と読み書きを担う `TreeProvider`。既定値は `builtin.globTree` |
| `formats` | `FormatUse[]` | ファイル形式の割り当て。省略時は登録済みのすべてのフォーマットの `match` で判定 |
| `syntaxes` | `string[]` | 本文の記法（先頭から順に適用）。省略時は登録済みのすべての記法（用語集を使う `usesGlossary: true` の記法、同梱では `builtin.glossary` を除く） |
| `sources` | `Record<string, UseRef>` | 列ソースへの名前と `options` の割り当て |
| `columns` | `(ColumnDef \| ColumnUse)[]` | 列の構成。省略時は「キー」「本文」の 2 列 |
| `generators` | `Record<string, UseRef>` | 生成器への名前と `options` の割り当て |
| `actions` | `UseRef[]` | 使用するアクション |
| `hooks` | `UseRef[]` | 書き込み前後に呼ぶフック（記述順に実行） |
| `glossaries` | `UseRef[]` | 用語ソース（リソース外の場所から用語を読み込む実装）。記述順に、リソース由来の用語の後ろへ追加 |
| `filters` | `RowFilterUse[]` | 名前付きの絞り込み（プラグインが登録した実装）。ツールバーのボタンと条件式の欄として使える |
| `favorites` | `ProjectFavorite[]` | プロジェクトのお気に入り（絞り込みの条件式や集計の定義）。お気に入りのメニューとパネル、ツールバーのボタンに表示 |
| `toolbar` | `{ show?, hide?, base? }` か `ToolbarUse[]` | ツールバーに並べる部品。標準の並び（同梱のプラグインが登録した部品）に足す部品（`show`）と、消す部品（`hide`）を書く |
| `ui` | `{ hide?: UiPartId[] }` | ツールバーのほかの画面の部品（ツリー、上下のバー、お気に入りのパネル）のうち、表示しないもの |
| `roles` | `Record<string, RoleDef>` | 役割定義（Web モード）。同梱の役割に追加、または同じ ID で上書き |
| `editor` | `EditorConfig` | 本文編集画面の設定（参照する言語・列、文字数の数え方） |
| `validators` | `(string \| ValidatorUse)[]` | 使用するバリデータ |
| `validation` | `{ blockComplete?: Severity \| false, recheck?: boolean }` | 検証と「要確認」マークの設定 |
| `review` | `{ targets?: UseRef[] }` | レビューの転載先 |
| `storage` | `StorageConfig` | 共有 DB の設定 |
| `localSettings` | `{ defaults?, enforce? }` | ローカル設定の既定値と強制固定 |
| `languageSets` | `Record<string, LanguageId[]>` | 言語の表示セット |
| `grid` | `{ pinCommon?, maxPinnedRatio?, progressColumn?, progressUnit?, progress? }` | 表およびツリーの進捗表示設定 |

必須キーは `languages` のみです。各キーの省略時の動作、基盤項目への該当有無、Web モードでの変更権限、設定画面での対応項目は次のとおりです。

| キー | 省略時の動作 | 基盤項目 | Web モードでの変更権限 | 設定画面の項目 |
| --- | --- | --- | --- | --- |
| `name` | プロジェクトのフォルダ名 | | `manage` 権限 | プロジェクト名 |
| `trust` | `"prompt"`（画面のローカルモードで信頼確認を行う） | | サーバー管理者 | なし |
| `languages` | 省略不可 | | `manage` 権限 | 言語 |
| `pluginDirs` | `["loc-studio-plugins"]` | ○ | サーバー管理者 | プラグインフォルダ |
| `tree` | `builtin.globTree`（フォルダ内の `.csv` と `.tsv`） | ○ | サーバー管理者 | なし |
| `formats` | 登録済みの全フォーマットを各 `match()` で判定 | ○ | サーバー管理者 | CSV / TSV 列マッピング |
| `syntaxes` | 登録済みの全記法（用語集を使う記法は除く） | ○ | サーバー管理者 | なし |
| `sources` | 名前付き列ソースなし（列の `source` には列ソース ID を直接指定可） | ○ | サーバー管理者 | なし |
| `columns` | 「キー」と「本文」の 2 列 | | `manage` 権限 | 列 |
| `generators` | 名前付き生成器なし | ○ | サーバー管理者 | なし |
| `actions` | 有効なアクションなし | ○ | サーバー管理者 | なし |
| `hooks` | 実行するフックなし | ○ | サーバー管理者 | なし |
| `glossaries` | 用語ソースなし（用語集リソースと用語マーク付きの行のみ） | ○ | サーバー管理者 | なし |
| `filters` | 絞り込みなし | | `manage` 権限 | なし |
| `favorites` | プロジェクトのお気に入りなし（個人のお気に入りのみ） | | `manage` 権限 | なし |
| `toolbar` | 標準の部品をすべて、標準の並びで表示 | | `manage` 権限 | なし |
| `ui` | すべての部品を表示 | | `manage` 権限 | なし |
| `roles` | 同梱の 4 つの役割 | | サーバー管理者 | なし |
| `editor` | 参照欄は基準言語の本文とその言語の生成列。文字数はコードポイント数 | | `manage` 権限 | なし |
| `validators` | 検証なし | | `manage` 権限 | 検証 |
| `validation` | `blockComplete` は無効、`recheck` は有効 | | `manage` 権限 | なし |
| `review` | 転載先なし | ○ | サーバー管理者 | なし |
| `storage` | SQLite の `.loc-studio/meta.db` | ○ | サーバー管理者 | 共有 DB（`path` と共有方式のみ。`driver`・`url`・`schema` は設定ファイルで記述） |
| `localSettings` | 初期値も固定もなし | | `manage` 権限 | なし |
| `languageSets` | 表示セットなし | | `manage` 権限 | なし |
| `grid` | 共通グループを固定、固定上限 0.6、進捗は最初のレビュー列（なければ最初の選択式列）を行数で集計（独自計算なし） | | `manage` 権限 | なし |

- 「基盤項目」に ○ が付いたキーは、画面のローカルモードで信頼確認の対象です（[設定ファイルの確認](#設定ファイルの確認画面のローカルモード)）。
- 「設定画面の項目」が「なし」のキーは、設定画面の「プロジェクト設定」にある「その他の項目（JSON）」から JSON のまま編集できます（設定ファイルを直接編集しても同様です）。`localSettings` の既定値と固定は、「プロジェクト」の「一般」でも編集できます。列や検証のうち専用入力欄がない項目（選択肢、`options` など）は、設定画面の「詳細」で JSON として記述できます（[GETTING-STARTED.md の「作ったあとで変える」](GETTING-STARTED.md#作ったあとで変える)）。
- コード設定（`loc-studio.config.ts`）に定義されたキーは画面から変更できません。

## すべてのキーを書いた例

`ProjectConfig` の 26 キーをすべて記述した設定例です。各キーの詳細は後続の節で説明します。実際のプロジェクトでは必要なキーのみを記述してください。

```json
{
  "name": "MyGame",
  "trust": "prompt",
  "languages": [
    { "id": "ja", "label": "日本語", "pinned": true },
    { "id": "en", "label": "英語", "basedOn": "ja", "group": "欧米", "hint": { "lang": "en" } },
    { "id": "ko", "label": "韓国語", "basedOn": "ja", "group": "アジア", "pinned": ["text"] },
    { "id": "legacy", "label": "旧訳（参照用）", "basedOn": "ja", "editable": false }
  ],
  "languageSets": { "出荷": ["ja", "en", "ko"] },

  "pluginDirs": ["loc-studio-plugins"],
  "storage": { "driver": "sqlite", "path": ".loc-studio/meta.db" },
  "tree": { "use": "builtin.globTree", "options": { "include": ["Text/**/*.csv"], "glossary": ["Text/Glossary/**"] } },
  "formats": [
    {
      "use": "builtin.csv",
      "match": "**/*.csv",
      "options": {
        "key": "ID",
        "text": { "ja": "JP", "en": "EN", "ko": "KR", "legacy": "OLD" },
        "columns": { "maxLength": "MaxLen", "note": "Note" },
        "term": { "keys": ["TERM_*"] }
      }
    }
  ],
  "syntaxes": ["builtin.braces", "builtin.tags", "builtin.glossary"],
  "glossaries": [
    { "use": "builtin.csvGlossary", "options": { "path": "Glossary/vendor-terms.csv", "key": "ID", "text": { "ja": "JP", "en": "EN" } } }
  ],
  "filters": [
    { "use": "mystudio.notGenerated", "id": "notTranslated", "label": "機械翻訳がまだ", "options": { "column": "mt" } }
  ],
  "favorites": [
    { "id": "untranslated", "label": "未翻訳", "where": "text@any is empty", "toolbar": true },
    { "id": "koWip", "label": "韓国語: 作業中", "where": "textStatus@ko = wip", "languages": ["ja", "ko"] },
    {
      "id": "progress",
      "label": "言語ごとの進み具合",
      "summary": {
        "perLanguage": true,
        "counts": [{ "label": "未翻訳", "where": "text is empty" }, { "label": "確定", "where": "textStatus = done" }],
        "calcs": [{ "label": "翻訳率", "expr": "(rows - 未翻訳) / rows", "format": "percent" }, { "label": "残り", "expr": "rows - 確定" }]
      }
    }
  ],
  "toolbar": {
    "base": "standard",
    "hide": ["builtin.toolbar.rowStates.unsaved"],
    "show": [{ "use": "mystudio.languageFilter", "group": "rowStates", "options": { "label": "未翻訳の言語", "where": "text@{language} is empty" } }]
  },
  "ui": { "hide": ["tree.matchCounts", "status.storage"] },
  "sources": {
    "teamStatus": { "use": "builtin.db", "options": { "namespace": "mygame.status" } }
  },
  "generators": {
    "mt": { "use": "llm.translate", "options": { "endpoint": "https://llm.example.internal/v1", "model": "my-model" } }
  },
  "actions": ["mystudio.trim"],
  "hooks": ["mystudio.resetOnSave"],
  "review": {
    "targets": [{ "use": "mystudio.openTicket", "options": { "baseUrl": "https://tracker.example.com" } }]
  },

  "columns": [
    { "use": "builtin.key", "id": "key" },
    { "id": "note", "kind": "meta", "scope": "entry", "label": "備考", "type": "string", "source": "file" },
    { "id": "due", "kind": "meta", "scope": "entry", "label": "期限", "type": "date", "source": "builtin.db" },
    { "use": "builtin.text", "id": "text" },
    { "use": "builtin.length", "id": "length", "languages": ["en", "ko"], "open": "text" },
    {
      "use": "builtin.textStatus",
      "id": "textStatus",
      "source": "teamStatus",
      "type": {
        "enum": [
          { "value": "todo", "label": "未着手", "color": "gray" },
          { "value": "wip", "label": "作業中", "color": "amber" },
          { "value": "done", "label": "確定", "color": "ink", "complete": true, "from": ["wip"], "roles": ["reviewer", "manager"] }
        ],
        "default": "todo"
      }
    },
    { "use": "builtin.reviewStatus", "id": "reviewStatus", "of": "text" },
    { "use": "llm.translation", "id": "mt", "generator": "mt", "languages": ["en", "ko"] },
    { "id": "tools", "kind": "actions", "scope": "language", "label": "操作", "actions": ["mystudio.trim"] }
  ],
  "validators": [
    "builtin.placeholders",
    "builtin.tagBalance",
    "builtin.maxLength",
    { "use": "builtin.whitespace", "severity": "info" },
    { "use": "builtin.untranslated", "languages": ["en", "ko"] }
  ],
  "validation": { "blockComplete": "error", "recheck": true },

  "roles": {
    "lqa": { "label": "LQA", "can": ["edit", "review"], "editColumns": ["textStatus"], "reviewColumns": ["reviewStatus"] }
  },

  "editor": {
    "referenceLanguages": ["en"],
    "referenceColumns": ["note", "mt"],
    "count": { "unit": "codepoints", "skipTokens": true }
  },
  "grid": { "pinCommon": true, "maxPinnedRatio": 0.6, "progressColumn": "reviewStatus", "progressUnit": "rows" },
  "localSettings": {
    "defaults": { "ui.theme": "light", "review.forwardOnPost": "ask" },
    "enforce": { "plugins.local.formats": "deny" }
  }
}
```

この設定例は次の構成を前提としています。

- 見出しが `ID,JP,EN,KR,OLD,MaxLen,Note` の CSV ファイル（`Text/` 配下）。`Text/Glossary/` 配下の CSV は用語集リソースとして扱われ、キーが `TERM_` で始まる行は他のリソース内でも用語になります。
- 用語ソース `builtin.csvGlossary` が読み込む、見出しが `ID,JP,EN` の `Glossary/vendor-terms.csv`（ツリー外）。ファイルが存在しない場合は警告を出し、その用語ソースなしで動作します。
- プラグインフォルダ（`loc-studio-plugins/`）に配置したアクション `mystudio.trim` / `mystudio.openTicket`（[plugins/action.md](plugins/action.md#例)）とフック `mystudio.resetOnSave`（[plugins/hook.md](plugins/hook.md#例)）。`actions`、`hooks`、`review.targets` には同梱実装がないためプラグインが必要です。プラグインを置かない場合はこれら 3 キーを省略します。
- 同じプラグインフォルダに配置した絞り込み `mystudio.notGenerated`（[plugins/filter.md](plugins/filter.md#例)）。`filters` にも同梱実装がないため、プラグインを置かない場合はこのキーも省略します。
- 同じプラグインフォルダに配置したツールバーの部品 `mystudio.languageFilter`（[plugins/toolbar.md](plugins/toolbar.md#例-言語を選んでその言語の条件で絞り込む)）。`toolbar` は、標準の並びから「未保存」（`builtin.toolbar.rowStates.unsaved`）を消し、この部品を「状態で絞り込む」のまとまりに足しています。プラグインを置かない場合は、`show` を削除します。
- `generators` の接続先（`endpoint`）はサンプル URL です。生成を実行するまで接続は発生しません。

2026-11-18 に Windows 11（Node.js 26.5.1）で、この設定ファイル、上の CSV（3 行）、2 つの文書から取り出したプラグインを一時フォルダに配置して次を確認しました。

- CLI の `plugins` とサービス層の `info()` で読み込みエラー・警告が 0 件であること（初稿では `editor.referenceColumns` に `columns` 未定義の `"maxLength"` を記載しており、サービス層から警告が出たため修正済み）。
- `tree`、`validate`、`status` が設定どおりに動作すること（リソース 1 件、`MaxLen` 列による文字数上限、空白指摘の `info` 化）。
- `textStatus` を「未着手」から「確定」に変更する `set` が選択肢の `from` によりブロックされること（`更新 0 / ブロック 1`）。
- `run mystudio.trim` で本文前後の空白を除去して `save` すると、フックにより該当言語の `textStatus` が「作業中」になり、そこから「確定」へ遷移できること。
- 日付列（`due`）に `2026-12-01` を書き込め、`2026-02-30` は拒否されること。
- `generate mt --dry-run` が英語・韓国語の 6 件をカウントすること（実際の通信なし）。

画面上での起動確認は行っていません。`roles`、`editor`、`grid`、`languageSets`、`localSettings`、`review.targets` については警告なしで読み込まれることのみ確認しました（詳細動作は各節およびサービス層のテストを参照）。

2026-12-01 に用語集関連キー（`tree.options.glossary`、`formats[].options.term`、記法 `builtin.glossary`、`glossaries`）を追加した構成で再検証し、CLI の `plugins` とサービス層の `info()` でエラー・警告がないこと、`glossary` が `Text/Glossary/terms.csv`・`Text/main.csv` の `TERM_` 行・`Glossary/vendor-terms.csv` の計 3 件を返すこと、`tokens`（言語 `ja`）で「王都」「薬草」に用語マークが付くことを確認しました。

2026-12-03 に `length` 列へ `open` を追加した構成で再検証し、CLI の `plugins`（`--json` の `errors` / `warnings` が空）とサービス層の `info()` でエラー・警告がないこと、`info().columns` の `length` 列に `open: "text"` が含まれることを確認しました（画面確認なし）。`open` の他の値、言語の `basedOnColumn`、`grid.progress` はこの例に含めていません（各節および [plugins/progress.md](plugins/progress.md) を参照）。

同日、`trust`（`"prompt"`）を追加した構成でも CLI の `plugins`（`--json` の `errors` / `warnings` が空）、`tree`、`validate`、`generate mt --dry-run`（8 件カウント）を確認しました（サービス層の `info()` および画面は未確認）。`"always"` の挙動は [trust](#trust) に記載しています。

2026-12-04 に `filters`（絞り込み `mystudio.notGenerated`）を追加した構成で再検証し、CLI の `plugins`（`--json` の `errors` / `warnings` が空）、`query --where "notTranslated"`（英語か韓国語の本文がある 3 行をカウント）、`generate mt --where "notTranslated" --dry-run` を確認しました（サービス層の `info()` および画面は未確認）。

2026-12-09 に `favorites`、`toolbar`（ツールバーの部品 `mystudio.languageFilter`）、`ui` を追加した構成で再検証し、CLI の `plugins`（`--json` の `errors` / `warnings` が空）とサービス層の `info()`（`warnings` と `pluginErrors` が空、`ui.hidden` が 2 件、`favorites` が 3 件、`toolbarItems` が 1 件）を確認しました。あわせて、`query --per-language --count "未翻訳=text is empty" --count "確定=textStatus = done"` が言語ごとの行数と条件ごとの数を出力すること、お気に入り `progress` の集計の定義でサービス層の `summary` が言語ごとの行を返すことを確認しました。画面での表示は、この構成では確認していません。

同日、`toolbar` を、標準の並びから消す部品（`hide` に `builtin.toolbar.rowStates.unsaved`）と足す部品（`show` に `mystudio.languageFilter`）を書く形に、`ui.hide` を `tree.matchCounts` と `status.storage` に書き換えた構成で再検証しました。この例の設定、見出しを合わせた CSV、文書から取り出したプラグイン（`action.md`、`hook.md`、`filter.md`、`toolbar.md` の例）を一時フォルダに配置し、CLI の `plugins`（`--json` の `errors` / `warnings` が空）とサービス層の `info()`（設定ファイルとプラグインを信頼したあと、`warnings` と `pluginErrors` が空、`ui.hidden` が 2 件、`favorites` が 3 件、`toolbarItems` が 23 件で、標準の部品から「未保存」を除いた 22 個のあとに、まとまりが `rowStates` の `mystudio.languageFilter` が入ること、`rendererModule("mystudio.languageFilter", "toolbar")` のハッシュが一致すること）を確認しました。画面での表示は、この構成では確認していません（`toolbar` に `hide` と `show` を書いた構成の画面は、`sample_projects/label-json` で確認しています）。

2026-12-10 に、お気に入り `progress` の集計の定義に計算列（`calcs`。翻訳率と残り）を追加した構成で再検証しました。同じ手順（この例の設定、見出しを合わせた CSV、文書から取り出したプラグインを一時フォルダに配置）で、CLI の `plugins`（`--json` の `errors` / `warnings` が空）とサービス層の `info()`（`warnings` と `pluginErrors` が空、`favorites` が 3 件で、`progress` の `summary` に `calcs` が 2 件入ること）を確認しました。あわせて、その定義でサービス層の `summary` が、言語ごとの行に翻訳率（`100.0%`、`75.0%` など）と残りの行数を返すこと、CLI の `query --per-language --count … --percent "翻訳率=(rows - 未翻訳) / rows" --calc "残り=rows - 確定"` が同じ値を出力することを確認しました。画面での表示は、この構成では確認していません（計算列のあるお気に入りの画面は、`sample_projects/label-json` で確認しています）。

## use と options

実装（ツリー、フォーマット、記法、列ソース、列、生成器、アクション、バリデータ、独自描画）は、プラグインが `id` を付けて登録します。設定では `use` に `id` を指定して実装を選び、実装に渡す値を `options` に記述します。

```json
{ "use": "mystudio.lineWidth", "options": { "maxWidth": 18, "maxLines": 3 }, "languages": ["ja"] }
```

`UseRef` は、文字列（`"builtin.globTree"`）または `{ "use": "...", "options": { ... } }` の形式です。文字列での指定は、`options` が空の指定と同じ扱いです。`options` は、実装の関数が呼ばれるたびに `ctx.options` として渡されます（ツリーは `TreeContext.options`、フォーマットは `FormatContext.options`、列ソースは `ColumnSourceContext.options`、バリデータは `ValidateContext.options` など）。

同じ `id` が複数の層で登録された場合は、後の層が優先されます（`builtin`、アプリ、プロジェクト、個人の順）。上書きが発生したことは警告として表示されます。層については [plugins/loading.md](plugins/loading.md#プラグインフォルダと層) を参照してください。設定で指定した `id` が登録されていない場合は警告になります（`tree`、`formats`、`syntaxes`、`validators`、`hooks`、`sources`、列の `use`、列の `source` と `renderer` が対象です。画面では `actions`、`review.targets`、生成列の `generator` についても表示されます）。

## name

```json
"name": "MyGame"
```

プロジェクト名です。画面上部のバーと、ツリーの最上位（CLI の `tree` の 1 行目）に表示されます。省略時はプロジェクトのフォルダ名になります。名前を変更しても、DB の記録や信頼確認には影響しません。

## trust

```json
"trust": "always"
```

画面のローカルモードで信頼確認を行うかどうかを指定します。

| 値 | 動作 |
| --- | --- |
| `"prompt"`（既定） | 設定ファイルの基盤項目、コード設定、プラグインを、利用者が確認して信頼するまで使用しない（[設定ファイルの確認](#設定ファイルの確認画面のローカルモード)、[plugins/trust.md](plugins/trust.md)） |
| `"always"` | 確認を行わない。プロジェクトを開くと、設定ファイル、コード設定、プロジェクトのローカル設定、プラグインをそのまま使用する |

`"always"` を指定したプロジェクトのフォルダを画面で開くと、確認ダイアログを表示せずに、そのフォルダのプラグインのコードが実行され、設定に書かれた接続先へ接続します。内容を確認するのは、そのフォルダを PC に入れる人です。チーム内で配布するプロジェクトのように、開く人が内容を確認する必要のない場合に使用します。出所の分からないフォルダは、開く前に設定ファイルのこのキーとプラグインフォルダを確認してください。

- 参照されるのは `loc-studio.project.json` に記述した値のみです。コード設定（`loc-studio.config.*`）とプロジェクトのローカル設定（`loc-studio.local.json` の `project`）に記述した値は、信頼確認には使用されません。
- `"prompt"` と `"always"` 以外の値を指定すると、プロジェクトを開けません（確認なしの扱いにはなりません）。
- 信頼確認で拒否される import の記述（[plugins/trust.md](plugins/trust.md#断る書き方)）の検査も行いません。CLI と同じ扱いです。
- CLI と Web モードでは、このキーに関係なく確認なしで読み込みます。Web モードでこのキーを変更できるのはサーバー管理者のみです。
- 信頼の記録（ローカル設定の `plugins.trust`）には何も書き込みません。後から `"always"` を外すと、最初から確認を求めます。

`sample_projects/label-json` がこの設定を使用しています。2026-12-03 に Windows 11 で、信頼の記録がない設定フォルダを使い、サービス層（`pluginTrust: "prompt"`）と画面の本番ビルド（headless の Chrome）で、確認ダイアログが表示されずにプラグインが読み込まれて開くこと、キーを外すと確認待ちになること、`"prompt"` を指定すると確認待ちになること、未知の値では開けないことを確認しました（`packages/server/src/label-json-sample.test.ts`、`npm run check:browser`）。

## languages

`LanguageDef` の配列です。1 つ以上の言語が必要です。

| キー | 型 | 意味 |
| --- | --- | --- |
| `id` | `string` | 言語 ID。任意の文字列で、標準のロケールである必要はない（例: `"JaEnglish"`、`"zh-Hans"`）。アプリは内容を解釈しない。重複不可 |
| `label` | `string` | 表示名。必須 |
| `basedOn` | `string` | 基準言語の ID。存在する言語を指し、循環しないこと。省略した言語は原文として扱う。検証（`builtin.placeholders`、`builtin.untranslated`）、編集画面の「参照」、「要確認」の判定で使用 |
| `basedOnColumn` | `string` | 基準列の ID（下記）。省略時は基準言語の本文が「参照値」になる |
| `editable` | `boolean` | `false` で読み取り専用。既定値は `true`。本文の編集（`setText`）は `blocked` になる |
| `hint` | `{ font?, dir?, lang? }` | 表示用のヒント。`font`（フォント名）、`dir`（`"ltr"` / `"rtl"`）、`lang`（HTML の `lang`）。編集画面、表、詳細パネルで使用 |
| `group` | `string` | 言語切り替えパネルでのグループ（折りたたみ可能） |
| `pinned` | `boolean \| string[]` | 表の固定側に配置するか。`true` で最初から固定。列 ID の配列を指定すると、その言語の指定した列だけを固定し、残りの列は横スクロールする（空の配列は固定なしと同じ） |

```json
"languages": [
  { "id": "ja", "label": "日本語", "pinned": true },
  { "id": "JaEnglish", "label": "英語（日本語から翻訳）", "basedOn": "ja", "group": "英語" },
  { "id": "ar", "label": "アラビア語", "basedOn": "ja", "hint": { "dir": "rtl", "lang": "ar" } },
  { "id": "legacy", "label": "旧訳（参照用）", "basedOn": "ja", "editable": false }
]
```

### 基にする列（basedOnColumn）

`basedOn` は基準言語を指定します。`basedOnColumn` を指定すると、基準言語のどの列を参照値にするかも指定できます。省略時は基準言語の本文が参照値になります。

```json
"languages": [
  { "id": "ja", "label": "日本語" },
  { "id": "en", "label": "英語", "basedOn": "ja", "basedOnColumn": "plain" }
]
```

この例では、英語の参照値は日本語の `plain` 列（たとえば、本文からルビのタグを除いた計算列）の値になります。原文の本文に、訳文へ持ち込まない記法が含まれる場合に使用します。

参照値は次の 3 か所で使われます。

| 使用箇所 | 基準列を指定したときの動作 |
| --- | --- |
| 検証の `ctx.base`（`builtin.placeholders`、`builtin.untranslated` など） | `base.value` が基準列の値（文字列化したもの）になる。`base.tokens` はその値を記法で分割したもの |
| 本文編集画面の「参照」 | 基準言語の本文の代わりに基準列の値を表示する（名前は「日本語 / ルビなし（基準列）」の形式）。「原文の変数・タグ」のボタンもこの値から作る |
| 比較画面の「参照」（[セルを開いたときの動き](#セルを開いたときの動きopen)） | 編集画面と同じ |

- 指定できるのは値を持つ列です。計算列、ファイル内の列、列ソースの列、キー列を指定できます。言語ごとの列（`scope: "language"`）の場合は基準言語のセルの値を、行に 1 つの列（`scope: "entry"`）の場合はその行の値を使用します。
- 基準列に値がない行（`undefined` / `null`）では、参照値なしとして扱います（検証の `ctx.base` は `undefined`）。
- 基準言語の本文も並べて表示したい場合は、`editor.referenceLanguages` にその言語を指定します。
- 次の指定は、警告を出したうえで本文を参照値にします: `columns` にない列、アクション列と生成列、基準言語に存在しない列（列の `languages` で対象外）、`basedOn` のない言語への指定。本文の列を指定した場合は、指定なしと同じ扱いです（警告は出ません）。
- 「要確認」マーク（`validation.recheck`）と進捗の重み（`grid.progressUnit` の `characters` / `words`）は、基準列を指定していても基準言語の本文で判定します。
- 設定画面の「言語」の表に「基準列」の欄があります（[GETTING-STARTED.md の「作ったあとで変える」](GETTING-STARTED.md#作ったあとで変える)）。

## pluginDirs

```json
"pluginDirs": ["loc-studio-plugins", "tools/loc-plugins"]
```

プロジェクトのプラグインを探索するフォルダを、プロジェクトフォルダからの相対パスで列挙します。省略時は `["loc-studio-plugins"]` です。

- 指定すると既定値を置き換えます。`loc-studio-plugins` も引き続き使う場合は、配列に含めてください。`"pluginDirs": ["my-plugins"]` と記述したプロジェクトで、CLI の `plugins` の「探したプラグインフォルダ」に `my-plugins` だけが表示されることを確認済みです。
- フォルダが存在しなくてもエラーにはなりません（`plugins` に「フォルダなし」と表示されます）。
- ここに列挙したフォルダは、すべてプロジェクトの層（`project`）として扱われます。アプリフォルダや個人フォルダのプラグインは、この設定とは別に読み込まれます（[plugins/loading.md](plugins/loading.md#プラグインフォルダと層)）。
- 文字列の配列でない場合はプロジェクトを開けません。
- 同梱のツリー（`builtin.globTree`）の既定の除外対象に含まれるプラグインフォルダは、プロジェクト直下の `loc-studio-plugins` のみです。別名のプラグインフォルダに `.csv` や `.tsv` がある場合は、`tree` の `exclude` に追加してください。
- 基盤項目です。画面のローカルモードでは信頼確認の対象となり、Web モードではサーバー管理者のみが変更できます。Web モードでは、プロジェクトまたはアプリフォルダ配下にあるフォルダのみが有効です。

## tree

`tree` では、リソースの一覧取得と読み書きを担う `TreeProvider` を指定します。既定値は同梱の `builtin.globTree` で、プロジェクトフォルダ以下のファイルを走査します。同梱のツリー、フォーマット、記法、バリデータ、列ソース、列の説明は [bundled-plugins/builtin/](bundled-plugins/builtin/guide.md) にまとめています。

| `builtin.globTree` の options | 型 | 既定 | 意味 |
| --- | --- | --- | --- |
| `include` | `string[]` | `["**/*.csv", "**/*.tsv"]` | 対象にするパス（glob、`/` 区切り） |
| `exclude` | `string[]` | `["**/node_modules/**", "**/.git/**", "**/.loc-studio/**", "loc-studio-plugins/**"]` | 除外するパス。指定すると既定の除外を置き換えるため、`.loc-studio` と `loc-studio-plugins` も必要なら改めて指定する |
| `glossary` | `string[]` | `[]` | 用語集として扱うリソースのパス（glob）。一致するリソースは、すべての行が用語になる（[GLOSSARY.md](GLOSSARY.md)） |

```json
"tree": { "use": "builtin.globTree", "options": { "include": ["Assets/Text/**/*.csv"] } }
```

glob の解釈には picomatch を使用し、ドットで始まる名前にも一致します。シンボリックリンクは辿らず、プロジェクトフォルダ外のパスは扱いません。書き込みでは、同じフォルダに一時ファイルを作成してから置き換えます。読み込み後にファイルが書き換えられていた場合は、書き込まずにバージョンの競合として扱います（バージョンは更新時刻とサイズで判定）。

外部 API 経由でリソースを読み書きする `TreeProvider` は、プラグインとして実装します（[plugins/tree.md](plugins/tree.md)）。

## formats と syntaxes

### formats

`FormatUse[]` で、どのリソースをどのフォーマットで読み込むかを指定します。

| キー | 型 | 意味 |
| --- | --- | --- |
| `use` | `string` | フォーマットの ID |
| `match` | `string` | 対象リソースのパス（glob）。省略時はそのフォーマット自身の `match()`（拡張子や先頭のバイト）で判定 |
| `options` | `object` | フォーマットに渡す値 |

記述順に評価し、最初に一致したものを使用します。どれにも一致しないリソースは読み込めません（「扱えるフォーマットがありません」）。`formats` を省略すると、登録済みのすべてのフォーマットを後の層のものから順に `match()` で判定します。

同梱のフォーマットは `builtin.csv`（`.csv`）と `builtin.tsv`（`.tsv`）です。文字コードは UTF-8、UTF-16、Shift_JIS に対応しています（下記の `encoding`）。その文字コードとして不正なバイト列はエラーになります。BOM の有無は保持されます。保存時は、変更したフィールドの生のテキストだけが変わり、他のバイトは変わりません（見出しにない列を追加する場合は下記）。

| `builtin.csv` / `builtin.tsv` の options | 型 | 意味 |
| --- | --- | --- |
| `key` | `string` | キー列の見出し。省略時は先頭の列 |
| `text` | `Record<言語 ID, 見出し>` | 各言語の本文列の見出し。省略した言語は、言語 ID と同じ見出しの列 |
| `columns` | `Record<string, 見出し>` | ファイル内の列。`"列 ID"`（行に 1 つ）または `"列 ID@言語 ID"` から見出しへのマッピング。値は文字列で、`source` が `"file"` の列（下記）やバリデータ（`maxLength`）が参照する |
| `stableId` | `string` | 安定 ID の列の見出し |
| `term` | `{ column?: string, keys?: string[] }` | 用語マーク。`column` で指定した見出しの列の値が空・`0`・`false`・`no`・`off` 以外の行と、キーが `keys` の glob に一致する行を用語として扱う（[GLOSSARY.md](GLOSSARY.md#行に用語の印を付ける)） |
| `delimiter` | `string` | 区切り文字。フォーマットの既定（CSV は `,`、TSV はタブ）を上書き |
| `encoding` | `"auto"` \| `"utf-8"` \| `"utf-16le"` \| `"utf-16be"` \| `"shift_jis"` | 文字コード。既定値は `"auto"`（下記） |
| `addColumns` | `"all-rows"` \| `"header-only"` \| `"never"` | 書き込みに必要な列が見出しにない場合の扱い。既定値は `"all-rows"`（下記） |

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

`encoding` は、リソースの読み書きに使う文字コードです。

- `"auto"`（既定）: 先頭に UTF-16 の BOM があればその UTF-16、なければ UTF-8 として読み込みます。Shift_JIS は自動判別しません。
- `"shift_jis"`: Shift_JIS（Windows-31J。`"sjis"`、`"cp932"` とも指定できます）として読み書きします。フォルダごとに文字コードが異なる場合は、`formats` に `match` の異なる項目を並べ、Shift_JIS 側にだけ `encoding` を指定します（先に一致した項目が使われます）。
- 書き戻しには、読み込み時と同じ文字コードを使用します。変更していないセルのバイトは変わりません。
- Shift_JIS のリソースに Shift_JIS で表せない文字（ハングルや簡体字、絵文字など）を保存しようとすると、「文字「확」（U+D655）は Shift_JIS で表せません。」と表示されて保存に失敗します。ファイルは変更されず、編集内容は未保存のまま残ります。
- Shift_JIS には、同じ文字を表すバイト列が 2 通りあるもの（「Ⅰ」などの機種依存文字の一部）があります。読み込んで書き戻すと元のバイト列に戻らないファイルは、読み込み時点でエラーになります（バイト列が気付かないうちに変わるのを防ぐためです）。UTF-8 か UTF-16 に変換してから使用してください。
- 新規リソース（リソースの作成）は `encoding` の文字コードで作成されます。`"auto"` は BOM なしの UTF-8、UTF-16 は BOM 付きです。
- 未対応の名前を指定すると、そのリソースは読み込めません（「設定の encoding は … のいずれかで指定してください」）。

設定にある見出し（`text`、`columns`、`stableId`）がファイルにない場合、読み込み時に「設定にある列「FR」が見出しにありません。」という警告が出て、その列は空として読み込まれます。その列に空でない値を書き込むと、`addColumns` の指定に従って列を追加します。

- `"all-rows"`（既定）: 見出しの末尾に列を追加し、各レコードの末尾にも空のフィールドを追加して、表を長方形に保ちます。
- `"header-only"`: 見出しと、値を書き込むレコードにだけフィールドを追加します。他のレコードは変更しません。
- `"never"`: 列を追加せず、保存は失敗します（「列「FR」が見出しにありません（…）。設定 addColumns が "never" のため列は追加しません。」）。ドラフトは残ります。

追加する列の見出しには、設定に記述した見出しを使います。`text` に指定のない言語は、言語 ID を見出しにします。空の値を書き込むだけでは列は追加されません。上の 3 つの動作は、サンプルプロジェクトのコピーに言語 `fr`（見出し `FR`）とファイル内の列 `note@ja`（見出し `NoteJA`）を追加し、サービス層の `setText`、`save`、`setCell` で確認しました。`"all-rows"` では、保存後の `ui.csv` は次のようになりました。

```csv
ID,JP,EN,CN,KR,MaxLen,FR,NoteJA
UI_OK,決定,OK,确定,확인,4,Valider,
UI_CANCEL,キャンセル,Cancel,取消,취소,6,,短く
UI_SAVE_CONFIRM,セーブしますか？,Save your progress?,要保存吗？,저장하시겠습니까?,12,,
UI_GOLD,所持金：{gold} G,Gold: {gold} G,持有金：{gold} G,소지금: {gold} G,,,
```

### syntaxes

記法は、本文中の変数、タグ、制御コードを検出する方法です。検証（`builtin.placeholders` など）とハイライト表示に使用します。`syntaxes` に複数指定すると先頭から順に適用し、前の記法が本文と判断した部分だけを次の記法で分割します。フォーマットが独自の記法を持つ（`Format.syntax`）場合は、そちらを優先します。`syntaxes` を省略すると、登録済みのすべての記法を使用します。ただし、用語集を使う記法（`builtin.glossary` など、`usesGlossary: true` のもの）は、`syntaxes` に指定した場合にのみ使用します。用語集の構築にはすべてのリソースの読み込みが必要で、用語集を使わないプロジェクトにその負荷をかけないためです。

| ID | 検出対象 | トークンの種類 |
| --- | --- | --- |
| `builtin.braces` | `{name}`、`{0}`、`{player.name}` | `variable` |
| `builtin.printf` | `%s`、`%d`、`%1$s`、`%05.2f` など（`%%` は本文） | `variable` |
| `builtin.tags` | `<b>`、`</b>`、`<color=#ff0000>`、`<br/>` | `tag` |
| `builtin.glossary` | 用語集の用語（本文の言語での表記。検出方法は [GLOSSARY.md](GLOSSARY.md#本文の中の用語の探し方)） | `text` のまま `term` を付与する。`syntaxes` では最後に指定する |

## columns

`columns` は表の列構成です。各要素には、列定義（`ColumnDef`）そのもの、またはプラグインが登録した列を選んで上書きする `ColumnUse` を記述します。省略時は「キー」「本文」の 2 列（ID は `key` と `text`）のみになります。

### ColumnDef

| キー | 型 | 意味 |
| --- | --- | --- |
| `id` | `string` | 列 ID（必須）。セル ID（言語別の列は `列ID@言語ID`）、設定の `of`、DB の記録に使われる |
| `kind` | `"key" \| "text" \| "meta" \| "computed" \| "actions" \| "generated" \| "review"` | 列の種類（必須） |
| `label` | `string` | 表示名 |
| `scope` | `"entry" \| "language"` | `entry`: 行に 1 つ。`language`: 言語ごとに 1 つ（必須） |
| `languages` | `string[]` | 特定の言語にのみ表示する。省略時は全言語 |
| `type` | `"string" \| "number" \| "boolean" \| "date" \| { enum, default? }` | 値の型。`"date"` は日付で、値は `"2026-11-15"` 形式の文字列。画面では日付入力欄で編集し、空にすると値を削除する。形式の異なる値と実在しない日付（2 月 30 日など）の書き込みは `invalid` で拒否する |
| `source` | `string` | 値の読み書きに使う列ソース。`sources` のキー、登録済みの列ソースの ID、または `"file"` |
| `of` | `string` | `kind: "review"` の対象列の ID |
| `actions` | `string[]` | `kind: "actions"` に並べるアクションの ID |
| `generator` | `string` | `kind: "generated"` の生成器。`generators` のキー（該当するキーがなければ生成器の ID として検索） |
| `basis` | `"text"` | 値を設定した時点の本文のバージョンを記録する。本文が変更されると、その値に「変更あり」が付く |
| `history` | `boolean` | `false` で変更履歴の対象から外す |
| `options` | `object` | 列に渡す値。`compute`、`display`、独自描画が参照する |
| `display` | `"link" \| "progress" \| "color" \| "tags"` | 同梱の表示形式（下記） |
| `renderer` | `string` | プラグインが登録した独自描画の ID。`display` より優先する。本文の列にも指定できる（[plugins/renderer.md](plugins/renderer.md)） |
| `open` | `"edit" \| "view" \| "text" \| "expand" \| "none" \| { action } \| { renderer }` | セルをダブルクリック（または Enter / F2）したときの動作（[下記](#セルを開いたときの動きopen)）。省略時は列の種類ごとの既定の動作 |
| `compute` | 関数 | `kind: "computed"` の値を計算する関数。JSON には記述できないため、プラグインが列として登録する |

種類ごとの動作は次のとおりです（画面と `packages/server` のコードに基づく）。

- `key`: キー。値はフォーマットから取得します。
- `text`: 本文。フォーマット経由で読み書きし、編集は未保存の変更（ドラフト）を経由します。
- `meta`: ステータスなどの値。`source` が省略または `"file"` の場合は、ファイル内の列（フォーマットの `meta` / `languageMeta`。CSV では `options.columns` でマッピングした列）になります。それ以外は列ソースが読み書きします。`type` が `{ enum }` ならドロップダウン、`string` / `number` ならセル内編集、`boolean` はチェックボックスです。
- `review`: レビュー。`of` で対象列を指定します。列ソースには、`postReview` / `listReviews` を実装したものを使います。
- `generated`: 生成列。生成器の結果をキャッシュして表示します。
- `actions`: アクションのボタンを並べる列です。
- `computed`: 計算列。プラグインが登録した列の `compute(ctx)` で、表示する行の分だけ計算します。値は保存されず、読み取り専用で、絞り込みに使用できます。`ctx` には `entry`、`language` と `text`（言語ごとの列のみ。未保存の編集を含む）、`row`、`options`（列の `options`）が含まれます。戻り値 `{ value, error? }` の `error` や `compute` が投げた例外は、セルのエラーマークとして表示されます。`compute` のない計算列は警告になります。計算列の値は、バリデータ、アクション、生成器、他の計算列、進捗の計算から `row.get(列 ID, 言語 ID)` で取得できます。バリデータが `columns` で指定すれば、計算列のセルも検証できます（値は、本文と同じ記法でトークンに分割して渡されます）。

### 同梱の見せ方（display）

`display` を指定すると、コードを書かずにセルの表示形式を変更できます。対象は `meta` 列（`type` が `string` / `number`）、計算列、生成列です。選択式の列（enum）、本文、キー、レビュー列、チェックボックス、アクション列には適用されません。

| `display` | 表示形式 |
| --- | --- |
| `link` | 値が `http://` か `https://` の URL の場合は、新しいタブで開くリンクにする。それ以外は文字列のまま表示 |
| `progress` | 数値をバーと割合で表示する。範囲は 0〜1、列の `options.max` があれば 0〜`max` |
| `color` | 色見本と値を表示する。色見本が付くのは `#rgb` などの 16 進表記、`rgb()` / `hsl()`、色名の場合のみ |
| `tags` | 配列、または区切り文字（列の `options.separator`。既定値は `,`）で分割した文字列を、タグとして並べる |

```json
{ "id": "wiki", "kind": "meta", "scope": "entry", "label": "資料", "type": "string", "source": "builtin.db", "display": "link" }
```

### セルを開いたときの動き（open）

セルをダブルクリックしたとき（表にフォーカスがある状態での Enter / F2 も同様）の動作は、列の `open` で指定できます。省略時は列の種類ごとの既定の動作になります。

| 列 | 既定の動作 |
| --- | --- |
| 本文 | 本文の編集画面を開く |
| キー | キー変更ダイアログを開く（ダブルクリックのみ） |
| レビュー列 | 投稿画面を開く（Enter では判定の選択肢を開く） |
| 選択式の列 | 選択肢を開く |
| 文字・数値の列（編集できる人） | その場で編集する |
| 計算列、生成列、文字・数値の列（編集できない人） | 比較画面を開く（生成列はダブルクリックのみ。Enter では生成ボタンを押す） |
| その他（チェックボックス、アクション列など） | 内容が途中で切れている行を展開する（[GETTING-STARTED.md の行の高さ](GETTING-STARTED.md#表)） |

`open` に指定できる値は次のとおりです。

| `open` | 動作 |
| --- | --- |
| `"edit"` | 本文編集画面を開く。本文以外の列に指定すると、その列の言語の本文を編集する（言語ごとの列のみ） |
| `"view"` | 比較画面を開く。左に参照（参照値、`editor` の参照言語と参照列）、右にセルの値とその言語の本文を並べる。編集はできない。値は記法に従ってハイライト表示する。「本文を編集」で編集画面に移動できる |
| `"text"` | 値のみを表示する画面を開く（参照は表示しない。「値をコピー」ボタンがある） |
| `"expand"` | その行を、内容がすべて見える高さに展開する。もう一度実行すると元に戻る |
| `"none"` | 何もしない |
| `{ "action": "<アクションの ID>" }` | 設定の `actions` にあるアクション（対象が `cell` か `row`）を、そのセルに対して実行する。実行権限のない役割の利用者には理由を表示する |
| `{ "renderer": "<独自描画の ID>" }` | プラグインの独自描画が内容を描画する画面を開く（[plugins/renderer.md](plugins/renderer.md#セルを開いた画面を描く)） |
| `{ "cards": [[カード, …], …] }` | 同じ行のセルをカードとして並べた画面を開く（下記の「カードを並べた画面」）。編集はできない。「本文を編集」で編集画面に移動できる |

```json
"columns": [
  { "use": "builtin.key", "id": "key" },
  { "use": "builtin.text", "id": "text" },
  { "use": "builtin.length", "id": "length", "open": "text" },
  { "use": "mystudio.plain", "id": "plain", "open": "edit" }
]
```

- 列定義（プラグインが登録した `ColumnDef.open`）と設定の `columns` の要素のどちらにも指定できます。設定側の指定が優先されます。
- 誤った `open` の指定（未知の動作名、未登録のアクションや独自描画、設定の `actions` にないアクション、行に 1 つの列への `"edit"`、`cards` 内の設定にない列や言語）は、警告を出して既定の動作にします。警告には、何がなぜ使えないかが表示されます（`cards` の場合は、何段目の何枚目かも示します）。
- 比較画面は、`open` を指定しなくても、セルの右クリックメニューの「値を比較…」から、値を持つ任意の列のセルで開けます。

#### カードを並べた画面（cards）

`open` に `{ "cards": [...] }` を指定すると、そのセルを開いたときに、同じ行のセルをカードとして並べた画面が表示されます。どのセルをどう並べて比較するかを、列ごとに設定で指定できます（比較画面では、並べる内容が `editor` の参照言語と参照列で決まり、列ごとには変更できません）。

`cards` は段の配列です。各段はカードの配列で、同じ段のカードは同じ幅で横に並びます。

```json
{
  "use": "llm.translation",
  "id": "back",
  "generator": "back",
  "languages": ["en", "ko"],
  "open": {
    "cards": [
      [
        { "column": "text", "language": "ja", "label": "翻訳元（{language}）" },
        { "column": "back", "label": "逆翻訳の結果" },
        { "column": "text", "label": "逆翻訳した文章（{language}）" }
      ],
      [{ "column": "check", "label": "LLM の判定" }]
    ]
  }
}
```

カード（`CellCard`）のキーは次のとおりです。

| キー | 型 | 意味 |
| --- | --- | --- |
| `column` | `string` | 表示する列の ID。必須。設定の `columns` にある列（アクション列は不可） |
| `language` | `string` | 言語ごとの列で表示する言語の ID。省略時は開いたセルの言語 |
| `basedOn` | `boolean` | `true` で、開いたセルの言語の基準言語（`basedOn`）のセルを表示する。`language` との併用は不可 |
| `label` | `string` | カードの見出し。`{language}` は表示する言語の表示名に、`{column}` は列名に置換される。省略時は「言語の表示名 の列の名前」 |
| `renderer` | `string` | カードの内容を描画する独自描画の ID。省略時はその列の `renderer`。それもなければ既定の表示（選択肢、列の `display`、記法に従ってハイライトした文字列） |

カードには、値に加えて次の情報が表示されます。

- 生成列のカードの見出しに、生成の状態（最新、変更あり、未生成）。
- 値に付随する説明（生成器が付けた判定理由など）。
- 本文の列のカードに、その本文の検証の指摘。
- 計算列のエラー。

表示できないカードは次のように扱われます。

- 言語ごとの列のカードで言語が決まらない場合（行に 1 つの列から開いて `language` を指定していない場合や、`basedOn` を指定したが開いたセルの言語に基準言語がない場合）と、その言語に存在しない列の場合は、カードに理由を表示します。
- 現在の利用者が閲覧できない列（Web モードの役割で見えない列）のカードは表示しません。カードが 1 枚も残らない段は、段ごと表示しません。

「次の行」「前の行」（Alt+↓ / Alt+↑）で、同じ並びのまま別の行へ移動できます。

2026-12-03 に Windows 11 で、`sample_projects/label-json`（逆翻訳と LLM の判定の列に、上の例と同じ並びの `cards` を指定したプロジェクト）のコピーを、画面の本番ビルドと headless の Chrome で開いて確認しました。確認したのは、3 枚のカードが同じ高さの位置に同じ幅で並び、その下に判定のカードが表示されること、本文のカードを本文の列の独自描画が描画すること、判定の理由と本文の検証の指摘がそのカードに表示されること、「本文を編集」で編集画面に移動できることです（`npm run check:browser` の「サンプルプロジェクト label-json」）。表示できないカードの扱い、カードの `renderer`、`basedOn` は画面のコンポーネントテスト（`apps/web/components/cell-open.test.tsx`）で確認しており、実際のブラウザでは未確認です。誤った指定に対する警告は `packages/core/src/columns.test.ts` で確認しています。

### 登録された列を選ぶ（ColumnUse）

```json
{ "use": "builtin.textStatus", "id": "textStatus" }
{ "use": "builtin.reviewStatus", "id": "reviewStatus", "of": "text" }
{ "use": "builtin.textStatus", "id": "textStatus", "source": "tracker" }
```

`use` に登録済みの列の ID を指定すると、その定義を複製し、記述したキーで上書きします。型で定義されているキーは `id`、`label`、`languages`、`type`、`source`、`of`、`actions`、`generator`、`options`、`display`、`renderer` です。上書きはキー単位の置き換えで、`type` や `options` も内容をマージせずに丸ごと置き換えます（`type` を指定すると列挙の選択肢も置き換わります）。`compute` は登録された関数のまま変わりません。`id` を省略すると列の ID が登録 ID（`builtin.textStatus` など）になるため、短い ID を付けてください。

- ID が重複した列は、後ろのものを無視します（警告）。
- レビュー列は、`of` が設定内の別の列を指していない場合は表示されません（警告）。
- `source` が `sources` にも登録済みの列ソースにも存在しない場合、列は表示されますが値は読み書きできません（警告）。
- `renderer` が登録されていない場合は、既定の表示になります（警告）。

### 同梱の列

`builtin.*` の 5 つの列が登録されています（`packages/builtin/src/default-columns.ts`）。選択肢や表示名はこのプラグインの既定値であり、アプリの固定値ではありません。

| 登録 ID | kind / scope | 列ソース | 内容 |
| --- | --- | --- | --- |
| `builtin.key` | `key` / `entry` | なし | キー |
| `builtin.text` | `text` / `language` | なし | 本文 |
| `builtin.textStatus` | `meta` / `language` | `builtin.db` | ラベル「テキスト」。`todo`（未着手）、`wip`（作業中）、`done`（確定、`complete`）。既定値は `todo`。`basis: "text"` |
| `builtin.reviewStatus` | `review` / `language` | `builtin.reviews` | ラベル「レビュー」。`none`（未レビュー）、`doing`（レビュー中）、`back`（差し戻し、`requireComment`）、`ok`（承認、`complete`）。既定値は `none`。`of: "text"` |
| `builtin.length` | `computed` / `language` | なし | ラベル「文字数」。本文（未保存の編集を含む）の Unicode コードポイント数。`{ "use": "builtin.length", "id": "length" }` で指定する |

本文の列に `text` 以外の ID を付けた場合は、`reviewStatus` の `of` もその ID に合わせます。

### 列挙（enum）の選択肢

```json
{
  "use": "builtin.textStatus",
  "id": "textStatus",
  "type": {
    "enum": [
      { "value": "todo", "label": "未着手", "color": "gray" },
      { "value": "translated", "label": "翻訳済み", "color": "blue" },
      { "value": "approved", "label": "承認", "color": "green", "complete": true }
    ],
    "default": "todo"
  }
}
```

| キー | 意味 |
| --- | --- |
| `value` | 保存する値 |
| `label` | 表示名。省略時は `value` |
| `color` | 色。`gray`（`grey` も同じ）、`ink`（`black` も同じ）、`amber`（`yellow`、`orange` も同じ）、`red`、`green`、`blue`、`purple`、または `#rrggbb` などの CSS の色 |
| `complete` | `true` の選択肢が進捗の分子になる（ツリーの進捗、`status` コマンド）。言語ごとの列では、`validation.blockComplete` の対象にもなる |
| `requireComment` | レビュー列で、この判定にコメントを必須にする |
| `from` | この値に変更できるのは、現在の値がここに列挙した値である場合のみ。省略時はどの値からでも変更できる |
| `roles` | この値を選択できる役割の ID（Web モード）。省略時は、その列を変更できる役割であれば誰でも選択できる |

値のないセルは `default` の値として扱います。進捗は、`complete` の選択肢の件数を全体の件数で割った割合です。対象の値が変更されたことを示すマークが付いた値は、`complete` として数えません。

`from` と `roles` を使うと、状態遷移をスタジオのルールに合わせられます。次の例は、「確定」に変更できるのは「作業中」からのみで、かつ役割が reviewer か manager の利用者に限る、というルールです。

```json
"enum": [
  { "value": "todo", "label": "未着手" },
  { "value": "wip", "label": "作業中" },
  { "value": "done", "label": "確定", "complete": true, "from": ["wip"], "roles": ["reviewer", "manager"] }
]
```

- ルールに合わない変更は `blocked` エラーで拒否します。複数行の一括変更では、合わない行だけをスキップし、他の行は変更します。画面では、選べない選択肢は理由付きで無効になります。
- 現在の値と同じ値への変更は、遷移として扱いません。
- レビュー列の判定にも使用できます。レビュー列では、直前の判定を現在の値として扱います。
- `roles` は、ローカルモードとサーバー管理者には適用されません。`from` は全員に適用されます。
- フックが返した変更（[hooks](#hooks)）は、`from` と `roles` に関係なく反映されます。
- 設定では表現できない条件（行によって異なる、他の列の値に依存する、など）は、フックの `before` で実装します。

## sources

`sources` では、列ソースに名前と `options` を割り当てます。列の `source` には、この名前または登録済みの列ソースの ID を指定します。

```json
"sources": {
  "tracker": { "use": "example.trackerStatus", "options": { "baseUrl": "http://127.0.0.1:4010" } },
  "reviewsB": { "use": "builtin.reviews", "options": { "namespace": "reviews.team-b" } }
}
```

同梱の列ソースは次のとおりです。

| ID | 内容 | options |
| --- | --- | --- |
| `builtin.db` | ホストの DB（共有 DB）の `cells(名前空間)` に値を保存する。変更した時点で保存される。バージョン番号で競合を検出 | `namespace`（既定値は `builtin.db`） |
| `builtin.reviews` | レビューの投稿を `log(名前空間)` に追記する（書き換えも削除もしない）。セルの値は最新の投稿の判定で、その投稿のコメントと投稿者も表のセルに表示される。リンクは `名前空間 + ".links"` に保存する。値を直接保存することはできない | `namespace`（既定値は `builtin.reviews`） |

`namespace` を変えると、同じ列ソースでも保存先を分けられます。

## validators

`validators` には、使用するバリデータを列挙します。各要素は文字列（ID）、または次の形式のオブジェクトです。

| キー | 型 | 意味 |
| --- | --- | --- |
| `use` | `string` | バリデータの ID |
| `options` | `object` | バリデータに渡す値 |
| `severity` | `"error" \| "warning" \| "info"` | 重要度の上書き |
| `languages` | `string[]` | 対象言語 |
| `columns` | `string[]` | 対象にする列の ID（省略時はバリデータの既定、それもなければ本文の列すべて）。本文の列のほか、値を持つ列（`kind: "meta"`）と計算列（`kind: "computed"`）を指定できる。それ以外の列の ID を指定すると、そのバリデータはどのセルにも適用されない |

重要度は、設定の `severity`、指摘自体の `severity`、バリデータの既定、`"error"` の順で決まります。同じバリデータを、条件を変えて複数回指定できます（サンプルでは言語ごとに `maxWidth` を変えています）。検証結果はファイルには書き込みません。

### 同梱のバリデータ

| ID | 既定の重要度 | 検出対象（`code`） | options |
| --- | --- | --- | --- |
| `builtin.placeholders` | error | 基準言語と比較した、変数・タグ・制御コードの過不足（`placeholder-missing`、`placeholder-extra`）。基準言語のない言語と空の本文は対象外 | `ignoreTags`（`true` でタグを比較しない。既定値は `false`） |
| `builtin.tagBalance` | error | タグの対応と入れ子（`tag-unclosed`、`tag-unexpected-close`） | `voidTags`（閉じタグが不要なタグ名の配列。既定値は `["br"]`） |
| `builtin.maxLength` | error | 文字数の上限（`too-long`）。コードポイント数で数える。上限がなければ何もしない | `max`（数値。指定すると行ごとの上限より優先）、`metaKey`（行の上限を読み取る `meta` のキー。既定値は `"maxLength"`）、`count`（`"all"` で本文全体を数える。既定では変数・タグ・制御コードを除いた本文のみ） |
| `builtin.whitespace` | warning | 前後の空白と連続スペース（`leading-space`、`trailing-space`、`double-space`）。修正案付き | なし |
| `builtin.untranslated` | warning | 訳文が空、または原文と同じ（`empty`、`same-as-base`）。`empty` は原文が空でない場合のみ、`same-as-base` は原文の本文部分に文字（Unicode の Letter）がある場合のみ指摘する。基準言語のない言語は対象外 | なし |

`builtin.maxLength` で行ごとの上限を読み取るには、CSV の見出しを `meta` にマッピングします（サンプルの `"columns": { "maxLength": "MaxLen" }`）。

## generators

`generators` では、生成器に名前と `options` を割り当てます。生成列（`kind: "generated"`）の `generator` には、この名前を指定します。名前が見つからない場合は、生成器の ID として検索します。

同梱の `@loc-studio/plugin-llm` は、LLM（OpenAI 互換 API。LiteLLM など）を使う生成器を 2 つ登録します。同梱プラグインとは別のパッケージですが、画面、サービス層、CLI のすべてのコマンドで登録されます。このプラグインの使い方、設定項目、設計、実装は [bundled-plugins/llm/](bundled-plugins/llm/guide.md) にまとめています。生成器を自作する方法は [plugins/generator.md](plugins/generator.md) を参照してください。

| 生成器 | 生成する値 | 設定の `columns` に `use` で追加できる列 |
| --- | --- | --- |
| `llm.translate` | その言語の本文を別の言語（既定は日本語）に翻訳した文章（機械翻訳、逆翻訳） | `llm.translation`（表示名「機械翻訳」） |
| `llm.evaluate` | その言語の本文（訳文）を原文と比較した判定。`OK`、`WARNING`（正しいか疑わしい）、`NG` のいずれか。理由は判定の横に表示される | `llm.evaluation`（表示名「翻訳の評価」。3 つの判定を色付きの選択肢として持つ） |

### LLM で機械翻訳と翻訳の評価をする

設定は 2 か所で行います。`generators` で生成器に名前と接続先を割り当て、`columns` に同梱の列を `use` で追加して、`generator` にその名前を指定します。

```json
"generators": {
  "mt": { "use": "llm.translate", "options": { "endpoint": "https://llm.example.internal/v1", "model": "my-model" } },
  "check": { "use": "llm.evaluate", "options": { "endpoint": "https://llm.example.internal/v1", "model": "my-model" } }
},
"columns": [
  { "use": "builtin.key", "id": "key" },
  { "use": "builtin.text", "id": "text" },
  { "use": "llm.translation", "id": "mt", "generator": "mt", "languages": ["JaEnglish", "ko"] },
  { "use": "llm.evaluation", "id": "mtCheck", "generator": "check", "languages": ["JaEnglish", "ko"] }
]
```

- `languages` には、翻訳や評価の対象とする言語（訳文の言語）を指定します。省略すると、すべての言語に列が表示されます。
- 機械翻訳の入力は、そのセルの言語の本文です。本文が空の場合は生成しません。
- 評価の入力は、そのセルの言語の本文（訳文）と原文の本文です。原文には、その言語の `basedOn`（基準言語）の本文を使用します。別の言語と比較したい場合は、プラグイン設定の「翻訳の評価: 比較元の原文言語」または `options` の `source` に言語 ID を指定します。原文の言語が決まらない言語、原文の言語そのもの、原文か訳文が空の行は評価しません。
- 結果は共有 DB にキャッシュされます。本文（評価では原文または訳文）が変更されると、セルに「変更あり」マークが付き、以前の結果はそのまま残ります。再生成すると「最新」に戻ります。「変更あり」の行は、絞り込みの「要確認」と条件式の `stale` で検索できます。
- 評価の判定は条件式と集計に使用できます（`mtCheck@ko = NG`、`mtCheck@ko >= WARNING`。大小関係は `OK`、`WARNING`、`NG` の順）。
- 列の表示名、選択肢の表示名と色は、`use` と並べて `label` や `type` を指定すると変更できます（保存される値は `OK` / `WARNING` / `NG` のままにしてください）。
- 生成の実行方法（セルのボタン、選択した行、絞り込みに一致する行、リソース全体、プロジェクト全体、CLI）は、他の生成列と同じです（[QUERY.md の一括アクション](QUERY.md#一括アクション)、[CLI.md の generate](CLI.md#generate)）。

#### 接続先（generators の options）

接続先は、プロジェクト設定の `generators` の `options` に記述します。外部へ接続するための値であるため、設定の信頼確認の対象となり、Web モードではサーバー管理者のみが変更できます。

| options | 型 | 既定 | 対象の生成器 | 意味 |
| --- | --- | --- | --- | --- |
| `endpoint` | `string` | なし（必須） | 両方 | OpenAI 互換 API のベース URL。`<endpoint>/chat/completions` に POST する |
| `model` | `string` | なし（必須） | 両方 | モデル名 |
| `models` | `string[]` | なし | 両方 | 生成の実行者がその実行に限って選択できるモデルの候補。指定すると、生成ダイアログに「モデル」の選択肢が表示される（`model` と、ここに列挙したモデル）。指定しなければモデルは変更できない |
| `reasoningEffort` | `"default"` / `"low"` / `"medium"` / `"high"` | プラグイン設定の値 | 両方 | 推論レベル（リクエストの `reasoning_effort`）。`"default"` の場合はリクエストに含めない。プラグイン設定より優先する |
| `apiKeySecret` | `string` | `"llm.apiKey"` | 両方 | API キーを保持する秘密情報の名前。秘密情報が未設定の場合は、`Authorization` ヘッダーを付けずに送信する |
| `temperature` | `number` | `0` | 両方 | |
| `timeoutMs` | `number` | `60000` | 両方 | 1 リクエストあたりのタイムアウト |
| `instructions` | `string` | なし | 両方 | プロンプトの末尾に追加する文章（用途ごとの補足） |
| `prompt` | `string` | プラグイン設定の値 | 両方 | プロンプト。プラグイン設定より優先する |
| `to` | `string` | プラグイン設定の値 | `llm.translate` | 翻訳先の言語名。プラグイン設定より優先する |
| `toLanguage` | `string` | プラグイン設定の値 | `llm.translate` | 用語集の訳語として渡す表記の言語 ID。プラグイン設定より優先する |
| `glossary` | `boolean` | プラグイン設定の値 | `llm.translate` | 用語集を使用するか。プラグイン設定より優先する |
| `source` | `string` | プラグイン設定の値 | `llm.evaluate` | 比較元の原文言語の ID。プラグイン設定より優先する |

API キーは秘密情報 `llm.apiKey` から読み込みます（ローカル設定の `secrets.llm.apiKey`、[プロジェクトのローカル設定](#プロジェクトのローカル設定)の `settings` の `secrets.llm.apiKey`、または環境変数 `LOC_STUDIO_SECRET_LLM_APIKEY`）。チームで共有する設定ファイルには記述しないでください。API キーはキャッシュキーに含まれません。

`endpoint` または `model` が未設定の場合、生成は「オプション "endpoint" が設定されていません」のエラーで失敗します。エラーには、設定に何を記述すればよいかも表示されます。

#### プロンプトなどの設定（プラグインの設定）

プロンプト、翻訳先、比較元の原文言語は、プラグイン設定で指定します。設定画面の「プラグイン設定」の下に、`@loc-studio/plugin-llm` のページとして表示されます。値はプロジェクトの `loc-studio-plugin-settings/%40loc-studio%2Fplugin-llm.json` に保存され、チームで共有されます（[plugins/settings.md](plugins/settings.md)）。Web モードでは、`manage` 権限を持つ役割が変更できます。

| 項目（設定ファイルのキー） | 既定 | 意味 |
| --- | --- | --- |
| 機械翻訳: 翻訳先の言語（`translateTo`） | `日本語` | プロンプト内の `{to}` に展開される言語名 |
| 機械翻訳: プロンプト（`translatePrompt`） | 「ユーザーが送る文章を{to}に翻訳してください。」で始まる 3 行 | モデルへ渡す指示文。`{to}` は翻訳先の言語名に置換される |
| 機械翻訳: 用語集を使用（`translateGlossary`） | 使用する | 本文に含まれる用語とその訳語をプロンプトに追加する（[GLOSSARY.md の機械翻訳に用語を渡す](GLOSSARY.md#機械翻訳に用語を渡す)） |
| 機械翻訳: 用語集の訳語言語（`translateToLanguage`） | なし | 訳語として渡す表記の言語 ID。空の場合は、他の言語の表記をすべて渡す |
| 機械翻訳: 用語集の指示文（`translateGlossaryPrompt`） | 「次の用語は、用語集の訳語を使って翻訳してください。」 | 用語一覧の前に挿入する文章 |
| 翻訳の評価: 比較元の原文言語（`evaluateSource`） | なし（その言語の `basedOn`） | 原文として比較する言語の ID |
| 翻訳の評価: プロンプト（`evaluatePrompt`） | 判定基準（OK / WARNING / NG の意味、変数とタグの確認、理由を日本語で書くこと） | モデルへ渡す判定基準の指示文。応答形式（判定と理由の JSON）の指示は、この後ろに自動で追加される |
| 推論レベル（effort）（`reasoningEffort`） | 指定しない（モデル既定） | 機械翻訳と翻訳の評価で指定する `reasoning_effort`。「指定しない」の場合はリクエストに含めない |

- プロンプトの入力欄は複数行です。「既定値を入力欄に反映」を押すと、既定の文章を基に書き換えられます。入力欄を空にして保存すると、既定値に戻ります。
- 同じ生成器を用途ごとに別の値で使いたい場合は、`generators` の `options`（`prompt`、`to`、`source`、`instructions`）に指定します。`options` の値はプラグイン設定より優先されます。
- プロンプトや翻訳先を変更すると、キャッシュキーが変わります。変更前の値で生成した結果は「変更あり」になり、再生成できます。元の値に戻すと、以前の結果が再び「最新」として表示されます。

キャッシュキーは、生成器の ID、`version`、`cacheParams`、入力の全文で構成されます。`cacheParams` の内容は、`llm.translate` では `endpoint`、`model`、翻訳先、`instructions`、`temperature` と、既定から変更した場合のプロンプトです。`llm.evaluate` では `endpoint`、`model`、プロンプト、`instructions`、`temperature` です（比較元の原文は入力側に含まれます）。

#### まとめて送る件数（バッチサイズ）

どちらの生成器も、既定では 1 件ずつ送信します（1 回のリクエストに 1 つの本文）。生成時にバッチサイズを指定すると、その件数を 1 回のリクエストにまとめて送信します（画面の生成ダイアログの「バッチサイズ（1 回のリクエスト件数）」、一括アクションの「バッチサイズ（1 回のリクエスト行数）」、CLI の `generate --batch-size`、サービス層の `generate` の `batchSize`）。

- 1 件の場合は、本文をそのまま送信し、応答をそのまま結果とします。
- 2 件以上の場合は、`id` を付けた JSON 配列で送信し、モデルに `id` ごとの結果の配列を返させます。応答に不足している `id` があるなど、形式の合わない応答は、そのバッチ全体を失敗として扱い、再試行します（2 回まで）。
- バッチサイズを大きくするとリクエスト回数は減りますが、モデルの応答が形式から外れやすくなります。失敗が増えた場合は、件数を減らしてください。
- 同時に送信するリクエストは 2 つまでです。

#### 確かめた範囲

- 生成器の単体テストは、`fetch` を差し替えて実行しています（`packages/plugin-llm/src/*.test.ts`）。
- サービス層、CLI、画面は、ローカルに立てた OpenAI 互換サーバー（`chat/completions` に固定の応答を返すもの）に対して確認しています。生成、キャッシュ、「変更あり」、条件に一致する行だけの生成、バッチサイズ、プラグイン設定は `packages/server/src/llm.test.ts` で、画面の操作は `npm run check:browser` で確認しています。CLI でも、同じサーバーに対して、サンプルプロジェクトのコピーで `generate`（`--where`、`--keys`、`--batch-size`）と `query` を実行しました（出力は [CLI.md の generate](CLI.md#generate) に掲載しています）。
- 実際の LLM の API と実際の LiteLLM には、接続しての確認を行っていません。既定のプロンプトで実際のモデルがどの程度正しく判定するか、まとめて送信したときに形式を守るかも未確認です。

## actions と review.targets

`actions` には、使用するアクションを列挙します（`UseRef`。`options` はアクションの `ctx.options` として渡されます）。各アクションは `target` を持ちます。

| `target` | 対象 | 呼び出し方（サービス層） | 画面での配置 |
| --- | --- | --- | --- |
| `cell` | セル | 行ごとに呼び出す。`cellId` が必要 | アクション列のボタン、複数行選択時のバー |
| `row` | 行 | 行ごとに呼び出す | アクション列のボタン、複数行選択時のバー |
| `column` | 列 | 1 回だけ呼び出す。`cellId` が必要 | 列見出しの「⋮」メニュー |
| `selection` | 選択範囲 | 1 回だけ呼び出す（行を指定しなければ全行） | 複数行選択時のバー |
| `file` | ファイル | 1 回だけ呼び出す（全行） | ツールバーの「アクション ▾」 |
| `review` | レビューの投稿 | 設定の `review.targets` に指定し、投稿の転載時に呼び出す。`actions` に指定しても `run` では実行できない | レビューの投稿パネル |

アクション列は、`kind: "actions"` の列の `actions` に ID を列挙したものです。アクションが返したセルの変更（`patches`）は、画面での編集と同じルールで反映されます。本文は未保存の変更になるため、保存が必要です。反映できなかった変更は理由付きのエラーとして返され、他の変更は反映されます。`cell` 対象と `row` 対象のアクションは、対象が 20 行を超える場合にジョブとして実行されます。CLI の `run` では、`review` 以外のすべての対象を実行できます（[CLI.md](CLI.md#run)）。

`review.targets` は、レビュー投稿の転載先です。指定できるのは `target: "review"` のアクションのみです（それ以外を指定すると、画面の「警告とエラー」に警告が表示されます）。アクションが `links`（チケットなどへのリンク）を返すと、投稿に紐づけて保存します。転載するかどうかは、ローカル設定 `review.forwardOnPost`（[ローカル設定](#ローカル設定)）で決まります。転載に失敗しても投稿自体は失敗とせず、警告になります。同じ投稿を同じ転載先へ二重に転載することはありません。

```json
"actions": ["mystudio.trim"],
"review": { "targets": [{ "use": "mystudio.openTicket", "options": { "baseUrl": "https://tracker.example.com" } }] }
```

このアクションの実装と、実行して確認した結果は [plugins/action.md](plugins/action.md) に記載しています。

## hooks

```json
"hooks": [
  "mystudio.resetOnSave",
  { "use": "mystudio.freeze", "options": { "keys": ["UI_OK"] } }
]
```

書き込みの前後に呼び出すフック（プラグインが登録した `WorkflowHook`）を、呼び出す順に列挙します。フックでは、書き込みを理由付きで中止したり、書き込みに続けてセルの値を変更したりできます。イベントの種類と実装方法は [plugins/hook.md](plugins/hook.md) を参照してください。

同梱のフックはありません。ここに指定していないフックは、登録されていても呼び出されません。

## glossaries

```json
"glossaries": [
  { "use": "builtin.csvGlossary", "options": { "path": "glossary/terms.csv", "key": "ID", "text": { "ja": "JP", "en": "EN" } } }
]
```

リソース外の場所（外部 API、ツリー外のファイル）から用語を読み込む用語ソース（`GlossaryProvider`）を、記述順に使用します。用語集全体の仕組みは [GLOSSARY.md](GLOSSARY.md)、用語ソースの実装方法は [plugins/glossary.md](plugins/glossary.md) を参照してください。

同梱の用語ソースは `builtin.csvGlossary` です。

| `builtin.csvGlossary` の options | 型 | 意味 |
| --- | --- | --- |
| `path` | `string` | 用語表のファイル（プロジェクトからの相対パス。必須）。拡張子が `.tsv` ならタブ区切り |
| `key`、`text`、`delimiter`、`encoding` | | 同梱の CSV / TSV の options と同じ（[formats](#formats)） |

ファイルは、読み込んでから 10 秒が経過するまでは再読み込みしません。

## filters

```json
"filters": [
  { "use": "mystudio.notGenerated", "id": "notTranslated", "label": "機械翻訳がまだ", "options": { "column": "mt" } }
]
```

名前付きの絞り込み（プラグインが登録した `RowFilterDef`）を列挙します。記述順に、ツールバーの「状態で絞り込む」にボタンが表示されます。条件式では `id` を欄として記述できます（`notTranslated@en`、`not notTranslated`）。各要素は文字列（登録 ID）、または次の形式で記述します。

| 項目 | 型 | 意味 |
| --- | --- | --- |
| `use` | `string` | 絞り込みの登録 ID（必須） |
| `id` | `string` | 条件式の欄名。省略時は `use` と同じ |
| `label`、`description` | `string` | ボタン名とツールチップ。省略時は絞り込みの宣言の値 |
| `options` | `object` | 絞り込みに渡す値（参照する列の ID など） |

- 同梱の絞り込みはありません。実装方法は [plugins/filter.md](plugins/filter.md) を参照してください。
- `id` には、列の ID と同じ名前、空白や `( ) , " ' = < > ~ ! @` を含む名前、`and` / `or` / `not` / `is` / `in` / `empty` は使用できません。
- 無効な設定（未登録、`id` の重複、`id` に使えない名前）は、警告を出してその絞り込みだけを除外します。絞り込みが参照する列が設定にない場合は、警告を出したうえで、その列を値なしとして扱います。
- コードの場所や接続先を指定する値ではないため、信頼確認の対象外です。Web モードでは `manage` 権限で変更できます。

## favorites

```json
"favorites": [
  { "id": "untranslated", "label": "未翻訳", "description": "訳文が空の行", "where": "text@any is empty", "toolbar": true },
  { "id": "koWip", "label": "韓国語: 作業中", "where": "textStatus@ko = wip", "languages": ["ja", "ko"] },
  {
    "id": "progress",
    "label": "言語ごとの進み具合",
    "summary": {
      "perLanguage": true,
      "counts": [{ "label": "未翻訳", "where": "text is empty" }, { "label": "確定", "where": "textStatus = done" }],
      "calcs": [{ "label": "翻訳率", "expr": "(rows - 未翻訳) / rows", "format": "percent" }, { "label": "残り", "expr": "rows - 確定" }]
    }
  }
]
```

プロジェクトで共有するお気に入りを列挙します。画面では、記述順に、「お気に入り」のメニューの「プロジェクトのお気に入り」と、ツリーの上のお気に入りのパネルに表示されます。`toolbar` が `true` のものは、ツールバーの「ショートカット」にもボタンで表示されます。個人のお気に入り（画面で保存したもの。その PC の DB に保存）とは別に扱われ、画面からは削除できません。

| 項目 | 型 | 意味 |
| --- | --- | --- |
| `id` | `string` | お気に入りの ID（必須。ほかのお気に入りと重複不可） |
| `label` | `string` | ボタンに表示する名前（必須） |
| `description` | `string` | ツールチップに表示する説明 |
| `where` | `string` | 絞り込みの条件式（[QUERY.md](QUERY.md#条件式の書き方)）。省略時は条件式なし |
| `languages` | `LanguageId[]` | 表示する言語。指定すると、適用時に表示する言語を切り替える |
| `view` | `"grid" \| "search" \| "summary"` | 開く画面。`grid` はリソースの表、`search` はプロジェクト全体の検索結果、`summary` は集計。省略時は、`summary` があれば `"summary"`、なければ `"grid"` |
| `summary` | `SummaryDef` | 集計の定義。`view` が `"summary"` のときに使う |
| `toolbar` | `boolean` | `true` にすると、ツールバーにもボタンを表示 |

集計の定義（`summary`）の項目は次のとおりです。画面の集計については [QUERY.md の集計](QUERY.md#集計)を参照してください。

| 項目 | 型 | 意味 |
| --- | --- | --- |
| `perLanguage` | `boolean` | `true` にすると、表示中の言語を 1 つずつ集計し、言語ごとの行を返す。条件式と区切りの欄は、言語を省いて書くと、その言語の列になる（`text is empty`、`status`） |
| `groupBy` | `string[]` | 集計の区切りにする欄（4 個まで）。欄の値の組ごとに行を分ける |
| `counts` | `{ label, where }[]` | 数える条件（30 個まで）。`label` は表の列の見出し、`where` は条件式。条件に合う行の数が列になる |
| `calcs` | `{ label, expr, format?, digits? }[]` | 計算列（30 個まで）。`label` は表の列の見出し、`expr` は計算式。行数や数える条件の数から計算した値が列になる |

計算列（`calcs`）の項目は次のとおりです。計算式の書き方は [QUERY.md の計算列](QUERY.md#計算列)を参照してください。

| 項目 | 型 | 意味 |
| --- | --- | --- |
| `label` | `string` | 表の列の見出し（必須）。数える条件やほかの計算列と重複不可 |
| `expr` | `string` | 計算式（必須）。`rows`、`characters`、`words`、数える条件と計算列の見出し、数、`+ - * /`、かっこ、`total(式)`、`subtotal(式)` を書ける |
| `format` | `"number" \| "percent"` | 表示形式。`percent` は値を 100 倍して `%` を付ける。省略時は `number` |
| `digits` | `number` | 小数点以下の桁数（0 以上 6 以下の整数）。省略時は、`percent` が 1 桁、`number` が 2 桁まで（末尾の 0 は表示しない） |

- お気に入りを押すと、条件式を `where` に入れ替え、`view` の画面を開きます。列の値の絞り込みと、行の状態の絞り込みは変えないため、お気に入りの条件に重ねて使えます。効いているお気に入りをもう一度押すと、条件式を外して表に戻ります。
- 条件式には、設定の `filters` の絞り込みを欄として書けます（`status@ko = in-review and notTranslated@ko`）。
- 使えないお気に入り（`id` や `label` がない、`id` の重複、プロジェクトにない言語、誤った条件式、列の選択肢にない値、誤った計算式、計算式に書いた列にない名前）は、理由を警告に出して、そのお気に入りだけを除外します。
- 画面の表示だけを決める項目のため、信頼確認の対象外です。Web モードでは `manage` 権限で変更できます。

## toolbar

```json
"toolbar": {
  "hide": ["builtin.toolbar.rowStates", "builtin.toolbar.undo"],
  "show": [
    { "use": "mystudio.languageFilter", "group": "rowStates", "options": { "label": "未翻訳の言語", "where": "text@{language} is empty" } }
  ]
}
```

ツールバーに並べる部品を決めます。部品は、プラグインが登録した `ToolbarItem` です。検索欄や「列で絞り込む」などの標準の部品も、同梱のプラグイン `@loc-studio/builtin` が `builtin.toolbar.*` の ID で登録しています。

`toolbar` を省略すると、標準の部品がすべて、標準の並びで表示されます。設定には、標準の並びと違うところだけを書きます。

| 項目 | 型 | 意味 |
| --- | --- | --- |
| `show` | `ToolbarUse[]` | 足す部品。スタジオのプラグインの部品は、ここに書くと表示されます |
| `hide` | `string[]` | 標準の並びから消す部品の ID。ID の前半だけを書くと、その下の部品をまとめて消します |
| `base` | `"standard"` か `"empty"` | 土台にする並び。省略すると `"standard"`（標準の並び）。`"empty"` にすると、`show` に書いた部品だけを並べます |

配列で書くと、`show` だけを書いたものとして扱います。`"toolbar": ["mystudio.languageFilter"]` は、標準の並びに部品を 1 つ足します。

### よくある書き方

| したいこと | 書き方 |
| --- | --- |
| 標準のツールバーのまま使う | `toolbar` を書かない |
| 標準の並びから、使わない部品を消す | `"toolbar": { "hide": ["builtin.toolbar.undo", "builtin.toolbar.detail"] }` |
| 「状態で絞り込む」の同梱のボタン 4 つをまとめて消す | `"toolbar": { "hide": ["builtin.toolbar.rowStates"] }` |
| まとめて消したうちの 1 つだけを残す | `"toolbar": { "hide": ["builtin.toolbar.rowStates"], "show": ["builtin.toolbar.rowStates.stale"] }` |
| プラグインの部品を足す | `"toolbar": { "show": ["mystudio.languageFilter"] }` |
| プラグインの部品を、標準の部品の途中に置く（「要確認」と「未保存」の間） | `"toolbar": { "show": [{ "use": "mystudio.languageFilter", "group": "rowStates" }, "builtin.toolbar.rowStates.unsaved", "builtin.toolbar.namedFilters"] }` |
| 標準の部品を、別のまとまりに移す | `"toolbar": { "show": [{ "use": "builtin.toolbar.detail", "group": "operations" }] }` |
| 使う部品だけを、一から並べる | `"toolbar": { "base": "empty", "show": ["builtin.toolbar.search", "builtin.toolbar.columnFilters", "builtin.toolbar.languages"] }` |

### show（足す部品）

要素は、部品の ID の文字列か、次の形のオブジェクトです。

| 項目 | 型 | 意味 |
| --- | --- | --- |
| `use` | `string` | 部品の登録 ID（必須） |
| `group` | `string` | 並べるまとまり。省略すると、部品の既定のまとまり |
| `options` | `object` | 部品のモジュールに渡す値（プラグインのモジュールで描く部品だけが受け取ります） |

- 足した部品は、まとまりごとに、標準の部品のあとに、書いた順で並びます。
- 標準の部品を書くと、その部品は、標準の位置から、書いた位置（まとまりの末尾。`group` を書けば、そのまとまりの末尾）に移ります。まとまりの中の順を入れ替えたいときは、後ろに置きたい部品を、置きたい順に書きます。
- 部品の位置を直接指定するキー（「この部品の前」「この部品のあと」）はありません。足す部品を標準の部品の途中に置くときは、足す部品に続けて、その後ろに置く標準の部品を、標準の並びの順に書きます。上の表の例では、`mystudio.languageFilter` のあとに「未保存」と設定の `filters` のボタンを書いているので、「状態で絞り込む」のまとまりは、未翻訳のみ、問題あり、要確認、`mystudio.languageFilter`、未保存、設定の `filters` のボタンの順になります。
- `show` に書いた部品は、`hide` に当てはまっていても表示されます（まとめて消して、一部だけを残す書き方ができます）。
- プラグインのモジュールで描く部品は、`options` を変えて複数回並べられます。標準の部品（アプリに組み込みの部品）は、1 回だけ並べられます。2 回目は、警告を出して除外します。

### hide（消す部品）

- 値は、部品の ID です。ID が同じ部品と、ID がその値に `.` を付けたもので始まる部品を、標準の並びから消します。`"builtin.toolbar.rowStates"` は `builtin.toolbar.rowStates.untranslated` などの 4 つを消し、`"builtin.toolbar"` は標準の部品をすべて消します。
- `.` の区切りで比べます。`"builtin.toolbar.row"` は、`builtin.toolbar.rows` にも `builtin.toolbar.rowStates.stale` にも当てはまりません。
- 当てはまる部品が 1 つも登録されていない値は、使える ID を添えて警告します。

### まとまりと並ぶ順

ツールバーは、役目ごとのまとまりに見出しを付けて並べます。まとまりの順は決まっていて、変えられません。部品が 1 つもないまとまりは、見出しごと表示されません。

| `group` | 段 | 見出し | 標準で入る部品 |
| --- | --- | --- | --- |
| `find` | 上 | 検索 | 検索欄、検索範囲、条件、集計、お気に入り |
| `shortcuts` | 上 | ショートカット | ツールバーに表示したお気に入りのボタン |
| `columnFilters` | 上 | 列で絞り込む | 列で絞り込む |
| `rowStates` | 上 | 状態で絞り込む | 未翻訳のみ、問題あり、要確認、未保存、設定の `filters` のボタン |
| `operations` | 下 | 操作 | 行を追加・行を削除、一括アクション、アクション、元に戻す・やり直す、再読み込み |
| `view` | 下 | 表示 | 列、言語、行の高さ、検証表示、詳細 |
| `plugins` | 下 | プラグイン | なし（`group` を書かないプラグインの部品が入ります） |
| `save` | 下（右端） | なし | 取り消す。「保存」は、このまとまりの最後にいつも表示されます |

### 標準の並び

`toolbar` を省略したときに並ぶ部品です。上から順に並びます。`hide` と `show` には、この表の ID を書きます。部品ごとの説明は [同梱のプラグインの設定項目](bundled-plugins/builtin/settings.md#ツールバーの部品)にあります。

| ID | 部品 | まとまり |
| --- | --- | --- |
| `builtin.toolbar.search` | 検索欄 | `find` |
| `builtin.toolbar.scope` | 検索範囲の切り替え（このファイル / 全体） | `find` |
| `builtin.toolbar.query` | 「条件」 | `find` |
| `builtin.toolbar.summary` | 「集計」 | `find` |
| `builtin.toolbar.favorites` | 「お気に入り」のメニュー | `find` |
| `builtin.toolbar.shortcuts` | ツールバーに表示したお気に入りのボタン | `shortcuts` |
| `builtin.toolbar.columnFilters` | 「列で絞り込む」 | `columnFilters` |
| `builtin.toolbar.rowStates.untranslated` | 「未翻訳のみ」 | `rowStates` |
| `builtin.toolbar.rowStates.issues` | 「問題あり」 | `rowStates` |
| `builtin.toolbar.rowStates.stale` | 「要確認」 | `rowStates` |
| `builtin.toolbar.rowStates.unsaved` | 「未保存」 | `rowStates` |
| `builtin.toolbar.namedFilters` | 設定の `filters` の絞り込みのボタン | `rowStates` |
| `builtin.toolbar.rows` | 「行を追加」「行を削除」 | `operations` |
| `builtin.toolbar.bulkActions` | 「一括アクション」 | `operations` |
| `builtin.toolbar.fileActions` | 「アクション」（リソース全体が対象のアクション） | `operations` |
| `builtin.toolbar.undo` | 「元に戻す」「やり直す」 | `operations` |
| `builtin.toolbar.reload` | 「再読み込み」 | `operations` |
| `builtin.toolbar.columns` | 「列」（列の表示） | `view` |
| `builtin.toolbar.languages` | 「言語」（表示する言語） | `view` |
| `builtin.toolbar.density` | 「行の高さ」 | `view` |
| `builtin.toolbar.issueDisplay` | 「検証表示」 | `view` |
| `builtin.toolbar.detail` | 「詳細」（詳細パネル） | `view` |
| `builtin.toolbar.discard` | 「取り消す」（未保存の変更の取り消し） | `save` |

### 決まり

- 「保存」と、絞り込みが効いているときの「絞り込みを解除」は部品ではなく、何を書いても表示されます（標準の部品をすべて消すと、この 2 つだけのツールバーになります）。
- ツールバーに並んでいない切り替えの見え方は、既定に戻ります。「行の高さ」を消すと全行表示、「検証表示」を消すとアイコン表示、「詳細」を消すと詳細パネルは閉じたままになります（前に選んだ見え方が保存されていても同じです）。「ショートカット」を消すと、お気に入りの「ツールバーに表示」の切り替えも表示されません。
- 絞り込みのボタンを消しても、保存されていた絞り込みやお気に入りで効いている絞り込みは、「絞り込みを解除」で外せます。
- 対象のないときは、並んでいても表示されない部品があります。「アクション」はリソース全体が対象のアクションがないとき、「一括アクション」は表を開いていないとき、設定の `filters` のボタンは `filters` がないときです。
- 登録されていない ID と、モジュールを配信できない部品は、警告を出してその部品だけを除外します。`group` がまとまりの名前でないときは、警告を出して、部品の既定のまとまりに並べます。
- 形の誤りは、警告を出して、誤った部分だけを使いません。`toolbar` がオブジェクトでも配列でもないときは標準の並びにし、`show` や `hide` が配列でないときはその項目を無視し、知らないキーは無視し、`base` が `"standard"` でも `"empty"` でもないときは標準の並びを土台にします。
- 変わるのは画面の表示だけです。操作できるかどうか（権限）は変わりません。消した操作も、コマンドラインや API からは実行できます。
- どの部品を表示するかを選ぶだけで、コードの場所は指定しません（部品のコードは、同梱のプラグインか、信頼確認を通ったプラグインのものです）。Web モードでは `manage` 権限で変更できます。
- 部品の実装方法は [plugins/toolbar.md](plugins/toolbar.md) を参照してください。

## ui

```json
"ui": { "hide": ["tree.progress", "status.storage"] }
```

ツールバーのほかの画面の部品（ツリー、上下のバー、お気に入りのパネル）のうち、プロジェクトのワークフローで使わないものを、表示しないようにします。`hide` に、次の表の ID を並べます。ツールバーの部品は、ここではなく [toolbar](#toolbar) の `hide` で消します。

| ID | 表示しなくなる部品 |
| --- | --- |
| `topbar.plugins` | 上のバーの「プラグイン」 |
| `tree.search` | ツリーの「名前で絞り込む」 |
| `tree.create` | ツリーの「リソースを作成」 |
| `tree.progress` | ツリーの進捗（進捗の列の名前と、進捗のバー） |
| `tree.issues` | ツリーのエラーの数 |
| `tree.matchCounts` | ツリーの、条件に一致する行の数 |
| `sidebar.favorites` | お気に入りのパネル |
| `status.storage` | 下のバーの「共有 DB / ローカル DB」 |
| `status.resourceIssues` | 下のバーの「このファイルの検証」 |

- `tree.progress` と `tree.issues` の両方を指定すると、ツリーは進捗とエラーの数の集計を読み込みません。`tree.matchCounts` を指定すると、リソースごとの一致件数を数えません。
- 上のバーの「設定」、下のバーの「設定とファイルの警告」は、表示しないようにはできません。
- 変わるのは画面の表示だけです。操作できるかどうか（権限）は変わりません。権限は `roles` で決めます。表示していない操作も、コマンドラインや API からは実行できます。
- `hide` にある、表にない ID は、警告を出して無視します。ツールバーの部品の ID（`toolbar.undo` など）を書いたときは、警告で、`toolbar` の `hide` に書くよう案内します。

## roles

Web モードで、利用者にプロジェクトごとに割り当てる役割の定義です。ローカルモードでは使用しません（1 人ですべての操作ができます）。

同梱の役割は次の 4 つです。`roles` を省略した場合は、この 4 つのみ使用できます。

| ID | 表示名 | 権限（`can`） |
| --- | --- | --- |
| `viewer` | 閲覧 | なし（閲覧のみ） |
| `translator` | 翻訳 | `edit`、`run` |
| `reviewer` | レビュー | `review`、`run` |
| `manager` | 管理 | `edit`、`review`、`run`、`structure`、`manage` |

`roles` に定義した役割は、同梱の役割に追加されます。同梱と同じ ID で定義すると、その役割を丸ごと置き換えます（同梱の権限や表示名は引き継がれません）。

```json
"roles": {
  "lqa": {
    "label": "LQA",
    "can": ["edit", "review"],
    "editColumns": ["textStatus"],
    "reviewColumns": ["reviewStatus"]
  },
  "vendor": {
    "label": "外注",
    "can": ["edit", "run"],
    "resources": ["Assets/Text/dlc/**"],
    "actions": []
  }
}
```

| キー | 意味 |
| --- | --- |
| `label` | 画面に表示する名前。省略時は役割の ID |
| `can` | 付与する権限。必須。下の表の値の配列（閲覧は、役割を持つ全員に許可される） |
| `editColumns` | `edit` で変更できる列の ID（本文の列も含む）。省略時はすべての列 |
| `reviewColumns` | `review` で投稿できるレビュー列の ID。省略時はすべてのレビュー列 |
| `actions` | `run` で実行できるアクションの ID。省略時は設定の `actions` のすべて |
| `generators` | `run` で生成できる生成列の ID。省略時はすべての生成列 |
| `resources` | 閲覧できるリソースのパス（glob）。省略時はすべて |

範囲を絞るキー（`editColumns` など）は、省略すると制限なし、空の配列にすると「どれもできない」という意味になります。

| `can` の値 | 許可される操作 |
| --- | --- |
| `edit` | 本文の編集と保存、列の値の変更（レビュー列以外） |
| `review` | レビューの投稿と転載 |
| `run` | アクションと生成の実行 |
| `structure` | 行の追加・削除・キーの変更、リソースの作成 |
| `manage` | プロジェクト設定の一部の変更、プラグインの再読み込み、他の利用者が開始したジョブの取り消し |

適用されるルールは次のとおりです。

- `resources` で閲覧できないリソースは、ツリー、検索、統計、履歴など、どの読み取りでも「ない」ものとして扱います（存在することを知らせません）。
- 保存、すべて保存、未保存の変更の取り消しは、その役割が変更できる本文のドラフトのみを対象とし、他の利用者のドラフトは残します。
- 役割の定義に誤りがある場合（`can` が配列でない、未知の権限が含まれる、など）、その役割では何も閲覧できず、何も操作できません。プロジェクトを開いたときに警告が表示されます。誤りによって権限が広がらないよう、同梱の同じ ID の役割にはフォールバックしません。
- 割り当てに残っている役割が設定から削除されると、その利用者は閲覧も含めて何もできなくなります。
- サーバー管理者は、役割の定義に関係なくすべての操作ができます。
- `roles` を変更できるのはサーバー管理者のみです（`manage` 権限では変更できません）。変更した定義は、次の呼び出しから有効になります。
- 言語の制限は、役割ではなく利用者への割り当てに対して設定します（[WEB-MODE.md の 6 章](WEB-MODE.md#6-権限)）。

## editor

本文の編集画面（編集モーダル）の設定です。

```json
"editor": {
  "referenceLanguages": ["JaEnglish"],
  "referenceColumns": ["note", "maxLength", "backTranslation"],
  "count": { "unit": "width", "skipTokens": true }
}
```

| キー | 意味 |
| --- | --- |
| `referenceLanguages` | 参照欄に、基準言語（`basedOn`）に加えて並べる言語の ID。原文が日本語で、英語を参照しながら翻訳する言語がある場合などに使用する |
| `referenceColumns` | 参照欄に表示する列の ID（行に 1 つの列と、編集中の言語の列）。省略時はその言語の生成列のみ。空の配列を指定すると列を表示しない |
| `count.unit` | 本文の長さの数え方。`codepoints`（Unicode コードポイント数。既定）、`utf16`（UTF-16 のコードユニット数）、`bytes`（UTF-8 のバイト数）、`width`（全角を 2、それ以外を 1 として数え、改行は数えない） |
| `count.skipTokens` | `true` にすると、変数・タグ・制御コード（記法で分割されたトークン）を数えない |

参照欄では、基準言語の本文に含まれる変数とタグがハイライト表示され、クリックすると編集中の本文のカーソル位置に挿入されます。

プロジェクトにない言語や列、未対応の数え方を指定すると、その値は無視され、警告が表示されます。ここで指定するのは編集画面の表示だけです。文字数上限の検証（`builtin.maxLength`）の数え方は、バリデータの `options` で別途指定します。

## validation

```json
"validation": { "blockComplete": "error", "recheck": true }
```

`blockComplete` に重要度（`"error"` / `"warning"` / `"info"`）を指定すると、その言語の本文にその重要度以上の問題がある場合、言語ごとの列の値を `complete` の選択肢に変更する操作が `blocked` になります（画面の一括変更では、ブロックされた行が通知されます）。行に 1 つの列の値の変更と、レビュー判定の投稿はブロックしません。`false`（既定）で無効になります。

`recheck` は、「要確認」マークを付けるかどうかを指定します。既定値は `true` で、訳文（`basedOn` のある言語）を保存した後に基準言語の本文が変更されると、その訳文にマークが付き、「要確認」の絞り込みの対象になります。`false` にすると、マークは付かず、絞り込みの対象にもなりません。本文の変更への追従を、フックで列の値を戻すなどの別のルールで行うスタジオ向けの設定です。`false` の間も、訳文を保存した時点の原文のバージョンは記録されるため、`true` に戻すと、その間の変更にも正しくマークが付きます。

## storage

共有 DB（チームで共有する値: ステータス、レビュー、変更履歴、生成結果のキャッシュ）の設定です。SQLite ファイルまたは Postgres を選択できます。

| キー | 型 | 意味 |
| --- | --- | --- |
| `driver` | `"sqlite" \| "postgres"` | DB の種類 |
| `path` | `string` | SQLite ファイルのパス（プロジェクトフォルダからの相対パス、または絶対パス）。省略時は `.loc-studio/meta.db`。`${env:NAME}` を使用できる |
| `sharing` | `{ mode: "lockfile", staleAfterMs?, waitMs? }` | SQLite ファイルをネットワーク共有に配置して複数人で使う場合の設定（下記）。Postgres では使用しない |
| `url` | `string` | Postgres の接続文字列。`driver: "postgres"` では必須。`${env:NAME}` を使用できる |
| `schema` | `string` | Postgres のスキーマ名。既定値は `loc_studio`。存在しなければ作成する |

`path` と `url` の `${env:NAME}` は、環境変数の値に展開されます。変数が存在しない場合は、「環境変数 NAME が設定されていません」のエラーでプロジェクトを開けません。画面のローカルモードでは、設定ファイルを信頼した後にのみ展開されます（上記の「設定ファイルの確認」）。Web モードでは、サーバー設定の `projects[].env` に列挙した名前のみ使用できます。`LOC_STUDIO_LOCAL_TOKEN`、`LOC_STUDIO_INTERNAL_SECRET`、`LOC_STUDIO_ADMIN_USER`、`LOC_STUDIO_ADMIN_PASSWORD`、および `LOC_STUDIO_SECRET_` で始まる名前は、どのモードでも参照できません（指定すると、その名前を示す設定エラーになります）。この仕組みは、個人の環境に依存するパスや、パスワードを含む接続文字列を、共有の設定ファイルに直接書かずに済ませるためのものです。

```json
"storage": {
  "driver": "sqlite",
  "path": "${env:LOC_SHARE}/MyGame/meta.db",
  "sharing": { "mode": "lockfile", "staleAfterMs": 30000, "waitMs": 20000 }
}
```

この設定で、`LOC_SHARE` を指定すると指定先に `meta.db` が作成され（親フォルダも作成されます）、指定しないとエラーになることを、CLI（`set`、`status`）で確認しました。

```json
"storage": { "driver": "postgres", "url": "${env:LOC_PG_URL}", "schema": "mygame" }
```

Postgres では、テーブルを `schema` 内に作成します。1 つのデータベースを複数のプロジェクトで使う場合は、プロジェクトごとにスキーマを分けてください。接続ユーザーには、そのスキーマを作成する権限（または作成済みのスキーマに対する権限）が必要です。上の設定で、`LOC_PG_URL` を PostgreSQL 16 の一時クラスタに向けて CLI の `set` と `status` を実行し、値が保存されて読み出せること、スキーマ `mygame` にテーブルが作成されること、`LOC_PG_URL` がないとプロジェクトを開けないことを確認しました。Postgres の動作の詳細は [packages/store/README.md](../packages/store/README.md) を参照してください。

もう 1 つの DB として、その PC の DB（`<個人の設定フォルダ>/projects/<プロジェクトのパスの SHA-256 の先頭 16 桁>/local.db`）があります。未保存の本文（ドラフト）を保存する DB で、共有されません。`storage` が Postgres の場合も、その PC の DB には SQLite を使います。

### 共有モード（`sharing`）

ネットワーク共有上の SQLite では、SQLite 自体のファイルロックを信頼できないため、WAL を使用せず（`journal_mode = DELETE`、`synchronous = FULL`）、操作ごとに接続を開閉します。

書き込みは、データベースと同じ場所のロックファイル `<path>.lock` を排他作成して取得したロックの中で、1 人ずつ実行します。ロックは 1 回の短い書き込みの間だけ保持し、読み取りはロックなしで行います。`waitMs`（既定値 20000）だけ待ってもロックを取得できない場合は `locked` エラーになり、誰が書き込み中かがメッセージに表示されます。

`staleAfterMs`（既定値 30000）より古いロックは、保持者が停止したものとみなし、1 人だけが引き継ぎます。経過時間は、各 PC の時計ではなく、ファイルサーバーの時計（同じフォルダに書き込んだプローブ用ファイルの更新時刻）で測定します。ロックの保持中は、5 秒ごとにロックの更新時刻を更新します。画面は数秒ごとに共有 DB の変更番号を確認し、他の利用者による変更があれば、表示中の行を再読み込みします。

共有 SQLite は、同じ 1 台の PC 上の複数プロセスでのみ確認しました。実際のネットワークファイルシステム（SMB、NFS など）で、排他作成やリネームの原子性が期待どおりに働くかは未確認です。複数台の PC から同時に書き込む運用を始める前に、利用する環境で確認してください。ロックファイルは `.gitignore` の対象にしてください（このリポジトリの `.gitignore` は `.loc-studio/*.db` などを除外しています）。

## languageSets と grid

```json
"languageSets": {
  "アジア": ["ja", "zh-Hans", "ko"],
  "出荷": ["ja", "JaEnglish"]
},
"grid": { "maxPinnedRatio": 0.5 }
```

| キー | 意味 |
| --- | --- |
| `languageSets` | 言語切り替えパネルに表示される表示セット（名前の後ろに ★ が付く）。値は言語 ID の配列 |
| `grid.maxPinnedRatio` | 固定列の幅の合計が表の幅に占める割合の上限（既定値 0.6）。超えた場合は、後ろの列から固定を一時的に解除する |
| `grid.pinCommon` | 共通グループ（キーなど）を左端に固定するか（既定値は `true`）。`false` にすると、共通グループも横スクロールする |
| `grid.progressColumn` | ツリーに進捗を表示する列の ID（選択肢に `complete` を持つ、ステータスやレビューの列）。省略時は最初のレビュー列、なければ最初の選択式の列 |
| `grid.progress` | 進捗の計算（プラグインが登録した `ProgressCalculator` の ID。`options` を渡す場合は `{ "use", "options" }`）。指定すると、ツリーの進捗は列の選択肢から集計する代わりに、この計算の結果になる（`progressColumn` と `progressUnit` はツリーの進捗には使用しない）。未登録の ID は警告を出し、既定の進捗を表示する（[plugins/progress.md](plugins/progress.md)） |
| `grid.progressUnit` | 進捗の集計単位。`rows`（行数。既定）、`characters`（原文の文字数。コードポイント数）、`words`（原文を空白で区切った語数）。原文には、その言語の基準言語（`basedOn`）の本文を使い、原文言語自身の進捗はその言語の本文で量る。行に 1 つの列は、最初の原文言語の本文で量る。未保存の編集も量に含まれる。ツリーの進捗と `status` コマンドの両方に適用される。未対応の値は警告を出し、行数で集計する |

## localSettings

```json
"localSettings": {
  "defaults": { "ui.theme": "light", "review.forwardOnPost": "ask" },
  "enforce": { "plugins.local.formats": "deny" }
}
```

プロジェクト側から、利用者ごとのローカル設定（次節）の既定値と固定を指定します。

| キー | 意味 |
| --- | --- |
| `defaults` | ローカル設定のキーと値のマッピング。利用者がその項目を設定していない場合の既定値になる |
| `enforce` | ローカル設定のキーと値のマッピング。その項目をこの値に固定する。利用者は変更できない |

- 有効なキーは、[既知のキー](#既知のキー)の表にあるものです。それ以外のキーを記述しても、エラーにも警告にもなりません。`secrets.*` は、`defaults` に記述しても秘密情報としては読み込まれません（プラグインが読み取る秘密情報は、ローカル設定と環境変数のものだけです）。
- `secrets.*` と `plugins.trust` は、`enforce` に記述しても無視されます（[固定できないもの](#固定できないもの)）。
- 個人のプラグインフォルダのプラグインを禁止する `plugins.local` と `plugins.local.<欄>` は、`enforce` に記述します。
- 値の優先順位は[優先順位](#優先順位)を参照してください。

## ローカル設定

ローカル設定は、その PC 固有の設定です。JSON オブジェクトで、ドットを含むキーをそのまま並べて記述します。

```json
{
  "user.name": "alice",
  "ui.theme": "dark",
  "review.forwardOnPost": "ask",
  "secrets.llm.apiKey": "sk-..."
}
```

Web モードでは、このファイルの代わりに、利用者ごとの設定をサーバー DB に保存します。その場合、`user.name` はログイン名に固定され、`secrets.*` は利用者が変更できません（[WEB-MODE.md](WEB-MODE.md#8-ローカルモードとの違い)）。

### ファイルの場所

| 条件 | 場所 |
| --- | --- |
| 個人の設定フォルダを指定した場合（CLI の `--user-data-dir`、環境変数 `LOC_STUDIO_USER_DATA_DIR`、デスクトップ版の `userData`） | `<そのフォルダ>/settings.json`（`LOC_STUDIO_SETTINGS` は使用しない） |
| 環境変数 `LOC_STUDIO_SETTINGS` が設定されている場合 | そのパス |
| Windows | `%APPDATA%\loc-studio\settings.json`（`APPDATA` がなければ `<ホーム>\AppData\Roaming\loc-studio\settings.json`） |
| macOS | `~/Library/Application Support/loc-studio/settings.json` |
| Linux | `$XDG_CONFIG_HOME/loc-studio/settings.json`（なければ `~/.config/loc-studio/settings.json`） |

上の行ほど優先されます。ファイルが存在しない場合は空として扱います。JSON が壊れている場合やオブジェクトでない場合は、プロジェクトを開けません。BOM は無視します。画面の設定ダイアログは、このファイルを書き換えます（一時ファイルに書き込んでから置き換えます）。パスは `loc-studio whoami` と、設定画面で適用範囲「この PC」を選んだときに表示される「保存先」で確認できます。

### 優先順位

値は、次の層を上から順に参照し、最初に見つかったものが使われます。

1. `enforce`: プロジェクト設定の `localSettings.enforce`（固定）
2. `cli`: 起動引数と環境変数（`--user`、`LOC_STUDIO_USER`）。Web モードでは使用しない
3. `local`: ローカル設定ファイル（Web モードでは利用者ごとの設定）
4. `projectLocal`: プロジェクトフォルダの `loc-studio.local.json` の `settings` の欄（[プロジェクトのローカル設定](#プロジェクトのローカル設定)）。Web モードでは使用しない
5. `defaults`: プロジェクト設定の `localSettings.defaults`
6. `app`: アプリの既定値（`review.forwardOnPost` = `"ask"` のみ）

固定された項目は、画面では変更できず、`setLocalSetting` も `locked` で失敗します。

```json
"localSettings": {
  "defaults": { "ui.theme": "light" },
  "enforce": { "plugins.local.formats": "deny" }
}
```

### 既知のキー

| キー | 値 | 意味 |
| --- | --- | --- |
| `user.name` | 文字列 | 記録（履歴、レビューの投稿、ステータスの更新者）に残る名前。`{hostname}` と `{osUser}` を使用できる。空白のみの値は無視する。どの層にも値がなければ PC 名 |
| `ui.theme` | `"light"` / `"dark"`（`"system"`、`"os"`、`"auto"` は OS の設定に合わせる） | 画面のテーマ。設定ダイアログの選択肢は「ライト」（light）、「ダーク」（dark）、「OS に合わせる」（system）。既定値は light |
| `review.forwardOnPost` | `"always"` / `"ask"` / `"never"` | レビューの投稿をレビュー先へ転載するか。既定値は `"ask"` |
| `secrets.<名前>` | 文字列 | 秘密情報。プラグインは `host.secrets.get("<名前>")` で読み取る。ローカル設定、プロジェクトのローカル設定、環境変数の順に参照する。一覧では `********` と伏せて表示する |
| `plugins.local` / `plugins.local.<欄>` | `"deny"`（`enforce` に記述） | 個人のプラグインフォルダ（local 層）のプラグインを禁止する |

`plugins.local.<欄>` の欄に指定できるのは、`trees`、`formats`、`syntaxes`、`sources`、`columns`、`generators`、`actions`、`validators`、`hooks`、`renderers` です。`plugins.local` を `"deny"` にすると、すべての種類を禁止します。禁止された実装は登録されず、警告が表示されます。`enforce` で制限できるのは個人フォルダ（local 層）のみです。これとは別に、画面のローカルモードでは、プロジェクトと個人フォルダのプラグインおよびコード設定を、利用者が信頼するまで読み込みません（下記の `plugins.trust`）。サンプルプロジェクトでは `"plugins.local.formats": "deny"` を設定しています。個人フォルダにフォーマットを配置すると禁止されることを、CLI の `plugins` で確認しました。

### 固定できないもの

`secrets.*` と `plugins.trust` / `plugins.trust.*` は、`enforce` に記述しても無視されます。プロジェクトの設定ファイルを編集できる人が、他の利用者の秘密情報や信頼の設定を決められないようにするためです。記述されている場合は、画面の「警告とエラー」にキー名が表示されます（CLI の `plugins` には表示されません）。

`plugins.trust` は、画面（サービス層の既定 `pluginTrust: "prompt"`）で信頼したプラグイン、コード設定、設定ファイルの記録です。`{ [プロジェクトのルート]: { [パス]: 中身のハッシュ } }` の形式で、確認ダイアログで信頼したとき、画面の設定ダイアログから設定ファイルを保存したとき、新しいプロジェクトを作成したとき（上記の「設定ファイルの確認」）に書き込まれます。手動で記述する必要はなく、設定の一覧にも表示されません。

プロジェクト設定の値は、ローカル設定にない項目の既定値（`defaults`）と固定（`enforce`）としてのみ使われます。プラグインがローカル設定を読み取る API はなく、プラグインが読み取れるのは `secrets.*` のみです。プラグインが独自に宣言した設定（プロジェクトの `loc-studio-plugin-settings/<プラグインの名前>.json`。チームで共有する値）については、[plugins/settings.md](plugins/settings.md) を参照してください。

## プロジェクトのローカル設定

プロジェクトフォルダ（`loc-studio.project.json` と同じ場所）に `loc-studio.local.json` を配置すると、その PC のそのプロジェクトに限り、値を上書きできます。チームで共有する `loc-studio.project.json` と `loc-studio-plugin-settings/` は書き換えません。API キーを記述することがあるため、バージョン管理の対象から外してください（Git の場合は `.gitignore` に `loc-studio.local.json` を追加します）。

```json
{
  "settings": {
    "user.name": "alice",
    "ui.theme": "dark",
    "secrets.llm.apiKey": "sk-..."
  },
  "pluginSettings": {
    "@loc-studio/plugin-llm": { "translateTo": "英語" }
  },
  "project": {
    "name": "SampleGame（手元）",
    "storage": { "path": ".loc-studio/my.db" },
    "validators": ["builtin.untranslated"],
    "hooks": null
  }
}
```

欄は 3 つあり、いずれも省略できます。

| 欄 | 記述する内容 | 値の決まり方（先に挙げたものから順に参照し、最初に見つかったもの） |
| --- | --- | --- |
| `settings` | [ローカル設定](#ローカル設定)と同じキー（`user.name`、`ui.theme`、`secrets.<名前>` など） | 個人の設定フォルダの `settings.json`、このファイル、プロジェクト設定の `localSettings.defaults`（[優先順位](#優先順位)） |
| `pluginSettings` | プラグイン名ごとのプラグイン設定の値（`loc-studio-plugin-settings/<名前>.json` と同じキー） | このファイル、`loc-studio-plugin-settings/<名前>.json`、プラグインが宣言した既定値 |
| `project` | プロジェクト設定の最上位キー（[ProjectConfig のキー](#projectconfig-のキー)） | このファイル、コード設定、`loc-studio.project.json` |

個人の設定フォルダの `settings.json` に記述できるのはローカル設定のキーのみです。そのため、プラグイン設定とプロジェクト設定の値は、このファイル、プロジェクトの設定の順に決まります。

### settings の欄

- `settings.json` に値がない項目に適用されます。設定画面の「この PC」で値を変更すると `settings.json` に保存され、そちらが優先されます。「このプロジェクトのみ」で変更すると、このファイルに保存されます。
- 秘密情報（`secrets.<名前>`）は、`settings.json`、このファイル、環境変数 `LOC_STUDIO_SECRET_<名前>` の順に参照します。空文字は値なしとして扱います。設定画面の「秘密情報」で、「この PC」または「このプロジェクトのみ」を選んで入力できます。
- プロジェクト設定の `localSettings.enforce` で固定された項目は、ここに記述しても変わりません。
- 信頼の記録（`plugins.trust`）は、ここに記述しても使用されず、警告になります。プロジェクトフォルダ内のファイルによって、そのフォルダのコードや設定を信頼済みにできてしまうのを防ぐためです。信頼は個人の設定フォルダにのみ記録されます。
- 設定画面の「この PC」の「一般」では、このファイル由来の値に「ローカル上書き（loc-studio.local.json）」と表示されます。

### pluginSettings の欄

- キーはプラグインの `name` です（同梱の LLM プラグインは `@loc-studio/plugin-llm`）。その下に、プラグインが宣言した設定のキーと値を記述します（[plugins/settings.md](plugins/settings.md)）。
- 宣言した種類に合わない値は使用せず、設定ファイルの値（なければ既定値）で動作し、警告を出します。プラグインが宣言していないキーと、設定を宣言していない（または読み込まれていない）プラグインの名前も、使用せずに警告を出します。
- 設定画面の「プラグイン設定」は、適用範囲ごとに値を表示します。「プロジェクト」では、入力欄に設定ファイルの値が入り、上書きされている項目には「ローカル上書き中」と現在適用されている値が表示されます。そこで保存した値は `loc-studio-plugin-settings/` に保存されてチームに共有されますが、その PC では上書きを解除するまで適用されません。「このプロジェクトのみ」では、入力欄に上書きの値が入り、保存するとこのファイルに書き込まれます。入力欄を空にするか「上書きを解除」を押すと、その上書きを削除します。

### project の欄

- 最上位キーを丸ごと置き換えます（キーの中身はマージされません）。`generators` のうち 1 つの接続先だけを変える場合も、`generators` 全体を記述します。
- 値を `null` にすると、そのキーを省略したときと同じ動作になります（上の例の `"hooks": null` では、その PC ではフックを呼び出しません）。
- 置き換え後の設定は、`loc-studio.project.json` と同じルールで構造を検証します。誤りがある場合はプロジェクトを開けません。
- `${env:NAME}` は、プロジェクト設定と同じく、`storage.path` と `storage.url` で使用できます。
- 設定画面の「プロジェクト設定」は、適用範囲ごとに値を表示します。「プロジェクト」にはチームの設定ファイルの値が表示され、上書きしているキーも編集できます（「ローカル上書き中」のマークが付きます）。そこで保存した値は `loc-studio.project.json` に書き込まれますが、その PC では上書きを解除するまで適用されません。上書きの値が `loc-studio.project.json` に書き込まれることはありません。「このプロジェクトのみ」には現在適用されている値が表示され、保存するとその項目をこのファイルで上書きします。コード設定にあるキーも上書きできます。「上書きを解除」を押すと、その項目をこのファイルから削除します。

### 設定の画面から書く

設定画面で「このプロジェクトのみ」を選んで保存すると、アプリがこのファイルに書き込みます（サービス層の `updateProjectLocal`）。

- 変更した項目だけを書き込み、他の項目と、手動で追加された未知の欄はそのまま残します。値がすべてなくなった場合は、ファイルを削除します。
- 保存後、設定とプラグインを再読み込みします。再読み込みできない内容（構造に誤りのあるプロジェクト設定の上書きなど）は書き込まず、元に戻してエラーにします。
- 信頼の記録（`plugins.trust`）、空の秘密情報、プラグインが宣言していない設定のキー、種類の合わない値は、何も書き込まずに拒否します。
- 画面のローカルモードでは、画面から保存した内容を、その場で確認済みとして記録します（保存前のファイルが確認済みであった場合に限ります）。アプリ外部で書き換えられた未確認の内容がある場合は、保存は行いますが確認済みにはせず、プロジェクトは制限状態に切り替わります。
- 共有 DB の保存先（`storage`）の上書きは、次回プロジェクトを開いたときから適用されます。開いている間は、開いた時点の DB を使い続けます。

### 読めないファイルと、知らない欄

JSON として解析できない場合や、最上位または各欄がオブジェクトでない場合は、ファイルのパスを示すエラーとなり、プロジェクトを開けません。上書きを警告なしに無視すると、その PC 専用のつもりで指定した保存先や接続先が、共有のものに戻ってしまうためです。先頭の BOM は無視します。`settings`、`pluginSettings`、`project` 以外の欄は使用せず、警告を出します。

### 確認（画面のローカルモード）

`loc-studio.local.json` はプロジェクトフォルダ内にあるため、第三者が用意したファイルが紛れ込む可能性があります。画面のローカルモードでは、次のいずれかが含まれる場合、設定ファイルとは別にこのファイルの確認を求めます。

- `project` の欄の基盤項目（`storage`、`generators` など。[設定ファイルの確認](#設定ファイルの確認画面のローカルモード)と同じ 11 キー）
- ファイル内の `${env:NAME}` の参照
- `pluginSettings` の欄の値
- `settings` の欄の秘密情報（`secrets.<名前>`）

確認ダイアログには、基盤項目とプラグイン設定の値がそのまま表示されます。秘密情報は名前のみ表示され、値は表示されません。信頼の記録に残るのも、値そのものではなくハッシュです。信頼するまで、プロジェクトは制限状態で開き、このファイルの値は使用されません。確認後に上の 4 つのいずれかが変わると（秘密情報の値だけが変わった場合も）、再度確認を求めます。

ユーザー名やテーマ、言語や列の上書きだけを含むファイルは、確認なしで適用されます。CLI では確認なしで読み込みます。

### Web モードとコマンドライン

- Web モードでは、このファイルを読み込みません。プロジェクトフォルダに書き込める人が、サーバー管理者だけが決める項目や秘密情報を指定できないようにするためです。ファイルが存在する場合は、使用しない旨の警告を出します。サーバーでは、設定は `loc-studio.project.json` に、秘密情報は環境変数に記述します。
- CLI では、どのコマンドでも、画面のローカルモードと同じ順序で値を決定します。`whoami` は、このファイルのパスと存在の有無を表示します（[CLI.md](CLI.md#whoami)）。

### 確かめた範囲

- サンプルプロジェクトのコピーに上の例を配置し、CLI で確認しました。`whoami` ではユーザー名が `alice`、出所が `projectLocal` と表示され、個人の設定フォルダの `settings.json` に `user.name` を記述すると、そちらの名前（出所 `local`）になりました。`tree` の先頭は `SampleGame（手元）/`、`validate` の指摘は `builtin.untranslated` のもののみとなり、`plugins` の警告は出ませんでした。`set` の実行後、`.loc-studio/` に作成された DB は `my.db` のみでした。
- 値の優先順位、秘密情報の参照順、上書きしたキーの `locked`、プラグイン設定の上書き、確認モードでの確認と信頼、Web モードで読み込まれないことは、サービス層のテストで確認しています（`packages/server/src/project-local.test.ts`）。CLI は `apps/cli/src/project-local.test.ts`、読み込みと構造の検証は `packages/core/src/project-local.test.ts` で確認しています。
- 設定画面からこのファイルに書き込む操作は、本番ビルドのサーバーに実際のブラウザで接続して確認しました（`npm run check:browser`）。確認したのは、「このプロジェクトのみ」の「一般」で変更した値が `settings` に書き込まれること、「秘密情報」で入力した値がこのファイルに書き込まれ、画面のどこにも表示されず、確認ダイアログも出ないこと、「プロジェクト設定」で保存した名前が上書きとなり、チームの設定ファイルが変わらないこと、「プロジェクト」にはチームの値が表示されて編集できること、「この PC」に値の出所が表示されること、「上書きを解除」で元の名前に戻ること、値をすべて削除するとファイルが残らないことです。「プラグイン設定」の上書き、「その他の項目（JSON）」の編集、「プロジェクト」の「一般」の既定値と固定、このファイルの確認ダイアログは、コンポーネントテストとサービス層のテストで確認したのみで、ブラウザでは操作していません。

## 環境変数

コード内の `LOC_STUDIO_` を検索して収集した一覧です。

| 変数 | 参照元 | 意味 |
| --- | --- | --- |
| `LOC_STUDIO_PROJECT` | 画面（ローカルモード）。デスクトップ版は起動時に設定 | 起動時に開く既定のプロジェクトフォルダ。Web モードでは使用しない |
| `LOC_STUDIO_USER_DATA_DIR` | 画面。デスクトップ版は `userData` を設定 | 個人の設定フォルダ。`settings.json`、その PC の DB、個人のプラグインフォルダ `plugins/`、最近のプロジェクト一覧 `web-session.json` の保存先。Web モードではデータフォルダ（`server.json` の既定の場所、`workspaces/`） |
| `LOC_STUDIO_MODE` | 画面（ランチャーとリクエストごと） | 未設定または `local` でローカルモード、`web` で Web モード。それ以外の値ではランチャーが起動を拒否する（他の方法で起動したサーバーは、すべてのリクエストに 500 を返す） |
| `LOC_STUDIO_HOST` | 画面（ランチャー） | 待受アドレス。既定値は `127.0.0.1`。`HOSTNAME` は参照しない |
| `LOC_STUDIO_ALLOW_REMOTE_LOCAL` | 画面（ランチャー） | `1` の場合に限り、ローカルモードでループバック以外のアドレスで待ち受ける（起動トークンは引き続き必要） |
| `LOC_STUDIO_LOCAL_TOKEN` | 画面（ローカルモード） | 起動トークン（16 文字以上）。未設定の場合はランチャーが生成し、URL を表示する。`off` は起動トークンを使用しない開発用の設定で、ループバックで待ち受けるローカルモードでのみ使用できる（警告が出る） |
| `LOC_STUDIO_ALLOWED_HOSTS` | 画面 | ループバックの名前に加えて受け付けるホスト名（カンマ区切り）。Web モードではサーバー設定の `allowedHosts` に追加される |
| `LOC_STUDIO_SERVER_CONFIG` | 画面（Web モード）、CLI の `user` / `member` / `server check` | サーバー設定ファイルのパス。既定値は `<LOC_STUDIO_USER_DATA_DIR>/server.json` |
| `LOC_STUDIO_ADMIN_USER`、`LOC_STUDIO_ADMIN_PASSWORD` | 画面（Web モード） | 両方が設定されていて、`auth.mode` が `password` で、アカウントが 1 つもない場合に、この名前とパスワードで管理者を作成する。サーバーはその後、この 2 つをプロセスの環境から削除する。CLI の管理コマンドでは使用しない |
| `LOC_STUDIO_APP_DIR` | 画面、CLI。デスクトップ版は設定する | アプリフォルダ。その中の `plugins/` を読み込む。CLI では `--app-dir` が優先される |
| `LOC_STUDIO_PLUGIN_DIRS` | コア（画面、CLI 共通） | プラグインを探索する追加フォルダ。OS のパス区切り文字（Windows は `;`、それ以外は `:`）で複数指定できる。アプリ層として扱う |
| `LOC_STUDIO_SETTINGS` | コア（`localSettingsPath`） | ローカル設定ファイルのパス。個人の設定フォルダを指定した場合は使用しない |
| `LOC_STUDIO_USER` | コア（cli 層） | ユーザー名（`user.name`）。CLI の `--user` が優先される。Web モードでは使用しない |
| `LOC_STUDIO_SECRET_<名前>` | コア（秘密情報） | 秘密情報。名前は大文字にし、英数字以外を `_` に置き換える（`llm.apiKey` は `LOC_STUDIO_SECRET_LLM_APIKEY`）。ローカル設定およびプロジェクトのローカル設定の `secrets.<名前>` が優先される |
| `LOC_STUDIO_SDK_PATH` | CLI | プラグインが import する `@loc-studio/sdk` のエントリポイントを指定する（テストなどで使用） |
| `LOC_STUDIO_DEBUG` | CLI | 設定するとエラー時にスタックトレースも出力する |
| `LOC_STUDIO_DESKTOP` | 画面 | `1` でデスクトップ版のシェルから起動されたことを示す。デスクトップ版が設定する値で、利用者は設定しない |
| `LOC_STUDIO_BIND_HOST`、`LOC_STUDIO_INTERNAL_SECRET` | 画面 | ランチャーが設定する内部の値（待受アドレスと、接続元アドレスを渡すヘッダーのシークレット）。利用者は設定しない |
| `LOC_STUDIO_TEST_PG_URL`、`LOC_STUDIO_TEST_PG_BIN` | `packages/store` のテスト | Postgres のテストに使うサーバー、または `initdb` / `pg_ctl` の場所（[packages/store/README.md](../packages/store/README.md#テスト)） |

このほか、画面の起動に `PORT`（既定値 3000）、ローカル設定の保存場所の決定に `APPDATA`（Windows）と `XDG_CONFIG_HOME`（Linux）、ユーザー名の既定値の決定に PC 名（`os.hostname()`、取得できなければ `COMPUTERNAME` / `HOSTNAME`）と OS のユーザー名（取得できなければ `USER` / `USERNAME`）を使用します。デスクトップ版は内部で `ELECTRON_RUN_AS_NODE` を使用します。

プラグインには、プロセスの環境変数が `host.env` として渡されます（例: `examples/remote-project` は API の場所を `EXAMPLE_API_URL` で受け取ります）。Web モードでは、`host.env` とプロジェクト設定の `${env:NAME}` で使用できる名前は、サーバー設定の `projects[].env` に列挙したものに限られます（[WEB-MODE.md](WEB-MODE.md#3-サーバーの設定ファイル)）。秘密情報 `LOC_STUDIO_SECRET_<名前>` はこの制限を受けませんが、読み取れるのは `host.secrets.get` 経由のみです。`host.env` には、`LOC_STUDIO_SECRET_` で始まる名前と、`LOC_STUDIO_LOCAL_TOKEN`、`LOC_STUDIO_INTERNAL_SECRET`、`LOC_STUDIO_ADMIN_USER`、`LOC_STUDIO_ADMIN_PASSWORD` は、ローカルモードでも Web モードでも含まれません。CLI の `plugins` / `tree` / `validate` / `whoami` だけは例外で、サービス層を経由しないため、`host.env` にプロセスの環境変数がそのまま入ります（`host.secrets.get` は他のコマンドと同じ順序で参照します）（[plugins/host.md](plugins/host.md#cli-の-plugins--tree--validate--whoami-での違い)）。
