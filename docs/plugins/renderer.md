# 独自描画を書く

独自描画は、セルの表示を、プラグインが持つブラウザ用の ES モジュールで差し替える仕組みです。モジュールはアプリのビルドに含めず、画面が実行時に読み込むため、配置するだけで使えます。

コードを書かずに済む表示形式（リンク、進捗バー、色見本、タグ）は、列の `display` で選べます（[CONFIG.md の同梱の見せ方](../CONFIG.md#同梱の見せ方display)）。それで足りない場合に独自描画を使います。

配置場所や読み込みの確認手順は [PLUGINS.md の「作る手順」](../PLUGINS.md#作る手順)を参照してください。

## ほかの種類との違い

- モジュールはブラウザで動作します。Node の機能（`node:fs` など）は使えません。
- モジュールは JavaScript（`.js` / `.mjs`）で書きます。TypeScript は読み込めません。
- 配信されるのは、モジュールのファイル 1 つだけです。モジュール内では、ほかのファイルを import しません。
- プラグインはフォルダ形式にします。理由は[フォルダ形式にする理由](#フォルダ形式にする理由)で説明します。

## 登録する項目（CellRenderer）

プラグインの `renderers` に、次の形のオブジェクトを並べます。

| 項目 | 必須 | 意味 |
| --- | --- | --- |
| `id` | 必須 | 登録 ID。列の `renderer` に指定する |
| `module` | 必須 | ブラウザ用モジュールのファイル。プラグインフォルダからの相対パス（単一ファイルのプラグインでは、そのファイルがあるフォルダからの相対パス） |

`module` の指定に誤りがある場合は、次のように扱われます。

| `module` の値 | 結果 |
| --- | --- |
| 絶対パス、URL、プラグインフォルダの外を指すパス | 読み込みエラー。そのプラグインは登録されない |
| 拡張子が `.js` / `.mjs` でないファイル、読み込めないファイル | プラグインは登録されるが、その独自描画は配信されず、警告が出る |

## 効く列

列で独自描画を使うには、`renderer` に独自描画の `id` を指定します。列の定義（`ColumnDef.renderer`）にも、設定の `columns` の要素にも指定できます。`renderer` は `display` より優先されます。

独自描画を適用できるのは、本文の列、`meta` 列（`type` が `string` / `number` / `{ enum }`）、計算列、生成列です。キー、レビュー列、チェックボックス（`type: "boolean"`）、アクション列には適用されません。

本文の列に適用すると、本文の値は変えずに表示だけを変えられます（タグを実際の見た目で表示するなど。[下の例](#例-ルビのタグを実際のルビにして出す)）。本文の列では、次のように動作します。

- 独自描画は値を表示するだけです。`readOnly` は `true` になり、`setValue` は渡されません（本文は、ダブルクリックで開く編集画面で変更します。編集欄には元の本文がそのまま入ります）。
- 本文が空のセルでは、独自描画を呼ばずに「（未翻訳）」と表示します。
- 未保存、要確認、検証の問題の印は、これまでどおり独自描画の横に表示されます。
- 行の高さの表示が 1 / 3 / 5 行の場合は、描画した内容をその行数の高さで切り詰めます。全行表示の場合と、展開した行では切り詰めません。

## モジュールの形（CellRendererModule）

モジュールでは、`render` を持つオブジェクトを既定のエクスポートにします。

```js
export default {
  render(element, ctx) {
    // element に中身を描く
    return () => { /* 後片付け（任意） */ };
  },
};
```

- `render(element, ctx)` は、セルの要素 `element` に内容を描画します。値が変わるたびに呼ばれます。
- 後片付けが必要な場合は、関数を返します。返した関数は、次の描画の前と、セルが破棄されるときに呼ばれます。
- 表は行を仮想化しているため、スクロールするとセルの要素が作り直されます。イベントの登録などは後片付けで解除します。解除しないと、スクロールのたびに登録が増えていきます。

`ctx`（`CellRenderContext`）の内容は次のとおりです。

| 項目 | 内容 |
| --- | --- |
| `value` | セルの値 |
| `error` | 計算列などのエラーの説明（ある場合） |
| `column` | `{ id, label?, type?, options? }`。`options` は列の `options` |
| `language` | `{ id, label }`。言語ごとの列の場合だけ |
| `entryKey`、`resourceId` | 行のキーとリソースの ID |
| `theme` | `"light"` または `"dark"` |
| `readOnly` | 値を変更できない場合は `true` |
| `setValue(value)` | 値を保存する関数。本文の列、計算列、生成列、権限のない列、読み取り専用の列では `undefined` |
| `surface` | 描画先。`"cell"` は表のセル、`"dialog"` はセルを開いた画面（[下の節](#セルを開いた画面を描く)） |
| `row` | 同じ行のほかの値を読むためのオブジェクト（`surface` が `"dialog"` の場合だけ）。`row.get(列 ID, 言語 ID?)` で列の値を読む。`row.cell(列 ID, 言語 ID?)` で、値に付随する情報（記法のトークン、検証の指摘、生成列の状態、説明）も含めて読む。本文は、本文の列の ID で読む |
| `tokens` | 値をプロジェクトの記法（`syntaxes`）で分割したトークンの並び（`{ start, end, kind, id? }`。`kind` は `text` / `placeholder` / `tag` / `control` / `term` など）。値が空でない文字列の場合だけ付く。用語集を使う記法（同梱の `builtin.glossary`）を選んでいれば、用語の出現位置が `kind: "term"` で入る |

モジュールの読み込みや `render` が失敗すると、そのセルだけが既定の表示に戻り、失敗を示す印（`!`）が付きます。表とほかのセルには影響しません。

## 記法と用語の印を使う（tokens）

独自描画のモジュールはブラウザで動作するため、サーバー側の記法（`TextSyntax`）と用語集を自分では読めません。そのため、独自描画を選んだ列のセルには、サーバーが値をプロジェクトの記法で分割した結果を添えて渡します（`ctx.tokens`）。タグに色を付ける、用語集の用語に下線を引く、といった描画には、このトークンの位置（`start` と `end`。値の文字列内の位置）を使います。

- トークンが付くのは、列に `renderer` を選んでいて、値が空でない文字列のセルだけです（表の行、詳細、セルを開いた画面）。独自描画のない列のセルには付きません。
- 言語ごとの列では、その言語の用語で分割します（英語のセルには、用語集の英語の表記が `term` として入ります）。
- 値が同じままトークンだけが変わった場合（用語集を書き換えた場合）も、`render` を呼び直します。
- `ctx.tokens` がない場合（記法を 1 つも選んでいないプロジェクト、古いバージョン）でも描画できるように、ないときは自分で分割するか、値をそのまま表示します。

`sample_projects/label-json` の `loc-studio-plugins/labeljson/web/markup.js` が例です。ルビ（`{親文字|読み}`）を実際のルビとして、タグを色付きのバッジとして、用語集の用語を下線付きで描画します。2026-12-03 に Windows 11 で、このプロジェクトのコピーを画面の本番ビルドと headless の Chrome で開き、日本語、英語、韓国語の本文で、ルビ、タグ、用語の印が表示されることを確認しました（`npm run check:browser` の「サンプルプロジェクト label-json」）。サービス層が添えるトークンは `packages/server/src/label-json-sample.test.ts` で確認しています。

## セルを開いた画面を描く

独自描画は、表のセルのほかに、セルを開いた画面にも描画できます。`ctx.surface` が `"dialog"` の場合が、セルを開いた画面です。表のセルは狭く、行の高さで切り詰められますが、セルを開いた画面では広い領域に全体を描画できます。同じモジュールで、`ctx.surface` を見て描き分けられます。

セルを開いた画面に描画するのは、次の 3 つの場合です。

| 場合 | 描く場所 |
| --- | --- |
| 列の `open` に `{ "renderer": "<id>" }` を指定した列のセルを開いた（ダブルクリック、Enter） | 画面の内容全体。表のセルの表示（列の `renderer`）とは別に選べる |
| 列の `renderer` を選んだ列のセルを、見比べる画面（`open: "view"`、既定の動き、右クリックの「値を比較…」）で開いた | 見比べる画面の値の欄 |
| 列の `open` に `{ "cards": [...] }` を指定した列のセルを開いた（[CONFIG.md のカードを並べた画面](../CONFIG.md#カードを並べた画面cards)） | カードの内容（カードの `renderer`。なければカードの列の `renderer`）。`ctx.value`、`ctx.tokens`、`ctx.language` は、そのカードのセルのもの |

セルを開いた画面では、`ctx.row.get(列 ID, 言語 ID?)` で、同じ行のほかの列と言語の値を読めます（表のセルでは `ctx.row` は `undefined` です）。読めるのは、現在の利用者に見える列の値です。この画面では値を変更できません（`readOnly` は `true` です）。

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

`ctx.row.cell(列 ID, 言語 ID?)` は、同じ行のセルを次の形で返します。その列が存在しない場合、現在の利用者に見えない場合、その言語にない列の場合は `undefined` を返します。

| 項目 | 内容 |
| --- | --- |
| `value` | セルの値（キーの列では行のキー） |
| `tokens` | 値を記法で分割したトークン（独自描画を選んだ列の、空でない文字列の値だけ） |
| `issues` | 検証の指摘（本文の列だけ）。`{ validatorId, code, message, severity, range? }` の配列 |
| `generated` | 生成列の状態。`"fresh"`（最新）、`"stale"`（入力が変更された。前の結果が残っている）、`"missing"`（未生成） |
| `comment` | 値に添えた説明（生成器が付けた判定の理由、レビューのコメントなど） |
| `error` | 計算列のエラーの説明 |

セルを開いた画面全体をプラグインが自分で描画する場合（`open: { "renderer" }`）に、検証結果や生成の状態を表示するために使います。セルを並べて表示するだけなら、描画のコードを書かなくても、設定の `open: { "cards" }` で対応できます（カードの内容には列の独自描画が使われます）。

`row.cell` が返す値は、画面のコンポーネントのテスト（`apps/web/components/cell-open.test.tsx`）で確認しました。実際のブラウザでは確認していません。


## 例: ルビのタグを、実際のルビにして出す

本文の `<ruby=よみ>漢字</ruby>` を、表のセルで実際のルビとして表示する独自描画です。本文の値は変更しません。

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

設定（本文の列に独自描画を指定する）:

```json
{ "use": "builtin.text", "id": "text", "renderer": "mystudio.ruby" }
```

要素は `document.createElement` で作成し、文字は `textContent` や `append` で入れます。本文を `innerHTML` に入れないでください（本文に書かれたタグが、そのまま画面上で動作してしまいます）。

2026-12-03 に Windows 11 で、この `ruby.js` と、上の「セルを開いた画面を描く」のモジュールを、計算列と進捗の計算も登録するフォルダ形式のプラグインに入れて一時プロジェクトに配置し、画面の本番ビルドを headless の Chrome で開いて確認しました（`npm run check:browser` の「行の高さ、セルを開いたときの動き、基にする列、本文の独自描画、進捗の計算」）。確認したのは、本文のセルに `<ruby>` と `<rt>` の要素が出力されて読みと漢字が入ること、タグ以外の文字（変数など）がそのまま並ぶこと、空の本文は「（未翻訳）」のままであること、列の `open` に `{ renderer }` を指定した列のセルを開くと画面に `[dialog] 決定 / 原文: <ruby=けってい>決定</ruby>` と表示されること（`surface` が `"dialog"` で、`ctx.row.get("text", "ja")` で同じ行の本文を読める）です。見比べる画面の値の欄を列の独自描画で描画することは、コンポーネントのテスト（`apps/web/components/cell-open.test.tsx`）で確認しました（実際のブラウザでは確認していません）。

## 例: 星で見せて、クリックで変える

優先度（0〜5）を星で表示し、星をクリックすると値を変更できる列です。値は共有 DB（`builtin.db`）に保存し、表示だけを差し替えます。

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

設定（`columns` に追加する）:

```json
{ "use": "mystudio.priority", "id": "priority" }
```

## 確かめ方

CLI では、登録されたことを `plugins` で確認します。表示は画面で確認します。

```sh
node apps/cli/dist/index.js plugins --project <プロジェクト>
```

```
  renderer:
    mystudio.stars  <- mystudio-stars [project]
```

画面のローカルモードでは、プラグインを信頼したあとに独自描画が読み込まれます。モジュールを書き換えたら、もう一度信頼して、「プラグイン」ダイアログの「プラグインを再読み込み」を押します。

確認した結果は次のとおりです。

- サンプルプロジェクトのコピーに上の `stars` フォルダを配置し、設定に列を追加して、画面の本番ビルドのサーバー（ローカルモード）を起動しました。信頼する前の `info().renderers` は空で、`trustPlugins` のあとには `mystudio.stars` とハッシュが返りました。
- `GET /api/renderer/mystudio.stars?project=…&h=…` の応答は、200、`text/javascript; charset=utf-8`、`Cache-Control: private, max-age=31536000, immutable` でした。
- 返されたモジュールを jsdom で import して `render` を呼ぶと、値のないセルは `☆☆☆☆☆` になり、3 つ目の星をクリックすると `setValue(3)` が呼ばれました。`readOnly: true`（`setValue` なし）では `★★★☆☆` と描画され、クリックできませんでした。
- サービス層の `setCell` で `priority` に `3` を保存して `rows` を読み直すと、値は `3` でした。
- 本番ビルドを headless の Chrome で開き、`priority` が 2 の行に `★★☆☆☆`、値のない行に `☆☆☆☆☆` が表示されることを確認しました。ブラウザでのクリックは確認していません。

## フォルダ形式にする理由

モジュールをフォルダ形式のプラグインの中に置く理由は 2 つあります。

- プラグインフォルダの直下に置いた `.js` / `.mjs` は、それ自体がプラグインとして読み込まれます。
- 画面のローカルモードで使う信頼のハッシュは、フォルダ形式ではフォルダ内の全ファイルから計算するため、モジュールを書き換えると再確認が必要になります。単一ファイルのプラグインでは、ハッシュの対象になるのは、プラグインのファイルと、そこから相対 import でたどれるファイルだけです。独自描画のモジュールはプラグインのファイルから import されないため、書き換えても確認が表示されません。

## モジュールが配られる仕組み

画面は、信頼された（Web モードでは読み込まれた）プラグインの独自描画の一覧を `info().renderers`（`id`、`pluginName`、モジュールの SHA-256 の `hash`）で受け取り、`GET /api/renderer/<id>?project=…&h=<hash>` を `import()` します。

- サーバーは、登録されたモジュールのファイルだけを返します。シンボリックリンクでプラグインフォルダの外を指すものは返しません。
- `h` が現在のハッシュと一致すれば、ブラウザに長期間キャッシュさせます。モジュールを書き換えるとハッシュが変わるため、画面がプロジェクトの情報を読み直したとき（開き直したとき、プラグインを再読み込みしたとき）に新しいモジュールを読み込みます。

## ブラウザの制限（CSP）

モジュールは画面と同じページで動作するため、画面の CSP（[WEB-MODE.md の 10.1](../WEB-MODE.md#101-http-の口appswebappapi)）の制限を受けます。headless の Chrome で、別のオリジン（ポートが異なる `127.0.0.1`）のサーバーを相手に試験用のモジュールを動かしたところ、次の結果になりました。

| モジュールがしたこと | 結果 |
| --- | --- |
| 別のオリジンへの `fetch`、`WebSocket` | CSP の `connect-src 'self'` で拒否された |
| 同じオリジンへの `fetch`（`/api/session`） | 成功した |
| 別のオリジンの画像（`<img>`） | CSP の `img-src` で拒否された |
| `data:` の画像 | 表示された |
| `eval`、`new Function` | 拒否された |
| 要素の `style` の変更、`<style>` 要素の追加 | 反映された |
| 別のオリジンのモジュールの `import()`、`<script src>` の追加 | 読み込まれて実行された |
| 中身を書いた `<script>` 要素の追加 | 実行された |

最後の 2 行がこの結果になるのは、CSP の `'strict-dynamic'` が、信頼されたスクリプト（画面と、画面が読み込んだ独自描画のモジュール）の追加したスクリプトを許可するためです。CSP は、独自描画のモジュールが別のスクリプトを読み込むことを防ぎません。独自描画のモジュールは、信頼したプラグインのコードとして扱ってください。フォントは、CSP で同じオリジンと `data:` だけが許可されています（試していません）。

リンクを表示する場合は、`ctx.value` などをそのまま `href` に入れないでください。画面自体は、プラグインから渡されたリンク（`display: "link"`、レビューのリンク、アクションの結果）を、`http` と `https` の URL の場合だけクリックできるようにしています。
