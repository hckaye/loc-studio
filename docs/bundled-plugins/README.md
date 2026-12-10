# 同梱のプラグイン

loc-studio には最初から登録されているプラグインが 2 つあります。どちらもスタジオが作成するプラグインと同じ `Plugin` 形式で定義されており、同じ拡張ポイントに実装を登録します。プラグインフォルダに配置する必要はなく、画面・サービス層・CLI のいずれからプロジェクトを開いた場合でも `builtin` 層に登録されます。

| プラグイン | パッケージ | 登録する実装 |
| --- | --- | --- |
| `@loc-studio/builtin` | `packages/builtin` | フォルダを走査するツリー、CSV / TSV フォーマット、本文記法 4 種（変数、printf、タグ、用語）、バリデータ 5 種、列ソース 2 種（共有 DB、レビュー）、列 5 種（キー、本文、進捗ステータス、レビュー、文字数）、用語ソース 1 種（ツリー外の CSV / TSV）、標準のツールバーの部品 23 種（検索欄、列で絞り込む、行の高さなど） |
| `@loc-studio/plugin-llm` | `packages/plugin-llm` | LLM（OpenAI 互換 API）を使う生成器 2 種（機械翻訳、翻訳の評価）、それを使う列 2 種、プロンプトや用語集の使い方などの設定 7 項目 |

登録された実装のうち、実際に動作するのはプロジェクト設定の `use` で選択したものだけです。設定を書かなくても既定で使われるのは次の 4 つです。

- 設定に `tree` がないプロジェクトでは、`builtin.globTree` でリソースを探索します。
- 設定に `formats` がないプロジェクトでは、登録済みのすべてのフォーマット（同梱では `builtin.csv` と `builtin.tsv`）を拡張子で使い分けます。
- 同梱の部品（`builtin.toolbar.*`）は、設定に何も書かなくても、標準の並びでツールバーに表示します。設定の `toolbar` には、消す部品（`hide`）と足す部品（`show`）だけを書きます。
- 設定に `syntaxes` がないプロジェクトでは、登録済みのすべての記法（同梱では `builtin.braces`、`builtin.printf`、`builtin.tags`）を使用します。用語集を使う記法（`builtin.glossary`）は `syntaxes` に明記した場合のみ有効になります。

バリデータ、進捗ステータス列とレビュー列、および LLM 生成器は、設定で選択するまで動作しません。

## プラグインごとの文書

ドキュメントはプラグインごとに 4 種類に分かれています。

| 文書 | 対象読者 | `@loc-studio/builtin` | `@loc-studio/plugin-llm` |
| --- | --- | --- | --- |
| ユーザーガイド | プロジェクトを設定して使う人 | [builtin/guide.md](builtin/guide.md) | [llm/guide.md](llm/guide.md) |
| 設定項目 | 設定に書ける値と既定値を調べる人 | [builtin/settings.md](builtin/settings.md) | [llm/settings.md](llm/settings.md) |
| 設計 | 仕様の背景を知りたい人、同種のプラグインを書く人 | [builtin/design.md](builtin/design.md) | [llm/design.md](llm/design.md) |
| 実装 | このプラグインのコードを保守・修正する人 | [builtin/implementation.md](builtin/implementation.md) | [llm/implementation.md](llm/implementation.md) |

プロジェクト設定の全体は [CONFIG.md](../CONFIG.md)、画面の操作は [GETTING-STARTED.md](../GETTING-STARTED.md) を参照してください。このドキュメント群は同梱プラグインに関わる内容をプラグインごとに整理したものです。記述に食い違いがある場合は、型定義（`packages/sdk/src/types.ts`）と各プラグインのソースコードを正としてください。

## 登録された実装を確かめる

CLI の `plugins` コマンドで、読み込まれたプラグインと登録済みの実装一覧を確認できます。以下は `examples/sample-project` のコピーで実行した出力のうち、同梱プラグインに該当する部分です（2026-11-18、Windows 11、Node.js 26.5.1）。

