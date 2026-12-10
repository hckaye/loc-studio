"use client";
import { useMemo, useState } from "react";
import type { ProjectFavorite } from "@loc-studio/sdk";
import type { ProjectInfo } from "@loc-studio/server";
import { columnLabel, type ColumnDef } from "@/lib/client/model";
import type { Favorite } from "@/lib/client/prefs";
import { ConditionBuilder, SuggestInput, usePopover } from "@/components/ConditionEditor";
import { builderToText, defaultCondition, queryFields, suggest, type BuilderState } from "@/lib/client/query-text";

/*
 * ツールバーの「条件」「お気に入り」「列」。
 * - 条件: 「検索条件を設定」で、欄・言語・比べ方・値を選んで条件を作る（式の書き方を知らなくてよい）。「カスタムクエリ」で式を直接書くこともでき、そのときは補完が出る。
 * - お気に入り: いまの絞り込みと並べ替えに名前を付けて覚える（その PC に保存）。
 * - 列: 列ごとに表示するかを選ぶ。組み合わせに名前を付けて覚えられる。
 */

// ---------------------------------------------------------------------------
// 条件
// ---------------------------------------------------------------------------

export interface QueryPanelProps {
  info: ProjectInfo;
  where: string;
  builder: BuilderState | null;
  /** 条件を当てる。builder は、組み立てた条件を当てたときの並び（式を手で書いたときは null）。 */
  onApply(where: string, builder: BuilderState | null): void;
  /** 式をサーバーで確かめる。正しければ null、誤りがあればその説明。 */
  validate(where: string): Promise<string | null>;
}

