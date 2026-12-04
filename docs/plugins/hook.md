# フックを書く

フックは、書き込みの前後に呼ばれる処理です。スタジオごとのルールを、アプリを変更せずに追加するために使います。たとえば、凍結した行のステータスを変更させない、本文を保存したらステータスを作業中に戻す、差し戻しのレビューで状態を戻す、リソースへの書き込み前にバージョン管理でチェックアウトする、といった処理です。

配置場所や読み込みの確認手順は [PLUGINS.md の「作る手順」](../PLUGINS.md#作る手順)を参照してください。

「どの値からどの値に変更できるか」「その値を誰が選べるか」だけであれば、フックを実装せずに設定で指定できます（[CONFIG.md の列挙の選択肢](../CONFIG.md#列挙enumの選択肢)の `from` と `roles`）。フックは、設定では表現できない条件がある場合や、書き込みに続けて処理を行いたい場合に使います。

## 実装する項目（WorkflowHook）

| 項目 | 必須 | 型 | 意味 |
| --- | --- | --- | --- |
| `id` | 必須 | `string` | 登録 ID。設定の `hooks` に指定する |
| `events` | 任意 | イベントの種類の配列 | 受け取るイベントを絞り込む。省略時はすべて受け取る |
| `before` | どちらか必須 | `(event, ctx) => string \| void`（`Promise` でもよい） | 書き込みの前に呼ばれる。文字列を返すと書き込みを中止する |
| `after` | どちらか必須 | `(event, ctx) => { patches? } \| void`（`Promise` でもよい） | 書き込みのあとに呼ばれる。続けて反映するセルの変更を返せる |

`ctx` には `options`（設定の `options`）と `host`（[host.md](host.md)）が入ります。現在の利用者は `ctx.host.user`（`name` と、Web モードでの役割の ID である `role`）で取得できます。ほかの行やリソースの値は `ctx.host.project` で読めます。

## できごとの種類と、受け取る値

| `event.type` | 発生するタイミング | 主な値 |
| --- | --- | --- |
| `cells.set` | 本文以外の列の値を変更するとき（ステータスなど） | `resource`、`column`、`language`（言語ごとの列の場合）、`changes`（`{ cell, oldValue, newValue }` の配列）、`cause` |
| `text.save` | 未保存の本文をリソースに保存するとき | `resource`、`column`（本文の列）、`changes`（保存するセルごとの `{ cell, oldValue, newValue }`） |
| `review.post` | レビューを投稿するとき | `resource`、`column`、`language`、`cell`、`verdict`、`comment`、`previous`（直前の判定）。`after` では `review`（保存された投稿）も入る |
| `entries.change` | 行の追加、削除、キーの変更をするとき | `resource`、`changes`（フォーマットの `apply` に渡すものと同じ） |
| `resource.write` | リソースに書き込むとき | `resource` |

`cells.set` の `changes` には、同じ列・同じ言語のセルが入ります。複数行をまとめて変更した場合は 1 回のイベントにまとめられ、`cause` が `"bulk"` になります。利用者が 1 つのセルを変更した場合は `"manual"`、アクションが返した変更の場合は `"action"` です。`oldValue` は変更前の値で、値のないセルでは列の既定値（`type.default`）になります。

`resource.write` は、本文の保存、リソース内の列（`source: "file"`）の変更、行の追加・削除、リソースの作成のいずれでも発生します。リソースへの書き込み前に共通して行う処理（チェックアウトなど）は、ここに実装します。

本文を編集して確定しただけ（未保存の変更）では、フックは呼ばれません。保存した時点で `text.save` が呼ばれます。

本文の保存では、`text.save` の `before`、`resource.write` の `before`、リソースへの書き込み、`resource.write` の `after`、`text.save` の `after` の順に実行されます。

## before と after の決まり

`before` の動作は次のとおりです。

- 空でない文字列を返すと、その書き込みを中止します。文字列は理由として利用者に表示されます（エラーの `code` は `blocked`、`data.hook` にフックの ID）。値、リソース、変更履歴は変わりません。
- 例外を投げた場合も、書き込みを中止します（`code` は `failed`）。ルールを確認できないまま書き込むことを避けるためです。
- フックは、設定の `hooks` に指定した順に呼ばれます。前のフックが書き込みを中止した場合、後続のフックも `after` も呼ばれません。
- 複数行をまとめて変更する操作は、1 行でも中止されると全体が中止されます。

`after` の動作は次のとおりです。

- `{ patches: [...] }` を返すと、そのセルの変更が続けて反映されます。各要素は `{ resourceId, entryKey, columnId, language?, value }` です。
- この変更は、利用者の役割による制限や、選択肢の `from` / `roles` にかかわらず反映されます。変更履歴には、フックによる変更であること（`cause: "hook"`）、フックの ID、きっかけとなった利用者の名前が記録されます。
- フックが返した変更に対しては、フックは呼ばれません（フック同士が呼び合って止まらなくなるのを防ぐためです）。
- 例外を投げても、完了した書き込みは取り消されず、警告になります。
- `resource.write` の `after` では `patches` を返せません。返しても反映されず、警告になります。

## 例

本文を保存したらその言語のステータスを作業中に戻すフックと、凍結した行のステータスを変更させないフックの例です。

`loc-studio-plugins/workflow.ts`:

```ts
import { definePlugin } from "@loc-studio/sdk";

export default definePlugin({
  name: "mystudio-workflow",
  hooks: [
    {
      id: "mystudio.resetOnSave",
      events: ["text.save"],
      after(event) {
        if (event.type !== "text.save") return;
        return {
          patches: event.changes.map((c) => ({
            resourceId: c.cell.resourceId,
            entryKey: c.cell.entryKey,
            columnId: "textStatus",
            language: c.cell.language!,
            value: "wip",
          })),
        };
      },
    },
    {
      id: "mystudio.freeze",
      events: ["cells.set"],
      before(event, ctx) {
        if (event.type !== "cells.set") return;
        const frozen = (ctx.options.keys as string[] | undefined) ?? [];
        const hit = event.changes.find((c) => frozen.includes(c.cell.entryKey));
        return hit ? `${hit.cell.entryKey} は凍結されています` : undefined;
      },
    },
  ],
});
```

`columnId` には、設定の `columns` に書いた列の ID を指定します（この例は、ステータス列の ID が `textStatus` のプロジェクトを前提にしています）。

リソースへの書き込み前に外部コマンドを呼ぶ場合は、`resource.write` の `before` に実装します。失敗時に理由の文字列を返せば、リソースには何も書き込まれず、未保存の編集はそのまま残ります。

## 設定

```json
"hooks": [
  "mystudio.resetOnSave",
  { "use": "mystudio.freeze", "options": { "keys": ["UI_OK"] } }
]
```

- 設定の `hooks` に指定していないフックは、登録されていても呼ばれません。
- 登録されていない ID を指定すると、プロジェクトは開けますが、警告が出ます。
- `hooks` はコードを実行する設定のため、画面のローカルモードでは信頼の確認の対象になります。Web モードでは、サーバーの管理者だけが変更できます。

## 確かめた範囲

上記の動作は、サービス層のテスト（`packages/server/src/workflow.test.ts`）で、一時フォルダのサンプルプロジェクトに実際のフックを登録して確認しています。呼び出し順、`before` で中止したあとに値と履歴が変わらないこと、`after` の変更が役割による制限にかかわらず反映されること、その変更に対してフックが呼ばれないことを含みます。行の追加・削除での呼び出しのテストは `structure.test.ts` にあります。

画面での操作（中止されたときの通知の表示）は、ブラウザでは確認していません。
