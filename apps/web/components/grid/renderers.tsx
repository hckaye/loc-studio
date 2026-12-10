"use client";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Tip } from "@/components/Tip";

/*
 * プラグインの独自描画（CellRenderer）。ブラウザ用の ES モジュールを実行時に読み込み、セルの要素に描かせる。
 * - モジュールはハッシュごとに 1 回だけ読む（URL に h を付け、サーバーは長くキャッシュさせる）。
 * - import はバンドラーに書き換えさせない（ビルドに含めず、プラグインを置くだけで動くように）。
 * - 読み込みや描画の失敗はそのセルの中に閉じ込める（値と失敗の印を出し、表やほかのセルは壊さない）。
 * - 仮想化でセルはしょっちゅう作り直されるので、描画のたびと消えるときに後片付けの関数を必ず呼ぶ。
 */

export interface RenderContext {
  value: unknown;
  error?: string;
  /** 値を記法で分けたトークン（値が空でない文字列のとき）。 */
  tokens?: RenderToken[];
  column: { id: string; label?: string; type?: unknown; options?: Record<string, unknown> };
  language?: { id: string; label: string };
  entryKey: string;
  resourceId: string;
  theme: "light" | "dark";
  readOnly: boolean;
  setValue?(value: unknown): Promise<void>;
  /** どこに描くか。cell: 表のセル。dialog: セルを開いた画面。 */
  surface: "cell" | "dialog";
  /** 同じ行のほかの値（surface が "dialog" のときだけ）。cell は、値に添えた情報（トークン、検証の指摘、生成列の状態、説明）ごと読む。 */
  row?: { get(columnId: string, language?: string): unknown; cell(columnId: string, language?: string): RenderRowCell | undefined };
}

/** 同じ行のセルを読んだ結果（SDK の RenderRowCell と同じ形）。 */
export interface RenderRowCell {
  value: unknown;
  tokens?: RenderToken[];
  issues?: { validatorId: string; code: string; message: string; severity: "error" | "warning" | "info"; range?: { start: number; end: number } }[];
  generated?: "fresh" | "stale" | "missing";
  comment?: string;
  error?: string;
}

/** 記法のトークン（SDK の TextToken と同じ形）。 */
export interface RenderToken {
  kind: "text" | "variable" | "tag" | "control";
  value: string;
  range: { start: number; end: number };
  term?: { resourceId?: string; source?: string; key: string };
}

/** トークンの並びが変わったかを見分けるための、短い印（種類と、用語の印の有無）。値が同じでも、用語集が変わると変わる。 */
const tokenKey = (tokens: RenderToken[] | undefined): string => (tokens ? tokens.map((t) => (t.term ? `T${t.term.key}` : t.kind[0])).join(",") : "");

export interface RendererModule {
  render(element: HTMLElement, ctx: RenderContext): void | (() => void);
}

export type RendererLoader = (id: string, hash: string) => Promise<RendererModule>;

/** ツールバーの部品（ToolbarItem）のモジュール。 */
export interface ToolbarModule {
  render(element: HTMLElement, ctx: Record<string, unknown>): void | (() => void);
}

export type ToolbarLoader = (id: string, hash: string) => Promise<ToolbarModule>;

const cache = new Map<string, Promise<{ render: unknown }>>();

/** /api/renderer/<id>?project=…&h=<hash>（ツールバーの部品は kind=toolbar を付ける）を動的 import する。 */
function loadModule(project: string, kind: "renderer" | "toolbar", id: string, hash: string): Promise<{ render: unknown }> {
  const what = kind === "toolbar" ? "ツールバーの部品" : "独自描画";
  const url = `/api/renderer/${encodeURIComponent(id)}?project=${encodeURIComponent(project)}&h=${encodeURIComponent(hash)}${kind === "toolbar" ? "&kind=toolbar" : ""}`;
  let p = cache.get(url);
  if (!p) {
    p = (import(/* webpackIgnore: true */ /* turbopackIgnore: true */ /* @vite-ignore */ url) as Promise<{ default?: unknown }>).then((m) => {
      const mod = m.default as { render?: unknown } | undefined;
      if (!mod || typeof mod.render !== "function") throw new Error(`${what} "${id}" のモジュールに render がありません（default export を確認してください）`);
      return mod as { render: unknown };
    });
    cache.set(url, p);
    // 失敗したら次に描くときにやり直せるようにする
    p.catch(() => cache.delete(url));
  }
  return p;
}

