import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useDraft } from "@/components/unsaved";

/* 設定の画面の欄の、保存済みの値から始まる編集中の値（useDraft）。 */

describe("useDraft", () => {
  it("編集中の値は、保存済みの値が変わるまで残り、変わったら保存済みの値になる", () => {
    const { result, rerender } = renderHook(({ saved }) => useDraft(saved), { initialProps: { saved: "A" } });
    expect(result.current[0]).toBe("A");
    act(() => result.current[1]("編集中"));
    expect(result.current[0]).toBe("編集中");
    // 同じ保存済みの値で描き直しても、編集は残る。
    rerender({ saved: "A" });
    expect(result.current[0]).toBe("編集中");
    // 読み直して保存済みの値が変わると、編集中の値は捨てる。
    rerender({ saved: "B" });
    expect(result.current[0]).toBe("B");
  });

  it("保存済みの値が前の値に戻っても、捨てた編集を出し直さない", () => {
    const { result, rerender } = renderHook(({ saved }) => useDraft(saved), { initialProps: { saved: "A" } });
    act(() => result.current[1]("捨てる編集"));
    rerender({ saved: "B" });
    rerender({ saved: "A" });
    expect(result.current[0]).toBe("A");
  });
});
