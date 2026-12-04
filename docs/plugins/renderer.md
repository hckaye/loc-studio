# 独自描画を書く

独自描画は、セルの見せ方を、プラグインが持つブラウザ用の ES モジュールで差し替えます。モジュールはアプリのビルドに含めず、画面が実行時に読み込むので、置くだけで使えます。

コードを書かずに済む見せ方（リンク、進み具合の棒、色見本、札）は、列の `display` で選べます（[CONFIG.md の同梱の見せ方](../CONFIG.md#同梱の見せ方display)）。それで足りないときに独自描画を使います。

置き場所と読み込みの確かめ方は [PLUGINS.md の「作る手順」](../PLUGINS.md#作る手順)にあります。

## ほかの種類との違い

- モジュールはブラウザで動きます。Node の機能（`node:fs` など）は使えません。
- モジュールは JavaScript（`.js` / `.mjs`）で書きます。TypeScript は読み込めません。
- 配られるのは、モジュールのファイル 1 つだけです。モジュールの中で、ほかのファイルを import しません。
- プラグインは、フォルダ形式にします。理由は[フォルダ形式にする理由](#フォルダ形式にする理由)にあります。

## 登録する項目（CellRenderer）

プラグインの `renderers` に、次の形のオブジェクトを並べます。

| 項目 | 必須 | 意味 |
| --- | --- | --- |
| `id` | 必須 | 登録 ID。列の `renderer` に書く |
| `module` | 必須 | ブラウザ用のモジュールのファイル。プラグインのフォルダからの相対パス（単一ファイルのプラグインでは、そのファイルのあるフォルダからの相対パス） |

`module` の誤りは、次のように扱われます。

| `module` の値 | 結果 |
| --- | --- |
| 絶対パス、URL、プラグインのフォルダの外を指すパス | 読み込みエラー。そのプラグインは登録されない |
| 拡張子が `.js` / `.mjs` でないファイル、読めないファイル | プラグインは登録されるが、その独自描画は配られず、警告が出る |

## 効く列

列は、`renderer` に独自描画の `id` を書いて選びます。列の定義（`ColumnDef.renderer`）にも、設定の `columns` の要素にも書けます。`renderer` は `display` より優先します。

独自描画が効くのは、本文の列、`meta` 列（`type` が `string` / `number` / `{ enum }`）、計算列、生成列です。キー、レビュー列、チェックボックス（`type: "boolean"`）、アクション列には効きません。

本文の列に効かせると、本文の値は変えずに、見せ方だけを変えられます（タグを、実際の見た目にして出すなど。[下の例](#例-ルビのタグを実際のルビにして出す)）。本文の列では、次のようになります。

- 独自描画には、値を見せるだけです。`readOnly` は `true` で、`setValue` は渡しません（本文は、ダブルクリックで開く編集画面で変えます。編集欄には、元の本文がそのまま入ります）。
- 空の本文のセルは、独自描画を呼ばずに「（未翻訳）」と出します。
- 未保存、要確認、検証の問題の印は、独自描画の横に、これまでどおり出ます。
- 行の高さの表示が 1 / 3 / 5 行のときは、描いた中身を、その行数の高さで切ります。全行表示と、広げた行では、切りません。

## モジュールの形（CellRendererModule）

モジュールは、既定のエクスポートに、`render` を持つオブジェクトを書きます。

```js
export default {
  render(element, ctx) {
    // element に中身を描く
    return () => { /* 後片付け（任意） */ };
  },
};
```

- `render(element, ctx)` は、セルの要素 `element` に中身を描きます。値が変わるたびに呼ばれます。
- 後片付けが要るなら、関数を返します。返した関数は、次の描画の前と、セルが消えるときに呼ばれます。
- 表は行を仮想化していて、スクロールするとセルの要素が作り直されます。イベントの登録などは、後片付けで外します。外さないと、スクロールのたびに登録が増えます。

`ctx`（`CellRenderContext`）が持つものは次のとおりです。

| 項目 | 内容 |
| --- | --- |
| `value` | セルの値 |
| `error` | 計算列などのエラーの説明（あれば） |
| `column` | `{ id, label?, type?, options? }`。`options` は列の `options` |
| `language` | `{ id, label }`。言語ごとの列のときだけ |
| `entryKey`、`resourceId` | 行のキーとリソースの ID |
| `theme` | `"light"` か `"dark"` |
| `readOnly` | 値を変えられないとき `true` |
| `setValue(value)` | 値を保存する関数。本文の列、計算列、生成列、権限のない列、読み取り専用の列では `undefined` |
| `surface` | どこに描くか。`"cell"` は表のセル、`"dialog"` はセルを開いた画面（[下の節](#セルを開いた画面を描く)） |
| `row` | 同じ行のほかの値を読む窓口（`surface` が `"dialog"` のときだけ）。`row.get(列 ID, 言語 ID?)` で、列の値を読む。`row.cell(列 ID, 言語 ID?)` で、値に添えた情報（記法のトークン、検証の指摘、生成列の状態、説明）ごと読む。本文は、本文の列の ID で読む |
| `tokens` | 値を、プロジェクトの記法（`syntaxes`）で分けたトークンの並び（`{ start, end, kind, id? }`。`kind` は `text` / `placeholder` / `tag` / `control` / `term` など）。値が空でない文字列のときだけ付く。用語集を使う記法（同梱の `builtin.glossary`）を選んでいれば、用語の出てくる位置が `kind: "term"` で入る |

モジュールの読み込みや `render` が失敗すると、そのセルだけが既定の見せ方に戻り、失敗の印（`!`）が付きます。表とほかのセルはそのままです。

## 記法と用語の印を使う（tokens）

独自描画のモジュールはブラウザで動くので、サーバーの記法（`TextSyntax`）と用語集を、自分では読めません。そのため、独自描画を選んだ列のセルには、サーバーが値をプロジェクトの記法で分けた結果を添えて渡します（`ctx.tokens`）。タグに色を付ける、用語集の用語に下線を引く、といった描き方は、このトークンの位置（`start` と `end`。値の文字列の位置）を使います。

- 付くのは、列に `renderer` を選んでいて、値が空でない文字列のセルだけです（表の行、詳細、セルを開いた画面）。独自描画のない列のセルには付けません。
- 言語ごとの列では、その言語の用語で分けます（英語のセルには、用語集の英語の表記が `term` で入ります）。
- 値だけが同じでトークンが変わったとき（用語集を書き換えたとき）も、`render` を呼び直します。
- `ctx.tokens` がないとき（記法を 1 つも選んでいないプロジェクト、古い版）にも描けるように、なければ自分で分けるか、値をそのまま出します。

`sample_projects/label-json` の `loc-studio-plugins/labeljson/web/markup.js` が例です。ルビ（`{親文字|読み}`）を実際のルビに、タグを色つきの札に、用語集の用語を下線つきにして描きます。2026-12-03 に、Windows 11 で、このプロジェクトのコピーを、画面の本番ビルドと headless の Chrome で開き、日本語と、英語、韓国語の本文で、ルビ、タグ、用語の印が出ることを確かめました（`npm run check:browser` の「サンプルプロジェクト label-json」）。サービス層が添えるトークンは、`packages/server/src/label-json-sample.test.ts` で確かめています。

## セルを開いた画面を描く

独自描画は、表のセルのほかに、セルを開いた画面にも描けます。`ctx.surface` が `"dialog"` のときが、画面です。表のセルは狭く、行の高さで切られますが、画面では広い場所に全体を描けます。同じモジュールで、`ctx.surface` を見て描き分けられます。

画面に描くのは、次の 2 つの場合です。

| 場合 | 描く場所 |
| --- | --- |
| 列の `open` に `{ "renderer": "<id>" }` を書いた列のセルを開いた（ダブルクリック、Enter） | 画面の中身の全体。表のセルの見せ方（列の `renderer`）とは別に選べる |
| 列の `renderer` を選んだ列のセルを、見比べる画面（`open: "view"`、既定の動き、右クリックの「値を見比べる…」）で開いた | 見比べる画面の、値の欄 |
| 列の `open` に `{ "cards": [...] }` を書いた列のセルを開いた（[CONFIG.md のカードを並べた画面](../CONFIG.md#カードを並べた画面cards)） | カードの中身（カードの `renderer`、なければ、カードの列の `renderer`）。`ctx.value`、`ctx.tokens`、`ctx.language` は、そのカードのセルのもの |

画面では、`ctx.row.get(列 ID, 言語 ID?)` で、同じ行のほかの列と言語の値を読めます（表のセルでは `ctx.row` は `undefined`）。読めるのは、いまの利用者に見える列の値です。画面では、値は変えられません（`readOnly` は `true`）。

```js
// どこに描いているか（surface）と、値と、同じ行の日本語の本文を出す。
export default {
  render(el, ctx) {
    el.textContent = "[" + ctx.surface + "] " + String(ctx.value) + " / 原文: " + String(ctx.row ? ctx.row.get("text", "ja") : "なし");
  },
};
```

設定:

```json
{ "use": "mystudio.plain", "id": "plainCard", "open": { "renderer": "mystudio.card" } }
```

### 同じ行のセルを、添えた情報ごと読む（row.cell）

`ctx.row.cell(列 ID, 言語 ID?)` は、同じ行のセルを、次の形で返します。その列がない、いまの利用者に見えない、その言語にない列のときは `undefined` です。

| 項目 | 内容 |
| --- | --- |
| `value` | セルの値（キーの列は、行のキー） |
| `tokens` | 値を記法で分けたトークン（独自描画を選んだ列の、空でない文字列の値だけ） |
| `issues` | 検証の指摘（本文の列だけ）。`{ validatorId, code, message, severity, range? }` の配列 |
| `generated` | 生成列の状態。`"fresh"`（最新）、`"stale"`（入力が変わった。前の結果が残っている）、`"missing"`（まだ生成していない） |
| `comment` | 値に添えた説明（生成器が付けた判定の理由、レビューのコメントなど） |
| `error` | 計算列のエラーの説明 |

セルを開いた画面の全体を、プラグインが自分で描くとき（`open: { "renderer" }`）に、検証の結果や生成の状態を出すために使います。セルを並べて見せるだけなら、描画のコードを書かずに、設定の `open: { "cards" }` で足ります（カードの中身には、列の独自描画が使われます）。

`row.cell` が返す値は、画面のコンポーネントのテスト（`apps/web/components/cell-open.test.tsx`）で確かめました。本物のブラウザでは、確かめていません。


## 例: ルビのタグを、実際のルビにして出す

本文の `<ruby=よみ>漢字</ruby>` を、表のセルで、実際のルビにして出す独自描画です。本文の値は変えません。

`loc-studio-plugins/ruby/plugin.json`:

```json
{ "name": "mystudio-ruby", "version": "1.0.0", "apiVersion": 1, "main": "index.mjs" }
```

`loc-studio-plugins/ruby/index.mjs`:

```js
export default {
  renderers: [{ id: "mystudio.ruby", module: "ruby.js" }],
};
```

`loc-studio-plugins/ruby/ruby.js`:

```js
// <ruby=よみ>漢字</ruby> を、実際のルビにして出す。値（本文）は変えない。
export default {
  render(el, ctx) {
    el.replaceChildren();
    const text = String(ctx.value ?? "");
    let pos = 0;
    for (const m of text.matchAll(/<ruby=([^>]*)>(.*?)<\/ruby>/gs)) {
      if (m.index > pos) el.append(text.slice(pos, m.index));
      const ruby = document.createElement("ruby");
      const rt = document.createElement("rt");
      rt.textContent = m[1];
      ruby.append(m[2], rt);
      el.append(ruby);
      pos = m.index + m[0].length;
    }
    if (pos < text.length) el.append(text.slice(pos));
  },
};
```

設定（本文の列に、独自描画を選ぶ）:

```json
{ "use": "builtin.text", "id": "text", "renderer": "mystudio.ruby" }
```

要素は `document.createElement` で作り、文字は `textContent` や `append` で入れます。本文を `innerHTML` に入れないでください（本文に書かれたタグが、そのまま画面で動いてしまいます）。

2026-12-03 に、Windows 11 で、この `ruby.js` と、上の「セルを開いた画面を描く」のモジュールを、計算列と進捗の計算も登録するフォルダ形式のプラグインに入れて、一時のプロジェクトに置き、画面の本番ビルドを headless の Chrome で開いて確かめました（`npm run check:browser` の「行の高さ、セルを開いたときの動き、基にする列、本文の独自描画、進捗の計算」）。確かめたのは、本文のセルに `<ruby>` と `<rt>` の要素が出て、読みと漢字が入ること、タグのほかの文字（変数など）がそのまま並ぶこと、空の本文は「（未翻訳）」のままであること、列の `open` に `{ renderer }` を書いた列のセルを開くと、画面に `[dialog] 決定 / 原文: <ruby=けってい>決定</ruby>` と出ること（`surface` が `"dialog"` で、`ctx.row.get("text", "ja")` で同じ行の本文を読める）です。見比べる画面の値の欄を列の独自描画で描くことは、コンポーネントのテスト（`apps/web/components/cell-open.test.tsx`）で確かめました（本物のブラウザでは確かめていません）。

## 例: 星で見せて、クリックで変える

優先度（0〜5）を星で見せて、星をクリックすると値を変えられる列です。値は共有 DB（`builtin.db`）に置き、見せ方だけを差し替えます。

```
loc-studio-plugins/
  stars/
    index.ts
    web/
      stars.mjs
```

`loc-studio-plugins/stars/index.ts`:

```ts
import { definePlugin } from "@loc-studio/sdk";

// 優先度（0〜5）を星で見せて、クリックで変えられる列。
// 値は共有 DB に置き（builtin.db）、見せ方だけをブラウザ用のモジュール（web/stars.mjs）で差し替える。
export default definePlugin({
  name: "mystudio-stars",
  version: "1.0.0",
  renderers: [{ id: "mystudio.stars", module: "web/stars.mjs" }],
  columns: [
    {
      id: "mystudio.priority",
      kind: "meta",
      scope: "entry",
      label: "優先度",
      type: "number",
      source: "builtin.db",
      renderer: "mystudio.stars",
      options: { max: 5 },
    },
  ],
});
```

`loc-studio-plugins/stars/web/stars.mjs`:

```js
// ブラウザで動くモジュール。Node の機能は使えない。import もしない（このファイルだけが配られる）。
export default {
  render(el, ctx) {
    const max = Number(ctx.column.options?.max ?? 5);
    const value = Math.max(0, Math.min(max, Number(ctx.value) || 0));
    const stars = [];
    for (let i = 1; i <= max; i++) {
      const star = document.createElement("span");
      star.textContent = i <= value ? "★" : "☆";
      star.style.color = ctx.theme === "dark" ? "#f5c451" : "#8a5300";
      if (ctx.setValue) {
        star.style.cursor = "pointer";
        star.title = `${i} にする`;
        star.dataset.value = String(i);
      }
      stars.push(star);
    }
    el.replaceChildren(...stars);
    if (!ctx.setValue) return;
    // 同じ星をもう一度押すと 0 に戻す。
    const onClick = (e) => {
      const v = Number(e.target?.dataset?.value);
      if (!v) return;
      e.stopPropagation();
      void ctx.setValue(v === value ? 0 : v);
    };
    el.addEventListener("click", onClick);
    // 次の描画の前と、セルが消えるときに呼ばれる。
    return () => el.removeEventListener("click", onClick);
  },
};
```

設定（`columns` に足す）:

```json
{ "use": "mystudio.priority", "id": "priority" }
```

## 確かめ方

CLI では、登録されたことを `plugins` で確かめます。表示は画面で確かめます。

```sh
node apps/cli/dist/index.js plugins --project <プロジェクト>
```

```
  renderer:
    mystudio.stars  <- mystudio-stars [project]
```

画面のローカルモードでは、プラグインを信頼したあとに、独自描画が読み込まれます。モジュールを書き換えたら、もう一度信頼して、「プラグイン」のダイアログの「プラグインを再読み込み」を押します。

確かめた結果は次のとおりです。

- サンプルプロジェクトのコピーに上の `stars` フォルダを置き、設定に列を足して、画面の本番ビルドのサーバー（ローカルモード）を起動しました。信頼する前の `info().renderers` は空で、`trustPlugins` のあとに `mystudio.stars` とハッシュが出ました。
- `GET /api/renderer/mystudio.stars?project=…&h=…` は、200、`text/javascript; charset=utf-8`、`Cache-Control: private, max-age=31536000, immutable` でした。
- 返ったモジュールを jsdom で import して `render` を呼ぶと、値のないセルは `☆☆☆☆☆` になり、3 つ目の星のクリックで `setValue(3)` が呼ばれました。`readOnly: true`（`setValue` なし）では `★★★☆☆` と描かれ、クリックできませんでした。
- サービス層の `setCell` で `priority` に `3` を保存し、`rows` を読み直すと、値は `3` でした。
- 本番ビルドを headless の Chrome で開き、`priority` が 2 の行に `★★☆☆☆`、値のない行に `☆☆☆☆☆` が表示されることを確かめました。ブラウザでのクリックは確かめていません。

## フォルダ形式にする理由

モジュールをフォルダ形式のプラグインの中に置くのには、2 つの理由があります。

- プラグインフォルダの直下に置いた `.js` / `.mjs` は、それ自体がプラグインとして読み込まれます。
- 画面のローカルモードの信頼のハッシュは、フォルダ形式ならフォルダの中の全ファイルから作るので、モジュールを書き換えると確認し直しになります。単一ファイルのプラグインでは、ハッシュに入るのは、プラグインのファイルと、そこから相対 import でたどれるファイルだけです。独自描画のモジュールはプラグインのファイルが import しないので、書き換えても確認が出ません。

## モジュールが配られる仕組み

画面は、信頼された（Web モードでは読み込んだ）プラグインの独自描画の一覧を、`info().renderers`（`id`、`pluginName`、モジュールの SHA-256 の `hash`）で受け取り、`GET /api/renderer/<id>?project=…&h=<hash>` を `import()` します。

- サーバーは、登録されたモジュールのファイルだけを返します。シンボリックリンクでプラグインのフォルダの外を指すものは返しません。
- `h` がいまのハッシュと同じなら、ブラウザに長くキャッシュさせます。モジュールを書き換えるとハッシュが変わるので、画面がプロジェクトの情報を読み直したとき（開き直したとき、プラグインを再読み込みしたとき）に、新しいモジュールを読み込みます。

## ブラウザの制限（CSP）

モジュールは画面と同じページで動くので、画面の CSP（[WEB-MODE.md の 10.1](../WEB-MODE.md#101-http-の口appswebappapi)）の制限を受けます。headless の Chrome で、別のオリジン（ポートの違う `127.0.0.1`）のサーバーに向けて試すモジュールを動かしたところ、次のようになりました。

| モジュールがしたこと | 結果 |
| --- | --- |
| 別のオリジンへの `fetch`、`WebSocket` | CSP の `connect-src 'self'` で断られた |
| 同じオリジンへの `fetch`（`/api/session`） | 通った |
| 別のオリジンの画像（`<img>`） | CSP の `img-src` で断られた |
| `data:` の画像 | 表示された |
| `eval`、`new Function` | 断られた |
| 要素の `style` の変更、`<style>` 要素の追加 | 効いた |
| 別のオリジンのモジュールの `import()`、`<script src>` の追加 | 読み込まれて実行された |
| 中身を書いた `<script>` 要素の追加 | 実行された |

最後の 2 行は、CSP の `'strict-dynamic'` が、信頼されたスクリプト（画面と、画面が読み込んだ独自描画のモジュール）が足したスクリプトを許すためです。CSP は、独自描画のモジュールが別のスクリプトを読み込むことを止めません。独自描画のモジュールは、信頼したプラグインのコードとして扱ってください。フォントは、CSP で同じオリジンと `data:` だけが許されています（試していません）。

リンクを出すときは、`ctx.value` などをそのまま `href` に入れないでください。画面自身は、プラグインから来たリンク（`display: "link"`、レビューのリンク、アクションの結果）を、`http` と `https` の URL のときだけクリックできるようにしています。
