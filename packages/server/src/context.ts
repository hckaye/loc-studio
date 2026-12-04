/**
 * ワークスペースの内部状態と、各メソッドが共通に使う補助。
 */
import {
  columnAppliesTo,
  createGlossary,
  DEFAULT_GLOSSARY_CACHE_SECONDS,
  glossaryHash,
  isEnforceable,
  loadProviderTerms,
  resolveUserName,
  secretEnvName,
  termsOfResource,
} from "@loc-studio/core";
import type { Project, ResolvedColumnSource, ResolvedSetting, SettingsLayers } from "@loc-studio/core";
import type { Store } from "@loc-studio/store";
import type {
  Action,
  CellRef,
  ColumnDef,
  Entry,
  EntryData,
  Generator,
  Glossary,
  GlossaryTerm,
  LanguageDef,
  LanguageId,
  Options,
  SecretReader,
  UseRef,
} from "@loc-studio/sdk";
import { ApiError } from "./api-types.js";
import type { HistoryCause, JobInfo, UserSettingsStore } from "./api-types.js";
import { DocumentCache } from "./documents.js";
import type { DocState } from "./documents.js";
import { DraftStore, DRAFTS_NS } from "./drafts.js";
import { textHash } from "./hash.js";
import { JobManager, JOBS_LOG_NS } from "./jobs.js";
import { KeyedMutex } from "./mutex.js";
import { currentCall, currentCallState } from "./call-context.js";
import { resourceVisible } from "./permissions.js";

export const HISTORY_NS = "core.history";
export const TEXT_VERSIONS_NS = "core.text-versions";
export const TEXT_BASIS_NS = "core.text-basis";
export const GENERATED_NS = "core.generated";
export const GENERATED_CELLS_NS = "core.generated-cells";
export const REVIEW_FORWARDS_NS = "core.review-forwards";
/** リソースごとの「安定 ID → キー」（kv。キーの変更に追従するために覚えておく）。 */
export const STABLE_KEYS_NS = "core.stable-keys";

export interface HistoryData {
  oldValue: unknown;
  newValue: unknown;
  cause: HistoryCause;
  causeRef?: string;
}

export const normalizeUse = (ref: UseRef): { use: string; options: Options } =>
  typeof ref === "string" ? { use: ref, options: {} } : { use: ref.use, options: ref.options ?? {} };

export const enumOf = (column: ColumnDef) =>
  typeof column.type === "object" && column.type !== null && Array.isArray(column.type.enum) ? column.type : undefined;

/** 値のない enum の列は type.default とみなす。 */
export const defaultValue = (column: ColumnDef): unknown => enumOf(column)?.default;

/** 値をリソースの中に持つ列（フォーマット経由で読み書きする meta 列）。 */
export const isFileColumn = (column: ColumnDef): boolean =>
  column.kind === "meta" && (column.source === undefined || column.source === "file");

export const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export interface WsContextInit {
  project: Project;
  shared: Store;
  local: Store;
  /** プラグインに見せる環境変数（Web モードでは許可した名前だけ）。 */
  env: Record<string, string | undefined>;
  /** 秘密情報（LOC_STUDIO_SECRET_*）を読む環境変数。省略時は env。 */
  secretEnv?: Record<string, string | undefined>;
  layers: SettingsLayers;
  localFile: string;
  userDataDir: string;
  storagePath: string;
  storageShared: boolean;
  revisionCheckIntervalMs?: number;
  userSettings?: UserSettingsStore;
  /** 確認のモード（pluginTrust: "prompt"）か。 */
  promptTrust?: boolean;
}

export class WsContext {
  project!: Project;
  readonly shared: Store;
  readonly local: Store;
  readonly env: Record<string, string | undefined>;
  layers: SettingsLayers;
  readonly localFile: string;
  readonly userDataDir: string;
  readonly storagePath: string;
  readonly storageShared: boolean;
  readonly userSettings?: UserSettingsStore;
  readonly promptTrust: boolean;

