/**
 * loc-studio の拡張ポイント（12 の interface。画面側の独自描画 CellRenderer を含む）と、設定の型。
 *
 * 方針:
 * - アプリ本体は固定値を持たない。言語の一覧、ステータスの選択肢、列の並びなどは、すべて設定から来る。
 * - 同梱機能もスタジオ独自の機能も、ここにある同じ interface を実装する。
 * - 実装は「名前（id）」で登録し、設定は名前で選ぶ。実装に渡す値は呼び出し時の `options` で受け取る。
 */

/** プラグイン API の版。互換性のない変更をしたら上げる。 */
export const PLUGIN_API_VERSION = 1;

// ---------------------------------------------------------------------------
// 言語
// ---------------------------------------------------------------------------

/** 言語の ID。標準のロケールとは限らない（例: "MTEnglish"）。アプリは中身を解釈しない。 */
export type LanguageId = string;

export interface LanguageDef {
  id: LanguageId;
  label: string;
  /** 基にする言語。省略した言語が原文の扱い。 */
  basedOn?: LanguageId;
  /**
   * 基にする列の ID。省略時は本文の列。basedOn の言語の、この列の値を「基の値」として扱う
   * （行に 1 つの列を指したときは、その行の値）。計算列や、ファイルの中の列、列ソースの列を指せる。
   * 検証の ctx.base と、編集画面・見比べる画面の参照欄が、この列の値を使う。basedOn のない言語では使わない。
   */
  basedOnColumn?: string;
  /** false で読み取り専用。既定は true。 */
  editable?: boolean;
  hint?: { font?: string; dir?: "ltr" | "rtl"; lang?: string };
  /** 言語の切り替えパネルでのまとめ方。 */
  group?: string;
  /** グリッドの固定側に置くか。true でグループ全体、列 ID の配列でその列だけ。 */
  pinned?: boolean | string[];
}

// ---------------------------------------------------------------------------
// 共通
// ---------------------------------------------------------------------------

export type Severity = "error" | "warning" | "info";

export type Options = Record<string, unknown>;

/** リソース（1 つのテキストファイルなど）。 */
export interface ResourceRef {
  /** プロジェクト内で一意の ID。同梱のツリーではプロジェクトからの相対パス（区切りは "/"）。 */
  id: string;
  /** プロジェクトのルートからの相対パス（区切りは "/"）。 */
  path: string;
  /** 表示名。 */
  name: string;
  /**
   * 用語集のリソース。true なら、このリソースのすべての行が用語になる（行ごとの EntryData.term がなくても）。
   * ツリー（TreeProvider.list）が付ける。同梱の builtin.globTree は、設定の options.glossary の glob で付ける。
   */
  glossary?: boolean;
}

export interface Diagnostic {
  severity: Severity;
  message: string;
  /** 1 始まりの行番号。 */
  line?: number;
}

// ---------------------------------------------------------------------------
// 1. ツリーの構築
// ---------------------------------------------------------------------------

export interface TreeNode {
  id: string;
  name: string;
  kind: "folder" | "resource";
  children?: TreeNode[];
  /** kind が "resource" のとき必須。 */
  resource?: ResourceRef;
}

export interface TreeContext {
  /** プロジェクトのルートの絶対パス。設定ファイルの置き場所。リソースがここにあるとは限らない。 */
  projectRoot: string;
  /** 設定から渡された値。 */
  options: Options;
  /** ホストが提供する機能。リソースを外部の API から読み書きする実装は、ここの fetch と secrets を使う。 */
  host: PluginHost;
}

/**
 * リソースの一覧と読み書き。
 * コアはリソースをこの interface 経由でしか扱わない。同梱の実装はローカルのフォルダを読むが、
 * ローカルにファイルを置かず、ネットワークの API から読み書きする実装にも差し替えられる。
 */
export interface TreeProvider {
  id: string;
  /** どのリソースがあり、どんな階層で見せるか。 */
  list(ctx: TreeContext): Promise<TreeNode[]>;
  read(resource: ResourceRef, ctx: TreeContext): Promise<Uint8Array>;
  /**
   * 中身と、その中身の版を一度に返す（任意）。
   * API から読む実装では、読み込みと版の確認を 1 回の通信で済ませられ、間に書き換えられる隙もなくなる。
   * 実装があれば、コアは read と revision を別々に呼ばずにこれを使う。
   */
  readWithRevision?(resource: ResourceRef, ctx: TreeContext): Promise<{ data: Uint8Array; revision?: string }>;
  /**
   * expectedRevision を渡されたら、いまの版と違う場合は書かずに RevisionConflictError を投げる（対応できる実装だけ）。
   * それ以外の失敗（認証、通信など）は別のエラーにすること。コアは RevisionConflictError のときだけ読み直してやり直す。
   */
  write(
    resource: ResourceRef,
    data: Uint8Array,
    ctx: TreeContext,
    opts?: { expectedRevision?: string },
  ): Promise<void>;
  /** いまの版を表す文字列（更新時刻やハッシュ、ETag など）。外部で書き換えられたことの検出に使う（任意）。 */
  revision?(resource: ResourceRef, ctx: TreeContext): Promise<string | undefined>;
  /**
   * 変更の監視（任意）。戻り値は監視をやめる関数。
   * 実装があれば、ホストはプロジェクトを開いている間これを呼び、知らされたリソースを読み直す。
   */
  watch?(ctx: TreeContext, onChange: (resource: ResourceRef) => void): () => void;
  /**
   * 新しいリソースを作る（任意）。path は置き場所の指定（同梱のツリーではプロジェクトからの相対パス）。
   * 同じ場所にすでにあれば、上書きせずに例外にする。実装がなければ、画面から新しいリソースは作れない。
   */
  create?(path: string, data: Uint8Array, ctx: TreeContext): Promise<ResourceRef>;
}

// ---------------------------------------------------------------------------
// 2. ファイルフォーマット
// ---------------------------------------------------------------------------

export interface FormatContext {
  resource: ResourceRef;
  /** プロジェクトの言語の定義。 */
  languages: LanguageDef[];
  /** 設定から渡された値（列名と言語の対応など）。 */
  options: Options;
}

export interface EntryData {
  key: string;
  /** あればキー変更に追従できる。 */
  stableId?: string;
  text: Partial<Record<LanguageId, string>>;
  /** scope: entry、source: file の列。 */
  meta?: Record<string, unknown>;
  /** scope: language、source: file の列。 */
  languageMeta?: Partial<Record<LanguageId, Record<string, unknown>>>;
  /** 「エディタで開く」用。1 始まり。 */
  location?: { line: number };
  /**
   * この行は用語（用語集の 1 語）。フォーマット（parse）が付ける。同梱の CSV / TSV は、設定の options.term で付ける。
   * リソースが用語集（ResourceRef.glossary）なら、付けなくても用語として扱う。ホストは apply の add に term を付けない。
   */
  term?: boolean;
}

export interface ParsedDocument {
  entries: EntryData[];
  /** 壊れた行など。UI に警告として出す。 */
  diagnostics?: Diagnostic[];
}

export type FieldRef =
  | { kind: "text"; language: LanguageId }
  | { kind: "meta"; column: string; language?: LanguageId };

export type Change =
  | { type: "set"; key: string; field: FieldRef; value: unknown }
  | { type: "add"; after?: string; entry: EntryData }
  | { type: "remove"; key: string }
  | { type: "rename"; key: string; newKey: string };

export interface Format {
  id: string;
  /** このフォーマットが扱うリソースか（拡張子や先頭バイトで判定）。 */
  match(resource: ResourceRef, head: Uint8Array): boolean;
  /** バイト列 → エントリの配列。エンコーディングの判定もここで行う。 */
  parse(input: Uint8Array, ctx: FormatContext): ParsedDocument;
  /** 変更点だけを元のバイト列に適用して返す（ロスレスな書き戻し）。触っていない部分は 1 バイトも変えない。 */
  apply(original: Uint8Array, changes: Change[], ctx: FormatContext): Uint8Array;
  /** 新規リソースの作成用（任意）。 */
  create?(entries: EntryData[], ctx: FormatContext): Uint8Array;
  /** 本文の記法の ID。省略時はプロジェクトの既定。 */
  syntax?: string;
}

// ---------------------------------------------------------------------------
// 3. 本文の記法
// ---------------------------------------------------------------------------

export interface TextToken {
  kind: "text" | "variable" | "tag" | "control";
  value: string;
  /** 本文中の位置（UTF-16 の添字。end は含まない）。 */
  range: { start: number; end: number };
  /**
   * 用語集の用語に当たる部分（kind は "text" のまま）。どの用語かを示す。画面はこの部分を色分けする。
   * term の付いたトークンは、後ろの記法には渡さない。
   */
  term?: TermRef;
}

