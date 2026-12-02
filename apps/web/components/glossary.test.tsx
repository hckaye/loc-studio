import { describe, expect, it } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import { ToastArea, ToastProvider } from "@/components/context";
import { Studio } from "@/components/Studio";
import { makeInfo, makeRow, mockApi } from "@/test/fixtures";

/* 用語集の印（ツリーの用語集のリソースと、表の用語の行）。 */

async function renderStudio() {
  const info = makeInfo();
  const { api } = mockApi(info);
  api.tree.mockResolvedValue([
    { id: "res", name: "res.csv", kind: "resource", resource: { id: "res.csv", path: "res.csv", name: "res.csv" } },
    { id: "terms", name: "terms.csv", kind: "resource", resource: { id: "terms.csv", path: "terms.csv", name: "terms.csv", glossary: true } },
  ]);
  const rows = [makeRow(0), { ...makeRow(1), term: true }, makeRow(2)];
  api.rows.mockImplementation(async (req) => ({ total: rows.length, totalAll: rows.length, rows: rows.slice(req.offset, req.offset + req.limit), diagnostics: [] }));
  const utils = render(
    <ToastProvider>
      <Studio api={api} project="game" initialInfo={info} />
      <ToastArea />
    </ToastProvider>,
  );
  await waitFor(() => expect(utils.container.querySelector('[data-row="0"] .k-key')).not.toBeNull());
  return utils;
}

describe("用語集の印", () => {
  it("ツリーの用語集のリソースに「用語集」と出し、ほかのリソースには出さない", async () => {
    await renderStudio();
    const terms = await screen.findByRole("button", { name: /terms\.csv/ });
    expect(within(terms).getByText("用語集").getAttribute("title")).toBe("用語集のリソースです（すべての行が用語）");
    expect(within(screen.getByRole("button", { name: /^res\.csv/ })).queryByText("用語集")).toBeNull();
  });

  it("表の用語の行のキーに「用語」と出し、ほかの行には出さない", async () => {
    const { container } = await renderStudio();
    const keyCell = (row: number) => container.querySelector<HTMLElement>(`[data-row="${row}"] .k-key`)!;
    expect(within(keyCell(1)).getByText("用語").getAttribute("title")).toBe("この行は用語です（用語集の 1 語）");
    expect(within(keyCell(0)).queryByText("用語")).toBeNull();
    expect(within(keyCell(2)).queryByText("用語")).toBeNull();
  });
});
