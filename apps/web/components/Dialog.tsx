"use client";
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { dialogSizeOf, dialogSizeStyle, dragSize, memoryDialogSizeStore, type DialogEdge, type DialogSize, type DialogSizeStore } from "@/lib/client/dialog-size";

/*
 * モーダルのダイアログ。role="dialog"、フォーカスを中に閉じ込める、Esc で閉じる。
 * 左右と下の端、下の角をドラッグすると、大きさを変えられる（端のダブルクリックで、元の大きさに戻す）。
 * 変えた大きさは、ダイアログの種類（sizeKey）ごとに覚える。出す大きさは、いつも窓に収まる範囲にする。
 */

/** ダイアログの大きさを覚える場所（画面の状態）。渡されていなければ、ページを開いているあいだだけ覚える。 */
const DialogSizeContext = createContext<DialogSizeStore | null>(null);
export const DialogSizeProvider = DialogSizeContext.Provider;
const fallbackSizes = memoryDialogSizeStore();

const EDGES: readonly DialogEdge[] = ["e", "w", "s", "se", "sw"];

/** 開いているダイアログの順（いちばん上だけが Esc を受ける）。 */
const dialogStack: symbol[] = [];

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export interface DialogProps {
  title: ReactNode;
  onClose(): void;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
  /** Esc を受けたときの処理（既定は onClose）。編集中の確認などに使う。 */
  onEscape?(): void;
  initialFocus?: string;
  headerExtra?: ReactNode;
  ariaLabel?: string;
  /** 大きさを覚える名前（ダイアログの種類ごと）。省略すると、className。 */
  sizeKey?: string;
}

export function Dialog({ title, onClose, children, footer, className, onEscape, initialFocus, headerExtra, ariaLabel, sizeKey }: DialogProps) {
  const ref = useRef<HTMLDivElement>(null);
  // ---- 大きさ（端のドラッグで変える）
  const sizes = useContext(DialogSizeContext) ?? fallbackSizes;
  const key = sizeKey ?? className ?? "dialog";
  const [size, setSize] = useState<DialogSize | undefined>(() => dialogSizeOf(sizes.get(key)));
  const [resizing, setResizing] = useState<DialogEdge | null>(null);
  const sizeRef = useRef(size);
  sizeRef.current = size;
  const stopResize = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => stopResize.current?.(), []);
  const startResize = (e: React.MouseEvent, edge: DialogEdge) => {
    const el = ref.current;
    const backdrop = el?.parentElement;
    if (e.button !== 0 || !el || !backdrop) return;
    e.preventDefault();
    e.stopPropagation();
    const r = el.getBoundingClientRect();
    const rect = { left: r.left, top: r.top, width: r.width, height: r.height };
    // 置ける場所: 背景（窓の全体）から、まわりの余白を引いた大きさ。
    const style = window.getComputedStyle(backdrop);
    const pad = (v: string): number => Number.parseFloat(v) || 0;
    const available = {
      width: backdrop.clientWidth - pad(style.paddingLeft) - pad(style.paddingRight),
      height: backdrop.clientHeight - pad(style.paddingTop) - pad(style.paddingBottom),
    };
    const start = { x: e.clientX, y: e.clientY };
    const base = sizeRef.current;
    // いちばん新しい大きさは、ここで持つ（離したときに、まだ描き直していない最後の動きの分も、覚えるため）。
    let latest = base;
    const onMove = (ev: MouseEvent) => {
      latest = { ...base, ...dragSize({ edge, start, pointer: { x: ev.clientX, y: ev.clientY }, rect, available }) };
      setSize(latest);
    };
    const stop = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      stopResize.current = undefined;
      setResizing(null);
    };
    const onUp = () => {
      stop();
      // 動かさずに離したとき（押しただけ）は、覚えない。
      if (latest !== base) sizes.set(key, latest);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    stopResize.current = stop;
    setResizing(edge);
  };
  const resetSize = () => {
    setSize(undefined);
    sizes.set(key, undefined);
  };
  const titleId = useId();
  const escRef = useRef(onEscape ?? onClose);
  escRef.current = onEscape ?? onClose;

  // フォーカスがダイアログの外（通知など）にあっても、いちばん上のダイアログは Esc で閉じる
  useEffect(() => {
    const id = Symbol("dialog");
    dialogStack.push(id);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      if (dialogStack[dialogStack.length - 1] !== id) return;
      if (ref.current?.contains(e.target as Node)) return; // 中のキーは onKeyDown が扱う
      e.preventDefault();
      escRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      const i = dialogStack.indexOf(id);
      if (i >= 0) dialogStack.splice(i, 1);
    };
  }, []);

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = ref.current;
    if (el) {
      const target = (initialFocus ? el.querySelector<HTMLElement>(initialFocus) : null) ?? el.querySelector<HTMLElement>(FOCUSABLE) ?? el;
      target.focus();
    }
    return () => {
      // 開く前の場所にフォーカスを戻す
      if (prev && document.contains(prev)) prev.focus();
    };
    // 開いたときだけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape" && !e.nativeEvent.isComposing) {
      e.stopPropagation();
      e.preventDefault();
      escRef.current();
      return;
    }
    if (e.key === "Tab" && ref.current) {
      const items = Array.from(ref.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((n) => n.offsetParent !== null || n === document.activeElement);
      if (items.length === 0) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  };

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && escRef.current()}>
      <div
        ref={ref}
        className={`dialog ${className ?? ""}${resizing ? " resizing" : ""}`}
        style={dialogSizeStyle(size)}
        {...(size ? { "data-resized": "" } : {})}
        role="dialog"
        aria-modal="true"
        {...(ariaLabel ? { "aria-label": ariaLabel } : { "aria-labelledby": titleId })}
        tabIndex={-1}
        onKeyDown={onKeyDown}
      >
        <div className="dialog-header">
          <h2 id={titleId} className="dialog-title">
            {title}
          </h2>
          {headerExtra}
          <button type="button" className="icon-btn" aria-label="閉じる" onClick={() => escRef.current()}>
            ×
          </button>
        </div>
        <div className="dialog-body">{children}</div>
        {footer && <div className="dialog-footer">{footer}</div>}
        {EDGES.map((edge) => (
          <div
            key={edge}
            className={`dialog-resize dialog-resize-${edge}${resizing === edge ? " active" : ""}`}
            data-resize={edge}
            aria-hidden="true"
            title="ドラッグで、大きさを変える。ダブルクリックで、元の大きさに戻す"
            onMouseDown={(e) => startResize(e, edge)}
            onDoubleClick={resetSize}
          />
        ))}
      </div>
    </div>
  );
}