/** 用語（用語集の 1 語）を指す値。リソースの用語は resourceId と行のキー、用語ソースの用語は source とその用語の ID。 */
export interface TermRef {
  resourceId?: string;
  source?: string;
  key: string;
}

/** tokenize が受け取る値。 */
export interface SyntaxContext {
  /** 本文の言語。言語の分からない本文（言語を指定しない tokens の呼び出しなど）では undefined。 */
  language?: LanguageDef;
  /**
   * プロジェクトの用語集。記法が usesGlossary: true のときだけ、ホストが用意して渡す（言語の分からない本文では渡さない）。
   */
  glossary?: Glossary;
}

/** 本文中の変数・タグ・制御コードの見つけ方。検証と色分け表示に使う。 */
export interface TextSyntax {
  id: string;
  /** 本文を、途切れなく並ぶトークンに分ける。range をつなげると本文全体になること。 */
  tokenize(text: string, ctx?: SyntaxContext): TextToken[];
  /**
   * true なら、ホストは用語集を作って ctx.glossary に渡す（用語集を作るには、すべてのリソースを読む）。
   * 用語集を使わない記法は書かない。true の記法は、設定の syntaxes に書いたときだけ使う（syntaxes を省いても自動では使わない）。
   */
  usesGlossary?: boolean;
}

// ---------------------------------------------------------------------------
// 用語集
// ---------------------------------------------------------------------------

/**
 * 用語（用語集の 1 語）。用語は 2 か所から来る。
 * - リソースの用語: 用語集のリソース（ResourceRef.glossary）の行と、用語の印の付いた行（EntryData.term）。
 *   resourceId と、行のキー（key）を持つ。言語ごとの表記は、その行の本文（未保存の編集を含む）。
 * - 用語ソースの用語: 設定の glossaries で選んだ用語ソース（GlossaryProvider）が返したもの。source（用語ソースの ID）と、
 *   用語ソースが付けた ID（key）を持つ。
 */
export interface GlossaryTerm {
  /** リソースの用語: 行のあるリソース。用語ソースの用語では undefined。 */
  resourceId?: string;
  /** 用語ソースの用語: 用語ソースの ID。リソースの用語では undefined。 */
  source?: string;
  key: string;
  /** 言語ごとの表記（前後の空白は除く）。表記のない言語は入れない。 */
  text: Partial<Record<LanguageId, string>>;
}

/** 用語ソースが返す 1 語。 */
export interface GlossaryEntry {
  /** 用語ソースの中で一意の ID（用語の行のキーにあたる）。 */
  key: string;
  /** 言語ごとの表記。プロジェクトにない言語と、空の表記は捨てる。 */
  text: Partial<Record<LanguageId, string>>;
}

export interface GlossaryProviderContext {
  projectRoot: string;
  /** 設定の glossaries で渡された値。 */
  options: Options;
  /** プロジェクトの言語の定義。 */
  languages: LanguageDef[];
  /** ホストの機能。外部の API から読む実装は、ここの fetch と secrets を使う。 */
  host: PluginHost;
}

/**
 * 用語ソース。リソース（ツリーとフォーマットで読む行）とは別の場所（外部の API、ほかの形式のファイルなど）から、
 * 用語を読んで返す。設定の glossaries で選ぶ。返した用語は読み取り専用で、リソースの用語と合わせて 1 つの用語集になる。
 */
export interface GlossaryProvider {
  id: string;
  /** 用語の一覧。 */
  terms(ctx: GlossaryProviderContext): Promise<GlossaryEntry[]>;
  /** 結果を覚えておく秒数（既定は 300）。0 で毎回呼ぶ。設定やプラグインを読み直すと、覚えていた結果は捨てる。 */
  cacheSeconds?: number;
}

/** 本文の中に見つけた用語。 */
export interface GlossaryMatch {
  term: GlossaryTerm;
  /** 本文の中の位置（UTF-16 の添字。end は含まない）。 */
  range: { start: number; end: number };
}

/** プロジェクトの用語集。ホストが作る（host.project.glossary()、SyntaxContext.glossary、GeneratorCellContext.glossary）。 */
export interface Glossary {
  /**
   * すべての用語。リソースの用語（リソースの並び順、リソースの中の行の順）のあとに、用語ソースの用語（設定の glossaries の順）。
   * Web モードでは、リソースの用語は、いまの利用者に見えるリソースのものだけ。
   */
  readonly terms: readonly GlossaryTerm[];
  /**
   * 本文の中から、その言語の表記で用語を探す。前から順に、長い表記を優先して、重ならないように選ぶ。
   * 大文字と小文字は区別しない。ラテン文字・ギリシャ文字・キリル文字・数字で始まる表記は、
   * 直前がラテン文字・ギリシャ文字・キリル文字・数字でない位置（語の頭）でだけ見つける（"art" は "start" の中では見つけない）。
   * 語の終わりは確かめない（"Potion" は "Potions" の中でも見つける）。
   */
  find(text: string, language: LanguageId): GlossaryMatch[];
}

// ---------------------------------------------------------------------------
// 4. 列ソース / 5. 列
// ---------------------------------------------------------------------------

export interface EnumOption {
  /** 保存する値。 */
  value: string;
  /** 表示名。省略時は value。 */
  label?: string;
  color?: string;
  /** true の選択肢が進捗率の分子になる。 */
  complete?: boolean;
  /** レビュー列で、この判定にコメントを必須にする。 */
  requireComment?: boolean;
  /**
   * この値に変えられるのは、いまの値がここに並んだ値のときだけ（遷移の制限）。省略時はどの値からでも変えられる。
   * 値のないセルは、列の type.default の値として扱う。レビュー列では、直前の判定がいまの値。
   */
  from?: string[];
  /**
   * この値を選べる役割の ID（Web モード）。省略時は、列を変えられる役割なら誰でも選べる。
   * ローカルモードとサーバーの管理者には効かない。
   */
  roles?: string[];
}

/** "date" は日付（"2026-11-15" の形の文字列）。 */
export type ColumnType = "string" | "number" | "boolean" | "date" | { enum: EnumOption[]; default?: string };

export type ColumnKind = "key" | "text" | "meta" | "computed" | "actions" | "generated" | "review";

/**
 * セルをダブルクリック（または Enter / F2）したときの動き。
 * - "edit": 本文の編集画面を開く（言語ごとの列だけ。その言語の本文を編集する）。
 * - "view": 見比べる画面を開く（セルの値と、基になる言語の値、参照の言語と列を並べる。編集はしない）。
 * - "text": 値だけを出す画面を開く。
 * - "expand": その行を、中身がすべて見える高さに広げる（もう一度で戻す）。
 * - "none": 何もしない。
 * - { action }: 設定の actions にあるアクション（target が "cell" か "row"）を、そのセルに実行する。
 * - { renderer }: プラグインの独自描画（CellRenderer）が中身を描く画面を開く（surface は "dialog"）。
 * - { cards }: 同じ行のセルを、カードにして並べた画面を開く（編集はしない）。外側の配列が段、内側の配列が、その段に横に並べるカード。
 */
export type CellOpen = "edit" | "view" | "text" | "expand" | "none" | { action: string } | { renderer: string } | { cards: CellCard[][] };

/**
 * カードを並べた画面（CellOpen の { cards }）の、1 枚のカード。同じ行の、1 つのセルを出す。
 * カードには、値（列の独自描画か、既定の見せ方）、生成列の状態、値に添えた説明、検証の指摘（本文の列）が出る。
 */
export interface CellCard {
  /** 出す列の ID（操作の列は出せない）。 */
  column: string;
  /** 言語ごとの列で、出す言語の ID。省略すると、開いたセルの言語。 */
  language?: LanguageId;
  /** true なら、開いたセルの言語の「基にする言語」（LanguageDef.basedOn）のセルを出す。language と一緒には書けない。 */
  basedOn?: boolean;
  /** カードの見出し。{language} は出す言語の表示名、{column} は列の名前に置き換わる。省略すると「言語の表示名 の列の名前」。 */
  label?: string;
  /** カードの中身を描く独自描画の ID。省略すると、その列の renderer、なければ既定の見せ方。 */
  renderer?: string;
}

