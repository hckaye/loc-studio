# プラグインの読み込みの決まり

プラグインをどのフォルダから検索し、どのファイルを入口として読み込み、どのような形であれば登録するかをまとめます。作成手順は [PLUGINS.md](../PLUGINS.md#作る手順) を参照してください。

## プラグインフォルダと層

プラグインは次のフォルダから検索します。表の下の行ほど優先度が高く、同じ種類で同じ `id` の実装は、下の行の層の実装で上書きされます（上書きは警告に表示されます）。

| 順 | 層（`layer`） | 場所 |
| --- | --- | --- |
| 0 | `builtin` | 同梱（`@loc-studio/builtin` と `@loc-studio/plugin-llm`。CLI を含むすべての入口で登録されます） |
| 1 | `app` | アプリのフォルダの `plugins/`（CLI は `--app-dir` または `LOC_STUDIO_APP_DIR`、Web は `LOC_STUDIO_APP_DIR`、デスクトップ版は配布物の隣の `plugins`） |
| 2 | `app` | 環境変数 `LOC_STUDIO_PLUGIN_DIRS` のフォルダ（OS のパス区切り文字で複数指定可。層の名前は `app`） |
| 3 | `project` | プロジェクトの `loc-studio-plugins/`（設定の `pluginDirs` で変更可。複数可） |
| 4 | `local` | 個人の設定フォルダ（user data）の `plugins/`。Web モードでは読み込まない |

- スタジオのプラグインは、通常 project 層（`<プロジェクト>/loc-studio-plugins/`）に配置します。プロジェクトを共有するチームの全員が使えます。
- local 層のプラグインは、その利用者の PC だけで使われます。プロジェクト設定で種類ごとに禁止できます（[trust.md の「個人のプラグインを制限する」](trust.md#個人のプラグインを制限する)）。
- フォルダがなくてもエラーにはなりません（`plugins` コマンドに「フォルダなし」と表示されるだけです）。
- デスクトップ版の配布物でも、アプリを再ビルドせずにプラグインを追加できます。ファイルを配置して、画面の「プラグイン」の一覧で「プラグインを再読み込み」を押します。TypeScript のままで構いません。app 層（アプリの隣の `plugins`）は、信頼の確認なしで読み込まれます。
- 同じフォルダ内では、名前順（ロケールに依存しない比較）に読み込みます。
- 画面のローカルモードでは、project 層と local 層のプラグインは利用者が信頼するまで読み込まれません（[trust.md](trust.md)）。CLI と Web モードでは常に読み込まれます。

## 単一ファイルとフォルダ形式

対象になるのは、プラグインフォルダの直下にあるものだけです。下位の階層は検索しません。プラグインの形式は 2 種類あります。

単一ファイルのプラグインは、`.ts` / `.mts` / `.js` / `.mjs` / `.cjs` のファイルです。`_` か `.` で始まる名前、`.d.ts`、`*.test.*` は無視されます。

フォルダ形式のプラグインは、`plugin.json` か `index.ts` / `index.mts` / `index.js` / `index.mjs` / `index.cjs` を含むフォルダです。`plugin.json` も `index.*` もないフォルダは、プラグインではないもの（データ置き場など）とみなして無視されます。`node_modules` と、`_` / `.` で始まるフォルダも無視されます。

```
<プロジェクト>/
  loc-studio.project.json
  loc-studio-plugins/
    line-width.ts          単一ファイルのプラグイン
    _shared.ts             無視される（名前が _ で始まる）。ほかのプラグインから import できる
    studio-pack/           フォルダ形式のプラグイン
      plugin.json
      index.mjs
    notes/                 無視される（plugin.json も index.* もない）
      memo.txt
```

フォルダ形式を選ぶのは、次の場合です。

- プラグインを複数のファイルに分割する。
- npm パッケージを使う（プラグインのフォルダの `node_modules` に配置する）。
- 独自描画のブラウザ用モジュールを持つ（[renderer.md](renderer.md)）。
- `eval` や `child_process` のように、単一ファイルでは信頼の確認を通らない書き方を使う（[trust.md](trust.md#単一ファイルのプラグインとコードの設定だけで断る書き方)）。

## plugin.json

フォルダ形式のプラグインに配置できる設定ファイルです。キーはすべて省略できます。

```json
{
  "name": "studio-pack",
  "version": "1.2.0",
  "apiVersion": 1,
  "main": "index.mjs"
}
```

| キー | 意味 |
| --- | --- |
| `name` | プラグインが `name` を指定しなかった場合の名前。どちらもなければ、ファイル名（拡張子なし）かフォルダ名 |
| `version` | プラグインが `version` を指定しなかった場合のバージョン |
| `apiVersion` | 対応するプラグイン API のバージョン。現在のバージョンは `1`。異なる値の場合、そのプラグインは読み込まれずエラーになる。省略時は現在のバージョンとみなす |
| `main` | 入口のファイル（フォルダからの相対パス）。省略時は `index.*` を探す。プラグインのフォルダ内を指す必要がある |
| `enabled` | `false` にすると、そのフォルダを読み込まない |

`plugin.json` を JSON として解析できない、`main` のファイルがない、入口のファイルがない、といった場合は読み込みエラーになります。ほかのプラグインは読み込まれます。

## 入口のファイルが書き出すもの

入口のファイルは、既定のエクスポート（`export default`）で次のいずれかをエクスポートします。

- `Plugin` のオブジェクト
- `Plugin` を返す関数（`async` でもよい）。関数は引数として `setup`（`PluginSetupContext`）を受け取ります。`setup.settings.get(key)` でプラグイン設定の値を読めます（[settings.md](settings.md)）
- `Plugin` の配列（1 つのファイルで複数のプラグインを書き出す場合。名前がなければ `<名前>#1`、`<名前>#2` の順に付きます）

```ts
import { definePlugin } from "@loc-studio/sdk";

export default definePlugin({
  name: "mystudio-example",
  version: "1.0.0",
  validators: [ /* ... */ ],
});
```

`definePlugin` は型補完のためだけの関数で、受け取った値をそのまま返します。同じ形のオブジェクトを直接エクスポートしても構いません（`examples/sample-project/loc-studio-plugins/studio-pack/index.mjs` は、`import` を使わない素の JavaScript です）。

## 読み込むときの形の確認

読み込み時に次の点を検査します。1 つでも問題があれば、そのファイルのプラグイン全体が登録されません（一部だけが登録された状態を避けるためです）。

- `name` が空でない文字列であること（省略時は、`plugin.json` の `name`、ファイル名、フォルダ名の順で補完されます）
- `version` が文字列、`apiVersion` が数値であること（指定した場合）
- 各項目（`validators` など）が配列であること
- 各実装の `id` が空でない文字列であること
- 種類ごとに必須の関数と文字列があること

| 種類 | 必須の関数 | 必須の文字列 |
| --- | --- | --- |
| tree | `list` `read` `write` | |
| format | `match` `parse` `apply` | |
| syntax | `tokenize` | |
| source | `load` `save` | `saveMode` |
| column | | `kind` `scope` |
| generator | `cacheParams` `input` `run` | `version` |
| action | `run` | `label` `target` |
| validator | `validate` | `label` `version` |
| renderer | | `module`（プラグインのフォルダからの相対パス） |
| toolbar | | `label` と、`module`（プラグインのフォルダからの相対パス）か `component`（アプリに組み込みの部品の名前）のどちらか一方 |

読み込みエラーのメッセージには、どの実装に何が不足しているかが含まれます。実際に出力されたメッセージは次のとおりです。

```
読み込みエラー:
  [project] <プロジェクト>/loc-studio-plugins/nodefault.ts: プラグイン <プロジェクト>/loc-studio-plugins/nodefault.ts を読み込めませんでした: 既定のエクスポート（export default）がありません。
  [project] <プロジェクト>/loc-studio-plugins/missing.ts: プラグイン <プロジェクト>/loc-studio-plugins/missing.ts を読み込めませんでした: generators[0]（"t.gen"） に関数 cacheParams がありません。 generators[0]（"t.gen"） に関数 input がありません。 generators[0]（"t.gen"） の version は文字列にしてください。 validators[0]（"t.missing"） の label は文字列にしてください。 validators[0]（"t.missing"） の version は文字列にしてください。
  [project] <プロジェクト>/loc-studio-plugins/folder-no-entry: <プロジェクト>/loc-studio-plugins/folder-no-entry に入口のファイル（plugin.json の main、または index.ts / index.mts / index.js / index.mjs / index.cjs）がありません。
```

## TypeScript とビルド

プラグインは実行時にフォルダから読み込まれます（`jiti`）。アプリの再ビルドもプラグイン自体のビルドも不要です。TypeScript のファイルは、そのまま配置すれば読み込まれます。

- 読み込み時に型チェックは行いません。エディタで型チェックしたい場合は、プラグインのフォルダに別途 `tsconfig` を用意してください。
- 毎回キャッシュなしで読み込みます。CLI は実行のたびに読み込み直します。画面では、「プラグイン」ダイアログの「プラグインを再読み込み」を押すと読み込み直します。
- 独自描画のブラウザ用モジュールだけは、ブラウザが直接読み込むため、JavaScript（`.js` / `.mjs`）で記述します。

## 複数のファイルと npm パッケージ

フォルダ形式のプラグインでは、フォルダ内の相対 import（別の `.ts` ファイル、`.json`）と、フォルダの `node_modules` に配置した npm パッケージを使えます。

```
loc-studio-plugins/
  withdep/
    index.ts
    helper.ts
    words.json
    node_modules/
      tiny-dep/
        package.json
        index.js
```

```ts
// loc-studio-plugins/withdep/index.ts
import { definePlugin } from "@loc-studio/sdk";
import dep from "tiny-dep";
import words from "./words.json";
import { helper } from "./helper";
```

上の構成（`tiny-dep` は CommonJS のパッケージ）は、CLI と、サービス層の信頼の確認付きの読み込みの両方で確認しました。信頼の確認の対象ファイルには、`helper.ts`、`index.ts`、`words.json` と、`node_modules/tiny-dep` 内のファイルが含まれました。ES モジュールだけを配布するパッケージ（string-width 9.0.0）を同じ構成で配置した場合と、npm パッケージを 1 つのファイルにバンドルする手順は、[llm-authoring.md](llm-authoring.md#npm-パッケージを使うプラグインをバンドルする) を参照してください。

単一ファイルのプラグインは、同じフォルダにある補助ファイルを相対 import できます。補助ファイルは、プラグインとして読み込まれないように名前を `_` で始めます（`import { shout } from "./_shared"`）。

存在しないパッケージを import すると、CLI では「Cannot find module '...'」の読み込みエラーになります。画面のローカルモードでは、信頼の確認の段階で「import "..." はプラグインのフォルダの中（node_modules）にありません。」のエラーになります。import の条件は [trust.md](trust.md) を参照してください。

## SDK の import

プラグインは `@loc-studio/sdk` を import できます。プラグインのフォルダは `node_modules` の外にあるため、ローダーが `@loc-studio/sdk` をアプリ自身の SDK の入口に解決します。プラグイン側で SDK をインストールする必要はありません。

```ts
import { definePlugin, RevisionConflictError, StoreConflictError } from "@loc-studio/sdk";
import type { Validator, ValidationIssue } from "@loc-studio/sdk";
```

型だけの import には `import type` を使ってください（`verbatimModuleSyntax` の規則と同じです）。実行時に使える値は次のとおりです。

| 値 | 用途 |
| --- | --- |
| `definePlugin`、`defineConfig`、`defineTreeProvider`、`defineFormat`、`defineTextSyntax`、`defineColumnSource`、`defineGenerator`、`defineAction`、`defineValidator` | 型補完のための関数。値をそのまま返す |
| `PLUGIN_API_VERSION` | プラグイン API のバージョン（`1`） |
| `RevisionConflictError` | ツリープロバイダーの `write` が、版の競合を通知するために投げる（[tree.md](tree.md)） |
| `StoreConflictError` | 列ソースの `save` が、セルの版の競合を通知するために投げる（[source.md](source.md)） |

エラークラスは名前でも照合されます。プラグインが、アプリとは別に読み込まれた SDK のコピーを使っていると、プラグインが投げた `RevisionConflictError` はアプリ側のクラスの `instanceof` に一致しません。そのためサービス層（`packages/server` の `editing.ts` と `rpc.ts`）は、`instanceof` に加えてエラーの `name`（`"RevisionConflictError"`、`"StoreConflictError"`、`"LockTimeoutError"`）でも判定します。

- プラグインでは、SDK のエラークラスをそのまま投げてください。独自にエラーを作る場合は、`name` を上記の文字列にします。
- プラグイン内でこれらのエラーを捕捉するときは、`instanceof` ではなく `name` で判定します。

ローダーで読み込んだプラグインの `RevisionConflictError` をアプリ側のクラスと比較したところ、`instanceof` も真でした。別のコピーになるかどうかは、アプリの読み込み方（バンドルなど）によって変わります。別のコピーになる環境での照合は、実際に動かして確認していません。
