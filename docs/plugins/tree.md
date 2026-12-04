# ツリープロバイダーを書く

ツリープロバイダーは、リソースの一覧を返し、リソースのバイト列を読み書きします。コアはこの interface 経由でしかリソースを扱わないため、ローカルにファイルを置かずにネットワーク上の API から読み書きする実装にも差し替えられます。同梱の `builtin.globTree` は、プロジェクトフォルダ内のファイルを glob で収集します。フォルダと glob の指定で足りる場合は、設定の `tree.options` だけで対応できます（[CONFIG.md の tree](../CONFIG.md#tree)）。

配置場所や読み込みの確認手順は [PLUGINS.md の「作る手順」](../PLUGINS.md#作る手順)を参照してください。

## 実装する項目（TreeProvider）

| 項目 | 必須 | 意味 |
| --- | --- | --- |
| `id` | 必須 | 登録 ID。設定の `tree.use` に指定する |
| `list(ctx)` | 必須 | リソースの一覧をツリー構造（`TreeNode[]`）で返す |
| `read(resource, ctx)` | 必須 | リソースのバイト列（`Uint8Array`）を返す |
| `write(resource, data, ctx, opts?)` | 必須 | リソースのバイト列を書き込む。`opts.expectedRevision` は読み込み時の版 |
| `revision(resource, ctx)` | 任意 | 本文を読まずに、現在の版を表す文字列を返す（更新時刻、ハッシュ、ETag など）。外部での書き換えの検出に使われる |
| `readWithRevision(resource, ctx)` | 任意 | 中身と版を一度に返す（`{ data, revision? }`）。実装されていれば、コアは `read` と `revision` を別々に呼ばずにこれを使う |
| `watch(ctx, onChange)` | 任意 | 変更の監視。リソースが外部で変更されたら `onChange(resource)` を呼ぶ。戻り値は監視を停止する関数。実装されていれば、アプリはプロジェクトを開いている間これを呼び出し、通知されたリソースを読み直す |
| `create(path, data, ctx)` | 任意 | 新しいリソースを作成して、その `ResourceRef` を返す。同じ場所にすでに存在する場合は、上書きせずに例外を投げる。実装がなければ、画面からリソースを作成できない |

`watch` を除き、どの関数も `Promise` を返します。

`watch` は、版を返せない（`revision` のない）保存先で、外部の変更をアプリに通知する手段になります。プロジェクト設定を読み直すと、アプリは監視をいったん停止してから開始し直します。プロジェクトを閉じたときも監視を停止します。`watch` が例外を投げてもプロジェクトは開き、警告が出ます。同梱の `builtin.globTree` は `watch` を実装しておらず、版（更新時刻とサイズ）の確認で変更を検出します。

`create` の `path` は作成先の指定です。アプリが渡すのは `/` 区切りの相対パスだけです（`..` や絶対パスは、ツリーに渡す前に拒否します）。同梱のツリーは、`include` に一致しない場所には作成しません（作成しても一覧に表示されないためです）。`ctx`（`TreeContext`）の内容は次のとおりです。

| 項目 | 内容 |
| --- | --- |
| `projectRoot` | プロジェクトフォルダの絶対パス。設定ファイルの配置場所であり、リソースがここにあるとは限らない |
| `options` | 設定の `tree.options` に指定した値 |
| `host` | ホストの機能。外部 API を呼ぶ実装は `host.fetch` と `host.secrets` を使う（[host.md](host.md)） |

## list が返す値

`list` は `TreeNode` の配列を返します。階層はファイルシステムとは無関係に決められます。

| 項目 | 必須 | 意味 |
| --- | --- | --- |
| `id` | 必須 | ノードの ID |
| `name` | 必須 | 表示名 |
| `kind` | 必須 | `"folder"` または `"resource"` |
| `children` | 任意 | 下位のノード（フォルダの場合） |
| `resource` | `kind` が `"resource"` のとき必須 | リソース（`ResourceRef`） |

`ResourceRef` は `{ id, path, name, glossary? }` の形です。`glossary: true` を付けたリソースは用語集として扱われ、すべての行が用語になります（[GLOSSARY.md](../GLOSSARY.md)。同梱の `builtin.globTree` では `options.glossary` の glob で指定します）。`id` と `path` は `/` 区切りにして、プロジェクト内で一意にします。`path` は設定の `formats[].match` の glob と照合されます。`id` は共有 DB の記録（ステータス、レビュー、履歴）のキーに含まれるため、あとから変更すると、それまでの記録がリソースと結び付かなくなります。

## 版と競合の決まり

- `write` に `opts.expectedRevision` が渡され、その値が現在の版と異なる場合は、書き込まずに `RevisionConflictError` を投げます。
- それ以外の失敗（認証、通信、5xx など）は通常の `Error` にします。
- 保存時にサービス層がリソースを読み直して変更を適用し直すのは、`RevisionConflictError` の場合だけです。最初の試行を含めて 3 回まで試行します。それ以外の失敗では再試行せず、メッセージをそのまま添えて画面に伝えます（未保存の変更は失われません）。
- `readWithRevision` を実装すると、読み込みと版の確認の間に書き換えられる隙がなくなります。API から読む実装では、通信も 1 回で済みます。
- サービス層は、表示中のリソースの版の確認（`revision`）を、既定では 3 秒に 1 回までに抑えます（表を表示しているだけで API を呼び続けないようにするためです）。
- `revision` も `readWithRevision` もない実装では、外部での書き換えを検出できません。

## 例（フォルダ 1 つを並べるツリー）

設定の `options.dir` で指定したフォルダの直下にある `.csv` を、フォルダ分けせずに並べます。4 つの関数（`list`、`read`、`revision`、`write`）と版の競合の扱いを確認するための最小限の例です。

`loc-studio-plugins/flat-tree.ts`:

```ts
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { definePlugin, RevisionConflictError } from "@loc-studio/sdk";
import type { ResourceRef, TreeContext, TreeNode } from "@loc-studio/sdk";

// options.dir（プロジェクトからの相対パス）の直下にある .csv を、フォルダ分けせずに並べるツリー。
const dirOption = (ctx: TreeContext): string => String(ctx.options.dir ?? ".");
const fileOf = (resource: ResourceRef, ctx: TreeContext): string => path.resolve(ctx.projectRoot, dirOption(ctx), resource.name);

// 版は更新時刻とサイズから作る。読んだあとに外で書き換えられたことを見つけるために使う。
async function revisionOf(file: string): Promise<string> {
  const st = await stat(file);
  return `${st.mtimeMs}-${st.size}`;
}

export default definePlugin({
  name: "mystudio-flat-tree",
  trees: [
    {
      id: "mystudio.flatTree",
      async list(ctx) {
        const dir = dirOption(ctx);
        const names = (await readdir(path.resolve(ctx.projectRoot, dir))).filter((n) => n.endsWith(".csv")).sort();
        return names.map((name): TreeNode => {
          const id = `${dir}/${name}`; // id と path は "/" 区切りで、プロジェクトの中で一意にする
          return { id, name, kind: "resource", resource: { id, path: id, name } };
        });
      },
      async read(resource, ctx) {
        return new Uint8Array(await readFile(fileOf(resource, ctx)));
      },
      async revision(resource, ctx) {
        return revisionOf(fileOf(resource, ctx));
      },
      async write(resource, data, ctx, opts) {
        const file = fileOf(resource, ctx);
        // 読んだときの版と違えば、書かずに RevisionConflictError を投げる
        if (opts?.expectedRevision !== undefined && (await revisionOf(file)) !== opts.expectedRevision) {
          throw new RevisionConflictError(resource.id);
        }
        await writeFile(file, data);
      },
    },
  ],
});
```

設定（`tree` を置き換える）:

```json
"tree": { "use": "mystudio.flatTree", "options": { "dir": "Assets/Text/system" } }
```

確認方法:

```sh
node apps/cli/dist/index.js tree --project <プロジェクト>
```

サンプルプロジェクトのコピーでは、次のように出力されます。

```
SampleGame/
  ui.csv  4 件  [builtin.csv]
```

書き込みは、サービス層の `setText` と `save` で確認しました。本文を変更して保存すると、`ui.csv` の該当行だけが変わりました。未保存の変更がある状態で、外部から `ui.csv` に行を追加してから保存すると、追加された行は残り、変更も反映されました。

## 例（外部の API をリソースの置き場にする）

そのまま動く完全な例は `examples/remote-project/loc-studio-plugins/remote-tree.ts`（とモック API の `mock-api/server.mjs`）です。自社の API 向けに実装するときは、このファイルをコピーして書き換えます。実行手順は [examples/remote-project/README.md](../../examples/remote-project/README.md) を参照してください。

次のコードは、そのファイルから版に関わる部分を抜粋したものです（`call`、`failed`、`resourcePath` はファイル内の補助関数で、ここには掲載していません）。

```ts
import { RevisionConflictError } from "@loc-studio/sdk";

// 中身と版（ETag）を 1 回の GET で取る。別々に取ると、その間の更新で中身と版が食い違うため。
async function readWithEtag(resource, ctx) {
  const res = await call(ctx, "GET", resourcePath(resource));
  if (!res.ok) throw failed(`リソース ${resource.id} の読み込み`, "GET", res);
  const etag = res.headers.get("etag") ?? undefined;
  const data = new Uint8Array(await res.arrayBuffer());
  return etag !== undefined ? { data, revision: etag } : { data };
}

const remoteTree = {
  id: "example.remoteTree",
  async list(ctx) { /* API の一覧から TreeNode[] を作る */ },
  async read(resource, ctx) { return (await readWithEtag(resource, ctx)).data; },
  readWithRevision: readWithEtag,
  async write(resource, data, ctx, opts) {
    const headers = { "content-type": "application/json; charset=utf-8" };
    // 読んだ ETag を If-Match にして、読んでから書くまでの間の他者の更新を上書きしない
    if (opts?.expectedRevision !== undefined) headers["if-match"] = opts.expectedRevision;
    const res = await call(ctx, "PUT", resourcePath(resource), { body: data, headers });
    if (res.status === 412) throw new RevisionConflictError(resource.id, `リソース ${resource.id} は読み込んだあとにほかの人が更新しました`);
    if (!res.ok) throw failed(`リソース ${resource.id} の書き込み`, "PUT", res); // 認証や通信の失敗は普通の Error
  },
  async revision(resource, ctx) {
    const res = await call(ctx, "HEAD", resourcePath(resource)); // 本文を読まずに版だけ
    if (res.status === 404) return undefined;
    if (!res.ok) throw failed(`リソース ${resource.id} の版の確認`, "HEAD", res);
    return res.headers.get("etag") ?? undefined;
  },
};
```

外部の API を使うツリープロバイダーは、次のように実装します。

- API の接続先は、設定の `options` に直接指定するか、環境変数の名前（例の `baseUrlEnv`）で渡して `ctx.host.env` から読み込みます。後者なら、チームで共有する設定に個人の環境の値を書かずに済みます。
- トークンは `ctx.host.secrets.get("example.apiToken")` で取得し、ヘッダーに設定するだけにします。ログやエラーメッセージには出力しません。
- API の呼び出しには `ctx.host.fetch` を使います。
- リソースの ID に拡張子がない場合、フォーマットを拡張子で判定できません。設定の `formats[].match` の glob で割り当てるか、フォーマットの `match(resource, head)` で先頭のバイトを調べます（remote-project の `example.remoteJson` は後者です）。
- `list` と `read` は、CLI の `tree` と `validate` からも呼ばれます。この 2 つのコマンドでも、秘密情報は画面と同じ順（ローカル設定、プロジェクトのローカル設定、環境変数 `LOC_STUDIO_SECRET_<名前>`）で読み込まれます（[host.md](host.md#cli-の-plugins--tree--validate--whoami-での違い)）。

確認方法（モック API を起動した状態で実行）:

```sh
# bash
EXAMPLE_API_URL=http://127.0.0.1:4010 LOC_STUDIO_SECRET_EXAMPLE_APITOKEN=dev-token \
  node apps/cli/dist/index.js tree --project <remote-project のコピー>
```

```powershell
# PowerShell
$env:EXAMPLE_API_URL = "http://127.0.0.1:4010"
$env:LOC_STUDIO_SECRET_EXAMPLE_APITOKEN = "dev-token"
node apps/cli/dist/index.js tree --project <remote-project のコピー>
```

```
RemoteExample/
  quests/
    メインクエスト  3 件  [example.remoteJson]
  ui/
    共通 UI  2 件  [example.remoteJson]
```

`status` でも API のリソースを読み込めました。ローカルにリソースのファイルはなく、プロジェクトフォルダには `.loc-studio/` だけが作成されます。トークンがない場合は、「API のトークンがありません。」を含むエラーになり、終了コード 2 で終了します。保存、競合、認証失敗の扱いは `packages/server/src/remote-example.test.ts` のテストで確認しています。実際の外部サービスに対する動作は未確認です。

## 参考になる実装

- `packages/builtin/src/glob-tree.ts`: 同梱の `builtin.globTree`。一時ファイルを作成してから置き換える書き込みと、更新時刻とサイズによる版
- `examples/remote-project/loc-studio-plugins/remote-tree.ts`: 外部の API を使う完全な例
- 同梱の実装が従っているルールと処理の流れの説明: [bundled-plugins/builtin/design.md](../bundled-plugins/builtin/design.md)、[bundled-plugins/builtin/implementation.md](../bundled-plugins/builtin/implementation.md)
