# @loc-studio/builtin の実装

`packages/builtin` のコードを変更する人に向けて、ファイル構成、各処理の流れ、テスト、変更時に揃えるものをまとめます。守っている設計上の決まりは [design.md](design.md) を参照してください。

## パッケージ

| 項目 | 内容 |
| --- | --- |
| 場所 | `packages/builtin` |
| パッケージ名 | `@loc-studio/builtin` |
| 依存 | `@loc-studio/sdk`（型と `RevisionConflictError`）、`picomatch`（glob の照合） |
| エクスポート | `builtinPlugin`（`Plugin` のオブジェクト）と、各ファイルの実装および補助関数 |
| ビルド | ルートの `npm run build`（`tsc -b`）。出力先は `packages/builtin/dist` |

`builtinPlugin` は設定を読まないため、関数ではなくオブジェクトのままエクスポートしています（プラグイン設定を使う同梱プラグインは `Plugin` を返す関数にします。`packages/plugin-llm` がその例です）。

```ts
export const builtinPlugin: Plugin = {
  name: "@loc-studio/builtin",
  version: "0.1.0",
  trees: [globTree],
  formats: [csvFormat, tsvFormat],
  syntaxes: builtinSyntaxes,
  validators: builtinValidators,
  sources: [dbSource, reviewSource],
  columns: builtinColumns,
};
```

登録するのは、サービス層（`packages/server/src/workspace.ts`）と CLI（`apps/cli/src/commands.ts`）です。どちらも `openProject` の `builtins` の先頭に `builtinPlugin` を渡します。

## ファイルの構成

| ファイル | 内容 | テスト |
| --- | --- | --- |
| `src/index.ts` | `builtinPlugin` の組み立てと、各ファイルの再エクスポート | |
| `src/glob-tree.ts` | ツリー `builtin.globTree`。`listGlobTree`、`readGlobTreeFile` | `glob-tree.test.ts` |
| `src/csv.ts` | フォーマット `builtin.csv` / `builtin.tsv`。`createDelimitedFormat`、`readDelimitedHeader` | `csv.test.ts`、`csv.perf.test.ts` |
| `src/encoding.ts` | 文字コードの読み書き（`decodeText`、`encodeText`、`parseEncodingOption`）。`index.ts` からはエクスポートしていない | `encoding.test.ts` |
| `src/syntax.ts` | 記法 4 つ（用語の `builtin.glossary` を含む） | `syntax.test.ts` |
| `src/csv-glossary.ts` | 用語ソース `builtin.csvGlossary` | `csv-glossary.test.ts` |
| `src/validators.ts` | バリデータ 5 つ | `validators.test.ts` |
| `src/db-source.ts` | 列ソース `builtin.db`。`namespaceOption` | `db-source.test.ts` |
| `src/review-source.ts` | 列ソース `builtin.reviews` | `review-source.test.ts` |
| `src/default-columns.ts` | 列 5 つ | `default-columns.test.ts` |
| `src/toolbar.ts` | 標準のツールバーの部品 23 個（`builtinToolbarItems`） | `toolbar.test.ts` |

パッケージの外から使われている関数は、`listGlobTree`、`readGlobTreeFile`、`readDelimitedHeader` の 3 つです。新しいプロジェクトを作成する処理（`packages/server/src/new-project.ts`）が、作成前にフォルダ内の既存ファイルとその見出しを確認するために呼び出します。この 3 つの引数や動作を変更するときは、呼び出し側も確認します。

## glob-tree.ts

