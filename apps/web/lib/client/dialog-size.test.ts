import { describe, expect, it } from "vitest";
import { dialogSizeOf, dialogSizeStyle, dragSize, memoryDialogSizeStore, type DragInput } from "./dialog-size";

/* ダイアログの大きさ: ドラッグ中の大きさの決め方、保存してあった値の確かめ、付ける CSS。 */

// 窓 1248 x 848 のまん中に置いた、600 x 400 のダイアログ（左上は 324, 224）。置ける場所は、まわりの余白を引いた 1200 x 800。
const base: Omit<DragInput, "edge" | "pointer"> = {
  start: { x: 924, y: 624 },
  rect: { left: 324, top: 224, width: 600, height: 400 },
  available: { width: 1200, height: 800 },
};
const drag = (edge: DragInput["edge"], dx: number, dy: number) => dragSize({ ...base, edge, pointer: { x: base.start.x + dx, y: base.start.y + dy } });

describe("ドラッグ中の大きさ", () => {
  it("右の端を動かすと、幅だけが、動かした分の 2 倍変わる（まん中に置くので、つかんだ端がマウスに付いてくる）", () => {
    expect(drag("e", 50, 30)).toEqual({ width: 700 });
    expect(drag("e", -100, 0)).toEqual({ width: 400 });
  });

  it("左の端は、左に動かすと広がる", () => {
    expect(drag("w", -50, 30)).toEqual({ width: 700 });
    expect(drag("w", 100, 0)).toEqual({ width: 400 });
  });

  it("下の端は、高さだけを変える", () => {
    expect(drag("s", 80, 50)).toEqual({ height: 500 });
    expect(drag("s", 0, -60)).toEqual({ height: 280 });
  });

  it("下の角は、幅と高さの両方を変える（左下の角は、左に動かすと広がる）", () => {
    expect(drag("se", 50, 50)).toEqual({ width: 700, height: 500 });
    expect(drag("sw", -50, 50)).toEqual({ width: 700, height: 500 });
  });

  it("置ける場所（窓から余白を引いた大きさ）より、大きくはしない", () => {
    expect(drag("se", 2000, 2000)).toEqual({ width: 1200, height: 800 });
  });

  it("小さくできるのは、幅 320、高さ 200 まで", () => {
    expect(drag("se", -2000, -2000)).toEqual({ width: 320, height: 200 });
  });

  it("窓が、いちばん小さい大きさより小さいときは、置ける場所の大きさにする", () => {
    expect(dragSize({ ...base, available: { width: 250, height: 150 }, edge: "se", pointer: { x: 0, y: 0 } })).toEqual({ width: 250, height: 150 });
    expect(dragSize({ ...base, available: { width: 250, height: 150 }, edge: "se", pointer: { x: 5000, y: 5000 } })).toEqual({ width: 250, height: 150 });
  });
});

describe("保存してあった大きさ", () => {
  it("使える値（正の数）だけを残す", () => {
    expect(dialogSizeOf({ width: 640, height: 480 })).toEqual({ width: 640, height: 480 });
    expect(dialogSizeOf({ width: 640.4 })).toEqual({ width: 640 });
    expect(dialogSizeOf({ width: "640", height: 300 })).toEqual({ height: 300 });
    expect(dialogSizeOf({ width: -5, height: Number.NaN })).toBeUndefined();
    expect(dialogSizeOf({ width: 0 })).toBeUndefined();
  });

  it("形の違う値（古い状態、壊れた状態）は、覚えていないものとして扱う", () => {
    for (const value of [undefined, null, 640, "640x480", [640, 480], {}]) expect(dialogSizeOf(value)).toBeUndefined();
  });
});

describe("ダイアログに付ける大きさ", () => {
  it("覚えた大きさと、置ける場所（100%）の、小さいほうにする（窓を小さくすると縮み、戻すと、覚えた大きさに戻る）", () => {
    expect(dialogSizeStyle({ width: 900, height: 600 })).toEqual({ width: "min(900px, 100%)", height: "min(600px, 100%)" });
    expect(dialogSizeStyle({ width: 900 })).toEqual({ width: "min(900px, 100%)" });
    expect(dialogSizeStyle({ height: 600 })).toEqual({ height: "min(600px, 100%)" });
  });

  it("覚えていなければ、何も付けない（スタイルシートの、元の大きさのまま）", () => {
    expect(dialogSizeStyle(undefined)).toEqual({});
  });
});

describe("ページを開いているあいだだけ覚える場所", () => {
  it("名前ごとに覚え、undefined を渡すと消す", () => {
    const store = memoryDialogSizeStore();
    store.set("a", { width: 500 });
    store.set("b", { height: 300 });
    expect([store.get("a"), store.get("b"), store.get("c")]).toEqual([{ width: 500 }, { height: 300 }, undefined]);
    store.set("a", undefined);
    expect(store.get("a")).toBeUndefined();
  });
});
