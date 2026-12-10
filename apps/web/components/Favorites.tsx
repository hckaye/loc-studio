"use client";
import type { FavoriteItem } from "@/lib/client/ui-parts";

/*
 * お気に入りを、メニューのほかに出す場所: ツールバーのボタン（ショートカット）と、ツリーの上のパネル。
 * 並べるのは、プロジェクトの設定の favorites と、この PC に覚えたお気に入り（どちらも FavoriteItem の形）。
 * どれを出すかは、設定（toolbar: true）と、利用者がお気に入りに付けた印で決まる。
 */

/** 画面の種類を、名前の前に出す印（表は印なし）。 */
export const viewMark = (view: FavoriteItem["view"]): string => (view === "search" ? "🔎 " : view === "summary" ? "📊 " : "");

const titleOf = (item: FavoriteItem, active: boolean): string => {
  const what = item.view === "summary" ? "集計を表示" : item.view === "search" ? "プロジェクト全体の検索結果で開く" : "この条件で絞り込む";
  return `${item.description ?? what}${item.description ? `（${what}）` : ""}${active ? "。もう一度押すと解除" : ""}`;
};

export interface FavoriteButtonsProps {
  items: FavoriteItem[];
  /** いま効いているお気に入り（FavoriteItem.key）。 */
  active: ReadonlySet<string>;
  /** 押した。効いているものを押したら、解除する。 */
  onToggle(item: FavoriteItem): void;
}

/** ツールバーに出す、お気に入りのボタン。押すと当て、もう一度押すと解除する。 */
export function FavoriteShortcuts({ items, active, onToggle }: FavoriteButtonsProps) {
  return (
    <>
      {items.map((item) => {
        const on = active.has(item.key);
        return (
          <button key={item.key} type="button" className={`btn small toggle${on ? " on" : ""}`} aria-pressed={on} title={titleOf(item, on)} onClick={() => onToggle(item)}>
            {viewMark(item.view)}
            {item.label}
          </button>
        );
      })}
    </>
  );
}

/** ツリーの上に出す、お気に入りのパネル。プロジェクトのお気に入りと、この PC のお気に入りを、見出しを分けて並べる。 */
export function FavoritesPane({ items, active, onToggle, onHide }: FavoriteButtonsProps & { onHide(): void }) {
  const groups = [
    { caption: "プロジェクト", title: "プロジェクトの設定（favorites）で共有しているお気に入り", items: items.filter((i) => i.source === "project") },
    { caption: "この PC", title: "「★ お気に入り」から、この PC に保存したお気に入り", items: items.filter((i) => i.source === "local") },
  ].filter((g) => g.items.length > 0);
  return (
    <section className="favorites-pane" aria-label="お気に入り">
      <div className="favorites-pane-head">
        <strong>お気に入り</strong>
        <button type="button" className="btn small ghost" title="お気に入りのパネルを閉じる（「★ お気に入り」のメニューから、再表示できます）" onClick={onHide}>
          パネルを閉じる
        </button>
      </div>
      {groups.map((g) => (
        <div key={g.caption} className="favorites-pane-group" role="group" aria-label={`${g.caption}のお気に入り`}>
          {groups.length > 1 && (
            <span className="tb-caption" aria-hidden="true" title={g.title}>
              {g.caption}
            </span>
          )}
          <ul className="plain-list">
            {g.items.map((item) => {
              const on = active.has(item.key);
              return (
                <li key={item.key}>
                  <button type="button" className={`menu-item favorites-pane-item${on ? " on" : ""}`} aria-pressed={on} title={titleOf(item, on)} onClick={() => onToggle(item)}>
                    {viewMark(item.view)}
                    {item.label}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </section>
  );
}