/** 既定の読み込み（独自描画）。 */
export function defaultRendererLoader(project: string): RendererLoader {
  return (id, hash) => loadModule(project, "renderer", id, hash) as Promise<RendererModule>;
}

/** 既定の読み込み（ツールバーの部品）。 */
export function defaultToolbarLoader(project: string): ToolbarLoader {
  return (id, hash) => loadModule(project, "toolbar", id, hash) as Promise<ToolbarModule>;
}

interface RendererEnv {
  loader: RendererLoader;
  /** id → ハッシュ（info.renderers）。 */
  hashes: Map<string, string>;
  /** ツールバーの部品の読み込み。 */
  toolbarLoader?: ToolbarLoader;
}

const RendererContext = createContext<RendererEnv | null>(null);

export function RendererProvider({
  loader,
  toolbarLoader,
  renderers,
  children,
}: {
  loader: RendererLoader;
  toolbarLoader?: ToolbarLoader;
  renderers: { id: string; hash: string }[];
  children: ReactNode;
}) {
  const hashes = new Map(renderers.map((r) => [r.id, r.hash] as const));
  return <RendererContext.Provider value={{ loader, hashes, ...(toolbarLoader ? { toolbarLoader } : {}) }}>{children}</RendererContext.Provider>;
}

export function useRendererEnv(): RendererEnv | null {
  return useContext(RendererContext);
}

function currentTheme(): "light" | "dark" {
  return typeof document !== "undefined" && document.documentElement.dataset["theme"] === "dark" ? "dark" : "light";
}

function stableKey(v: unknown): string {
  try {
    return JSON.stringify(v) ?? "undefined";
  } catch {
    return String(v);
  }
}

/** 独自描画のセル。失敗したら fallback（ふつうの値の表示）と失敗の印を出す。 */
export function RenderedCell({ rendererId, ctx, fallback, className }: { rendererId: string; ctx: Omit<RenderContext, "theme">; fallback: ReactNode; className?: string }) {
  const env = useRendererEnv();
  const ref = useRef<HTMLSpanElement>(null);
  const cleanupRef = useRef<(() => void) | undefined>(undefined);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;
  const [failure, setFailure] = useState<string | null>(null);
  const hash = env?.hashes.get(rendererId);
  const key = `${stableKey(ctx.value)}|${ctx.error ?? ""}|${ctx.readOnly}|${ctx.entryKey}|${ctx.language?.id ?? ""}|${ctx.surface}|${tokenKey(ctx.tokens)}`;

  const runCleanup = () => {
    const c = cleanupRef.current;
    cleanupRef.current = undefined;
    if (c) {
      try {
        c();
      } catch (err) {
        console.error(`独自描画 "${rendererId}" の後片付けで失敗しました`, err);
      }
    }
  };

  useEffect(() => {
    if (!env || hash === undefined) {
      setFailure(`独自描画 "${rendererId}" は未登録です`);
      return;
    }
    let alive = true;
    setFailure(null);
    env
      .loader(rendererId, hash)
      .then((mod) => {
        if (!alive || !ref.current) return;
        runCleanup();
        const el = ref.current;
        el.replaceChildren();
        try {
          const c = mod.render(el, { ...ctxRef.current, theme: currentTheme() });
          if (typeof c === "function") cleanupRef.current = c;
        } catch (err) {
          el.replaceChildren();
          setFailure(`描画に失敗しました: ${err instanceof Error ? err.message : String(err)}`);
        }
      })
      .catch((err: unknown) => {
        if (alive) setFailure(`読み込みに失敗しました: ${err instanceof Error ? err.message : String(err)}`);
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [env, hash, rendererId, key]);

  // セルが消えるときの後片付け
  useEffect(() => () => runCleanup(), []); // eslint-disable-line react-hooks/exhaustive-deps

  if (failure) {
    return (
      <>
        {fallback}
        <span className="marks">
          <Tip className="mark mark-error" content={failure} label={`独自描画エラー: ${failure}`}>
            !
          </Tip>
        </span>
      </>
    );
  }
  return <span ref={ref} className={className ?? "rendered-cell"} data-renderer={rendererId} />;
}
