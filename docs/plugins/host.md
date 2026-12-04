# ホストの機能（PluginHost）

プラグインの実装では、関数の引数 `ctx` の `ctx.host`（型は `PluginHost`）を通じてアプリ本体の機能を使えます。共有 DB、現在のユーザー名、秘密情報、環境変数、`fetch` があります。

## どの種類が使えるか

| 種類 | `ctx.host` | 補足 |
| --- | --- | --- |
| tree | あり | `TreeContext.host` |
| source | あり | `ColumnSourceContext.host` |
| generator | `run` にあり | `run` の `ctx` は `secrets` も直接持つ。`input` の `ctx` には `host` がない |
| action | あり | `ActionContext` は `secrets` と `env` も直接持つ |
| hook | あり | `WorkflowContext.host` |
| glossary（用語ソース） | あり | `GlossaryProviderContext.host` |
| validator、format、syntax | なし | 渡されるのは本文や `options` だけ |
| column（計算列の `compute`） | なし | 渡されるのは行の値と `options` だけ |
| progress（進捗の計算） | なし | 渡されるのはリソースの行と `options` だけ |
| renderer | なし | ブラウザで動作するため。受け取るのは `CellRenderContext`（[renderer.md](renderer.md)） |

## メンバー

| メンバー | 内容 |
| --- | --- |
| `db.cells(名前空間)` | セルごとの値の保存先。版番号付き。`get(cells)`、`set(values)`、`query({ resourceId?, columnId?, language? })`、`renameEntry(resourceId, 旧キー, 新キー)` |
| `db.log(名前空間)` | 追記専用の記録。`append(entries)`、`list({ cell?, resourceId?, columnId?, limit? })`（新しい順）、`latest(cells)`（セルごとの最新 1 件。なければ `undefined`。引数と同じ順）、`renameEntry`。各記録に `id`、`at`（日時）、`by`（その時点のユーザー名）が付く |
| `db.kv(名前空間)` | キーと値のストア。`get`、`getMany`、`set`、`setMany`、`delete`。キャッシュなどに使う |
| `user.name` | 現在のユーザー名。読むたびに最新の値を返す（ローカル設定の変更がすぐに反映される） |
| `user.role` | Web モードでの、現在の利用者の役割の ID。ローカルモードと CLI では `undefined` |
| `project` | プロジェクトのリソースと行を読むためのインターフェース（下の節） |
| `secrets.get(名前)` | 接続キーなどの秘密情報。ローカル設定の `secrets.<名前>`、なければプロジェクトのローカル設定（`loc-studio.local.json` の `settings`）の `secrets.<名前>`、なければ環境変数 `LOC_STUDIO_SECRET_<名前>`。どこにもなければ `undefined`。Web モードでは環境変数だけ |
| `env` | プロセスの環境変数。Web モードでは、サーバー設定の `projects[].env` に列挙した名前だけが入る |
| `projectRoot` | プロジェクトフォルダの絶対パス |
| `fetch` | 外部 API を呼ぶときに使う（`globalThis.fetch`） |
| `log(message)` | メッセージを標準エラー出力に書き出す |

`db.cells(名前空間).set(values)` は、`expectedVersion` が現在の版と一致しないセルが 1 つでもあると、`StoreConflictError` を投げて何も書き込みません。

## プロジェクトを読む（`host.project`）

プラグインからほかの行やほかのリソースの値を読むときは、`host.project` を使います。ツリーとフォーマットを経由して読むため、リソースがローカルファイルでも外部 API でも同じように動作します。`projectRoot` のファイルを直接読む実装は、外部 API にリソースを置くプロジェクトでは動作しません。

| メンバー | 内容 |
| --- | --- |
| `languages` | プロジェクトの言語の定義 |
| `columns` | 解決済みの列（設定の並び順） |
| `resources()` | リソースの一覧。Web モードでは、現在の利用者に見えるものだけ |
| `rows(resourceId, { keys?, columns? })` | リソースの行（リソース内の並び順）。各要素は `{ entry, row }`。`row.text(言語 ID)` で本文（未保存の編集を含む）、`row.get(列 ID, 言語 ID?)` で列の値（列ソースの値を含む）。用語の行は `entry.term` が `true` |
| `glossary()` | 用語集（用語集のリソースの行、用語の印の付いた行、用語ソースの用語）。`terms` ですべての用語を、`find(本文, 言語 ID)` で本文中の用語を返す（[GLOSSARY.md](../GLOSSARY.md)）。Web モードでは、見えないリソースの用語は含まれない（生成器の `input` に渡る `ctx.glossary` は、見えないリソースの用語も含む） |

```ts
const rows = await ctx.host.project.rows(resourceId, { columns: ["textStatus"] });
const done = rows.filter((r) => r.row.get("textStatus", "ko") === "done").length;
```

`rows` は、列ソースの列の値を全行分読み込みます。大きなリソースでは、`keys` で行を、`columns` で読み込む列ソースの列を絞り込んでください（`columns` に指定しなかった列ソースの列は `undefined` を返します。本文とファイル内の列は、絞り込んでも読めます）。

ツリープロバイダーの `list` など、プロジェクトを開いている途中で呼ばれる関数からは使えません（例外になります）。

## 共有 DB の名前空間

`db` は共有 DB（設定の `storage`）です。チームで共有する値の保存先なので、名前空間にはプラグイン名を付けて、ほかと重複しないようにします（`mystudio.memo` など）。`core.` で始まる名前空間はコアが、`builtin.` で始まる名前空間は同梱プラグインが使用しています。

