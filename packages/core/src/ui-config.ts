import type { Options, ProjectConfig, ProjectFavorite, SummaryCount, SummaryDef, ToolbarComponentId, ToolbarGroupId, ToolbarItem, UiPartId } from "@loc-studio/sdk";
import type { PluginRegistry } from "./registry.js";
import { parseSummaryCalcs } from "./summary-calc.js";
import type { PluginOrigin } from "./types.js";

/**
 * 設定の ui.hide で隠せる画面の部品（ツールバーのほかの部品）。画面の側は、ここの ID で出すかどうかを決める。
 * 部品を足したら、SDK の UiPartId と、画面の出し分け（apps/web の uiHidden の呼び出し）と、docs/CONFIG.md の表を揃える。
 * ツールバーの部品は、ここには入れない（設定の toolbar の show と hide で決める）。
 */
export const UI_PARTS = [
  { id: "topbar.plugins", label: "上のバーの「プラグイン」" },
  { id: "tree.search", label: "ツリーの「名前で絞り込む」" },
  { id: "tree.create", label: "ツリーの「リソースを作成」" },
  { id: "tree.progress", label: "ツリーの進捗（進捗の列の名前と、進捗のバー）" },
  { id: "tree.issues", label: "ツリーのエラーの数" },
  { id: "tree.matchCounts", label: "ツリーの、条件に一致する行の数" },
  { id: "sidebar.favorites", label: "お気に入りのパネル" },
  { id: "status.storage", label: "下のバーの「共有 DB / ローカル DB」" },
  { id: "status.resourceIssues", label: "下のバーの「このファイルの検証」" },
] as const satisfies readonly { id: UiPartId; label: string }[];

// UiPartId に ID を足したら、上の一覧に足さないと型の確認で失敗する。
type UnlistedParts = Exclude<UiPartId, (typeof UI_PARTS)[number]["id"]>;
const _allPartsListed: UnlistedParts extends never ? true : UnlistedParts = true;
void _allPartsListed;

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * 設定の ui.hide を、隠す部品の ID の並びにする。知らない ID と、文字列でない値は、警告を出して無視する
 * （隠すのは見た目だけなので、誤った ID を無視しても、できることは広がらない）。
 */
export function resolveUiConfig(config: ProjectConfig): { hidden: UiPartId[]; warnings: string[] } {
  const warnings: string[] = [];
  const ui: unknown = config.ui;
  if (ui === undefined) return { hidden: [], warnings };
  if (!isPlainObject(ui)) {
    warnings.push('設定の ui は { "hide": ["部品の ID", …] } の形にしてください。画面の部品はすべて表示します。');
    return { hidden: [], warnings };
  }
  const hide = ui["hide"];
  if (hide === undefined) return { hidden: [], warnings };
  if (!Array.isArray(hide)) {
    warnings.push("設定の ui.hide は部品の ID の配列にしてください。画面の部品はすべて表示します。");
    return { hidden: [], warnings };
  }
  const known = new Set<string>(UI_PARTS.map((p) => p.id));
  const hidden: UiPartId[] = [];
  const unknown: string[] = [];
  for (const id of hide) {
    if (typeof id === "string" && known.has(id)) {
      if (!hidden.includes(id as UiPartId)) hidden.push(id as UiPartId);
    } else unknown.push(typeof id === "string" ? `"${id}"` : JSON.stringify(id));
  }
  if (unknown.length > 0) {
    const toolbar = hide.some((id) => typeof id === "string" && (id === "toolbar" || id.startsWith("toolbar.")));
    warnings.push(
      `設定の ui.hide にある ${unknown.join(", ")} は画面の部品の ID ではないため無視します（使える ID: ${UI_PARTS.map((p) => p.id).join(", ")}）。` +
        (toolbar ? 'ツールバーの部品は、設定の toolbar の hide に、部品の ID（"builtin.toolbar.undo" など）を書いて消します。' : ""),
    );
  }
  return { hidden, warnings };
}

/** 集計の定義の上限（区切りの欄の数、数える条件の数）。 */
export const MAX_SUMMARY_GROUPS = 4;
export const MAX_SUMMARY_COUNTS = 30;

