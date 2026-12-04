import type { ColumnDef, Options, ProjectConfig, RowFilterDef } from "@loc-studio/sdk";
import type { PluginRegistry } from "./registry.js";

/** 設定の `filters` を、実装と値に解決したもの。 */
export interface ResolvedRowFilter {
  /** 条件式の欄の名前と、ツールバーのボタンの ID。 */
  id: string;
  label: string;
  description?: string;
  scope: "entry" | "language";
  filter: RowFilterDef;
  options: Options;
  /** 絞り込みが読む列（設定にある列だけ）。 */
  columns: ColumnDef[];
}

// 条件式の欄として書けない文字と語（packages/server/src/query-lang.ts の区切りと予約語）。
const ID_FORBIDDEN = /[\s(),"'=<>~!@]/;
const RESERVED = new Set(["and", "or", "not", "is", "in", "empty"]);

/**
 * 設定の filters で選んだ絞り込みを解決する。使えないもの（登録されていない、ID が重なる、読む列を返さない）は、
 * 警告を出して外す（ボタンも欄も出さない）。
 */
export function resolveRowFilters(config: ProjectConfig, registry: PluginRegistry, columns: ColumnDef[]): { filters: ResolvedRowFilter[]; warnings: string[] } {
  const filters: ResolvedRowFilter[] = [];
  const warnings: string[] = [];
  const list: unknown = config.filters;
  if (!Array.isArray(list)) return { filters, warnings };
  list.forEach((item: unknown, i) => {
    const where = `設定の filters[${i}]`;
    const ref = typeof item === "string" ? { use: item } : item;
    if (typeof ref !== "object" || ref === null || typeof (ref as { use?: unknown }).use !== "string" || (ref as { use: string }).use === "") {
      warnings.push(`${where} は絞り込みの ID か { "use": "ID", "id": "欄の名前", "label": "ボタンの名前", "options": { … } } の形にしてください。この絞り込みは使いません。`);
      return;
    }
    const use = ref as { use: string; id?: unknown; label?: unknown; description?: unknown; options?: unknown };
    const filter = registry.get("filter", use.use);
    if (!filter) {
      const ids = registry.list("filter").map((e) => `"${e.id}"`);
      warnings.push(`${where} にある絞り込み "${use.use}" は登録されていません（使える絞り込み: ${ids.join(", ") || "なし"}）。`);
      return;
    }
    const id = use.id === undefined ? use.use : use.id;
    if (typeof id !== "string" || id === "" || ID_FORBIDDEN.test(id) || RESERVED.has(id.toLowerCase())) {
      warnings.push(
        `${where}（絞り込み "${use.use}"）の id "${String(id)}" は条件式の欄の名前に使えません（空白と ( ) , " ' = < > ~ ! @ を含まず、and / or / not / is / in / empty ではない名前にしてください）。この絞り込みは使いません。`,
      );
      return;
    }
    if (columns.some((c) => c.id === id)) {
      warnings.push(`${where}（絞り込み "${use.use}"）の id "${id}" は列の ID と同じです。設定の id で別の名前を付けてください。この絞り込みは使いません。`);
      return;
    }
    if (filters.some((f) => f.id === id)) {
      warnings.push(`${where}（絞り込み "${use.use}"）の id "${id}" は前の絞り込みと同じです。設定の id で別の名前を付けてください。この絞り込みは使いません。`);
      return;
    }
    const options: Options = typeof use.options === "object" && use.options !== null && !Array.isArray(use.options) ? (use.options as Options) : {};
    let wanted: unknown;
    try {
      wanted = filter.columns(options);
    } catch (err) {
      warnings.push(`${where}（絞り込み "${use.use}"）の columns（参照する列の取得）が失敗しました: ${err instanceof Error ? err.message : String(err)}。この絞り込みは使いません。`);
      return;
    }
    if (!Array.isArray(wanted) || wanted.some((c) => typeof c !== "string")) {
      warnings.push(`${where}（絞り込み "${use.use}"）の columns が列の ID の配列を返しませんでした。この絞り込みは使いません。`);
      return;
    }
    const ids = [...new Set(wanted as string[])];
    const unknown = ids.filter((c) => !columns.some((col) => col.id === c));
    if (unknown.length > 0) {
      warnings.push(
        `${where}（絞り込み "${use.use}"）が参照する列 ${unknown.map((c) => `"${c}"`).join(", ")} は設定の列にありません（その列は値がないものとして扱います）。絞り込みの options で列の ID を合わせてください。`,
      );
    }
    const resolved: ResolvedRowFilter = {
      id,
      label: typeof use.label === "string" && use.label !== "" ? use.label : filter.label,
      scope: filter.scope,
      filter,
      options,
      columns: columns.filter((c) => ids.includes(c.id)),
    };
    const description = typeof use.description === "string" && use.description !== "" ? use.description : filter.description;
    if (description !== undefined) resolved.description = description;
    filters.push(resolved);
  });
  return { filters, warnings };
}