export interface ColumnDef {
  id: string;
  kind: ColumnKind;
  label?: string;
  /** entry: 行に 1 つ。language: 言語ごとに 1 つ。 */
  scope: "entry" | "language";
  /** 特定の言語だけに出す。省略時は全言語。 */
  languages?: LanguageId[];
  type?: ColumnType;
  /** 値の出所。列ソースの名前（設定の `sources` のキー）。 */
  source?: string;
  /** kind: "review" の対象の列。 */
  of?: string;
  /** kind: "actions" に並べるアクションの ID。 */
  actions?: string[];
  /** kind: "generated" の生成器の名前。 */
  generator?: string;
  /** 値を付けた時点の本文の版を記録する。 */
  basis?: "text";
  /** false で変更履歴の対象から外す。 */
  history?: boolean;
  /** 列に渡す値（compute、display、renderer などが使う）。 */
  options?: Options;
  /**
   * 同梱の見せ方。コードを書かずに選べる。
   * link: 値を URL として開ける。progress: 0〜1（options.max があれば 0〜max）の棒。color: 色見本。tags: 配列や区切り文字列を札に分ける。
   */
  display?: "link" | "progress" | "color" | "tags";
  /**
   * 独自の見せ方。プラグインが登録した CellRenderer の id。display より優先する。
   * 本文の列（kind: "text"）にも使える（タグを、実際の見た目にして出すなど。値は変えず、見せ方だけを変える）。
   */
  renderer?: string;
  /**
   * セルをダブルクリック（または Enter / F2）したときの動き。省略時は、列の種類ごとの既定
   * （本文は編集画面、キーはキーの変更、レビュー列は投稿の画面、選択式は選択肢、編集できる文字と数値はその場で編集、
   * 計算列・生成列・編集できない値は見比べる画面。どれでもない列は、中身が切れている行を広げる）。
   */
  open?: CellOpen;
  /**
   * kind: "computed" の値を作る関数。保存はしない。行を表示するたびに計算する。
   * 関数は設定ファイル（JSON）には書けないので、プラグインが列として登録し、設定は `use` で選ぶ。
   */
  compute?(ctx: ComputeContext): ComputedValue;
}

export interface ComputeContext {
  entry: Entry;
  /** scope: language の列では、その言語の定義。 */
  language?: LanguageDef;
  /** scope: language の列では、その言語の本文（未保存の編集を含む）。 */
  text?: string;
  row: RowReader;
  options: Options;
}

export interface ComputedValue {
  value: unknown;
  /** 問題があるときの説明。セルにエラーの印を出す。 */
  error?: string;
}

export interface CellRef {
  entryKey: string;
  resourceId: string;
  columnId: string;
  language?: LanguageId;
}

export interface CellValue extends CellRef {
  value: unknown;
  /** 値の版番号。同じセルを 2 人が変えたときの検出に使う。 */
  version?: number;
  updatedAt?: string;
  updatedBy?: string;
  /** 値を付けた時点の、対象（本文など）の版。 */
  basisHash?: string;
  /**
   * 値に添えたコメント（列ソースが load で返す。任意）。レビュー列の列ソースは、最新の投稿のコメントを入れる。
   * 表のレビュー列のセルに、付けた人（updatedBy）と並べて出る。
   */
  comment?: string;
}

/** 保存の要求。expectedVersion が今の版と違えば、上書きせずに競合として失敗させる。 */
export interface CellWrite extends CellRef {
  value: unknown;
  expectedVersion?: number;
  basisHash?: string;
}

export interface ColumnSourceContext {
  projectRoot: string;
  /** 設定の `sources` で渡された値。 */
  options: Options;
  /** ホスト（アプリ本体）が提供する機能。DB、利用者、秘密情報など。 */
  host: PluginHost;
}

/** レビューの投稿の要求。 */
export interface NewReviewPost {
  /** レビュー列のセル。 */
  cell: CellRef;
  verdict: string;
  comment: string;
  /** 投稿した時点の、対象の列の値の版。 */
  basisHash?: string;
}

/**
 * 列の値の出所。ファイル以外の値（進捗ステータス、レビューなど）は、すべてこの interface の実装が読み書きする。
 * 同梱の実装はホストの DB を使うが、外部の API につなぐ実装に差し替えられる。
 */
export interface ColumnSource {
  id: string;
  /** immediate: 変更した瞬間に保存。buffered: 編集バッファに積み、保存操作で書き出す。 */
  saveMode: "immediate" | "buffered";
  load(cells: CellRef[], ctx: ColumnSourceContext): Promise<CellValue[]>;
  save(values: CellWrite[], ctx: ColumnSourceContext): Promise<CellValue[]>;
  /** キーの変更や削除に追従する（任意）。 */
  onEntriesChanged?(changes: Change[], resource: ResourceRef, ctx: ColumnSourceContext): Promise<void>;
  subscribe?(ctx: ColumnSourceContext, onChange: (cells: CellRef[]) => void): () => void;
  /** レビュー列（kind: "review"）の出所になる場合に実装する。load はセルごとの最新の判定を返す。 */
  postReview?(post: NewReviewPost, ctx: ColumnSourceContext): Promise<ReviewPost>;
  listReviews?(cell: CellRef, ctx: ColumnSourceContext): Promise<ReviewPost[]>;
  /** 投稿に外部へのリンク（チケットなど）を紐づける（任意）。 */
  addReviewLinks?(reviewId: string, links: { label: string; url: string }[], ctx: ColumnSourceContext): Promise<void>;
}

// ---------------------------------------------------------------------------
// ホストが提供する機能（プラグインから使う）
// ---------------------------------------------------------------------------

/** セルごとの値を置く場所。名前空間ごとに分かれる。 */
export interface CellStore {
  get(cells: CellRef[]): Promise<CellValue[]>;
  /** expectedVersion が合わないセルがあれば StoreConflictError を投げ、何も書かない。 */
  set(values: CellWrite[]): Promise<CellValue[]>;
  query(filter: { resourceId?: string; columnId?: string; language?: LanguageId }): Promise<CellValue[]>;
  /** キーの変更に追従する。 */
  renameEntry(resourceId: string, oldKey: string, newKey: string): Promise<void>;
}

export interface LogRecord<T = unknown> {
  id: string;
  cell?: CellRef;
  /** ISO 8601 の日時。 */
  at: string;
  /** その時点のユーザー名（文字列のまま残す）。 */
  by: string;
  data: T;
}

/** 追記だけの記録（レビューの投稿、変更履歴など）。書き換えも削除もしない。 */
export interface LogStore<T = unknown> {
  append(entries: { cell?: CellRef; data: T }[]): Promise<LogRecord<T>[]>;
  /** 新しい順。 */
  list(filter?: { cell?: CellRef; resourceId?: string; columnId?: string; limit?: number }): Promise<LogRecord<T>[]>;
  /** セルごとの最新の 1 件。なければ undefined。引数と同じ順で返す。 */
  latest(cells: CellRef[]): Promise<(LogRecord<T> | undefined)[]>;
  renameEntry(resourceId: string, oldKey: string, newKey: string): Promise<void>;
}

export interface KvStore {
  get(key: string): Promise<unknown>;
  getMany(keys: string[]): Promise<Record<string, unknown>>;
  set(key: string, value: unknown): Promise<void>;
  setMany(values: Record<string, unknown>): Promise<void>;
  delete(key: string): Promise<void>;
}

/**
 * ホストの DB。SQLite でも Postgres でも同じ形で使える。
 * 共有モード（ネットワーク上の SQLite）の書き込みロックもホスト側が面倒を見る。
 */
export interface HostDb {
  cells(namespace: string): CellStore;
  log<T = unknown>(namespace: string): LogStore<T>;
  kv(namespace: string): KvStore;
}

/** 1 行分の値。entry は行の情報、row は本文と列の値を読む窓口。 */
export interface RowSnapshot {
  entry: Entry;
  row: RowReader;
}

/**
 * プロジェクトのリソースと行を読む窓口。ツリーとフォーマットを通して読むので、リソースがローカルのファイルでも
 * 外部の API でも同じに使える。プラグインは projectRoot のファイルを自分で読まず、これを使う。
 */
export interface ProjectReader {
  /** プロジェクトの言語の定義。 */
  readonly languages: LanguageDef[];
  /** 解決済みの列（設定の並び順）。 */
  readonly columns: ColumnDef[];
  /** リソースの一覧。Web モードでは、いまの利用者に見えるものだけ。 */
  resources(): Promise<ResourceRef[]>;
  /**
   * リソースの行（リソースの中の並び順）。本文は未保存の編集を含む。
   * keys で行を、columns で読み込む列ソースの列（省略時はすべて）を絞れる。大きなリソースでは絞ること。
   */
  rows(resourceId: string, opts?: { keys?: string[]; columns?: string[] }): Promise<RowSnapshot[]>;
  /** プロジェクトの用語集（すべてのリソースを読んで作る。本文は未保存の編集を含む）。 */
  glossary(): Promise<Glossary>;
}

