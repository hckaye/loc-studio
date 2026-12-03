import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ProjectInfo } from "@loc-studio/server";
import { ToastArea, ToastProvider } from "@/components/context";
import type { RenderContext, RendererLoader } from "@/components/grid/renderers";
import { Studio } from "@/components/Studio";
import { makeInfo, mockApi } from "@/test/fixtures";

/*
 * 行の高さ（全行表示と、行を広げること）、セルを開いたときの動き（列の open と、列の種類ごとの既定）、
 * セルを開く画面（見比べる画面、値だけの画面、独自描画の画面）、本文の列の独自描画、ツリーの進捗の計算。
 */

type Column = ProjectInfo["columns"][number];

/** 言語ごとの計算列「文字数」。モックの行には、length@ja と length@en（計算の失敗つき）の値がある。 */
const lengthColumn = (over: Partial<Column> = {}): Column => ({ id: "length", kind: "computed", scope: "language", label: "文字数", ...over });

async function renderStudio(
  over: Parameters<typeof makeInfo>[0] = {},
  prepare?: (api: ReturnType<typeof mockApi>["api"]) => void,
  rendererLoader?: RendererLoader,
) {
  const info = makeInfo(over);
  const { api } = mockApi(info);
  prepare?.(api);
  const utils = render(
    <ToastProvider>
      <Studio api={api} project="/tmp/test" initialInfo={info} {...(rendererLoader ? { rendererLoader } : {})} />
      <ToastArea />
    </ToastProvider>,
  );
  await waitFor(() => expect(utils.container.querySelector('[data-row="0"] .k-key')).not.toBeNull());
  return { ...utils, api, info };
}

const withColumns = (...extra: Column[]): { columns: Column[] } => ({ columns: [...makeInfo().columns, ...extra] });
/**
 * 英語（基になる言語のある言語）を、表の固定側に置く。横にスクロールする側の列は、見えている分しか描かないので、
 * 英語の列のセルを押すテストは、英語を固定側に置いて確かめる。
 */
const enPinned = {
  languages: [{ id: "ja", label: "日本語" }, { id: "en", label: "英語", basedOn: "ja", pinned: true as const }],
  // 英語の列は幅が広いので、固定側に置ける幅の上限を、表の幅いっぱいにする。
  grid: { pinCommon: true, maxPinnedRatio: 1, progressUnit: "rows" as const },
};
/** 既定の列のうち、id の列を書き換える。 */
const patchColumn = (id: string, over: Partial<Column>): { columns: Column[] } => ({ columns: makeInfo().columns.map((c) => (c.id === id ? { ...c, ...over } : c)) });

function cell(container: HTMLElement, row: number, selector: string, nth = 0): HTMLElement {
  const el = container.querySelectorAll<HTMLElement>(`[data-row="${row}"] ${selector}`)[nth];
  if (!el) throw new Error(`セルが見つかりません: row ${row} ${selector}`);
  return el;
}
const rowEl = (container: HTMLElement, row: number): HTMLElement => container.querySelector<HTMLElement>(`[data-row="${row}"]`)!;
const gutter = (container: HTMLElement, row: number): HTMLElement => rowEl(container, row).querySelector<HTMLElement>(".g-gutter")!;
const pressDensity = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const dialogs = () => screen.queryAllByRole("dialog");

