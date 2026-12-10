import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ProjectInfo, RowsRequest, SummaryRequest, SummaryResponse, ToolbarItemInfo } from "@loc-studio/server";
import { ToastArea, ToastProvider } from "@/components/context";
import type { ToolbarLoader, ToolbarModule } from "@/components/grid/renderers";
import { ConditionBuilder } from "@/components/ConditionEditor";
import { Studio } from "@/components/Studio";
import type { GridPrefs } from "@/lib/client/prefs";
import { favoriteActive, favoriteItems, normalizeSummary, toolbarHas, uiHidden } from "@/lib/client/ui-parts";
import { EMPTY_FILTERS } from "@/lib/client/filters";
import { queryFields } from "@/lib/client/query-text";
import { makeInfo, mockApi, STANDARD_TOOLBAR } from "@/test/fixtures";

/*
 * プロジェクトのワークフローに合わせた画面: 使わない部品を出さない（設定の toolbar の hide と、設定の ui.hide）、プロジェクトのお気に入り（設定の favorites）と
 * ツールバーのボタン・ツリーの上のパネル、集計の画面、プラグインのツールバーの部品（設定の toolbar）。
 */

type Api = ReturnType<typeof mockApi>["api"];

afterEach(() => {
  vi.restoreAllMocks();
});

async function renderStudio(over: Partial<ProjectInfo> = {}, opts: { prepare?: (api: Api) => void; toolbarLoader?: ToolbarLoader } = {}) {
  const info = makeInfo(over);
  const { api } = mockApi(info);
  opts.prepare?.(api);
  const utils = render(
    <ToastProvider>
      <Studio api={api} project="/tmp/test" initialInfo={info} {...(opts.toolbarLoader ? { toolbarLoader: opts.toolbarLoader } : {})} />
      <ToastArea />
    </ToastProvider>,
  );
  await waitFor(() => expect(utils.container.querySelector('[data-row="0"] .k-key')).not.toBeNull());
  return { ...utils, api, info };
}

const toolbar = () => screen.getByRole("toolbar", { name: "表の操作" });
const groupNames = () => within(toolbar()).getAllByRole("group").map((g) => g.getAttribute("aria-label"));
const buttonsIn = (group: string) =>
  within(within(toolbar()).getByRole("group", { name: group }))
    .getAllByRole("button")
    .map((b) => b.textContent!.replace(/\s+/g, " ").trim());
const lastRows = (api: Api): RowsRequest => api.rows.mock.calls[api.rows.mock.calls.length - 1]![0];
const lastSummary = (api: Api): SummaryRequest => api.summary.mock.calls[api.summary.mock.calls.length - 1]![0];
const savedState = (api: Api): GridPrefs => api.setUiState.mock.calls[api.setUiState.mock.calls.length - 1]![0].state as unknown as GridPrefs;
const allButtons = () => within(toolbar()).getAllByRole("button").map((b) => b.textContent!.replace(/\s+/g, " ").trim());

/** 標準の部品（同梱のプラグインの部品）から、部品の名前で選ぶ。 */
const pick = (...names: string[]): ToolbarItemInfo[] =>
  names.map((name) => {
    const found = STANDARD_TOOLBAR.find((t) => t.component === name);
    if (!found) throw new Error(`標準の部品に ${name} がありません`);
    return found;
  });
/** 標準の並びから、名前の部品を除いたもの（設定の toolbar の hide で消したときに、サービス層が返す並び）。 */
const without = (...names: string[]): ToolbarItemInfo[] => {
  pick(...names);
  return STANDARD_TOOLBAR.filter((t) => !names.includes(t.component ?? ""));
};
const moved = (name: string, group: ToolbarItemInfo["group"]): ToolbarItemInfo => ({ ...pick(name)[0]!, group });

/** 言語ごとの集計の答え（2 言語、条件 1 つ）。 */
const PER_LANGUAGE: SummaryResponse = {
  columns: [
    { kind: "language", id: "language", label: "言語" },
    { kind: "rows", id: "rows", label: "行数" },
    { kind: "characters", id: "characters", label: "原文の文字数" },
    { kind: "words", id: "words", label: "原文の語数" },
    { kind: "count", id: "未翻訳", label: "未翻訳" },
  ],
  rows: [
    { values: ["ja", 1200, 30000, 800, 0], labels: ["日本語", "1200", "30000", "800", "0"] },
    { values: ["en", 1200, 30000, 800, 45], labels: ["英語", "1200", "30000", "800", "45"] },
  ],
  total: { values: [null, 2400, 60000, 1600, 45], labels: ["合計", "2400", "60000", "1600", "45"] },
  resources: 3,
  unreadable: [],
};

/** 言語ごとの集計に、計算列（百分率と、値のない行のある数）を足した答え。 */
const WITH_CALCS: SummaryResponse = {
  columns: [...PER_LANGUAGE.columns, { kind: "calc", id: "未翻訳率", label: "未翻訳率", format: "percent" }, { kind: "calc", id: "未翻訳あたりの行", label: "未翻訳あたりの行", format: "number" }],
  rows: [
    { values: ["ja", 1200, 30000, 800, 0, 0, null], labels: ["日本語", "1200", "30000", "800", "0", "0.0%", "-"] },
    { values: ["en", 1200, 30000, 800, 45, 0.0375, 26.666666], labels: ["英語", "1200", "30000", "800", "45", "3.8%", "26.67"] },
  ],
  total: { values: [null, 2400, 60000, 1600, 45, 0.01875, 53.333333], labels: ["合計", "2400", "60000", "1600", "45", "1.9%", "53.33"] },
  resources: 3,
  unreadable: [],
};

/** 前回の状態に集計の画面を入れて開く。 */
async function renderSummary(summary: NonNullable<NonNullable<GridPrefs["last"]>["summary"]> | undefined, answer: SummaryResponse = PER_LANGUAGE) {
  const saved: GridPrefs = { last: { resourceId: "res.csv", view: "summary", ...(summary ? { summary } : {}) } };
  const info = makeInfo();
  const { api } = mockApi(info);
  api.uiState.mockResolvedValue({ state: saved as never });
  api.summary.mockResolvedValue(answer);
  render(
    <ToastProvider>
      <Studio api={api} project="/tmp/test" initialInfo={info} />
      <ToastArea />
    </ToastProvider>,
  );
  const region = await screen.findByRole("region", { name: "集計" });
  await within(region).findByRole("table", { name: "集計表" });
  return { api, view: within(region) };
}

const optionTexts = (select: HTMLElement) => [...(select as HTMLSelectElement).options].map((o) => o.textContent);
const suggestions = () => within(screen.getByRole("listbox", { name: "入力候補" })).getAllByRole("option").map((o) => o.textContent);
/** 入力候補の一覧で、選んでいる候補（どれも選んでいなければ null）。 */
const selectedSuggestion = () => within(screen.getByRole("listbox", { name: "入力候補" })).queryByRole("option", { selected: true });
/** 入力欄に文字を入れる（カーソルは末尾）。 */
const type = (input: HTMLElement, value: string) => {
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value, selectionStart: value.length, selectionEnd: value.length } });
};

describe("部品を隠すかの判定（uiHidden、toolbarHas）", () => {
  it("設定の ui.hide にある ID の部品だけを隠す", () => {
    const info = { ui: { hidden: ["tree.progress", "status.storage"] as ProjectInfo["ui"]["hidden"] } };
    expect(uiHidden(info, "tree.progress")).toBe(true);
    expect(uiHidden(info, "status.storage")).toBe(true);
    expect(uiHidden(info, "tree.issues")).toBe(false);
    expect(uiHidden(info, "status.resourceIssues")).toBe(false);
    // ui のない（古いサーバーの）情報では、何も隠さない。
    expect(uiHidden({}, "tree.progress")).toBe(false);
  });

  it("アプリに組み込みの部品がツールバーに並んでいるかは、並べた部品の component で決まる", () => {
    const plugin: ToolbarItemInfo = { id: "x.density", label: "密度", pluginName: "x", group: "view", hash: "h", options: {} };
    const info = { toolbarItems: [...pick("search", "rowStates.untranslated"), plugin] };
    expect(toolbarHas(info, "search")).toBe(true);
    expect(toolbarHas(info, "rowStates.untranslated")).toBe(true);
    expect(toolbarHas(info, "rowStates.stale")).toBe(false);
    // モジュールで描く部品は、ID や名前が似ていても、組み込みの部品には数えない。
    expect(toolbarHas(info, "density")).toBe(false);
    expect(toolbarHas({ toolbarItems: [] }, "search")).toBe(false);
  });
});