export interface PluginHost {
  db: HostDb;
  /** いまの利用者。role は Web モードでの役割の ID（ローカルモードとコマンドラインでは undefined）。 */
  user: { name: string; role?: string };
  secrets: SecretReader;
  env: Record<string, string | undefined>;
  projectRoot: string;
  /** プロジェクトのリソースと行を読む。 */
  project: ProjectReader;
  /** 外部の API を呼ぶときに使う。 */
  fetch: typeof fetch;
  log(message: string): void;
}

// ---------------------------------------------------------------------------
// 共通: エントリと行
// ---------------------------------------------------------------------------

export interface Entry {
  key: string;
  stableId?: string;
  resource: ResourceRef;
  meta?: Record<string, unknown>;
  /** この行は用語（リソースが用語集か、フォーマットが EntryData.term を付けた）。 */
  term?: boolean;
}

/** 同じ行のほかの列、ほかの言語の値を読む。 */
export interface RowReader {
  /** その言語の本文。なければ undefined。 */
  text(language: LanguageId): string | undefined;
  /**
   * 列の値。言語別の列は language を指定する。計算列（kind: "computed"）は、その場で計算した値
   * （計算に失敗した列と、計算の途中で自分自身を読んだ列は undefined）。
   */
  get(columnId: string, language?: LanguageId): unknown;
}

// ---------------------------------------------------------------------------
// 6. 生成
// ---------------------------------------------------------------------------

export interface GeneratorCellContext {
  entry: Entry;
  column: ColumnDef;
  language?: LanguageDef;
  row: RowReader;
  options: Options;
  /**
   * プロジェクトの用語集。生成器が usesGlossary: true のときだけ渡す。生成結果は利用者をまたいで共有するので、
   * Web モードでも、役割の resources で見えないリソースの用語を含む（どの利用者が見ても、生成しても、同じ入力になるように）。
   * 結果に影響する用語（本文に出てくる用語と、その訳語）は、
   * 入力（GeneratorInput.extra など）に入れて、キャッシュの鍵に含める。
   */
  glossary?: Glossary;
}

/** 生成器の、実行のたびに変えられる値の 1 項目。形は、プラグインの設定の項目と同じ。 */
export type GeneratorParamDef = PluginSettingDef;

export interface GeneratorInput {
  /** キャッシュの鍵に入る入力の全文。 */
  text: string;
  language?: LanguageId;
  extra?: Record<string, unknown>;
  /**
   * false なら、まとめての生成（範囲が、リソース全体かプロジェクト全体）では、このセルを生成しない。
   * セルや行を名指しした生成（範囲が、このセルか選択した行）では生成する。省略時は、どの範囲でも生成する。
   * 結果には影響しないので、キャッシュの鍵には入らず、run に渡す入力にも入らない。
   */
  bulk?: boolean;
}

export interface GeneratorOutput {
  value: string;
  /** 値に添える説明（判定の理由など）。値と一緒にキャッシュされ、表のセルで値の横に出る。 */
  comment?: string;
  meta?: Record<string, unknown>;
}

export interface GeneratorRunContext {
  options: Options;
  secrets: SecretReader;
  host: PluginHost;
  signal?: AbortSignal;
}

export interface Generator {
  id: string;
  /** 結果が変わる変更をしたら上げる。キャッシュの鍵に入る。 */
  version: string;
  /** 設定の options から、キャッシュの鍵に入れる値を選ぶ（モデル、訳し先、指示文など。接続キーは含めない）。 */
  cacheParams(options: Options): Record<string, unknown>;
  /** そのセルの入力。生成しないセルは null。 */
  input(ctx: GeneratorCellContext): GeneratorInput | null;
  run(inputs: GeneratorInput[], ctx: GeneratorRunContext): Promise<GeneratorOutput[]>;
  /**
   * 実行のたびに変えられる値の宣言（プロンプト、モデルなど）。生成を確かめる画面に、入力欄として出る。
   * 引数は、設定の generators の options。default には、変えなかったときに使う値（いまの設定の値）を入れる。
   * 実行する人が変えた値は、options に同じキーで重ねて、cacheParams、input、run に渡る
   * （結果が変わる値は、cacheParams か入力に入れて、キャッシュの鍵に含める）。
   * 接続先のように、実行する人に変えさせない値は、宣言しない。
   */
  params?(options: Options): GeneratorParamDef[];
  /** run に 1 回で渡す入力の数の既定（省略時は 10）。実行のときに、生成の batchSize で変えられる。 */
  batchSize?: number;
  concurrency?: number;
  retries?: number;
  /**
   * true なら、ホストは用語集を作って input の ctx.glossary に渡す（用語集を作るには、すべてのリソースを読む）。
   * 用語集を使わない生成器は書かない。
   */
  usesGlossary?: boolean;
}

// ---------------------------------------------------------------------------
// 7. アクション
// ---------------------------------------------------------------------------

export interface SecretReader {
  /** 接続キーなど。ローカル設定か環境変数から読む。なければ undefined。 */
  get(name: string): string | undefined;
}

export interface ReviewPost {
  id: string;
  /** レビュー列のセル。 */
  cell: CellRef;
  /** レビュー列の ID（cell.columnId と同じ）。 */
  columnId: string;
  verdict: string;
  comment: string;
  userName: string;
  createdAt: string;
  /** 投稿した時点の、対象の列の値の版。 */
  basisHash?: string;
  /** 外部へのリンク（転載したチケットなど）。 */
  links?: { label: string; url: string }[];
}

export interface CellPatch {
  entryKey: string;
  resourceId: string;
  columnId: string;
  language?: LanguageId;
  value: unknown;
}

export interface ActionContext {
  entry?: Entry;
  column?: ColumnDef;
  language?: LanguageDef;
  value?: unknown;
  row?: RowReader;
  /** target: "review" のときの投稿。 */
  review?: ReviewPost;
  /** target: "selection" / "file" / "column" のときの対象。 */
  entries?: Entry[];
  /** entries と同じ順に並んだ、各行の値を読む窓口（target: "selection" / "file" / "column"）。 */
  rows?: RowReader[];
  options: Options;
  secrets: SecretReader;
  env: Record<string, string | undefined>;
  host: PluginHost;
}

export interface ActionResult {
  patches?: CellPatch[];
  message?: string;
  open?: { url: string } | { file: string; line?: number };
  /** 外部に作ったもの（チケットなど）へのリンク。target: "review" では投稿に紐づけて保存する。 */
  links?: { label: string; url: string }[];
}

export interface Action {
  id: string;
  label: string;
  icon?: string;
  target: "cell" | "column" | "row" | "selection" | "file" | "review";
  columns?: string[];
  languages?: LanguageId[];
  when?(ctx: ActionContext): boolean;
  run(ctx: ActionContext): Promise<ActionResult>;
  /**
   * 複数の行をまとめて処理する（任意。target が "cell" / "row" のアクション）。外部の API に、複数の行を 1 回で送るときに使う。
   * 実装すると、実行のときのバッチサイズ（runAction の batchSize、コマンドラインの --batch-size、画面の「まとめて送る行数」）が
   * 2 以上なら、対象の行をその数ずつに分け、まとまりごとに runBatch を 1 回呼ぶ（run は呼ばない）。
   * items は、run が行ごとに受け取るものと同じ値の配列（行の順）。when が false を返した行は入らない。
   * バッチサイズが 1（既定）のときは、これまでどおり run を行ごとに呼ぶ。
   */
  runBatch?(items: ActionContext[]): Promise<ActionResult>;
}

// ---------------------------------------------------------------------------
// 8. バリデーション
// ---------------------------------------------------------------------------

export interface ValidateContext {
  entry: Entry;
  column: ColumnDef;
  /** 言語の定義そのもの（id、basedOn など）。scope: entry の列では undefined。 */
  language?: LanguageDef;
  /** セルの値を文字列にしたもの（本文はそのまま。値のないセルは ""）。 */
  value: string;
  /** 列の値そのもの（本文以外の列では、数値や真偽値のまま。値のないセルは undefined）。 */
  raw?: unknown;
  /** TextSyntax が分けた変数・タグ・制御コード。 */
  tokens: TextToken[];
  /**
   * 基になる言語の値（本文の列のセルだけ）。言語の basedOnColumn があればその列の値、なければ本文。
   * 原文や、基の値がない場合は undefined。
   */
  base?: { language: LanguageDef; value: string; tokens: TextToken[] };
  row: RowReader;
  /** 設定から渡された値。 */
  options: Options;
}

