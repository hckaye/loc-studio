"use client";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { CellCard } from "@loc-studio/sdk";
import type { ActionInfo, ProjectInfo, RowInfo } from "@loc-studio/server";
import { columnLabel, defaultWidth, MIN_COL_WIDTH, type GridColumn, type GridLayout } from "@/lib/client/model";
import type { Density } from "@/lib/client/prefs";

const MAX_COL_WIDTH = 1200;
import type { RowPages } from "./useRowPages";
import { actionsForColumn, CellContent, draftByOther, type CellHandlers } from "./cells";
import { canEditCell, canRun } from "@/lib/client/permissions";
import { clickSelection, isCellSelected, isRowSelected, moveSelection, singleSelection, type Selection } from "./selection";

/*
 * 多言語の表。行と列の両方向を仮想化する。
 * - 固定の列（共通グループとピン留めの言語）は position: sticky で左に留める。
 * - 横スクロールする列は見えている範囲だけ描き、前に空白の要素を置いて位置を合わせる。
 * - 行の高さは、全行表示では中身に合わせ（行ごとに測る）、1 / 3 / 5 行の表示ではそろえる。
 *   そろえた高さの表示でも、広げた行（ダブルクリック）だけは、中身に合わせる。
 */

export const GUTTER_WIDTH = 52;
export const GROUP_HEADER_H = 30;
export const COLUMN_HEADER_H = 28;
export const HEADER_H = GROUP_HEADER_H + COLUMN_HEADER_H;
const LINE_H = 20;

/** 行の高さ。全行表示（"all"）では、行のいちばん低い高さ（1 行分）。 */
export function rowHeightFor(density: Density): number {
  return (density === "all" ? 1 : density) * LINE_H + 12;
}

/** セルを開く画面の種類（見比べる画面、値だけの画面、プラグインの独自描画の画面）。 */
export type CellOpenMode = "view" | "text" | { renderer: string } | { cards: CellCard[][] };

/** セルの中身が、セルの大きさに収まらずに切れているか。 */
function isTruncated(cell: HTMLElement | null): boolean {
  if (!cell) return false;
  for (const el of [cell, ...cell.querySelectorAll<HTMLElement>("*")]) {
    if (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) return true;
  }
  return false;
}

export type { Selection } from "./selection";

/** セル（または行番号の欄）の上で、右クリックなどでメニューを開いた。 */
export interface CellMenuRequest {
  /** メニューを出す位置（画面の座標）。 */
  x: number;
  y: number;
  rowIndex: number;
  /** 押したセルの列。行番号の欄なら、いまのセルの列。 */
  colIndex: number;
  /** メニューを開いたときの選択（押したセルが選択の外なら、そのセルだけの選択）。 */
  selection: Selection;
}

export interface GridProps extends Omit<CellHandlers, "onCancelEdit"> {
  info: ProjectInfo;
  resourceId?: string;
  layout: GridLayout;
  rows: RowPages;
  density: Density;
  selection: Selection;
  onSelectionChange(sel: Selection): void;
  /** 本文の編集画面を開く。gc は、開いたセルの列（本文の列とは限らない。言語ごとの列）。 */
  onOpenEditor(rowIndex: number, gc: GridColumn): void;
  /** セルを開く画面（見比べる画面、値だけの画面、独自描画の画面）を開く。 */
  onOpenCell(rowIndex: number, gc: GridColumn, mode: CellOpenMode): void;
  /** 列の open で選んだアクションを、そのセルに実行する。 */
  onOpenAction(row: RowInfo, gc: GridColumn, actionId: string): void;
  /** セルや行番号の欄の右クリック（と、メニューキー、Shift+F10）。渡さなければ、ブラウザのメニューのまま。 */
  onCellMenu?(request: CellMenuRequest): void;
  /** キーのセルをダブルクリックした（キーの変更を始める）。 */
  onRenameKey?(row: RowInfo): void;
  /** レビュー列のセルをダブルクリックした（判定を選ばずに、投稿パネルを開く）。 */
  onOpenReview(row: RowInfo, gc: GridColumn): void;
  onTogglePin(language: string, part?: "pinned" | "rest"): void;
  /** 列が対象のアクション（列見出しのメニュー）。 */
  columnActions?(gc: GridColumn): ActionInfo[];
  onColumnAction?(gc: GridColumn, action: ActionInfo): void;
  onHideLanguage(language: string): void;
  /** いまの並べ替え（なければ、リソースの中の順）。 */
  sort?: { cellId: string; dir: "asc" | "desc" } | undefined;
  /** 列見出しを押した（昇順、降順、解除の順に切り替える）。渡さなければ、見出しは押せない。 */
  onSort?(gc: GridColumn): void;
  onResize(cellId: string, width: number): void;
  onViewportWidth(width: number): void;
  emptyMessage?: string;
  /** 最初に戻すスクロールの位置（前回の状態の復元）。行を読み込んでから、1 回だけ当てる。 */
  initialScroll?: { top: number; left: number } | undefined;
  /** スクロールが止まったときの位置（状態の保存に使う）。 */
  onScrolled?(top: number, left: number): void;
}

