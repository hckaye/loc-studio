import { describe, expect, it, vi } from "vitest";
import { applyUndo, moveUndo, pushUndo, UNDO_LIMIT, type UndoEntry, type UndoStacks } from "@/lib/client/undo";

const empty: UndoStacks = { undo: [], redo: [] };
const cellEntry = (before: unknown, after: unknown, key = "UI_OK"): UndoEntry => ({ resourceId: "ui.csv", label: `${key} の 状態`, changes: [{ kind: "cell", key, cellId: "status@ja", before, after }] });

/** いまのセルの値を返す rowDetail と、書き込みを記録する setCell / setText。 */
function fakeApi(current: Record<string, { value: unknown; version?: number }>) {
  return {
    rowDetail: vi.fn(async ({ key }: { resourceId: string; key: string }) => ({ row: { key, index: 0, cells: { "status@ja": current[key] ?? { value: null } } }, languages: [] })),
    setCell: vi.fn(async (p: { value: unknown }) => ({ value: p.value })),
    setText: vi.fn(async (p: { value: string }) => ({ cell: { value: p.value }, unsaved: 1 })),
  };
}

describe("記録", () => {
  it("新しい変更を覚えると、やり直す側を捨てる。前と後が同じ変更は覚えない", () => {
    let s = pushUndo(empty, cellEntry("todo", "wip"));
    s = moveUndo(s, "undo");
    expect(s.redo).toHaveLength(1);
    s = pushUndo(s, cellEntry("todo", "done"));
    expect(s.undo.map((e) => e.changes[0])).toEqual([{ kind: "cell", key: "UI_OK", cellId: "status@ja", before: "todo", after: "done" }]);
    expect(s.redo).toEqual([]);
    expect(pushUndo(s, cellEntry("done", "done"))).toBe(s);
  });

  it(`覚えるのは新しい ${UNDO_LIMIT} 件まで`, () => {
    let s = empty;
    for (let i = 0; i < UNDO_LIMIT + 5; i++) s = pushUndo(s, cellEntry("todo", `v${i}`));
    expect(s.undo).toHaveLength(UNDO_LIMIT);
    expect(s.undo[0]!.changes[0]).toMatchObject({ after: "v5" });
  });

  it("元に戻した記録はやり直す側に、やり直した記録は元に戻す側に移る", () => {
    const s = pushUndo(pushUndo(empty, cellEntry("a", "b")), cellEntry("b", "c"));
    const undone = moveUndo(s, "undo");
    expect([undone.undo.length, undone.redo.length]).toEqual([1, 1]);
    expect(undone.redo[0]!.changes[0]).toMatchObject({ after: "c" });
    const redone = moveUndo(undone, "redo");
    expect(redone.undo.map((e) => e.changes[0]!.after)).toEqual(["b", "c"]);
    expect(moveUndo(empty, "undo")).toBe(empty);
  });
});

describe("当て方", () => {
  it("列の値は、いまの値が後の値のままなら、版を添えて前の値に戻す（やり直すときは逆）", async () => {
    const api = fakeApi({ UI_OK: { value: "wip", version: 4 } });
    expect(await applyUndo(api, cellEntry("todo", "wip"), "undo")).toEqual({ applied: 1, skipped: [], errors: [] });
    expect(api.setCell).toHaveBeenCalledWith({ resourceId: "ui.csv", key: "UI_OK", cellId: "status@ja", value: "todo", expectedVersion: 4 });
    const again = fakeApi({ UI_OK: { value: "todo", version: 5 } });
    await applyUndo(again, cellEntry("todo", "wip"), "redo");
    expect(again.setCell).toHaveBeenCalledWith({ resourceId: "ui.csv", key: "UI_OK", cellId: "status@ja", value: "wip", expectedVersion: 5 });
  });

  it("いまの値が後の値と違えば（ほかの人が変えた）、書かずに飛ばす", async () => {
    const api = fakeApi({ UI_OK: { value: "done", version: 6 } });
    expect(await applyUndo(api, cellEntry("todo", "wip"), "undo")).toEqual({ applied: 0, skipped: ["UI_OK"], errors: [] });
    expect(api.setCell).not.toHaveBeenCalled();
  });

  it("値のなかったセルに戻すときは null を書く", async () => {
    const api = fakeApi({ UI_OK: { value: "2026-12-01", version: 1 } });
    await applyUndo(api, cellEntry(null, "2026-12-01"), "undo");
    expect(api.setCell).toHaveBeenCalledWith(expect.objectContaining({ value: null }));
  });

  it("本文は、戻す前の値を baseValue にして書く。食い違い（conflict）は飛ばし、ほかの失敗は理由を返す", async () => {
    const api = fakeApi({});
    const text: UndoEntry = { resourceId: "ui.csv", label: "UI_OK の本文（英語）", changes: [{ kind: "text", key: "UI_OK", language: "en", before: "OK", after: "Okay" }] };
    expect(await applyUndo(api, text, "undo")).toEqual({ applied: 1, skipped: [], errors: [] });
    expect(api.setText).toHaveBeenCalledWith({ resourceId: "ui.csv", key: "UI_OK", language: "en", value: "OK", baseValue: "Okay" });
    api.setText.mockRejectedValueOnce(Object.assign(new Error("ほかの人が先に確定しました"), { code: "conflict" }));
    expect(await applyUndo(api, text, "undo")).toEqual({ applied: 0, skipped: ["UI_OK"], errors: [] });
    api.setText.mockRejectedValueOnce(Object.assign(new Error("読み取り専用の言語です"), { code: "blocked" }));
    expect(await applyUndo(api, text, "undo")).toEqual({ applied: 0, skipped: [], errors: ["UI_OK: 読み取り専用の言語です"] });
  });
});
