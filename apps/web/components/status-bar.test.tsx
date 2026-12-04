import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ProjectInfo } from "@loc-studio/server";
import { ToastArea, ToastProvider } from "@/components/context";
import { Studio } from "@/components/Studio";
import { makeInfo, mockApi } from "@/test/fixtures";

/* 下のバーの、開いているファイルの検証の結果と、設定とファイルの警告。 */

async function renderStudio(issues: { error: number; warning: number; info: number }, over: Partial<ProjectInfo> = {}) {
  const info = makeInfo(over);
  const { api } = mockApi(info);
  // 開いているリソース（res.csv）の統計。
  api.stats.mockImplementation(async () => [{ resourceId: "res.csv", entries: 3, unsaved: 0, progress: {}, issues }]);
  const utils = render(
    <ToastProvider>
      <Studio api={api} project="game" initialInfo={info} />
      <ToastArea />
    </ToastProvider>,
  );
  await waitFor(() => expect(utils.container.querySelector('[data-row="0"] .k-key')).not.toBeNull());
  return { ...utils, api };
}

describe("下のバー", () => {
  it("開いているファイルの検証の結果を、重さごとの数で出す。押すと「問題あり」で絞り込み、もう一度押すと外す", async () => {
    const { api } = await renderStudio({ error: 2, warning: 1, info: 0 });
    const button = await screen.findByRole("button", { name: "このファイルの検証: エラー 2・警告 1" });
    expect(button.getAttribute("title")).toContain("クリックで「問題あり」の絞り込みを切り替え");
    expect(button.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(button);
    await waitFor(() => expect(JSON.stringify(api.rows.mock.lastCall?.[0])).toContain("onlyIssues"));
    expect(screen.getByRole("button", { name: "このファイルの検証: エラー 2・警告 1" }).getAttribute("aria-pressed")).toBe("true");
    expect((screen.getByRole("button", { name: "問題あり" }) as HTMLButtonElement).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "このファイルの検証: エラー 2・警告 1" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "このファイルの検証: エラー 2・警告 1" }).getAttribute("aria-pressed")).toBe("false"));
  });

  it("検証の問題がなければ「問題なし」と出す。設定とファイルの警告は、検証の結果と別の名前で出す", async () => {
    await renderStudio({ error: 0, warning: 0, info: 0 }, { warnings: ["設定の columns[3] の列 \"x\" は登録されていません"] });
    expect(await screen.findByRole("button", { name: "このファイルの検証: 問題なし" })).toBeTruthy();
    const settings = screen.getByRole("button", { name: "設定とファイルの警告: 警告 1" });
    expect(settings.getAttribute("title")).toContain("本文の検証結果は除く");
  });

  it("設定とファイルに警告がなければ「設定とファイルの警告: なし」と出す（検証の問題があっても「問題なし」とは出さない）", async () => {
    await renderStudio({ error: 1, warning: 0, info: 0 });
    expect(await screen.findByRole("button", { name: "このファイルの検証: エラー 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "設定とファイルの警告: なし" })).toBeTruthy();
    expect(screen.queryByText("問題なし")).toBeNull();
  });
});