  readonly docs: DocumentCache;
  readonly drafts: DraftStore;
  readonly jobs: JobManager;
  readonly locks = new KeyedMutex();
  /** 実行中に起きた、利用者に知らせたい問題（転載の失敗など）。新しいものを後ろに足す。 */
  readonly runtimeWarnings: string[] = [];
  /** このワークスペースを通した変更のたびに増える（ドラフトも含む）。 */
  localSeq = 0;
  /** 設定・プラグインを読み直すたびに増える。 */
  configGen = 0;
  /** 列ソースが外部の変更を知らせる（ColumnSource.subscribe）たびに増える。統計などのキャッシュの鍵に入れる。 */
  sourceSeq = 0;
  /** 始めた監視（ツリーの watch、列ソースの subscribe）をやめる関数。 */
  private watchers: (() => void)[] = [];

  private columnsCache?: { gen: number; columns: ColumnDef[]; byId: Map<string, ColumnDef> };
  private sourceCache = new Map<string, ResolvedColumnSource | undefined>();
  private userCache?: ResolvedSetting<string>;
  private knownTextHashes = new Set<string>();
  /** リソースごとの用語（stamp は、読み直した版、未保存の編集の版、設定の世代）。 */
  private termsCache = new Map<string, { stamp: string; terms: GlossaryTerm[] }>();
  /** 用語集（鍵は、見えるリソースと、その stamp の並び）。利用者ごとに見えるリソースが違うので、いくつか覚えておく。 */
  private glossaryCache = new Map<string, Glossary>();
  private glossaryHashes = new WeakMap<Glossary, string>();
  /** 用語ソースごとの結果（設定の glossaries の並びの位置ごと）。seq は読み直すたびに変わる番号。 */
  private providerCache = new Map<number, { gen: number; at: number; seq: number; terms: GlossaryTerm[] }>();
  private providerLoading = new Map<number, Promise<void>>();
  private providerSeq = 0;
  /** いまの時刻（ミリ秒）。用語ソースの結果を覚えておく時間の判定に使う。 */
  now: () => number = () => Date.now();
  readonly secrets: SecretReader;
  /** 環境変数（LOC_STUDIO_SECRET_<名前>）に、その名前の秘密情報があるか。値は返さない。 */
  readonly hasEnvSecret: (name: string) => boolean;

  constructor(init: WsContextInit) {
    this.project = init.project;
    this.shared = init.shared;
    this.local = init.local;
    this.env = init.env;
    this.layers = init.layers;
    this.localFile = init.localFile;
    this.userDataDir = init.userDataDir;
    this.storagePath = init.storagePath;
    this.storageShared = init.storageShared;
    if (init.userSettings) this.userSettings = init.userSettings;
    this.promptTrust = init.promptTrust === true;
    this.docs = new DocumentCache(() => this.project, init.revisionCheckIntervalMs, (r) => resourceVisible(r.path));
    this.drafts = new DraftStore(this.local.cells(DRAFTS_NS), () => this.textColumn()?.id);
    this.jobs = new JobManager(
      () => this.shared.log<JobInfo>(JOBS_LOG_NS),
      () => this.userName(),
      (m) => this.warn(m),
      () => this.bump(),
    );
    const layers = (): SettingsLayers => this.layers;
    this.hasEnvSecret = (name) => {
      const fromEnv = (init.secretEnv ?? init.env)[secretEnvName(name)];
      return fromEnv !== undefined && fromEnv !== "";
    };
    this.secrets = {
      get(name) {
        // 個人の設定フォルダのローカル設定の "secrets.<名前>" を先に見て、なければプロジェクトのローカル設定
        // （loc-studio.local.json の settings）、それもなければ環境変数。
        const local = layers().local?.[`secrets.${name}`];
        if (typeof local === "string" && local !== "") return local;
        const projectLocal = layers().projectLocal?.[`secrets.${name}`];
        if (typeof projectLocal === "string" && projectLocal !== "") return projectLocal;
        const fromEnv = (init.secretEnv ?? init.env)[secretEnvName(name)];
        return fromEnv !== undefined && fromEnv !== "" ? fromEnv : undefined;
      },
    };
  }

