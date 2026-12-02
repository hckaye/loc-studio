# 用語ソースを書く

用語ソースは、リソース（ツリーとフォーマットで読む行）とは別の場所から、用語を読んで返します。外部の用語管理サービスの API や、表で扱っていない形式のファイルを、用語集として使うときに書きます。返した用語は、リソースの用語と合わせて 1 つの用語集になり、色分け、機械翻訳、`glossary` の API で使われます（[GLOSSARY.md](../GLOSSARY.md)）。

用語をリソースの行として管理する（表で編集する）なら、用語ソースは要りません。用語集のリソースか、用語の印で足ります（[GLOSSARY.md の用語の置き場所](../GLOSSARY.md#用語の置き場所)）。ツリーの外の CSV / TSV を読むだけなら、同梱の `builtin.csvGlossary` が使えます。

置き場所と読み込みの確かめ方は [PLUGINS.md の「作る手順」](../PLUGINS.md#作る手順)にあります。

## 実装する項目（GlossaryProvider）

| 項目 | 必須 | 型 | 意味 |
| --- | --- | --- | --- |
| `id` | 必須 | `string` | 登録 ID。設定の `glossaries[].use` に書く |
| `terms(ctx)` | 必須 | `(ctx) => Promise<GlossaryEntry[]>` | 用語の一覧を返す |
| `cacheSeconds` | 任意 | `number`（0 以上） | 結果を覚えておく秒数。既定は 300。0 で、用語集が要るたびに呼ぶ |

`ctx`（`GlossaryProviderContext`）は次のとおりです。

| 項目 | 内容 |
| --- | --- |
| `projectRoot` | プロジェクトのフォルダの絶対パス |
| `options` | 設定の `glossaries[].options` に書いた値 |
| `languages` | プロジェクトの言語の定義 |
| `host` | ホストの機能。API は `host.fetch` で呼び、トークンは `host.secrets.get(...)` で読む（[host.md](host.md)） |

返す値（`GlossaryEntry`）は `{ key, text }` です。`key` は用語ソースの中で一意の ID、`text` は言語 ID から表記への対応です。

## 返した値の扱い

- プロジェクトにない言語の表記と、空の表記（前後の空白を除いて空）は捨てます。
- `key` が空か、前に出てきた `key` と同じ用語、表記が 1 つも残らない用語は捨てて、捨てた数を警告に出します。
- 用語集の中では、用語ソースの用語は `source`（用語ソースの ID）と `key` を持ちます（リソースの用語は `resourceId` と行のキー）。並びは、リソースの用語のあとに、設定の `glossaries` の順です。
- 本文の中で同じ表記の用語が見つかったときは、先に並んだ用語を選びます。リソースの用語と同じ表記なら、リソースの用語が選ばれます。

## 失敗したとき

- `terms` が例外を投げるか、配列でない値を返すと、警告に理由を出します。前に読めた結果があればそれを使い、なければその用語ソースの用語なしで用語集を作ります。プロジェクトは開き、ほかの用語は使えます。
- 警告は、画面の「警告とエラー」と、サービス層の `info().warnings` に出ます。コマンドラインでは標準エラー出力に出ます。

## 結果を覚えておく時間

- サービス層（画面と、サービス層を通すコマンド）は、結果を `cacheSeconds` のあいだ覚えておきます。プラグインの再読み込みや設定の読み直しをすると、覚えていた結果を捨てます。
- コマンドラインの `validate`（サービス層を通さないコマンド）は、実行のたびに 1 回呼びます。
- 同時に用語集が要っても、用語ソースは 1 回だけ呼びます。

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

`loc-studio.project.json` の `glossaries` に足します。`options` は `ctx.options` として渡ります。

```json
"glossaries": [
  { "use": "mystudio.termApi", "options": { "url": "https://terms.example.internal/v1/terms" } }
]
```

- `glossaries` は、コードを動かし、外部につなぐこともある設定です。画面のローカルモードでは設定ファイルの信頼の確認の対象で、Web モードではサーバーの管理者だけが変えられます。
- 登録されていない ID を書くと、プロジェクトは開き、「設定の glossaries[0] にある glossary "…" は登録されていません」の警告が出ます。
- 設定の画面では、「そのほかの項目（JSON）」の「用語ソース」で編集できます。

## 確かめ方

サンプルプロジェクトの写しに上の例を置き、手元に立てた API（`Bearer dev-token` のときだけ 2 語を返すもの）を `options.url` に書いて、`glossary` を実行しました。トークンは環境変数 `LOC_STUDIO_SECRET_MYSTUDIO_TERMAPITOKEN` で渡しています。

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

トークンを渡さずに実行すると、API が 401 を返し、標準エラー出力に次の警告が出て、用語ソースの用語のない一覧になりました。

```
用語ソース "mystudio.termApi" の terms が失敗しました: 用語 API が 401 を返しました（この用語ソースの用語は使いません）
```

`plugins` の「登録された実装」には、`glossary:` の下に `mystudio.termApi  <- mystudio-term-api [project]` と出ます。実際の外部サービスに対する動作は、確かめていません。

## 参考になる実装

- `packages/builtin/src/csv-glossary.ts`: 同梱の `builtin.csvGlossary`（ツリーの外の CSV / TSV を読む）
- 結果を覚えておく処理と、失敗の扱い: `packages/server/src/context.ts` の `providerTerms`、返した値の整え方: `packages/core/src/glossary.ts` の `termsFromProvider`
