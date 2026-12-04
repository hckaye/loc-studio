import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ToastProvider, useToasts } from "./context";

/* 通知（ToastProvider）: 自動で消えるものと残るもの、画面を片付けたときのタイマー。時計だけを差し替える。 */

function Probe() {
  const { toasts, push } = useToasts();
  return (
    <div>
      <button onClick={() => push("success", "保存しました")}>成功</button>
      <button onClick={() => push("warning", "注意")}>警告</button>
      <button onClick={() => push("error", "失敗しました")}>エラー</button>
      <ul>
        {toasts.map((t) => (
          <li key={t.id}>{t.message}</li>
        ))}
      </ul>
    </div>
  );
}
const messages = () => screen.queryAllByRole("listitem").map((li) => li.textContent);
const press = (name: string) => act(() => screen.getByRole("button", { name }).click());

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("通知", () => {
  it("成功の通知は 4 秒、警告は 8 秒で消える。エラーは、利用者が閉じるまで残る", () => {
    render(<ToastProvider><Probe /></ToastProvider>);
    press("成功");
    press("警告");
    press("エラー");
    expect(messages()).toEqual(["保存しました", "注意", "失敗しました"]);
    act(() => void vi.advanceTimersByTime(3999));
    expect(messages()).toEqual(["保存しました", "注意", "失敗しました"]);
    act(() => void vi.advanceTimersByTime(1));
    expect(messages()).toEqual(["注意", "失敗しました"]);
    act(() => void vi.advanceTimersByTime(4000));
    expect(messages()).toEqual(["失敗しました"]);
    act(() => void vi.advanceTimersByTime(60_000));
    expect(messages()).toEqual(["失敗しました"]);
  });

  it("画面を片付けると、通知を消すために待っていたタイマーを、すべて止める（片付けたあとに、状態を書き換えない）", () => {
    const { unmount } = render(<ToastProvider><Probe /></ToastProvider>);
    press("成功");
    press("警告");
    expect(vi.getTimerCount()).toBe(2);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