- `listGlobTree(projectRoot, options)` は、`include` と `exclude` から picomatch の照合関数を作り（`dot: true`）、`walk` でフォルダを再帰的に走査します。`walk` は `readdir` の `withFileTypes` の結果でフォルダとファイルを判別します。シンボリックリンクはどちらにも該当しないため、何もしません。除外に一致したフォルダには入りません。子のないフォルダは結果に含めません。並べ替えには `byName`（フォルダが先。名前は `localeCompare` の `numeric`）を使います。
- リソースの `id` と `path` は、どちらもプロジェクトからの相対パス（`/` 区切り）です。
- `resolveInside(root, relPath)` は、相対パスを絶対パスに変換し、ルートの外に出ていないかを確認します。`read`、`readWithRevision`、`revision`、`create`、`write` のすべてがこの関数を通ります。
- リビジョンは、`stat` の `mtimeNs` と `size` を 36 進数にして `-` でつないだ文字列です。`fileRevision` はファイルがなければ `undefined` を返します。`readFileWithRevision` は 1 つのファイルハンドルで `stat` と `readFile` を呼びます。
- `write` は、同じフォルダに `.<ファイル名>.<乱数>.tmp` を書き、`expectedRevision` があれば `fileRevision` と比較してから `rename` します。失敗した場合は一時ファイルを削除します。`RevisionConflictError` はそのまま投げ直し、その他の失敗はファイルのパスを添えた `Error` にします。
- `create` は、パスの形式（空でない、`\` を含まない、`.` や `..` や空の部分がない）と、ツリーの対象に入ることを確認してから、`writeFile` の `flag: "wx"` で書き込みます。`EEXIST` は「… はすでにあります。」というエラーにします。
- `glossaryMatcher(options)` が `glossary` の glob の照合関数を作り、`resourceRef` が一致するリソースに `glossary: true` を付けます。`list`（`walk`）と `create` の両方が `resourceRef` を通ります。

## csv.ts

1 つのファイルに、字句解析、設定の読み取り、見出しと列の対応づけ、解析、書き戻し、新規作成がこの順で入っています。CSV と TSV の違いは、`createDelimitedFormat` に渡す `DelimitedFormatSpec`（`id`、区切り文字の既定、拡張子）だけです。

### 字句解析（scan）

`scan(text, delim)` は、文字列を `RawRecord` の配列に変換します。

- `RawCell` は、フィールドの生テキストの範囲（`start`、`end`。引用符を含む）、引用符付きかどうか、値を持ちます。
- `RawRecord` は、行の内容の範囲（`start`、`end`）、改行の直後の位置（`termEnd`）、開始行番号、フィールドの配列、空行かどうか、引用符が閉じていないかどうかを持ちます。
- 改行は LF、CRLF、CR を区別して数え、最も多い改行を `eol` として返します（1 つもなければ LF）。
- 「引用符が閉じていない」と「閉じ引用符の後ろに文字がある」の 2 つを、診断（警告）として返します。
- 区切り文字は 2 文字以上でも扱えます（`isDelimAt`）。

書き戻しでは、この範囲を使って元の文字列から生テキストを切り出します。値からテキストを作り直さないため、変更していないフィールドは 1 文字も変わりません。

### 設定の読み取りと、列の対応

- `resolveOptions(ctx, defaultDelimiter)` は、`ctx.options` の形式を確認して `ResolvedOptions` に変換します。型の合わない値に対しては、リソースのパスを添えた例外を投げます。`encoding` は `parseEncodingOption` に渡します。
- `buildLayout(headers, opts, ctx)` は、見出しと設定から `Layout` を作ります。`Layout` は、キー列の位置、言語ごとの本文列（`text`）、ファイル内の列（`meta`。キーは `列 ID` か `列 ID@言語 ID`）、安定 ID の列を持ちます。見出しにない列の位置は `-1` です。`text` に対応のない言語については、言語 ID と同じ見出しを探します。

`readTermOption` が `term` を読み取り、`keys` を picomatch の照合関数に変換します。用語の印の列は `buildLayout` が `layout.term` に設定します。印の値は `isTermMark` で判定します。新規作成（`createDocument`）では、用語の印の列の見出しも出力します（ファイル内の列と同じ見出しの場合は重複させません）。

### 解析（parseDocument）

`loadDocument` は、文字コードをデコードして `scan` を呼び、空でない最初の行を見出しとして `Layout` を作ります。`parseDocument` は、見出しより後の行を順に `EntryData` に変換します。キー列がなければ、エラーの診断を 1 件返して終了します。キーが空の行と重複した行は、警告を出して読み飛ばします。エントリの `location.line` には行番号を設定します。

### 書き戻し（Editor）

`applyChanges` は、変更がなければ `original.slice()` を返します。変更があれば、`loadDocument` で読み込み、`Editor` に変更を順に適用し、`output()` の文字列を `encodeText` でバイト列に変換します。

`Editor` は行を双方向リスト（`Item`）で保持します。行の並びの変更（追加と削除）を、行数によらないコストで処理するためです。

- `Item` は、元の `RawRecord`（追加した行にはない）、改行（`term`）、編集したフィールドの配列（`cells`。変更した行だけが持つ）を持ちます。`cells` のない行は、`output()` で元の文字列をそのまま出力します。
- `byKey` は、キーからその行（重複があれば文書順の配列）への索引です。先頭の行が有効なエントリです。先頭の行を削除すると、重複していた次の行が有効になります。
- `set` は、`columnMap` で変更先の列を決め、`ensureIndex` で列の位置を決め（見出しになければ `createColumn`）、`setCell` でフィールドの生テキストを差し替えます。引用符の有無は `toRaw` が決めます（元が引用符付きなら保ち、必要な場合は付けます）。
- `rename` は、キーのフィールドだけを差し替えて索引を付け替えます。`remove` は行をリストから外します。`add` は、見出しと同じ数の空フィールドを持つ行を作って値を入れ、`after` の行（なければ最後の空でない行）の後ろに挿入します。
- `createColumn` は、`addColumns` が `never` の場合と、見出しに同じ名前がすでにある場合に例外を投げます。追加位置は `baseWidth`（見出しの幅と最も長い行の幅のうち大きいほう）から順に割り当てます。追加した列は `created` に記録し、同じ見出しを 2 度追加しません。
- `output()` は、`all-rows` で列を追加した場合、各行を `padTo`（`baseWidth` と追加した列数の和）まで区切り文字で埋めます。変更していない行は、元の見出しの幅以上のものだけを埋めます。空の行と、引用符が閉じていない行は埋めません。
- 引用符が閉じていない行にフィールドを追加しようとすると、例外を投げます。閉じていない引用符の後ろに区切り文字を追加すると、区切り文字が値の一部になるためです。

変更は渡された順に適用します。キーを変更した後の `set` は新しいキーで行を探し、追加した行への `set` も適用できます。

### 新規作成（createDocument）

見出しと、渡されたエントリの行を作り、各行の末尾に LF を付けて `encodeText` でバイト列に変換します。`encoding` が `auto` なら UTF-8 で出力し、UTF-16 なら BOM を付けます。キーが空のエントリと重複したキーがあると例外を投げます。

### readDelimitedHeader

バイト列から見出し行の値だけを読み取ります。プロジェクト設定がまだない段階で呼ばれるため、`FormatContext` を引数に取りません。

## encoding.ts

- `parseEncodingOption(value, where)` は、設定の名前を `TextEncoding`（`utf-8`、`utf-16le`、`utf-16be`、`shift_jis`）か `auto` に変換します。別名の表（`ALIASES`）にない名前に対しては例外を投げます。
- `decodeText(input, encoding, what)` は、`TextDecoder` を `fatal: true`（読めないバイト列は例外）、`ignoreBOM: true`（BOM を文字として残す）で使います。BOM は自前で判定して取り除き、BOM の有無を返します。Shift_JIS の場合は、`encodeText` で書き戻した結果が元のバイト列と一致するかを確認します。
- `encodeText(text, bom, encoding)` は、UTF-8 を `TextEncoder` で、UTF-16 を自前のループで出力します。Shift_JIS は `shiftJisTable()` の表を引きます。
- `shiftJisTable()` は、文字から Shift_JIS のバイト列への変換表です。実行環境の `TextDecoder("shift_jis")` で、取りうるバイト列（1 バイトと 2 バイト）をすべてデコードして作ります。同じ文字に複数のバイト列がある場合は、先に見つかったほう（小さいほう）を使います。最初に使うときに 1 回だけ作成し、モジュールの変数に保持します。

変換表はパッケージ内には持っていません。読み込みに使うのと同じ、実行環境のデコーダから作ります。

## syntax.ts

`builtin.glossary` は、`ctx.glossary.find(text, ctx.language.id)` の結果を `term` 付きの `text` トークンにします。間の部分はコアが埋めます。

`tokenizeWith(text, pattern, kind, accept)` は、他の 3 つの記法に共通の処理です。正規表現に一致した部分を `kind` のトークンにし、その間を `text` トークンで埋めます。`accept` が `false` を返した一致は、トークンにせず本文に含めます（`builtin.printf` が `%%` に使います）。空文字列に対しては空の配列を返します。

## validators.ts

- `builtin.placeholders` は、`groupTokens` で本文以外のトークンを値ごとにまとめ、基準言語と数を比較します。不足している値ごとに `placeholder-missing` を 1 件、余分な値ごとに `placeholder-extra` を 1 件（位置は余分な最初の出現）返します。
- `builtin.tagBalance` は、タグのトークンを順に見て開始タグをスタックに積み、終了タグでスタックの先頭と名前を比較します。一致しなければ `tag-unexpected-close` を返し、最後にスタックに残ったものを `tag-unclosed` として返します。
- `builtin.maxLength` は、`resolveLimit` で上限を決めます（`options.max`、行の `meta[metaKey]` の順）。`count` が `"all"` の場合は、上限を超えた最初のコードポイントの位置を UTF-16 のインデックスで求めて `range` にします。
- `builtin.whitespace` は、先頭と末尾の空白を先に検出し、連続スペースはその内側だけを探します（前後の空白は別の指摘になるためです）。空白だけの値は、先頭の空白としてだけ指摘します。
- `builtin.untranslated` は、空の判定に `trim()` を使います。「原文と同じ」は、基準言語の `text` トークンに Unicode の Letter がある場合にだけ返します。

どのバリデータも `version` は `"1"` です。指摘結果が変わる修正をした場合は `version` を上げます（結果のキャッシュキーに含まれています）。

## db-source.ts と review-source.ts

- `namespaceOption(ctx, fallback, sourceId)` は `options.namespace` を検証します。2 つの列ソースが使います。
- `dbSource` は、`ctx.host.db.cells(名前空間)` の `get` と `set` を呼ぶだけです。空の配列を渡された場合は、DB を呼ばずに返します。`onEntriesChanged` は、`rename` のときだけ `renameEntry` を呼びます。
- `reviewSource` は 2 つのログを使います。投稿は `log(名前空間)` に `ReviewRecordData`（`verdict`、`comment`、`basisHash`）として、リンクは `log(名前空間 + ".links")` に `ReviewLinkData`（`reviewId`、`links`）として追記します。
- `load` は、`posts.latest(cells)` でセルごとの最新の投稿を取得します。返す値には、判定に加えて、投稿時刻と投稿者（`updatedAt`、`updatedBy`）、`basisHash`、空でないコメント（`comment`）を含めます。
- `listReviews` は、セルの投稿（新しい順）と同じセルのリンクを取得し、リンクを投稿 ID ごとにまとめて投稿に添えます。リンクが追加順に並ぶよう、新しい順の一覧を逆順にたどります。
- `addReviewLinks` は、投稿を ID で探し、リンクを投稿と同じセルに紐づけて追記します。投稿が見つからなければ例外を投げます。
- `postReview` は、判定が空なら例外を投げます。投稿のログに 1 件を追記し、返ってきたレコード（ID、投稿者、時刻を含む）を `ReviewPost` の形式に変換して返します。
- `onEntriesChanged` は、`rename` のときだけ、投稿とリンクの両方のログで `renameEntry` を呼びます。
- `save` は、空でない値を渡されると例外を投げます。

## default-columns.ts

列定義のオブジェクトが 5 つあるだけです。`builtin.length` の `compute` は、`Array.from(text ?? "").length` でコードポイント数を返します。定義は設定で `use` されるたびにコアが複製するため、プロジェクトの上書きによってこのファイルのオブジェクトが書き換わることはありません。

## toolbar.ts

標準のツールバーの部品の登録（`builtinToolbarItems`）です。要素は `{ id, label, group, component }` で、関数はありません。配列の順が、標準の並び（設定に `toolbar` がないプロジェクトのツールバーの並びで、設定の `show` と `hide` の土台）になります。ID は、`builtin.toolbar.` に `component` を付けたものにします（設定の `hide` が、ID の前半でまとめて消せるようにするためです）。

- `component` は、アプリに組み込みの部品の名前（SDK の `ToolbarComponentId`）です。中身は `apps/web/components/Toolbar.tsx` の `components` にあり、名前ごとに部品の中身を返します。`Record<ToolbarComponentId, …>` の型なので、名前を足して実装を書かないと、型の確認で失敗します。
- 設定の `toolbar` の解決（標準の並び、`hide` で消す、`show` で足す・移す、`base`、`group` の上書き、同じ `component` の 2 回目の除外）は、コアの `resolveToolbarItems`（`packages/core/src/ui-config.ts`）です。
- 切り替えの部品（行の高さ、検証表示、詳細）がツールバーに並んでいないときに、見え方を既定に戻す処理は、画面の `toolbarHas`（`apps/web/lib/client/ui-parts.ts`）と、それを使う `Studio.tsx` です。

## テスト

```sh
npx vitest run packages/builtin          # このパッケージのテスト
npm run test:perf                        # 時間の予算を見るテスト（csv.perf.test.ts を含む）
```

- `vi.mock` によるモジュールの差し替えは使っていません。ツリーは一時フォルダの実ファイルに対して動かします。列ソースは、コアのインメモリ DB（`createMemoryDb`）と実際のホスト（`createPluginHost`）に対して動かします。SQLite と Postgres のストアを通した確認は、サービス層のテストにあります。
- `csv.test.ts` には、固定の入力に対する確認に加えて、乱数で生成した変更を適用して結果を参照実装とバイト単位で比較するテストと、5 万行のファイルでのテストがあります。
- ファイルへのシンボリックリンクのテストは、リンクを作成できない環境（権限のない Windows など）では `it.skipIf` でスキップします。フォルダへのリンクのテストはジャンクションで作成するため、スキップしません。
- `csv.perf.test.ts` は時間の予算（5 秒）を確認するテストで、通常の `npm test` には含まれません。

このパッケージを対象にしたミューテーションテスト（`npm run test:mutation`）のミューテーション一覧は、次のファイルにあります。

| 一覧 | このパッケージの対象 |
| --- | --- |
| `scripts/mutations/more.mjs` | 文字コード（`encoding.ts`、`csv.ts`） |
| `scripts/mutations/structure.mjs` | リソースの作成（`glob-tree.ts`）、キーの変更への追従（`db-source.ts`） |
| `scripts/mutations/review-cell.mjs` | 最新の投稿のコメント（`review-source.ts`） |
| `scripts/mutations/new-project.mjs` | 見出しの読み取り（`csv.ts`） |

2026-11-18 に、Windows 11（Node.js 26.5.1）で `npx vitest run packages/builtin` を実行し、8 ファイルの 203 件が通り、1 件をスキップしました（スキップしたのは、シンボリックリンクの作成権限が必要なテストです）。

## 変えるときに揃えるもの

- **options を追加する、既定を変更する。** [settings.md](settings.md) の表と、[CONFIG.md](../../CONFIG.md) の同じ実装の表を更新します。フォーマットの options のうち、設定画面の「CSV / TSV 列マッピング」が編集するもの（`key`、`text`、`encoding`）を変更するときは、`apps/web/lib/client/config-edit.ts` とそのテストも更新します。
- **ツールバーの部品を追加する。** SDK の `ToolbarComponentId` に名前を足し、コアの `TOOLBAR_COMPONENTS`、画面の実装（`Toolbar.tsx` の `components`）、このパッケージの `toolbar.ts`（ID は `builtin.toolbar.` に名前を付けたもの）、期待値を書き下したテスト（`toolbar.test.ts`、`packages/server/src/summary.test.ts`、画面のテストの `STANDARD_TOOLBAR`）、[settings.md](settings.md#ツールバーの部品) と [CONFIG.md](../../CONFIG.md#toolbar) の表と「標準の並び」を揃えます。足した部品は、設定に何も書いていないプロジェクトにも、`hide` と `show` だけを書いたプロジェクトにも並びます。並べる位置を変えるときは、`toolbar.ts` の配列の順を変えます（`base` を `"empty"` にしていないすべてのプロジェクトの並びが変わります）。
- **実装を追加する。** `index.ts` の `builtinPlugin` に追加し、[README.md](../README.md) と [guide.md](guide.md) の一覧、[CONFIG.md](../../CONFIG.md) の同梱の表を更新します。`id` は `builtin.` で始めます。
- **列の定義や選択肢の既定を変更する。** 期待値を書き下したテスト（`default-columns.test.ts`、`packages/server/src/new-project.test.ts`）を更新します。選択肢の値（`todo`、`ok` など）は、この既定を使っているプロジェクトの共有 DB に、セルの値や投稿の判定として記録されています。値を変更するときは、記録済みの値がどうなるかを先に確認します。
- **バリデータの指摘が変わる修正をする。** `version` を上げます。`code` は、条件式の `issueCode`（[QUERY.md](../../QUERY.md#組み込みの欄)）と CLI の `validate` の集計にそのまま出力される値です。変更すると、利用者が書いた条件式が一致しなくなります。
- **フォーマットの書き戻しを変更する。** 「変更したフィールド以外は変えない」が保たれていることを、`csv.test.ts` のバイト単位で比較するテストで確認します。
- **新しいプロジェクトの雛形が使う関数を変更する。** `packages/server/src/new-project.ts` とそのテストを確認します。
- **振る舞いを追加したら、ミューテーションも追加する。** その振る舞いを決めている条件のミューテーションを、`scripts/mutations/` の一覧に追加します（[AGENTS.md のテストの決まり](../../../AGENTS.md#テストの決まり)）。

アプリのコード（コア、サービス層、画面）に、同梱の実装のための分岐を追加しないでください。同梱の機能も、拡張ポイントと設定の実装として書きます。

## この文書を書いたときに確かめたこと

ファイル構成、関数名、処理の流れは、2026-11-18 時点のソースを読んで記述しました。コードを実行して確認したのは、[guide.md の「確かめた範囲」](guide.md#確かめた範囲)と、上記のテストの実行です。ミューテーションテスト（`npm run test:mutation`）は、この文書のためには実行していません。