export interface ValidationIssue {
  /** 絞り込みと集計に使う。 */
  code: string;
  message: string;
  /** 省略時はバリデータの既定、設定の指定の順で決まる。 */
  severity?: Severity;
  /** 本文中の位置（UTF-16 の添字。end は含まない）。 */
  range?: { start: number; end: number };
  /** ワンクリックで直せる場合の修正案（本文全体を置き換える値）。 */
  fix?: { label: string; value: string };
}

/** リソース全体を見るバリデータが受け取る値。 */
export interface ResourceValidateContext {
  resource: ResourceRef;
  /** リソースの全行（リソースの中の並び順）。本文は未保存の編集を含む。 */
  rows: RowSnapshot[];
  languages: LanguageDef[];
  columns: ColumnDef[];
  /** 設定から渡された値。 */
  options: Options;
}

/** リソース全体を見て見つけた問題。どのセルの問題かを key（と language、columnId）で示す。 */
export interface ResourceIssue extends ValidationIssue {
  key: string;
  /** 言語ごとの列のセルのとき必須。 */
  language?: LanguageId;
  /** 問題のあるセルの列。省略時は本文の列。 */
  columnId?: string;
}

/**
 * validate（セルごと）と validateResource（リソース全体）の、少なくとも一方を実装する。
 */
export interface Validator {
  id: string;
  label: string;
  /** 結果が変わる変更をしたら上げる。キャッシュの鍵に入る。 */
  version: string;
  /**
   * validate の対象の列。省略時は本文（kind: "text"）の列。
   * 本文以外では、値を持つ列（kind: "meta"）と計算列（kind: "computed"）を名指しできる。
   * どの列でも、値を文字列にしたものを記法で分けたトークン（ctx.tokens）を受け取る。
   */
  columns?: string[];
  languages?: LanguageId[];
  /** 既定の重さ。設定で上書きできる。省略時は "error"。 */
  severity?: Severity;
  /** セルを 1 つずつ確かめる。 */
  validate?(ctx: ValidateContext): ValidationIssue[] | Promise<ValidationIssue[]>;
  /**
   * リソース全体を見て確かめる（キーの重複、同じ原文の訳の揺れなど、ほかの行と比べる検証）。
   * リソースや未保存の編集、列の値が変わるたびに、リソース全体に対して呼ばれる。
   */
  validateResource?(ctx: ResourceValidateContext): ResourceIssue[] | Promise<ResourceIssue[]>;
}

// ---------------------------------------------------------------------------
// 9. フック（書き込みの前後）
// ---------------------------------------------------------------------------

/** 変更のきっかけ。manual: 利用者の操作。bulk: 複数行の一括変更。action: アクションの変更点。 */
export type ChangeCause = "manual" | "bulk" | "action";

export interface CellChange {
  cell: CellRef;
  oldValue: unknown;
  newValue: unknown;
}

/**
 * 書き込みのできごと。
 * - cells.set: 本文以外の列の値を変える（ステータスなど。changes は同じ列・同じ言語のセル）。
 * - text.save: 未保存の本文をリソースに保存する（changes は本文の列のセル）。
 * - review.post: レビューを投稿する（after では review に投稿が入る）。
 * - resource.write: リソースを書く（本文の保存、リソースの中の列の変更、行の追加・削除、リソースの作成で起きる）。
 * - entries.change: 行を足す・消す・キーを変える（changes はフォーマットに渡すものと同じ）。
 */
export type WorkflowEvent =
  | { type: "cells.set"; resource: ResourceRef; column: ColumnDef; language?: LanguageDef; changes: CellChange[]; cause: ChangeCause }
  | { type: "text.save"; resource: ResourceRef; column: ColumnDef; changes: CellChange[] }
  | {
      type: "review.post";
      resource: ResourceRef;
      column: ColumnDef;
      language?: LanguageDef;
      cell: CellRef;
      verdict: string;
      comment: string;
      /** 直前の判定（なければ列の type.default）。 */
      previous?: unknown;
      /** 保存された投稿（after だけ）。 */
      review?: ReviewPost;
    }
  | { type: "resource.write"; resource: ResourceRef }
  | { type: "entries.change"; resource: ResourceRef; changes: Change[] };

export interface WorkflowContext {
  /** 設定の hooks で渡された値。 */
  options: Options;
  host: PluginHost;
}

/** after が返す値。 */
export interface WorkflowResult {
  /**
   * 続けて反映するセルの変更（ステータスを戻すなど）。利用者の役割にかかわらず反映し、変更履歴には
   * きっかけがフックであること（cause: "hook"）とフックの id が残る。この変更では、フックはもう呼ばれない。
   * resource.write の after では返せない。
   */
  patches?: CellPatch[];
}

/**
 * 書き込みの前後に呼ばれる。スタジオごとの決まり（誰がどの状態にできるか、保存の前のチェックアウト、
 * 差し戻しでステータスを戻す、外部への通知など）を、アプリを変えずに足すための拡張ポイント。
 */
export interface WorkflowHook {
  id: string;
  /** 受け取るできごとの種類。省略時はすべて。 */
  events?: WorkflowEvent["type"][];
  /**
   * 書き込みの前。文字列を返すと、その書き込みをやめて、文字列を理由として利用者に見せる。
   * 例外を投げた場合も書き込みをやめる（フックの不具合として扱い、例外のメッセージを見せる）。
   */
  before?(event: WorkflowEvent, ctx: WorkflowContext): Promise<string | void> | string | void;
  /** 書き込みのあと。失敗しても書き込みは取り消さず、警告になる。 */
  after?(event: WorkflowEvent, ctx: WorkflowContext): Promise<WorkflowResult | void> | WorkflowResult | void;
}

// ---------------------------------------------------------------------------
// セルの独自描画（ブラウザで動く）
// ---------------------------------------------------------------------------

/**
 * セルの見せ方を、プラグインが持つブラウザ用のモジュールで差し替える。
 * モジュールはアプリのビルドには含めず、画面が実行時に読み込む（再ビルド不要）。
 * プラグインのほかの部分と違い、このモジュールだけはブラウザで動く。Node の機能は使えない。
 */
export interface CellRenderer {
  id: string;
  /**
   * ブラウザで動く ES モジュール（.js / .mjs）のファイル。プラグインのファイルがあるフォルダからの相対パス。
   * 既定の書き出し（default export）が CellRendererModule であること。
   */
  module: string;
}

/**
 * ツールバーに並べる部品。描き方は 2 通りで、module と component のどちらか一方を書く。
 * - module: プラグインが持つブラウザ用のモジュールで描く。独自描画（CellRenderer）と同じく、モジュールはアプリのビルドには含めず、
 *   画面が実行時に読み込む。ブラウザで動くので、Node の機能は使えない。
 * - component: アプリに組み込みの部品（検索欄、「列で絞り込む」など）で描く。同梱のプラグイン（@loc-studio/builtin）は、
 *   標準のツールバーの部品を、この形で登録している。
 * 設定に toolbar がなければ、同梱のプラグインの部品（標準の並び）が、登録の順に並ぶ。設定の toolbar の show で部品を足し、
 * hide で標準の並びから消す。
 */
export interface ToolbarItem {
  id: string;
  /** プラグインの一覧と、読み込みに失敗したときの知らせに出す名前。 */
  label: string;
  /**
   * ブラウザで動く ES モジュール（.js / .mjs）のファイル。プラグインのファイルがあるフォルダからの相対パス。
   * 既定の書き出し（default export）が ToolbarItemModule であること。
   */
  module?: string;
  /** アプリに組み込みの部品の名前。 */
  component?: ToolbarComponentId;
  /** 並べるまとまり（設定の toolbar の group で変えられる）。省略時は "plugins"。 */
  group?: ToolbarGroupId;
}

/**
 * ツールバーのまとまり。上の段に find、shortcuts、columnFilters、rowStates、下の段に operations、view、plugins、save が、この順に並ぶ。
 * 部品のないまとまりは、見出しごと出ない。
 */
export type ToolbarGroupId = "find" | "shortcuts" | "columnFilters" | "rowStates" | "operations" | "view" | "plugins" | "save";

/** アプリに組み込みの、ツールバーの部品の名前。同梱のプラグインは、"builtin.toolbar." にこの名前を付けた ID で、標準の部品を登録している。 */
export type ToolbarComponentId =
  | "search"
  | "scope"
  | "query"
  | "summary"
  | "favorites"
  | "shortcuts"
  | "columnFilters"
  | "rowStates.untranslated"
  | "rowStates.issues"
  | "rowStates.stale"
  | "rowStates.unsaved"
  | "namedFilters"
  | "rows"
  | "bulkActions"
  | "fileActions"
  | "undo"
  | "reload"
  | "columns"
  | "languages"
  | "density"
  | "issueDisplay"
  | "detail"
  | "discard";

