import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ToastArea, ToastProvider } from "@/components/context";
import { buildCellMenu, cellCopyText } from "@/components/cell-menu";
import { Studio } from "@/components/Studio";
import { buildLayout, languageIssues } from "@/lib/client/model";
import { issueDisplayOf } from "@/lib/client/prefs";
import { makeInfo, makeRow, mockApi } from "@/test/fixtures";

/*
 * 検証の結果の出し方。既定は、セルの印（カーソルを合わせると、すぐに指摘が出る）。
 * 「列」にすると、言語ごとに「検証」の列を本文の右に足して、指摘の文を出す。
 * モックの行は、KEY_2 の英語の本文に、エラー「変数が足りません」がある。
 */

const issue = (severity: "error" | "warning" | "info", message: string) => ({ validatorId: "v", code: "c", message, severity });
/** KEY_1 の、英語のステータスと、共通の列（最大文字数）にも指摘を付ける。 */
function withMoreIssues(api: ReturnType<typeof mockApi>["api"]) {
  const orig = api.rows.getMockImplementation()!;
  api.rows.mockImplementation(async (req) => {
    const res = await orig(req);
    return {
      ...res,
      rows: res.rows.map((r) =>
        r.key === "KEY_1"
          ? {
              ...r,
              cells: {
                ...r.cells,
                maxLen: { ...r.cells["maxLen"]!, issues: [issue("error", "数字ではありません")] },
                "text@en": { ...r.cells["text@en"]!, issues: [issue("warning", "訳文が空です"), issue("info", "あとで確認")] },
                "status@en": { ...r.cells["status@en"]!, issues: [issue("warning", "本文が空のまま完了です")] },
              },
            }
          : r,
      ),
    };
  });
}

// 英語を固定側に置く（横にスクロールする側の列は、見えている分しか描かないため）。
const enPinned = {
  languages: [{ id: "ja", label: "日本語" }, { id: "en", label: "英語", basedOn: "ja", pinned: true as const }],
  grid: { pinCommon: true, maxPinnedRatio: 1, progressUnit: "rows" as const },
};

async function renderStudio(prepare?: (api: ReturnType<typeof mockApi>["api"]) => void) {
  const info = makeInfo(enPinned);
  const { api } = mockApi(info);
  withMoreIssues(api);
  prepare?.(api);
  const utils = render(
    <ToastProvider>
      <Studio api={api} project="/tmp/test" initialInfo={info} />
      <ToastArea />
    </ToastProvider>,
  );
  await waitFor(() => expect(utils.container.querySelector('[data-row="0"] .k-key')).not.toBeNull());
  return { ...utils, api, info };
}
const headers = (container: HTMLElement) => [...container.querySelectorAll('[role="columnheader"]')].map((h) => h.querySelector(".g-hlabel")?.textContent?.replace(/ [▲▼]$/, "") ?? "#");
/** その行の、検証の列のセル。日本語が 0 番目、英語が 1 番目（どちらも固定側にある）。既定は英語。 */
const issueCell = (container: HTMLElement, row: number, nth = 1) => container.querySelectorAll<HTMLElement>(`[data-row="${row}"] .k-issues`)[nth] ?? null;
const mode = (name: string) => screen.getByRole("button", { name });

