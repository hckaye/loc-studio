# ホストの機能（PluginHost）

プラグインの実装は、関数の引数 `ctx` の `ctx.host`（型は `PluginHost`）から、アプリ本体の機能を使えます。共有 DB、いまのユーザー名、秘密情報、環境変数、`fetch` があります。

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
| renderer | なし | ブラウザで動くため。受け取るのは `CellRenderContext`（[renderer.md](renderer.md)） |

## メンバー

| メンバー | 内容 |
| --- | --- |
| `db.cells(名前空間)` | セルごとの値を置く場所。版番号つき。`get(cells)`、`set(values)`、`query({ resourceId?, columnId?, language? })`、`renameEntry(resourceId, 旧キー, 新キー)` |
| `db.log(名前空間)` | 追記だけの記録。`append(entries)`、`list({ cell?, resourceId?, columnId?, limit? })`（新しい順）、`latest(cells)`（セルごとの最新 1 件。なければ `undefined`。引数と同じ順）、`renameEntry`。各記録に `id`、`at`（日時）、`by`（その時点のユーザー名）が付く |
| `db.kv(名前空間)` | キーと値。`get`、`getMany`、`set`、`setMany`、`delete`。キャッシュなどに使う |
| `user.name` | いまのユーザー名。読むたびに最新の値になる（ローカル設定の変更がすぐ反映される） |
| `user.role` | Web モードでの、いまの利用者の役割の ID。ローカルモードとコマンドラインでは `undefined` |
| `project` | プロジェクトのリソースと行を読む窓口（下の節） |
| `secrets.get(名前)` | 接続キーなどの秘密情報。ローカル設定の `secrets.<名前>`、なければプロジェクトのローカル設定（`loc-studio.local.json` の `settings`）の `secrets.<名前>`、なければ環境変数 `LOC_STUDIO_SECRET_<名前>`。どれにもなければ `undefined`。Web モードでは環境変数だけ |
| `env` | プロセスの環境変数。Web モードでは、サーバーの設定の `projects[].env` に並べた名前だけが入る |
| `projectRoot` | プロジェクトのフォルダの絶対パス |
| `fetch` | 外部の API を呼ぶときに使う（`globalThis.fetch`） |
| `log(message)` | メッセージを標準エラー出力に書く |

`db.cells(名前空間).set(values)` は、`expectedVersion` が今の版と合わないセルが 1 つでもあると、`StoreConflictError` を投げて何も書きません。

## プロジェクトを読む（`host.project`）

プラグインがほかの行やほかのリソースの値を読むときは、`host.project` を使います。ツリーとフォーマットを通して読むので、リソースがローカルのファイルでも外部の API でも同じに動きます。`projectRoot` のファイルを自分で読むと、外部の API にリソースを置くプロジェクトでは動きません。

| メンバー | 内容 |
| --- | --- |
| `languages` | プロジェクトの言語の定義 |
| `columns` | 解決済みの列（設定の並び順） |
| `resources()` | リソースの一覧。Web モードでは、いまの利用者に見えるものだけ |
| `rows(resourceId, { keys?, columns? })` | リソースの行（リソースの中の並び順）。各要素は `{ entry, row }`。`row.text(言語 ID)` で本文（未保存の編集を含む）、`row.get(列 ID, 言語 ID?)` で列の値（列ソースの値を含む）。用語の行は `entry.term` が `true` |
| `glossary()` | 用語集（用語集のリソースの行、用語の印の付いた行、用語ソースの用語）。`terms` ですべての用語を、`find(本文, 言語 ID)` で本文の中の用語を返す（[GLOSSARY.md](../GLOSSARY.md)）。Web モードでは、見えないリソースの用語は入らない（生成器の `input` に渡る `ctx.glossary` は、見えないリソースの用語も含む） |

```ts
const rows = await ctx.host.project.rows(resourceId, { columns: ["textStatus"] });
const done = rows.filter((r) => r.row.get("textStatus", "ko") === "done").length;
```

`rows` は、列ソースの列の値を全行ぶん読みます。大きなリソースでは、`keys` で行を、`columns` で読む列ソースの列を絞ります（`columns` に書かなかった列ソースの列は `undefined` を返します。本文とファイルの中の列は、絞っても読めます）。

ツリープロバイダーの `list` など、プロジェクトを開いている途中で呼ばれる関数からは使えません（例外になります）。

## 共有 DB の名前空間

`db` は共有 DB（設定の `storage`）です。チームで共有する値を置く場所なので、名前空間にはプラグインの名前を付けて、ほかと重ならないようにします（`mystudio.memo` など）。`core.` で始まる名前空間はコアが、`builtin.` で始まる名前空間は同梱プラグインが使っています。

