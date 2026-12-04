/*
 * ダイアログの大きさ。利用者が、ダイアログの端をドラッグして変えた大きさを覚える。
 *
 * 覚えるのは「望む大きさ」で、実際に出す大きさは、いつも窓に収まる範囲にする（CSS の min(望む大きさ, 100%)）。
 * 窓を小さくすると、ダイアログは窓に収まるように縮み、窓を戻すと、望む大きさに戻る。
 */

export interface DialogSize {
  width?: number;
  height?: number;
}

/** ドラッグで変えられる、いちばん小さい大きさ（窓がこれより小さいときは、窓に収まる大きさ）。 */
export const MIN_DIALOG_WIDTH = 320;
export const MIN_DIALOG_HEIGHT = 200;

/** ドラッグする端。e / w: 左右の端。s: 下の端。se / sw: 下の角。 */
export type DialogEdge = "e" | "w" | "s" | "se" | "sw";

export interface DragInput {
  edge: DialogEdge;
  /** 押したときのマウスの位置。 */
  start: { x: number; y: number };
  /** いまのマウスの位置。 */
  pointer: { x: number; y: number };
  /** 押したときのダイアログの位置と大きさ。 */
  rect: { left: number; top: number; width: number; height: number };
  /** ダイアログを置ける場所の大きさ（窓から、まわりの余白を引いたもの）。 */
  available: { width: number; height: number };
}

const clamp = (value: number, min: number, max: number): number => Math.round(Math.max(Math.min(min, max), Math.min(value, max)));

/**
 * ドラッグ中の大きさ。ダイアログは、窓のまん中に置かれるので、端を動かした分の 2 倍だけ、大きさが変わる
 * （つかんだ端が、マウスに付いてくる）。置ける場所より大きくはしない。左右の端は幅だけ、下の端は高さだけを変える。
 */
export function dragSize(input: DragInput): DialogSize {
  const { edge, start, pointer, rect, available } = input;
  const out: DialogSize = {};
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  if (edge === "e" || edge === "se") out.width = clamp(2 * (rect.left + rect.width + (pointer.x - start.x) - cx), MIN_DIALOG_WIDTH, available.width);
  if (edge === "w" || edge === "sw") out.width = clamp(2 * (cx - (rect.left + (pointer.x - start.x))), MIN_DIALOG_WIDTH, available.width);
  if (edge === "s" || edge === "se" || edge === "sw") out.height = clamp(2 * (rect.top + rect.height + (pointer.y - start.y) - cy), MIN_DIALOG_HEIGHT, available.height);
  return out;
}

const sizeValue = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : undefined);

/** 保存してあった大きさを確かめる。使える値（正の数）だけを残す。何も残らなければ undefined。 */
export function dialogSizeOf(value: unknown): DialogSize | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const width = sizeValue((value as { width?: unknown }).width);
  const height = sizeValue((value as { height?: unknown }).height);
  if (width === undefined && height === undefined) return undefined;
  return { ...(width !== undefined ? { width } : {}), ...(height !== undefined ? { height } : {}) };
}

/** ダイアログに付ける大きさ（CSS）。置ける場所（100%）より大きくはしない。 */
export function dialogSizeStyle(size: DialogSize | undefined): { width?: string; height?: string } {
  return {
    ...(size?.width !== undefined ? { width: `min(${size.width}px, 100%)` } : {}),
    ...(size?.height !== undefined ? { height: `min(${size.height}px, 100%)` } : {}),
  };
}

/** ダイアログの大きさを覚える場所。 */
export interface DialogSizeStore {
  get(key: string): DialogSize | undefined;
  /** size が undefined なら、覚えた大きさを消す（元の大きさに戻す）。 */
  set(key: string, size: DialogSize | undefined): void;
}

/** 覚える場所を渡されていないとき（プロジェクトを開く前の画面など）は、ページを開いているあいだだけ覚える。 */
export function memoryDialogSizeStore(): DialogSizeStore {
  const sizes = new Map<string, DialogSize>();
  return {
    get: (key) => sizes.get(key),
    set: (key, size) => void (size ? sizes.set(key, size) : sizes.delete(key)),
  };
}