export interface GridHandle {
  focus(): void;
  scrollToRow(index: number): void;
  /** その行・列が見えるようにスクロールする。 */
  scrollToCell(row: number, col: number): void;
}

export const Grid = forwardRef<GridHandle, GridProps>(function Grid(props, ref) {
  const { info, layout, rows, density, selection, onSelectionChange } = props;
  const scrollRef = useRef<HTMLDivElement>(null);
  const rowH = rowHeightFor(density);
  const allLines = density === "all";
  // 広げた行（行のキー）。そろえた高さの表示で、この行だけ中身に合わせた高さにする。
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [editing, setEditing] = useState<{ row: number; cellId: string } | null>(null);
  const [dragWidth, setDragWidth] = useState<{ cellId: string; width: number } | null>(null);

  // 列の幅のドラッグ中は、その列だけ仮の幅で描く
  const effLayout = useMemo(() => {
    if (!dragWidth) return layout;
    const patch = (c: GridColumn) => (c.cellId === dragWidth.cellId ? { ...c, width: dragWidth.width } : c);
    const frozen = layout.frozen.map(patch);
    const scrolling = layout.scrolling.map(patch);
    const groups = layout.groups.map((g) => {
      const cols = g.columns.map(patch);
      return { ...g, columns: cols, width: cols.reduce((s, c) => s + c.width, 0) };
    });
    const fw = frozen.reduce((s, c) => s + c.width, 0);
    return { ...layout, groups, frozen, scrolling, all: [...frozen, ...scrolling], frozenWidth: fw, totalWidth: fw + scrolling.reduce((s, c) => s + c.width, 0) };
  }, [layout, dragWidth]);

  const frozenLefts = useMemo(() => {
    const lefts: number[] = [];
    let x = GUTTER_WIDTH;
    for (const c of effLayout.frozen) {
      lefts.push(x);
      x += c.width;
    }
    return lefts;
  }, [effLayout.frozen]);
  const scrollStart = GUTTER_WIDTH + effLayout.frozenWidth;

  const rowVirtualizer = useVirtualizer({
    count: rows.total,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowH,
    // 行の高さは、描いた行を測って決める（全行表示と、広げた行は、中身で高さが変わる）。
    // 高さを測れない環境（まだ配置されていない要素）では、見積もりの高さを使う。
    measureElement: (el, entry) => {
      const h = entry?.borderBoxSize?.[0]?.blockSize ?? (el as HTMLElement).offsetHeight;
      return h > 0 ? Math.round(h) : rowH;
    },
    overscan: 8,
    paddingStart: HEADER_H,
    scrollPaddingStart: HEADER_H,
    initialRect: { width: 1200, height: 800 },
  });
  const colVirtualizer = useVirtualizer({
    horizontal: true,
    count: effLayout.scrolling.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: (i) => effLayout.scrolling[i]?.width ?? 100,
    overscan: 3,
    paddingStart: scrollStart,
    initialRect: { width: 1200, height: 800 },
  });

  /**
   * 描いている行の高さを測って、仮想化に知らせる。
   * 仮想化は、行の大きさが変わったという通知（ResizeObserver）でも測り直すが、通知は「前に知らせた大きさから変わった」ときにしか来ない。
   * 高さの表示を切り替えても高さの変わらない行（広げたままの行、本文がちょうどその行数の行）は、通知が来ないので、ここで測る。
   */
  const remeasureRows = () => {
    scrollRef.current?.querySelectorAll<HTMLElement>("[data-index]").forEach((el) => {
      const index = Number(el.dataset["index"]);
      const h = el.offsetHeight;
      if (Number.isInteger(index) && h > 0) rowVirtualizer.resizeItem(index, h);
    });
  };
  useLayoutEffect(() => {
    // 行の高さの表示が変わったら、覚えた高さを見積もりに戻し（描いていない行のため）、位置を計算し直してから、描いている行を測り直す。
    rowVirtualizer.measure();
    rowVirtualizer.getVirtualItems();
    remeasureRows();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [density]);
  useLayoutEffect(() => {
    // 行を広げた・戻したら、その場で測り直す（下の行の位置を、すぐに合わせる）。
    remeasureRows();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded]);
  useLayoutEffect(() => {
    colVirtualizer.measure();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effLayout.scrolling, scrollStart]);

  const vRows = rowVirtualizer.getVirtualItems();
  const vCols = colVirtualizer.getVirtualItems();
  const firstRow = vRows[0]?.index ?? 0;
  const lastRow = vRows[vRows.length - 1]?.index ?? 0;

  const ensureRange = rows.ensureRange;
  useEffect(() => {
    ensureRange(firstRow, lastRow);
  }, [ensureRange, firstRow, lastRow, rows.total]);

  // 見えている幅（固定列の上限の計算に使う）
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const report = () => props.onViewportWidth(el.clientWidth - GUTTER_WIDTH);
    report();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 前回のスクロールの位置に戻す。行数が分かって表の高さが決まってから当てる（その前は、スクロールできる高さがない）。
  const restoredRef = useRef(false);
  const initialScroll = props.initialScroll;
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !initialScroll || restoredRef.current || !rows.loaded) return;
    restoredRef.current = true;
    rowVirtualizer.scrollToOffset(initialScroll.top);
    el.scrollTop = initialScroll.top;
    el.scrollLeft = initialScroll.left;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows.loaded, initialScroll]);
  // スクロールが止まったら、位置を知らせる。
  const onScrolled = props.onScrolled;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !onScrolled) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onScroll = () => {
      clearTimeout(timer);
      timer = setTimeout(() => onScrolled(el.scrollTop, el.scrollLeft), 200);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      clearTimeout(timer);
      el.removeEventListener("scroll", onScroll);
    };
  }, [onScrolled]);

  const scrollColumnIntoView = useCallback(
    (colIndex: number) => {
      const el = scrollRef.current;
      if (!el) return;
      const frozenCount = effLayout.frozen.length;
      if (colIndex < frozenCount) return;
      const si = colIndex - frozenCount;
      let left = scrollStart;
      for (let i = 0; i < si; i++) left += effLayout.scrolling[i]!.width;
      const right = left + (effLayout.scrolling[si]?.width ?? 0);
      const viewLeft = el.scrollLeft + scrollStart;
      const viewRight = el.scrollLeft + el.clientWidth;
      if (left < viewLeft) el.scrollLeft = left - scrollStart;
      else if (right > viewRight) el.scrollLeft = right - el.clientWidth;
    },
    [effLayout, scrollStart],
  );

  useImperativeHandle(
    ref,
    () => ({
      focus: () => scrollRef.current?.focus(),
      scrollToRow: (index: number) => rowVirtualizer.scrollToIndex(index, { align: "auto" }),
      scrollToCell: (row: number, col: number) => {
        rowVirtualizer.scrollToIndex(row, { align: "center" });
        scrollColumnIntoView(col);
      },
    }),
    [rowVirtualizer, scrollColumnIntoView],
  );

  const moveTo = (row: number, col: number, extend: boolean) => {
    const r = Math.max(0, Math.min(rows.total - 1, row));
    const c = Math.max(0, Math.min(effLayout.all.length - 1, col));
    onSelectionChange(moveSelection(selection, r, c, extend));
    rowVirtualizer.scrollToIndex(r, { align: "auto" });
    scrollColumnIntoView(c);
  };

  const cellElement = (row: number, col: number) =>
    scrollRef.current?.querySelector<HTMLElement>(`[data-row="${row}"] [data-col="${col}"]`) ?? null;

  /**
   * 行を広げる・戻す（そろえた高さの表示のとき）。always でなければ、中身が切れているセルのときだけ広げる。
   * 全行表示では、すべての行が中身に合わせた高さなので、何もしない。
   */
  const toggleExpand = (rowIndex: number, colIndex: number | undefined, always: boolean) => {
    const row = rows.getRow(rowIndex);
    if (!row || allLines) return;
    const open = expanded.has(row.key);
    if (!open && !always && !(colIndex !== undefined && isTruncated(cellElement(rowIndex, colIndex)))) return;
    const next = new Set(expanded);
    if (open) next.delete(row.key);
    else next.add(row.key);
    setExpanded(next);
  };

  /**
   * 列の open（セルを開いたときの動き）が設定に書いてあれば、そのとおりにする。書いてなければ false（列の種類ごとの既定の動きにする）。
   */
  const openConfigured = (rowIndex: number, colIndex: number, gc: GridColumn): boolean => {
    const open = gc.col.open;
    if (open === undefined) return false;
    if (open === "none") return true;
    if (open === "expand") toggleExpand(rowIndex, colIndex, true);
    else if (open === "edit") {
      if (gc.language !== undefined) props.onOpenEditor(rowIndex, gc);
    } else if (open === "view" || open === "text") props.onOpenCell(rowIndex, gc, open);
    else if ("action" in open) {
      const row = rows.getRow(rowIndex);
      if (row) props.onOpenAction(row, gc, open.action);
    } else if ("cards" in open) props.onOpenCell(rowIndex, gc, { cards: open.cards });
    else props.onOpenCell(rowIndex, gc, { renderer: open.renderer });
    return true;
  };

  /** 値を見るだけの列（計算列と、編集できない文字・数値の列）か。開くと、見比べる画面が出る。 */
  const viewOnly = (gc: GridColumn): boolean => gc.kind === "computed" || ((gc.kind === "string" || gc.kind === "number") && !canEditCell(info, gc).ok);

  /** Enter / F2: 本文は編集モーダル、選択式はドロップダウン、文字と数値はその場で編集、値を見るだけの列は見比べる画面。 */
  const activate = (rowIndex: number, colIndex: number) => {
    const gc = effLayout.all[colIndex];
    const row = rows.getRow(rowIndex);
    if (!gc || !row) return;
    if (openConfigured(rowIndex, colIndex, gc)) return;
    // 検証の列は、その言語の本文の編集画面を開く（指摘を見ながら直せる）。
    if (gc.kind === "text" || gc.kind === "issues") props.onOpenEditor(rowIndex, gc);
    else if (viewOnly(gc)) props.onOpenCell(rowIndex, gc, "view");
    else if (gc.kind === "string" || gc.kind === "number") setEditing({ row: rowIndex, cellId: gc.cellId });
    else cellElement(rowIndex, colIndex)?.querySelector<HTMLElement>("[data-cell-primary]")?.click();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return; // セルの中のボタンや入力欄のキーは触らない
    if (rows.total === 0) return;
    const { row, col } = selection;
    const page = Math.max(1, Math.floor(((scrollRef.current?.clientHeight ?? 400) - HEADER_H) / rowH) - 1);
    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        if (e.altKey) return;
        moveTo(row + 1, col, e.shiftKey);
        break;
      case "ArrowUp":
        e.preventDefault();
        moveTo(row - 1, col, e.shiftKey);
        break;
      case "ArrowLeft":
        e.preventDefault();
        moveTo(row, col - 1, e.shiftKey);
        break;
      case "ArrowRight":
        e.preventDefault();
        moveTo(row, col + 1, e.shiftKey);
        break;
      case "PageDown":
        e.preventDefault();
        moveTo(row + page, col, e.shiftKey);
        break;
      case "PageUp":
        e.preventDefault();
        moveTo(row - page, col, e.shiftKey);
        break;
      case "Home":
        e.preventDefault();
        moveTo(e.ctrlKey ? 0 : row, 0, false);
        break;
      case "End":
        e.preventDefault();
        moveTo(e.ctrlKey ? rows.total - 1 : row, effLayout.all.length - 1, false);
        break;
      case "Tab": {
        e.preventDefault();
        const n = effLayout.all.length;
        let r = row;
        let c = col + (e.shiftKey ? -1 : 1);
        if (c >= n) {
          c = 0;
          r = Math.min(rows.total - 1, r + 1);
        } else if (c < 0) {
          c = n - 1;
          r = Math.max(0, r - 1);
        }
        moveTo(r, c, false);
        break;
      }
      case "Enter":
      case "F2":
        if (e.nativeEvent.isComposing || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        activate(row, col);
        break;
      case "ContextMenu":
      case "F10": {
        // メニューキーと Shift+F10: いまのセルの位置に、右クリックと同じメニューを出す。
        if (e.key === "F10" && !e.shiftKey) break;
        if (!props.onCellMenu) break;
        e.preventDefault();
        const r = cellElement(row, col)?.getBoundingClientRect();
        if (r) props.onCellMenu({ x: r.left + 12, y: r.bottom - 4, rowIndex: row, colIndex: col, selection });
        break;
      }
      case " ":
        if (effLayout.all[col]?.kind === "boolean") {
          e.preventDefault();
          activate(row, col);
        }
        break;
      default:
        break;
    }
  };

  const onCellMouseDown = (e: React.MouseEvent, rowIndex: number, colIndex: number) => {
    if (e.button !== 0) return;
    // ポータル（ドロップダウンのリスト）からの合成イベントは無視する
    if (!(e.currentTarget as HTMLElement).contains(e.target as Node)) return;
    // Shift: 起点からの範囲。Ctrl（macOS は ⌘）: いまの選択に足す・外す。
    const extend = e.shiftKey;
    const add = !extend && (e.ctrlKey || e.metaKey);
    onSelectionChange(clickSelection(selection, rowIndex, colIndex, { shift: extend, ctrl: add }));
    if (extend || add) e.preventDefault();
    // セルの中のボタンを押したときも、表がキー操作を受けられるようにする
    if (!(e.target as HTMLElement).closest("button, input, select, textarea")) {
      requestAnimationFrame(() => scrollRef.current?.focus({ preventScroll: true }));
    }
  };

  /** 右クリック: 押したセルが選択の外なら、そのセルだけを選んでから、メニューを開く（選択の中なら、選択はそのまま）。 */
  const onCellContextMenu = (e: React.MouseEvent, rowIndex: number, colIndex: number, wholeRow: boolean) => {
    if (!props.onCellMenu) return;
    // 入力欄の中では、ブラウザのメニュー（コピー、貼り付け）を使えるようにする。
    if ((e.target as HTMLElement).closest("input, textarea")) return;
    e.preventDefault();
    const inside = wholeRow ? isRowSelected(selection, rowIndex) : isCellSelected(selection, rowIndex, colIndex);
    const next = inside ? selection : singleSelection(rowIndex, colIndex);
    if (!inside) onSelectionChange(next);
    props.onCellMenu({ x: e.clientX, y: e.clientY, rowIndex, colIndex, selection: next });
  };

  /**
   * ダブルクリック: 列の open が設定に書いてあれば、その動き。なければ、本文は編集モーダル、キーはキーの変更、レビュー列は投稿パネル、
   * 選択式はドロップダウン、文字と数値はその場で編集、計算列・生成列・編集できない値は見比べる画面。
   * どれでもないセルは、中身が切れていれば、その行を広げる（広げた行は、もう一度で戻す）。
   */
  const onCellDoubleClick = (rowIndex: number, colIndex: number) => {
    const gc = effLayout.all[colIndex];
    if (!gc) return;
    if (openConfigured(rowIndex, colIndex, gc)) return;
    if (gc.kind === "text" || gc.kind === "issues") props.onOpenEditor(rowIndex, gc);
    else if (viewOnly(gc) || gc.kind === "generated") props.onOpenCell(rowIndex, gc, "view");
    else if (gc.kind === "string" || gc.kind === "number") setEditing({ row: rowIndex, cellId: gc.cellId });
    else if (gc.kind === "key") {
      const row = rows.getRow(rowIndex);
      if (row) props.onRenameKey?.(row);
    } else if (gc.kind === "review") {
      // 投稿できない人にも開く（これまでの投稿を読める。投稿のボタンは、パネルが理由つきで無効にする）。
      const row = rows.getRow(rowIndex);
      if (row) props.onOpenReview(row, gc);
    } else if (gc.kind === "enum") {
      // 選べない人のセルは、ボタンが無効なので何も起きない。独自描画のセルには、このボタンがない。
      cellElement(rowIndex, colIndex)?.querySelector<HTMLElement>("button[data-cell-primary][aria-haspopup='listbox'][aria-expanded='false']")?.click();
    } else toggleExpand(rowIndex, colIndex, false);
  };

  const handlers: CellHandlers = useMemo(
    () => ({
      onEnumChoose: props.onEnumChoose,
      onReviewChoose: props.onReviewChoose,
      onCommitMeta: (row: RowInfo, gc: GridColumn, value: unknown) => {
        setEditing(null);
        props.onCommitMeta(row, gc, value);
        requestAnimationFrame(() => scrollRef.current?.focus({ preventScroll: true }));
      },
      onGenerate: props.onGenerate,
      onRunAction: props.onRunAction,
      ...(props.setCellValue ? { setCellValue: props.setCellValue } : {}),
      onCancelEdit: () => {
        setEditing(null);
        requestAnimationFrame(() => scrollRef.current?.focus({ preventScroll: true }));
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [props.onEnumChoose, props.onReviewChoose, props.onCommitMeta, props.onGenerate, props.onRunAction, props.setCellValue],
  );

  const actionsByCell = useMemo(() => {
    const map = new Map<string, ActionInfo[]>();
    for (const gc of effLayout.all) if (gc.kind === "actions") map.set(gc.cellId, actionsForColumn(info, gc));
    return map;
  }, [effLayout.all, info]);

  // 列の幅をドラッグで変える
  const startResize = (e: React.MouseEvent, gc: GridColumn) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = gc.width;
    let w = startW;
    const move = (ev: MouseEvent) => {
      w = Math.max(MIN_COL_WIDTH, Math.round(startW + ev.clientX - startX));
      setDragWidth({ cellId: gc.cellId, width: w });
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      setDragWidth(null);
      if (w !== startW) props.onResize(gc.cellId, w);
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };

  /** 列の幅をキーで変える: ←→ で 16px（Shift で 4px）、Home で既定の幅。 */
  const onResizeKey = (e: React.KeyboardEvent, gc: GridColumn) => {
    let next: number | undefined;
    const step = e.shiftKey ? 4 : 16;
    if (e.key === "ArrowLeft") next = gc.width - step;
    else if (e.key === "ArrowRight") next = gc.width + step;
    else if (e.key === "Home") next = defaultWidth(gc.kind);
    if (next === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    props.onResize(gc.cellId, Math.max(MIN_COL_WIDTH, Math.min(MAX_COL_WIDTH, next)));
  };

  const frozenCount = effLayout.frozen.length;
  const firstVCol = vCols[0];
  const spacer = firstVCol ? firstVCol.start - scrollStart : 0;
  const totalW = GUTTER_WIDTH + effLayout.totalWidth;

  /**
   * 境目の左側（前の列の右端）にも置く、幅の取っ手。見出しのセルは中身を切り取るので、取っ手をセルの外にはみ出させられない。
   * 境目の両側のセルに置いて、境目をまたいだ範囲のどこでもつかめるようにする。キーでの操作は、列の見出しの右端の取っ手が受ける。
   */
  const prevResizeHandle = (prev: GridColumn | undefined) =>
    prev ? <span className="g-resize g-resize-prev" aria-hidden="true" data-resize={prev.cellId} onMouseDown={(e) => startResize(e, prev)} /> : null;

  const renderHeaderCell = (gc: GridColumn, colIndex: number, frozenLeft?: number) => {
    const label = gc.col.label ?? (gc.kind === "text" ? "本文" : gc.kind === "key" ? "キー" : columnLabel(gc.col));
    const sorted = props.sort?.cellId === gc.cellId ? props.sort.dir : undefined;
    return (
      <div
        key={gc.cellId}
        role="columnheader"
        className={`g-hcell${frozenLeft !== undefined ? " frozen" : ""}${colIndex === frozenCount - 1 ? " frozen-last" : ""}${selection.col === colIndex ? " col-active" : ""}`}
        style={{ width: gc.width, ...(frozenLeft !== undefined ? { left: frozenLeft } : {}) }}
        title={`${label}（${gc.cellId}）`}
        aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : "none"}
      >
        {props.onSort && gc.kind !== "actions" && gc.kind !== "issues" ? (
          <button
            type="button"
            className="g-hlabel g-hsort"
            aria-label={`${label} で並べ替え（いまは${sorted === "asc" ? "昇順" : sorted === "desc" ? "降順" : "リソースの中の順"}）`}
            onClick={(e) => {
              e.stopPropagation();
              props.onSort!(gc);
            }}
          >
            {label}
            {sorted && <span aria-hidden="true">{sorted === "asc" ? " ▲" : " ▼"}</span>}
          </button>
        ) : (
          <span className="g-hlabel">{label}</span>
        )}
        {props.columnActions && props.onColumnAction && (
          <ColumnMenu gc={gc} label={label} actions={props.columnActions(gc)} onRun={props.onColumnAction} disabledReason={canRun(info).reason} />
        )}
        {prevResizeHandle(effLayout.all[colIndex - 1])}
        <span
          className="g-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label={`${label} の幅（ドラッグ、または左右の矢印キーで変える）`}
          title="ドラッグで列の幅を変える"
          data-resize={gc.cellId}
          aria-valuenow={gc.width}
          aria-valuemin={MIN_COL_WIDTH}
          aria-valuemax={MAX_COL_WIDTH}
          aria-valuetext={`${gc.width} ピクセル`}
          tabIndex={0}
          onMouseDown={(e) => startResize(e, gc)}
          onKeyDown={(e) => onResizeKey(e, gc)}
        />
      </div>
    );
  };

  // 言語の見出し（上の段）の境目でも、幅を変えられる。変わるのは、境目の左にあるグループの最後の列。
  // 列が 1 つだけの言語では、目に入る境目がこの段なので、ここに取っ手がないと、幅を変えられないように見える。
  const renderGroupHeader = (g: GridLayout["groups"][number], style: React.CSSProperties, frozen: boolean, last: boolean) => {
    const order = effLayout.groups;
    const prevGroup = order[order.indexOf(g) - 1];
    const lastCol = g.columns[g.columns.length - 1];
    return (
    <div key={g.id} className={`g-group${frozen ? " frozen" : ""}${last ? " frozen-last" : ""}${g.kind === "common" ? " common" : ""}`} style={style}>
      {prevResizeHandle(prevGroup?.columns[prevGroup.columns.length - 1])}
      {lastCol && <span className="g-resize" aria-hidden="true" title="ドラッグで列の幅を変える" data-resize={lastCol.cellId} onMouseDown={(e) => startResize(e, lastCol)} />}
      <span className="g-group-label" title={g.language ? `${g.label}（${g.language.id}）` : g.label}>
        {g.label}
        {g.language && <span className="g-group-id">{g.language.id}</span>}
        {g.language?.editable === false && <span className="badge">読取専用</span>}
      </span>
      {g.language && (
        <span className="g-group-tools">
          <button
            type="button"
            className={`icon-btn small${g.pinned ? " on" : ""}${g.pinSuspended ? " suspended" : ""}${g.part === "rest" ? " partial" : ""}`}
            aria-pressed={g.pinned || g.pinSuspended === true}
            aria-label={
              g.part === "rest" ? `${g.label} の全部の列を固定` : g.pinned || g.pinSuspended ? `${g.label} の固定を外す` : `${g.label} を左に固定`
            }
            title={
              g.part === "rest"
                ? "一部の列だけ固定しています。押すとこの言語の全部の列を固定します"
                : g.pinSuspended
                  ? "固定（表の幅が足りないため一時的に解除中）。押すと固定を外します"
                  : g.pinned
                    ? "固定を外す"
                    : "左に固定"
            }
            onClick={() => props.onTogglePin(g.language!.id, g.part)}
          >
            📌
          </button>
          <button
            type="button"
            className="icon-btn small"
            aria-label={`${g.label} を隠す`}
            title="この言語を隠す"
            onClick={() => props.onHideLanguage(g.language!.id)}
          >
            ×
          </button>
        </span>
      )}
    </div>
    );
  };

  // 固定側のグループ見出し
  const frozenGroups = effLayout.groups.filter((g) => g.pinned);
  const scrollGroups = effLayout.groups.filter((g) => !g.pinned);
  let fx = GUTTER_WIDTH;
  const frozenGroupEls = frozenGroups.map((g, i) => {
    const el = renderGroupHeader(g, { width: g.width, left: fx }, true, i === frozenGroups.length - 1);
    fx += g.width;
    return el;
  });
  let sx = 0;
  const scrollGroupEls = scrollGroups.map((g) => {
    const el = renderGroupHeader(g, { width: g.width, left: sx, position: "absolute", top: 0 }, false, false);
    sx += g.width;
    return el;
  });

  const activeCellId = `gc-${selection.row}-${selection.col}`;

  return (
    <div
      ref={scrollRef}
      className="grid-scroll"
      role="grid"
      aria-label="エントリの表"
      aria-rowcount={rows.total + 2}
      aria-colcount={effLayout.all.length + 1}
      aria-multiselectable="true"
      aria-activedescendant={rows.getRow(selection.row) ? activeCellId : undefined}
      tabIndex={0}
      onKeyDown={onKeyDown}
      data-density={density}
      style={{ ["--row-h" as string]: `${rowH}px`, ["--lines" as string]: allLines ? 1 : density }}
    >
      <div className="grid-inner" style={{ width: totalW, height: rowVirtualizer.getTotalSize() }}>
        <div className="g-header" role="rowgroup" style={{ width: totalW }}>
          <div className="g-header-row groups" role="row" style={{ height: GROUP_HEADER_H }}>
            <div className="g-gutter frozen corner" style={{ left: 0 }} />
            {frozenGroupEls}
            <div className="g-group-track" style={{ width: effLayout.totalWidth - effLayout.frozenWidth }}>
              {scrollGroupEls}
            </div>
          </div>
          <div className="g-header-row" role="row" style={{ height: COLUMN_HEADER_H }}>
            <div className="g-gutter frozen corner" style={{ left: 0 }} role="columnheader" aria-label="行番号">
              #
            </div>
            {effLayout.frozen.map((gc, i) => renderHeaderCell(gc, i, frozenLefts[i]))}
            {spacer > 0 && <div className="g-spacer" style={{ width: spacer }} />}
            {vCols.map((vc) => {
              const gc = effLayout.scrolling[vc.index];
              return gc ? renderHeaderCell(gc, frozenCount + vc.index) : null;
            })}
          </div>
        </div>
        {rows.total === 0 && rows.loaded && <div className="grid-empty">{props.emptyMessage ?? "表示する行がありません"}</div>}
        {vRows.map((vr) => {
          const row = rows.getRow(vr.index);
          const inSel = isRowSelected(selection, vr.index);
          const isExpanded = !allLines && row !== undefined && expanded.has(row.key);
          // 中身に合わせた高さの行（全行表示と、広げた行）。
          const auto = allLines || isExpanded;
          return (
            <div
              key={vr.key}
              ref={rowVirtualizer.measureElement}
              data-index={vr.index}
              className={`g-row${auto ? " auto" : ""}${inSel ? " row-selected" : ""}${vr.index % 2 ? " odd" : ""}`}
              role="row"
              aria-rowindex={vr.index + 3}
              aria-selected={inSel}
              data-row={vr.index}
              {...(isExpanded ? { "data-expanded": "" } : {})}
              style={{ top: vr.start, ...(auto ? { minHeight: rowH } : { height: rowH }), width: totalW }}
            >
              <div
                className="g-gutter frozen"
                style={{ left: 0 }}
                role="rowheader"
                {...(allLines ? {} : { title: isExpanded ? "ダブルクリックで、この行を元の高さに戻す" : "ダブルクリックで、この行を広げて、中身をすべて表示する" })}
                onMouseDown={(e) => onCellMouseDown(e, vr.index, selection.col)}
                onDoubleClick={() => toggleExpand(vr.index, undefined, true)}
                onContextMenu={(e) => onCellContextMenu(e, vr.index, selection.col, true)}
              >
                {vr.index + 1}
              </div>
              {row ? (
                <>
                  {effLayout.frozen.map((gc, i) =>
                    renderCell(row, vr.index, gc, i, frozenLefts[i]),
                  )}
                  {spacer > 0 && <div className="g-spacer" style={{ width: spacer }} />}
                  {vCols.map((vc) => {
                    const gc = effLayout.scrolling[vc.index];
                    return gc ? renderCell(row, vr.index, gc, frozenCount + vc.index) : null;
                  })}
                </>
              ) : (
                <div className="g-loading" style={{ left: GUTTER_WIDTH }}>
                  読み込み中…
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );

  function renderCell(row: RowInfo, rowIndex: number, gc: GridColumn, colIndex: number, frozenLeft?: number) {
    const active = selection.row === rowIndex && selection.col === colIndex;
    const selected = active || isCellSelected(selection, rowIndex, colIndex);
    const isEditing = editing !== null && editing.row === rowIndex && editing.cellId === gc.cellId;
    const cell = row.cells[gc.cellId];
    const cls = [
      "g-cell",
      `k-${gc.kind}`,
      frozenLeft !== undefined ? "frozen" : "",
      colIndex === frozenCount - 1 ? "frozen-last" : "",
      active ? "active" : "",
      selected ? "selected" : "",
      cell?.draft ? "unsaved" : "",
      gc.language && info.languages.find((l) => l.id === gc.language)?.editable === false ? "readonly-lang" : "",
    ]
      .filter(Boolean)
      .join(" ");
    const lang = gc.language ? info.languages.find((l) => l.id === gc.language) : undefined;
    // 編集できない列のセルには理由を、ほかの人が編集中の本文にはその人の名前をツールチップで出す
    const editableKind = gc.kind === "string" || gc.kind === "number" || gc.kind === "enum" || gc.kind === "boolean" || gc.kind === "review" || gc.kind === "text";
    const denied = editableKind ? canEditCell(info, gc) : { ok: true as const, reason: undefined };
    const other = gc.kind === "text" ? draftByOther(cell, info.user.name) : undefined;
    const tip = other ? `${other}さんが編集中` : !denied.ok && gc.kind !== "enum" && gc.kind !== "review" ? denied.reason : undefined;
    return (
      <div
        {...(tip ? { title: tip } : {})}
        key={gc.cellId}
        id={active ? activeCellId : undefined}
        role="gridcell"
        aria-selected={selected}
        aria-colindex={colIndex + 2}
        data-col={colIndex}
        className={cls}
        style={{ width: gc.width, ...(frozenLeft !== undefined ? { left: frozenLeft } : {}) }}
        {...(lang?.hint?.dir ? { dir: lang.hint.dir } : {})}
        {...(lang?.hint?.lang ? { lang: lang.hint.lang } : {})}
        onMouseDown={(e) => onCellMouseDown(e, rowIndex, colIndex)}
        onDoubleClick={() => onCellDoubleClick(rowIndex, colIndex)}
        onContextMenu={(e) => onCellContextMenu(e, rowIndex, colIndex, false)}
      >
        <CellContent info={info} row={row} gc={gc} editing={isEditing} handlers={handlers} actions={actionsByCell.get(gc.cellId) ?? EMPTY} {...(props.resourceId ? { resourceId: props.resourceId } : {})} />
      </div>
    );
  }
});

const EMPTY: ActionInfo[] = [];

/** 列見出しのメニュー（target: "column" のアクション）。アクションがない列には出さない。 */
function ColumnMenu({
  gc,
  label,
  actions,
  onRun,
  disabledReason,
}: {
  gc: GridColumn;
  label: string;
  actions: ActionInfo[];
  onRun(gc: GridColumn, a: ActionInfo): void;
  disabledReason?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!menu.current?.contains(e.target as Node) && !btn.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", onDown, true);
    menu.current?.querySelector<HTMLElement>("button")?.focus();
    return () => window.removeEventListener("mousedown", onDown, true);
  }, [open]);
  if (actions.length === 0) return null;
  return (
    <>
      <button
        ref={btn}
        type="button"
        className="icon-btn small col-menu-btn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`${label} の列のアクション`}
        title="列のアクション"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={() => {
          const r = btn.current!.getBoundingClientRect();
          setPos({ left: Math.min(r.left, window.innerWidth - 220), top: r.bottom + 2 });
          setOpen((o) => !o);
        }}
      >
        ⋮
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            ref={menu}
            className="menu"
            role="menu"
            aria-label={`${label} の列のアクション`}
            style={{ left: pos.left, top: pos.top }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setOpen(false);
                btn.current?.focus();
              }
            }}
          >
            {actions.map((a) => (
              <button
                key={a.id}
                type="button"
                role="menuitem"
                className="menu-item"
                disabled={disabledReason !== undefined}
                title={disabledReason}
                onClick={() => {
                  setOpen(false);
                  onRun(gc, a);
                }}
              >
                {a.icon && [...a.icon].length <= 2 ? `${a.icon} ` : ""}
                {a.label}
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}