共有 DB が SQLite でも Postgres でも、プラグインからは同じ形で使えます。共有モードの書き込みロックは、ホスト側が扱います。

`status` / `set` / `save` / `generate` / `run` と画面は、本物の共有 DB を使います。

## 秘密情報と環境変数

秘密情報は、設定ファイルにもコードにも書かず、`secrets.get` で読みます。ログやエラーメッセージにも出しません。

```ts
const token = ctx.host.secrets.get("example.apiToken");
if (!token) throw new Error("API のトークンがありません。秘密情報「example.apiToken」を設定してください");
```

利用者が値を置ける場所は、設定の画面の「秘密情報」（「この PC」か「このプロジェクトだけ」）と、環境変数です。Web モードでは、サーバーの環境変数だけです。

### 秘密情報を宣言する（設定の画面に欄を出す）

プラグインの `secrets` に、読む秘密情報の名前を宣言すると、設定の画面の「秘密情報」に、表示名と説明の付いた入力欄が出ます。利用者は、名前を調べて入力しなくても、その欄に値を入れられます。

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
| `name` | `string` | 秘密情報の名前（`secrets.get` に渡す名前）。プラグインの中で重複しない、空でない文字列 |
| `label` | `string` | 設定の画面に出す名前 |
| `description` | `string`（任意） | 設定の画面に出す説明（何に使うか、どこで手に入るか） |

- 宣言の形が誤っているプラグインは、読み込まれず、理由が読み込みエラーに出ます。
- 宣言は、画面に欄を出すためのものです。宣言していない名前も、`secrets.get` で読めます（利用者は、「秘密情報を、名前を指定して足す」で、名前を入力して足します）。
- 複数のプラグインが同じ名前を宣言したときは、先に読み込まれたプラグインの表示名と説明を出します。
- 同梱の LLM のプラグインは、API キー（`llm.apiKey`）を宣言しています。

上の例は、サンプルプロジェクトのコピーに置いてサービス層で読み込み、読み込みエラーがないこと、`settings()` の `secrets` に表示名と説明が出ること、`updateProjectLocal` で値を置くと `secrets.get` がその値を返すことを確かめました。

環境変数で渡すときの名前は、秘密情報の名前を大文字にして、英数字以外を `_` に置き換え、前に `LOC_STUDIO_SECRET_` を付けたものです。`example.apiToken` なら `LOC_STUDIO_SECRET_EXAMPLE_APITOKEN` です。Web モードでは、秘密情報はサーバーの環境変数から読みます。

`env` には、次の名前は入りません（ローカルモードでも Web モードでも同じです）。秘密情報を `env` 経由で読めないようにするためです。

- `LOC_STUDIO_SECRET_` で始まる名前
- アプリ自身が使う `LOC_STUDIO_LOCAL_TOKEN`、`LOC_STUDIO_INTERNAL_SECRET`、`LOC_STUDIO_ADMIN_USER`、`LOC_STUDIO_ADMIN_PASSWORD`

API の場所のような、秘密ではないが環境ごとに違う値は、`ctx.options` か `ctx.host.env` から取ります。チームで共有する設定ファイルに、個人の環境の値を書かずに済みます。

## CLI の plugins / tree / validate / whoami での違い

CLI のコマンドのうち、`plugins` / `tree` / `validate` / `whoami` は、サービス層を通さずにプロジェクトを開きます。この 4 つでは、ホストの機能が次のように変わります。ツリープロバイダーの `list` と `read` は `tree` と `validate` からも呼ばれるので、どちらの状態でも動くように書きます。

| メンバー | この 4 つのコマンドでの動き |
| --- | --- |
| `db` | メモリ上の DB。コマンドが終わると中身は消える |
| `user.name` | 常に `"unknown"` |
| `project` | 使える。ただし共有 DB を開かないので、列ソースの値（ステータスなど）は空で、未保存の編集も含まない |
| `secrets.get(名前)` | ほかのコマンドと同じ順で読む（ローカル設定、プロジェクトのローカル設定、環境変数） |
| `env` | プロセスの環境変数がそのまま入る。上の節の除外は働かず、`LOC_STUDIO_SECRET_` で始まる名前も入る |

## 使用例

- 共有 DB にセルの値を置く列ソース: [source.md の「ホストの DB に置く列ソース」](source.md#ホストの-db-に置く列ソース)
- 追記だけの記録にレビューの投稿を置く列ソース: [source.md の「レビューに対応した列ソース」](source.md#レビューに対応した列ソース)
- `fetch` と `secrets` で外部の API を呼ぶツリープロバイダー: [tree.md](tree.md)
