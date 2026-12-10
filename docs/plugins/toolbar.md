# ツールバーの部品を書く

ツールバーの部品は、表の上のツールバーに並べる部品を、プラグインが登録する仕組みです。プラグインが持つブラウザ用の ES モジュールで描いた部品を追加でき、スタジオのワークフローに合わせた選択欄やボタン（言語を選んで絞り込む、決まった集計を開く、書き出しのアクションを実行する、など）を置けます。

検索欄、「列で絞り込む」、「行の高さ」などの標準の部品も、同梱のプラグイン `@loc-studio/builtin` が同じ `toolbarItems` で登録しています。標準の部品は、設定に何も書かなくても並びます。設定の `toolbar` には、足す部品（`show`）と、標準の並びから消す部品（`hide`）だけを書きます（[設定で並べる](#設定で並べる)）。

決まった条件式を当てるだけのボタンは、プラグインを書かずに、設定の `favorites` で追加できます（[CONFIG.md の favorites](../CONFIG.md#favorites)）。画面で値を選ばせたい場合や、いまの状態に合わせて表示を変えたい場合に、ツールバーの部品を使います。

配置場所や読み込みの確認手順は [PLUGINS.md の「作る手順」](../PLUGINS.md#作る手順)を参照してください。

## ほかの種類との違い

部品の描き方は 2 通りあります。プラグインが書くのは、ブラウザ用のモジュールで描く部品（`module`）です。アプリに組み込みの部品（`component`）は、標準の部品を登録するためのもので、中身はアプリの画面のコードにあります（[アプリに組み込みの部品](#アプリに組み込みの部品component)）。

モジュールの決まりは、独自描画（[renderer.md](renderer.md)）と同じです。

- モジュールはブラウザで動作します。Node の機能（`node:fs` など）は使えません。
- モジュールは JavaScript（`.js` / `.mjs`）で書きます。TypeScript は読み込めません。
- 配信されるのは、モジュールのファイル 1 つだけです。モジュール内では、ほかのファイルを import しません。
- プラグインはフォルダ形式にします（[renderer.md のフォルダ形式にする理由](renderer.md#フォルダ形式にする理由)）。
- 画面の CSP の制限を受けます（[renderer.md のブラウザの制限](renderer.md#ブラウザの制限csp)）。モジュールは、信頼したプラグインのコードとして扱ってください。

## 登録する項目（ToolbarItem）

プラグインの `toolbarItems` に、次の形のオブジェクトを並べます。

| 項目 | 必須 | 意味 |
| --- | --- | --- |
| `id` | 必須 | 登録 ID。設定の `toolbar` の `show` と `hide` に指定する |
| `label` | 必須 | プラグインの一覧と、読み込みや描画に失敗したときの表示に使う名前 |
| `module` | どちらか一方 | ブラウザ用モジュールのファイル。プラグインフォルダからの相対パス |
| `component` | どちらか一方 | アプリに組み込みの部品の名前（`search`、`columnFilters` など） |
| `group` | | 並べるまとまり。省略すると `plugins`（「プラグイン」のまとまり）。設定の `toolbar` の `show` の `group` で変えられる |

`module` と `component` の両方を書いた部品、どちらも書いていない部品、知らない `component` や `group` を書いた部品は、読み込みエラーになり、そのプラグインは登録されません。

`module` の指定に誤りがある場合の扱いは、独自描画と同じです。絶対パス、URL、プラグインフォルダの外を指すパスは読み込みエラーになり、そのプラグインは登録されません。拡張子が `.js` / `.mjs` でないファイルや読み込めないファイルは、プラグインは登録されますが、その部品は配信されず、警告が出ます。

## 設定で並べる

スタジオのプラグインの部品は、登録しただけでは表示されません。プロジェクト設定の `toolbar` の `show` に書くと、標準のツールバーに足されます。

```json
"toolbar": {
  "show": [
    { "use": "mystudio.languageFilter", "group": "rowStates", "options": { "label": "未翻訳の言語", "where": "text@{language} is empty" } }
  ]
}
```

- `show` の要素は、部品の ID（文字列）か `{ "use": "<ID>", "group": "<まとまり>", "options": { … } }` です。`options` は、モジュールの `ctx.options` に渡されます。足す部品だけなら、`"toolbar": ["mystudio.languageFilter"]` のように配列でも書けます。
- 標準の部品（同梱の部品）は、設定に書かなくても並びます。標準の並びを写す必要はありません。使わない標準の部品は、`toolbar` の `hide` で消します（[CONFIG.md の toolbar](../CONFIG.md#toolbar)。部品の ID は [標準の並び](../CONFIG.md#標準の並び)）。
- 足した部品は、まとまりごとに、標準の部品のあとに、書いた順で並びます。`group` を書くと、標準の部品と同じまとまり（上の例では「状態で絞り込む」）に置けます。書かなければ、部品の `group`、それもなければ「プラグイン」のまとまりに並びます。まとまりの名前と順は [CONFIG.md の toolbar](../CONFIG.md#まとまりと並ぶ順)を参照してください。
- 部品の位置を直接指定するキーはありません。標準の部品の途中に置くときは、足す部品に続けて、その後ろに置く標準の部品を `show` に書きます（[CONFIG.md のよくある書き方](../CONFIG.md#よくある書き方)）。
- モジュールで描く部品は、`options` を変えて複数回並べられます。
- 登録されていない ID は、警告を出してその部品だけを除外します。
- 標準の部品を使わずに、書いた部品だけを並べたいときは、`"base": "empty"` を書きます。

## アプリに組み込みの部品（component）

同梱のプラグインは、標準の部品を次の形で登録しています（`packages/builtin/src/toolbar.ts`）。

```ts
{ id: "builtin.toolbar.search", label: "検索欄", group: "find", component: "search" }
```

`component` は、アプリの画面のコードにある部品の名前です。名前の一覧は SDK の `ToolbarComponentId` で、同梱のプラグインは、`builtin.toolbar.` にこの名前を付けた ID で登録しています。スタジオのプラグインも `component` の部品を登録できます。標準の部品を、既定のまとまりを変えた部品として登録し直す使い方です。設定の `show` に書くと、同じ `component` を描く標準の部品と入れ替わります（アプリに組み込みの部品は、ツールバーに 1 回だけ並べられます）。

標準の部品の中身を別のものに差し替えたい場合は、その部品を `toolbar` の `hide` で消し、代わりにモジュールで描く部品を `show` に書きます。

## モジュールの形（ToolbarItemModule）

モジュールの既定の書き出し（default export）を、`render` を持つオブジェクトにします。

```js
export default {
  render(element, ctx) {
    // element（HTMLElement）に中身を描く。
    // 後片付けが必要なら、関数を返す。
  },
};
```

`render` は、最初の表示のときと、`ctx` の値（`resourceId`、`languages`、`view`、`where`、`options`）が変わったときに呼ばれます。呼ばれる前に、`element` の中身は空にされます。関数を返すと、次の `render` の前と、部品が画面から消えるときに呼ばれます。

`ctx` には次のものが入ります。

| 項目 | 型 | 意味 |
| --- | --- | --- |
| `options` | `object` | 設定の `toolbar` の `show` に書いた `options` |
| `resourceId` | `string`（ないこともある） | 開いているリソースの ID |
| `languages` | `{ id, label }[]` | 表示中の言語（設定の言語の順） |
| `view` | `"grid" \| "search" \| "summary"` | いま出している画面（リソースの表、プロジェクト全体の検索結果、集計） |
| `where` | `string` | いまの絞り込みの条件式（ないときは空文字） |
| `theme` | `"light" \| "dark"` | 画面のテーマ |
| `setWhere(where)` | 関数 | 絞り込みの条件式を入れ替える。空文字で解除する。列の値や行の状態の絞り込みは変えない |
| `openSummary(summary)` | 関数 | 集計の画面を、渡した定義（`perLanguage`、`groupBy`、`counts`、`calcs`）で開く |
| `runAction(actionId)` | 関数 | 設定の `actions` にある、リソース全体が対象（`target: "file"`）のアクションを、開いているリソースに実行する |

- 部品から画面を動かせるのは、上の 3 つの関数だけです。サービス層の API は渡されません。
- `setWhere` に誤った条件式を渡すと、表を読み込むときに、ほかの条件式の誤りと同じように知らされます。
- `runAction` に、設定の `actions` にないアクションや、リソース全体が対象でないアクションの ID を渡すと、実行せずに画面で知らせます。実行できるかどうかは、ツールバーの「アクション」と同じく、サービス層が役割の権限で決めます。
- `render` が例外を投げたときと、モジュールを読み込めなかったときは、その部品の場所に「! 部品の名前」を出し、カーソルを合わせると理由を表示します。ツールバーのほかの部品は、そのまま使えます。

## 例: 言語を選んで、その言語の条件で絞り込む

表示中の言語を選択欄に並べ、言語を選ぶと、`options.where` の `{language}` をその言語の ID に置き換えた条件式を当てる部品です。

`loc-studio-plugins/toolbar/plugin.json`:

```json
{ "name": "mystudio-toolbar", "version": "1.0.0", "apiVersion": 1, "main": "index.mjs" }
```

`loc-studio-plugins/toolbar/index.mjs`:

```js
export default {
  name: "mystudio-toolbar",
  toolbarItems: [{ id: "mystudio.languageFilter", label: "言語を選んで絞り込む", module: "web/language-filter.js" }],
};
```

`loc-studio-plugins/toolbar/web/language-filter.js`（ブラウザ用モジュール）:

```js
const PLACEHOLDER = "{language}";

/** ひな形の {language} を、言語の ID に置き換えた条件式。 */
export function whereFor(template, languageId) {
  return String(template).split(PLACEHOLDER).join(languageId);
}

export default {
  render(element, ctx) {
    const template = typeof ctx.options.where === "string" ? ctx.options.where : "";
    const label = typeof ctx.options.label === "string" && ctx.options.label !== "" ? ctx.options.label : "言語で絞り込む";

    const select = document.createElement("select");
    select.className = "input small";
    select.setAttribute("aria-label", label);

    const none = document.createElement("option");
    none.value = "";
    none.textContent = `${label}（選択しない）`;
    select.append(none);
    for (const language of ctx.languages) {
      const option = document.createElement("option");
      option.value = language.id;
      option.textContent = `${label}: ${language.label}`;
      select.append(option);
    }
    // いまの条件式が、どれかの言語のひな形と同じなら、その言語を選んだ状態にする。
    const current = ctx.languages.find((language) => whereFor(template, language.id) === ctx.where.trim());
    select.value = current ? current.id : "";
    select.disabled = template === "";

    const onChange = () => ctx.setWhere(select.value === "" ? "" : whereFor(template, select.value));
    select.addEventListener("change", onChange);
    element.append(select);
    return () => select.removeEventListener("change", onChange);
  },
};
```

設定（`loc-studio.project.json`）は、[設定で並べる](#設定で並べる)の例のとおりです。条件式が変わると `render` が呼び直されるので、選択欄は、いまの条件式に合う言語を選んだ状態になります。ほかの操作（「条件」やお気に入り）で条件式が変わったときは、「選択しない」に戻ります。

サンプルプロジェクト `sample_projects/label-json` は、同じモジュールを `labeljson.languageFilter` として登録しています（`loc-studio-plugins/labeljson/web/language-filter.js`）。

## モジュールが配られる仕組み

画面は、ツールバーに並べる部品の一覧を `info().toolbarItems`（`id`、`label`、`pluginName`、まとまりの `group`、`options` と、モジュールで描く部品ならモジュールの SHA-256 の `hash`、アプリに組み込みの部品なら `component`）で受け取ります。`hash` のある部品については、画面が `GET /api/renderer/<id>?project=…&kind=toolbar&h=<hash>` を `import()` します。返すファイルの決まりとキャッシュの扱いは、独自描画と同じです（[renderer.md のモジュールが配られる仕組み](renderer.md#モジュールが配られる仕組み)）。

## 確認した範囲

2026-12-09 に Windows 11 で、次を確認しました。

- サービス層のテスト（`packages/server/src/summary.test.ts`）で、設定の `toolbar` の `show` に書いた部品が `info().toolbarItems` に `options` と一緒に入ること、書いていないスタジオのプラグインの部品は入らないこと、登録されていない ID と、拡張子が `.js` / `.mjs` でないモジュールが警告になること、`rendererModule(id, "toolbar")` がモジュールの中身と `info()` と同じハッシュを返すこと。
- サンプルプロジェクトのテスト（`packages/server/src/label-json-sample.test.ts`）で、上の例と同じモジュールの部品が警告なしで読み込まれること、`whereFor` が作る条件式（`text@Korean is empty`）で行を絞り込めること。
- 画面のテスト（`apps/web/components/workflow-ui.test.tsx`。jsdom と、API およびモジュールの読み込みのモック）で、部品に `ctx` の値が渡ること、`setWhere`、`openSummary`、`runAction` が画面を動かすこと、状態が変わると後片付けのあとで描き直すこと、読み込みや描画の失敗がその部品の中だけに表示されること。
- 文書の例（`plugin.json`、`index.mjs`、`web/language-filter.js`）を取り出してプラグインフォルダに配置し、[CONFIG.md の「すべてのキーを書いた例」](../CONFIG.md#すべてのキーを書いた例)の設定で、CLI の `plugins`（エラーと警告が 0 件）と、サービス層の `info().toolbarItems`、`rendererModule("mystudio.languageFilter", "toolbar")` を確認しました。
- 同じモジュールを登録した `sample_projects/label-json` のコピーを、本番ビルドのサーバーで開き、headless の Chrome で操作しました（`npm run check:browser`）。選択欄に表示中の言語が並ぶこと、言語を選ぶとその言語の訳文が空の行だけが残り、描き直したあとも選んだ言語が残ること、「選択しない」に戻すと条件式が外れることを確認しました。

同日、標準の部品を同梱のプラグインの部品（`component`）として登録し直し、設定の `toolbar` を、標準の並びに足す部品（`show`）と消す部品（`hide`）を書く形にしたうえで、次を確認しました。

- コアのテスト（`packages/core/src/plugin-loader.test.ts`）で、`module` と `component` のどちらか一方が必要なこと、知らない `component` と `group` が読み込みエラーになること。
- サービス層のテスト（`packages/server/src/summary.test.ts`）で、`toolbar` を省略すると同梱の部品 23 個が標準の並びで返ること、`show` の部品が標準の並びのあとに足され、配列も `show` と同じに扱われること、`hide` が ID と ID の前半（`.` で区切った階層）で標準の部品を消すこと、標準の部品を `show` に書くと書いた位置に移り（`group` でまとまりも変えられ）、`hide` に当てはまっていても並ぶこと、`base` が `"empty"` のときは `show` の部品だけになること、同じ `component` の 2 回目、知らない `group`、形の誤った `toolbar` が警告になること、`ui.hide` にツールバーの部品を書くと `toolbar` の `hide` を案内する警告になること。
- 画面のテスト（`apps/web/components/workflow-ui.test.tsx`）で、標準の並びから消した部品だけが消えること、まとまりの中の順と `group` での移動、モジュールで描く部品を標準の部品と同じまとまりに置けること、並んでいない切り替えの見え方が既定に戻ること、何も並んでいなくても「保存」と「絞り込みを解除」が表示されること。
- `npm run check:browser` で、`toolbar` のないプロジェクトのツールバーが、標準のまとまりと見出しで表示されること。`sample_projects/label-json` のコピー（`hide` に `builtin.toolbar.rowStates`、`show` に `group` を `rowStates` にした `labeljson.languageFilter` を書いた設定）で、同梱の状態のボタンが消え、選択欄が「状態で絞り込む」の設定の `filters` のボタンのあとに表示され、言語を選ぶと絞り込めること。同じコピーの設定を書き換えて、`hide` に足した部品が消えること、設定から `toolbar` を消すと標準の部品がすべて並び、プラグインの部品は並ばないこと。

2026-12-10 に、足す部品を標準の部品の途中に置く書き方を、次のように確認しました。

- サービス層のテスト（`packages/server/src/summary.test.ts`）で、足す部品に続けて「未保存」と設定の `filters` のボタンを `show` に書くと、「状態で絞り込む」のまとまりが、未翻訳のみ、問題あり、要確認、足した部品、未保存、設定の `filters` のボタンの順になり、ほかのまとまりは変わらないこと。
- デスクトップ版の開発時の起動（`npm run build:web` と `npm run build:desktop` のあと、`electron apps/desktop` にプロジェクトのフォルダを渡す）で、`sample_projects/label-json` のコピーを Electron のウィンドウで開き、ウィンドウの中のページを DevTools のプロトコルで読みました。サンプルの設定では、同梱の状態のボタンが消えて、設定の `filters` のボタンのあとに選択欄が並ぶこと。設定を上の書き方に書き換えると、選択欄が「要確認」と「未保存」の間に並び、警告が出ないこと。設定から `toolbar` を消すと、標準の部品 23 個がすべて並び、選択欄は並ばないこと。

次のことは、ブラウザでは確認していません（画面のテストだけで確認しています）: `openSummary`、`runAction`、読み込みや描画に失敗したときの表示、スタジオのプラグインが `component` の部品を登録すること（サービス層のテストだけです）。デスクトップ版の配布物は、2026-12-10 に 0.11.0 で作り直し、`npm run check:desktop`（56 項目）が通りましたが、その確認は、設定の `toolbar` を書いたプロジェクトを画面で開いていません（デスクトップ版で設定の `toolbar` を確認したのは、上の開発時の起動だけです）。macOS と Linux では動かしていません。
