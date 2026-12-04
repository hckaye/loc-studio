# 本文の記法を書く

記法は、本文中の変数、タグ、制御コードを識別して、本文をトークンに分割します。トークンの種類は、検証（`builtin.placeholders` が基準言語との過不足を調べ、`builtin.maxLength` が本文だけを数える）と、画面の色分けに使われます。

記法が適用されるのは本文だけではありません。次の値も、同じ記法でトークンに分割されます。

- バリデータが `columns` で指定した列（値を持つ列と計算列）のセルの値。`ctx.tokens` に入ります。
- 言語の「基準列」（`basedOnColumn`）の値。検証の `ctx.base.tokens` に入るほか、編集画面の参照欄で色分けされ、「原文の変数・タグ」のボタンになります。
- 編集画面と見比べる画面の参照欄に表示する列の値（計算列などの文字列の値）と、見比べる画面で開いたセルの値。色分けして表示されます。

配置場所や読み込みの確認手順は [PLUGINS.md の「作る手順」](../PLUGINS.md#作る手順)を参照してください。

## 実装する項目（TextSyntax）

| 項目 | 必須 | 型 | 意味 |
| --- | --- | --- | --- |
| `id` | 必須 | `string` | 登録 ID。設定の `syntaxes` に指定する |
| `tokenize` | 必須 | `(text: string, ctx?: SyntaxContext) => TextToken[]` | 文字列をトークンに分割する |
| `usesGlossary` | 任意 | `boolean` | `true` の場合、ホストが用語集を作成して `ctx.glossary` に渡す（[用語を見つける記法](#用語を見つける記法)） |

`tokenize` が返すトークン（`TextToken`）の形は次のとおりです。

| 項目 | 型 | 意味 |
| --- | --- | --- |
| `kind` | `"text" \| "variable" \| "tag" \| "control"` | 本文、変数、タグ、制御コード |
| `value` | `string` | トークンの文字列 |
| `range` | `{ start: number, end: number }` | 引数 `text` 内の位置。UTF-16 の添字で、`end` の位置の文字は含まない |
| `term` | `{ resourceId?, source?, key }`（任意） | 用語集の用語に該当する部分の印。`kind` は `"text"` のままにする。画面ではこの部分に下線の印が付く |

`ctx`（`SyntaxContext`）は `{ language?, glossary? }` です。`language` は本文の言語の定義で、言語が不明な本文（言語を指定しない `tokens` の呼び出しなど）では `undefined` になります。`glossary` は、記法が `usesGlossary: true` で、かつ本文の言語が分かる場合にだけ入ります。

## tokenize の決まり

- `range` は重複しないようにし、先頭から順に並べます。範囲が不正なトークン（前のトークンと重なる、`end` が `start` より小さい、`text` の長さを超える、整数でない）があると、「記法 "..." の結果の範囲が正しくありません」というエラーになります。
- トークン間の隙間は、ホストが `"text"` のトークンで埋めます。変数やタグだけを返しても構いません。
- `range` は、引数として渡された `text` の先頭を 0 とした位置で指定します。設定に複数の記法を指定した場合、2 つ目以降の記法の `tokenize` には、前の記法が `"text"` と判定した部分だけが 1 つずつ渡されます。本文全体での位置への換算はホストが行います。
- 空の本文に対しては、`tokenize` は呼ばれません。
- `term` の付いたトークンは、後続の記法には渡されません。

## 例

`$[PLAYER]` 形式の変数を `"variable"` として検出します。

`loc-studio-plugins/dollar-syntax.ts`:

```ts
import { definePlugin } from "@loc-studio/sdk";
import type { TextToken } from "@loc-studio/sdk";

// $[PLAYER] 形式の変数を "variable" として見つける。
export default definePlugin({
  name: "mystudio-syntax",
  syntaxes: [
    {
      id: "mystudio.dollar",
      tokenize(text) {
        const tokens: TextToken[] = [];
        let pos = 0;
        for (const m of text.matchAll(/\$\[[A-Z0-9_]+\]/g)) {
          const start = m.index;
          if (start > pos) tokens.push({ kind: "text", value: text.slice(pos, start), range: { start: pos, end: start } });
          tokens.push({ kind: "variable", value: m[0], range: { start, end: start + m[0].length } });
          pos = start + m[0].length;
        }
        if (pos < text.length) tokens.push({ kind: "text", value: text.slice(pos), range: { start: pos, end: text.length } });
        return tokens;
      },
    },
  ],
});
```

## 設定

`loc-studio.project.json` の `syntaxes` 配列に `id` を追加します。記法は先頭から順に適用されます。

```json
"syntaxes": ["builtin.braces", "builtin.tags", "mystudio.dollar"]
```

設定に `syntaxes` を指定していないプロジェクトでは、登録されたすべての記法が使われます。その場合は、ファイルを配置するだけでこの記法も適用されます（`usesGlossary: true` の記法だけは、`syntaxes` に指定した場合にのみ使われます）。

フォーマットごとに記法を指定したい場合は、フォーマットの `syntax` に記法の `id` を指定します（[format.md](format.md)）。その記法が登録されていない場合は警告が出て、プロジェクトの既定の記法が使われます。

## 確かめ方

基準言語にある変数が訳文にないと、`builtin.placeholders` が指摘します。これを利用して、記法が変数を検出していることを確認します。

サンプルプロジェクトのコピーにある `Assets/Text/system/ui.csv` の末尾に、中国語の訳文にだけ変数がない行を追加します。

```csv
UI_VAR,$[PLAYER]のターン,$[PLAYER]'s turn,轮到你了,$[PLAYER]の차례,
```

```sh
node apps/cli/dist/index.js validate --project <プロジェクト> --resources "**/ui.csv"
```

出力に次の行が含まれます。

```
  error   UI_VAR  zh-Hans  builtin.placeholders  placeholder-missing  原文にある $[PLAYER] が足りません（原文 1 個、訳文 0 個）。
```

`syntaxes` から `mystudio.dollar` を外すと、この行は出力されなくなります。

## 用語を見つける記法

同梱の `builtin.glossary` は、用語集の用語を検出して `term` を付ける記法です。使い方は [GLOSSARY.md](../GLOSSARY.md#本文の色分けを有効にする) を参照してください。独自に実装する場合は、`usesGlossary: true` を指定し、`ctx.glossary.find(text, ctx.language.id)` の結果からトークンを作成します。

- `usesGlossary: true` の記法を使うと、ホストは用語集を作成するためにすべてのリソースを読み込みます。用語集を使わない記法には指定しないでください。
- `usesGlossary: true` の記法は、設定の `syntaxes` に指定した場合にのみ使われます（`syntaxes` を省略したプロジェクトでも、自動では使われません）。
- 用語の部分は、`kind` を `"text"` のままにして `term` を付けます。変数やタグを数えるバリデータ（`builtin.placeholders` など）の結果を変えないためです。
- 変数やタグの内部を用語として扱わないよう、設定の `syntaxes` では最後に指定します。
- 検証結果は、用語集の内容が変わると再計算されます（サービス層は、用語集の内容から作った値を、結果のキャッシュと一緒に保持しています）。

## 参考になる実装

- `packages/builtin/src/syntax.ts`: 同梱の `builtin.braces`（`{name}`）、`builtin.printf`（`%s`）、`builtin.tags`（`<b>`）、`builtin.glossary`（用語）
- 同梱の実装が従っている規約と、処理の流れの説明: [bundled-plugins/builtin/design.md](../bundled-plugins/builtin/design.md)、[bundled-plugins/builtin/implementation.md](../bundled-plugins/builtin/implementation.md)