/**
 * 集計の定義の形を確かめる（条件式の中身は、サービス層が確かめる）。誤りがあれば、その説明を返す。
 * where は、誤りの文に出す場所（「設定の favorites[0] の summary」など）。
 */
export function parseSummaryDef(value: unknown, where: string): { summary: SummaryDef } | { problem: string } {
  if (!isPlainObject(value)) {
    return { problem: `${where} は { "perLanguage": true, "groupBy": ["欄"], "counts": [{ "label": "見出し", "where": "条件式" }], "calcs": [{ "label": "見出し", "expr": "計算式" }] } の形にしてください。` };
  }
  const summary: SummaryDef = {};
  if (value["perLanguage"] !== undefined) {
    if (typeof value["perLanguage"] !== "boolean") return { problem: `${where} の perLanguage は true か false にしてください。` };
    if (value["perLanguage"]) summary.perLanguage = true;
  }
  if (value["groupBy"] !== undefined) {
    const groupBy = value["groupBy"];
    if (!Array.isArray(groupBy) || groupBy.some((g) => typeof g !== "string" || g === "")) return { problem: `${where} の groupBy は欄の配列にしてください（例: ["status@ko"]）。` };
    if (groupBy.length > MAX_SUMMARY_GROUPS) return { problem: `${where} の groupBy は ${MAX_SUMMARY_GROUPS} 個までにしてください。` };
    if (new Set(groupBy).size !== groupBy.length) return { problem: `${where} の groupBy に同じ欄が 2 回あります。` };
    if (groupBy.length > 0) summary.groupBy = groupBy as string[];
  }
  if (value["counts"] !== undefined) {
    const list = value["counts"];
    if (!Array.isArray(list)) return { problem: `${where} の counts は { "label": "見出し", "where": "条件式" } の配列にしてください。` };
    if (list.length > MAX_SUMMARY_COUNTS) return { problem: `${where} の counts は ${MAX_SUMMARY_COUNTS} 個までにしてください。` };
    const counts: SummaryCount[] = [];
    for (const [i, item] of list.entries()) {
      if (!isPlainObject(item) || typeof item["label"] !== "string" || item["label"].trim() === "" || typeof item["where"] !== "string" || item["where"].trim() === "") {
        return { problem: `${where} の counts[${i}] は { "label": "見出し", "where": "条件式" } の形にしてください（どちらも空にできません）。` };
      }
      const label = item["label"].trim();
      if (counts.some((c) => c.label === label)) return { problem: `${where} の counts に同じ見出し "${label}" が 2 回あります（見出しは、表の列の名前になります）。` };
      counts.push({ label, where: item["where"] });
    }
    if (counts.length > 0) summary.counts = counts;
  }
  if (value["calcs"] !== undefined) {
    const parsed = parseSummaryCalcs(value["calcs"], summary.counts ?? [], where);
    if ("problem" in parsed) return parsed;
    if (parsed.calcs.length > 0) summary.calcs = parsed.calcs;
  }
  return { summary };
}

/**
 * 設定の favorites の形を確かめて、使えるものを返す。使えないもの（形の誤り、ID の重なり、プロジェクトにない言語）は、
 * 警告を出して外す。条件式の中身は、サービス層が確かめる。
 */