```
$ node apps/cli/dist/index.js plugins --project <プロジェクト>
プラグイン:
  @loc-studio/builtin  0.1.0  [builtin]  (同梱)
  @loc-studio/plugin-llm  0.2.0  [builtin]  (同梱)
  ...

登録された実装:
  tree:
    builtin.globTree  <- @loc-studio/builtin [builtin]
  format:
    builtin.csv  <- @loc-studio/builtin [builtin]
    builtin.tsv  <- @loc-studio/builtin [builtin]
  syntax:
    builtin.braces  <- @loc-studio/builtin [builtin]
    builtin.printf  <- @loc-studio/builtin [builtin]
    builtin.tags  <- @loc-studio/builtin [builtin]
  source:
    builtin.db  <- @loc-studio/builtin [builtin]
    builtin.reviews  <- @loc-studio/builtin [builtin]
  column:
    builtin.key  <- @loc-studio/builtin [builtin]
    builtin.text  <- @loc-studio/builtin [builtin]
    builtin.textStatus  <- @loc-studio/builtin [builtin]
    builtin.reviewStatus  <- @loc-studio/builtin [builtin]
    builtin.length  <- @loc-studio/builtin [builtin]
    llm.translation  <- @loc-studio/plugin-llm [builtin]
    llm.evaluation  <- @loc-studio/plugin-llm [builtin]
  generator:
    llm.translate  <- @loc-studio/plugin-llm [builtin]
    llm.evaluate  <- @loc-studio/plugin-llm [builtin]
  validator:
    builtin.placeholders  <- @loc-studio/builtin [builtin]
    builtin.tagBalance  <- @loc-studio/builtin [builtin]
    builtin.maxLength  <- @loc-studio/builtin [builtin]
    builtin.whitespace  <- @loc-studio/builtin [builtin]
    builtin.untranslated  <- @loc-studio/builtin [builtin]
    ...
  toolbar:
    builtin.toolbar.search  <- @loc-studio/builtin [builtin]
    builtin.toolbar.scope  <- @loc-studio/builtin [builtin]
    builtin.toolbar.query  <- @loc-studio/builtin [builtin]
    ...
```

画面では上部バーの「プラグイン」ダイアログから同じ一覧を確認できます。

## 同梱の実装を置き換える

`builtin.` と `llm.` で始まる `id` は同梱プラグインが使用しています。プロジェクトやアプリのプラグインが同じ種類・同じ `id` の実装を登録すると、後から読み込まれた層の実装が同梱実装を上書きし、警告が出力されます（[plugins/loading.md](../plugins/loading.md#プラグインフォルダと層)）。挙動を差し替えたい場合は、別の `id` で実装を登録して設定の `use` にその `id` を指定するほうが、どちらの実装を使っているか設定から明確に判別できます。

## この文書群を確かめた範囲

- ユーザーガイドの手順と出力は、2026-11-18 に Windows 11（Node.js 26.5.1）上で一時プロジェクトを作成し、CLI で実行して確認したものです。実行した項目は各ガイドの「確かめた範囲」に記載しています。画面上の操作はこのドキュメント群の作成にあたっては再検証していません。
- 設定項目・設計・実装のドキュメントは同日のソースコードを読んで作成しました。執筆後、別の読み手がソースコードと 1 件ずつ突合するレビューを 1 回行い、見つかった誤りと言い過ぎ（22 件）および裏づけのない理由の記述（7 件）を修正しました。修正後の再レビューは行っていません。
- LLM プラグインの動作確認では実際の LLM API には接続せず、固定レスポンスを返すモックサーバーを使用しています。

## 自分でプラグインを書くとき

独自プラグインを作成する場合は [PLUGINS.md](../PLUGINS.md) と種類別のリファレンス（[plugins/](../plugins/)）を参照してください。同梱プラグインのソースコードは各拡張ポイントの実装例としても利用できます（各プラグインの設計・実装ドキュメントにファイル構成の案内があります）。