  // ---------------------------------------------------------------------------
  // 利用者と設定
  // ---------------------------------------------------------------------------

  userInfo(): ResolvedSetting<string> {
    // Web モードの呼び出しの中では、アカウントの名前（設定では変えられない）。
    const call = currentCall();
    if (call) return { key: "user.name", value: call.user.name, source: "enforce", locked: true };
    this.userCache ??= resolveUserName(this.layers);
    return this.userCache;
  }

  /** いまの設定の層。Web モードの呼び出しの中では、その利用者の設定を local の層に使う。 */
  currentLayers(): SettingsLayers {
    return currentCallState()?.layers ?? this.layers;
  }

  /** 記録に残すいまのユーザー名。共有 DB とプラグインのホストが同じ関数を使う。 */
  userName(): string {
    return this.userInfo().value;
  }

  setLayers(layers: SettingsLayers): void {
    this.layers = layers;
    this.userCache = undefined;
  }

  isLocked(key: string): boolean {
    const enforce = this.currentLayers().enforce;
    return enforce !== undefined && Object.prototype.hasOwnProperty.call(enforce, key) && enforce[key] !== undefined && isEnforceable(key);
  }

  bump(): void {
    this.localSeq++;
  }

  warn(message: string): void {
    // 同じ警告を何度も積まない（info を呼ぶたびに確かめる警告など）。
    if (this.runtimeWarnings.includes(message)) return;
    this.runtimeWarnings.push(message);
    if (this.runtimeWarnings.length > 100) this.runtimeWarnings.splice(0, this.runtimeWarnings.length - 100);
    this.project.host.log(message);
  }

  /** 設定やプラグインを読み直したあとの後始末。 */
  async afterReload(): Promise<void> {
    this.configGen++;
    // 読み直す前の設定とプラグインについての警告は、もう当たらないので捨てる（まだ当たる警告は、読み直したあとで出し直される）。
    // たとえば、ツリーを出すプラグインを信頼する前の「ツリーが登録されていません」の警告を、信頼したあとに残さない。
    this.runtimeWarnings.length = 0;
    this.termsCache = new Map();
    this.glossaryCache = new Map();
    this.providerCache = new Map();
    this.columnsCache = undefined;
    this.sourceCache = new Map();
    this.docs.clear();
    await this.drafts.load();
    this.startWatching();
  }

  /**
   * 外部の変更の監視を始める（すでに始めていれば、やめてから始め直す）。
   * ツリーが知らせたリソースは読み直し、列ソースが知らせたら画面に変更を伝える。実装のないツリーや列ソースでは何もしない。
   */
  startWatching(): void {
    this.stopWatching();
    const begin = (what: string, start: () => (() => void) | undefined): void => {
      try {
        const stop = start();
        if (typeof stop === "function") this.watchers.push(stop);
      } catch (err) {
        this.warn(`${what}の変更の監視を開始できませんでした: ${errorText(err)}`);
      }
    };
    begin("リソース", () =>
      this.project.watchResources((resource) => {
        if (resource && typeof resource.id === "string") this.docs.invalidate(resource.id);
        this.bump();
      }),
    );
    const seen = new Set<string>();
    for (const column of this.columns()) {
      const resolved = this.columnSource(column);
      if (!resolved || seen.has(resolved.name)) continue;
      seen.add(resolved.name);
      const { source } = resolved;
      if (typeof source.subscribe !== "function") continue;
      begin(`列ソース "${resolved.name}" `, () =>
        source.subscribe!(this.project.sourceContext(resolved), () => {
          this.sourceSeq++;
          this.bump();
        }),
      );
    }
  }