export function resolveProjectFavorites(config: ProjectConfig): { favorites: ProjectFavorite[]; warnings: string[] } {
  const favorites: ProjectFavorite[] = [];
  const warnings: string[] = [];
  const list: unknown = config.favorites;
  if (list === undefined) return { favorites, warnings };
  if (!Array.isArray(list)) {
    warnings.push('設定の favorites は { "id": "ID", "label": "名前", "where": "条件式" } の配列にしてください。プロジェクトのお気に入りは使いません。');
    return { favorites, warnings };
  }
  const languageIds = new Set(config.languages.map((l) => l.id));
  list.forEach((item: unknown, i) => {
    const where = `設定の favorites[${i}]`;
    const skip = (problem: string): void => void warnings.push(`${problem} このお気に入りは使いません。`);
    if (!isPlainObject(item) || typeof item["id"] !== "string" || item["id"] === "" || typeof item["label"] !== "string" || item["label"].trim() === "") {
      return skip(`${where} は { "id": "ID", "label": "名前", "where": "条件式" } の形にしてください（id と label は空にできません）。`);
    }
    const id = item["id"];
    if (favorites.some((f) => f.id === id)) return skip(`${where} の id "${id}" は前のお気に入りと同じです。別の ID を付けてください。`);
    const favorite: ProjectFavorite = { id, label: item["label"].trim() };
    if (item["description"] !== undefined) {
      if (typeof item["description"] !== "string") return skip(`${where}（"${id}"）の description は文字列にしてください。`);
      if (item["description"] !== "") favorite.description = item["description"];
    }
    if (item["where"] !== undefined) {
      if (typeof item["where"] !== "string") return skip(`${where}（"${id}"）の where は条件式の文字列にしてください。`);
      if (item["where"].trim() !== "") favorite.where = item["where"];
    }
    if (item["languages"] !== undefined) {
      const languages = item["languages"];
      if (!Array.isArray(languages) || languages.length === 0 || languages.some((l) => typeof l !== "string")) return skip(`${where}（"${id}"）の languages は言語の ID の配列にしてください（1 つ以上）。`);
      const missing = (languages as string[]).filter((l) => !languageIds.has(l));
      if (missing.length > 0) return skip(`${where}（"${id}"）の languages にある言語 ${missing.map((l) => `"${l}"`).join(", ")} はプロジェクトにありません。`);
      favorite.languages = [...new Set(languages as string[])];
    }
    if (item["summary"] !== undefined) {
      const parsed = parseSummaryDef(item["summary"], `${where}（"${id}"）の summary`);
      if ("problem" in parsed) return skip(parsed.problem);
      favorite.summary = parsed.summary;
    }
    const view = item["view"];
    if (view !== undefined && view !== "grid" && view !== "search" && view !== "summary") return skip(`${where}（"${id}"）の view は "grid" / "search" / "summary" のいずれかにしてください（${JSON.stringify(view)}）。`);
    if (favorite.summary && view !== undefined && view !== "summary") return skip(`${where}（"${id}"）は summary（集計の定義）があるので、view は "summary" にするか、省略してください。`);
    const resolvedView = view ?? (favorite.summary ? "summary" : "grid");
    if (resolvedView === "summary" && !favorite.summary) favorite.summary = {};
    if (resolvedView !== "grid") favorite.view = resolvedView;
    if (item["toolbar"] !== undefined) {
      if (typeof item["toolbar"] !== "boolean") return skip(`${where}（"${id}"）の toolbar は true か false にしてください。`);
      if (item["toolbar"]) favorite.toolbar = true;
    }
    favorites.push(favorite);
  });
  return { favorites, warnings };
}

/**
 * ツールバーのまとまり（並ぶ順）。row は段（1: 行を探す・絞り込む。2: 行と表への操作）。
 * まとまりを足したら、SDK の ToolbarGroupId と、画面の見出し（apps/web の Toolbar.tsx）と、docs/CONFIG.md の表を揃える。
 */
export const TOOLBAR_GROUPS = [
  { id: "find", row: 1 },
  { id: "shortcuts", row: 1 },
  { id: "columnFilters", row: 1 },
  { id: "rowStates", row: 1 },
  { id: "operations", row: 2 },
  { id: "view", row: 2 },
  { id: "plugins", row: 2 },
  { id: "save", row: 2 },
] as const satisfies readonly { id: ToolbarGroupId; row: 1 | 2 }[];

type UnlistedGroups = Exclude<ToolbarGroupId, (typeof TOOLBAR_GROUPS)[number]["id"]>;
const _allGroupsListed: UnlistedGroups extends never ? true : UnlistedGroups = true;
void _allGroupsListed;

/** 部品が group を書いていないときのまとまり。 */
export const DEFAULT_TOOLBAR_GROUP: ToolbarGroupId = "plugins";

