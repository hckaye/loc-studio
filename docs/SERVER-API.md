# サービス層（`packages/server`）の仕様

画面（`apps/web`）と CLI（`apps/cli`）の `generate` / `run` / `status` / `save` / `set` は、このサービス層を経由して動作します（CLI の `plugins` / `tree` / `validate` / `whoami` は `@loc-studio/core` を直接使用します）。サービス層はフレームワークに依存しません。すべてのメソッドは、JSON にシリアライズできる引数を 1 つ受け取り、JSON にシリアライズできる値を返します。画面はこれを 1 つの RPC エンドポイント（`POST /api/rpc/<method>`）経由で呼び出します。Web モードのエントリポイント（`openServerRuntime`、認証、権限）と、HTTP エンドポイントおよびその保護（ホスト名、起動トークン、オリジン、ボディサイズの上限、HTTP ステータス）は [WEB-MODE.md](WEB-MODE.md#10-api実装者向け) を参照してください。

```ts
export function createWorkspace(opts: WorkspaceOptions): Promise<Workspace>;

export interface WorkspaceOptions {
  projectRoot: string;
  appDir?: string;            // この下の plugins/ がアプリ層のプラグインフォルダ
  userDataDir?: string;       // ローカル設定とその PC の DB の置き場所。既定は localSettingsPath() のフォルダ
  env?: Record<string, string | undefined>;
  cliSettings?: Record<string, unknown>;   // 起動引数由来のローカル設定（"user.name" など）
  sdkPath?: string;
  extraBuiltins?: BuiltinPlugin[];   // builtinPlugin と llmPlugin に加えて登録するもの。関数なら、設定の値を読む窓口（setup）を渡して呼ぶ
  revisionCheckIntervalMs?: number;  // リソースの版を確かめる間隔。既定 3000、0 で毎回
  pluginTrust?: "prompt" | "always"; // 既定 "prompt"（下の「プラグインの信頼」）
  localPlugins?: boolean;             // false で個人の設定フォルダ（local 層）のプラグインを読まない（Web モード）。既定 true
  userSettings?: UserSettingsStore;   // CallContext のある呼び出しで、ローカル設定の代わりに使う利用者ごとの設定（Web モード）
  webMode?: { allowedEnv: string[]; pluginDirRoots: string[]; sensitivePaths?: string[] };  // Web モード: ${env:} とホストの env に見せる名前、プロジェクトのプラグインフォルダの基準、伏せるパス
}
export interface UserSettingsStore { get(userName: string): Promise<Record<string, unknown>>; set(userName: string, values: Record<string, unknown>): Promise<void> }

export interface Workspace extends WorkspaceApi {
  readonly project: Project;  // @loc-studio/core
  waitForJob(id: string): Promise<JobInfo>;   // コマンドライン用。RPC では公開しない
  /** 独自描画のモジュール（.js / .mjs）。読み込んだ（信頼された）プラグインに登録されたものだけ。それ以外は undefined。RPC では公開しない */
  rendererModule(id: string): Promise<{ source: string; hash: string; contentType: "text/javascript" } | undefined>;
  /** fn を利用者 call の呼び出しとして実行する（dispatch が使う） */
  withCall<T>(call: CallContext, fn: () => Promise<T>): Promise<T>;
  /** 設定ファイルやコードの設定を信頼するまでの制限された状態か（下の「プラグインの信頼」） */
  readonly restricted: boolean;
  /** 管理者でない呼び出しに返す値から伏せるパスと、伏せたエラーの詳細を書く先（dispatch が使う） */
  redaction(): { paths: { prefix: string; label: string }[]; log(message: string): void };
  close(): Promise<void>;
}

/** RPC で公開するメソッド名の一覧（許可リスト）。 */
export const WORKSPACE_METHODS: readonly (keyof WorkspaceApi)[];

/**
 * RPC の口（rpc.ts）。WORKSPACE_METHODS にない名前は not-found。ApiError、StoreConflictError（→ conflict）、LockTimeoutError（→ locked）、その他（→ failed）をエラーの形にする。
 * call（Web モードの利用者）を渡すと、METHOD_CAPABILITIES で権限を確かめ（足りなければ forbidden）、呼び出しの間の記録をその利用者の名前で残す。
 * call がなければローカルモード（すべて許す。従来どおり）。
 */
export function dispatch(workspace: WorkspaceApi, method: string, params: unknown, call?: CallContext): Promise<{ result: unknown } | { error: { code; message; data? } }>;

export interface CallContext { user: { name: string; displayName?: string }; role: "viewer" | "translator" | "reviewer" | "manager"; languages?: string[]; admin?: boolean /* サーバーの管理者 */ }
```

引数のないメソッド（info など）も、RPC の都合上、引数を 1 つ受け取って無視します。

`createWorkspace` は次の順に処理します。

1. ローカル設定を読み込みます（`userDataDir` を指定した場合は `<userDataDir>/settings.json`、指定しない場合は `localSettingsPath(env)`）。
2. プロジェクト設定を読み込みます。
3. 設定の層（enforce / cli = `cliSettingsFromEnv(env)` + `cliSettings` / local / defaults / アプリの既定値）を構築し、ユーザー名を決定します（enforce と defaults は、プロジェクト設定の `localSettings` に由来します）。
4. 共有 DB とその PC の DB を開きます。共有 DB は、`storage.driver` が `"postgres"` の場合は `openPostgresStore`（`storage.url` と `storage.schema`。`url` の `${env:NAME}` を展開）、それ以外の場合は `openStore`（`storage.path`。省略時は `<projectRoot>/.loc-studio/meta.db`、`${env:NAME}` を展開）で開きます。その PC の DB は、常に SQLite の `<userDataDir>/projects/<projectRoot の SHA-256 の先頭 16 桁>/local.db` です。
5. `createPluginHost` でプラグインホストを作成します（db は共有 DB）。共有 DB とホストは同じ関数でユーザー名を取得するため、設定の変更は次の書き込みから記録に反映されます。
6. `openProject(projectRoot, { builtins: [builtinPlugin, llmPlugin, ...extraBuiltins], host, ... })` でプロジェクトを開きます。

## 用語

| 用語 | 意味 |
| --- | --- |
| セルの ID | entry スコープの列は `columnId`、language スコープの列は `columnId@languageId` |
| 本文の版 | 本文の SHA-256（16 進）。`basisHash` に使う |
| ドラフト | 未保存の本文の編集。その PC の DB の `cells("core.drafts")` に保存する |

## 型

```ts
export interface ProjectInfo {
  name: string;
  root: string;
  languages: LanguageDef[];
  columns: ColumnDef[];                       // 解決済み。並び順どおり
  languageSets: Record<string, LanguageId[]>;
  baseColumns: Record<LanguageId, string>;    // 言語の「基にする列」（basedOnColumn を解決したもの。言語の ID → 列の ID）。使えない指定と、本文の列を指した指定は入らない
  // progressUnit は進捗の数（stats の progress）の単位。progress は、設定の grid.progress で選んだ進捗の計算（登録されているときだけ）。あれば、ツリーの進捗は stats の custom を出す
  grid: { pinCommon: boolean; maxPinnedRatio: number; progressColumn?: string; progressUnit: "rows" | "characters" | "words"; progress?: { id: string; unit?: string } };
  user: { name: string; source: SettingSource; locked: boolean };
  storage: { path: string; shared: boolean };
  actions: ActionInfo[];
  reviewTargets: ActionInfo[];                // 設定 review.targets のレビュー先
  validators: { id: string; label: string }[];
  filters: { id: string; label: string; description?: string; scope: "entry" | "language" }[];   // 設定の filters で選んだ絞り込み。id は条件式の欄の名前で、RowFilter.named に書く ID
  blockComplete: Severity | false;
  warnings: string[];
  pluginErrors: PluginLoadError[];
  untrustedPlugins: number;                   // 信頼の確認を待っているプラグイン、コードの設定、設定ファイルの数
  restricted?: boolean;                       // 制限された状態（設定ファイルやコードの設定を信頼するまで）のとき true
  permissions: Permissions;  // 呼び出した利用者ができること（ローカルモードではすべて）。形は「Web モード」の節
  roles: { id: string; label: string }[];  // 割り当てに選べる役割
  editor: { referenceLanguages: LanguageId[]; referenceColumns?: string[]; count: { unit: "codepoints" | "utf16" | "bytes" | "width"; skipTokens: boolean } };  // 編集画面の設定（解決済み）
  renderers: { id: string; pluginName: string; hash: string }[];   // 読み込んだプラグインの独自描画。hash はモジュールのファイルの SHA-256
  toolbarItems: { id: string; label: string; pluginName: string; group: ToolbarGroupId; component?: ToolbarComponentId; hash?: string; options: Record<string, unknown> }[];   // ツールバーに並べる部品（標準の並びに、設定の toolbar の hide と show を当てたもの）。component はアプリに組み込みの部品の名前、hash はプラグインのモジュールのファイルの SHA-256（どちらか一方）
  ui: { hidden: UiPartId[] };              // 設定の ui.hide（表示しない画面の部品の ID。ツールバーのほかの部品）。知らない ID は除いてある
  favorites: ProjectFavorite[];            // 設定の favorites（プロジェクトのお気に入り）。使えないもの（形の誤り、誤った条件式）は除いてある
  changeSeq: number;
  localSettings: Record<string, unknown>;     // 解決済みのローカル設定の値（秘密情報は settings() と同じく伏せる）
}
export interface ActionInfo { id: string; label: string; icon?: string; target: Action["target"]; columns?: string[]; languages?: LanguageId[]; batch?: boolean }   // batch: 複数の行をまとめて受け取れる（runBatch がある）

export interface TreeNodeInfo { id: string; name: string; kind: "folder" | "resource"; children?: TreeNodeInfo[]; resource?: ResourceRef; unsaved?: number }

export interface ResourceStats {
  resourceId: string;
  entries: number;
  unsaved: number;
  /** enum 型の列（レビュー列を含む）ごと・言語ごとの進捗。complete の選択肢の数 / 全体。対象の値が変わった印の付いた値は complete に数えない。entry スコープの列は言語の位置に "*"。 */
  progress: Record<string /* columnId */, Record<LanguageId, { complete: number; total: number }>>;
  /** 設定の grid.progress で選んだ進捗の計算（ProgressCalculator）の結果。計算を選んでいるときだけ入る。計算に失敗したリソースでは空で、正しくない数を返した言語は入らない（警告に理由が出る）。 */
  custom?: Record<LanguageId, { complete: number; total: number }>;
  issues: { error: number; warning: number; info: number };
}

export interface IssueInfo { validatorId: string; code: string; message: string; severity: Severity; range?: { start: number; end: number }; fix?: { label: string; value: string } }

export interface CellInfo {
  value: unknown;                 // 本文はドラフトがあればドラフトの値
  saved?: string;                 // 本文のみ: リソースに保存されている値（ドラフトがあるとき）
  draft?: boolean;                // 本文のみ: 未保存
  draftBy?: string;               // 本文のみ: 未保存の編集を書いた人
  version?: number;
  updatedAt?: string;
  updatedBy?: string;
  comment?: string;               // 値に添えたコメント（レビュー列なら、最新の投稿のコメント。生成列なら、生成器が値に添えた説明。空なら付かない）
  stale?: boolean;                // basisHash が、対象の列のいまの値の版と違う（レビュー列、basis: "text" の列、生成列）
  needsRecheck?: boolean;         // 本文のみ: 最後に編集したあとで、基になる言語の本文が変わった
  issues?: IssueInfo[];           // 本文のみ
  generated?: "fresh" | "stale" | "missing";   // 生成列のみ
  error?: string;                 // 計算列のみ: compute が返した error、または投げた例外のメッセージ
  basisHash?: string;             // 値を付けた時点の対象の版（textVersion で全文を引ける）
  tokens?: TextToken[];           // 独自描画（renderer）を選んだ列のみ: 値を、プロジェクトの記法で分けたトークン（用語の印を含む）。値が空でない文字列のときだけ。rows、rowDetail、セルを 1 つ返す呼び出しで付く
}
export interface RowInfo { key: string; index: number; line?: number; stableId?: string; term?: boolean; cells: Record<string, CellInfo> }
// term: この行は用語（リソースが用語集か、フォーマットが EntryData.term を付けた）

export interface RowsRequest {
  resourceId: string;
  languages: LanguageId[];        // 表示中の言語だけ読み込む
  offset: number;
  limit: number;
  search?: string;                // キーと、表示中の言語の本文の部分一致（大文字小文字を区別しない）
  sort?: { cellId: string; dir?: "asc" | "desc" };   // 並べ替え。省略時はリソースの中の順。数値は数の順、選択式の列は選択肢の並び順、ほかは文字の順（文字の中の数字は数として比べる）。値のない行は最後
  filters?: { cellId: string; values?: unknown[]; contains?: string; empty?: boolean }[];   // 列の値での絞り込み。values: どれかと同じ（未設定は列の type.default とみなす）。contains: 値を文字にしたものに含む（大文字小文字を区別しない） empty: true は値が空のセル、false は空でないセル
  named?: string[];               // 設定の filters で選んだ絞り込みの ID。並べたものすべてに合う行（言語ごとの絞り込みは、表示中の言語のどれか）。ない ID は invalid
  onlyUntranslated?: boolean;     // 表示中の言語のどれかの本文が空
  onlyIssues?: Severity;          // 表示中の言語のどれかに、この重さ以上の問題がある
  onlyStale?: boolean;            // 表示中の言語に stale か needsRecheck のセルがある
  onlyUnsaved?: boolean;          // どれかの言語（表示していない言語も）に未保存の本文がある
}
export interface RowsResponse { total: number; totalAll: number; rows: RowInfo[]; revision?: string; diagnostics: Diagnostic[] }

export interface HistoryInfo { id: string; at: string; by: string; cellId: string; oldValue: unknown; newValue: unknown; cause: "manual" | "action" | "bulk" | "external" | "review" | "generate"; causeRef?: string }
export interface ReviewInfo extends ReviewPost { stale: boolean; warnings?: string[] /* 投稿直後の転載の問題 */ }

export interface SettingInfo { key: string; value: unknown; source: SettingSource; locked: boolean }
export interface PluginInfo { name: string; version?: string; layer: PluginLayer; path?: string; provides: Record<ExtensionKind, string[]> }
export interface JobInfo { id: string; kind: "generate" | "action" | "validate"; label: string; status: "queued" | "running" | "done" | "failed" | "cancelled"; total: number; done: number; failed: number; skipped: number; startedBy: string; startedAt: string; finishedAt?: string; error?: string }

/** 失敗は ApiError で投げる。RPC 層は { error: { code, message, data } } にして返す。 */
export class ApiError extends Error { code: "not-found" | "conflict" | "invalid" | "blocked" | "locked" | "failed" | "forbidden" | "unauthorized" | "throttled" | "untrusted"; data?: unknown }
// forbidden: 権限がない（Web モード） / unauthorized: ログインしていない・ログインの失敗 / throttled: ログインの失敗が続いた、混んでいる、ジョブが多すぎる（data.retryAfterMs があることがある。同じアドレスからのログインが重なったときは data.reason が "address-busy"） / untrusted: 制限された状態で使えないメソッド
```

## メソッド（`WorkspaceApi`）

### 読み取り


- `info(): ProjectInfo`
- `tree(): TreeNodeInfo[]`: 構造と未保存の件数のみを返す（高速）。
- `stats({ resourceIds }): ResourceStats[]`: `resourceIds` は 500 個まで（重複は除く。超えると `invalid`）。処理が重いため、画面はバックグラウンドで少しずつ呼び出す。結果は、リソースの版と DB の変更番号が変わらない間キャッシュする。
- `rows(req: RowsRequest): RowsResponse`: `limit` は 2000 までに切り詰め、`filters` は 50 個まで（超えると `invalid`）、`languages` の重複は除く。`where` は条件式で、かつ・または・否定を組み合わせられる（書き方は [QUERY.md](QUERY.md#条件式の書き方)。4,000 文字、条件 200 個まで。構文や列の誤りは、リソースを読み込む前に `invalid` になる）。列ソースの読み込みとバリデーションは、ページの分だけ行う。絞り込みがある場合に限り、必要な列の値を全行分読み込む。
- `rowDetail({ resourceId, key }): { row: RowInfo; languages: LanguageId[] }`: 全言語・全列。
- `history({ resourceId, key, cellId?, limit? }): HistoryInfo[]`: `limit` は 1000 までに切り詰める。
- `reviews({ resourceId, key, cellId }): ReviewInfo[]`
- `textVersion({ hash }): { text?: string }`: 本文の版（SHA-256）から、その時点の全文を `kv("core.text-versions")` で取得する。レビューの basisHash や履歴の版に使用する。
- `validateText({ resourceId, key, language, value }): IssueInfo[]`: 保存せずに 1 つのセルの本文を検証する（入力中の確認用）。バリデータ、記法、重要度の決定方法は保存済みの本文と同じで、基準言語の本文には現在の値（ドラフト込み）を使う。ドラフト、結果のキャッシュ、履歴、変更番号は変更しない。未知のキー・言語・リソースは `not-found`。
- `search({ query, languages?, limit? }): { resourceId: string; key: string; language?: LanguageId; snippet: string }[]`: リソースを横断する検索。
- `query(req: QueryRequest): QueryResponse`: リソースを横断して、条件に一致する行を数え、集計し、一覧にする。条件は `rows` と同じ（`search`、`filters`、`where`、`onlyUntranslated`、`onlyIssues`、`onlyStale`、`onlyUnsaved`。条件どうしは「かつ」）。`resourceIds` を省略すると、閲覧できるすべてのリソースが対象になる（10,000 個まで。閲覧できないリソースや存在しないリソースを指定すると `not-found`）。`resourceIds: []` は、リソースを読み込まずに条件の構文だけを検証する用途に使える。戻り値は、`matched`（一致する行の数と、原文の文字数・語数）、`totalRows`（対象の行の数）、`resources`（リソースごとの `matched` と `total`。一致する行が 0 のものも含む）、`unreadable`（読み込めなかったリソース。他のリソースの処理は続ける）、`groups`（`groupBy` を指定したときの集計）、`rows`（`offset` から `limit` 個。`limit` の既定値は 0 で、2000 までに切り詰める。並びはリソースの順、その中では行の順）。`cells` は返すセルの ID（500 個まで。省略時は `languages` のすべての列。キーの列は含めない）。`groupBy` は 4 つまでで、値が 1 つに決まる欄だけを使える（`textStatus@ja`、`resource`、`issues@en` など。言語を省略した言語ごとの列と `@any` / `@all` は `invalid`）。集計結果は、選択式の列は選択肢の順、`issues` は重要度の順、その他は値の順に並び、空の値は最後に 1 つの組としてまとめられる（`values` は `null`、`labels` は「（空）」）。原文の量は、最初の原文言語（`basedOn` のない最初の言語）の本文（未保存の編集を含む）で量る。
- `exportQuery(req: QueryRequest & { format: "csv" | "tsv"; table?: "rows" | "groups" }): { text: string; rows: number; truncated: boolean }`: `query` の結果を CSV / TSV の文字列に変換する。`table: "rows"`（既定）は、見出しが `resource`、`key`、セルの ID である行の一覧（200,000 行まで。超えると打ち切って `truncated: true`）。`table: "groups"` は、見出しが `groupBy` の欄、`rows`、`characters`、`words` である集計（`groupBy` がなければ `invalid`）。区切り文字、引用符、改行を含む値と、前後に空白のある値は引用符で囲み、行末は CRLF にする。BOM は付けない。
- `summary(req: SummaryRequest): SummaryResponse`: リソースを横断して、条件に一致する行を数え、集計の表にする。`SummaryRequest` は、`rows` と同じ条件（`RowFilter`）、`languages`（必須）、`resourceIds?`（省略時は見えるすべてのリソース）、集計の定義（`perLanguage?`、`groupBy?`、`counts?: { label, where }[]`、`calcs?: { label, expr, format?, digits? }[]`）。`perLanguage` が true なら、`languages` の言語を 1 つずつ集計し、言語ごとの行を返す（条件式、`groupBy`、`counts` の、言語を省略した言語ごとの列は、その言語の列になる）。`groupBy`（4 個まで）は欄の値の組ごとに行を分け、`counts`（30 個まで。`label` の重複は不可）は条件に一致する行の数を列に追加する。`calcs`（30 個まで。`label` は `counts` とも重複不可）は、計算式（`expr`）の結果を列に追加する。式には、`rows`、`characters`、`words`、`counts` と `calcs` の `label`、数、`+ - * /`、かっこ、`total(式)`（合計の行での値）、`subtotal(式)`（先頭の列の値が同じ行を合わせた値。先頭の列がなければ合計）を書ける（[QUERY.md の計算列](QUERY.md#計算列)）。結果は `{ columns: { kind: "language" | "group" | "rows" | "characters" | "words" | "count" | "calc"; id; label; format? }[]; rows: { values: unknown[]; labels: string[] }[]; total: { values; labels }; resources: number; unreadable }`。`values` は値そのもの（言語の ID、選択肢の値、数）、`labels` は表示名。計算列の列には `format`（`"number"` か `"percent"`）が付き、`values` は計算した数（0 で割ったときと、その結果を使った計算は `null`）、`labels` は `format` と `digits` で桁をそろえた文字（`"91.7%"`。`null` は `"-"`）になる。合計の行の計算列は、合計の行の数から計算する。`groupBy` がなければ、一致する行がなくても 1 行（言語ごとの集計なら言語ごとに 1 行）を返し、`groupBy` があれば、一致する行のある組だけを返す。形の誤りと条件式の誤りは `invalid`（`counts` の式の誤りには `counts[i]（見出し）:` を添える）。計算列の誤り（式の書き方、列にない名前、見出しの重複、互いを参照して輪になった計算列）も `invalid` で、`summary の calcs[i]（見出し）` を添える。
- `exportSummary(req: SummaryRequest & { format: "csv" | "tsv" }): { text: string; rows: number; truncated: boolean }`: `summary` の表を CSV / TSV の文字列に変換する。見出しは列の `id`（`language`、区切りの欄、`rows`、`characters`、`words`、`counts` の `label`、`calcs` の `label`）で、値は `values`。計算列だけは `labels`（桁をそろえた文字）を出力し、`null` は空にする。合計の行は含めない。
- `uiState(): { state: Record<string, unknown> | null }`: 画面の状態（開いていたリソース、絞り込み、並べ替え、列の表示、お気に入りの条件など）。その PC の DB（`local.db` の `kv("core.ui-state")`）にプロジェクトごとに保存する。Web モードでは、呼び出した利用者ごとに分ける。内容の形式は画面が決め、サービス層は関知しない。一度も保存していなければ `null`。
- `tokens({ resourceId, texts, language? }): TextToken[][]`: 本文を、そのリソースの記法でトークンに分割する（`texts` と同じ順・同じ数）。画面のハイライト表示と変数の挿入に使用する。`texts` は 200 個、合計 100 万文字まで。`language` を渡すと、本文をその言語のものとして分割し、用語集の用語のトークンに `term` が付く（用語の記法 `builtin.glossary` を使用している場合）。プロジェクトにない言語は `invalid`。
- `glossary({ languages?, text?, language? }): { terms: GlossaryTerm[]; matches? }`: 用語集（[GLOSSARY.md](GLOSSARY.md)）。`terms` の要素は `{ resourceId?, source?, key, text }`（リソースの用語は `resourceId`、用語ソースの用語は `source`）。`languages` で表記の言語を絞り込む。`text` と `language` を渡すと、その本文に出現する用語だけを出現順に 1 回ずつ返し、`matches`（`{ start, end, term }`。`term` は `terms` のインデックス）に位置を入れる。本文は未保存の編集を含む。役割の `resources` で閲覧できないリソースの用語は返さない。`text` のみ、`language` のみの指定と、未知の言語は `invalid`。
- `settings(): { local: SettingInfo[]; localFile: string; project: ProjectConfig; localScopes: { user; projectLocal; defaults; enforce }; projectBase: ProjectConfig; projectLocal: Record<string, unknown>; secrets: SecretInfo[]; projectFromCode: string[]; projectFromLocal: string[]; projectFile: string; projectLocalFile: string; available: { columns: { id; label?; kind; scope }[]; validators: { id; label }[] } }`: `SettingInfo` の `source` は `enforce` / `cli` / `local` / `projectLocal` / `defaults` / `app`（`projectLocal` は、プロジェクトフォルダの `loc-studio.local.json` の `settings` の欄）。`projectFromLocal` は、`loc-studio.local.json` の `project` の欄が上書きしている最上位キーで、`project` はその上書きを適用した値。`projectLocalFile` はそのファイルのパス（ファイルはなくてもよい。Web モードでは読み込まないため空文字）。設定画面が適用範囲ごとの値を表示できるよう、次の値も返す。`localScopes` は、ローカル設定のキーの適用範囲ごとの値（`user` は個人の設定フォルダ、`projectLocal` は `loc-studio.local.json` の `settings`、`defaults` と `enforce` はプロジェクト設定の `localSettings`。秘密情報は伏せ、信頼の記録は含めない）。`projectBase` は、`loc-studio.project.json` とコード設定の値（上書きを適用する前。Web モードの管理者以外には、`project` と同じく基盤項目を除く）。`projectLocal` は、`loc-studio.local.json` の `project` の欄。`secrets` は秘密情報の一覧で、`{ name, label?, description?, plugin?, user, projectLocal, env, source? }`（値は返さない。`label` などはプラグインの宣言 `Plugin.secrets`、`user` / `projectLocal` / `env` はその場所に値があるかどうか、`source` はプラグインが受け取る値の出所）。Web モードの呼び出しでは、`secrets` は空。`available` は、設定の `columns` / `validators` に名前（`use`）で指定できる、登録済みの列と検証（設定で使っていないものも含む）。設定画面が、追加できる列と検証の選択肢として使用する。制限状態では空
- `plugins(): { plugins: PluginInfo[]; dirs: { dir: string; layer: PluginLayer; exists: boolean }[]; errors: PluginLoadError[]; warnings: string[]; untrusted: { kind: "plugin" | "config" | "settings"; path: string; layer: PluginLayer; hash: string; files: string[]; summary?: SummaryRow[] }[] }`: `untrusted` は、信頼確認待ちのプラグイン、コード設定、設定ファイル（`files` はハッシュの対象にしたファイルの絶対パス）。`summary` は `kind: "settings"` の場合にのみ存在し、確認画面に表示する要約（`SummaryRow { label; value; host?; note? }`）。すべての基盤項目について、options を葉ごとに 1 行で出力する（`label` は「生成器 backTranslation の options.endpoint」のような項目のパス、`value` は JSON のスカラー。文字列は引用符付き）。値は展開前の記述どおりの形で、接続文字列のパスワードは `****` に伏せる。ネットワークの URL として解釈できる文字列には `host`（実際の接続先のホストとポート。`http:/host`、`http:\\host`、`user@host` の形でも実際の接続先を示す）を付ける。`postgres:` / `postgresql:` / `socket:` の URL では、`host` はドライバー（`pg-connection-string`）と同じ方法で求めた接続先で、クエリの `host` / `port` が `//` の後ろの指定より優先される。ソケットのディレクトリの場合はそのパスを、ホストやポートがない場合は既定の `localhost` / `5432` を出力し、それぞれに注記（PGHOST / PGPORT で変わることがある）を付ける。`hostaddr` は接続先を変えず（このアプリのドライバーは使用しない）、注記を付ける。クエリの `host`、`hostaddr`、`port`、`sslrootcert`、`sslcert`、`sslkey`、`options`、`service`、`target_session_attrs` は、いずれも「… の ?host」のような専用の行を必ず出力する。この求め方は、`packages/store/src/pg-destination.test.ts` が 16 個の URL で `pg-connection-string` の `parse()` と比較している。`note` は、URL のユーザー情報、環境変数で決まる接続先やパス、秘密情報の名前と思われる項目名（`secret`、`token`、`password`、`credential`、`api[-_]?key` を大文字小文字を区別せずに含むもの、英小文字か数字の後ろに大文字の `Key` で終わるもの（`apiKey`、`accessKey`）。`key`、`hotkey`、`monkey` は含まない）についての注記。制御文字と書字方向の制御文字は `<U+XXXX>` に置き換え、500 文字を超える値はマークを付けて切り詰める。1 つの項目で葉が 40 を超える場合は、最初の 40 行、残りの件数を示す行、残りのうち URL・パス・`${env:` を含む葉を出力する。ツリー、生成器、アクション、列ソース、レビュー先のいずれかがあれば、最後に秘密情報に関する行を追加する（`packages/core/src/settings-trust.ts`）。
- `pluginSettings(): PluginSettingsInfo[]`: 設定（`settings`）を宣言しているプラグインごとに、`{ plugin, version?, layer, file, items, problems }` を返す。`items` は宣言された項目で、`{ key, label, description?, type, options?, multiline?, default?, value?, stored, storedValue?, overridden?, localValue? }`（`value` はプラグインが受け取る値、`stored` は設定ファイルに値があるかどうか、`storedValue` は設定ファイルの値、`overridden` は `loc-studio.local.json` の `pluginSettings` がその項目を上書きしていて `value` がその値であること、`localValue` はその上書きの値、`multiline` は複数行の入力欄で編集する文字列の項目）。同梱の `@loc-studio/plugin-llm` もプロンプトなどの設定を宣言しているため、一覧に含まれる。`problems` は、使用しなかった値と、設定ファイルを読み込めなかった理由。`file` は設定ファイルのパスで、Web モードの管理者以外には空。制限状態では空の配列（[plugins/settings.md](plugins/settings.md)）
- `validate({ resourceIds?, languages? }): { resources: { resourceId: string; issues: (IssueInfo & { key: string; language?: string; cellId: string })[]; diagnostics: Diagnostic[]; error?: string }[]; summary: { error: number; warning: number; info: number; cells: number } }`: 一括バリデーション（CLI 向け）。省略時は全リソース・全言語。各リソースは最新の内容を読み直して検証する（本文はドラフト込み）。読み込めない・解析できない・未知のリソースは、そのリソースの `error` に出力し、他のリソースの処理は続ける。`cells` は問題が 1 つ以上あるセルの数。未知の言語は `invalid`。
- `jobs(): JobInfo[]`、`job({ id }): JobInfo`
- `changes({ since }): { changeSeq: number; changed: boolean; localSeq: number }`: 共有 DB の変更番号（changed は since と異なるかどうか）。`localSeq` は、このワークスペースを通した変更（ドラフトを含む）のたびに増えるメモリ上の番号。画面は数秒ごとに呼び出し、どちらかが進んでいれば表示中の行を再読み込みする。

### 書き込み


- `setText({ resourceId, key, language, value, baseValue? }): { cell: CellInfo; unsaved: number }`: ドラフトに積む。`baseValue`（編集開始時の値。ドラフトがあればドラフトの値）を渡すと、現在の値（ドラフト込み）がそれと異なり、かつ新しい値とも異なる場合は、上書きせずに `conflict` を返す（data: `{ value: いまの値, by?: 変えた人 }`。by はドラフトを書いた利用者、ドラフトがなければその本文の最後の履歴の利用者）。省略すると、この確認を行わずに上書きする。ドラフトには書いた利用者を記録する（`CellInfo.draftBy`）。保存済みの値と同じになった場合はドラフトを削除する。読み取り専用の言語（`editable: false`）は `blocked`。
- `discardDrafts({ resourceId, keys? }): { unsaved: number }`
- `save({ resourceId }): { saved: number; conflicts: { key: string; language: LanguageId }[] }`: ドラフトを `Format.apply` で書き戻し、`TreeProvider.write` で書き込む。外部で書き換えられていた場合は、読み直してからドラフトを適用し直す。ドラフト作成時の保存済みの値と現在のリソースの値が異なるセルは、競合として書き込まずに残す。書き込んだセルについては、履歴（cause: manual）と、基準言語の本文の版（needsRecheck 用）を記録する。
- `saveAll(): { resources: number; saved: number; conflicts: number; conflictList: { resourceId: string; key: string; language: string }[] }`
- `setCell({ resourceId, key, cellId, value, expectedVersion? }): CellInfo`: 列ソースに保存する。本文の列には使用できない（`setText` を使う）。`basis: "text"` の列では、その言語の本文の版を basisHash として付ける。版が一致しなければ `conflict`（data に現在の値）。`blockComplete` が有効で、complete の選択肢への変更であり、かつその言語の本文にその重要度以上の問題があれば `blocked`。履歴に記録する。
- `setCells({ resourceId, keys, cellId, value }): { updated: number; blocked: string[] }`: 複数行の一括変更（cause: bulk）。`blockComplete` でブロックされた行は書き込まず、`blocked` にキーを返す。
- `postReview({ resourceId, key, cellId, verdict, comment, forward? }): ReviewInfo`: レビュー列の列ソースの `postReview` を呼び出す。basisHash は対象の列（`of`）の現在の値の版。`requireComment` の選択肢でコメントが空なら `invalid`。履歴に記録する（cause: review）。その後、ローカル設定 `review.forwardOnPost` が `always` の場合、または `ask` で `forward` が true の場合に、設定 `review.targets` のレビュー先（`target: "review"` のアクション）へ転載する。転載に失敗しても投稿は失敗とせず、結果の `links` が増えないだけで、警告を `warnings` に残す。
- `forwardReview({ resourceId, key, cellId, reviewId, actionId }): ReviewInfo`: 手動の転載。`actionId` に指定できるのは、設定 `review.targets` にあるアクションのみ（登録されていても設定にないものは `not-found`）。すでにそのアクションのリンクがあれば何もしない。
- `runAction({ actionId, resourceId, keys?, filter?, cellId?, language?, batchSize? }): { matched?: number; message?: string; open?: ActionResult["open"]; patched: number; jobId?: string; errors?: string[] }`: `target` が cell / row の場合は各行に対して実行し、返された patches を `setText` / `setCell` と同じルールで反映する（cause: action）。selection / file / column は 1 回だけ呼び出す。対象が 20 行を超える場合はジョブにして `jobId` を返す。本文への patch は `setText` と同じくドラフトに積む（保存時の履歴の cause は action、causeRef はアクション id）。反映できなかった patch は `errors` に理由を返す（他の patch は反映する）。cell / row には keys か filter が必要で、cell / column には cellId が必要。`target: "review"` のアクションは forwardReview で使用する。`filter`（`RowFilter & { languages }`。`rows` / `query` と同じ条件）を渡すと、keys の代わりに、そのリソースの条件に一致する行を対象にする（cell / row は一致する行ごとに、selection は一致する行をまとめて 1 回）。結果の `matched` は、条件に一致した行の数。一致する行がなければ、アクションを呼び出さずに `{ patched: 0, matched: 0 }` を返す。keys と filter の併用、および file / column のアクションへの filter は `invalid`。リソースを横断して実行する場合は、呼び出し側が `query` の `resources`（一致する行のあるリソース）を順に処理する（画面の「一括アクション」と CLI の `run --where` がこの方法を取っている）。`batchSize`（1 以上 1000 以下の整数。既定値は 1）を 2 以上にすると、cell / row のアクションを、その行数ごとにまとめて `runBatch` で呼び出す（`when` が false の行はバッチに含めない）。`runBatch` のないアクション（`info().actions[].batch` が付かないもの）と、selection / file / column のアクションに 2 以上を渡すと `invalid`。ジョブの中では、失敗したバッチの行を `failed` に数えて次へ進む。ジョブでない場合、バッチの失敗は `failed`（どの行のバッチかを添える）。
- `generate({ columnId, scope: "cell" | "selection" | "resource" | "project", resourceId?, keys?, languages?, filter?, batchSize?, force?, overrides?, dryRun? }): { jobId?: string; total: number; cached: number; toRun: number; skipped: number; batchSize: number; params? }`: 生成列の生成。`dryRun` の場合は件数だけを返す。`total` は生成対象のセル、`cached` はそのうち結果がキャッシュにあるセル、`toRun` は実行するセル、`skipped` は範囲内で対象外になったセル（生成器の `input` が `null` を返したセルと、scope が resource / project の場合の、入力の `bulk` が `false` のセル）。`force: true` の場合は、キャッシュにあるセルも再生成し、結果を置き換える（`toRun` は `total` と同じになる。`true` / `false` 以外は `invalid`）。`overrides` は、その実行限りの値（生成器が `params` で宣言したキーと値）で、生成器の `options` に重ねて渡す。宣言にないキーと、種類の合わない値は `invalid`。`dryRun` の結果の `params` は、生成器が宣言した値の一覧（宣言がなければ含まれない。`default` は、変更しなかった場合に使われる値）。`filter`（`RowFilter & { languages }`。`rows` / `query` と同じ条件）を渡すと、scope が resource / project の場合に、条件に一致する行だけを対象にする（cell / selection との併用は `invalid`）。`batchSize`（1 以上 1000 以下の整数）は、生成器の `run` に 1 回で渡す入力の数で、省略時は生成器の `batchSize`（なければ 10）。結果の `batchSize` は、実行に使用する数（画面はこれを入力欄の初期値にする）。キャッシュにある分はスキップする。結果は `kv("core.generated")` に保存し、セルごとに「最後に使った鍵と入力の版」を `cells("core.generated-cells")` に保存する。1 件ずつ書き込むため、中断しても完了した分は残る。`total` は入力のあるセルの数（`input` が null のセルは数えない）。同じ入力のセルは 1 回だけ生成器に渡す。ジョブは、上の `batchSize` と、生成器の `concurrency`（既定値 1）、`retries`（既定値 0）に従い、`cancelJob` はバッチの合間に停止する。キャッシュキー ＝ SHA-256(版の印 ＋ 生成器 id ＋ version ＋ stableStringify(cacheParams(options)) ＋ stableStringify(入力))。生成列の `generator` は設定 `generators` の名前（なければ生成器の id として検索する）。
- `cancelJob({ id }): JobInfo`
- `editEntries({ resourceId, changes }): { entries: number; revision?: string }`: 行の追加・削除・キーの変更を行う。`changes` は `{ type: "add", key, after?, text?, meta? }`、`{ type: "remove", key }`、`{ type: "rename", key, newKey }` の配列（1000 個まで）で、記述順に適用し、直ちにリソースに書き込む。途中の変更を適用できない場合は、1 つも書き込まない（`failed`）。フォーマットが行の変更に対応していない場合も `failed` で、リソースは変更しない。キーの変更では、未保存の編集、履歴、要再確認の記録、生成の記録を新しいキーに移し、列ソースの `onEntriesChanged` を設定の名前ごとに 1 回呼び出す。削除では未保存の編集だけを破棄し、共有 DB の記録は残す。フックは `entries.change` と `resource.write`。
- `createResource({ path }): { resource: ResourceRef }`: 行のない新しいリソースを作成する（`Format.create` と `TreeProvider.create`）。`path` に指定できるのは、区切りが `/` の相対パスのみ（`..`、絶対パス、`\` は `invalid`）。すでに存在すれば `conflict`。ツリーまたはフォーマットが作成に対応していなければ `invalid`。役割の `resources` で閲覧できない場所は `forbidden`。

ジョブを作成するメソッド（`generate`、ジョブになる `runAction`）は、実行中・待機中のジョブが利用者ごとに 3 つ、ワークスペースごとに 20 個に達している場合、`throttled` になる。
- `setLocalSetting({ key, value }): SettingInfo[]`: 固定された項目は `locked`。`null` で削除。`user.name` を変更すると、以後の記録に反映される。`secrets.<名前>` は秘密情報（一覧では伏せる。プロジェクトのローカル設定と環境変数より優先される）。書き込み先は個人の設定フォルダの `settings.json` で、`loc-studio.local.json` は書き換えない。`review.forwardOnPost` は `always` / `ask`（アプリの既定）/ `never`。
- `setUiState({ state }): { saved: boolean }`: 画面の状態を保存する（`null` で削除）。オブジェクトでない値と、JSON にして 524,288 文字を超える状態は `invalid`。自分の状態だけを変更するため、閲覧のみの役割でも呼び出せる。
- `updateProjectSettings({ patch }): ProjectInfo`: `loc-studio.project.json` の最上位キーを置き換える（null で削除）。コード設定にあるキーは `locked`。`loc-studio.local.json` が上書きしているキーにも書き込める（その PC では、上書きを解除するまで上書きの値が使われる）。書き込み後、設定とプラグインを再読み込みする。再読み込みできない設定の場合は、ファイルを元に戻して `invalid`。`storage` の変更は、ワークスペースを開き直すまで反映されない。`"prompt"` の場合、更新のために読み込んだファイルの内容で基盤項目が信頼済みであれば、書き込み後の内容を自動で信頼する。読み込めない、または JSON として解析できないファイルの場合は、`failed` で何も書き込まない。書き込み前の内容が信頼済みでない場合（アプリの外部で変更されていた場合）は、patch は書き込むが信頼はせず、ワークスペースは制限状態に切り替わる（戻り値の `restricted` が `true`）。Web モードで `call.admin` でない呼び出しが変更できるのは、`name`、`languages`、`columns`、`validators`、`filters`、`validation`、`languageSets`、`grid`、`editor`、`localSettings` のみ。`storage`、`pluginDirs`、`tree`、`formats`、`syntaxes`、`sources`、`generators`、`actions`、`hooks`、`glossaries`、`review`、`roles`、`trust` を含む patch は全体を `forbidden`（`data.keys`）、設定にない項目は `invalid`（`data.keys`）。
- `updateProjectLocal({ settings?, pluginSettings?, project?, projectRemove? }): ProjectInfo`: プロジェクトフォルダの `loc-studio.local.json`（その PC 専用の上書き）を書き換える。`settings` はローカル設定と同じキー（秘密情報 `secrets.<名前>` を含む。`null` で削除）、`pluginSettings` は `{ プラグインの名前: { キー: 値 } }`（`null` で削除）、`project` はプロジェクト設定の最上位キー（`null` は「省略したことにする」上書き）、`projectRemove` は上書きを解除するキーの配列。指定したキーだけを変更し、未知の欄は残し、値がすべてなくなった場合はファイルを削除する。信頼の記録、空の秘密情報、宣言にないプラグイン設定のキー、種類の合わない値は、何も書き込まずに `invalid`（未知のプラグインは `not-found`）。保存後に再読み込みし、再読み込みできない内容は元に戻して `invalid`。確認モードでは、保存した内容を確認済みにする（保存前のファイルが確認済みであった場合に限る）。Web モードでは `forbidden`（[CONFIG.md](CONFIG.md#設定の画面から書く)）
- `setPluginSettings({ plugin, values }): PluginSettingsInfo[]`: プラグイン設定の値を、プロジェクトの `loc-studio-plugin-settings/<プラグインの名前>.json` に書き込む。`values` は「キー: 値」の形式で、`null` は値を削除する（既定値に戻す）。指定しなかったキーは変更しない。宣言にないキーや種類の合わない値が 1 つでもあれば、何も書き込まずに `invalid`。読み込まれていないプラグインや、設定を宣言していないプラグインは `not-found`。値がすべてなくなった場合は、ファイルを削除する。保存後に設定とプラグインを再読み込みし、保存後の一覧を返す。確認モードでは、保存前の設定が確認済みであった場合に限り、保存後の内容を確認済みとして記録する
- `reloadPlugins(): ProjectInfo`
- `trustPlugins({ items: { path, hash }[] }): ProjectInfo`: `plugins().untrusted` のプラグイン、コード設定、設定ファイルを信頼する。`hash` には、利用者が確認した時点の値（`untrusted[].hash`）を渡す。現在のハッシュと異なれば `conflict`（`data: { path, hash: いまのハッシュ }`）。確認待ちでないパスは `not-found`。古い `{ paths }` の形式は `invalid`。ハッシュをローカル設定 `plugins.trust` に記録して再読み込みする。
- `untrustPlugins({ paths }): ProjectInfo`: 信頼を取り消して再読み込みする（記録のないパスは無視する）。
- `reloadResource({ resourceId }): { revision?: string }`: キャッシュを破棄して再読み込みする。

## 実装の決まり

- リソースの読み書きは、`project.readDocument` / `project.applyChanges` など `Project` 経由でのみ行う。`fs` でリソースに直接アクセスしない（リソースがネットワーク越しにある実装でも動作するようにするため）。
- 解析したドキュメントはリソースごとにキャッシュする。読み込みには `project.readDocument` を使う（内容と版を一緒に返す。`TreeProvider.readWithRevision` があれば 1 回の呼び出し、なければ `revision` → `read`）。
- 版の確認（`TreeProvider.revision`）は、リソースごとに `revisionCheckIntervalMs`（既定値 3000 ミリ秒）に 1 回まで。その間の `rows` / `rowDetail` などはキャッシュを使用する（ネットワーク越しのリソースで、表示のたびに API を呼び出さないようにするため）。0 を指定すると毎回確認する。`save`（およびファイル内の列の書き込み）は毎回読み直し、`reloadResource` は必ず読み直す。版が変わっていれば読み直す。`revision` のない実装では、明示的な再読み込みと保存のときにのみ更新する。
- 書き込みは、読み込み時の版を `expectedRevision` に指定して `project.writeBytes` で行う。TreeProvider が `RevisionConflictError` を投げた場合に限り、読み直して適用し直す（初回を含めて 3 回まで。超えると `conflict`）。その他の失敗（認証、通信、5xx など）は再試行せず、直ちに `ApiError("failed")` にする（メッセージに TreeProvider のメッセージをそのまま含める）。どちらの場合もドラフトは削除しない。プラグインの SDK が別のモジュールとして読み込まれることがあるため、判定には `instanceof` に加えてエラーの `name` も使用する。
- 5 万行のリソースで `rows`（絞り込みなし、limit 200）が 100 ミリ秒程度で返ること。行ごとに DB を呼び出さず、ページ単位でまとめて呼び出す。
- 生成列の値と状態は `rows` で一緒に返す（キャッシュにあれば値、入力の版が異なれば stale）。
- 履歴は `host.db.log("core.history")` に cell 付きで追記する。本文の版の内容は `kv("core.text-versions")`（鍵 ＝ 版、値 ＝ 全文）に保存し、レビューや履歴から「その時点の本文」を取得できるようにする。
- ユーザー名は `resolveUserName` で決定する（enforce、cli、local、defaults、PC 名の順に探し、最初に見つかったものを使う）。記録には、その時点の名前を文字列として残す。
- 同時に 2 つの書き込みが実行されてもデータが壊れないよう、リソースごとの保存は直列化する（setText / discardDrafts / save / ファイル内の列の書き込み）。
- ドラフト: `cells("core.drafts")`（その PC の DB）、セル ＝ リソース ＋ キー ＋ 本文の列 ＋ 言語、値 ＝ `{ value, savedHash, cause, causeRef? }`。savedHash はドラフト作成時の保存済みの本文の版。CellStore には削除操作がないため、削除したドラフトは値 null で上書きする。保存時は毎回リソースを読み直し、現在の本文の版が savedHash と異なり、かつドラフトとも異なるセルを競合とする（現在の本文がドラフトと同じであれば、競合とせずにドラフトを削除する）。書き込み前に版が変わった場合（`RevisionConflictError`）は、読み直して適用し直す（上記のルール）。
- 要再確認: 訳文（`basedOn` のある言語）を保存したとき、保存後の基準言語の本文の版を共有 DB の `cells("core.text-basis")` に記録する。記録があり、現在の（保存済みの）基準言語の本文の版と異なれば `needsRecheck`。ツールで保存していない訳文には付けない。設定の `validation.recheck` が `false` の場合、記録は続けるが、`needsRecheck` は付けず、`onlyStale` の絞り込みの対象にもしない。
- stale: レビュー列では、最新の投稿の basisHash と、対象の列（`of`）の同じ言語の現在の値の版（本文と文字列の値はそのままの SHA-256、それ以外の値は stableStringify した値の SHA-256）を比較する。`basis: "text"` の列では、同じ言語の本文（ドラフト込み）と比較する。basisHash のない値は stale にしない。
- 値のない enum の列は `type.default`（版なし）として返す。
- 列ソースがファイル（`source` なし、または `"file"`）の meta 列は `setCell` で直ちにリソースに書き込む（`expectedVersion` は使用しない）。
- レビュー先への転載は `kv("core.review-forwards")`（鍵 ＝ 投稿 id ＋ アクション id）に記録し、同じアクションへの 2 回目の転載は行わない。
- 完了したジョブは共有 DB の `log("core.jobs")` に記録する。ジョブは 1 つずつ実行する。
- `storage: { driver: "postgres", url: "${env:…}", schema? }` の場合は、共有 DB を `openPostgresStore` で開く（その PC の DB は SQLite のまま）。`url` がなければ、開く時点でエラーになる。`info().storage.path` は接続文字列（パスワードは `****` に伏せる）、`shared` は `true`。
- 計算列（`kind: "computed"`）: `rows` / `rowDetail` で返す行についてのみ `column.compute` を呼び出す（entry スコープは行に 1 回、language スコープは表示中の言語ごと。`text` はドラフト込みの本文、`options` は列の `options`）。結果の `value` を `CellInfo.value` に、`error` を `CellInfo.error` に設定する。`compute` が例外を投げた場合は、そのセルだけを `error` にして表は返す。読み取り専用（`setCell` は `invalid`）で、`filters` に使用できる（絞り込み時は対象の全行で計算する）。
- `localSettings.enforce` に固定できない項目（`secrets.*`、`plugins.trust*`）があれば、無視したうえで `ProjectInfo.warnings` に名前を出力する。

## Web モード（呼び出しごとの利用者と権限）

詳細は [WEB-MODE.md](WEB-MODE.md) を参照してください。サービス層でのルールは次のとおりです。

- `dispatch(ws, method, params, call)` は、まず `METHOD_CAPABILITIES[method]` の権限を役割が持っているかを検証し、次に `ws.withCall(call, …)` の中でメソッドを呼び出す。呼び出しの間（そこから開始されたジョブも含む）、共有 DB・その PC の DB・プラグインのホストのユーザー名は `call.user.name` になる（AsyncLocalStorage）。
- 書き込みの直前にも、役割と言語の制限を検証する（アクションの変更点にも同じルールを適用し、許可されない変更点は `errors` に入る）。
- `call.admin` でない呼び出しの結果とエラーは伏せる（`packages/server/src/redact.ts`。内容は [WEB-MODE.md の 8 章](WEB-MODE.md#8-ローカルモードとの違い)）。
- `setLocalSetting` は利用者ごとの設定（`userSettings`）に書き込む。`user.name` と `secrets.*` は `forbidden`。`settings().localFile` は空文字。`user.name` は `{ value: アカウント名, source: "enforce", locked: true }`。
- `cancelJob`: 他の利用者が開始したジョブを取り消せるのは、`manage` 権限を持つ役割のみ（それ以外は `forbidden`）。
- 役割の定義は `ws.roles()` で取得する（同梱の役割に、設定の `roles` を重ねたもの）。`dispatch` はこれを使ってメソッドの権限を検証し、`withCall` が呼び出しの間の役割の定義として設定する。設定にない役割では、すべてのメソッドが `forbidden` になる。`call.admin` は、役割の定義に関係なくすべての操作ができる。
- 役割の `resources` で閲覧できないリソースは、`ctx.docs.resource()` が `not-found` にする（リソースを受け取るメソッドは、必ずここを経由する）。ツリー、検索、統計、一括バリデーション、プロジェクト全体の生成、`host.project.resources()` は、閲覧できるリソースだけを対象にする。
- `ProjectInfo.permissions` は `{ role, roleLabel?, can: { edit, review, run, structure, manage }, unrestricted?, languages?, editColumns?, reviewColumns?, actions?, generators? }`。`unrestricted` は、ローカルモードとサーバー管理者の場合に `true`（役割の定義と選択肢の `roles` による制限を受けない）。`ProjectInfo.roles` は、割り当てで選択できる役割の `{ id, label }` の一覧。
- フックが返した変更（`cause: "hook"`）は、役割と選択肢の `from` / `roles` を検証せずに反映する。記録に残る名前は、きっかけとなった利用者のまま。

## 独自描画（CellRenderer）

- 列の `display`（`"link" | "progress" | "color" | "tags"`）と `renderer`（プラグインが登録した CellRenderer の id）は `info().columns` にそのまま含まれる。未登録の `renderer` は警告になる。
- `info().renderers` は、読み込み済みの（信頼された）プラグインの独自描画。モジュールのファイルが .js / .mjs でないもの、プラグインフォルダの外を指すもの（シンボリックリンクの実体も確認する）、読み込めないものは、一覧に含めずに警告にする。
- `Workspace.rendererModule(id, kind?)` は、そのファイルの内容だけを返す。`kind` は `"renderer"`（既定。独自描画）か `"toolbar"`（ツールバーの部品）で、種類の違う ID は返さない（画面はこれを URL で配信し、`import()` する。`hash` はキャッシュの識別に使用する）。
- `info().toolbarItems` は、ツールバーに並べる部品。土台は標準の並び（同梱の層のプラグインが登録した部品を、登録の順に）で、設定に `toolbar` がなければ、そのまま返す。設定の `toolbar` の `hide` に当てはまる部品（ID が同じか、ID がその値に `.` を付けたもので始まるもの）を土台から除き、`show` の部品を、土台のあとに書いた順で足す。土台にある部品を `show` に書くと、土台から外して、書いた位置に移す。`base` が `"empty"` なら、土台は空になる（部品は、読み込み済みの（信頼された）プラグインのもの）。`group` は、設定の `group`、なければ部品の `group`、どちらもなければ `"plugins"`。登録されていない ID、同じ `component` の 2 回目、モジュールを配信できない部品（独自描画と同じ条件）は、一覧に含めずに警告にする。アプリに組み込みの部品（`component`）には、配信するモジュールがない（`rendererModule(id, "toolbar")` は `undefined`）。
- `info().favorites` は、設定の `favorites` のうち、形が正しく、条件式（`where` と、集計の `groupBy`、`counts`）と計算式（集計の `calcs`）を解釈できたもの。使えないものは、`設定の favorites の "<id>"（<名前>）は使えません: <理由>` の警告にして除く。集計の定義の形の誤り（計算列の式の誤り、計算式に書いた列にない名前を含む）は、設定を読み込むときに確かめ、`設定の favorites[i]（"<id>"）の summary の calcs[j]（<見出し>）の式 … このお気に入りは使いません。` の警告にして除く。`view` は、`"grid"` のときは省略し、`summary` があれば `"summary"` になる。
- `info().ui.hidden` は、設定の `ui.hide` のうち、画面の部品の ID として知っているもの。画面の表示だけを決め、権限には影響しない。

## 新しいプロジェクトの作成

この時点ではプロジェクトがまだ存在しないため、`WorkspaceApi` のメソッドではなく、パッケージの関数として公開しています（`packages/server/src/new-project.ts`）。画面のローカルモード（`POST /api/session/inspect`、`POST /api/session/create`）と CLI の `init` が呼び出します。Web モードの画面からは呼び出せません（どちらのエンドポイントも 403）。

- `inspectProjectFolder({ root, encoding? }): FolderInspection`: 作成前にフォルダを調べる。何も書き込まない。`root` は絶対パス（相対パスは `invalid`）。フォルダが存在しなければ `exists: false`（失敗にはしない）。フォルダでないものは `invalid`。すでに `loc-studio.project.json` か `loc-studio.config.*` があれば、その名前を `configFile` に入れる。CSV / TSV は、同梱のツリー（`builtin.globTree`）の既定と同じルールで探索し、件数を `totalResources` に、先頭 30 個の見出し行を `resources[].headers` に入れる。読み込めないファイル（文字コードが異なるなど）は、`resources[].error` に理由を入れて処理を続ける。`encoding` は同梱の CSV / TSV と同じ値（`auto` / `utf-8` / `utf-16le` / `utf-16be` / `shift_jis`）。
- `buildProjectConfig(input): object`: 設定を組み立てるだけで、書き込みは行わない。
- `createProject(input, { localSettingsFile? }): { root, configFile, config, firstResource?, trusted }`: フォルダがなければ作成し、`loc-studio.project.json` を書き込む。すでに設定ファイルのあるフォルダは `conflict` で、設定ファイルは変更しない。入力に誤りがあれば `invalid` で、フォルダも作成しない。
  - `input.name`（必須）、`input.languages`（`{ id, label?, basedOn?, pinned? }` の配列。1 つ以上）。言語 ID は、半角英数字で始まり、英数字と `-` `_` のみで構成される 40 文字以内の文字列。`any` と `all`（条件式の予約語）は使用できない。`label` が空の場合は ID を使用する。
  - `input.statusColumn` / `input.reviewColumn`（既定では有効）: 同梱の進捗列とレビュー列を `columns` に追加する。両方を無効にすると `columns` を出力しない（キーと本文だけになる）。
  - `input.whitespaceValidator` / `input.untranslatedValidator`（既定では有効）: 同梱の空白の検証（`builtin.whitespace`）と未翻訳の検証（`builtin.untranslated`）を `validators` に追加する。両方を無効にすると `validators` を出力しない。
  - `input.mapping`（`{ key?, text?, encoding? }`）: 既存の CSV / TSV の列マッピング。既定（先頭の列がキー、言語 ID と同じ見出しが本文、文字コードは `auto`）と異なる部分がある場合にのみ、`formats` に `builtin.csv` と `builtin.tsv` を同じ `options` で出力する。同じ見出しを 2 つの役割に使うと `invalid`。
  - `input.firstResource`: 最初に作成するリソースのパス。形式（相対パス、`.csv` か `.tsv`）を検証して返すだけで、作成は呼び出し側が、開いたワークスペースの `createResource` で行う（フックとフォーマットを経由させるため）。
  - `localSettingsFile` を渡すと、書き込んだ設定ファイルに基盤項目（`formats`）がある場合に、そのハッシュをローカル設定 `plugins.trust` に記録する（`trusted: true`）。記録するのは、いま書き込んだ内容のハッシュのみ。

雛形に含めるのは、利用者が選択した言語と、同梱実装の選択のみとします（[ARCHITECTURE.md の 8 章](ARCHITECTURE.md#8-決め打ちにしているもの)）。

## プラグインの信頼

プロジェクトを開くと、プラグインフォルダのコードとコード設定（`loc-studio.config.*`）が実行されます。設定ファイル（`loc-studio.project.json`）は、保存先、プラグインフォルダ、外部の接続先、参照する環境変数を決めます。`pluginTrust: "prompt"`（既定。画面のローカルモード）では、project 層と local 層のプラグイン、コード設定、設定ファイルの基盤項目を、利用者が信頼するまで使用しません（コードは import せず、設定は展開も接続も行いません）。builtin 層と app 層（管理者がアプリと同じ場所に配置したもの）は常に読み込みます。`"always"` では、すべてを確認なしで読み込みます（CLI と Web モード）。

- 信頼は、ローカル設定 `plugins.trust` に `{ [projectRoot]: { [パス]: ハッシュ } }` の形式で記録する（固定できない項目。`settings()` の一覧と `ProjectInfo.localSettings` には含めず、`setLocalSetting` でも変更できない）。現在のハッシュが記録と一致する場合にのみ読み込むため、書き換えられたものは再確認が必要になる。
- コードのハッシュは core の `packages/core/src/code-graph.ts` が計算する。フォルダ形式のプラグインでは、フォルダ内のすべてのファイル（`node_modules` を含む）が対象。シンボリックリンクは実体で確認し、フォルダの外を指していればエラー。単一ファイルのプラグインでは、そのファイルと、相対 import を推移的にたどったファイル（import した JSON なども含む）が対象で、いずれもプラグインのファイルがあるフォルダ内にあることが条件。コード設定にも同じルールを適用し、基準はプロジェクトフォルダ。
- import は構文解析で検出する（`acorn`。TypeScript は `module.stripTypeScriptTypes` で型を取り除いてから解析する）。解決はローダー（jiti）と同じ手順で行い、実体のパスが基準フォルダ内にあることを確認する。指定子として許可するのは、Node の組み込みモジュール、`@loc-studio/sdk`（この名前のみ）、基準フォルダ内に解決されるパッケージのみ。絶対パス、URL、`..` を含むパッケージ名は許可しない。
- 読み込むファイルを事前に特定できない記述はエラーにする（ファイル名と行番号付き）: 引数が文字列でない `import()` / `require()`、値として使う `require`、引数が文字列でない `require.resolve`、`module.require`、`require.resolve` 以外の `require` のプロパティ、`module.constructor`、`createRequire`、`node:module` の `builtinModules` / `isBuiltin` 以外のメンバー、`require("node:module")`、`import("node:module")`、`node:module` の名前空間 import とデフォルト import、`node:module` からの再エクスポート（`node:module` から許可するのは、名前を指定した静的 import の `builtinModules` / `isBuiltin` のみ）、`process.dlopen`、`import.meta.resolve`、`import.meta.glob` の類、`import.meta[式]`、構文解析できないファイル。フォルダ形式のプラグインでは、フォルダ内のすべてのコードファイル（`node_modules` も含む）を検査する。
- 単一ファイルのプラグインとコード設定には、さらに厳しい検査を行う（ハッシュの対象が import でたどれるファイルだけであるため）。`eval` の参照、値として使う `Function`、`process.getBuiltinModule`、`module` / `require` / `process` / `globalThis` / `global` / `window` / `self` への計算されたプロパティアクセス、それらのグローバルの `eval` / `Function` / `require` / `process` / `module`、アロー関数でない関数の外の `arguments`、値として使う `module`、組み込みの `vm` / `worker_threads` / `child_process` / `cluster` / `repl` / `inspector` / `wasi` の読み込み（静的 import、`import()`、`require`、再エクスポート）を拒否する。関数内で宣言された同名のローカル変数（`module` も含む）は拒否しない。フォルダ形式のプラグインにはこの検査を行わない。この検査はサンドボックスではない。
- 設定ファイルのハッシュは、JSON の基盤項目（`storage`、`pluginDirs`、`tree`、`formats`、`syntaxes`、`sources`、`generators`、`actions`、`hooks`、`glossaries`、`review`）をキー順を正規化して並べたものと、ファイルが参照する `${env:NAME}` の変数名の一覧から計算する。基盤項目も環境変数の参照もなければ、確認は不要。他のキーを変更してもハッシュは変わらない。
- import 後にハッシュを再計算し、確認時と異なれば、読み込んだものを使用せず、確認待ちに戻す（その間に変更されたコードは 1 回実行されている）。
- この確認（import の追跡とシンボリックリンク）は `"prompt"` の場合にのみ行う。`plugin.json` の `main` がプラグインフォルダ内を指していることは、どのモードでも確認する。
- 信頼していないプラグインの実装を設定が参照していても、プロジェクトは開く（「登録されていません」の警告が出る）。画面は `ProjectInfo.untrustedPlugins` と `plugins().untrusted` を参照して確認ダイアログを表示し、`trustPlugins` を呼び出す。
- core の `openProject(root, { trust })` と `loadProjectConfig(root, { trustConfig })` が判定を受け取る。`trust` が false を返したプラグインは import されず、`project.untrustedPlugins` に入る。省略するとすべて読み込む。

### 制限された状態

`"prompt"` で設定ファイルを信頼していない場合、ワークスペースは制限状態で開きます。設定ファイルに基盤項目か `${env:NAME}` の参照があるプロジェクトは、初めて開いたときにこの状態になります。コード設定を信頼していない場合は、信頼済みの JSON だけで設定として成立すれば、JSON の設定のみで通常どおり開きます（コード設定は `untrusted` に `kind: "config"` として含まれます）。JSON がない、または JSON だけでは設定の構造を満たさない場合は、制限状態で開きます。設定ファイルとコード設定の両方が確認待ちの場合は、`untrusted` に両方が含まれます。

- 環境変数を展開せず、DB を開かず、ネットワークに接続しない。ツリー、フォーマット、列ソース、生成器、アクションの実装をインスタンス化せず、秘密情報も読み込まない。プラグインも、信頼済みのコード設定も読み込まない。
- 使用できるのは `info`、`plugins`、`settings`、`trustPlugins`、`untrustPlugins`、`reloadPlugins` のみで、その他のメソッドは `untrusted` を返す。
- `info()` は `restricted: true`、`Workspace.restricted` は `true`。
- `trustPlugins` が成功すると、同じ `Workspace` のまま開き直す。設定ファイルを信頼して開き直すと、設定で決まるプラグインフォルダのプラグインが `untrusted` に現れることがある（確認は 2 段階になる）。コード設定がまだ確認待ちで、JSON だけでは設定が不足する場合は、制限状態のまま。
- `plugins().untrusted` は、制限状態になった時点の内容。その後にファイルが変更された場合、`trustPlugins` は `conflict` を返す。`reloadPlugins` で再読み込みすると、新しい内容になる（信頼済みの内容に戻っていれば、通常の状態で開く）。
- 後から設定ファイルの基盤項目やコード設定がアプリの外部で書き換えられると、次に設定を再読み込みしたとき（`reloadPlugins` など）に、再び制限状態に切り替わる。ドラフトは PC ごとの DB にあるため消えない。
- コード設定が確認の条件を満たさない場合（外部への import など）は、信頼の候補にも現れない。JSON だけでは設定が不足する場合は、条件を満たすよう修正するまで制限状態のまま。