describe("使わない部品を出さない（標準の並びから消した部品と、設定の ui.hide）", () => {
  it("何も消していなければ、ツールバーのまとまりは、検索、列の値、行の状態、操作、表示、保存", async () => {
    await renderStudio();
    expect(groupNames()).toEqual(["検索と条件", "検索範囲", "列の値で絞り込む", "行の状態で絞り込む", "行とリソースの操作", "表示", "表示密度", "検証結果の表示形式", "保存"]);
    expect(buttonsIn("検索と条件")).toEqual(["このファイル", "全体", "条件 ▾", "集計", "★ お気に入り ▾"]);
  });

  it("標準の並びから消した部品だけが消える。状態のボタンは 1 つずつ消せる", async () => {
    await renderStudio({ toolbarItems: without("rowStates.stale", "undo", "summary", "density") });
    expect(buttonsIn("行の状態で絞り込む")).toEqual(["未翻訳のみ", "問題あり", "未保存"]);
    expect(buttonsIn("行とリソースの操作")).toEqual(["＋ 行を追加", "行を削除", "一括アクション ▾", "再読み込み"]);
    expect(buttonsIn("検索と条件")).toEqual(["このファイル", "全体", "条件 ▾", "★ お気に入り ▾"]);
    expect(buttonsIn("表示")).toEqual(["列 7 / 7 ▾", "言語 2 / 2", "アイコン", "列", "詳細"]);
    expect([...toolbar().querySelectorAll(".tb-label")].map((l) => l.textContent)).toEqual(["検証表示"]);
  });

  it("「行を追加」「行を削除」だけを消せる（「状態で絞り込む」のボタンは残る）", async () => {
    await renderStudio({ toolbarItems: without("rows") });
    expect(buttonsIn("行の状態で絞り込む")).toEqual(["未翻訳のみ", "問題あり", "要確認", "未保存"]);
    expect(buttonsIn("行とリソースの操作")).toEqual(["一括アクション ▾", "元に戻す", "やり直す", "再読み込み"]);
  });

  it("「状態で絞り込む」の同梱のボタンをすべて消すと、設定の絞り込みのボタンだけが残る。それも消すと、見出しごと消える", async () => {
    const filters = [{ id: "notBack", label: "逆翻訳がまだ", scope: "language" as const }];
    const states = ["rowStates.untranslated", "rowStates.issues", "rowStates.stale", "rowStates.unsaved"];
    const first = await renderStudio({ filters, toolbarItems: without(...states) });
    expect(buttonsIn("行の状態で絞り込む")).toEqual(["逆翻訳がまだ"]);
    first.unmount();
    await renderStudio({ filters, toolbarItems: without(...states, "namedFilters") });
    expect(within(toolbar()).queryByRole("group", { name: "行の状態で絞り込む" })).toBeNull();
    expect([...toolbar().querySelectorAll(".tb-caption")].map((c) => c.textContent)).toEqual(["検索", "列で絞り込む", "操作", "表示"]);
  });

  it("設定に filters がなければ、絞り込みのボタンの部品が並んでいても、「状態で絞り込む」に出すものがないので、見出しごと出ない", async () => {
    await renderStudio({ filters: [], toolbarItems: without("rowStates.untranslated", "rowStates.issues", "rowStates.stale", "rowStates.unsaved") });
    expect(within(toolbar()).queryByRole("group", { name: "行の状態で絞り込む" })).toBeNull();
    expect([...toolbar().querySelectorAll(".tb-caption")].map((c) => c.textContent)).toEqual(["検索", "列で絞り込む", "操作", "表示"]);
  });

  it("「ショートカット」を消すと、お気に入りの「ツールバーに表示」の切り替えも出ない（ボタンを出す場所がないため）", async () => {
    const saved: GridPrefs = { favorites: [{ id: "mine", name: "自分用", filters: { ...EMPTY_FILTERS, onlyStale: true }, sort: null, view: "grid", groupBy: [], toolbar: true }] };
    await renderStudio({ toolbarItems: without("shortcuts") }, { prepare: (a) => a.uiState.mockResolvedValue({ state: saved as never }) });
    expect(within(toolbar()).queryByRole("group", { name: "お気に入りのショートカット" })).toBeNull();
    fireEvent.click(within(toolbar()).getByRole("button", { name: /^★ お気に入り/ }));
    const dialog = within(screen.getByRole("dialog", { name: "お気に入りの条件" }));
    expect(dialog.getByRole("button", { name: "自分用" })).toBeTruthy();
    expect(dialog.queryByRole("checkbox", { name: "お気に入り「自分用」をツールバーに表示" })).toBeNull();
  });

  it("ツールバーに何も並べず、ほかの部品をすべて隠すと、ツールバーには「保存」だけが残り、上のバーの「プラグイン」、下のバーの DB の種類と「このファイルの検証」、ツリーの欄も出ない", async () => {
    const hidden: ProjectInfo["ui"]["hidden"] = [
      "topbar.plugins",
      "tree.search",
      "tree.create",
      "tree.progress",
      "tree.issues",
      "tree.matchCounts",
      "sidebar.favorites",
      "status.storage",
      "status.resourceIssues",
    ];
    const { api, container } = await renderStudio({
      ui: { hidden },
      filters: [{ id: "notBack", label: "逆翻訳がまだ", scope: "language" }],
      favorites: [{ id: "f", label: "未翻訳", where: "text@en is empty", toolbar: true }],
      actions: [{ id: "export", label: "書き出し", target: "file" }],
      toolbarItems: [],
    });
    expect(groupNames()).toEqual(["保存"]);
    expect(within(toolbar()).getAllByRole("button").map((b) => b.textContent)).toEqual(["保存"]);
    expect(toolbar().querySelectorAll(".tb-caption").length).toBe(0);
    expect(screen.queryByRole("button", { name: /^プラグイン/ })).toBeNull();
    // 設定は、隠せない。
    expect(screen.getByRole("button", { name: "設定" })).toBeTruthy();
    const status = within(screen.getByRole("contentinfo", { name: "ステータス" }));
    expect(status.queryByText("ローカル DB")).toBeNull();
    expect(status.queryByRole("button", { name: /このファイルの検証/ })).toBeNull();
    expect(status.getByRole("button", { name: /設定とファイルの警告/ })).toBeTruthy();
    expect(container.querySelector(".tree-head")).toBeNull();
    expect(screen.queryByRole("region", { name: "お気に入り" })).toBeNull();
    // 進捗もエラーの数も出さないので、そのための集計を読まない。
    expect(api.stats).not.toHaveBeenCalled();
  });

  it("ツリーの進捗を隠すと、進捗の列の名前と進捗のバーが出ない。エラーの数は、別に隠す", async () => {
    // 進捗の列は、設定で選んでいなければレビューの列。
    const stats = [{ resourceId: "res.csv", entries: 3, unsaved: 0, progress: { review: { en: { complete: 1, total: 3 } } }, issues: { error: 2, warning: 0, info: 0 } }];
    const shown = await renderStudio({}, { prepare: (api) => api.stats.mockResolvedValue(stats) });
    await waitFor(() => expect(shown.container.querySelector(".tree-progress")).not.toBeNull());
    expect(shown.container.querySelector(".tree-legend")?.textContent).toBe("進捗: レビュー");
    expect(shown.container.querySelector(".tree-err")?.textContent).toBe("!2");
    shown.unmount();

    const hidden = await renderStudio({ ui: { hidden: ["tree.progress"] } }, { prepare: (api) => api.stats.mockResolvedValue(stats) });
    await waitFor(() => expect(hidden.container.querySelector(".tree-err")?.textContent).toBe("!2"));
    expect(hidden.container.querySelector(".tree-progress")).toBeNull();
    expect(hidden.container.querySelector(".tree-legend")).toBeNull();
    hidden.unmount();

    const noErrors = await renderStudio({ ui: { hidden: ["tree.issues"] } }, { prepare: (api) => api.stats.mockResolvedValue(stats) });
    await waitFor(() => expect(noErrors.container.querySelector(".tree-progress")).not.toBeNull());
    expect(noErrors.container.querySelector(".tree-err")).toBeNull();
  });

});