/**
 * アプリに組み込みの、ツールバーの部品の名前（ToolbarItem の component に書ける名前）。
 * 足したら、SDK の ToolbarComponentId、画面の実装（apps/web の Toolbar.tsx）、同梱のプラグインの登録（packages/builtin の toolbar.ts）を揃える。
 */
export const TOOLBAR_COMPONENTS = [
  "search",
  "scope",
  "query",
  "summary",
  "favorites",
  "shortcuts",
  "columnFilters",
  "rowStates.untranslated",
  "rowStates.issues",
  "rowStates.stale",
  "rowStates.unsaved",
  "namedFilters",
  "rows",
  "bulkActions",
  "fileActions",
  "undo",
  "reload",
  "columns",
  "languages",
  "density",
  "issueDisplay",
  "detail",
  "discard",
] as const satisfies readonly ToolbarComponentId[];

type UnlistedComponents = Exclude<ToolbarComponentId, (typeof TOOLBAR_COMPONENTS)[number]>;
const _allComponentsListed: UnlistedComponents extends never ? true : UnlistedComponents = true;
void _allComponentsListed;

/** 設定の toolbar で決まった、ツールバーに並べる部品。 */
export interface ResolvedToolbarItem {
  item: ToolbarItem;
  options: Options;
  /** 並べるまとまり（設定の group、なければ部品の group、どちらもなければ "plugins"）。 */
  group: ToolbarGroupId;
  pluginName: string;
  origin: PluginOrigin;
}

const TOOLBAR_FORM = '{ "show": [足す部品], "hide": [消す部品の ID], "base": "standard" か "empty" }';
const TOOLBAR_ENTRY_FORM = 'ツールバーの部品の ID か { "use": "ID", "options": { … }, "group": "まとまり" }';
const TOOLBAR_KEYS = ["base", "show", "hide"];

/**
 * 設定の toolbar を、ツールバーに並べる部品（登録された ToolbarItem）に解決する。
 * - 土台は、標準の並び（同梱の層のプラグインが登録した部品を、登録の順に）。設定に toolbar がなければ、土台がそのまま並ぶ。
 *   base が "empty" なら、土台は空。
 * - hide に当てはまる部品（ID が同じか、ID が hide の値に "." を付けたもので始まる）を、土台から消す。
 * - show の部品を、土台の部品のあとに、書いた順で足す。土台にある部品を show に書くと、土台から外して、書いた位置に移す。
 *   show に書いた部品は、hide に当てはまっても並ぶ。
 * - 配列は、show だけを書いたのと同じ。
 * 使えないもの（形の誤り、登録されていない部品）は、警告を出して外す。module の部品は、options を変えて 2 回並べてもよい。
 * アプリに組み込みの部品（component）は、1 回だけ並べられる。
 */