共有 DB が SQLite でも Postgres でも、プラグインからは同じ形で使えます。共有モードの書き込みロックはホスト側で処理します。

`status` / `set` / `save` / `generate` / `run` と画面は、実際の共有 DB を使います。

## 秘密情報と環境変数

秘密情報は設定ファイルにもコードにも書かず、`secrets.get` で読みます。ログやエラーメッセージにも出力しません。

```ts
const token = ctx.host.secrets.get("example.apiToken");
if (!token) throw new Error("API のトークンがありません。秘密情報「example.apiToken」を設定してください");
```

利用者が値を設定できる場所は、設定画面の「秘密情報」（「この PC」か「このプロジェクトのみ」）と環境変数です。Web モードでは、サーバーの環境変数だけです。

### 秘密情報を宣言する（設定の画面に欄を出す）

プラグインの `secrets` に、読み取る秘密情報の名前を宣言すると、設定画面の「秘密情報」に、表示名と説明の付いた入力欄が表示されます。利用者は、名前を調べて入力しなくても、その欄に値を入力できます。

```js
// loc-studio-plugins/tracker.mjs
export default {
  name: "tracker",
  secrets: [
    { name: "example.apiToken", label: "課題管理の API トークン", description: "課題管理のサービスの、個人設定の画面で発行します。" },
  ],
  actions: [
    {
      id: "tracker.ping",
      label: "課題管理につながるか確かめる",
      target: "file",
      async run(ctx) {
        const token = ctx.host.secrets.get("example.apiToken");
        if (!token) throw new Error("API のトークンがありません。設定の画面の「秘密情報」で「課題管理の API トークン」を設定してください");
        return { message: "トークンは " + token.length + " 文字です" };
      },
    },
  ],
};
```

| 項目 | 型 | 意味 |
| --- | --- | --- |
| `name` | `string` | 秘密情報の名前（`secrets.get` に渡す名前）。プラグイン内で重複しない、空でない文字列 |
| `label` | `string` | 設定画面に表示する名前 |
| `description` | `string`（任意） | 設定画面に表示する説明（用途や入手方法） |

- 宣言の形式が誤っているプラグインは読み込まれず、理由が読み込みエラーに表示されます。
- 宣言は、画面に入力欄を表示するためのものです。宣言していない名前も `secrets.get` で読めます（利用者は「名前を指定して秘密情報を追加」で名前を入力して追加します）。
- 複数のプラグインが同じ名前を宣言した場合は、先に読み込まれたプラグインの表示名と説明が表示されます。
- 同梱の LLM プラグインは、API キー（`llm.apiKey`）を宣言しています。

上の例は、サンプルプロジェクトのコピーに配置してサービス層で読み込み、読み込みエラーがないこと、`settings()` の `secrets` に表示名と説明が含まれること、`updateProjectLocal` で値を設定すると `secrets.get` がその値を返すことを確認しました。

環境変数で渡す場合の名前は、秘密情報の名前を大文字にし、英数字以外を `_` に置き換え、先頭に `LOC_STUDIO_SECRET_` を付けたものです。`example.apiToken` なら `LOC_STUDIO_SECRET_EXAMPLE_APITOKEN` になります。Web モードでは、秘密情報をサーバーの環境変数から読みます。

`env` には次の名前は含まれません（ローカルモードでも Web モードでも同じです）。秘密情報を `env` 経由で読めないようにするためです。

- `LOC_STUDIO_SECRET_` で始まる名前
- アプリ自身が使う `LOC_STUDIO_LOCAL_TOKEN`、`LOC_STUDIO_INTERNAL_SECRET`、`LOC_STUDIO_ADMIN_USER`、`LOC_STUDIO_ADMIN_PASSWORD`

API の接続先のように、秘密ではないが環境ごとに異なる値は、`ctx.options` か `ctx.host.env` から取得します。こうすると、チームで共有する設定ファイルに個人の環境の値を書かずに済みます。

## CLI の plugins / tree / validate / whoami での違い

CLI のコマンドのうち、`plugins` / `tree` / `validate` / `whoami` は、サービス層を経由せずにプロジェクトを開きます。この 4 つのコマンドでは、ホストの機能が次のように変わります。ツリープロバイダーの `list` と `read` は `tree` と `validate` からも呼ばれるため、どちらの状態でも動作するように実装してください。

| メンバー | この 4 つのコマンドでの動作 |
| --- | --- |
| `db` | メモリ上の DB。コマンドが終了すると内容は消える |
| `user.name` | 常に `"unknown"` |
| `project` | 使える。ただし共有 DB を開かないため、列ソースの値（ステータスなど）は空で、未保存の編集も含まない |
| `secrets.get(名前)` | ほかのコマンドと同じ順で読む（ローカル設定、プロジェクトのローカル設定、環境変数） |
| `env` | プロセスの環境変数がそのまま入る。上の節の除外は適用されず、`LOC_STUDIO_SECRET_` で始まる名前も入る |

## 使用例

- 共有 DB にセルの値を保存する列ソース: [source.md の「ホストの DB に置く列ソース」](source.md#ホストの-db-に置く列ソース)
- 追記専用の記録にレビューの投稿を保存する列ソース: [source.md の「レビューに対応した列ソース」](source.md#レビューに対応した列ソース)
- `fetch` と `secrets` で外部 API を呼ぶツリープロバイダー: [tree.md](tree.md)