describe("プロジェクトのお気に入り（設定の favorites）", () => {
  const favorites: ProjectInfo["favorites"] = [
    { id: "untranslated", label: "未翻訳", description: "訳文が空の行", where: "text@en is empty", toolbar: true },
    { id: "review", label: "レビュー待ち", where: "status@en = todo", languages: ["en"], toolbar: true },
    { id: "all", label: "全体の未翻訳", where: "text@any is empty", view: "search" },
    { id: "progress", label: "言語ごとの進み具合", view: "summary", summary: { perLanguage: true, counts: [{ label: "未翻訳", where: "text is empty" }] }, toolbar: true },
  ];

  it("toolbar: true のお気に入りは、ツールバーの「ショートカット」にボタンで並ぶ。押すと条件式を当て、もう一度押すと外す", async () => {
    const { api } = await renderStudio({ favorites });
    expect(buttonsIn("お気に入りのショートカット")).toEqual(["未翻訳", "レビュー待ち", "📊 言語ごとの進み具合"]);
    const button = () => within(toolbar()).getByRole("button", { name: "未翻訳" });
    expect(button().getAttribute("aria-pressed")).toBe("false");
    expect(button().getAttribute("title")).toBe("訳文が空の行（この条件で絞り込む）");
    fireEvent.click(button());
    await waitFor(() => expect(lastRows(api).where).toBe("text@en is empty"));
    expect(button().getAttribute("aria-pressed")).toBe("true");
    expect(button().getAttribute("title")).toBe("訳文が空の行（この条件で絞り込む）。もう一度押すと解除");
    fireEvent.click(button());
    await waitFor(() => expect(lastRows(api).where).toBeUndefined());
    expect(button().getAttribute("aria-pressed")).toBe("false");
  });

  it("お気に入りの条件に、列の値や行の状態の絞り込みを重ねられる（当てても、外しても、ほかの絞り込みは残る）", async () => {
    const { api } = await renderStudio({ favorites });
    fireEvent.click(screen.getByRole("button", { name: "要確認" }));
    await waitFor(() => expect(lastRows(api).onlyStale).toBe(true));
    const button = () => within(toolbar()).getByRole("button", { name: "未翻訳" });
    fireEvent.click(button());
    await waitFor(() => expect(lastRows(api)).toMatchObject({ where: "text@en is empty", onlyStale: true }));
    // ほかの絞り込みを重ねていても、お気に入りは効いているとして出る。
    expect(button().getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(button());
    await waitFor(() => expect(lastRows(api).where).toBeUndefined());
    expect(lastRows(api).onlyStale).toBe(true);
  });

  it("languages のあるお気に入りは、表示する言語も切り替える", async () => {
    const { api } = await renderStudio({ favorites });
    expect(lastRows(api).languages).toEqual(["ja", "en"]);
    fireEvent.click(within(toolbar()).getByRole("button", { name: "レビュー待ち" }));
    await waitFor(() => expect(lastRows(api)).toMatchObject({ where: "status@en = todo", languages: ["en"] }));
  });

  it("ツリーの上のパネルに、すべてのお気に入りが並ぶ（ツールバーに出さないものも）。押すと当たり、検索結果で開くものは全体の結果に移る", async () => {
    const { api } = await renderStudio({ favorites });
    const pane = within(screen.getByRole("region", { name: "お気に入り" }));
    expect(pane.getAllByRole("button").map((b) => b.textContent)).toEqual(["パネルを閉じる", "未翻訳", "レビュー待ち", "🔎 全体の未翻訳", "📊 言語ごとの進み具合"]);
    fireEvent.click(pane.getByRole("button", { name: "🔎 全体の未翻訳" }));
    expect(await screen.findByRole("region", { name: "検索結果" })).toBeTruthy();
    await waitFor(() => expect(api.query.mock.calls.some(([req]) => req.where === "text@any is empty" && req.limit !== 0)).toBe(true));
    expect(pane.getByRole("button", { name: "🔎 全体の未翻訳" }).getAttribute("aria-pressed")).toBe("true");
    // もう一度押すと、条件を外して表に戻る。
    fireEvent.click(pane.getByRole("button", { name: "🔎 全体の未翻訳" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "検索結果" })).toBeNull());
    expect(lastRows(api).where).toBeUndefined();
  });

  it("パネルは閉じられ、閉じたことを画面の状態に覚える。「お気に入り」のメニューから、また出せる", async () => {
    const { api } = await renderStudio({ favorites });
    fireEvent.click(within(screen.getByRole("region", { name: "お気に入り" })).getByRole("button", { name: "パネルを閉じる" }));
    expect(screen.queryByRole("region", { name: "お気に入り" })).toBeNull();
    await waitFor(() => expect(savedState(api).showFavorites).toBe(false));
    fireEvent.click(within(toolbar()).getByRole("button", { name: /^★ お気に入り/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "お気に入りのパネルをツリーの上に表示" }));
    expect(screen.getByRole("region", { name: "お気に入り" })).toBeTruthy();
    await waitFor(() => expect(savedState(api).showFavorites).toBe(true));
  });

  it("プロジェクトのお気に入りがなければ、パネルは出ない（この PC のお気に入りだけのときは、メニューから出す）", async () => {
    const saved: GridPrefs = { favorites: [{ id: "mine", name: "自分用", filters: { ...EMPTY_FILTERS, onlyStale: true }, sort: null, view: "grid", groupBy: [] }] };
    await renderStudio({}, { prepare: (api) => api.uiState.mockResolvedValue({ state: saved as never }) });
    expect(screen.queryByRole("region", { name: "お気に入り" })).toBeNull();
    fireEvent.click(within(toolbar()).getByRole("button", { name: /^★ お気に入り/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "お気に入りのパネルをツリーの上に表示" }));
    expect(within(screen.getByRole("region", { name: "お気に入り" })).getByRole("button", { name: "自分用" })).toBeTruthy();
  });

  it("「お気に入り」のメニューには、プロジェクトのお気に入りと、この PC のお気に入りが、見出しを分けて並ぶ。プロジェクトのものは消せない", async () => {
    const saved: GridPrefs = { favorites: [{ id: "mine", name: "自分用", filters: { ...EMPTY_FILTERS, onlyStale: true }, sort: null, view: "grid", groupBy: [] }] };
    const { api } = await renderStudio({ favorites }, { prepare: (a) => a.uiState.mockResolvedValue({ state: saved as never }) });
    const open = within(toolbar()).getByRole("button", { name: /^★ お気に入り/ });
    expect(open.textContent).toContain("5");
    fireEvent.click(open);
    const dialog = within(screen.getByRole("dialog", { name: "お気に入りの条件" }));
    expect(within(dialog.getByRole("list", { name: "プロジェクトのお気に入り" })).getAllByRole("button").map((b) => b.textContent)).toEqual(["未翻訳", "レビュー待ち", "🔎 全体の未翻訳", "📊 言語ごとの進み具合"]);
    expect(within(dialog.getByRole("list", { name: "この PC のお気に入り" })).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["自分用", "お気に入り「自分用」を削除"]);
    fireEvent.click(within(dialog.getByRole("list", { name: "プロジェクトのお気に入り" })).getByRole("button", { name: "未翻訳" }));
    await waitFor(() => expect(lastRows(api).where).toBe("text@en is empty"));
  });

  it("この PC のお気に入りも、印を付けるとツールバーに出る。押すと覚えた絞り込みの全体を当て、もう一度押すと外す", async () => {
    const saved: GridPrefs = { favorites: [{ id: "mine", name: "自分用", filters: { ...EMPTY_FILTERS, onlyStale: true }, sort: null, view: "grid", groupBy: [] }] };
    const { api } = await renderStudio({}, { prepare: (a) => a.uiState.mockResolvedValue({ state: saved as never }) });
    expect(within(toolbar()).queryByRole("group", { name: "お気に入りのショートカット" })).toBeNull();
    fireEvent.click(within(toolbar()).getByRole("button", { name: /^★ お気に入り/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "お気に入り「自分用」をツールバーに表示" }));
    await waitFor(() => expect(savedState(api).favorites).toMatchObject([{ id: "mine", toolbar: true }]));
    expect(buttonsIn("お気に入りのショートカット")).toEqual(["自分用"]);
    const button = () => within(within(toolbar()).getByRole("group", { name: "お気に入りのショートカット" })).getByRole("button", { name: "自分用" });
    fireEvent.click(button());
    await waitFor(() => expect(lastRows(api).onlyStale).toBe(true));
    expect(button().getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(button());
    await waitFor(() => expect(lastRows(api).onlyStale).toBeUndefined());
  });

  it("効いているかの判定: プロジェクトのお気に入りは条件式と画面、この PC のお気に入りは絞り込みの全体と画面で決まる", () => {
    const [project, local] = favoriteItems(
      [{ id: "p", label: "P", where: "key ~ UI" }],
      [{ id: "l", name: "L", filters: { ...EMPTY_FILTERS, onlyStale: true }, sort: null, view: "grid", groupBy: [] }],
    );
    const state = (over: Partial<typeof EMPTY_FILTERS>, view: "grid" | "search" | "summary" = "grid") => ({ filters: { ...EMPTY_FILTERS, ...over }, view, summary: {}, visibleLanguages: ["ja", "en"] });
    expect(favoriteActive(project!, state({ where: " key ~ UI " }))).toBe(true);
    expect(favoriteActive(project!, state({ where: "key ~ UI", onlyStale: true }))).toBe(true);
    expect(favoriteActive(project!, state({ where: "key ~ UI" }, "search"))).toBe(false);
    expect(favoriteActive(project!, state({ where: "key ~ U" }))).toBe(false);
    expect(favoriteActive(local!, state({ onlyStale: true }))).toBe(true);
    expect(favoriteActive(local!, state({ onlyStale: true, where: "key ~ UI" }))).toBe(false);
    expect(favoriteActive(local!, state({}))).toBe(false);
  });
});

describe("集計の画面", () => {
  it("「集計」を押すと、いまの絞り込みと表示中の言語で集計し、表に出す。もう一度押すと表に戻る", async () => {
    const { api } = await renderStudio();
    fireEvent.click(screen.getByRole("button", { name: "要確認" }));
    fireEvent.click(within(toolbar()).getByRole("button", { name: "集計" }));
    const view = within(await screen.findByRole("region", { name: "集計" }));
    await waitFor(() => expect(lastSummary(api)).toEqual({ onlyStale: true, languages: ["ja", "en"] }));
    const table = within(await view.findByRole("table", { name: "集計表" }));
    expect(table.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["行数", "原文の文字数", "原文の語数"]);
    expect(within(toolbar()).getByRole("button", { name: "集計" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(toolbar()).getByRole("button", { name: "集計" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "集計" })).toBeNull());
  });

  it("言語ごとの集計、区切り、数える条件を選ぶと、その定義で集計し直す。数える条件は、見出しと式を書き終えてから反映する", async () => {
    const { api } = await renderStudio();
    api.summary.mockResolvedValue(PER_LANGUAGE);
    fireEvent.click(within(toolbar()).getByRole("button", { name: "集計" }));
    const view = within(await screen.findByRole("region", { name: "集計" }));
    fireEvent.click(view.getByRole("checkbox", { name: "言語ごとに集計" }));
    await waitFor(() => expect(lastSummary(api)).toEqual({ languages: ["ja", "en"], perLanguage: true }));
    // 言語ごとの集計では、言語ごとの列を、言語を付けずに区切りに選ぶ。
    fireEvent.change(view.getByLabelText("集計の区切り（1 つ目）"), { target: { value: "status" } });
    await waitFor(() => expect(lastSummary(api)).toEqual({ languages: ["ja", "en"], perLanguage: true, groupBy: ["status"] }));
    fireEvent.click(view.getByRole("button", { name: "＋ 数える条件を追加" }));
    const calls = api.summary.mock.calls.length;
    fireEvent.change(view.getByLabelText("数える条件 1 の見出し"), { target: { value: "未翻訳" } });
    fireEvent.blur(view.getByLabelText("数える条件 1 の見出し"));
    // 式がまだないので、集計し直さない。
    expect(api.summary.mock.calls.length).toBe(calls);
    fireEvent.change(view.getByLabelText("数える条件 1 の条件式"), { target: { value: "text is empty" } });
    fireEvent.blur(view.getByLabelText("数える条件 1 の条件式"));
    await waitFor(() => expect(lastSummary(api)).toEqual({ languages: ["ja", "en"], perLanguage: true, groupBy: ["status"], counts: [{ label: "未翻訳", where: "text is empty" }] }));
    // 表には、サービス層が返した見出しと値を出す。数は桁を区切り、合計の行を付ける。
    const table = within(view.getByRole("table", { name: "集計表" }));
    expect(table.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["言語", "行数", "原文の文字数", "原文の語数", "未翻訳"]);
    expect(table.getAllByRole("row").map((r) => within(r).queryAllByRole("cell").map((c) => c.textContent))).toEqual([
      [],
      ["日本語", "1,200", "30,000", "800", "0"],
      ["英語", "1,200", "30,000", "800", "45"],
      ["合計", "2,400", "60,000", "1,600", "45"],
    ]);
    // 条件を削除すると、条件なしで集計し直す。
    fireEvent.click(view.getByRole("button", { name: "数える条件 1 を削除" }));
    await waitFor(() => expect(lastSummary(api)).toEqual({ languages: ["ja", "en"], perLanguage: true, groupBy: ["status"] }));
  });

  it("数える条件は、「選んで作成」で、欄・演算子・値を選んで作れる。言語ごとの集計では、言語を付けない条件になり、見出しが空なら条件の文が入る", async () => {
    const { api, view } = await renderSummary({ perLanguage: true });
    fireEvent.click(view.getByRole("button", { name: "＋ 数える条件を追加" }));
    fireEvent.click(view.getByRole("button", { name: "数える条件 1 を選んで作成" }));
    const dialog = within(view.getByRole("dialog", { name: "数える条件 1 を選んで作成" }));
    // 条件式がまだ空なので、「置き換わります」の説明は出ない。
    expect(dialog.queryByText("入力済みの条件式は、作成した式に置き換わります。")).toBeNull();
    // 最初の欄（キー）の条件が 1 つ置かれている。言語ごとの欄に変えると、言語は「集計する言語」になる。
    expect((dialog.getByLabelText("条件 1 の欄") as HTMLSelectElement).value).toBe("key");
    fireEvent.change(dialog.getByLabelText("条件 1 の欄"), { target: { value: "text" } });
    expect(optionTexts(dialog.getByLabelText("条件 1 の言語"))).toEqual(["集計する言語", "日本語", "英語"]);
    expect((dialog.getByLabelText("条件 1 の言語") as HTMLSelectElement).value).toBe("@row");
    fireEvent.change(dialog.getByLabelText("条件 1 の演算子"), { target: { value: "notEmpty" } });
    expect(dialog.getByText("text is not empty")).toBeTruthy();
    // 条件を足して、決まった言語の列とも組み合わせられる。
    fireEvent.click(dialog.getByRole("button", { name: "＋ 条件を追加" }));
    fireEvent.change(dialog.getByLabelText("条件 2 の欄"), { target: { value: "status" } });
    fireEvent.change(dialog.getByLabelText("条件 2 の言語"), { target: { value: "ja" } });
    fireEvent.change(dialog.getByLabelText("条件 2 の値"), { target: { value: "done" } });
    expect(dialog.getByText("text is not empty and status@ja = done")).toBeTruthy();
    const calls = api.summary.mock.calls.length;
    fireEvent.click(dialog.getByRole("button", { name: "この条件を使う" }));
    await waitFor(() => expect(api.summary.mock.calls.length).toBeGreaterThan(calls));
    expect(lastSummary(api)).toEqual({ languages: ["ja", "en"], perLanguage: true, counts: [{ label: "本文が空でない かつ 状態（日本語）が次と同じ「完了」", where: "text is not empty and status@ja = done" }] });
    expect(view.queryByRole("dialog")).toBeNull();
    expect((view.getByLabelText("数える条件 1 の見出し") as HTMLInputElement).value).toBe("本文が空でない かつ 状態（日本語）が次と同じ「完了」");
    expect((view.getByLabelText("数える条件 1 の条件式") as HTMLInputElement).value).toBe("text is not empty and status@ja = done");

    // 見出しを書いてあれば、見出しは変えずに、条件式だけを置き換える。開き直すと、前に選んだ条件から始まる。
    fireEvent.change(view.getByLabelText("数える条件 1 の見出し"), { target: { value: "翻訳済み" } });
    fireEvent.click(view.getByRole("button", { name: "数える条件 1 を選んで作成" }));
    const again = within(view.getByRole("dialog", { name: "数える条件 1 を選んで作成" }));
    expect(again.getByText("入力済みの条件式は、作成した式に置き換わります。")).toBeTruthy();
    expect((again.getByLabelText("条件 1 の欄") as HTMLSelectElement).value).toBe("text");
    fireEvent.click(again.getByRole("button", { name: "条件 2 を削除" }));
    fireEvent.click(again.getByRole("button", { name: "この条件を使う" }));
    await waitFor(() => expect(lastSummary(api)).toEqual({ languages: ["ja", "en"], perLanguage: true, counts: [{ label: "翻訳済み", where: "text is not empty" }] }));
  });

  it("条件を選んで作る部品で足す条件は、最初の欄が言語ごとの欄のとき、言語ごとの集計では「集計する言語」、そうでなければ「表示中のいずれかの言語」から始まる", () => {
    const info = makeInfo();
    const all = queryFields(info);
    // プロジェクトの最初の列が、言語ごとの列（本文）である場合。
    const fields = [all.find((f) => f.name === "text")!, ...all.filter((f) => f.name !== "text")];
    const onChange = vi.fn();
    const { rerender } = render(<ConditionBuilder state={{ join: "and", conditions: [] }} onChange={onChange} fields={fields} info={info} rowLanguage />);
    fireEvent.click(screen.getByRole("button", { name: "＋ 条件を追加" }));
    expect(onChange).toHaveBeenLastCalledWith({ join: "and", conditions: [{ field: "text", language: "@row", op: "contains", value: "" }] });
    rerender(<ConditionBuilder state={{ join: "and", conditions: [] }} onChange={onChange} fields={fields} info={info} />);
    fireEvent.click(screen.getByRole("button", { name: "＋ 条件を追加" }));
    expect(onChange).toHaveBeenLastCalledWith({ join: "and", conditions: [{ field: "text", language: "any", op: "contains", value: "" }] });
  });

  it("言語ごとの集計でなければ、「選んで作成」の言語は、表示中のいずれか・すべての言語か、名指しした言語になる。キャンセルすると何も変えない", async () => {
    const { api, view } = await renderSummary(undefined);
    fireEvent.click(view.getByRole("button", { name: "＋ 数える条件を追加" }));
    fireEvent.click(view.getByRole("button", { name: "数える条件 1 を選んで作成" }));
    const dialog = within(view.getByRole("dialog", { name: "数える条件 1 を選んで作成" }));
    fireEvent.change(dialog.getByLabelText("条件 1 の欄"), { target: { value: "text" } });
    expect(optionTexts(dialog.getByLabelText("条件 1 の言語"))).toEqual(["表示中のいずれかの言語", "表示中のすべての言語", "日本語", "英語"]);
    fireEvent.change(dialog.getByLabelText("条件 1 の演算子"), { target: { value: "empty" } });
    expect(dialog.getByText("text@any is empty")).toBeTruthy();
    const calls = api.summary.mock.calls.length;
    fireEvent.click(dialog.getByRole("button", { name: "キャンセル" }));
    expect(view.queryByRole("dialog")).toBeNull();
    expect((view.getByLabelText("数える条件 1 の条件式") as HTMLInputElement).value).toBe("");
    expect(api.summary.mock.calls.length).toBe(calls);
  });

  it("数える条件の条件式は、入力候補から選んで書ける。言語ごとの集計では、言語を付けない欄が先に出る。書き終えて Enter を押すと反映する", async () => {
    const { api, view } = await renderSummary({ perLanguage: true });
    fireEvent.click(view.getByRole("button", { name: "＋ 数える条件を追加" }));
    fireEvent.change(view.getByLabelText("数える条件 1 の見出し"), { target: { value: "完了" } });
    const input = view.getByLabelText("数える条件 1 の条件式") as HTMLInputElement;
    type(input, "st");
    expect(suggestions()).toEqual(["status状態（集計する言語）", "status@状態（言語を指定）", "stale要確認（集計する言語）", "stale@要確認（言語を指定）"]);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("status ");
    expect(suggestions().slice(0, 2)).toEqual(["=同じ", "!=異なる"]);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(suggestions()).toEqual(["todo未着手", "done完了"]);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("status = done ");
    // 条件を書き終えた場所では、and / or を出すが、どれも選んでいない。Enter は、候補を入れずに反映する。
    expect(suggestions()).toEqual(["andかつ", "orまたは"]);
    expect(selectedSuggestion()).toBeNull();
    const calls = api.summary.mock.calls.length;
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(api.summary.mock.calls.length).toBeGreaterThan(calls));
    expect(lastSummary(api)).toEqual({ languages: ["ja", "en"], perLanguage: true, counts: [{ label: "完了", where: "status = done " }] });
    expect(input.value).toBe("status = done ");
    expect(screen.queryByRole("listbox")).toBeNull();
    // ↓ を押すと and を選べ、Enter で入る。欄を離れると、候補は閉じる。
    type(input, "status = done ");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(selectedSuggestion()?.textContent).toBe("andかつ");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("status = done and ");
    fireEvent.blur(input);
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("計算列は、「率や差を選んで追加」で、計算の種類と列を選んで作れる。結果は、サービス層がそろえた桁の文字で出す", async () => {
    const { api, view } = await renderSummary({ perLanguage: true, counts: [{ label: "未翻訳", where: "text is empty" }] }, WITH_CALCS);
    fireEvent.click(view.getByRole("button", { name: "＋ 率や差を選んで追加 ▾" }));
    const dialog = within(view.getByRole("dialog", { name: "率や差を選んで追加" }));
    expect(optionTexts(dialog.getByLabelText("計算の種類"))).toEqual(["率（A ÷ B）", "全体に占める割合（A ÷ 合計の A）", "小計に占める割合（A ÷ 小計の A）", "差（A − B）", "合計（A ＋ B）"]);
    // A は数える条件、B は行数から始まる。
    expect(optionTexts(dialog.getByLabelText("A の列"))).toEqual(["行数", "原文の文字数", "原文の語数", "未翻訳"]);
    expect((dialog.getByLabelText("A の列") as HTMLSelectElement).value).toBe("未翻訳");
    expect((dialog.getByLabelText("B の列") as HTMLSelectElement).value).toBe("rows");
    expect((dialog.getByLabelText("追加する計算列の見出し") as HTMLInputElement).value).toBe("未翻訳 ÷ 行数");
    expect(dialog.getByText("未翻訳 / rows")).toBeTruthy();
    // 種類を変えると、式と見出しが変わる。B の要らない種類では、B の列を出さない。
    fireEvent.change(dialog.getByLabelText("計算の種類"), { target: { value: "shareOfTotal" } });
    expect(dialog.queryByLabelText("B の列")).toBeNull();
    expect((dialog.getByLabelText("追加する計算列の見出し") as HTMLInputElement).value).toBe("未翻訳（全体比）");
    expect(dialog.getByText("未翻訳 / total(未翻訳)")).toBeTruthy();
    fireEvent.change(dialog.getByLabelText("計算の種類"), { target: { value: "ratio" } });
    // ほかの列と同じ見出しでは、追加できない。
    fireEvent.change(dialog.getByLabelText("追加する計算列の見出し"), { target: { value: "未翻訳" } });
    expect(dialog.getByRole("alert").textContent).toBe("同じ見出しの列があります。別の見出しにしてください。");
    expect((dialog.getByRole("button", { name: "追加" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(dialog.getByLabelText("追加する計算列の見出し"), { target: { value: "未翻訳率" } });
    fireEvent.click(dialog.getByRole("button", { name: "追加" }));
    const counts = [{ label: "未翻訳", where: "text is empty" }];
    await waitFor(() => expect(lastSummary(api)).toEqual({ languages: ["ja", "en"], perLanguage: true, counts, calcs: [{ label: "未翻訳率", expr: "未翻訳 / rows", format: "percent" }] }));
    expect(view.queryByRole("dialog")).toBeNull();
    expect((view.getByLabelText("計算列 1 の見出し") as HTMLInputElement).value).toBe("未翻訳率");
    expect((view.getByLabelText("計算列 1 の計算式") as HTMLInputElement).value).toBe("未翻訳 / rows");
    expect((view.getByLabelText("計算列 1 の表示形式") as HTMLSelectElement).value).toBe("percent");
    expect((view.getByLabelText("計算列 1 の小数の桁数") as HTMLSelectElement).value).toBe("");

    // 計算列は、数を桁区切りにせず、サービス層の文字（百分率、値なしの -）をそのまま出す。見出しに、計算式の説明が付く。
    const table = within(view.getByRole("table", { name: "集計表" }));
    expect(table.getAllByRole("row").map((r) => within(r).queryAllByRole("cell").map((c) => c.textContent))).toEqual([
      [],
      ["日本語", "1,200", "30,000", "800", "0", "0.0%", "-"],
      ["英語", "1,200", "30,000", "800", "45", "3.8%", "26.67"],
      ["合計", "2,400", "60,000", "1,600", "45", "1.9%", "53.33"],
    ]);
    expect(table.getByRole("columnheader", { name: "未翻訳率" }).getAttribute("title")).toBe("計算式: 未翻訳 / rows");
    expect(table.getByRole("columnheader", { name: "未翻訳" }).getAttribute("title")).toBeNull();

    // 表示形式と桁数は、選ぶとすぐ反映する。定義は、画面の状態に保存される。
    fireEvent.change(view.getByLabelText("計算列 1 の小数の桁数"), { target: { value: "2" } });
    await waitFor(() => expect(lastSummary(api).calcs).toEqual([{ label: "未翻訳率", expr: "未翻訳 / rows", format: "percent", digits: 2 }]));
    fireEvent.change(view.getByLabelText("計算列 1 の表示形式"), { target: { value: "number" } });
    await waitFor(() => expect(lastSummary(api).calcs).toEqual([{ label: "未翻訳率", expr: "未翻訳 / rows", digits: 2 }]));
    fireEvent.change(view.getByLabelText("計算列 1 の小数の桁数"), { target: { value: "" } });
    await waitFor(() => expect(lastSummary(api).calcs).toEqual([{ label: "未翻訳率", expr: "未翻訳 / rows" }]));
    await waitFor(() => expect(savedState(api).last?.summary).toEqual({ perLanguage: true, counts, calcs: [{ label: "未翻訳率", expr: "未翻訳 / rows" }] }));
    fireEvent.click(view.getByRole("button", { name: "計算列 1 を削除" }));
    await waitFor(() => expect(lastSummary(api)).toEqual({ languages: ["ja", "en"], perLanguage: true, counts }));
  });

  it("計算列の計算式は、入力候補から列と演算子を選んで書ける。見出しと式を書き終えてから反映する", async () => {
    const { api, view } = await renderSummary({ perLanguage: true, counts: [{ label: "未翻訳", where: "text is empty" }], calcs: [{ label: "残り", expr: "rows - 未翻訳" }] }, WITH_CALCS);
    fireEvent.click(view.getByRole("button", { name: "＋ 計算式を入力して追加" }));
    const calls = api.summary.mock.calls.length;
    const input = view.getByLabelText("計算列 2 の計算式") as HTMLInputElement;
    fireEvent.focus(input);
    // 列（行数と原文の量、数える条件、ほかの計算列）、合計と小計の関数、かっこが出る。
    expect(suggestions()).toEqual(["rows行数", "characters原文の文字数", "words原文の語数", "未翻訳数える条件", "残り計算列", "total(合計の行での値", "subtotal(先頭の列（言語など）が同じ行の小計での値", "(かっこ"]);
    type(input, "残");
    expect(suggestions()).toEqual(["残り計算列"]);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("残り ");
    // 値のあとは、演算子。どれも選んでいないので、↓ で選ぶ。
    expect(suggestions()).toEqual(["/割る（率）", "-引く", "+足す", "*掛ける"]);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Tab" });
    expect(input.value).toBe("残り / ");
    fireEvent.mouseDown(screen.getByRole("option", { name: /^rows/ }));
    expect((view.getByLabelText("計算列 2 の計算式") as HTMLInputElement).value).toBe("残り / rows ");
    // 見出しがまだないので、欄を離れても集計し直さない。
    fireEvent.blur(view.getByLabelText("計算列 2 の計算式"));
    expect(api.summary.mock.calls.length).toBe(calls);
    fireEvent.change(view.getByLabelText("計算列 2 の見出し"), { target: { value: " 残りの率 " } });
    fireEvent.blur(view.getByLabelText("計算列 2 の見出し"));
    await waitFor(() =>
      expect(lastSummary(api).calcs).toEqual([
        { label: "残り", expr: "rows - 未翻訳" },
        { label: "残りの率", expr: "残り / rows " },
      ]),
    );
    // 自分自身は、候補に出さない。
    fireEvent.focus(view.getByLabelText("計算列 1 の計算式"));
    type(view.getByLabelText("計算列 1 の計算式"), "");
    expect(suggestions()).toEqual(["rows行数", "characters原文の文字数", "words原文の語数", "未翻訳数える条件", "残りの率計算列", "total(合計の行での値", "subtotal(先頭の列（言語など）が同じ行の小計での値", "(かっこ"]);
  });

  it("言語ごとの集計をやめると、言語を付けていない言語ごとの列の区切りを外す（1 つの値に決まらないため）", async () => {
    const saved: GridPrefs = { last: { resourceId: "res.csv", view: "summary", summary: { perLanguage: true, groupBy: ["status", "resource"] } } };
    const info = makeInfo();
    const { api } = mockApi(info);
    api.uiState.mockResolvedValue({ state: saved as never });
    render(
      <ToastProvider>
        <Studio api={api} project="/tmp/test" initialInfo={info} />
        <ToastArea />
      </ToastProvider>,
    );
    // 前回、集計の画面を開いていたら、集計の画面と定義が戻る。
    const view = within(await screen.findByRole("region", { name: "集計" }));
    await waitFor(() => expect(lastSummary(api)).toEqual({ languages: ["ja", "en"], perLanguage: true, groupBy: ["status", "resource"] }));
    fireEvent.click(view.getByRole("checkbox", { name: "言語ごとに集計" }));
    await waitFor(() => expect(lastSummary(api)).toEqual({ languages: ["ja", "en"], groupBy: ["resource"] }));
  });

  it("集計の誤り（条件式の誤りなど）は、理由を画面に出す", async () => {
    const { api } = await renderStudio();
    api.summary.mockRejectedValue(new Error("counts[0]（未翻訳）: 条件式の \"nope\" に対応する列がありません。"));
    fireEvent.click(within(toolbar()).getByRole("button", { name: "集計" }));
    const view = within(await screen.findByRole("region", { name: "集計" }));
    expect((await view.findByRole("alert")).textContent).toContain("counts[0]（未翻訳）");
    expect(view.queryByRole("table", { name: "集計表" })).toBeNull();
  });

  it("集計を CSV に保存でき（BOM つき）、コピーもできる。どちらも、いまの定義と絞り込みで書き出す", async () => {
    const created: Blob[] = [];
    Object.assign(URL, { createObjectURL: vi.fn((b: Blob) => (created.push(b), "blob:x")), revokeObjectURL: vi.fn() });
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    const saved: GridPrefs = { last: { resourceId: "res.csv", view: "summary", summary: { perLanguage: true } } };
    const { api } = await (async () => {
      const info = makeInfo();
      const mock = mockApi(info);
      mock.api.uiState.mockResolvedValue({ state: saved as never });
      mock.api.exportSummary.mockImplementation(async (req) => ({ text: req.format === "csv" ? "language,rows\r\nja,3\r\n" : "language\trows\r\nja\t3\r\n", rows: 1, truncated: false }));
      render(
        <ToastProvider>
          <Studio api={mock.api} project="/tmp/test" initialInfo={info} />
          <ToastArea />
        </ToastProvider>,
      );
      return mock;
    })();
    const view = within(await screen.findByRole("region", { name: "集計" }));
    await view.findByRole("table", { name: "集計表" });
    fireEvent.click(view.getByRole("button", { name: "集計を CSV に保存" }));
    expect(await screen.findByText("集計 1 行を CSV に書き出しました")).toBeTruthy();
    expect(api.exportSummary).toHaveBeenLastCalledWith({ languages: ["ja", "en"], perLanguage: true, format: "csv" });
    // 先頭の 3 バイトが BOM（EF BB BF）。
    const bytes = await new Promise<Uint8Array>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.readAsArrayBuffer(created[0]!);
    });
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes.slice(3))).toBe("language,rows\r\nja,3\r\n");
    fireEvent.click(view.getByRole("button", { name: "集計をコピー" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("language\trows\r\nja\t3\r\n"));
    expect(api.exportSummary).toHaveBeenLastCalledWith({ languages: ["ja", "en"], perLanguage: true, format: "tsv" });
  });

  it("集計のお気に入り（プロジェクト）を押すと、その定義と条件式で集計の画面を開く", async () => {
    const { api } = await renderStudio({
      favorites: [{ id: "progress", label: "進み具合", where: "status@en = todo", view: "summary", summary: { perLanguage: true, counts: [{ label: "未翻訳", where: "text is empty" }] }, toolbar: true }],
    });
    api.summary.mockResolvedValue(PER_LANGUAGE);
    fireEvent.click(within(toolbar()).getByRole("button", { name: "📊 進み具合" }));
    await screen.findByRole("region", { name: "集計" });
    await waitFor(() => expect(lastSummary(api)).toEqual({ where: "status@en = todo", languages: ["ja", "en"], perLanguage: true, counts: [{ label: "未翻訳", where: "text is empty" }] }));
    expect(within(toolbar()).getByRole("button", { name: "📊 進み具合" }).getAttribute("aria-pressed")).toBe("true");
    // 定義を変えると、お気に入りは効いていないとして出る。
    fireEvent.click(within(screen.getByRole("region", { name: "集計" })).getByRole("checkbox", { name: "言語ごとに集計" }));
    await waitFor(() => expect(within(toolbar()).getByRole("button", { name: "📊 進み具合" }).getAttribute("aria-pressed")).toBe("false"));
  });

  it("集計の画面で保存したお気に入りは、集計の定義を覚え、ツールバーにも出せる。押すと、同じ集計が開く", async () => {
    const { api } = await renderStudio();
    fireEvent.click(within(toolbar()).getByRole("button", { name: "集計" }));
    const view = within(await screen.findByRole("region", { name: "集計" }));
    fireEvent.click(view.getByRole("checkbox", { name: "言語ごとに集計" }));
    fireEvent.click(within(toolbar()).getByRole("button", { name: /^★ お気に入り/ }));
    fireEvent.change(screen.getByLabelText("お気に入りの名前"), { target: { value: "言語ごと" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "ツールバーにボタンを表示" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "お気に入りの条件" })).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(savedState(api).favorites).toMatchObject([{ id: "言語ごと", view: "summary", summary: { perLanguage: true }, toolbar: true }]));
    expect(buttonsIn("お気に入りのショートカット")).toEqual(["📊 言語ごと"]);
    // 表に戻ってから押すと、集計の画面が、覚えた定義で開く。
    fireEvent.click(view.getByRole("button", { name: "表に戻る" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: "集計" })).toBeNull());
    const calls = api.summary.mock.calls.length;
    fireEvent.click(within(within(toolbar()).getByRole("group", { name: "お気に入りのショートカット" })).getByRole("button", { name: "📊 言語ごと" }));
    await screen.findByRole("region", { name: "集計" });
    await waitFor(() => expect(api.summary.mock.calls.length).toBeGreaterThan(calls));
    expect(lastSummary(api)).toEqual({ languages: ["ja", "en"], perLanguage: true });
  });

  it("保存してあった集計の定義は、形が古くても、欠けていても読める", () => {
    expect(normalizeSummary(undefined)).toEqual({});
    expect(normalizeSummary({ perLanguage: "yes", groupBy: "status", counts: {} })).toEqual({});
    expect(normalizeSummary({ perLanguage: true, groupBy: ["a", "a", 3, "b", "c", "d", "e"], counts: [{ label: " x ", where: "k = 1" }, { label: "", where: "k = 2" }, null] })).toEqual({
      perLanguage: true,
      groupBy: ["a", "b", "c", "d"],
      counts: [{ label: "x", where: "k = 1" }],
    });
    // 計算列は、見出しと式のあるものだけを残す。表示の形は percent だけ、桁数は 0〜6 の整数だけを残す。
    expect(
      normalizeSummary({
        calcs: [
          { label: " 率 ", expr: "a / rows", format: "percent", digits: 0 },
          { label: "数", expr: "a - 1", format: "number", digits: 7 },
          { label: "桁", expr: "a", format: "ratio", digits: 1.5 },
          { label: "", expr: "a" },
          { label: "式なし", expr: " " },
          { label: "形", expr: 3 },
          null,
        ],
      }),
    ).toEqual({
      calcs: [
        { label: "率", expr: "a / rows", format: "percent", digits: 0 },
        { label: "数", expr: "a - 1" },
        { label: "桁", expr: "a" },
      ],
    });
    expect(normalizeSummary({ calcs: "rows" })).toEqual({});
  });
});

describe("ツールバーに並べる部品（設定の toolbar）", () => {
  it("並べた部品だけを出す。部品のないまとまりは、見出しごと出ない。「保存」は、並べなくても出る", async () => {
    await renderStudio({ toolbarItems: pick("search", "languages", "detail") });
    expect(groupNames()).toEqual(["検索と条件", "表示", "保存"]);
    expect(within(toolbar()).getByRole("searchbox", { name: "検索" })).toBeTruthy();
    expect([...toolbar().querySelectorAll(".tb-caption")].map((c) => c.textContent!.trim())).toEqual(["検索", "表示"]);
    expect(allButtons()).toEqual(["言語 2 / 2", "詳細", "保存"]);
  });

  it("まとまりの中は、設定に書いた順に並ぶ。group で、部品を別のまとまりに置ける", async () => {
    await renderStudio({ toolbarItems: [moved("detail", "operations"), ...pick("reload", "undo"), moved("languages", "operations"), moved("discard", "view")] });
    expect(groupNames()).toEqual(["行とリソースの操作", "表示", "保存"]);
    expect(buttonsIn("行とリソースの操作")).toEqual(["詳細", "再読み込み", "元に戻す", "やり直す", "言語 2 / 2"]);
    expect(buttonsIn("表示")).toEqual(["取り消す"]);
    expect(buttonsIn("保存")).toEqual(["保存"]);
  });

  it("プラグインの部品を、標準の部品と同じまとまりの、書いた位置に並べられる", async () => {
    const loader: ToolbarLoader = vi.fn(async () => ({
      render(el: HTMLElement) {
        const button = document.createElement("button");
        button.textContent = "言語で絞り込む";
        el.append(button);
      },
    }));
    const plugin: ToolbarItemInfo = { id: "x.lang", label: "言語", pluginName: "x", group: "rowStates", hash: "h", options: {} };
    await renderStudio({ toolbarItems: [...pick("rowStates.untranslated"), plugin, ...pick("rowStates.stale")] }, { toolbarLoader: loader });
    await within(toolbar()).findByRole("button", { name: "言語で絞り込む" });
    expect(groupNames()).toEqual(["行の状態で絞り込む", "保存"]);
    expect(buttonsIn("行の状態で絞り込む")).toEqual(["未翻訳のみ", "言語で絞り込む", "要確認"]);
  });

  it("並べていない切り替え（詳細、検証の列、行の高さ）の見え方は、前に選んだものが残っていても、既定に戻る", async () => {
    const saved: GridPrefs = { showDetail: true, issueDisplay: "column", density: 1 };
    const fixedHeight = (container: HTMLElement) => container.querySelector('[title="ダブルクリックで行を展開して全文を表示"]');
    // 並べてあるうちは、選んだ見え方のまま。
    const listed = await renderStudio({ toolbarItems: pick("search", "density", "issueDisplay", "detail") }, { prepare: (api) => api.uiState.mockResolvedValue({ state: saved as never }) });
    expect(screen.getByRole("complementary", { name: "詳細" })).toBeTruthy();
    expect(listed.container.querySelector('[data-row="0"] .k-issues')).not.toBeNull();
    expect(fixedHeight(listed.container)).not.toBeNull();
    listed.unmount();

    const unlisted = await renderStudio({ toolbarItems: pick("search") }, { prepare: (api) => api.uiState.mockResolvedValue({ state: saved as never }) });
    expect(screen.queryByRole("complementary", { name: "詳細" })).toBeNull();
    expect(unlisted.container.querySelector('[data-row="0"] .k-issues')).toBeNull();
    expect(fixedHeight(unlisted.container)).toBeNull();
  });

  it("何も並べなくても、「保存」と、効いている絞り込みの「絞り込みを解除」は出る", async () => {
    const saved: GridPrefs = { last: { resourceId: "res.csv", filters: { ...EMPTY_FILTERS, onlyStale: true } } };
    const { api } = await renderStudio({ toolbarItems: [] }, { prepare: (a) => a.uiState.mockResolvedValue({ state: saved as never }) });
    expect(groupNames()).toEqual(["保存"]);
    expect(allButtons()).toEqual(["絞り込みを解除（1）", "保存"]);
    fireEvent.click(screen.getByRole("button", { name: "絞り込みを解除（1）" }));
    await waitFor(() => expect(lastRows(api).onlyStale).toBeUndefined());
    expect(allButtons()).toEqual(["保存"]);
  });
});

describe("プラグインのツールバーの部品（設定の toolbar）", () => {
  const item: ToolbarItemInfo = { id: "x.quick", label: "すばやく絞り込む", pluginName: "x", group: "plugins", hash: "h1", options: { where: "key ~ UI" } };

  /** 押すと options の条件式を当てるボタンと、いまの状態を出す部品。描いた回数と後片付けの回数を数える。 */
  function quickFilter() {
    const counts = { render: 0, cleanup: 0 };
    const module: ToolbarModule = {
      render(el, ctx) {
        counts.render++;
        const c = ctx as { options: { where: string }; where: string; view: string; resourceId?: string; languages: { id: string; label: string }[]; setWhere(w: string): void; openSummary(d: unknown): void; runAction(id: string): void };
        const button = document.createElement("button");
        button.textContent = `UI だけ（${c.where === "" ? "なし" : c.where} / ${c.view} / ${c.resourceId} / ${c.languages.map((l) => `${l.id}=${l.label}`).join(",")}）`;
        button.addEventListener("click", () => c.setWhere(c.options.where));
        const summary = document.createElement("button");
        summary.textContent = "集計を開く";
        summary.addEventListener("click", () => c.openSummary({ perLanguage: true }));
        const action = document.createElement("button");
        action.textContent = "書き出す";
        action.addEventListener("click", () => c.runAction("export"));
        const missing = document.createElement("button");
        missing.textContent = "ないアクション";
        missing.addEventListener("click", () => c.runAction("nope"));
        el.append(button, summary, action, missing);
        return () => {
          counts.cleanup++;
        };
      },
    };
    const loader: ToolbarLoader = vi.fn(async () => module);
    return { counts, loader };
  }

  it("設定で選んだ部品を「プラグイン」のまとまりに描き、いまの状態（リソース、言語、画面、条件式）と options を渡す。部品から条件式を入れ替えられる", async () => {
    const { counts, loader } = quickFilter();
    const { api } = await renderStudio({ toolbarItems: [...STANDARD_TOOLBAR, item] }, { toolbarLoader: loader });
    const group = () => within(within(toolbar()).getByRole("group", { name: "プラグインの部品" }));
    expect(await group().findByRole("button", { name: "UI だけ（なし / grid / res.csv / ja=日本語,en=英語）" })).toBeTruthy();
    expect(loader).toHaveBeenCalledWith("x.quick", "h1");
    // 部品が入れ替えるのは条件式だけ。行の状態の絞り込みは、そのまま残る。
    fireEvent.click(screen.getByRole("button", { name: "要確認" }));
    await waitFor(() => expect(lastRows(api).onlyStale).toBe(true));
    const before = counts.render;
    fireEvent.click(group().getByRole("button", { name: /^UI だけ/ }));
    await waitFor(() => expect(lastRows(api).where).toBe("key ~ UI"));
    expect(lastRows(api).onlyStale).toBe(true);
    // 状態が変わると、前の描画の後片付けをしてから描き直す（描いた回数より 1 つ少ないだけ、後片付けを呼んでいる）。
    expect(await group().findByRole("button", { name: "UI だけ（key ~ UI / grid / res.csv / ja=日本語,en=英語）" })).toBeTruthy();
    expect(counts.render).toBe(before + 1);
    expect(counts.cleanup).toBe(counts.render - 1);
    expect(group().getAllByRole("button", { name: /^UI だけ/ })).toHaveLength(1);
  });

  it("部品から、集計の画面を開ける。リソース全体が対象のアクションを実行できる（設定にないアクションは、知らせて実行しない）", async () => {
    const { loader } = quickFilter();
    const { api } = await renderStudio({ toolbarItems: [...STANDARD_TOOLBAR, item], actions: [{ id: "export", label: "書き出し", target: "file" }] }, { toolbarLoader: loader });
    const group = () => within(within(toolbar()).getByRole("group", { name: "プラグインの部品" }));
    fireEvent.click(await group().findByRole("button", { name: "書き出す" }));
    await waitFor(() => expect(api.runAction).toHaveBeenCalledWith(expect.objectContaining({ actionId: "export", resourceId: "res.csv" })));
    const calls = api.runAction.mock.calls.length;
    fireEvent.click(group().getByRole("button", { name: "ないアクション" }));
    expect(await screen.findByText(/アクション "nope" は、リソース全体が対象のアクション（設定の actions）にありません/)).toBeTruthy();
    expect(api.runAction.mock.calls.length).toBe(calls);
    fireEvent.click(group().getByRole("button", { name: "集計を開く" }));
    await screen.findByRole("region", { name: "集計" });
    await waitFor(() => expect(lastSummary(api)).toEqual({ languages: ["ja", "en"], perLanguage: true }));
  });

  it("読み込みや描画に失敗した部品は、名前と理由を出す。ツールバーのほかの部品は、そのまま使える", async () => {
    const broken: ToolbarLoader = vi.fn(async (id: string) => {
      if (id === "x.missing") throw new Error("404");
      return {
        render() {
          throw new Error("options.where がありません");
        },
      };
    });
    await renderStudio({ toolbarItems: [...STANDARD_TOOLBAR, item, { ...item, id: "x.missing", label: "ない部品" }] }, { toolbarLoader: broken });
    const group = within(within(toolbar()).getByRole("group", { name: "プラグインの部品" }));
    expect(await group.findByLabelText("ツールバーの部品「すばやく絞り込む」（x.quick、プラグイン x）: 描画に失敗しました: options.where がありません")).toBeTruthy();
    expect(await group.findByLabelText("ツールバーの部品「ない部品」（x.missing、プラグイン x）: 読み込みに失敗しました: 404")).toBeTruthy();
    expect(buttonsIn("保存")).toEqual(["取り消す", "保存"]);
  });

  it("設定で選んだ部品がなければ、「プラグイン」のまとまりは出ない", async () => {
    await renderStudio();
    expect(within(toolbar()).queryByRole("group", { name: "プラグインの部品" })).toBeNull();
  });
});