export function resolveToolbarItems(config: ProjectConfig, registry: PluginRegistry): { items: ResolvedToolbarItem[]; warnings: string[] } {
  const warnings: string[] = [];
  const registered = registry.list("toolbar");
  const groupIds = TOOLBAR_GROUPS.map((g) => g.id) as readonly string[];
  type Entry = (typeof registered)[number];
  const resolved = (found: Entry, options: Options, group: ToolbarGroupId): ResolvedToolbarItem => ({ item: found.value, options, group, pluginName: found.pluginName, origin: found.origin });
  const standard = (): ResolvedToolbarItem[] =>
    registered.filter((found) => found.origin.layer === "builtin").map((found) => resolved(found, {}, found.value.group ?? DEFAULT_TOOLBAR_GROUP));

  const raw: unknown = config.toolbar;
  if (raw === undefined) return { items: standard(), warnings };
  if (!Array.isArray(raw) && !isPlainObject(raw)) {
    warnings.push(`設定の toolbar は ${TOOLBAR_FORM} の形か、足す部品の配列にしてください。標準のツールバーを出します。`);
    return { items: standard(), warnings };
  }
  const settings: Record<string, unknown> = Array.isArray(raw) ? { show: raw } : raw;
  const unknownKeys = Object.keys(settings).filter((k) => !TOOLBAR_KEYS.includes(k));
  if (unknownKeys.length > 0) {
    warnings.push(`設定の toolbar の ${unknownKeys.map((k) => `"${k}"`).join(", ")} は使えないキーのため無視します（使えるキー: ${TOOLBAR_KEYS.join(", ")}）。`);
  }

  // 土台
  let base = standard();
  if (settings["base"] === "empty") base = [];
  else if (settings["base"] !== undefined && settings["base"] !== "standard") {
    warnings.push(`設定の toolbar の base ${JSON.stringify(settings["base"])} は使えません（"standard" か "empty" にしてください）。標準の並びを土台にします。`);
  }

  // 土台から消す部品
  const hide: unknown = settings["hide"];
  if (hide !== undefined && !Array.isArray(hide)) {
    warnings.push('設定の toolbar の hide は、消す部品の ID の配列にしてください（例: ["builtin.toolbar.rowStates"]）。何も消しません。');
  } else if (Array.isArray(hide)) {
    const matches = (pattern: string, id: string): boolean => id === pattern || id.startsWith(`${pattern}.`);
    hide.forEach((pattern: unknown, i) => {
      if (typeof pattern !== "string" || pattern === "") {
        warnings.push(`設定の toolbar の hide[${i}] は、部品の ID の文字列にしてください。`);
        return;
      }
      if (!registered.some((e) => matches(pattern, e.id))) {
        warnings.push(`設定の toolbar の hide[${i}] の "${pattern}" に当てはまるツールバーの部品は登録されていません（使える部品: ${registered.map((e) => `"${e.id}"`).join(", ") || "なし"}）。`);
        return;
      }
      base = base.filter((it) => !matches(pattern, it.item.id));
    });
  }

  // 足す部品
  const shown: ResolvedToolbarItem[] = [];
  const show: unknown = settings["show"];
  if (show !== undefined && !Array.isArray(show)) {
    warnings.push(`設定の toolbar の show は、${TOOLBAR_ENTRY_FORM} の配列にしてください。部品を足しません。`);
  } else if (Array.isArray(show)) {
    show.forEach((entry: unknown, i) => {
      const where = `設定の toolbar の show[${i}]`;
      const ref = typeof entry === "string" ? { use: entry } : entry;
      if (!isPlainObject(ref) || typeof ref["use"] !== "string" || ref["use"] === "") {
        warnings.push(`${where} は、${TOOLBAR_ENTRY_FORM} の形にしてください。この部品は出しません。`);
        return;
      }
      const use = ref["use"];
      const found = registered.find((e) => e.id === use);
      if (!found) {
        const ids = registered.map((e) => `"${e.id}"`);
        warnings.push(`${where} にあるツールバーの部品 "${use}" は登録されていません（使える部品: ${ids.join(", ") || "なし"}）。`);
        return;
      }
      let group = found.value.group ?? DEFAULT_TOOLBAR_GROUP;
      const wanted = ref["group"];
      if (wanted !== undefined) {
        if (typeof wanted === "string" && groupIds.includes(wanted)) group = wanted as ToolbarGroupId;
        else warnings.push(`${where}（"${use}"）の group ${JSON.stringify(wanted)} は、ツールバーのまとまりの名前ではありません（使える名前: ${groupIds.join(", ")}）。部品の既定のまとまり "${group}" に並べます。`);
      }
      // アプリに組み込みの部品は、検索欄への参照などの状態を 1 つだけ持つので、同じものを 2 回並べない。
      const component = found.value.component;
      const before = component === undefined ? undefined : shown.find((it) => it.item.component === component);
      if (before) {
        warnings.push(`${where} の部品 "${use}" は、アプリに組み込みの部品 "${component}" を描きますが、同じ部品が前にも並んでいます（"${before.item.id}"）。アプリに組み込みの部品は 1 回だけ並べられるため、この部品は出しません。`);
        return;
      }
      // 土台にある部品（同じ ID か、同じ組み込みの部品）は、土台から外して、ここに移す。
      base = base.filter((it) => it.item.id !== use && (component === undefined || it.item.component !== component));
      shown.push(resolved(found, isPlainObject(ref["options"]) ? (ref["options"] as Options) : {}, group));
    });
  }
  return { items: [...base, ...shown], warnings };
}
