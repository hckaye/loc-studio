import type { ProjectFavorite, SummaryDef, ToolbarComponentId, UiPartId } from "@loc-studio/sdk";
import type { ProjectInfo } from "@loc-studio/server";
import { EMPTY_FILTERS, normalizeFilters, toRowFilter, type ToolbarFilters } from "@/lib/client/filters";
import type { Favorite } from "@/lib/client/prefs";

/*
 * 画面の部品の出し分け（設定の ui.hide と、ツールバーに並べた部品）と、お気に入り（プロジェクトの設定のものと、この PC に覚えたもの）を、
 * 同じ形で扱うための処理。部品の ID は SDK の UiPartId。どの部品を出すかは、プロジェクトの設定が決める
 * （画面のコードに、プロジェクトごとの分岐を書かない）。
 */

export type { UiPartId };

/** 画面（表、プロジェクト全体の検索結果、集計）。 */
export type StudioView = "grid" | "search" | "summary";

/** その部品（ツールバーのほかの、画面の部品）を、設定の ui.hide で隠しているか。 */
export function uiHidden(info: Pick<ProjectInfo, "ui"> | { ui?: undefined }, id: UiPartId): boolean {
  return info.ui?.hidden.includes(id) ?? false;
}

/**
 * アプリに組み込みの部品が、ツールバーに並んでいるか（設定の toolbar で決まる）。
 * 切り替えの部品（行の高さ、検証表示、詳細）を並べていないときに、見え方を既定に戻すのに使う。
 */
export function toolbarHas(info: Pick<ProjectInfo, "toolbarItems">, component: ToolbarComponentId): boolean {
  return info.toolbarItems.some((item) => item.component === component);
}

/** 保存してあった集計の定義（古い版の形や、欠けた項目があるもの）を、いまの形にする。 */
export function normalizeSummary(value: unknown): SummaryDef {
  if (value === null || typeof value !== "object") return {};
  const v = value as { perLanguage?: unknown; groupBy?: unknown; counts?: unknown; calcs?: unknown };
  const groupBy = Array.isArray(v.groupBy) ? [...new Set(v.groupBy.filter((g): g is string => typeof g === "string" && g !== ""))].slice(0, 4) : [];
  const counts = Array.isArray(v.counts)
    ? v.counts.flatMap((c: unknown) => {
        if (c === null || typeof c !== "object") return [];
        const { label, where } = c as { label?: unknown; where?: unknown };
        return typeof label === "string" && label.trim() !== "" && typeof where === "string" && where.trim() !== "" ? [{ label: label.trim(), where }] : [];
      })
    : [];
  // 計算列は、形の合うものだけを残す（式の中身は、集計するときにサーバーが確かめる）。
  const calcs = Array.isArray(v.calcs)
    ? v.calcs.flatMap((c: unknown) => {
        if (c === null || typeof c !== "object") return [];
        const { label, expr, format, digits } = c as { label?: unknown; expr?: unknown; format?: unknown; digits?: unknown };
        if (typeof label !== "string" || label.trim() === "" || typeof expr !== "string" || expr.trim() === "") return [];
        const validDigits = typeof digits === "number" && Number.isInteger(digits) && digits >= 0 && digits <= 6;
        return [{ label: label.trim(), expr, ...(format === "percent" ? { format: "percent" as const } : {}), ...(validDigits ? { digits } : {}) }];
      })
    : [];
  return {
    ...(v.perLanguage === true ? { perLanguage: true } : {}),
    ...(groupBy.length > 0 ? { groupBy } : {}),
    ...(counts.length > 0 ? { counts } : {}),
    ...(calcs.length > 0 ? { calcs } : {}),
  };
}

const sameSummary = (a: SummaryDef | undefined, b: SummaryDef | undefined): boolean => JSON.stringify(normalizeSummary(a)) === JSON.stringify(normalizeSummary(b));

/** メニュー、パネル、ツールバーに並べるお気に入り（プロジェクトの設定のものと、この PC のものを同じ形にしたもの）。 */
export interface FavoriteItem {
  /** 並びの中で重ならないキー（出どころを頭に付ける）。 */
  key: string;
  source: "project" | "local";
  label: string;
  description?: string;
  view: StudioView;
  toolbar: boolean;
  project?: ProjectFavorite;
  local?: Favorite;
}

export function favoriteItems(project: ProjectFavorite[] | undefined, local: Favorite[]): FavoriteItem[] {
  return [
    ...(project ?? []).map(
      (f): FavoriteItem => ({ key: `project:${f.id}`, source: "project", label: f.label, ...(f.description !== undefined ? { description: f.description } : {}), view: f.view ?? "grid", toolbar: f.toolbar === true, project: f }),
    ),
    ...local.map((f): FavoriteItem => ({ key: `local:${f.id}`, source: "local", label: f.name, view: f.view === "search" || f.view === "summary" ? f.view : "grid", toolbar: f.toolbar === true, local: f })),
  ];
}

/** いまの画面の状態（お気に入りが効いているかを確かめるのに使う）。 */
export interface FavoriteState {
  filters: ToolbarFilters;
  view: StudioView;
  summary: SummaryDef;
  visibleLanguages: string[];
}

/**
 * そのお気に入りが、いま効いているか。
 * - プロジェクトのお気に入りは、条件式と画面（集計なら、集計の定義）を決めるもの。列の値などの絞り込みを重ねても、効いているとみなす。
 * - この PC のお気に入りは、絞り込みの全体を覚えたものなので、絞り込みの全体と画面が同じときだけ。
 */
export function favoriteActive(item: FavoriteItem, state: FavoriteState): boolean {
  if (item.view !== state.view) return false;
  if (item.project) {
    const where = (item.project.where ?? "").trim();
    if (where !== state.filters.where.trim()) return false;
    if (item.view === "summary") return sameSummary(item.project.summary, state.summary);
    // 条件式のない、表のお気に入りは、何も決めていないので、効いているとはみなさない。
    return where !== "" || item.view !== "grid";
  }
  if (item.local) {
    const mine = JSON.stringify(toRowFilter(normalizeFilters(item.local.filters), state.visibleLanguages));
    if (mine !== JSON.stringify(toRowFilter(state.filters, state.visibleLanguages))) return false;
    if (item.view === "summary") return sameSummary(item.local.summary, state.summary);
    return mine !== "{}" || item.view !== "grid";
  }
  return false;
}

/** 条件を何も持たない絞り込み。 */
export const NO_FILTERS = EMPTY_FILTERS;
