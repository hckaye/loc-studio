"use client";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/*
 * カーソルを合わせたら、すぐに出る説明（検証の指摘、計算の失敗など）。
 * ブラウザの title は、出るまでに時間がかかるので、すぐに読ませたい説明には、これを使う。
 * 表のセルは中身を切り取るので、説明は、ページの上（document.body）に、画面の座標で置く。
 * カーソルが離れたとき、スクロールしたとき、どこかを押したときに消す。
 */

/** 説明を置く位置。印の下に置き、下に収まらなければ上に、右にはみ出すなら左に寄せる。 */
export function tipPosition(
  anchor: { left: number; top: number; bottom: number },
  size: { width: number; height: number },
  viewport: { width: number; height: number },
): { left: number; top: number } {
  const GAP = 4;
  const EDGE = 8;
  const below = anchor.bottom + GAP;
  const top = below + size.height + EDGE <= viewport.height ? below : Math.max(EDGE, anchor.top - GAP - size.height);
  const left = Math.max(EDGE, Math.min(anchor.left, viewport.width - size.width - EDGE));
  return { left, top };
}

export function Tip({ content, className, label, children }: { content: ReactNode; className?: string; label?: string; children: ReactNode }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);

  // 出した説明の大きさを測ってから、画面に収まる位置に置く（測るまでは、見えない状態で描く）。
  useLayoutEffect(() => {
    if (!open || !anchor.current || !tip.current) return;
    const a = anchor.current.getBoundingClientRect();
    const t = tip.current.getBoundingClientRect();
    setPos(tipPosition({ left: a.left, top: a.top, bottom: a.bottom }, { width: t.width, height: t.height }, { width: window.innerWidth, height: window.innerHeight }));
  }, [open, content]);

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener("scroll", close, true);
    window.addEventListener("mousedown", close, true);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("mousedown", close, true);
    };
  }, [open]);

  return (
    <span
      ref={anchor}
      {...(className ? { className } : {})}
      {...(label ? { "aria-label": label } : {})}
      data-tip=""
      onMouseEnter={() => {
        setPos(null);
        setOpen(true);
      }}
      onMouseLeave={() => setOpen(false)}
    >
      {children}
      {open &&
        createPortal(
          <div ref={tip} className="tip" role="tooltip" style={pos ? { left: pos.left, top: pos.top } : { left: 0, top: 0, visibility: "hidden" }}>
            {content}
          </div>,
          document.body,
        )}
    </span>
  );
}