describe("検証の印（既定の出し方）", () => {
  it("印にカーソルを合わせると、すぐに、そのセルの指摘の全件が出る（重さを添える）。離すと消える", async () => {
    const { container } = await renderStudio();
    expect(mode("検証の結果を、セルの印で表示").getAttribute("aria-pressed")).toBe("true");
    expect(mode("検証の結果を、列で表示").getAttribute("aria-pressed")).toBe("false");
    expect(headers(container)).not.toContain("検証");
    // いちばん重い問題の印を出す。
    const mark = within(container.querySelector<HTMLElement>('[data-row="1"]')!).getByLabelText("警告: 2 件");
    expect(mark.hasAttribute("title")).toBe(false);
    fireEvent.mouseEnter(mark);
    expect([...screen.getByRole("tooltip").querySelectorAll("li")].map((li) => li.textContent)).toEqual(["[警告] 訳文が空です", "[情報] あとで確認"]);
    fireEvent.mouseLeave(mark);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});

describe("検証の結果を、列で出す", () => {
  it("「列」にすると、言語ごとに「検証」の列を本文の右に足し、その言語のセルの指摘を文で出す。印は残す。選んだ出し方を、画面の状態として保存する", async () => {
    const { container, api } = await renderStudio();
    fireEvent.click(mode("検証の結果を、列で表示"));
    expect(mode("検証の結果を、列で表示").getAttribute("aria-pressed")).toBe("true");
    // 日本語（固定側の先頭の言語）: 本文、検証、状態…の順。
    const labels = headers(container);
    expect(labels.slice(labels.indexOf("本文"), labels.indexOf("本文") + 3)).toEqual(["本文", "検証", "状態"]);
    // 本文の指摘が先。ほかの列の指摘には、列の名前を添える。共通の列（最大文字数）の指摘は、入れない。
    expect([...issueCell(container, 1)!.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["[警告] 訳文が空です", "[情報] あとで確認", "[警告] 状態: 本文が空のまま完了です"]);
    expect([...issueCell(container, 2)!.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["[エラー] 変数が足りません"]);
    // 指摘のない行と、指摘のない言語（日本語）は、空。
    expect(issueCell(container, 0)!.textContent).toBe("");
    expect(issueCell(container, 1, 0)!.textContent).toBe("");
    // セルの印は、列を出しても残る。
    expect(within(container.querySelector<HTMLElement>('[data-row="2"]')!).getByLabelText("エラー: 1 件")).toBeTruthy();
    await waitFor(() => expect(api.setUiState.mock.calls.some(([p]) => (p.state as { issueDisplay?: unknown } | null)?.issueDisplay === "column")).toBe(true));
    // 「印」に戻すと、列がなくなる。
    fireEvent.click(mode("検証の結果を、セルの印で表示"));
    expect(headers(container)).not.toContain("検証");
    expect(issueCell(container, 1)).toBeNull();
    await waitFor(() => expect(api.setUiState.mock.calls.at(-1)![0].state).toMatchObject({ issueDisplay: "mark" }));
  });

  it("保存してあった出し方で開く。知らない値のときは、印にする", async () => {
    const saved = await renderStudio((api) => api.uiState.mockResolvedValue({ state: { issueDisplay: "column" } }));
    await waitFor(() => expect(headers(saved.container)).toContain("検証"));
    expect(mode("検証の結果を、列で表示").getAttribute("aria-pressed")).toBe("true");
    saved.unmount();
    const unknown = await renderStudio((api) => api.uiState.mockResolvedValue({ state: { issueDisplay: "panel" } }));
    expect(mode("検証の結果を、セルの印で表示").getAttribute("aria-pressed")).toBe("true");
    expect(headers(unknown.container)).not.toContain("検証");
    expect([issueDisplayOf("column"), issueDisplayOf("mark"), issueDisplayOf(undefined), issueDisplayOf("panel"), issueDisplayOf(true)]).toEqual(["column", "mark", "mark", "mark", "mark"]);
  });

  it("検証の列の見出しでは、並べ替えできない。セルをダブルクリックすると、その言語の本文の編集画面が開く", async () => {
    const { container } = await renderStudio((api) => api.uiState.mockResolvedValue({ state: { issueDisplay: "column" } }));
    await waitFor(() => expect(issueCell(container, 2)).not.toBeNull());
    const header = [...container.querySelectorAll<HTMLElement>('[role="columnheader"]')].find((h) => h.querySelector(".g-hlabel")?.textContent === "検証")!;
    expect(header.querySelector("button.g-hsort")).toBeNull();
    fireEvent.doubleClick(issueCell(container, 2)!);
    const dialog = await screen.findByRole("dialog");
    expect(dialog.getAttribute("aria-label")).toBe("本文の編集");
    expect(dialog.textContent).toContain("KEY_2");
    expect(dialog.textContent).toContain("英語");
  });
});

describe("検証の列の組み立て", () => {
  const info = makeInfo();
  const base = { info, visibleLanguages: ["ja", "en"], pinnedLanguages: [], widths: {}, viewportWidth: 0 };

  it("issueColumn を付けると、言語ごとに、本文の列のすぐ右に検証の列を足す（付けなければ、足さない）", () => {
    expect(buildLayout(base).all.some((c) => c.kind === "issues")).toBe(false);
    const l = buildLayout({ ...base, issueColumn: true });
    expect(l.groups[1]!.columns.map((c) => c.cellId)).toEqual(["text@ja", "@issues@ja", "status@ja", "review@ja", "tools@ja"]);
    expect(l.groups[2]!.columns.map((c) => c.cellId)).toEqual(["text@en", "@issues@en", "status@en", "review@en", "back@en", "tools@en"]);
    // 共通の列には、足さない。
    expect(l.frozen.map((c) => c.cellId)).toEqual(["key", "note", "maxLen"]);
    const col = l.groups[2]!.columns[1]!;
    expect({ kind: col.kind, language: col.language, width: col.width, label: col.col.label, groupId: col.groupId }).toEqual({ kind: "issues", language: "en", width: 260, label: "検証", groupId: "lang:en" });
    // 幅は、ほかの列と同じく、セルの ID で覚える。
    expect(buildLayout({ ...base, issueColumn: true, widths: { "@issues@en": 400 } }).groups[2]!.columns[1]!.width).toBe(400);
  });

  it("本文の列を隠した言語では、先頭に置く。列をすべて隠した言語には、足さない", () => {
    const noText = buildLayout({ ...base, issueColumn: true, hiddenColumns: ["text"] });
    expect(noText.groups[1]!.columns.map((c) => c.cellId)).toEqual(["@issues@ja", "status@ja", "review@ja", "tools@ja"]);
    const none = buildLayout({ ...base, issueColumn: true, hiddenColumns: ["text", "status", "review", "tools"] });
    expect(none.groups.map((g) => g.id)).toEqual(["@common", "lang:en"]);
    expect(none.groups[1]!.columns.map((c) => c.cellId)).toEqual(["@issues@en", "back@en"]);
  });

  it("一部の列だけを固定する言語では、検証の列は、本文の列と一緒に固定する", () => {
    const withText = buildLayout({ ...base, issueColumn: true, pinnedLanguages: ["ja"], partialPins: { ja: ["text"] } });
    expect(withText.frozen.map((c) => c.cellId)).toEqual(["key", "note", "maxLen", "text@ja", "@issues@ja"]);
    const statusOnly = buildLayout({ ...base, issueColumn: true, pinnedLanguages: ["ja"], partialPins: { ja: ["status"] } });
    expect(statusOnly.frozen.map((c) => c.cellId)).toEqual(["key", "note", "maxLen", "status@ja"]);
    expect(statusOnly.scrolling.slice(0, 2).map((c) => c.cellId)).toEqual(["text@ja", "@issues@ja"]);
  });

  it("その言語の指摘は、本文の指摘、ほかの列の指摘（列の名前つき）の順。ほかの言語と、共通の列の指摘は入れない", () => {
    const row = makeRow(2);
    row.cells["status@en"] = { ...row.cells["status@en"]!, issues: [issue("warning", "要確認")] };
    row.cells["text@ja"] = { ...row.cells["text@ja"]!, issues: [issue("info", "日本語の指摘")] };
    row.cells["maxLen"] = { ...row.cells["maxLen"]!, issues: [issue("error", "共通の指摘")] };
    expect(languageIssues(info, row, "en")).toEqual([
      { severity: "error", message: "変数が足りません" },
      { severity: "warning", message: "要確認", column: "状態" },
    ]);
    expect(languageIssues(info, row, "ja")).toEqual([{ severity: "info", message: "日本語の指摘" }]);
    expect(languageIssues(info, makeRow(0), "en")).toEqual([]);
  });
});

describe("検証の列のセルのメニューとコピー", () => {
  const info = makeInfo();
  const layout = buildLayout({ info, visibleLanguages: ["ja", "en"], pinnedLanguages: [], widths: {}, viewportWidth: 0, issueColumn: true });
  const col = layout.all.findIndex((c) => c.cellId === "@issues@en");

  it("コピーする文字は、指摘を 1 件 1 行にしたもの（指摘がなければ、空）", () => {
    const row = makeRow(2);
    row.cells["status@en"] = { ...row.cells["status@en"]!, issues: [issue("warning", "要確認")] };
    expect(cellCopyText(info, row, layout.all[col]!)).toBe("[エラー] 変数が足りません\n[警告] 状態: 要確認");
    expect(cellCopyText(info, makeRow(0), layout.all[col]!)).toBe("");
  });

  it("メニューには、見比べる画面と、セルが対象のアクションを出さない。貼り付けは、理由つきで押せない", () => {
    const withActions = makeInfo({
      actions: [
        { id: "cellAction", label: "セルのアクション", target: "cell" as const },
        { id: "rowAction", label: "行のアクション", target: "row" as const },
      ],
    });
    const { api } = mockApi(withActions);
    const noop = () => {};
    const items = buildCellMenu(
      { x: 0, y: 0, rowIndex: 2, colIndex: col, selection: { row: 2, col, anchorRow: 2, anchorCol: col } as never },
      {
        api,
        info: withActions,
        resourceId: "res.csv",
        columns: layout.all,
        rows: { getRow: (i) => makeRow(i), loadRow: async (i) => makeRow(i) },
        visibleLanguages: ["ja", "en"],
        notify: noop,
        reportError: noop,
        refresh: noop,
        setCellValue: async () => undefined,
        runAction: noop,
        editText: noop,
        viewCell: noop,
        openReview: noop,
        bulkReview: noop,
        generate: noop,
        structure: noop,
        clearSelection: noop,
      },
    );
    const labels = items.map((i) => ("label" in i ? i.label : ""));
    expect(labels).not.toContain("値を見比べる…");
    expect(labels).not.toContain("セルのアクション");
    expect(labels).toContain("行のアクション");
    expect(labels).toContain("コピー");
    const paste = items.find((i) => "label" in i && i.label === "貼り付け") as { disabledReason?: string };
    expect(paste.disabledReason).toBe("この列には貼り付けられません");
  });
});