  stopWatching(): void {
    for (const stop of this.watchers.splice(0)) {
      try {
        stop();
      } catch (err) {
        this.project.host.log(`変更の監視を停止する処理が失敗しました: ${errorText(err)}`);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 列と言語
  // ---------------------------------------------------------------------------

  columns(): ColumnDef[] {
    if (!this.columnsCache || this.columnsCache.gen !== this.configGen) {
      const columns = this.project.columns();
      this.columnsCache = { gen: this.configGen, columns, byId: new Map(columns.map((c) => [c.id, c])) };
    }
    return this.columnsCache.columns;
  }

  column(id: string): ColumnDef | undefined {
    this.columns();
    return this.columnsCache!.byId.get(id);
  }

  textColumn(): ColumnDef | undefined {
    return this.columns().find((c) => c.kind === "text");
  }

  requireTextColumn(): ColumnDef {
    const col = this.textColumn();
    if (!col) throw new ApiError("invalid", "本文の列（kind: \"text\"）が設定の columns にありません。");
    return col;
  }

  columnSource(column: ColumnDef): ResolvedColumnSource | undefined {
    if (!this.sourceCache.has(column.id)) this.sourceCache.set(column.id, this.project.columnSource(column));
    return this.sourceCache.get(column.id);
  }

  language(id: LanguageId): LanguageDef | undefined {
    return this.project.language(id);
  }

  requireLanguage(id: LanguageId): LanguageDef {
    const l = this.language(id);
    if (!l) throw new ApiError("invalid", `言語 "${id}" はプロジェクトにありません。`);
    return l;
  }

  /** 列がその言語に出るか（entry スコープの列は undefined のときだけ）。 */
  applies(column: ColumnDef, language: LanguageId | undefined): boolean {
    if (column.scope === "entry") return language === undefined;
    return language !== undefined && columnAppliesTo(column, language);
  }

  cellId(column: ColumnDef, language?: LanguageId): string {
    return column.scope === "language" ? `${column.id}@${language ?? ""}` : column.id;
  }

  parseCellId(cellId: string): { column: ColumnDef; language?: LanguageDef } {
    if (typeof cellId !== "string" || cellId === "") throw new ApiError("invalid", "cellId を指定してください。");
    const direct = this.column(cellId);
    if (direct && direct.scope === "entry") return { column: direct };
    for (let i = cellId.indexOf("@"); i >= 0; i = cellId.indexOf("@", i + 1)) {
      const column = this.column(cellId.slice(0, i));
      if (!column || column.scope !== "language") continue;
      const language = this.language(cellId.slice(i + 1));
      if (!language) continue;
      if (!columnAppliesTo(column, language.id)) {
        throw new ApiError("invalid", `列 "${column.id}" は言語 "${language.id}" にはありません。`);
      }
      return { column, language };
    }
    throw new ApiError("not-found", `セル "${cellId}" に対応する列がありません（entry の列は "列 ID"、言語の列は "列 ID@言語 ID"）。`);
  }

  // ---------------------------------------------------------------------------
  // 行
  // ---------------------------------------------------------------------------

  entryOf(doc: DocState, key: string): EntryData {
    if (typeof key !== "string") throw new ApiError("invalid", "key を指定してください。");
    const i = doc.index.get(key);
    const e = i === undefined ? undefined : doc.entries[i];
    if (!e) throw new ApiError("not-found", `リソース "${doc.resource.id}" にキー "${key}" の行がありません。`);
    return e;
  }

  toEntry(doc: DocState, data: EntryData): Entry {
    const e: Entry = { key: data.key, resource: doc.resource };
    if (data.stableId !== undefined) e.stableId = data.stableId;
    if (data.meta !== undefined) e.meta = data.meta;
    if (doc.resource.glossary === true || data.term === true) e.term = true;
    return e;
  }

  /**
   * プロジェクトの用語集。いまの利用者に見えるリソースの用語だけを入れる。本文は未保存の編集を含む。
   * unrestricted なら、見えるかどうかを問わずにすべてのリソースの用語を入れる（生成器に渡す用語集。生成結果は利用者をまたいで共有するので、
   * 見ている人によって入力が変わり、結果が「変更あり」になったり、生成し直すたびに用語が出入りしたりしないようにする）。
   * リソースごとの用語は、そのリソースを読み直すか、未保存の編集が変わるまで覚えておく。
   * 用語集のリソース（ResourceRef.glossary）は、版を確かめて、外で書き換えられていたら読み直す。
   * ほかのリソース（用語の印の付いた行を含みうるもの）は、読み込み済みなら版を確かめずにそのまま使う（呼ぶたびにすべてのリソースの版を
   * 確かめると、外部の API に置いたリソースでは通信が増えるため）。リソースを開いたときや統計を出すときの版の確認で読み直されたら、それに従う。
   * 読めないリソースは、警告にして飛ばす（1 つのリソースが読めないために、ほかのリソースの表示や検証まで失敗させない）。
   */
  async glossary(opts: { unrestricted?: boolean } = {}): Promise<Glossary> {
    const languages = this.project.languages.map((l) => l.id);
    const scope = opts.unrestricted ? { ignoreVisibility: true } : {};
    const parts: string[] = [];
    const terms: GlossaryTerm[] = [];
    for (const resource of await this.docs.allResources(scope)) {
      let doc: DocState;
      try {
        doc = (resource.glossary === true ? undefined : this.docs.peek(resource.id)) ?? (await this.docs.get(resource.id, scope));
      } catch (err) {
        this.warn(`用語集の作成中にリソース "${resource.id}" を読めなかったため、その用語は使いません: ${errorText(err)}`);
        parts.push(`${resource.id}\u0000failed`);
        continue;
      }
      const stamp = `${doc.version}:${this.drafts.version(resource.id)}:${this.configGen}`;
      let cached = this.termsCache.get(resource.id);
      if (!cached || cached.stamp !== stamp) {
        cached = { stamp, terms: termsOfResource(doc.resource, doc.entries, languages, (data, language) => this.effectiveText(resource.id, data, language)) };
        this.termsCache.set(resource.id, cached);
      }
      parts.push(`${resource.id}\u0000${stamp}`);
      terms.push(...cached.terms);
    }
    const provided = await this.providerTerms();
    parts.push(provided.stamp);
    terms.push(...provided.terms);
    const key = parts.join("\u0001");
    let glossary = this.glossaryCache.get(key);
    if (!glossary) {
      glossary = createGlossary(terms);
      this.glossaryCache.set(key, glossary);
      // 古いものから捨てる（Map は入れた順）。
      while (this.glossaryCache.size > 8) this.glossaryCache.delete(this.glossaryCache.keys().next().value!);
    }
    return glossary;
  }

  /**
   * 設定の glossaries の用語ソースの用語。結果は、用語ソースの cacheSeconds（既定 300 秒）のあいだと、設定を読み直すまで覚えておく。
   * 失敗したら警告にして、前に読めた結果があればそれを使う（なければ、その用語ソースの用語はなし）。
   */
  private async providerTerms(): Promise<{ terms: GlossaryTerm[]; stamp: string }> {
    const providers = this.project.glossaryProviders();
    const gen = this.configGen;
    const terms: GlossaryTerm[] = [];
    const parts: string[] = [];
    for (let i = 0; i < providers.length; i++) {
      const { provider, options } = providers[i]!;
      const ttl = Math.max(0, provider.cacheSeconds ?? DEFAULT_GLOSSARY_CACHE_SECONDS) * 1000;
      const cached = this.providerCache.get(i);
      if (!cached || cached.gen !== gen || this.now() - cached.at >= ttl) {
        // 同時に呼ばれても、用語ソースは 1 回だけ呼ぶ。
        let loading = this.providerLoading.get(i);
        if (!loading) {
          loading = (async () => {
            const at = this.now();
            try {
              const found = await loadProviderTerms(provider, this.project.glossaryContext(options), (m) => this.warn(m));
              this.providerCache.set(i, { gen, at, seq: ++this.providerSeq, terms: found });
            } catch (err) {
              const prev = this.providerCache.get(i);
              const keep = prev && prev.gen === gen;
              this.warn(`${errorText(err)}（${keep ? "前回読み込んだ用語を使います" : "この用語ソースの用語は使いません"}）`);
              this.providerCache.set(i, keep ? { ...prev, at } : { gen, at, seq: ++this.providerSeq, terms: [] });
            }
          })().finally(() => this.providerLoading.delete(i));
          this.providerLoading.set(i, loading);
        }
        await loading;
      }
      const entry = this.providerCache.get(i)!;
      parts.push(`${provider.id}\u0000${entry.seq}`);
      terms.push(...entry.terms);
    }
    return { terms, stamp: parts.join("\u0002") };
  }

  /** 用語集の中身の値（中身が同じなら同じ値）。検証の結果のキャッシュの鍵に使う。 */
  glossaryHash(glossary: Glossary): string {
    let h = this.glossaryHashes.get(glossary);
    if (h === undefined) {
      h = glossaryHash(glossary);
      this.glossaryHashes.set(glossary, h);
    }
    return h;
  }

  /** 本文（ドラフトがあればドラフト）。 */
  effectiveText(resourceId: string, data: EntryData, language: LanguageId): string | undefined {
    const d = this.drafts.get(resourceId, data.key, language);
    return d ? d.value : data.text[language];
  }

  cellRef(resourceId: string, key: string, column: ColumnDef, language?: LanguageId): CellRef {
    const ref: CellRef = { resourceId, entryKey: key, columnId: column.id };
    if (column.scope === "language" && language !== undefined) ref.language = language;
    return ref;
  }

  // ---------------------------------------------------------------------------
  // 実装の解決
  // ---------------------------------------------------------------------------

  /** 設定の actions で選ばれたアクション。 */
  configuredActions(): { action: Action; options: Options }[] {
    return this.resolveActions(this.project.config.actions ?? []);
  }

  /** 設定 review.targets のレビュー先。 */
  reviewTargets(): { action: Action; options: Options }[] {
    return this.resolveActions(this.project.config.review?.targets ?? []);
  }

  private resolveActions(refs: UseRef[]): { action: Action; options: Options }[] {
    const out: { action: Action; options: Options }[] = [];
    for (const ref of refs) {
      const { use, options } = normalizeUse(ref);
      const action = this.project.registry.get("action", use);
      if (action) out.push({ action, options });
    }
    return out;
  }

  /** 生成列の生成器と options。設定 generators の名前から引く。 */
  generatorFor(column: ColumnDef): { generator: Generator; options: Options; name: string } | undefined {
    if (column.kind !== "generated" || column.generator === undefined) return undefined;
    const ref = this.project.config.generators?.[column.generator];
    // 設定に名前がなければ、生成器の id として引く。
    const { use, options } = ref !== undefined ? normalizeUse(ref) : { use: column.generator, options: {} };
    const generator = this.project.registry.get("generator", use);
    return generator ? { generator, options, name: column.generator } : undefined;
  }

  // ---------------------------------------------------------------------------
  // 記録
  // ---------------------------------------------------------------------------

  /** 本文の全文を版（ハッシュ）で引けるよう kv("core.text-versions") に残し、版を返す。 */
  async rememberTexts(texts: string[]): Promise<string[]> {
    const hashes = texts.map(textHash);
    const toWrite: Record<string, string> = {};
    texts.forEach((t, i) => {
      const h = hashes[i]!;
      if (!this.knownTextHashes.has(h)) toWrite[h] = t;
    });
    const keys = Object.keys(toWrite);
    if (keys.length > 0) {
      await this.shared.kv(TEXT_VERSIONS_NS).setMany(toWrite);
      for (const k of keys) this.knownTextHashes.add(k);
    }
    return hashes;
  }

  async appendHistory(entries: { cell: CellRef; data: HistoryData }[]): Promise<void> {
    if (entries.length === 0) return;
    await this.shared.log<HistoryData>(HISTORY_NS).append(entries);
  }

  /** 進捗の数え方（設定の grid.progressUnit。知らない値は行数）。 */
  progressUnit(): "rows" | "characters" | "words" {
    const unit = this.project.config.grid?.progressUnit;
    return unit === "characters" || unit === "words" ? unit : "rows";
  }

  /** 基になる言語の本文が変わったら「要確認」の印を付けるか（設定の validation.recheck。既定は付ける）。 */
  recheckEnabled(): boolean {
    return this.project.config.validation?.recheck !== false;
  }

  /** history: false の列は履歴に残さない。 */
  recordsHistory(column: ColumnDef): boolean {
    return column.history !== false;
  }
}
