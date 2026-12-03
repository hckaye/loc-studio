# 本文の記法を書く

記法は、本文の中の変数、タグ、制御コードを見分けて、本文をトークンに分けます。トークンの種類は、検証（`builtin.placeholders` が基の言語との過不足を調べ、`builtin.maxLength` が本文だけを数える）と、画面の色分けに使われます。

記法が当たるのは、本文だけではありません。次の値も、同じ記法でトークンに分けます。

- バリデータが `columns` で名指しした列（値を持つ列と、計算列）のセルの値。`ctx.tokens` に入ります。
- 言語の「基にする列」（`basedOnColumn`）の値。検証の `ctx.base.tokens` に入り、編集画面の参照欄で色を分け、「原文の変数・タグ」のボタンになります。
- 編集画面と見比べる画面の参照欄に出す列の値（計算列など、文字の値）と、見比べる画面で開いたセルの値。色を分けて出します。

置き場所と読み込みの確かめ方は [PLUGINS.md の「作る手順」](../PLUGINS.md#作る手順)にあります。

## 実装する項目（TextSyntax）

| 項目 | 必須 | 型 | 意味 |
| --- | --- | --- | --- |
| `id` | 必須 | `string` | 登録 ID。設定の `syntaxes` に書く |
| `tokenize` | 必須 | `(text: string, ctx?: SyntaxContext) => TextToken[]` | 文字列をトークンに分ける |
| `usesGlossary` | 任意 | `boolean` | `true` なら、ホストが用語集を作って `ctx.glossary` に渡す（[用語を見つける記法](#用語を見つける記法)） |

`tokenize` が返すトークン（`TextToken`）の形は次のとおりです。

| 項目 | 型 | 意味 |
| --- | --- | --- |
| `kind` | `"text" \| "variable" \| "tag" \| "control"` | 本文、変数、タグ、制御コード |
| `value` | `string` | トークンの文字列 |
| `range` | `{ start: number, end: number }` | 引数の `text` の中の位置。UTF-16 の添字で、`end` の位置の文字は含まない |
| `term` | `{ resourceId?, source?, key }`（任意） | 用語集の用語に当たる部分の印。`kind` は `"text"` のままにする。画面はこの部分に下線の印を付ける |

`ctx`（`SyntaxContext`）は `{ language?, glossary? }` です。`language` は本文の言語の定義で、言語の分からない本文（言語を指定しない `tokens` の呼び出しなど）では `undefined` です。`glossary` は、記法が `usesGlossary: true` で、本文の言語が分かるときだけ入ります。

## tokenize の決まり

- `range` は重ならないようにし、前から順に並べます。範囲が正しくないトークン（前のトークンと重なる、`end` が `start` より小さい、`text` の長さを超える、整数でない）があると、「記法 "..." の結果の範囲が正しくありません」のエラーになります。
- トークンの間の隙間は、ホストが `"text"` のトークンで埋めます。変数やタグだけを返してもかまいません。
- `range` は、引数に渡された `text` の先頭を 0 とした位置で書きます。設定に複数の記法を書いた場合、2 つ目以降の記法の `tokenize` には、前の記法が `"text"` と判断した部分だけが 1 つずつ渡されます。本文全体の中の位置への換算は、ホストが行います。
- 空の本文に対しては、`tokenize` は呼ばれません。
- `term` の付いたトークンは、後ろの記法には渡されません。

## 例

`$[PLAYER]` の形の変数を `"variable"` として見つけます。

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

`loc-studio.project.json` の `syntaxes` の配列に、`id` を足します。前から順に適用されます。

```json
"syntaxes": ["builtin.braces", "builtin.tags", "mystudio.dollar"]
```

設定に `syntaxes` を書いていないプロジェクトでは、登録されたすべての記法が使われます。その場合は、ファイルを置くだけでこの記法も適用されます（`usesGlossary: true` の記法だけは、`syntaxes` に書いたときだけ使われます）。

フォーマットごとに記法を決めたいときは、フォーマットの `syntax` に記法の `id` を書きます（[format.md](format.md)）。その記法が登録されていなければ警告が出て、プロジェクトの既定の記法が使われます。

## 確かめ方

基の言語にある変数が訳文にないと、`builtin.placeholders` が指摘します。これを使って、記法が変数を見つけていることを確かめます。

サンプルプロジェクトのコピーの `Assets/Text/system/ui.csv` の末尾に、中国語の訳文にだけ変数がない行を足します。

```csv
UI_VAR,$[PLAYER]のターン,$[PLAYER]'s turn,轮到你了,$[PLAYER]の차례,
```

```sh
node apps/cli/dist/index.js validate --project <プロジェクト> --resources "**/ui.csv"
```

出力に次の行が出ます。

```
  error   UI_VAR  zh-Hans  builtin.placeholders  placeholder-missing  原文にある $[PLAYER] が足りません（原文 1 個、訳文 0 個）。
```

`syntaxes` から `mystudio.dollar` を外すと、この行は出なくなります。

## 用語を見つける記法

同梱の `builtin.glossary` は、用語集の用語を見つけて `term` を付ける記法です。使い方は [GLOSSARY.md](../GLOSSARY.md#本文の色分けを有効にする) にあります。自分で書くときは、`usesGlossary: true` を書き、`ctx.glossary.find(text, ctx.language.id)` の結果からトークンを作ります。

- `usesGlossary: true` の記法を使うと、ホストは用語集を作るために、すべてのリソースを読みます。用語集を使わない記法には書きません。
- `usesGlossary: true` の記法は、設定の `syntaxes` に書いたときだけ使われます（`syntaxes` を省いたプロジェクトでも、自動では使われません）。
- 用語の部分は、`kind` を `"text"` のままにして `term` を付けます。変数やタグとして数えるバリデータ（`builtin.placeholders` など）の結果を変えないためです。
- 変数やタグの中を用語として扱わないよう、設定の `syntaxes` では最後に置きます。
- 検証の結果は、用語集の中身が変わると確かめ直されます（サービス層は、用語集の中身から作った値を、結果のキャッシュと一緒に覚えています）。

## 参考になる実装

- `packages/builtin/src/syntax.ts`: 同梱の `builtin.braces`（`{name}`）、`builtin.printf`（`%s`）、`builtin.tags`（`<b>`）、`builtin.glossary`（用語）
- 同梱の実装が守っている決まりと、処理の流れの説明: [bundled-plugins/builtin/design.md](../bundled-plugins/builtin/design.md)、[bundled-plugins/builtin/implementation.md](../bundled-plugins/builtin/implementation.md)