/** ツールバーの部品のモジュールの形。render は、状態（開いているリソース、条件式、表示中の言語など）が変わるたびに呼ばれる。 */
export interface ToolbarItemModule<E = unknown> {
  /** element（ブラウザの HTMLElement）に中身を描く。後片付けが要るなら、関数を返す（次の描画の前と、部品が消えるときに呼ばれる）。 */
  render(element: E, ctx: ToolbarItemContext): void | (() => void);
}

/** ツールバーの部品に渡すもの。 */
export interface ToolbarItemContext {
  /** 設定の toolbar の options。 */
  options: Options;
  /** 開いているリソースの ID（まだ開いていなければ undefined）。 */
  resourceId?: string;
  /** 表示中の言語（ID と表示名。設定の言語の順）。 */
  languages: { id: LanguageId; label: string }[];
  /** いま出している画面。grid: リソースの表。search: プロジェクト全体の検索結果。summary: 集計。 */
  view: "grid" | "search" | "summary";
  /** いまの絞り込みの条件式（ないときは空文字）。 */
  where: string;
  theme: "light" | "dark";
  /** 絞り込みの条件式を入れ替える（空文字で解除）。誤った式は、表の読み込みのときに知らされる。 */
  setWhere(where: string): void;
  /** 集計の画面を、この定義で開く。 */
  openSummary(summary: SummaryDef): void;
  /** 設定の actions にある、リソース全体が対象（target: "file"）のアクションを、開いているリソースに実行する。 */
  runAction(actionId: string): void;
}

/**
 * 設定の toolbar の show の 1 つ。文字列は、ToolbarItem の id。options は、module の部品にそのまま渡る。
 * group を書くと、部品の既定のまとまりではなく、そのまとまりに並べる。
 */
export type ToolbarUse = string | { use: string; options?: Options; group?: ToolbarGroupId };

/**
 * 設定の toolbar。標準の並び（同梱のプラグインの部品）を土台にして、足す部品と消す部品を書く。
 * 配列で書くと、show だけを書いたのと同じ（標準の並びに、その部品を足す）。
 */
export interface ToolbarConfig {
  /**
   * 土台にする並び。"standard"（既定）: 標準の並び。"empty": 何もないところから、show に書いた部品だけを並べる。
   */
  base?: "standard" | "empty";
  /**
   * 足す部品。まとまりごとに、土台の部品のあとに、書いた順で並ぶ。土台にある部品を書くと、その部品を、ここに書いた位置
   * （group を書けば、そのまとまり）に移す。
   */
  show?: ToolbarUse[];
  /**
   * 土台の並びから消す部品。部品の ID か、ID の前半（"." で区切った階層。"builtin.toolbar.rowStates" は、その下の部品すべて）。
   * show に書いた部品は、ここに当てはまっても並ぶ。
   */
  hide?: string[];
}

/** 独自描画が、同じ行のセルを読んだ結果（CellRenderContext.row.cell）。値と、値に添えた情報。 */
export interface RenderRowCell {
  value: unknown;
  /** 値を、プロジェクトの記法で分けたトークン（独自描画を選んだ列の、空でない文字列の値だけ）。 */
  tokens?: TextToken[];
  /** 検証の指摘（本文の列だけ）。 */
  issues?: { validatorId: string; code: string; message: string; severity: Severity; range?: { start: number; end: number } }[];
  /** 生成列の状態。fresh: 最新。stale: 入力が変わった（前の結果が残っている）。missing: まだ生成していない。 */
  generated?: "fresh" | "stale" | "missing";
  /** 値に添えた説明（生成器が付けた判定の理由、レビューのコメントなど）。 */
  comment?: string;
  /** 計算列のエラーの説明。 */
  error?: string;
}

/** ブラウザ用モジュールが受け取る情報。 */
export interface CellRenderContext {
  value: unknown;
  /** 計算列などのエラーの説明。 */
  error?: string;
  /**
   * 値を、プロジェクトの記法（TextSyntax）で分けたトークン。値が空でない文字列のときだけ入る。
   * 変数、タグ、制御コードの種類（kind）と、用語集の用語の印（term）を持つ。range をつなげると、値の全体になる。
   * 独自描画が、記法の色分けや用語のハイライトを、記法を自分で解釈し直さずに描くために使う。
   */
  tokens?: TextToken[];
  column: { id: string; label?: string; type?: ColumnType; options?: Options };
  language?: { id: LanguageId; label: string };
  entryKey: string;
  resourceId: string;
  theme: "light" | "dark";
  readOnly: boolean;
  /** 値を保存する。読み取り専用の列や、権限がない場合は undefined。本文の列では渡さない（本文は編集画面で変える）。 */
  setValue?(value: unknown): Promise<void>;
  /**
   * どこに描くか。cell: 表のセル。dialog: セルを開いた画面（列の open が { renderer } のときの画面と、見比べる画面の値の欄）。
   * 表のセルは狭く、行の高さに合わせて切られる。画面では、広い場所に全体を描ける。
   */
  surface: "cell" | "dialog";
  /**
   * 同じ行のほかの値を読む（surface が "dialog" のときだけ渡す）。言語ごとの列は language を指定する。
   * 本文は、本文の列の ID で読む。読めるのは、いまの利用者に見える列の値。
   */
  row?: {
    get(columnId: string, language?: LanguageId): unknown;
    /**
     * 同じ行のセルを、値に添えた情報（記法のトークン、検証の指摘、生成列の状態、説明）ごと読む。
     * その列がない、いまの利用者に見えない、その言語にない列のときは undefined。
     */
    cell(columnId: string, language?: LanguageId): RenderRowCell | undefined;
  };
}

/**
 * ブラウザ用モジュールの既定の書き出しの形。
 * E はセルの要素の型。ブラウザ向けに型を付けて書くなら CellRendererModule<HTMLElement> とする
 * （SDK 自体は Node 用で、ブラウザの型を持たないため）。
 */
export interface CellRendererModule<E = unknown> {
  /**
   * セルの中身を element に描く。値が変わるたびに呼ばれる。
   * 後片付けが必要なら関数を返す（次の描画の前と、セルが消えるときに呼ばれる）。
   */
  render(element: E, ctx: CellRenderContext): void | (() => void);
}

// ---------------------------------------------------------------------------
// 進捗の計算
// ---------------------------------------------------------------------------

/** 進捗の計算が受け取る値。 */
export interface ProgressContext {
  resource: ResourceRef;
  /** リソースの全行（リソースの中の並び順）。本文は未保存の編集を含む。列の値は row.get で読む。 */
  rows: RowSnapshot[];
  languages: LanguageDef[];
  columns: ColumnDef[];
  /** 設定の grid.progress で渡された値。 */
  options: Options;
}

/** 進捗の数。complete / total が進捗率になる。どちらも 0 以上の数で、complete は total 以下。 */
export interface ProgressValue {
  complete: number;
  total: number;
}

/**
 * リソースの進捗の計算。ツリーに出す進捗率を、スタジオの決まり（どの行を数えるか、何をもって済みとするか、重み）で
 * 計算する。設定の grid.progress で選ぶ。選ぶと、列の選択肢（complete）から数える既定の進捗の代わりに、これを出す。
 */
export interface ProgressCalculator {
  id: string;
  /**
   * リソース 1 つ分の進捗を、言語ごとに返す（キーは言語の ID。進捗を出さない言語は入れない）。
   * リソース、未保存の編集、列の値、設定のどれかが変わるたびに呼ばれる。
   */
  calculate(ctx: ProgressContext): Record<LanguageId, ProgressValue> | Promise<Record<LanguageId, ProgressValue>>;
  /** 数の単位の名前（ツリーの進捗の説明に出す。例: "文字"）。省略時は単位を出さない。 */
  unit?: string;
}

// ---------------------------------------------------------------------------
// 行の絞り込み
// ---------------------------------------------------------------------------

/** 絞り込みが読む、同じ行のセル。 */
export interface RowFilterCell {
  /** セルの値（本文は、未保存の編集があればその値）。 */
  value: unknown;
  /** 値を付けたあとで、対象の本文が変わった（レビュー列、basis: "text" の列、生成列）。 */
  stale?: boolean;
  /** 生成列のみ。fresh: 最新。stale: 入力や設定が変わった。missing: まだ生成していない。 */
  generated?: "fresh" | "stale" | "missing";
}