describe("行の高さ", () => {
  it("覚えた表示がなければ、全行表示（行の高さを中身に合わせる）で開く", async () => {
    const { container } = await renderStudio();
    expect(screen.getByRole("button", { name: "全行表示" }).getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector(".grid-scroll")!.getAttribute("data-density")).toBe("all");
    expect(rowEl(container, 0).className).toContain("auto");
    // 高さは決め打ちにせず、いちばん低い高さだけを決める。
    expect(rowEl(container, 0).style.height).toBe("");
    expect(rowEl(container, 0).style.minHeight).toBe("32px");
  });

  it("「3 行表示」にすると、行の高さをそろえ、選んだ表示を画面の状態として保存する", async () => {
    const { container, api } = await renderStudio();
    pressDensity("3 行表示");
    expect(screen.getByRole("button", { name: "3 行表示" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "全行表示" }).getAttribute("aria-pressed")).toBe("false");
    expect(rowEl(container, 0).className).not.toContain("auto");
    expect(rowEl(container, 0).style.height).toBe("72px");
    await waitFor(() => expect(api.setUiState.mock.calls.some(([p]) => (p.state as { density?: unknown } | null)?.density === 3)).toBe(true));
    pressDensity("全行表示");
    expect(rowEl(container, 0).className).toContain("auto");
    await waitFor(() => expect(api.setUiState.mock.calls.at(-1)![0].state).toMatchObject({ density: "all" }));
  });

  it("保存してあった表示で開く。知らない値のときは、全行表示にする", async () => {
    const saved = await renderStudio({}, (api) => api.uiState.mockResolvedValue({ state: { density: 5 } }));
    expect(screen.getByRole("button", { name: "5 行表示" }).getAttribute("aria-pressed")).toBe("true");
    expect(rowEl(saved.container, 0).style.height).toBe("112px");
    saved.unmount();
    const unknown = await renderStudio({}, (api) => api.uiState.mockResolvedValue({ state: { density: 2 } }));
    expect(screen.getByRole("button", { name: "全行表示" }).getAttribute("aria-pressed")).toBe("true");
    expect(rowEl(unknown.container, 0).className).toContain("auto");
  });
});

describe("行を広げる", () => {
  it("そろえた高さの表示で、行番号をダブルクリックすると、その行だけを中身に合わせた高さに広げる。もう一度で戻す", async () => {
    const { container } = await renderStudio();
    pressDensity("1 行表示");
    expect(gutter(container, 1).title).toBe("ダブルクリックで、この行を広げて、中身をすべて表示する");
    fireEvent.doubleClick(gutter(container, 1));
    expect(rowEl(container, 1).hasAttribute("data-expanded")).toBe(true);
    expect(rowEl(container, 1).className).toContain("auto");
    expect(rowEl(container, 1).style.height).toBe("");
    expect(gutter(container, 1).title).toBe("ダブルクリックで、この行を元の高さに戻す");
    // ほかの行は、そろえた高さのまま。
    expect(rowEl(container, 0).hasAttribute("data-expanded")).toBe(false);
    expect(rowEl(container, 0).style.height).toBe("32px");
    fireEvent.doubleClick(gutter(container, 1));
    expect(rowEl(container, 1).hasAttribute("data-expanded")).toBe(false);
    expect(rowEl(container, 1).style.height).toBe("32px");
  });

  it("全行表示では、すべての行が中身に合わせた高さなので、行番号のダブルクリックでは何も変わらない", async () => {
    const { container } = await renderStudio();
    expect(gutter(container, 1).hasAttribute("title")).toBe(false);
    fireEvent.doubleClick(gutter(container, 1));
    expect(rowEl(container, 1).hasAttribute("data-expanded")).toBe(false);
    expect(rowEl(container, 1).className).toContain("auto");
  });

  it("開く動きのないセル（アクション列）は、中身が切れているときだけ、ダブルクリックでその行を広げる", async () => {
    const { container } = await renderStudio();
    pressDensity("1 行表示");
    const actions = cell(container, 0, ".k-actions");
    // 切れていないセル: 何も起きない。
    fireEvent.doubleClick(actions);
    expect(rowEl(container, 0).hasAttribute("data-expanded")).toBe(false);
    // 中身がセルの高さに収まっていない状態にする（jsdom は大きさを測らないので、値を決める）。
    Object.defineProperty(actions, "scrollHeight", { configurable: true, value: 80 });
    Object.defineProperty(actions, "clientHeight", { configurable: true, value: 20 });
    fireEvent.doubleClick(actions);
    expect(rowEl(container, 0).hasAttribute("data-expanded")).toBe(true);
    expect(dialogs()).toEqual([]);
    // 広げた行は、切れていなくても、もう一度のダブルクリックで戻る。
    fireEvent.doubleClick(cell(container, 0, ".k-actions"));
    expect(rowEl(container, 0).hasAttribute("data-expanded")).toBe(false);
  });

  it('列の open が "expand" なら、切れていなくても、ダブルクリックでその行を広げる（画面は開かない）', async () => {
    const { container } = await renderStudio(withColumns(lengthColumn({ open: "expand" })));
    pressDensity("3 行表示");
    fireEvent.doubleClick(cell(container, 2, ".k-computed", 0));
    expect(rowEl(container, 2).hasAttribute("data-expanded")).toBe(true);
    expect(dialogs()).toEqual([]);
    fireEvent.doubleClick(cell(container, 2, ".k-computed", 0));
    expect(rowEl(container, 2).hasAttribute("data-expanded")).toBe(false);
  });
});

