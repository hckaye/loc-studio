import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ToastArea, ToastProvider } from "@/components/context";
import { Studio } from "@/components/Studio";
import { makeInfo, makeRow, mockApi } from "@/test/fixtures";

/* 元に戻す・やり直す（ツールバーのボタンと、Ctrl+Z / Ctrl+Y）。 */

type Api = ReturnType<typeof mockApi>["api"];

async function renderStudio() {
  const info = makeInfo();
  const { api } = mockApi(info);
  // いまの KEY_0 の状態（日本語）。元に戻すときに読む値。
  const current = { value: "todo" as unknown, version: 3 };
  api.setCell.mockImplementation(async ({ value }: { value: unknown }) => {
    current.value = value;
    current.version++;
    return { value, version: current.version };
  });
  api.rowDetail.mockImplementation(async ({ key }: { key: string }) => {
    const row = makeRow(Number(key.slice(4)));
    return { row: { ...row, cells: { ...row.cells, "status@ja": { ...current } } }, languages: ["ja", "en"] };
  });
  const utils = render(
    <ToastProvider>
      <Studio api={api} project="/tmp/test" initialInfo={info} />
      <ToastArea />
    </ToastProvider>,
  );
  await waitFor(() => expect(utils.container.querySelector('[data-row="0"] .k-key')).not.toBeNull());
  return { ...utils, api, current };
}

const statusCell = (container: HTMLElement) => container.querySelector<HTMLElement>('[data-row="0"] .k-enum')!;

/** KEY_0 の状態（日本語）を「完了」にする。 */
async function chooseDone(container: HTMLElement, api: Api) {
  fireEvent.click(within(statusCell(container)).getByRole("button"));
  fireEvent.click(within(await screen.findByRole("listbox", { name: "状態" })).getByText("完了"));
  await waitFor(() => expect(api.setCell).toHaveBeenCalledTimes(1));
}

const undoButton = () => screen.getByRole("button", { name: "元に戻す" }) as HTMLButtonElement;
const redoButton = () => screen.getByRole("button", { name: "やり直す" }) as HTMLButtonElement;

describe("元に戻す", () => {
  it("変える前は押せない。列の値を変えると、何を戻すかを説明に出し、押すと前の値に戻す（いまの版を添える）", async () => {
    const { container, api } = await renderStudio();
    expect(undoButton().disabled).toBe(true);
    expect(redoButton().disabled).toBe(true);
    await chooseDone(container, api);
    await waitFor(() => expect(undoButton().disabled).toBe(false));
    expect(undoButton().title).toBe("直前の変更を元に戻す（Ctrl+Z）: KEY_0 の 状態（日本語）");
    fireEvent.click(undoButton());
    await waitFor(() => expect(api.setCell).toHaveBeenLastCalledWith({ resourceId: "res.csv", key: "KEY_0", cellId: "status@ja", value: "todo", expectedVersion: 4 }));
    expect(await screen.findByText("元に戻しました: KEY_0 の 状態（日本語）")).toBeTruthy();
    await waitFor(() => expect(redoButton().disabled).toBe(false));
    expect(undoButton().disabled).toBe(true);
  });

  it("Ctrl+Z で元に戻し、Ctrl+Y でやり直す", async () => {
    const { container, api } = await renderStudio();
    await chooseDone(container, api);
    await waitFor(() => expect(undoButton().disabled).toBe(false));
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    await waitFor(() => expect(api.setCell).toHaveBeenLastCalledWith(expect.objectContaining({ value: "todo" })));
    await waitFor(() => expect(redoButton().disabled).toBe(false));
    fireEvent.keyDown(document.body, { key: "y", ctrlKey: true });
    await waitFor(() => expect(api.setCell).toHaveBeenLastCalledWith(expect.objectContaining({ value: "done", expectedVersion: 5 })));
    expect(await screen.findByText("やり直しました: KEY_0 の 状態（日本語）")).toBeTruthy();
  });

  it("入力欄の中の Ctrl+Z は、入力欄に任せる（表の変更は戻さない）", async () => {
    const { container, api } = await renderStudio();
    await chooseDone(container, api);
    await waitFor(() => expect(undoButton().disabled).toBe(false));
    fireEvent.keyDown(screen.getByRole("searchbox", { name: /検索/ }), { key: "z", ctrlKey: true });
    await new Promise((r) => setTimeout(r, 20));
    expect(api.setCell).toHaveBeenCalledTimes(1);
  });

  it("あとでほかの変更があったセルは戻さず、そうと知らせる", async () => {
    const { container, api, current } = await renderStudio();
    await chooseDone(container, api);
    await waitFor(() => expect(undoButton().disabled).toBe(false));
    current.value = "todo"; // ほかの人が戻した
    fireEvent.click(undoButton());
    expect(await screen.findByText(/KEY_0 の 状態（日本語）: 0 件を元に戻しました。1 件は、あとでほかの変更があったため変えていません（KEY_0）/)).toBeTruthy();
    expect(api.setCell).toHaveBeenCalledTimes(1);
  });
});