export interface RowFilterContext {
  entry: Entry;
  /** scope: "language" の絞り込みでは、確かめている言語。 */
  language?: LanguageDef;
  row: {
    /**
     * 同じ行のセル。columns で知らせた列だけ読める（知らせていない列、その言語にない列は undefined）。
     * 言語ごとの列は、確かめている言語のセルだけを読める（scope: "entry" の絞り込みでは、行に 1 つの列だけを読める）。
     */
    cell(columnId: string): RowFilterCell | undefined;
  };
  /** 設定の filters で渡された値。 */
  options: Options;
}

/**
 * 名前の付いた、行の絞り込み。設定の filters で選ぶと、ツールバーの「状態で絞り込む」にボタンが出て、
 * 条件式（where）でも、設定の id を欄として書ける（例: `notBackTranslated@ko`、`not notBackTranslated`）。
 * 列の値の比べ方だけでは書けない条件（同じ言語の 2 つの列を見比べる、生成列がまだない、など）に使う。
 */
export interface RowFilterDef {
  id: string;
  /** ボタンの名前（設定の label で上書きできる）。 */
  label: string;
  /** ボタンの説明（設定の description で上書きできる）。 */
  description?: string;
  /**
   * language: 言語ごとに確かめる（ボタンと、言語を付けない欄は、対象の言語のどれかが合う行）。
   * entry: 行に 1 回だけ確かめる。
   */
  scope: "entry" | "language";
  /** test が読む列の ID。ここで知らせた列だけを読み込む。 */
  columns(options: Options): string[];
  /** その行（scope: "language" では、その行のその言語）が、条件に合うか。 */
  test(ctx: RowFilterContext): boolean;
}

/** 設定の filters の 1 つ。id を省くと、絞り込みの id（use）がそのまま欄の名前になる。 */
export type RowFilterUse = string | { use: string; id?: string; label?: string; description?: string; options?: Options };

// ---------------------------------------------------------------------------
// プラグイン
// ---------------------------------------------------------------------------

/**
 * 拡張ポイントの実装をまとめた単位。
 * プラグインは実装を登録するだけで、どれを使うかは設定（`use`）が決める。
 */
export interface Plugin {
  name: string;
  version?: string;
  /** 対応するプラグイン API の版。省略時は現在の版とみなす。 */
  apiVersion?: number;
  trees?: TreeProvider[];
  formats?: Format[];
  syntaxes?: TextSyntax[];
  sources?: ColumnSource[];
  columns?: ColumnDef[];
  generators?: Generator[];
  actions?: Action[];
  validators?: Validator[];
  hooks?: WorkflowHook[];
  renderers?: CellRenderer[];
  glossaries?: GlossaryProvider[];
  progress?: ProgressCalculator[];
  filters?: RowFilterDef[];
  toolbarItems?: ToolbarItem[];
  /**
   * このプラグインの設定の宣言。宣言すると、設定の画面の「プラグインの設定」に入力欄が出て、
   * 値はプロジェクトの `loc-studio-plugin-settings/<プラグインの名前>.json` に保存される。
   * 値は、入口の関数が受け取る `setup.settings.get(key)` で読む（PluginSetupContext）。
   */
  settings?: PluginSettingDef[];
  /**
   * このプラグインが `host.secrets.get(名前)` で読む秘密情報の宣言。宣言すると、設定の画面の「秘密情報」に、
   * 名前と説明の付いた入力欄が出る（値は、個人の設定フォルダか、プロジェクトのフォルダの loc-studio.local.json に置く）。
   * 宣言しなくても、`secrets.get` は使える（画面では、名前を入力して足す）。
   */
  secrets?: PluginSecretDef[];
}

/** プラグインが読む秘密情報の 1 つ（設定の画面に出すための宣言）。 */
export interface PluginSecretDef {
  /** 秘密情報の名前（`host.secrets.get` に渡す名前。プラグインの中で重複しない、空でない文字列）。 */
  name: string;
  /** 設定の画面に出す名前。 */
  label: string;
  /** 設定の画面に出す説明（何に使うか、どこで手に入るか）。 */
  description?: string;
}

/** プラグインの設定の 1 項目。 */
export interface PluginSettingDef {
  /** 設定ファイルのキー（プラグインの中で重複しない、空でない文字列）。 */
  key: string;
  /** 設定の画面に出す名前。 */
  label: string;
  /** 設定の画面に出す説明。 */
  description?: string;
  /** 値の種類。"enum" は options のどれか（値は文字列）。 */
  type: "string" | "number" | "boolean" | "enum";
  /** type: "enum" の選択肢（1 つ以上）。 */
  options?: { value: string; label?: string }[];
  /** type: "string" の値を、複数行の入力欄で編集する（プロンプトなどの長い文章）。 */
  multiline?: boolean;
  /** 設定ファイルに値がないときの値。省略すると、値なし（undefined）。 */
  default?: string | number | boolean;
}

/** プラグインの設定の値を読む窓口。 */
export interface PluginSettingsReader {
  /**
   * 宣言した設定の値。設定ファイルに値がなければ default、default もなければ undefined。
   * 宣言していないキーを渡すと例外。読み込みが終わる前（入口の関数の中）で呼ぶと例外になるので、
   * validate や run など、拡張ポイントの関数の中で呼ぶ（呼ぶたびに、いまの値を返す）。
   */
  get(key: string): string | number | boolean | undefined;
}

/** 入口の関数（既定のエクスポートが関数のとき）が受け取るもの。 */
export interface PluginSetupContext {
  settings: PluginSettingsReader;
}

/** プラグインのファイルが既定で書き出すもの。値そのものか、値を返す関数。 */
export type PluginModule = Plugin | ((setup: PluginSetupContext) => Plugin | Promise<Plugin>);

// ---------------------------------------------------------------------------
// 設定
// ---------------------------------------------------------------------------

/** 名前で実装を選ぶ。文字列だけでも書ける。 */
export type UseRef = string | { use: string; options?: Options };

/**
 * プラグインが登録した列を名前で選び、必要なところだけ上書きする。
 * 例: { use: "builtin.textStatus", type: { enum: [...] } }
 */
export interface ColumnUse {
  use: string;
  id?: string;
  label?: string;
  languages?: LanguageId[];
  type?: ColumnType;
  source?: string;
  of?: string;
  actions?: string[];
  generator?: string;
  options?: Options;
  display?: ColumnDef["display"];
  renderer?: string;
  open?: CellOpen;
}

export interface FormatUse {
  use: string;
  /** 対象のリソースのパス（glob）。省略時は Format.match だけで判定する。 */
  match?: string;
  options?: Options;
}

export interface ValidatorUse {
  use: string;
  options?: Options;
  severity?: Severity;
  languages?: LanguageId[];
  columns?: string[];
}

export interface StorageConfig {
  driver: "sqlite" | "postgres";
  /** SQLite のファイルの場所。`${env:NAME}` が使える。 */
  path?: string;
  /** ネットワーク上の SQLite を複数人で使うときの設定。 */
  sharing?: { mode: "lockfile"; staleAfterMs?: number; waitMs?: number };
  /** Postgres の接続先。`${env:NAME}` が使える。 */
  url?: string;
  /** Postgres のスキーマ名。1 つのデータベースを複数のプロジェクトで分けて使える。既定は "loc_studio"。 */
  schema?: string;
}

/** 役割に与える権限。見ること（view）は、役割を持つ全員ができる。 */
export type RoleCapability = "edit" | "review" | "run" | "structure" | "manage";

/**
 * 役割（Web モード）。利用者にはプロジェクトごとに役割を 1 つ割り当てる。
 * 省略した絞り込み（editColumns など）は「制限なし」。空の配列は「どれもできない」。
 */
export interface RoleDef {
  /** 画面に出す名前。省略時は役割の ID。 */
  label?: string;
  /**
   * edit: 本文と列の値の変更、保存。review: レビューの投稿と転載。run: アクションと生成の実行。
   * structure: 行の追加・削除・キーの変更、リソースの作成。
   * manage: プロジェクト設定の変更、プラグインの再読み込み、ほかの人のジョブの取り消し。
   */
  can: RoleCapability[];
  /** edit で変えられる列の ID（本文の列も含む）。省略時はすべての列。 */
  editColumns?: string[];
  /** review で投稿できるレビュー列の ID。省略時はすべてのレビュー列。 */
  reviewColumns?: string[];
  /** run で実行できるアクションの ID。省略時は設定の actions のすべて。 */
  actions?: string[];
  /** run で生成できる生成列の ID。省略時はすべての生成列。 */
  generators?: string[];
  /** 見えるリソースのパス（glob）。省略時はすべて。見えないリソースは、ないものとして扱う。 */
  resources?: string[];
}