export function QueryPanel({ info, where, builder, onApply, validate }: QueryPanelProps) {
  const pop = usePopover();
  const fields = useMemo(() => queryFields(info), [info]);
  const firstField = fields[0];
  const [mode, setMode] = useState<"build" | "text">("build");
  const [state, setState] = useState<BuilderState>({ join: "and", conditions: [] });
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // 開くたびに、いま当てている条件から始める。
  const openPanel = () => {
    if (builder) {
      setMode("build");
      setState(builder);
      setText(builderToText(builder, fields));
    } else if (where.trim() !== "") {
      setMode("text");
      setText(where);
      setState({ join: "and", conditions: [] });
    } else {
      setMode("build");
      setState({ join: "and", conditions: firstField ? [defaultCondition(firstField)] : [] });
      setText("");
    }
    setError(null);
    pop.setOpen(true);
  };

  const built = builderToText(state, fields);
  const current = mode === "build" ? built : text.trim();

  const apply = async () => {
    setBusy(true);
    try {
      const problem = current === "" ? null : await validate(current);
      if (problem !== null) {
        setError(problem);
        return;
      }
      onApply(current, mode === "build" && current !== "" ? state : null);
      pop.setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const active = where.trim() !== "";
  return (
    <div className="popover-anchor" ref={pop.ref} onKeyDown={pop.onKeyDown}>
      <button
        type="button"
        className={`btn small${active ? " on" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={pop.open}
        title={active ? `条件: ${where}` : "列の値、空かどうか、検証の問題などを組み合わせて絞り込む"}
        onClick={() => (pop.open ? pop.setOpen(false) : openPanel())}
      >
        条件{active && <span className="count-badge">{builder ? builder.conditions.length : "式"}</span>} ▾
      </button>
      {pop.open && (
        <div className="popover query-panel" role="dialog" aria-label="条件で絞り込む">
          <div className="seg" role="group" aria-label="条件の指定方法">
            <button type="button" className={`seg-btn${mode === "build" ? " on" : ""}`} aria-pressed={mode === "build"} title="項目・言語・演算子・値を選択して条件を作成" onClick={() => (setMode("build"), setError(null))}>
              検索条件を設定
            </button>
            <button
              type="button"
              className={`seg-btn${mode === "text" ? " on" : ""}`}
              aria-pressed={mode === "text"}
              title="クエリ式で直接記述（括弧・否定に対応、入力補完あり）"
              onClick={() => {
                // 組み立てた条件があれば、その式から書き始められるようにする。
                if (mode === "build" && built !== "") setText(built);
                setMode("text");
                setError(null);
              }}
            >
              カスタムクエリ
            </button>
          </div>
          {mode === "build" ? (
            <ConditionBuilder
              state={state}
              onChange={(next) => {
                setError(null);
                setState(next);
              }}
              fields={fields}
              info={info}
            />
          ) : (
            <>
              <SuggestInput
                value={text}
                onChange={(v) => {
                  setText(v);
                  setError(null);
                }}
                suggest={(t, caret) => suggest(t, caret, fields, info)}
                ariaLabel="条件式"
                placeholder="例: textStatus@ja = done and text@en is empty"
                idBase="query-suggestion"
                onSubmit={() => void apply()}
              />
              <p className="muted small">
                入力補完に対応（↑↓ で選択、Enter / Tab で確定、Ctrl+Space で再表示）。and / or / not と括弧で結合できます。
              </p>
            </>
          )}
          {error !== null && (
            <p className="hint-error" role="alert">
              {error}
            </p>
          )}
          <div className="row query-foot">
            <button
              type="button"
              className="btn small"
              disabled={!active}
              onClick={() => {
                onApply("", null);
                pop.setOpen(false);
              }}
            >
              条件を解除
            </button>
            <span className="tb-grow" />
            <button type="button" className="btn small primary" disabled={busy} onClick={() => void apply()}>
              {busy ? "検証中…" : "適用"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// お気に入り
// ---------------------------------------------------------------------------

export interface FavoritesMenuProps {
  favorites: Favorite[];
  onApply(favorite: Favorite): void;
  /** いまの絞り込みと並べ替え（集計の画面では、集計の定義）を、この名前で覚える。includeColumns: 列と言語の表示も覚える。toolbar: ツールバーにもボタンで出す。 */
  onSave(name: string, includeColumns: boolean, toolbar: boolean): void;
  onDelete(id: string): void;
  /** プロジェクトの設定（favorites）のお気に入り。メニューの上に並べる（ここからは消せない）。 */
  projectFavorites?: ProjectFavorite[];
  onApplyProject?(favorite: ProjectFavorite): void;
  /** この PC のお気に入りを、ツールバーに出すかを切り替える（渡したときだけ、切り替えを出す）。 */
  onToolbar?(id: string, toolbar: boolean): void;
  /** お気に入りのパネル（ツリーの上）の表示の切り替え（渡したときだけ出す）。 */
  pane?: { shown: boolean; onToggle(shown: boolean): void };
}

const favoriteMark = (view: string | undefined): string => (view === "search" ? "🔎 " : view === "summary" ? "📊 " : "");
const favoriteTitle = (view: string | undefined): string => (view === "search" ? "プロジェクト全体の検索結果で開く" : view === "summary" ? "集計を表示" : "現在のリソースに適用");

export function FavoritesMenu({ favorites, onApply, onSave, onDelete, projectFavorites, onApplyProject, onToolbar, pane }: FavoritesMenuProps) {
  const pop = usePopover();
  const [name, setName] = useState("");
  const [includeColumns, setIncludeColumns] = useState(false);
  const [toolbar, setToolbar] = useState(false);
  const trimmed = name.trim();
  const overwrite = favorites.some((f) => f.name === trimmed);
  const shared = projectFavorites ?? [];
  const total = favorites.length + shared.length;
  const save = () => {
    if (trimmed === "") return;
    onSave(trimmed, includeColumns, toolbar);
    setName("");
  };
  return (
    <div className="popover-anchor" ref={pop.ref} onKeyDown={pop.onKeyDown}>
      <button type="button" className="btn small" aria-haspopup="dialog" aria-expanded={pop.open} title="現在の絞り込み・並べ替え条件を保存（ローカル保存）" onClick={() => pop.setOpen(!pop.open)}>
        ★ お気に入り{total > 0 && <span className="count-badge">{total}</span>} ▾
      </button>
      {pop.open && (
        <div className="popover favorites-panel" role="dialog" aria-label="お気に入りの条件">
          {shared.length > 0 && (
            <>
              <span className="tb-caption" title="プロジェクトの設定（favorites）で共有しているお気に入り">
                プロジェクトのお気に入り
              </span>
              <ul className="plain-list favorites-list" aria-label="プロジェクトのお気に入り">
                {shared.map((f) => (
                  <li key={f.id} className="row">
                    <button
                      type="button"
                      className="menu-item grow"
                      title={`${f.description ?? favoriteTitle(f.view)}${f.description ? `（${favoriteTitle(f.view)}）` : ""}`}
                      onClick={() => {
                        onApplyProject?.(f);
                        pop.setOpen(false);
                      }}
                    >
                      {favoriteMark(f.view)}
                      {f.label}
                    </button>
                  </li>
                ))}
              </ul>
              <span className="tb-caption" title="この PC に保存したお気に入り">
                この PC のお気に入り
              </span>
            </>
          )}
          {favorites.length === 0 && <p className="muted small">{shared.length > 0 ? "この PC に保存したお気に入りはありません。" : "保存済みのお気に入りはありません。"}条件を設定してから下で保存してください。</p>}
          <ul className="plain-list favorites-list" aria-label="この PC のお気に入り">
            {favorites.map((f) => (
              <li key={f.id} className="row">
                <button
                  type="button"
                  className="menu-item grow"
                  title={`${favoriteTitle(f.view)}${f.columns ? "（列と言語の表示も復元）" : ""}`}
                  onClick={() => {
                    onApply(f);
                    pop.setOpen(false);
                  }}
                >
                  {favoriteMark(f.view)}
                  {f.name}
                </button>
                {onToolbar && (
                  <label className="check small" title="このお気に入りを、ツールバーのボタンとしても表示する">
                    <input type="checkbox" aria-label={`お気に入り「${f.name}」をツールバーに表示`} checked={f.toolbar === true} onChange={(e) => onToolbar(f.id, e.target.checked)} />
                    ツールバー
                  </label>
                )}
                <button type="button" className="icon-btn" aria-label={`お気に入り「${f.name}」を削除`} title="削除" onClick={() => onDelete(f.id)}>
                  ×
                </button>
              </li>
            ))}
          </ul>
          <div className="favorites-save">
            <label className="field">
              <span>現在の条件を保存</span>
              <input
                type="text"
                className="input small"
                aria-label="お気に入りの名前"
                placeholder="名前（例: 未レビューの英語）"
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.nativeEvent.isComposing) save();
                }}
              />
            </label>
            <label className="check">
              <input type="checkbox" checked={includeColumns} onChange={(e) => setIncludeColumns(e.target.checked)} />
              列と言語の表示設定も含める
            </label>
            {onToolbar && (
              <label className="check">
                <input type="checkbox" checked={toolbar} onChange={(e) => setToolbar(e.target.checked)} />
                ツールバーにボタンを表示
              </label>
            )}
            <button type="button" className="btn small primary" disabled={trimmed === ""} onClick={save}>
              {overwrite ? "上書き保存" : "保存"}
            </button>
          </div>
          {pane && (
            <label className="check favorites-pane-toggle">
              <input type="checkbox" checked={pane.shown} onChange={(e) => pane.onToggle(e.target.checked)} />
              お気に入りのパネルをツリーの上に表示
            </label>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 列の表示
// ---------------------------------------------------------------------------

export interface ColumnsMenuProps {
  columns: ColumnDef[];
  /** 隠している列の ID。 */
  hidden: string[];
  onChange(hidden: string[]): void;
  /** 列の表示のプリセット（名前 → 隠す列の ID）。 */
  sets: Record<string, string[]>;
  onSaveSet(name: string): void;
  onDeleteSet(name: string): void;
}

/** 隠せる列か。キーの列は、行を見分けるためにいつも出す。 */
export function canHideColumn(col: ColumnDef): boolean {
  return col.kind !== "key";
}

export function ColumnsMenu({ columns, hidden, onChange, sets, onSaveSet, onDeleteSet }: ColumnsMenuProps) {
  const pop = usePopover();
  const [name, setName] = useState("");
  const trimmed = name.trim();
  const hideable = columns.filter(canHideColumn);
  const hiddenCount = hideable.filter((c) => hidden.includes(c.id)).length;
  const sameSet = (ids: string[]) => ids.length === hiddenCount && ids.every((id) => hidden.includes(id));
  // 「本文だけを表示」で隠す列: キーと本文の列のほかのすべて（翻訳だけをするときに、言語ごとの列を本文だけにする）。
  const textOnly = hideable.filter((c) => c.kind !== "text").map((c) => c.id);
  return (
    <div className="popover-anchor" ref={pop.ref} onKeyDown={pop.onKeyDown}>
      <button
        type="button"
        className={`btn small${hiddenCount > 0 ? " on" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={pop.open}
        aria-label={`表示する列を選択（${hideable.length - hiddenCount} / ${hideable.length}）`}
        onClick={() => pop.setOpen(!pop.open)}
      >
        列 {hideable.length - hiddenCount} / {hideable.length} ▾
      </button>
      {pop.open && (
        <div className="popover right columns-panel" role="dialog" aria-label="表示する列">
          <fieldset className="filter-set">
            <legend>表示する列</legend>
            {columns.map((c) => (
              <label key={c.id} className="check" title={canHideColumn(c) ? undefined : "キー列は常に表示されます"}>
                <input
                  type="checkbox"
                  checked={!hidden.includes(c.id) || !canHideColumn(c)}
                  disabled={!canHideColumn(c)}
                  onChange={(e) => onChange(e.target.checked ? hidden.filter((id) => id !== c.id) : [...hidden, c.id])}
                />
                {columnLabel(c)}
                {c.scope === "language" && <span className="muted small">（言語ごと）</span>}
              </label>
            ))}
          </fieldset>
          <div className="row">
            <button type="button" className="btn small" disabled={hiddenCount === 0} onClick={() => onChange([])}>
              すべて表示
            </button>
            <button
              type="button"
              className={`btn small${sameSet(textOnly) ? " on" : ""}`}
              aria-pressed={sameSet(textOnly)}
              title="キーと本文列のみ表示し、ステータス・レビュー・生成列などを非表示にします"
              onClick={() => onChange(textOnly)}
            >
              本文のみ表示
            </button>
          </div>
          {Object.keys(sets).length > 0 && (
            <ul className="plain-list favorites-list" aria-label="列表示プリセット">
              {Object.entries(sets).map(([setName, ids]) => (
                <li key={setName} className="row">
                  <button type="button" className={`menu-item grow${sameSet(ids) ? " on" : ""}`} aria-pressed={sameSet(ids)} onClick={() => onChange(ids)}>
                    {setName}
                  </button>
                  <button type="button" className="icon-btn" aria-label={`列プリセット「${setName}」を削除`} title="削除" onClick={() => onDeleteSet(setName)}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="favorites-save">
            <label className="field">
              <span>現在の表示をプリセット保存</span>
              <input type="text" className="input small" aria-label="列プリセット名" placeholder="名前（例: 翻訳用）" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <button
              type="button"
              className="btn small"
              disabled={trimmed === ""}
              onClick={() => {
                onSaveSet(trimmed);
                setName("");
              }}
            >
              {trimmed in sets ? "上書き保存" : "保存"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
