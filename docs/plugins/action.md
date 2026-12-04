# アクションを書く

アクションは、ボタンやコマンドから実行する操作です。セルの値の変更、メッセージ、開く場所（URL やファイル）を結果として返します。レビューの投稿を外部のチケットに転載する処理（レビュー先）もアクションとして実装します。

配置場所や読み込みの確認手順は [PLUGINS.md の「作る手順」](../PLUGINS.md#作る手順)を参照してください。

## 実装する項目（Action）

| 項目 | 必須 | 型 | 意味 |
| --- | --- | --- | --- |
| `id` | 必須 | `string` | 登録 ID。設定の `actions` または `review.targets` に指定する |
| `label` | 必須 | `string` | ボタンやメニューに表示される名前 |
| `target` | 必須 | `"cell" \| "column" \| "row" \| "selection" \| "file" \| "review"` | 対象の種類（下の表を参照） |
| `run` | 必須 | `(ctx) => Promise<ActionResult>` | アクションを実行して結果を返す |
| `when` | 任意 | `(ctx) => boolean` | `false` を返した場合、その対象では実行されない |
| `runBatch` | 任意 | `(items) => Promise<ActionResult>` | 複数行をまとめて処理する（`cell` / `row` 対象のアクション。後述の「行をまとめて受け取る」を参照） |
| `columns` | 任意 | `string[]` | 適用する列の ID。設定の `columns[].id` の値（登録 ID ではない） |
| `languages` | 任意 | `string[]` | 適用する言語の ID |
| `icon` | 任意 | `string` | アイコン |

## target と、run が受け取る値

`target` の指定によって、`run` と `when` が呼ばれる回数および `ctx`（`ActionContext`）に含まれる値が変わります。

| `target` | 呼ばれ方 | `ctx` に入る値 | 画面での配置場所 |
| --- | --- | --- | --- |
| `cell` | 行ごとに 1 回 | `entry`、`row`、`column`、`value`（現在のセルの値。本文は未保存の編集を含む）、`language`（言語ごとの列の場合） | アクション列のボタン、セルの右クリックメニュー、複数行選択時のバー、「一括アクション ▾」 |
| `row` | 行ごとに 1 回 | `entry`、`row`、`language`（指定された場合） | アクション列のボタン、セルの右クリックメニュー、複数行選択時のバー、「一括アクション ▾」 |
| `column` | 1 回だけ | `entries`（リソースの全行）、`rows`、`column`、`language`（言語ごとの列の場合） | 列見出しの「⋮」メニュー |
| `selection` | 1 回だけ | `entries`（選択した行。行指定がなければ全行。「一括アクション」と `run --where` ではそのリソースで条件に一致する行）、`rows` | セルの右クリックメニュー、複数行選択時のバー、「一括アクション ▾」 |
| `file` | 1 回だけ | `entries`（リソースの全行）、`rows` | ツールバーの「アクション ▾」 |
| `review` | 投稿の転載ごとに 1 回 | `entry`、`row`、`review`（投稿）、`column`（レビュー列）、`value`（投稿の判定）、`language` | レビューの投稿パネル |

### セルの右クリックのメニューに項目を足す

表のセルを右クリックしたメニューには、`target` が `cell` / `row` / `selection` のアクションが「アクション」グループに並びます。メニューに項目を追加するには、アクションを実装してプロジェクト設定の `actions` に登録します。右クリックメニュー専用の拡張ポイントはありません。

- どの列のセルに表示するかは、アクションの `columns`（列 ID）で絞り込めます。`languages` を指定すると、その言語の列のセルにだけ表示されます。
- 列を追加するプラグインでは、列定義の `actions` にアクション ID を並べることで、その列のセルメニューに表示されるアクションを限定できます。
- 実行すると選択中の行すべてが対象になります（`cell` と `row` は行ごとに 1 回、`selection` は 1 回）。`target: "cell"` のアクションでは、右クリックしたセルの列が `ctx.column` に入ります。
- 役割の `actions` で実行が許可されていないアクションは、理由付きで無効化されます。

この表示順と動作は、画面のテスト（`apps/web/components/cell-menu.test.tsx`）と本番ビルドをブラウザで操作する確認（`npm run check:browser` で行対象のアクションを選択した 3 行に対して実行）で検証しています。

どの `target` でも、`options`（設定の `options`）、`secrets`、`env`、`host`（[host.md](host.md)）が `ctx` に入ります。上の表に記載のない項目は `undefined` です。たとえば `file` 対象のアクションでは `ctx.entry` が `undefined` になるため、行データは `ctx.entries` から取得します。

`rows` は `entries` と同じ順に並んだ `row` の配列です（`ctx.rows[i]` が `ctx.entries[i]` の行に対応します）。リソースのエクスポートや外部サービスへの送信を行うアクションは、ここから各行の本文や列の値を取得します。ほかのリソースの行は `ctx.host.project.rows(リソース ID)` で参照できます（[host.md](host.md#プロジェクトを読むhostproject)）。

`entry` は `{ key, resource, meta?, stableId? }` の形を取ります。`row` は同じ行のほかの値を参照するためのインターフェースで、`row.text(言語 ID)` で本文を、`row.get(列 ID, 言語 ID?)` で列の値を取得できます。

### 行をまとめて受け取る（runBatch）

`cell` / `row` 対象のアクションは、通常は行ごとに 1 回呼ばれます。外部 API に対して複数行を 1 回のリクエストで送信したい場合は、`runBatch(items)` も併せて実装します。

- 1 回にまとめる行数（バッチサイズ）は実行時に利用者が指定します。画面の「一括アクション」の確認ダイアログにある「バッチサイズ（1 回のリクエスト行数）」、CLI の `run --batch-size`、サービス層の `runAction` の `batchSize` で指定できます。既定値は 1 行ずつです。
- バッチサイズが 2 以上の場合、対象の行をその件数ごとに分割し、バッチごとに `runBatch` を 1 回呼び出します（`run` は呼び出しません）。バッチサイズが 1 のときは従来どおり `run` を行ごとに呼び出すため、`run` も必ず実装しておきます。
- `items` は、`run` が行ごとに受け取る `ctx` と同じ値の配列（行順）です。`when` が `false` を返した行は含まれません。最後のバッチは指定したバッチサイズより少なくなる場合があります。
- 戻り値は `run` と同じ `ActionResult` です。バッチ内のすべての行に対する変更を `patches` にまとめて返します。
- `runBatch` が例外を投げた場合、そのバッチの行はすべて失敗扱いになります。20 行を超えてジョブ実行になっているときは失敗件数としてカウントして次のバッチに進みます。ジョブ実行でないときは、該当する行のバッチ情報を添えたエラーで停止します（それより前に完了したバッチの変更は維持されます）。
- `runBatch` を実装していないアクションや、`selection` / `file` / `column` 対象のアクション（もともと対象を 1 回で受け取るため）には 2 以上のバッチサイズを指定できません。画面には入力欄が表示されず、CLI とサービス層でも拒否されます。

```js
export default {
  name: "mystudio-send",
  actions: [
    {
      id: "mystudio.send",
      label: "外部に送る",
      target: "row",
      // 1 行ずつのとき
      async run(ctx) {
        return send([ctx]);
      },
      // 何行かまとめるとき
      async runBatch(items) {
        return send(items);
      },
    },
  ],
};

/** 行をまとめて 1 回で送る（ここでは、送った行数を知らせるだけ）。 */
async function send(items) {
  return { message: items.map((item) => item.entry.key).join(", ") + " を送りました（" + items.length + " 行）" };
}
```

この例と同じ構造のアクション（行をまとめて受け取り、行ごとの変更を返す実装）について、バッチ分割、`when` の扱い、失敗件数のカウントをサービス層のテスト（`packages/server/src/action-batch.test.ts`）と CLI のテストで確認しています。上のコードそのものは直接実行していません。

## run が返す値（ActionResult）

| 項目 | 意味 |
| --- | --- |
| `patches` | セルの変更の配列。各要素は `{ resourceId, entryKey, columnId, language?, value }`。`language` は言語ごとの列の場合に指定する |
| `message` | 利用者に表示するメッセージ |
| `open` | 開く場所。`{ url }` または `{ file, line? }` |
| `links` | 外部で作成したリソース（チケットなど）へのリンク（`{ label, url }` の配列）。`target: "review"` の場合、投稿に紐づけて保存される |

変更がない場合は空のオブジェクト `{}` を返します。

`patches` の反映には次の仕様があります。

- 本文列への変更は、画面上での編集と同じく未保存の変更（ドラフト）として扱われます。リソースへ書き込むには保存（CLI では `save`）が必要です。
- ステータスなど、列ソースに保存される列への変更は即座に保存されます。
- 反映できない変更（読み取り専用の言語、存在しない列など）は理由付きのエラーとして返されます。ほかの有効な変更はそのまま反映されます。
- 変更履歴には、アクションによる変更であること（`cause: "action"`）とアクションの `id` が記録されます。
- `cell` 対象および `row` 対象のアクションは、対象が 20 行を超えるとジョブとして実行されます。

絞り込み条件に一致する行すべてへ実行する「一括アクション ▾」（表のツールバーと検索結果画面）および CLI の `run --where` は、`cell` / `row` / `selection` 対象のアクションを条件に合う行に対して呼び出します（[QUERY.md の一括アクション](../QUERY.md#一括アクション)）。複数リソースにまたがる場合はリソースごとに呼ばれます（`selection` はリソースごとに 1 回）。アクション側で対象の選ばれ方に応じて処理を書き分ける必要はありません。

## 例

セルを対象に変更を返すアクション（`mystudio.trim`）と、レビュー先としてリンクを返すアクション（`mystudio.openTicket`）の例です。

`loc-studio-plugins/trim-action.ts`:

```ts
import { definePlugin } from "@loc-studio/sdk";

export default definePlugin({
  name: "mystudio-trim",
  actions: [
    {
      id: "mystudio.trim",
      label: "前後の空白を削除",
      target: "cell",
      columns: ["text"],
      // 変わらないセルでは実行しない
      when: ({ value }) => typeof value === "string" && value !== value.trim(),
      async run({ entry, column, language, value }) {
        if (!entry || !column || !language || typeof value !== "string") return {};
        return {
          patches: [
            { resourceId: entry.resource.id, entryKey: entry.key, columnId: column.id, language: language.id, value: value.trim() },
          ],
        };
      },
    },
    {
      id: "mystudio.openTicket",
      label: "チケットを作る",
      target: "review", // レビューの投稿を転載する先
      async run({ entry, review, options }) {
        if (!entry || !review) return {};
        const base = String(options.baseUrl ?? "https://tracker.example.com");
        const url = `${base}/new?key=${encodeURIComponent(entry.key)}&verdict=${encodeURIComponent(review.verdict)}`;
        return { links: [{ label: "チケット", url }], message: "チケットの作成画面を用意しました" };
      },
    },
  ],
});
```

`mystudio.trim` の `columns: ["text"]` は、ID が `text` の列にのみ適用する指定です。本文列に別の ID を付けているプロジェクトでは、その ID に合わせて書き換えてください。

## 設定

`target` が `review` 以外のアクションは `actions` に、`review` のアクションは `review.targets` に設定します。

```json
"actions": ["mystudio.trim"],
"review": { "targets": [{ "use": "mystudio.openTicket", "options": { "baseUrl": "https://tracker.example.com" } }] }
```

- 設定の `actions` に含まれていないアクションは、プラグインで登録されていても実行できません。
- 表にアクションのボタンを表示するには、`kind: "actions"` の列を `columns` に追加し、その `actions` にアクション ID を指定します（`{ "id": "ops", "kind": "actions", "scope": "language", "actions": ["mystudio.trim"] }`）。
- `review.targets` に指定できるのは `target: "review"` のアクションのみです。
- 転載の挙動はローカル設定の `review.forwardOnPost` で制御します（[CONFIG.md の actions と review.targets](../CONFIG.md#actions-と-reviewtargets)）。

## 確かめ方

`cell` 対象のアクションは CLI の `run` コマンドで実行できます。サンプルプロジェクトのコピーにある `Assets/Text/system/ui.csv` の末尾へ、日本語の本文の前後に空白を含む行を追加します。

```csv
UI_PAD, 戻る ,Back...,返回,뒤로,
```

```sh
node apps/cli/dist/index.js run mystudio.trim --project <プロジェクト> --resources "**/ui.csv" --column text --languages ja --keys UI_PAD
node apps/cli/dist/index.js save --project <プロジェクト>
```

`--column` に列 ID、`--keys` に行キーを指定します。実行結果は順に次のとおりです。

```
Assets/Text/system/ui.csv text@ja: 反映 1
前後の空白を削除（mystudio.trim）: リソース 1 / 反映 1 / 失敗 0
本文の変更は未保存です。save で書き込んでください。
```

```
保存: リソース 1 / セル 1 / 競合 0
```

保存後、`UI_PAD, 戻る ,Back...` の行は `UI_PAD,戻る,Back...` に更新され、同じ行のほかの列は変化しませんでした。前後に空白がないセル（`--keys UI_OK`）では `when` が `false` を返し、`反映 0` で終了します。なお、`run` と `save` を実行するとプロジェクトフォルダに `.loc-studio/`（共有 DB）が作成されます。

`review` 対象のアクションは CLI の `run` からは実行できません。サービス層の `postReview` を `forward: true` で呼び出して確認しました（ローカル設定の `review.forwardOnPost` は既定値の `ask`）。同梱のレビュー列 `reviewStatus@ko` に対して判定 `back` を投稿すると、戻り値の `links` は `[{"label":"チケット","url":"https://tracker.example.com/new?key=UI_OK&verdict=back"}]` となり、投稿一覧にも同じリンクが保存されました。画面では投稿パネルに「レビュー先に転載する」チェックボックスが表示されます。転載に失敗しても投稿自体は成功扱いとなり、警告として報告されます。

## 参考になる実装

- 対象ごとの呼び出し処理は `packages/server/src/actions.ts`、レビューの転載処理は `packages/server/src/reviews.ts` に実装されています。