describe("セルを開いたときの、列の種類ごとの既定の動き", () => {
  it("計算列のセルをダブルクリックすると、見比べる画面が開き、値と、その言語の本文と、基になる言語の本文を並べる（編集欄はない）", async () => {
    const { container, api } = await renderStudio({ ...withColumns(lengthColumn()), ...enPinned });
    fireEvent.doubleClick(cell(container, 0, ".k-computed", 0));
    const dialog = await screen.findByRole("dialog", { name: "値を見比べる" });
    const view = within(dialog);
    await waitFor(() => expect(view.getByRole("region", { name: "参照" }).querySelector("[data-base] .ref-text")!.textContent).toBe("日本語0"));
    expect(dialog.querySelector(".dialog-title")!.textContent).toContain("KEY_0");
    expect(view.getByRole("region", { name: "値" }).querySelector(".pane-title")!.textContent).toBe("英語 の文字数表示のみ");
    expect(view.getByRole("region", { name: "参照" }).querySelector("[data-base] .ref-label")!.textContent!.trim()).toBe("日本語 （基になる言語）");
    // その言語の本文も並べる（開いた列が、本文の列ではないので）。
    expect(dialog.querySelector("[data-own-text]")!.textContent).toBe("英語 の本文English 0");
    // 計算に失敗したセルは、理由を出す。
    expect(view.getByRole("alert").textContent).toBe("本文を数えられませんでした");
    expect(view.queryByRole("textbox")).toBeNull();
    expect(api.rowDetail).toHaveBeenCalledWith({ resourceId: "res.csv", key: "KEY_0" });
    // 閉じると、表に戻る。
    fireEvent.click(view.getByRole("button", { name: "閉じる Esc" }));
    await waitFor(() => expect(dialogs()).toEqual([]));
  });

  it("見比べる画面は、値を記法で色分けする", async () => {
    const { container } = await renderStudio({ ...withColumns({ id: "plain", kind: "computed", scope: "language", label: "ルビなし" }), ...enPinned }, (api) => {
      const orig = api.rowDetail.getMockImplementation()!;
      api.rowDetail.mockImplementation(async (p) => {
        const res = await orig(p);
        return { ...res, row: { ...res.row, cells: { ...res.row.cells, "plain@en": { value: "Hello {name}" }, "text@ja": { value: "こんにちは {name}" } } } };
      });
    });
    fireEvent.doubleClick(cell(container, 0, ".k-computed", 0));
    const dialog = await screen.findByRole("dialog", { name: "値を見比べる" });
    await waitFor(() => expect(dialog.querySelectorAll("[data-view-value] [data-token]").length).toBe(1));
    expect([...dialog.querySelectorAll("[data-view-value] [data-token]")].map((e) => [e.getAttribute("data-token"), e.textContent])).toEqual([["variable", "{name}"]]);
    expect([...dialog.querySelectorAll("[data-base] [data-token]")].map((e) => e.textContent)).toEqual(["{name}"]);
  });

  it("見比べる画面の「次の行」「前の行」で、行を移る。Alt+↓ でも移る", async () => {
    const { container } = await renderStudio(withColumns(lengthColumn()));
    fireEvent.mouseDown(cell(container, 0, ".k-computed", 0));
    fireEvent.doubleClick(cell(container, 0, ".k-computed", 0));
    const dialog = await screen.findByRole("dialog", { name: "値を見比べる" });
    const value = () => dialog.querySelector("[data-view-value]")!.textContent;
    await waitFor(() => expect(value()).toBe("3"));
    expect((within(dialog).getByRole("button", { name: "前の行" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(dialog).getByRole("button", { name: "次の行" }));
    await waitFor(() => expect(value()).toBe("4"));
    expect(dialog.querySelector(".dialog-title")!.textContent).toContain("KEY_1");
    fireEvent.keyDown(window, { key: "ArrowDown", altKey: true });
    await waitFor(() => expect(value()).toBe("5"));
    expect((within(dialog).getByRole("button", { name: "次の行" }) as HTMLButtonElement).disabled).toBe(true);
    // 最後の行では、Alt+↓ を押しても、その先には進まない（行の位置の表示が、最後の行のまま）。
    expect(dialog.querySelector(".dialog-title")!.textContent).toContain("3 / 3");
    fireEvent.keyDown(window, { key: "ArrowDown", altKey: true });
    expect(dialog.querySelector(".dialog-title")!.textContent).toContain("3 / 3");
    expect(dialog.querySelector(".dialog-title")!.textContent).toContain("KEY_2");
    // 表の選択も、同じ行に合わせる。
    expect(cell(container, 2, ".k-computed", 0).className).toContain("active");
  });

  it("見比べる画面の「本文を編集」で、その言語の本文の編集画面に移る", async () => {
    const { container } = await renderStudio(withColumns(lengthColumn()));
    fireEvent.doubleClick(cell(container, 1, ".k-computed", 0));
    const dialog = await screen.findByRole("dialog", { name: "値を見比べる" });
    fireEvent.click(within(dialog).getByRole("button", { name: "本文を編集" }));
    const editor = await screen.findByRole("dialog", { name: "本文の編集" });
    await waitFor(() => expect((within(editor).getByRole("textbox", { name: /本文/ }) as HTMLTextAreaElement).value).toBe("日本語1"));
    expect(screen.queryByRole("dialog", { name: "値を見比べる" })).toBeNull();
  });

  it("行に 1 つの計算列では、参照に原文の言語の本文を並べ、「本文を編集」は出さない", async () => {
    const { container } = await renderStudio(withColumns({ id: "speaker", kind: "computed", scope: "entry", label: "話者" }));
    fireEvent.doubleClick(cell(container, 0, ".k-computed"));
    const dialog = await screen.findByRole("dialog", { name: "値を見比べる" });
    await waitFor(() => expect(within(dialog).getByRole("region", { name: "参照" }).querySelector(".ref-text")!.textContent).toBe("日本語0"));
    expect([...within(dialog).getByRole("region", { name: "参照" }).querySelectorAll(".ref-label")].map((e) => e.textContent!.trim())).toEqual(["日本語 （原文）"]);
    expect(within(dialog).queryByRole("button", { name: "本文を編集" })).toBeNull();
    expect(dialog.querySelector("[data-own-text]")).toBeNull();
  });

  it("生成列のセルのダブルクリックも、見比べる画面を開く（生成のボタンは、押したときだけ生成する）", async () => {
    const { container, api } = await renderStudio();
    fireEvent.doubleClick(cell(container, 0, ".k-generated"));
    const dialog = await screen.findByRole("dialog", { name: "値を見比べる" });
    await waitFor(() => expect(dialog.querySelector("[data-view-value]")!.textContent).toBe("back 0"));
    expect(api.generate).not.toHaveBeenCalled();
  });

  it("Enter でも、計算列のセルは見比べる画面を開く", async () => {
    const { container } = await renderStudio(withColumns(lengthColumn()));
    fireEvent.mouseDown(cell(container, 0, ".k-computed", 0));
    fireEvent.keyDown(container.querySelector(".grid-scroll")!, { key: "Enter" });
    expect(await screen.findByRole("dialog", { name: "値を見比べる" })).toBeTruthy();
  });

  it("編集できない人には、文字や数値の列も見比べる画面で開く（編集できる人には、その場の入力欄）", async () => {
    const viewer = await renderStudio({ permissions: { role: "viewer", can: { edit: false, review: false, run: false, structure: false, manage: false } } });
    fireEvent.doubleClick(cell(viewer.container, 0, ".k-number"));
    const dialog = await screen.findByRole("dialog", { name: "値を見比べる" });
    await waitFor(() => expect(dialog.querySelector("[data-view-value]")!.textContent).toBe("10"));
    expect(viewer.container.querySelector(".inline-input")).toBeNull();
    viewer.unmount();
    const editor = await renderStudio();
    fireEvent.doubleClick(cell(editor.container, 0, ".k-number"));
    expect(editor.container.querySelector(".inline-input")).not.toBeNull();
    expect(dialogs()).toEqual([]);
  });

  it("本文のセルは、これまでどおり編集画面を開く", async () => {
    const { container } = await renderStudio();
    fireEvent.doubleClick(cell(container, 0, ".k-text", 0));
    expect(await screen.findByRole("dialog", { name: "本文の編集" })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "値を見比べる" })).toBeNull();
  });

  it("右クリックのメニューの「値を見比べる…」で、本文のセルも見比べる画面で開ける", async () => {
    const { container } = await renderStudio();
    fireEvent.contextMenu(cell(container, 0, ".k-text", 1));
    fireEvent.click(await screen.findByRole("menuitem", { name: "値を見比べる…" }));
    const dialog = await screen.findByRole("dialog", { name: "値を見比べる" });
    await waitFor(() => expect(dialog.querySelector("[data-view-value]")!.textContent).toBe("English 0"));
    // 本文の列を開いたときは、その言語の本文を、もう一度は並べない。
    expect(dialog.querySelector("[data-own-text]")).toBeNull();
    expect(within(dialog).queryByRole("textbox")).toBeNull();
  });
});

describe("列の open（設定で選んだ、セルを開いたときの動き）", () => {
  it('"text": 値だけの画面を開く（参照は並べない）', async () => {
    const { container } = await renderStudio(withColumns(lengthColumn({ open: "text" })));
    fireEvent.doubleClick(cell(container, 1, ".k-computed", 0));
    const dialog = await screen.findByRole("dialog", { name: "セルの値" });
    await waitFor(() => expect(dialog.querySelector("[data-view-value]")!.textContent).toBe("4"));
    expect(within(dialog).queryByRole("region", { name: "参照" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "値を見比べる" })).toBeNull();
    expect(within(dialog).getByRole("button", { name: "値をコピー" })).toBeTruthy();
  });

  it('"none": 本文の列でも、何も開かない', async () => {
    const { container } = await renderStudio(patchColumn("text", { open: "none" }));
    fireEvent.doubleClick(cell(container, 0, ".k-text", 0));
    fireEvent.mouseDown(cell(container, 0, ".k-text", 0));
    fireEvent.keyDown(container.querySelector(".grid-scroll")!, { key: "Enter" });
    expect(dialogs()).toEqual([]);
  });

  it('"view": 本文の列を、編集画面ではなく、見比べる画面で開く', async () => {
    const { container } = await renderStudio(patchColumn("text", { open: "view" }));
    fireEvent.doubleClick(cell(container, 0, ".k-text", 1));
    const dialog = await screen.findByRole("dialog", { name: "値を見比べる" });
    await waitFor(() => expect(dialog.querySelector("[data-view-value]")!.textContent).toBe("English 0"));
    expect(screen.queryByRole("dialog", { name: "本文の編集" })).toBeNull();
  });

  it('"edit": 本文でない列（言語ごとの列）から、その言語の本文の編集画面を開く', async () => {
    const { container } = await renderStudio(withColumns(lengthColumn({ open: "edit" })));
    fireEvent.doubleClick(cell(container, 2, ".k-computed", 0));
    const editor = await screen.findByRole("dialog", { name: "本文の編集" });
    await waitFor(() => expect((within(editor).getByRole("textbox", { name: /本文/ }) as HTMLTextAreaElement).value).toBe("日本語2"));
  });

  it("{ action }: 設定のアクションを、開いたセルに実行する", async () => {
    const { container, api } = await renderStudio(withColumns(lengthColumn({ open: { action: "ticket" } })));
    fireEvent.doubleClick(cell(container, 1, ".k-computed", 0));
    await waitFor(() => expect(api.runAction).toHaveBeenCalledTimes(1));
    expect(api.runAction).toHaveBeenCalledWith({ actionId: "ticket", resourceId: "res.csv", keys: ["KEY_1"], cellId: "length@ja", language: "ja" });
    expect(dialogs()).toEqual([]);
  });

  it("{ action }: アクションを実行できない役割の人には、実行せずに、理由を知らせる", async () => {
    const { container, api } = await renderStudio({
      ...withColumns(lengthColumn({ open: { action: "ticket" } })),
      permissions: { role: "viewer", can: { edit: false, review: false, run: false, structure: false, manage: false } },
    });
    fireEvent.doubleClick(cell(container, 1, ".k-computed", 0));
    expect(await screen.findByText(/役割.*実行できません|実行する権限がありません/)).toBeTruthy();
    expect(api.runAction).not.toHaveBeenCalled();
  });

  it("{ action }: 設定の actions にないアクションは、実行せずに知らせる", async () => {
    const { container, api } = await renderStudio(withColumns(lengthColumn({ open: { action: "gone" } })));
    fireEvent.doubleClick(cell(container, 1, ".k-computed", 0));
    expect(await screen.findByText('アクション "gone" は、このプロジェクトでは使えません（設定の actions を確かめてください）。')).toBeTruthy();
    expect(api.runAction).not.toHaveBeenCalled();
  });

  it("{ renderer }: プラグインの独自描画が中身を描く画面を開く。独自描画は、画面であること（surface）と、同じ行のほかの値を受け取る", async () => {
    const seen: RenderContext[] = [];
    const loader = vi.fn<RendererLoader>(async () => ({
      render(el, ctx) {
        seen.push(ctx);
        el.textContent = `独自:${String(ctx.value)}/${String(ctx.row?.get("text", "ja"))}/${String(ctx.row?.get("maxLen"))}/${String(ctx.row?.get("key"))}`;
      },
    }));
    const { container } = await renderStudio({ ...withColumns(lengthColumn({ open: { renderer: "r.view" } })), renderers: [{ id: "r.view", pluginName: "p", hash: "h1" }] }, undefined, loader);
    fireEvent.doubleClick(cell(container, 1, ".k-computed", 0));
    const dialog = await screen.findByRole("dialog", { name: "セルの独自の表示" });
    await waitFor(() => expect(dialog.querySelector("[data-view-value]")!.textContent).toBe("独自:4/日本語1/10/KEY_1"));
    expect(loader).toHaveBeenCalledWith("r.view", "h1");
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ surface: "dialog", readOnly: true, entryKey: "KEY_1", resourceId: "res.csv", language: { id: "ja", label: "日本語" }, column: { id: "length", label: "文字数" } });
    expect(seen[0]!.setValue).toBeUndefined();
    // 表のセルは、この独自描画では描かない（列の renderer ではないので）。
    expect(cell(container, 1, ".k-computed", 0).textContent).toBe("4");
  });
});

