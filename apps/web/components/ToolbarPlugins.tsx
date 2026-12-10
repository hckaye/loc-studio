"use client";
import { useEffect, useRef, useState } from "react";
import type { SummaryDef } from "@loc-studio/sdk";
import type { ToolbarItemInfo } from "@loc-studio/server";
import { Tip } from "@/components/Tip";
import { useRendererEnv } from "@/components/grid/renderers";

/*
 * プラグインのモジュールで描く、ツールバーの部品（ToolbarItem の module）。部品のブラウザ用モジュールを実行時に読み込み、ツールバーの中の要素に描かせる。
 * どのまとまりの、どの位置に出すかは、ツールバー（Toolbar.tsx）が、設定の toolbar の並びで決める。
 * - 読み込みと、失敗をその部品の中に閉じ込める決まりは、独自描画（grid/renderers.tsx）と同じ。
 * - 部品には、いまの状態（開いているリソース、表示中の言語、画面、条件式）と、画面を動かす窓口（条件式を入れ替える、集計を開く、
 *   リソース全体のアクションを実行する）だけを渡す。API やほかの画面の状態には触らせない。
 */

/** 部品に渡す、いまの状態と窓口（SDK の ToolbarItemContext から、options と theme を除いたもの）。 */
export interface ToolbarPluginState {
  resourceId: string | undefined;
  /** 表示中の言語（ID と表示名）。 */
  languages: { id: string; label: string }[];
  view: "grid" | "search" | "summary";
  where: string;
  setWhere(where: string): void;
  openSummary(summary: SummaryDef): void;
  runAction(actionId: string): void;
}

export interface ToolbarPluginModule {
  render(element: HTMLElement, ctx: Record<string, unknown>): void | (() => void);
}

function currentTheme(): "light" | "dark" {
  return typeof document !== "undefined" && document.documentElement.dataset["theme"] === "dark" ? "dark" : "light";
}

export function ToolbarPluginItem({ item, state }: { item: ToolbarItemInfo; state: ToolbarPluginState }) {
  const env = useRendererEnv();
  const ref = useRef<HTMLSpanElement>(null);
  const cleanupRef = useRef<(() => void) | undefined>(undefined);
  const stateRef = useRef(state);
  stateRef.current = state;
  const [failure, setFailure] = useState<string | null>(null);
  // 描き直すのは、部品に見せている値が変わったときだけ（窓口の関数は、いつも最新のものを呼ぶ）。
  const key = JSON.stringify([state.resourceId ?? null, state.languages, state.view, state.where, item.options]);

  const runCleanup = () => {
    const c = cleanupRef.current;
    cleanupRef.current = undefined;
    if (c) {
      try {
        c();
      } catch (err) {
        console.error(`ツールバーの部品 "${item.id}" の後片付けで失敗しました`, err);
      }
    }
  };

  useEffect(() => {
    if (!env?.toolbarLoader) {
      setFailure("ツールバーの部品を読み込めません");
      return;
    }
    let alive = true;
    setFailure(null);
    env
      .toolbarLoader(item.id, item.hash ?? "")
      .then((mod) => {
        if (!alive || !ref.current) return;
        runCleanup();
        const el = ref.current;
        el.replaceChildren();
        const s = stateRef.current;
        try {
          const c = mod.render(el, {
            options: item.options,
            ...(s.resourceId !== undefined ? { resourceId: s.resourceId } : {}),
            languages: s.languages.map((l) => ({ id: l.id, label: l.label })),
            view: s.view,
            where: s.where,
            theme: currentTheme(),
            setWhere: (where: unknown) => stateRef.current.setWhere(typeof where === "string" ? where : ""),
            openSummary: (summary: unknown) => stateRef.current.openSummary((summary ?? {}) as SummaryDef),
            runAction: (actionId: unknown) => stateRef.current.runAction(String(actionId)),
          });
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
  }, [env, item.id, item.hash, key]);

  // 部品が消えるときの後片付け
  useEffect(() => () => runCleanup(), []); // eslint-disable-line react-hooks/exhaustive-deps

  if (failure) {
    const message = `ツールバーの部品「${item.label}」（${item.id}、プラグイン ${item.pluginName}）: ${failure}`;
    return (
      <Tip className="mark mark-error" content={message} label={message}>
        ! {item.label}
      </Tip>
    );
  }
  return <span ref={ref} className="toolbar-plugin-item" data-toolbar-item={item.id} />;
}
