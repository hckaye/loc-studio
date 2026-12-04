import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Dialog, DialogSizeProvider } from "./Dialog";
import type { DialogSize, DialogSizeStore } from "@/lib/client/dialog-size";

/*
 * ダイアログの大きさを、端のドラッグで変える。jsdom は大きさを測らないので、ダイアログと背景の大きさは、
 * テストで決めた値を返すようにする（窓 1248 x 848、余白 24、まん中に 600 x 400 のダイアログ）。
 * 本物のブラウザでの確認（窓を小さくして戻すこと）は、apps/web/scripts/browser-check.mjs にある。
 */

function makeStore(initial: Record<string, DialogSize> = {}) {
  const sizes = new Map(Object.entries(initial));
  const set = vi.fn((key: string, size: DialogSize | undefined) => void (size ? sizes.set(key, size) : sizes.delete(key)));
  const store: DialogSizeStore = { get: (key) => sizes.get(key), set };
  return { store, set, sizes };
}

function renderDialog(store: DialogSizeStore, props: { sizeKey?: string; className?: string } = {}) {
  const utils = render(
    <DialogSizeProvider value={store}>
      <Dialog title="テスト" onClose={() => {}} {...props}>
        <button type="button">中のボタン</button>
      </Dialog>
    </DialogSizeProvider>,
  );
  const dialog = screen.getByRole("dialog");
  const backdrop = dialog.parentElement!;
  dialog.getBoundingClientRect = () => ({ left: 324, top: 224, width: 600, height: 400, right: 924, bottom: 624, x: 324, y: 224, toJSON: () => ({}) });
  Object.defineProperty(backdrop, "clientWidth", { value: 1248 });
  Object.defineProperty(backdrop, "clientHeight", { value: 848 });
  backdrop.style.padding = "24px";
  const handle = (edge: string) => dialog.querySelector<HTMLElement>(`[data-resize="${edge}"]`)!;
  return { ...utils, dialog, handle };
}
const sizeOf = (dialog: HTMLElement) => ({ width: dialog.style.width, height: dialog.style.height });