/** 本文の編集画面の設定。 */
export interface EditorConfig {
  /**
   * 参照欄に、基になる言語（basedOn）のほかに並べる言語。中継の言語（たとえば日本語が原文で、英語を見ながら訳す）に使う。
   */
  referenceLanguages?: LanguageId[];
  /**
   * 参照欄に出す列の ID（行に 1 つの列と、編集中の言語の列）。備考、話者、文字数の上限などを訳しながら見るために使う。
   * 省略時は、その言語の生成列だけ。
   */
  referenceColumns?: string[];
  /** 本文の長さの数え方。 */
  count?: {
    /**
     * codepoints: Unicode のコードポイント数（既定）。utf16: UTF-16 の単位の数。bytes: UTF-8 のバイト数。
     * width: 全角を 2、それ以外を 1 と数えた幅（改行は数えない）。
     */
    unit?: "codepoints" | "utf16" | "bytes" | "width";
    /** true: 変数・タグ・制御コード（記法が分けたトークン）を数えない。 */
    skipTokens?: boolean;
  };
}

export interface ProjectConfig {
  name?: string;
  languages: LanguageDef[];
  editor?: EditorConfig;
  /**
   * 役割の定義（Web モード）。同梱の viewer / translator / reviewer / manager に足すか、同じ ID で置き換える。
   * サーバーの管理者は、ここの定義にかかわらずすべてできる。
   */
  roles?: Record<string, RoleDef>;
  /**
   * 信頼の確認（画面のローカルモード）。"prompt"（既定）: このプロジェクトのプラグイン、コードの設定、設定ファイルの基盤の項目を、
   * 利用者が確認するまで使わない。"always": 確認せずに使う（プロジェクトを開いただけで、そのフォルダのコードが動く）。
   * 設定ファイル（loc-studio.project.json）に書いたときだけ効く（コードの設定と、プロジェクトのローカル設定に書いても効かない）。
   * コマンドラインと Web モードは、この値にかかわらず確認しない。
   */
  trust?: "prompt" | "always";
  /** プラグインを探すフォルダ（プロジェクトからの相対パス）。既定は ["loc-studio-plugins"]。 */
  pluginDirs?: string[];
  tree?: UseRef;
  formats?: FormatUse[];
  /** 既定の本文の記法（複数可。前から順に適用する）。 */
  syntaxes?: string[];
  /** 列ソースに名前を付ける。列の `source` はこの名前か、登録済みの列ソースの id。 */
  sources?: Record<string, UseRef>;
  /** 列の並び。列の定義そのものか、プラグインが登録した列の名前。 */
  columns?: (ColumnDef | ColumnUse)[];
  generators?: Record<string, UseRef>;
  actions?: UseRef[];
  /** 書き込みの前後に呼ぶフック。書いた順に呼ぶ。 */
  hooks?: UseRef[];
  /** 用語ソース（リソースとは別の場所から用語を読む実装）。書いた順に、リソースの用語のあとに足す。 */
  glossaries?: UseRef[];
  /** 名前の付いた行の絞り込み（プラグインが登録した RowFilterDef）。書いた順に、ツールバーに並ぶ。 */
  filters?: RowFilterUse[];
  validators?: (string | ValidatorUse)[];
  validation?: {
    blockComplete?: Severity | false;
    /**
     * 訳文を保存したあとで基になる言語の本文が変わったら「要確認」の印を付けるか。既定は true。
     * false にすると印を付けない（本文の変更への追従を、フックなど別の決まりで行うスタジオ向け）。
     */
    recheck?: boolean;
  };
  review?: { targets?: UseRef[] };
  storage?: StorageConfig;
  /** ローカル設定の初期値と固定。 */
  localSettings?: { defaults?: Record<string, unknown>; enforce?: Record<string, unknown> };
  languageSets?: Record<string, LanguageId[]>;
  grid?: {
    pinCommon?: boolean;
    maxPinnedRatio?: number;
    /**
     * ツリーに進捗を出す列の ID（選択肢に complete のある列）。
     * 省略時は、最初のレビュー列、なければ最初の選択式の列。
     */
    progressColumn?: string;
    /**
     * 進捗の数え方。rows: 行数（既定）。characters: 原文の文字数（コードポイント数）。words: 原文の語数（空白で区切った数）。
     * 原文は、その言語の基になる言語（basedOn）の本文。基になる言語のない言語と、行に 1 つの列では、最初の原文の言語の本文。
     */
    progressUnit?: "rows" | "characters" | "words";
    /**
     * 進捗の計算（プラグインが登録した ProgressCalculator の id）。選ぶと、ツリーの進捗は、この計算の結果になる
     * （progressColumn と progressUnit は使わない）。
     */
    progress?: UseRef;
  };
  /**
   * ツールバーに並べる部品（プラグインが登録した ToolbarItem）。省略すると、同梱のプラグインの部品（標準のツールバー）を並べる。
   * 標準の並びに足す部品（show）と、標準の並びから消す部品（hide）を書く。配列は、show だけを書いたのと同じ。
   */
  toolbar?: ToolbarUse[] | ToolbarConfig;
  /** 画面のうち、このプロジェクトのワークフローで使わない部品を出さないようにする。 */
  ui?: UiConfig;
  /**
   * プロジェクトのお気に入り（チームで共有する、絞り込みや集計のショートカット）。書いた順に、お気に入りのメニューとパネルに並ぶ。
   * toolbar を true にしたものは、ツールバーにもボタンで出る。
   */
  favorites?: ProjectFavorite[];
}

/**
 * ツールバーのほかの、画面の部品の ID（設定の ui.hide に書く）。ツールバーの部品は、設定の toolbar で決める。
 * 隠すのは見た目だけで、機能や権限は変わらない（権限は roles で決める）。
 */
export type UiPartId =
  | "topbar.plugins"
  | "tree.search"
  | "tree.create"
  | "tree.progress"
  | "tree.issues"
  | "tree.matchCounts"
  | "sidebar.favorites"
  | "status.storage"
  | "status.resourceIssues";

export interface UiConfig {
  /** 出さない部品の ID。知らない ID は、警告を出して無視する。 */
  hide?: UiPartId[];
}

/** 集計の定義。条件に合う行を、区切りの欄の値ごとに数え、条件ごとの数も出す。 */
export interface SummaryDef {
  /**
   * true: 言語ごとに集計する（対象の言語を 1 つずつ見て、言語ごとの行を出す）。
   * 条件式と区切りの欄で言語を省いた言語ごとの列は、その言語の列になる。
   */
  perLanguage?: boolean;
  /** 区切りの欄（条件式の欄と同じ書き方。4 つまで）。値の組ごとに 1 行になる。 */
  groupBy?: string[];
  /** 数える条件。条件ごとに、合う行の数を列として出す。 */
  counts?: SummaryCount[];
  /** 計算列。行数、原文の量、数える条件の数から、率や差を計算して、列として出す。 */
  calcs?: SummaryCalc[];
}

/** 集計の計算列。 */
export interface SummaryCalc {
  /** 列の見出し。数える条件や、ほかの計算列と重ねられない。 */
  label: string;
  /**
   * 計算式。数、列の名前（rows / characters / words、数える条件と計算列の見出し）、+ - * / とかっこが書ける。
   * total(式) は合計の行での値、subtotal(式) は先頭の列（言語か、1 つ目の区切り）の値が同じ行を合わせた値。
   * 例: "翻訳済み / rows"、"rows / total(rows)"。
   */
  expr: string;
  /** 表示の形。"percent" は百分率（0.5 を 50.0% と出す）。省略すると数。 */
  format?: "number" | "percent";
  /** 小数点以下の桁数（0〜6）。省略すると、百分率は 1 桁、数は 2 桁まで（末尾の 0 は出さない）。 */
  digits?: number;
}

export interface SummaryCount {
  /** 列の見出し。 */
  label: string;
  /** 条件式。 */
  where: string;
}

/** プロジェクトのお気に入り（設定の favorites の 1 つ）。 */
export interface ProjectFavorite {
  /** ほかのお気に入りと重ならない ID。 */
  id: string;
  /** メニューとボタンに出す名前。 */
  label: string;
  /** ボタンのツールチップ。 */
  description?: string;
  /** 絞り込みの条件式。省略時は、絞り込まない。 */
  where?: string;
  /** 選んだときに表示する言語。省略時は、いまの表示のまま。 */
  languages?: LanguageId[];
  /**
   * 開く画面。grid: 開いているリソースの表（既定）。search: プロジェクト全体の検索結果。summary: 集計。
   * summary を書いたときの既定は summary。
   */
  view?: "grid" | "search" | "summary";
  /** 集計の定義（view が summary のとき）。 */
  summary?: SummaryDef;
  /** true: ツールバーにボタンで出す。 */
  toolbar?: boolean;
}
