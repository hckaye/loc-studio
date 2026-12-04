# 用語ソースを書く

用語ソースは、リソース（ツリーとフォーマットで読み込む行）とは別の場所から用語を読み込んで返します。外部の用語管理サービスの API や、表で扱っていない形式のファイルを用語集として使う場合に実装します。返した用語は、リソースの用語と合わせて 1 つの用語集になり、色分け、機械翻訳、`glossary` の API で使われます（[GLOSSARY.md](../GLOSSARY.md)）。

用語をリソースの行として管理する（表で編集する）場合、用語ソースは不要です。用語集のリソースか、用語の印で対応できます（[GLOSSARY.md の用語の置き場所](../GLOSSARY.md#用語の置き場所)）。ツリー外の CSV / TSV を読み込むだけであれば、同梱の `builtin.csvGlossary` が使えます。

配置場所や読み込みの確認手順は [PLUGINS.md の「作る手順」](../PLUGINS.md#作る手順)を参照してください。

## 実装する項目（GlossaryProvider）

| 項目 | 必須 | 型 | 意味 |
| --- | --- | --- | --- |
| `id` | 必須 | `string` | 登録 ID。設定の `glossaries[].use` に指定する |
| `terms(ctx)` | 必須 | `(ctx) => Promise<GlossaryEntry[]>` | 用語の一覧を返す |
| `cacheSeconds` | 任意 | `number`（0 以上） | 結果をキャッシュする秒数。既定は 300。0 にすると、用語集が必要になるたびに呼ばれる |

`ctx`（`GlossaryProviderContext`）は次のとおりです。

| 項目 | 内容 |
| --- | --- |
| `projectRoot` | プロジェクトフォルダの絶対パス |
| `options` | 設定の `glossaries[].options` に指定した値 |
| `languages` | プロジェクトの言語の定義 |
| `host` | ホストの機能。API は `host.fetch` で呼び、トークンは `host.secrets.get(...)` で読む（[host.md](host.md)） |

返す値（`GlossaryEntry`）は `{ key, text }` の形です。`key` は用語ソース内で一意の ID、`text` は言語 ID から表記への対応です。

## 返した値の扱い

- プロジェクトにない言語の表記と、空の表記（前後の空白を除くと空になるもの）は破棄されます。
- `key` が空の用語、既出の `key` と重複する用語、表記が 1 つも残らない用語は破棄され、破棄した件数が警告に表示されます。
- 用語集の中では、用語ソースの用語は `source`（用語ソースの ID）と `key` を持ちます（リソースの用語は `resourceId` と行のキーを持ちます）。並び順は、リソースの用語のあとに、設定の `glossaries` の順で続きます。
- 本文中で同じ表記の用語が見つかった場合は、先に並んでいる用語が選ばれます。リソースの用語と同じ表記の場合は、リソースの用語が選ばれます。

## 失敗したとき

- `terms` が例外を投げるか、配列でない値を返すと、理由が警告に表示されます。以前に読み込めた結果があればそれを使い、なければその用語ソースの用語を除いて用語集を作成します。プロジェクトは開けて、ほかの用語も使えます。
- 警告は、画面の「警告とエラー」と、サービス層の `info().warnings` で確認できます。CLI では標準エラー出力に出力されます。

## 結果を覚えておく時間

- サービス層（画面と、サービス層を通すコマンド）は、結果を `cacheSeconds` の間キャッシュします。プラグインや設定を再読み込みすると、キャッシュした結果は破棄されます。
- CLI の `validate`（サービス層を通さないコマンド）は、実行のたびに 1 回呼びます。
- 用語集が同時に必要になった場合でも、用語ソースは 1 回だけ呼ばれます。

## 例（用語管理サービスの API から読む）

API が `[{ "id": "...", "forms": { "<言語 ID>": "<表記>" } }, ...]` を返す場合の例です。

`loc-studio-plugins/term-api.ts`:

```ts
import { definePlugin } from "@loc-studio/sdk";
import type { GlossaryEntry } from "@loc-studio/sdk";

// 用語管理サービスの API から用語を読む用語ソース。
// API は [{ "id": "...", "forms": { "<言語 ID>": "<表記>" } }, ...] を返すものとする。
export default definePlugin({
  name: "mystudio-term-api",
  secrets: [{ name: "mystudio.termApiToken", label: "用語 API のトークン" }],
  glossaries: [
    {
      id: "mystudio.termApi",
      cacheSeconds: 600, // 10 分に 1 回まで API を呼ぶ
      async terms(ctx) {
        const url = String(ctx.options.url ?? "");
        if (url === "") throw new Error("options.url に、用語 API の URL を書いてください。");
        const token = ctx.host.secrets.get("mystudio.termApiToken");
        const res = await ctx.host.fetch(url, { headers: token ? { authorization: `Bearer ${token}` } : {} });
        if (!res.ok) throw new Error(`用語 API が ${res.status} を返しました`);
        const items = (await res.json()) as { id: string; forms: Record<string, string> }[];
        return items.map((item): GlossaryEntry => ({ key: item.id, text: item.forms }));
      },
    },
  ],
});
```

## 設定

`loc-studio.project.json` の `glossaries` に追加します。`options` は `ctx.options` として渡されます。

```json
"glossaries": [
  { "use": "mystudio.termApi", "options": { "url": "https://terms.example.internal/v1/terms" } }
]
```

- `glossaries` は、コードを実行し、外部に接続することもある設定です。画面のローカルモードでは設定ファイルの信頼の確認の対象になり、Web モードではサーバーの管理者だけが変更できます。
- 登録されていない ID を指定すると、プロジェクトは開けますが、「設定の glossaries[0] にある glossary "…" は登録されていません」という警告が出ます。
- 設定画面では、「その他の項目（JSON）」の「用語ソース」で編集できます。

## 確かめ方

サンプルプロジェクトのコピーに上の例を配置し、ローカルで起動した API（`Bearer dev-token` のときだけ 2 語を返すもの）を `options.url` に指定して、`glossary` を実行しました。トークンは環境変数 `LOC_STUDIO_SECRET_MYSTUDIO_TERMAPITOKEN` で渡しています。

```sh
node apps/cli/dist/index.js glossary --project <プロジェクト>
```

```
用語: 4 件
  TERM_HERB  ja: 薬草  JaEnglish: herb  zh-Hans: 药草  ko: 약초  （Assets/Glossary/terms.csv）
  TERM_CLINIC  ja: 診療所  JaEnglish: clinic  zh-Hans: 诊所  ko: 진료소  （Assets/Glossary/terms.csv）
  API_FOREST  ja: 森  JaEnglish: forest  （用語ソース mystudio.termApi）
  API_KING  ja: 国王  JaEnglish: King  （用語ソース mystudio.termApi）
```

トークンを渡さずに実行すると、API が 401 を返し、標準エラー出力に次の警告が出力されて、用語ソースの用語を含まない一覧になりました。

```
用語ソース "mystudio.termApi" の terms が失敗しました: 用語 API が 401 を返しました（この用語ソースの用語は使いません）
```

`plugins` の「登録された実装」には、`glossary:` の下に `mystudio.termApi  <- mystudio-term-api [project]` と表示されます。実際の外部サービスに対する動作は確認していません。

## 参考になる実装

- `packages/builtin/src/csv-glossary.ts`: 同梱の `builtin.csvGlossary`（ツリー外の CSV / TSV を読み込む）
- 結果のキャッシュ処理と失敗の扱い: `packages/server/src/context.ts` の `providerTerms`、返した値の正規化: `packages/core/src/glossary.ts` の `termsFromProvider`
