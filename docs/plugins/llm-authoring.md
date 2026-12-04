# LLM にプラグインを書かせるときの決まり

プラグインを LLM（コーディングエージェント）に書かせると、入口のファイルの書き出し方、import できるパッケージ、npm パッケージの配置場所についての決まりが守られないことがあります。その結果、読み込めないプラグインや、コマンドラインでは動くのに画面では動かないプラグインができてしまいます。このページは、そうした誤りを防ぐために、LLM にそのまま読ませる文書です。

LLM に渡すときは、このページの全文と、作る種類のページ（[PLUGINS.md](../PLUGINS.md#文書の構成) の表を参照）を 1 つ渡します。短くしたい場合は、「守ること」と「確かめる」の 2 つの節を渡します。決まりの理由と仕組みは、[loading.md](loading.md) と [trust.md](trust.md) で説明しています。

## 守ること

1. プラグインは、`<プロジェクト>/loc-studio-plugins/` の直下に置きます。置けるのは、単一ファイルのプラグイン（`<名前>.ts`）か、フォルダ形式のプラグイン（`<名前>/`）です。下の階層に置いたファイルは読み込まれません。
2. 入口のファイルは、ES モジュールの `export default` でプラグインを 1 つ書き出します。`module.exports`、`exports.default`、名前付きエクスポート（`export const plugin = ...`）は使いません。
3. 書き出す値は、プラグインのオブジェクトです。`definePlugin({ ... })` の形で書きます。`definePlugin` そのものや、`{ plugin: ... }` のように包んだオブジェクトは書き出しません。
4. プラグインには、`name` と `version` を文字列で指定します。
5. 実装は、種類ごとのプロパティ（`validators`、`actions` など）に配列で並べます。実装ごとに、`id` と、種類ごとの必須項目を指定します（[PLUGINS.md の「守る決まり」の表](../PLUGINS.md#守る決まり)）。
6. import するのは、同じフォルダ内のファイル（相対 import）、Node の組み込みモジュール（`node:fs` など）、`@loc-studio/sdk` の 3 つだけにします。`@loc-studio/sdk` はインストールしません。
7. npm パッケージを使うプラグインは、バンドルして ES モジュールの 1 ファイル（`index.mjs`）にします（[npm パッケージを使うプラグインをバンドルする](#npm-パッケージを使うプラグインをバンドルする)）。
8. フォルダ形式のプラグインのフォルダには、バンドルの出力（`index.mjs`）と `plugin.json` だけを置きます。ソース、`node_modules`、ビルドツールは、`loc-studio-plugins/_src/<名前>/` に置きます。
9. 接続キーなどの秘密情報は、コードにも、設定ファイルにも、プラグインの設定にも書きません。`ctx.host.secrets.get("<名前>")` で取得します（[秘密情報と、画面から調整する値](#秘密情報と画面から調整する値)）。
10. 書き終えたら、[確かめる](#確かめる)の節の確認をすべて通します。`plugins` の「登録された実装」に自分の `id` が表示されるまでは、完成として扱いません。

## 形を選ぶ

| 条件 | 形 | 置くもの |
| --- | --- | --- |
| npm パッケージを使わない | 単一ファイル | `loc-studio-plugins/<名前>.ts` |
| npm パッケージを使う | バンドルしたフォルダ形式 | `loc-studio-plugins/<名前>/index.mjs` と `plugin.json`。ソースは `loc-studio-plugins/_src/<名前>/` |

単一ファイルのプラグインを複数のファイルに分ける場合は、補助ファイルの名前を `_` で始めます（`_shared.ts`）。`_` で始まらないファイルは、それぞれが 1 つのプラグインとして読み込まれ、「既定のエクスポート（export default）がありません。」という読み込みエラーになります。

独自描画（renderer）を持つプラグインと、`child_process` などを使うプラグインは、バンドルしないフォルダ形式で書きます（[renderer.md](renderer.md)、[trust.md](trust.md#単一ファイルのプラグインとコードの設定だけで断る書き方)）。

## 入口のファイルの書き方

単一ファイルのプラグインは、次の形で書きます。バンドルするプラグインのソース（`src/index.ts`）も同じ形です。

`loc-studio-plugins/no-tabs.ts`:

```ts
import { definePlugin } from "@loc-studio/sdk";
import type { ValidationIssue } from "@loc-studio/sdk";

export default definePlugin({
  name: "mystudio-no-tabs",
  version: "1.0.0",
  validators: [
    {
      id: "mystudio.noTabs",
      label: "タブ文字の使用",
      version: "1",
      severity: "warning",
      validate({ value }) {
        const issues: ValidationIssue[] = [];
        const at = value.indexOf("\t");
        if (at >= 0) {
          issues.push({ code: "tab", message: "タブ文字は使えません", range: { start: at, end: at + 1 } });
        }
        return issues;
      },
    },
  ],
});
```

- 型だけの import は `import type` で書きます。
- `definePlugin` は、型補完のために値をそのまま返す関数です。呼び出した結果を `export default` に渡します。
- 設定画面から調整する値を使うプラグインだけは、`Plugin` を返す関数を書き出します（[settings.md](settings.md#値を読む)）。

次の書き方は、どれも登録されません。エラーにならないものが 2 つあるため、書いたあとは必ず `plugins` の「登録された実装」を確認します。

| 誤った書き方 | 起きること |
| --- | --- |
| `export const plugin = definePlugin({ ... })`（名前付きエクスポート） | 読み込みエラー「既定のエクスポート（export default）がありません。」 |
| `definePlugin({ ... })` を呼ぶだけで、書き出さない | 同じ読み込みエラー |
| `.ts` のファイルに `module.exports = definePlugin({ ... })` | 同じ読み込みエラー |
| `export default definePlugin`（呼び出していない） | 読み込みエラー「settings は配列にしてください。」 |
| `export default { plugin: definePlugin({ ... }) }`（包んだオブジェクト） | エラーにならない。ファイル名を名前とする、版が `-` で実装が 1 つもないプラグインとして一覧に表示される |
| TypeScript を CommonJS に変換したファイル（`exports.default = ...`）を `.cjs` で置く | 同じく、エラーにならず、実装が 1 つも登録されない |
| `validators: { ... }`（配列でない） | 読み込みエラー「validators は配列にしてください。」 |
| 必須項目がない、型が違う（`version: 1` など） | 読み込みエラー「validators[0]（"t.z"） の version は文字列にしてください。 validators[0]（"t.z"） に関数 validate か validateResource のどちらかが必要です。」 |

`.cjs` のファイルと `module.exports` を使わないのは、同じファイルでも、読み込まれ方によって結果が変わるためです。`module.exports = definePlugin({ ... })` と書いた `.cjs` は、Node が `@loc-studio/sdk` をそのまま解決できる場所（このリポジトリの中）では読み込めましたが、解決できない場所では、既定のエクスポートがない形で読み込まれます。`export default` を書いた `.ts` と `.mjs` は、どちらの場合も同じ形で読み込まれます（[確かめた範囲](#確かめた範囲)）。

## import の決まり

| import | 扱い |
| --- | --- |
| `./_shared`、`./words.json` など、同じフォルダ内のファイル | 使えます |
| `node:fs`、`node:path` など、Node の組み込みモジュール | 使えます。単一ファイルのプラグインでは、`child_process`、`worker_threads`、`vm`、`cluster`、`repl`、`inspector`、`wasi` は使えません |
| `@loc-studio/sdk` | 使えます。この名前そのものだけです（`@loc-studio/sdk/…` は不可）。アプリが自身の SDK に解決するため、インストールしません |
| npm パッケージ | バンドルして使います |
| `@loc-studio/core`、`@loc-studio/server` など、アプリのほかのパッケージ | 使えません |
| プロジェクトのルートや、上の階層の `node_modules` にあるパッケージ | 使えません |
| 引数を計算する `import()` と `require()`、`createRequire`、`import.meta.resolve` | 使えません |
| 絶対パス、URL、フォルダの外に出る相対 import（`../../x`） | 使えません |

使えない import を書いても、コマンドラインでは読み込まれます。コマンドラインは import の書き方を検査せず、上の階層の `node_modules` にあるパッケージも Node が見つけてしまうためです。画面のローカルモードは、同じプラグインを次のエラーで拒否します。

```
プラグイン f07-outer-node-modules.ts は信頼の確認の条件を満たさないため読み込みません: f07-outer-node-modules.ts:2: import "outer-dep" はプラグインのフォルダの外（<プロジェクト>/node_modules/outer-dep/index.js）に解決されます
プラグイン f14-dynamic-import.ts は信頼の確認の条件を満たさないため読み込みません: f14-dynamic-import.ts:3: 文字列でない import() は、読み込むファイルを事前に確認できないため使えません。…
```

「コマンドラインで動いた」ことは、import の決まりを守れている証拠にはなりません。書いた import を 1 行ずつ、上の表と照らし合わせます。

## npm パッケージを使うプラグインをバンドルする

npm パッケージを使うプラグインは、ソースを `loc-studio-plugins/_src/<名前>/` に置き、[esbuild](https://esbuild.github.io/) で 1 つのファイルにまとめて、`loc-studio-plugins/<名前>/` に出力します。`_` で始まるフォルダは、プラグインとして読み込まれず、信頼の確認の対象にもなりません。

```
<プロジェクト>/
  loc-studio-plugins/
    mystudio-width/            読み込まれるプラグイン。この 2 つのファイルだけを置く
      index.mjs                バンドルの出力
      plugin.json
    _src/
      mystudio-width/          ソースとビルドの道具。読み込まれない
        package.json
        package-lock.json
        tsconfig.json
        src/
          index.ts
        node_modules/
```

全角文字を 2 と数えて行の幅を検査するバリデータを、npm の `string-width` を使って書く例で手順を示します。

### 1. ソースのフォルダに package.json を置く

`loc-studio-plugins/_src/mystudio-width/package.json`:

```json
{
  "name": "mystudio-width-src",
  "private": true,
  "type": "module",
  "scripts": {
    "build": "esbuild src/index.ts --bundle --platform=node --format=esm --external:@loc-studio/sdk --outfile=../../mystudio-width/index.mjs",
    "typecheck": "tsc -p tsconfig.json"
  }
}
```

`build` の引数の意味は次のとおりです。プラグインの名前（`mystudio-width`）以外は変更しません。

| 引数 | 意味 |
| --- | --- |
| `--bundle` | import した npm パッケージを出力ファイルに含める |
| `--platform=node` | Node の組み込みモジュール（`node:fs` など）は出力に含めず、import のまま残す |
| `--format=esm` | 出力を ES モジュール（`export default`）にする。`cjs` にすると、実装が 1 つも登録されないプラグインになる |
| `--external:@loc-studio/sdk` | SDK を出力に含めず、import のまま残す。読み込み時に、アプリが自身の SDK に解決する |
| `--outfile=../../<名前>/index.mjs` | プラグインのフォルダに `index.mjs` として出力する |

### 2. パッケージを入れる

ソースのフォルダ（`loc-studio-plugins/_src/mystudio-width/`）で実行します。

```sh
npm install string-width
npm install --save-dev esbuild typescript
```

プロジェクトのルートや、プラグインのフォルダ（`loc-studio-plugins/mystudio-width/`）では実行しません。`@loc-studio/sdk` はインストールしません。

### 3. ソースを書く

`loc-studio-plugins/_src/mystudio-width/src/index.ts`:

```ts
import { definePlugin } from "@loc-studio/sdk";
import type { ValidationIssue } from "@loc-studio/sdk";
import stringWidth from "string-width";

export default definePlugin({
  name: "mystudio-width",
  version: "1.0.0",
  validators: [
    {
      id: "mystudio.displayWidth",
      label: "表示の幅（全角を 2 と数える）",
      version: "1",
      severity: "warning",
      validate({ value, options }) {
        const max = typeof options.maxWidth === "number" ? options.maxWidth : 40;
        const issues: ValidationIssue[] = [];
        for (const line of value.split("\n")) {
          const width = stringWidth(line);
          if (width > max) {
            issues.push({ code: "too-wide", message: `表示の幅が ${width} です（上限 ${max}）` });
          }
        }
        return issues;
      },
    },
  ],
});
```

### 4. 型を検査する

esbuild は型を検査しません。型の誤りは `tsc` で検出します。SDK の型は、loc-studio のリポジトリの `packages/sdk/dist/index.d.ts` を `paths` で指定します（`npm run build` を実行済みのリポジトリが必要です）。

`loc-studio-plugins/_src/mystudio-width/tsconfig.json`:

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "verbatimModuleSyntax": true,
    "paths": { "@loc-studio/sdk": ["<loc-studio のリポジトリ>/packages/sdk/dist/index.d.ts"] }
  },
  "include": ["src/index.ts"]
}
```

```sh
npm run typecheck
```

何も出力されず、終了コードが 0 であれば、型の誤りはありません。

### 5. バンドルする

```sh
npm run build
```

`loc-studio-plugins/mystudio-width/index.mjs` が生成されます。ソースを書き換えたら、そのたびに実行します。出力ファイルは手で書き換えません。

### 6. plugin.json を置く

`loc-studio-plugins/mystudio-width/plugin.json`:

```json
{
  "name": "mystudio-width",
  "version": "1.0.0",
  "apiVersion": 1,
  "main": "index.mjs"
}
```

`name` と `version` は、ソースに書いたものと同じにします。

### 7. 設定で選ぶ

`loc-studio.project.json` の `validators` に追加します。

```json
{ "use": "mystudio.displayWidth", "options": { "maxWidth": 30 }, "languages": ["ja"] }
```

### リポジトリに入れるもの

バンドルの出力は、リポジトリに入れます。アプリが読み込むのは出力ファイルで、プロジェクトを開いた人の PC ではビルドは実行されません。

| もの | リポジトリに入れるか |
| --- | --- |
| `loc-studio-plugins/<名前>/index.mjs`、`plugin.json` | 入れる |
| `loc-studio-plugins/_src/<名前>/` の `package.json`、`package-lock.json`、`tsconfig.json`、`src/` | 入れる |
| `loc-studio-plugins/_src/<名前>/node_modules/` | 入れない（`.gitignore` に `node_modules/` を書く） |

バンドルし直すと出力ファイルの内容が変わるため、画面のローカルモードでは、プラグインの信頼の確認がもう一度表示されます。

## 確かめる

コマンドは loc-studio のリポジトリのルートで実行します。`<プロジェクト>` は、`loc-studio.project.json` があるフォルダです。

```sh
node apps/cli/dist/index.js plugins --project <プロジェクト>
```

出力について、次の 4 つをすべて確認します。

1. 終了コードが 0 で、「読み込みエラー」に自分のプラグインが表示されていない。
2. 「プラグイン」に、自分の `name` と `version` が表示されている。版が `-` の場合は、書き出し方が誤っています（[入口のファイルの書き方](#入口のファイルの書き方)の表）。
3. 「登録された実装」に、自分の `id` が `<id>  <- <name> [project]` の形で表示されている。
4. 「警告」に、自分の `id` についての「登録されていません」が表示されていない。

```
プラグイン:
  ...
  mystudio-width  1.0.0  [project]  <プロジェクト>/loc-studio-plugins/mystudio-width

登録された実装:
  ...
  validator:
    ...
    mystudio.displayWidth  <- mystudio-width [project]
```

続けて、プラグインを実際に動かして確認します。種類ごとに使うコマンドは、[コマンドラインで動作を確かめる](#コマンドラインで動作を確かめる)にまとめています。上の例のバリデータは、サンプルプロジェクトで次の指摘を出力します。

```sh
node apps/cli/dist/index.js validate --project <プロジェクト> --resources "**/chapter01.csv"
```

```
  warning CH01_INTRO_003  ja  mystudio.displayWidth  too-wide  表示の幅が 40 です（上限 30）
```

バンドルしたプラグインでは、さらに次の 2 つを確認します。

5. プラグインのフォルダ（`loc-studio-plugins/<名前>/`）にあるのが、`index.mjs` と `plugin.json` だけである。
6. `index.mjs` の中に、`__require` と `createRequire` という文字列がない（[バンドルが画面で読み込めないとき](#バンドルが画面で読み込めないとき)）。

```sh
# bash
grep -c "__require\|createRequire" <プロジェクト>/loc-studio-plugins/mystudio-width/index.mjs
```

```powershell
# PowerShell
(Select-String -Path <プロジェクト>/loc-studio-plugins/mystudio-width/index.mjs -Pattern "__require|createRequire").Count
```

`0` と出力されれば、どちらも含まれていません。

import の書き方を検査するのは、画面のローカルモードだけです。コマンドラインには、この検査を実行するコマンドがありません。最後に、画面でプロジェクトを開いてプラグインを信頼し、上部バーの「プラグイン」で開くダイアログに読み込みエラーが表示されていないことを確認します（[PLUGINS.md の「画面で信頼する」](../PLUGINS.md#5-画面で信頼する)）。

## コマンドラインで動作を確かめる

プラグインの動作は、画面を開かなくても、コマンドライン（[CLI.md](../CLI.md)）で確認できます。コマンドラインは実行のたびにプラグインを読み込み直すため、書き換えたあとの再読み込みは不要です。

### 試す場所を用意する

- 試す対象は、プロジェクトのコピーにします。`status`、`query`、`set`、`generate`、`run`、`save` はプロジェクトのフォルダに `.loc-studio/`（共有 DB）を作成し、`run` と `save` はリソースのファイルを書き換えるためです。
- `--user-data-dir <フォルダ>` を付けて、個人の設定と、その PC の DB（未保存の変更が入ります）を、普段使っているものと分けます。フォルダがなければ作成されます。
- 下の例の `<共通>` は、`--project <プロジェクトのコピー> --user-data-dir <試すためのフォルダ>` を表します。

### 種類ごとのコマンド

| 種類 | コマンド | 確認すること |
| --- | --- | --- |
| validator | `validate`（`--resources`、`--languages` で絞り込める） | 自分の `id` の指摘が、問題のある本文に出て、問題のない本文には出ない |
| syntax | `validate` | 基準言語にある変数が訳文にない行を作ると、`builtin.placeholders` がその変数を指摘する（[syntax.md](syntax.md#確かめ方)） |
| format | 読み込みは `tree` と `validate`。書き戻しは `run` のあと `save` | `tree` に、件数と `[<フォーマットの id>]` が表示される。保存後のファイルで、変更した箇所以外が変わっていない（[format.md](format.md#確かめ方)） |
| tree | `tree`、`status` | リソースの一覧と件数が表示される（[tree.md](tree.md)） |
| column（計算列） | `query --limit <n> --columns <列 ID>@<言語 ID>` | 計算した値が表示される。計算列が返したエラーは、`--json` の `error` に出力される |
| source | `set <セル ID> <値> --resource <パス> --keys <キー>` のあと `query` | 書き込んだ値を `query` で読める |
| generator | `generate <列 ID> --dry-run`、`generate <列 ID>`、もう一度 `generate <列 ID>`、`query` | 件数、生成した数、2 回目はすべて「キャッシュ済み」になること、生成した値 |
| action | `run <アクションの id>` のあと `query`。本文を変更するアクションは、続けて `save` | 「反映」の数と、変更された値。`save` 後のファイル |
| hook | フックの対象になる書き込みを、`set`、`run`、`save` で発生させる | `before` が書き込みを止めたとき、理由が表示されて終了コードが 1 になり、値が変わっていない。`after` による変更が反映されている |
| renderer | `plugins` | 登録されたことだけ。表示は画面で確認する（[renderer.md](renderer.md#確かめ方)） |

`generate` の引数は生成列の ID、`run` の引数はアクションの `id`、`--column` と `--columns` に指定するのは列の ID です。いずれも、`use` に指定する登録 ID とは別のものです（[PLUGINS.md の「ID と名前」](../PLUGINS.md#id-と名前)）。実装は、設定で選んでいないと呼ばれません。

### 値を読む（query）

`query` は、条件に一致する行のセルの値を出力します。計算列、列ソースの列、生成列の値も、同じ書き方で読めます。`--where` の式の書き方は [QUERY.md](../QUERY.md#条件式の書き方) を参照してください。

```sh
node apps/cli/dist/index.js query <共通> --where 'key = UI_OK or key = UI_PAD' --limit 5 --columns text@ja,len@ja,lines@ja
```

```
条件に一致する行: 2 / 13 行（原文 6 文字 / 2 語）
  Assets/Text/system/ui.csv: 2 / 5

行:
  Assets/Text/system/ui.csv  UI_OK
    text@ja: 決定
    len@ja: 2
    lines@ja: 1
  Assets/Text/system/ui.csv  UI_PAD
    text@ja:  戻る 
    len@ja: 4
    lines@ja: 1
```

`--limit` を付けないと、件数だけが出力され、値は出力されません。値のないセルは出力されません。`--json` を付けると、セルごとに `value` と、エラーがあれば `error` が出力されます。

```json
"cells": {
  "lines@ja": {
    "value": 2,
    "error": "1 行を超えています"
  }
}
```

### 書いてから読む（set、generate、run、save）

列ソースは、`set` で書き込み、`query` で読み出します。

```sh
node apps/cli/dist/index.js set memo@ja "要確認" <共通> --resource Assets/Text/system/ui.csv --keys UI_CANCEL
node apps/cli/dist/index.js query <共通> --where 'memo@ja = "要確認"' --limit 3 --columns memo@ja
```

```
Assets/Text/system/ui.csv memo@ja = 要確認: 更新 1 / ブロック 0
```

```
行:
  Assets/Text/system/ui.csv  UI_CANCEL
    memo@ja: 要確認
```

生成器は、`--dry-run` で件数を確認してから実行し、もう一度実行して、キャッシュが使われることを確認します。

```sh
node apps/cli/dist/index.js generate reverse <共通> --dry-run --resources "**/ui.csv"
node apps/cli/dist/index.js generate reverse <共通> --resources "**/ui.csv"
node apps/cli/dist/index.js generate reverse <共通> --resources "**/ui.csv"
node apps/cli/dist/index.js query <共通> --where 'key = UI_OK' --limit 1 --columns text@ko,reverse@ko
```

```
reverse（ドライラン）: 全体 5 / キャッシュ済み 0 / 実行する分 5
reverse: 全体 5 / キャッシュ済み 0 / 生成 5 / 失敗 0
reverse: 全体 5 / キャッシュ済み 5 / 生成 0 / 失敗 0
```

```
    text@ko: 확인
    reverse@ko: 인확
```

本文を変更するアクションは、`run` のあとに `save` して、ファイルの内容を確認します。`run` だけでは変更は未保存のままで、ファイルは変わりません。

```sh
node apps/cli/dist/index.js run mystudio.trim <共通> --resources "**/ui.csv" --column text --languages ja --keys UI_PAD
node apps/cli/dist/index.js save <共通>
```

```
Assets/Text/system/ui.csv text@ja: 反映 1
前後の空白を削除（mystudio.trim）: リソース 1 / 反映 1 / 失敗 0
本文の変更は未保存です。save で書き込んでください。
```

```
保存: リソース 1 / セル 1 / 競合 0
```

保存後、`ui.csv` の `UI_PAD, 戻る ,Back...` の行は `UI_PAD,戻る,Back...` に変わりました。

フックは、止める対象の書き込みを発生させて確認します。`UI_OK` の行への変更を止めるフックを設定した状態で、その行に `set` を実行すると、理由が表示され、終了コードは 1 でした。そのあとの `query` で、値が入っていないことを確認します。

```sh
node apps/cli/dist/index.js set memo@ja "要確認" <共通> --resource Assets/Text/system/ui.csv --keys UI_OK
```

```
UI_OK は凍結されています
```

`after` のフックは、その変更が反映されたことを `query` で確認します。本文を保存したセルのステータスを `wip` に戻すフックを設定した状態で、ステータスを `done` にした行の本文をアクションで変更して `save` すると、`query` の `textStatus@ja` は、`save` の前が `done`、あとが `wip` でした。

### 結果を機械的に判定する

- 終了コードを確認します。0 は正常、1 は検証の問題、読み込みエラー、生成やアクションの失敗、保存の競合、2 は使い方の誤りと、対象（列、アクション、リソース）が見つからない場合です。`validate` は、重要度が error の指摘が 1 件でもあると 1 になります。自分のバリデータの指摘の有無だけを確認する場合は、`--fail-on never` を付けて、出力のほうを確認します。
- `--json` を付けると、標準出力が JSON だけになります。`validate --json` の指摘には `validatorId` と `code` が含まれるため、自分の `id` の指摘だけを取り出せます。
- 進捗の表示と、`ctx.host.log(message)` の出力は、標準エラー出力に出ます。
- 環境変数 `LOC_STUDIO_DEBUG=1` を設定すると、エラー時にスタックトレースも出力されます。

### 秘密情報を渡す

秘密情報を読むプラグインを試すときは、環境変数で渡します。環境変数名は、秘密情報の名前を大文字にして、英数字以外を `_` に置き換え、先頭に `LOC_STUDIO_SECRET_` を付けたものです（`example.apiToken` なら `LOC_STUDIO_SECRET_EXAMPLE_APITOKEN`）。ローカル設定の `secrets.<名前>` と、プロジェクトのフォルダの `loc-studio.local.json` に置いた値も、どのコマンドでも画面と同じ順（ローカル設定、`loc-studio.local.json`、環境変数）で読み込まれます。`plugins`、`tree`、`validate`、`whoami` の 4 つのコマンドでは、ホストの DB がメモリ上のものになり、列ソースの値は空になります（[host.md](host.md#cli-の-plugins--tree--validate--whoami-での違い)）。

### コマンドラインでは確かめられないこと

- import の書き方の検査（[確かめる](#確かめる)の節の最後）。
- 独自描画の表示と、表のセルの見た目。
- レビューの投稿と、`target: "review"` のアクション。画面のレビューのパネルか、サービス層の `postReview` で確認します（[action.md](action.md#確かめ方)、[source.md](source.md)）。
- 画面での通知やダイアログの表示。

## バンドルが画面で読み込めないとき

フォルダ形式のプラグインでは、フォルダ内のコードのファイルすべてが、信頼の確認の検査を受けます。import されていないファイルも、`node_modules` の中も対象です。次の 3 つは、コマンドラインでは読み込めますが、画面では拒否されます。

| 状態 | 画面でのエラー | 直し方 |
| --- | --- | --- |
| プラグインのフォルダにソース（`src/index.ts`）を残している | `src\index.ts:3: import "string-width" はプラグインのフォルダの外（…）に解決されます` | ソースを `_src/<名前>/` に移す |
| プラグインのフォルダで `npm install` を実行し、esbuild などのツールが `node_modules` に入っている | `node_modules\esbuild\install.js:96: 文字列でない require() は、読み込むファイルを事前に確認できないため使えません。…` | `node_modules` を削除し、`_src/<名前>/` でインストールし直す |
| バンドルの出力に `__require` がある | `index.mjs:7: require を値として使うことは、読み込むファイルを事前に確認できないため使えません。…` | 下の説明を参照 |

出力に `__require` が含まれるのは、バンドルした npm パッケージが CommonJS で書かれていて、その中で Node の組み込みモジュールを `require("node:path")` のように読み込んでいる場合です。ES モジュールの出力には `require` がないため、esbuild が代わりの関数（`__require`）を出力に追加し、信頼の確認がこれを拒否します。対処方法は 2 つあります。

- ES モジュールで配布されているバージョンか、同じ用途の別のパッケージに置き換えます。
- そのプラグインはバンドルせず、フォルダ形式のプラグインのフォルダに `index.ts` を置き、同じフォルダの `node_modules` に、実行に必要なパッケージだけを置きます（[loading.md の「複数のファイルと npm パッケージ」](loading.md#複数のファイルと-npm-パッケージ)）。この形でも、`node_modules` 内のファイルはすべて検査を受けるため、ビルドツールは入れません。

出力を CommonJS（`--format=cjs`、`index.cjs`）に変えても、解決しません。実装が 1 つも登録されないプラグインとして読み込まれます。

## 秘密情報と、画面から調整する値

| 値 | 置く場所 | 読み方 |
| --- | --- | --- |
| 接続キー、トークン、パスワード | その PC のローカル設定の `secrets.<名前>`、プロジェクトのフォルダの `loc-studio.local.json` の `settings` の `secrets.<名前>`、または環境変数 `LOC_STUDIO_SECRET_<名前>` | `ctx.host.secrets.get("<名前>")` |
| しきい値、切り替えなど、スタジオが画面から調整する値 | プラグインの設定（`loc-studio-plugin-settings/<プラグインの名前>.json`） | `setup.settings.get("<キー>")` |
| 使用箇所ごとに変える値 | `loc-studio.project.json` の `use` に添える `options` | `ctx.options` |

秘密情報を、チームで共有するファイル（`loc-studio.project.json`、プラグインの設定）に置く仕組みはありません。プロジェクトのフォルダに置けるのは、その PC だけで使う `loc-studio.local.json` です。プロジェクト設定の `localSettings.defaults` や `enforce` に `secrets.*` を書いても、秘密情報としては読み込まれません。プラグインの設定と `options` は、プロジェクトのフォルダにあってチームで共有されるため、秘密情報を入れません。秘密情報がない場合は、名前を示して設定を促すエラーにします（[host.md](host.md#秘密情報と環境変数)）。

## 確かめた範囲

2026-11-30 に Windows 11（Node.js 26.5.1、npm 11.17.0）で、`examples/sample-project` の一時コピーを使って確認しました。使用したバージョンは、esbuild 0.28.2、string-width 9.0.0（ES モジュールだけを配布するパッケージ）、TypeScript 7.0.2 です。

- 「npm パッケージを使うプラグインをバンドルする」の手順を、このページからファイルを取り出して実行し、CLI の `plugins` と `validate` が上に記載した出力になることを確認しました。`tsc` は、正しいソースでは終了コード 0 になり、型の誤りを入れたソースではエラーになりました。
- 画面のローカルモードと同じ検査は、コアの `loadPluginDirs` に `trust` を渡して実行しました。バンドルしたプラグインは検査を通過し、確認の対象になったファイルは `index.mjs` と `plugin.json` の 2 つでした。`_src/` の中は、プラグインの候補にも確認の対象にもなりませんでした。
- 「入口のファイルの書き方」と「import の決まり」の表にある誤った書き方は、1 つずつファイルを作成し、同じ 2 通りの読み込みで、表に記載した結果になることを確認しました。「バンドルが画面で読み込めないとき」の 3 つの状態も同様です。
- `__require` が含まれるバンドルは、Node の組み込みモジュールを `require` で読み込む CommonJS のファイルを作成し、それをバンドルして確認しました。同じファイルを、バンドルしないフォルダ形式のプラグインの `node_modules` に置いた構成は、検査を通過しました。string-width をバンドルせずに `node_modules` に置いた構成も、CLI と検査の両方を通過しました。
- Node が `@loc-studio/sdk` をそのまま解決できない場所での読み込みは、リポジトリの外に置いたプロジェクトでは確認していません。同じローダー（jiti 2.7.0）に、解決できない名前の別名を付けて確認しました。バンドルした `index.mjs` は、この場合も `export default` のプラグインとして読み込まれ、検証の関数が動作しました。`module.exports = ...` と書いた `.cjs` は、この場合は既定のエクスポートがない形になり、Node がそのまま解決できる場合は読み込めました。`exports.default` と `__esModule` を持つ `.cjs` は、その逆でした。
- 「コマンドラインで動作を確かめる」のコマンドと出力は、[column.md](column.md)、[source.md](source.md)、[generator.md](generator.md)、[action.md](action.md)、[hook.md](hook.md) の例のプラグインを文書から取り出して配置し、設定に追加して、実行して確認しました（計算列は `max` を 1、フックは `mystudio.freeze` の `keys` を `UI_OK` とし、`ui.csv` には前後に空白のある行を追加した状態です）。アクションで確認したのは `cell` 対象だけです。秘密情報を環境変数で渡す方法と、`LOC_STUDIO_DEBUG` は、この節のためには再実行していません（説明は [host.md](host.md) と [CLI.md](../CLI.md) に基づいています）。
- 画面（ブラウザ）での信頼のダイアログの操作と、デスクトップ版の配布物での読み込みは、確認していません。
- esbuild 以外のバンドラー（Rollup、tsup など）は、確認していません。