describe("ダイアログの大きさを、端のドラッグで変える", () => {
  it("左右と下の端、下の角に、取っ手がある", () => {
    const { dialog } = renderDialog(makeStore().store);
    expect([...dialog.querySelectorAll("[data-resize]")].map((h) => h.getAttribute("data-resize"))).toEqual(["e", "w", "s", "se", "sw"]);
  });

  it("右下の角をドラッグすると、動かしているあいだも大きさが変わり、離したときに、その大きさを覚える", () => {
    const { store, set } = makeStore();
    const { dialog, handle } = renderDialog(store, { sizeKey: "test" });
    expect(sizeOf(dialog)).toEqual({ width: "", height: "" });
    fireEvent.mouseDown(handle("se"), { button: 0, clientX: 924, clientY: 624 });
    fireEvent.mouseMove(window, { clientX: 974, clientY: 674 });
    // 窓より大きくならないように、覚えた大きさと 100% の小さいほうにする。
    expect(sizeOf(dialog)).toEqual({ width: "min(700px, 100%)", height: "min(500px, 100%)" });
    expect(dialog.className).toContain("resizing");
    expect(set).not.toHaveBeenCalled();
    fireEvent.mouseMove(window, { clientX: 1024, clientY: 724 });
    fireEvent.mouseUp(window);
    expect(sizeOf(dialog)).toEqual({ width: "min(800px, 100%)", height: "min(600px, 100%)" });
    expect(set.mock.calls).toEqual([["test", { width: 800, height: 600 }]]);
    expect(dialog.className).not.toContain("resizing");
    // 離したあとは、マウスを動かしても変わらない。
    fireEvent.mouseMove(window, { clientX: 500, clientY: 500 });
    expect(sizeOf(dialog)).toEqual({ width: "min(800px, 100%)", height: "min(600px, 100%)" });
  });

  it("右の端は幅だけ、下の端は高さだけを変える。変えていないほうは、前に変えた大きさのまま", () => {
    const { store, set } = makeStore();
    const { dialog, handle } = renderDialog(store, { sizeKey: "test" });
    fireEvent.mouseDown(handle("e"), { button: 0, clientX: 924, clientY: 400 });
    fireEvent.mouseMove(window, { clientX: 954, clientY: 900 });
    fireEvent.mouseUp(window);
    expect(sizeOf(dialog)).toEqual({ width: "min(660px, 100%)", height: "" });
    fireEvent.mouseDown(handle("s"), { button: 0, clientX: 600, clientY: 624 });
    fireEvent.mouseMove(window, { clientX: 100, clientY: 654 });
    fireEvent.mouseUp(window);
    expect(sizeOf(dialog)).toEqual({ width: "min(660px, 100%)", height: "min(460px, 100%)" });
    expect(set.mock.calls).toEqual([["test", { width: 660 }], ["test", { width: 660, height: 460 }]]);
  });

  it("窓（置ける場所）より大きくは、ドラッグできない", () => {
    const { store, set } = makeStore();
    const { dialog, handle } = renderDialog(store, { sizeKey: "test" });
    fireEvent.mouseDown(handle("se"), { button: 0, clientX: 924, clientY: 624 });
    fireEvent.mouseMove(window, { clientX: 5000, clientY: 5000 });
    fireEvent.mouseUp(window);
    // 窓 1248 x 848 から、まわりの余白 24 を引いた大きさ。
    expect(set.mock.calls).toEqual([["test", { width: 1200, height: 800 }]]);
    expect(sizeOf(dialog)).toEqual({ width: "min(1200px, 100%)", height: "min(800px, 100%)" });
  });

  it("取っ手を押して、動かさずに離しただけでは、大きさを変えず、覚えない。右ボタンでは、始めない", () => {
    const { store, set } = makeStore();
    const { dialog, handle } = renderDialog(store, { sizeKey: "test" });
    fireEvent.mouseDown(handle("se"), { button: 0, clientX: 924, clientY: 624 });
    fireEvent.mouseUp(window);
    fireEvent.mouseDown(handle("se"), { button: 2, clientX: 924, clientY: 624 });
    fireEvent.mouseMove(window, { clientX: 1000, clientY: 700 });
    fireEvent.mouseUp(window);
    expect(set).not.toHaveBeenCalled();
    expect(sizeOf(dialog)).toEqual({ width: "", height: "" });
  });

  it("覚えた大きさがあれば、開いたときから、その大きさにする。取っ手のダブルクリックで、元の大きさに戻して、覚えた大きさを消す", () => {
    const { store, set, sizes } = makeStore({ test: { width: 900, height: 500 } });
    const { dialog, handle } = renderDialog(store, { sizeKey: "test" });
    expect(sizeOf(dialog)).toEqual({ width: "min(900px, 100%)", height: "min(500px, 100%)" });
    fireEvent.doubleClick(handle("e"));
    expect(sizeOf(dialog)).toEqual({ width: "", height: "" });
    expect(set.mock.calls).toEqual([["test", undefined]]);
    expect(sizes.has("test")).toBe(false);
  });

  it("大きさは、ダイアログの種類（sizeKey。なければ className）ごとに覚える。形の違う値は、覚えていないものとして扱う", () => {
    const { store } = makeStore({ other: { width: 900 }, "small-dialog": { width: 500 }, broken: { width: "900", height: -5 } as unknown as DialogSize });
    const first = renderDialog(store, { sizeKey: "test" });
    expect(sizeOf(first.dialog)).toEqual({ width: "", height: "" });
    first.unmount();
    const second = renderDialog(store, { className: "small-dialog" });
    expect(sizeOf(second.dialog)).toEqual({ width: "min(500px, 100%)", height: "" });
    second.unmount();
    const third = renderDialog(store, { sizeKey: "broken" });
    expect(sizeOf(third.dialog)).toEqual({ width: "", height: "" });
  });

  it("ドラッグの途中でダイアログが閉じても、あとのマウスの動きで、覚える場所を書き換えない", () => {
    const { store, set } = makeStore();
    const { handle, unmount } = renderDialog(store, { sizeKey: "test" });
    fireEvent.mouseDown(handle("se"), { button: 0, clientX: 924, clientY: 624 });
    fireEvent.mouseMove(window, { clientX: 974, clientY: 674 });
    unmount();
    fireEvent.mouseMove(window, { clientX: 1000, clientY: 700 });
    fireEvent.mouseUp(window);
    expect(set).not.toHaveBeenCalled();
  });

  it("取っ手を押しても、ダイアログは閉じない（背景を押したことにしない）", () => {
    const onClose = vi.fn();
    render(
      <Dialog title="テスト" onClose={onClose}>
        中身
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.mouseDown(dialog.querySelector('[data-resize="e"]')!, { button: 0, clientX: 10, clientY: 10 });
    fireEvent.mouseUp(window);
    expect(onClose).not.toHaveBeenCalled();
    // 背景そのものを押すと、閉じる（これまでどおり）。
    fireEvent.mouseDown(dialog.parentElement!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
