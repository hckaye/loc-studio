import type { WorkspaceApi } from "@loc-studio/server";

/*
 * 元に戻す・やり直す。画面で自分が変えた値（列の値と、確定した本文）を、変える前と後の値の組で覚えておき、
 * 戻すときは、いまの値が自分の変えた後の値のままかを確かめてから書く（ほかの人が変えた値は上書きしない）。
 * 覚えておくのは画面を開いているあいだだけで、ページを読み直すと消える。レビューの投稿、アクション、生成の結果は対象外。
 */

export type UndoChange =
  | { kind: "cell"; key: string; cellId: string; before: unknown; after: unknown }
  | { kind: "text"; key: string; language: string; before: string; after: string };

export interface UndoEntry {
  resourceId: string;
  /** 何を変えたか（ボタンの説明と通知に出す）。 */
  label: string;
  changes: UndoChange[];
}

export interface UndoResult {
  /** 書いた変更の数。 */
  applied: number;
  /** ほかの人が変えていたため、書かなかった変更（行のキー）。 */
  skipped: string[];
  /** 書けなかった変更の理由。 */
  errors: string[];
}

/** 覚えておく数の上限（古いものから捨てる）。 */
export const UNDO_LIMIT = 100;

const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

const isConflict = (err: unknown): boolean => typeof err === "object" && err !== null && (err as { code?: unknown }).code === "conflict";

/**
 * 記録を当てる。undo は後の値から前の値へ、redo は前の値から後の値へ戻す。
 * 本文は、いまの値が戻す前の値と同じときだけ書く（setText の baseValue）。列の値は、いまの値を読んで確かめてから、版を添えて書く。
 */
export async function applyUndo(
  api: Pick<WorkspaceApi, "setText" | "setCell" | "rowDetail">,
  entry: UndoEntry,
  direction: "undo" | "redo",
): Promise<UndoResult> {
  const result: UndoResult = { applied: 0, skipped: [], errors: [] };
  for (const c of entry.changes) {
    const from = direction === "undo" ? c.after : c.before;
    const to = direction === "undo" ? c.before : c.after;
    try {
      if (c.kind === "text") {
        await api.setText({ resourceId: entry.resourceId, key: c.key, language: c.language, value: to as string, baseValue: from as string });
      } else {
        const detail = await api.rowDetail({ resourceId: entry.resourceId, key: c.key });
        const current = detail.row.cells[c.cellId];
        if (!sameValue(current?.value, from)) {
          result.skipped.push(c.key);
          continue;
        }
        await api.setCell({ resourceId: entry.resourceId, key: c.key, cellId: c.cellId, value: to ?? null, ...(current?.version !== undefined ? { expectedVersion: current.version } : {}) });
      }
      result.applied++;
    } catch (err) {
      if (isConflict(err)) result.skipped.push(c.key);
      else result.errors.push(`${c.key}: ${errorText(err)}`);
    }
  }
  return result;
}

/** 記録の束（元に戻す側と、やり直す側）。 */
export interface UndoStacks {
  undo: UndoEntry[];
  redo: UndoEntry[];
}

/** 新しい変更を覚える（やり直す側は捨てる）。変更のない記録は覚えない。 */
export function pushUndo(stacks: UndoStacks, entry: UndoEntry): UndoStacks {
  const changes = entry.changes.filter((c) => !sameValue(c.before, c.after));
  if (changes.length === 0) return stacks;
  return { undo: [...stacks.undo, { ...entry, changes }].slice(-UNDO_LIMIT), redo: [] };
}

/** 当て終えた記録を、反対側に移す。 */
export function moveUndo(stacks: UndoStacks, direction: "undo" | "redo"): UndoStacks {
  const from = direction === "undo" ? stacks.undo : stacks.redo;
  const entry = from[from.length - 1];
  if (!entry) return stacks;
  const rest = from.slice(0, -1);
  return direction === "undo" ? { undo: rest, redo: [...stacks.redo, entry] } : { undo: [...stacks.undo, entry], redo: rest };
}
