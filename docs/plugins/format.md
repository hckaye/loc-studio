# フォーマットを書く

フォーマットは、リソースのバイト列とエントリ（キーと言語ごとの本文）を相互に変換する仕組みです。同梱の `builtin.csv` や `builtin.tsv` で扱えないファイル形式を読み書きしたい場合に実装します。

配置場所や読み込みの確認手順は [PLUGINS.md の「作る手順」](../PLUGINS.md#作る手順)を参照してください。

## 実装する項目（Format）

| 項目 | 必須 | 型 | 意味 |
| --- | --- | --- | --- |
| `id` | 必須 | `string` | 登録 ID。設定の `formats[].use` に指定する |
| `match` | 必須 | `(resource, head) => boolean` | このフォーマットが対象のリソースを扱えるかを返す。`head` はリソース先頭のバイト列（最大 4096 バイト）。拡張子や先頭バイトから判定する |
| `parse` | 必須 | `(input, ctx) => ParsedDocument` | バイト列をエントリの配列へ変換する。文字エンコーディングの判定もここで行う |
| `apply` | 必須 | `(original, changes, ctx) => Uint8Array` | 変更点を元のバイト列へ適用し、新しいバイト列を返す |
| `create` | 任意 | `(entries, ctx) => Uint8Array` | 新しいリソースのバイト列を生成する。画面からリソースを作成するとき、行のない状態（`entries` が空）で呼ばれる。未実装の場合、このフォーマットのリソースは新規作成できない |
| `syntax` | 任意 | `string` | このフォーマットの本文に適用する記法の `id`。省略時はプロジェクト既定の記法が使われる |

`parse` と `apply` に渡される `ctx`（`FormatContext`）のプロパティは次のとおりです。フォーマットには `ctx.host` は渡されません。

| 項目 | 型 | 内容 |
| --- | --- | --- |
| `resource` | `ResourceRef` | 対象のリソース（`id`、`path`、`name`） |
| `languages` | `LanguageDef[]` | プロジェクトの言語定義 |
| `options` | `Record<string, unknown>` | 設定の `formats[].options` に指定された値 |

## parse が返す値

`parse` は `{ entries, diagnostics? }` を返します。`entries` の各要素（`EntryData`）の構造は次のとおりです。

| 項目 | 必須 | 型 | 意味 |
| --- | --- | --- | --- |
| `key` | 必須 | `string` | 行のキー。リソース内で一意にする |
| `text` | 必須 | `{ [言語 ID]: string }` | 言語ごとの本文。存在しない言語は含めない |
| `stableId` | 任意 | `string` | キーが変更されても同じ行として追跡するための ID |
| `meta` | 任意 | `{ [列 ID]: unknown }` | ファイル内に含まれる行単位の列の値（`source: "file"` の列やバリデータが参照する） |
| `languageMeta` | 任意 | `{ [言語 ID]: { [列 ID]: unknown } }` | ファイル内に含まれる言語単位の列の値 |
| `location` | 任意 | `{ line: number }` | ファイル内の行番号（1 始まり） |
| `term` | 任意 | `boolean` | この行が用語であることを示す（[GLOSSARY.md](../GLOSSARY.md)）。同梱の CSV / TSV では `options.term` によって付与される。ホストは `apply` の `add` に `term` を付与しない |

壊れた行などファイル形式に関する警告は、`diagnostics`（`{ severity, message, line? }` の配列）として返します。返された内容は画面の「警告とエラー」に表示されます。

## apply が受け取る変更

`apply` の引数 `changes` は、次の 4 種類の変更を表すオブジェクトの配列です。

| `type` | 構造 | 意味 |
| --- | --- | --- |
| `set` | `{ type: "set", key, field, value }` | 値の変更。`field` は `{ kind: "text", language }`（本文）または `{ kind: "meta", column, language? }`（ファイル内の列） |
| `add` | `{ type: "add", after?, entry }` | 行の追加。`after` は挿入位置の直前にある行のキー |
| `remove` | `{ type: "remove", key }` | 行の削除 |
| `rename` | `{ type: "rename", key, newKey }` | キーの変更 |

`apply` では、変更があった部分だけを元のバイト列に反映します。変更していない部分のバイト列はそのまま維持してください（コメント、空行、改行コード、引用符の形式などを保つためです）。

本文を保存するときは `field.kind` が `"text"` の `set` が、ファイル内の列（`source: "file"`）を変更するときは `field.kind` が `"meta"` の `set` が渡されます。`add`、`remove`、`rename` は、画面で行の追加・削除・キー変更（サービス層の `editEntries`）を行ったときに渡されます。1 回の `apply` 呼び出しに、複数の変更が記述順で含まれる場合があります。

対応していない種類の変更を受け取った場合は、黙って無視せず原因が分かるメッセージとともに例外を投げてください。アプリは `apply` の戻り値を再解析し、行の並びが変更どおりになっているかを確認します。一致しない場合はリソースへ書き込まず、「フォーマット "..." は、行の追加・削除・キーの変更に対応していません」というエラーで処理を拒否します。

新しいリソースを作成するとき（画面のツリーの「＋」やサービス層の `createResource`）は、`create([], ctx)` が呼ばれます。`create` を実装していないフォーマットではリソースを作成できません。

行に安定 ID（`EntryData.stableId`）を付与しておくと、アプリ外でキーが書き換えられても同じ行として識別できます。アプリはリソースを読み込むたびに安定 ID とキーの対応を前回読み込み時と比較し、キーが変わった行のステータス、レビュー、変更履歴を新しいキーへ移行します。また、`location.line`（リソース内の行番号）は画面の詳細パネルに表示されます。

## 例

`KEY=本文` の形式を 1 行 1 エントリとして扱う単一言語のフォーマットです。本文の変更（`set`）のみに対応しています。

`loc-studio-plugins/keyvalue-format.ts`:

```ts
import { definePlugin } from "@loc-studio/sdk";
import type { EntryData, Format } from "@loc-studio/sdk";

// "KEY=本文" を 1 行 1 エントリにする、1 言語だけのフォーマット。
// 言語は options.language で指定する（省略時は設定の最初の言語）。
const dec = new TextDecoder("utf-8", { fatal: true });
const enc = new TextEncoder();

const keyValue: Format = {
  id: "mystudio.keyValue",
  match: (resource) => resource.path.endsWith(".kv"),
  parse(input, { languages, options }) {
    const lang = String(options.language ?? languages[0]?.id);
    const entries: EntryData[] = [];
    dec.decode(input).split(/\r?\n/).forEach((line, i) => {
      const eq = line.indexOf("=");
      if (line.trim() === "" || line.startsWith("#") || eq < 0) return;
      entries.push({ key: line.slice(0, eq), text: { [lang]: line.slice(eq + 1) }, location: { line: i + 1 } });
    });
    return { entries };
  },
  // 変更した行の「=」より後ろだけを書き換える。ほかの行は 1 バイトも変えない。
  apply(original, changes) {
    const lines = dec.decode(original).split("\n");
    for (const c of changes) {
      if (c.type !== "set" || c.field.kind !== "text") throw new Error(`mystudio.keyValue は本文の変更だけに対応しています（${c.type}）`);
      const i = lines.findIndex((l) => l.startsWith(`${c.key}=`));
      if (i < 0) throw new Error(`キー ${c.key} の行がありません`);
      const cr = lines[i]!.endsWith("\r") ? "\r" : "";
      lines[i] = `${c.key}=${String(c.value)}${cr}`;
    }
    return enc.encode(lines.join("\n"));
  },
};

export default definePlugin({ name: "mystudio-keyvalue", formats: [keyValue] });
```

## 設定

`loc-studio.project.json` の `formats` に追加します。新しい拡張子のファイルをツリーに表示するには、ツリーの `include` にもパターンを追加してください。

```json
"tree": { "use": "builtin.globTree", "options": { "include": ["Assets/Text/**/*.csv", "Assets/Notes/**/*.kv"] } },
"formats": [
  { "use": "builtin.csv", "match": "**/*.csv", "options": { "key": "ID", "text": { "ja": "JP", "JaEnglish": "EN", "zh-Hans": "CN", "ko": "KR" } } },
  { "use": "mystudio.keyValue", "match": "**/*.kv", "options": { "language": "ja" } }
]
```

リソースに適用するフォーマットは次の順序で決定されます。

1. 設定の `formats` を先頭から順に確認し、最初に一致したフォーマットを使用します。`match`（glob パターン）が指定されている要素はリソースのパスが glob に一致するかで判定し、`match` がない要素はフォーマットの `match()` を呼び出して判定します。
2. どのフォーマットにも一致しないリソースは読み込めません（「扱えるフォーマットがありません」というエラーになります）。
3. 設定に `formats` を記述していないプロジェクトでは、登録済みのすべてのフォーマットの `match()` で判定します。後から読み込まれた層のフォーマットが優先的に試されます。

## 確かめ方

サンプルプロジェクトのコピーに `Assets/Notes/notes.kv` を作成します（3 行目の末尾に空白を 1 つ入れています）。

```
# メモ
NOTE_A=最初のメモ
NOTE_B=末尾に空白 
```

`tree` コマンドでリソースが認識されていることを確認します。

```sh
node apps/cli/dist/index.js tree --project <プロジェクト>
```

```
SampleGame/
  Assets/
    Notes/
      notes.kv  2 件  [mystudio.keyValue]
    Text/
      ...
```

`validate --resources "**/*.kv"` を実行すると、同梱の `builtin.whitespace` が末尾に空白のある行を検出します。

```
  info    NOTE_B  ja  builtin.whitespace  trailing-space  末尾に空白があります。
```

書き戻し（`apply`）は、本文を変更するアクションを実行したあとに `save` で保存して確認します。[action.md](action.md) の `mystudio.trim` を配置し、次のコマンドを順に実行します。

```sh
node apps/cli/dist/index.js run mystudio.trim --project <プロジェクト> --resources "**/*.kv" --column text --languages ja
node apps/cli/dist/index.js save --project <プロジェクト>
```

保存後、`NOTE_B` の末尾の空白だけが削除され、`# メモ` のコメント行やほかの行が一切変化していないことを `cat -A` でバイト列レベルで確認しました。

## 参考になる実装

- `packages/builtin/src/csv.ts`: 同梱の CSV / TSV フォーマット。`set` / `add` / `remove` / `rename` のすべてと、ヘッダーにない列の追加（`addColumns`）に対応しています
- `examples/remote-project/loc-studio-plugins/remote-json.ts`: API の JSON 文書を扱うフォーマット。リソース ID に拡張子がないため、`match(resource, head)` で先頭バイトを検査しています
- 同梱実装の設計と処理の流れ: [bundled-plugins/builtin/design.md](../bundled-plugins/builtin/design.md)、[bundled-plugins/builtin/implementation.md](../bundled-plugins/builtin/implementation.md)