describe("本文の列の独自描画", () => {
  const setup = async () => {
    const seen: RenderContext[] = [];
    const loader = vi.fn<RendererLoader>(async () => ({
      render(el, ctx) {
        seen.push(ctx);
        el.textContent = `【${String(ctx.value)}】`;
      },
    }));
    const utils = await renderStudio({ ...patchColumn("text", { renderer: "r.ruby", options: { style: "ruby" } }), renderers: [{ id: "r.ruby", pluginName: "p", hash: "h1" }] }, undefined, loader);
    await waitFor(() => expect(cell(utils.container, 0, ".k-text", 0).querySelector("[data-renderer]")?.textContent).toBe("【日本語0】"));
    return { ...utils, seen, loader };
  };

  it("本文の列に renderer を選ぶと、本文のセルを独自描画が描く。値は見せるだけで、保存の口は渡さない", async () => {
    const { container, seen } = await setup();
    expect(cell(container, 0, ".k-text", 1).querySelector("[data-renderer]")!.textContent).toBe("【English 0】");
    const ja = seen.find((c) => c.value === "日本語0")!;
    expect(ja).toMatchObject({ surface: "cell", readOnly: true, entryKey: "KEY_0", language: { id: "ja", label: "日本語" }, column: { id: "text", options: { style: "ruby" } } });
    expect(ja.setValue).toBeUndefined();
    expect(ja.row).toBeUndefined();
  });

  it("空の本文は「未翻訳」のまま出し、未保存と検証の印も、これまでどおり出す", async () => {
    const { container, seen } = await setup();
    const empty = cell(container, 1, ".k-text", 1);
    expect(empty.querySelector("[data-renderer]")).toBeNull();
    expect(empty.textContent).toContain("未翻訳");
    expect(seen.some((c) => c.value === "")).toBe(false);
    const marked = cell(container, 2, ".k-text", 1);
    expect(marked.querySelector("[data-renderer]")!.textContent).toBe("【English 2】");
    expect(within(marked).getByLabelText("未保存")).toBeTruthy();
    expect(within(marked).getByLabelText("エラー: 1 件")).toBeTruthy();
  });

  it("独自描画の本文のセルも、ダブルクリックで編集画面を開く（編集欄には、元の本文が入る）", async () => {
    const { container } = await setup();
    fireEvent.doubleClick(cell(container, 0, ".k-text", 1));
    const editor = await screen.findByRole("dialog", { name: "本文の編集" });
    await waitFor(() => expect((within(editor).getByRole("textbox", { name: /本文/ }) as HTMLTextAreaElement).value).toBe("English 0"));
  });

  it("見比べる画面の値の欄も、列の独自描画で描く（surface は dialog）", async () => {
    const { container, seen } = await setup();
    fireEvent.contextMenu(cell(container, 0, ".k-text", 1));
    fireEvent.click(await screen.findByRole("menuitem", { name: "値を見比べる…" }));
    const dialog = await screen.findByRole("dialog", { name: "値を見比べる" });
    await waitFor(() => expect(dialog.querySelector("[data-view-value] [data-renderer]")?.textContent).toBe("【English 0】"));
    const inDialog = seen.filter((c) => c.surface === "dialog");
    expect(inDialog).toHaveLength(1);
    expect(inDialog[0]!.row?.get("text", "ja")).toBe("日本語0");
  });
});

