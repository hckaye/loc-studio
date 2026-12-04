import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Tip, tipPosition } from "./Tip";

/* カーソルを合わせたら、すぐに出る説明（検証の指摘など）。ブラウザの title のように、待たせない。 */

describe("すぐに出る説明", () => {
  it("カーソルを合わせたその場で（待たずに）説明を出し、離すと消す。ブラウザの title は付けない", () => {
    render(
      <Tip className="mark" label="エラー: 1 件" content="変数が足りません">
        !
      </Tip>,
    );
    const mark = screen.getByLabelText("エラー: 1 件");
    expect(mark.className).toBe("mark");
    expect(mark.hasAttribute("title")).toBe(false);
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.mouseEnter(mark);
    // 時間を進めなくても、出ている。
    expect(screen.getByRole("tooltip").textContent).toBe("変数が足りません");
    // セルの中ではなく、ページの上に置く（セルは中身を切り取るため）。
    expect(screen.getByRole("tooltip").parentElement).toBe(document.body);
    fireEvent.mouseLeave(mark);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("スクロールしたときと、どこかを押したときに消す", () => {
    render(
      <Tip label="印" content="説明">
        !
      </Tip>,
    );
    const mark = screen.getByLabelText("印");
    fireEvent.mouseEnter(mark);
    expect(screen.getByRole("tooltip")).toBeTruthy();
    fireEvent.scroll(window);
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.mouseEnter(mark);
    expect(screen.getByRole("tooltip").textContent).toBe("説明");
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});

describe("説明を置く位置", () => {
  const viewport = { width: 1000, height: 600 };
  const size = { width: 200, height: 50 };
  it("印の下に、左をそろえて置く", () => {
    expect(tipPosition({ left: 100, top: 80, bottom: 95 }, size, viewport)).toEqual({ left: 100, top: 99 });
  });
  it("下に収まらなければ、印の上に置く", () => {
    expect(tipPosition({ left: 100, top: 560, bottom: 575 }, size, viewport)).toEqual({ left: 100, top: 506 });
  });
  it("右にはみ出すなら、窓に収まるところまで左に寄せる。窓より大きい説明は、左上の余白から置く", () => {
    expect(tipPosition({ left: 900, top: 80, bottom: 95 }, size, viewport)).toEqual({ left: 792, top: 99 });
    expect(tipPosition({ left: 900, top: 20, bottom: 35 }, { width: 2000, height: 900 }, viewport)).toEqual({ left: 8, top: 8 });
  });
});