describe("ツリーの進捗（進捗の計算）", () => {
  const base = { resourceId: "res.csv", entries: 3, unsaved: 0, issues: { error: 0, warning: 0, info: 0 }, progress: { review: { ja: { complete: 1, total: 4 }, en: { complete: 3, total: 4 } } } };
  const grid = (progress: { id: string; unit?: string }) => ({ pinCommon: true, maxPinnedRatio: 0.9, progressUnit: "rows" as const, progress });
  const progressOf = async (container: HTMLElement) => {
    await waitFor(() => expect(container.querySelector(".tree-progress")).not.toBeNull());
    return container.querySelector<HTMLElement>(".tree-progress")!;
  };

  it("設定で進捗の計算を選んでいれば、列から数えた進捗ではなく、計算の結果を、計算の単位で出す", async () => {
    const stats = [{ ...base, custom: { en: { complete: 30, total: 120 }, ja: { complete: 60, total: 60 } } }];
    const { container } = await renderStudio({ grid: grid({ id: "my.progress", unit: "文字" }) }, (api) => api.stats.mockResolvedValue(stats));
    const el = await progressOf(container);
    expect(el.getAttribute("aria-label")).toBe("進捗 50%");
    expect(el.title.split("\n")).toEqual(["合計 90 / 180 文字（50%）", "日本語: 60 / 60（100%）", "英語: 30 / 120（25%）"]);
  });

  it("単位を出さない計算では、数だけを出す", async () => {
    const stats = [{ ...base, custom: { en: { complete: 1, total: 4 } } }];
    const { container } = await renderStudio({ grid: grid({ id: "my.progress" }) }, (api) => api.stats.mockResolvedValue(stats));
    expect((await progressOf(container)).title.split("\n")).toEqual(["合計 1 / 4（25%）", "英語: 1 / 4（25%）"]);
  });

  it("計算の結果のないリソース（計算に失敗した）には、進捗を出さない（列から数えた進捗に、黙って戻さない）", async () => {
    const { container, api } = await renderStudio({ grid: grid({ id: "my.progress", unit: "文字" }) }, (a) => a.stats.mockResolvedValue([base]));
    await waitFor(() => expect(api.stats).toHaveBeenCalled());
    // 集計を読み終えたことは、リソースの件数の説明が付くことで分かる。
    await waitFor(() => expect(container.querySelector(".tree-row.resource")!.getAttribute("title")).toBe("res.csv（3 件）"));
    expect(container.querySelector(".tree-progress")).toBeNull();
  });
});
