"use client";
import { Fragment, useEffect, useRef, useState } from "react";
import type { ToolbarComponentId, ToolbarGroupId } from "@loc-studio/sdk";
import type { ActionInfo, RowFilterInfo, ToolbarItemInfo } from "@loc-studio/server";
import { Chip } from "@/components/EnumSelect";
import type { ToolbarFilters } from "@/lib/client/filters";
import { DENSITIES, type Density, type IssueDisplay } from "@/lib/client/prefs";
import { cellIdOf, columnAppliesTo, columnLabel, enumOptions, gridKind, SEVERITY_LABEL, type ColumnDef, type LanguageDef, type Severity } from "@/lib/client/model";

/*
 * ツールバー: 上の段に検索と絞り込み、下の段に行とリソースの操作、表示、保存。役目ごとのまとまりに見出しを付ける。
 * 並べる部品は、プラグインが登録したツールバーの部品（ToolbarItem）で、どれをどの順で並べるかは、プロジェクトの設定（toolbar）が決める。
 * 標準の部品（検索欄、「列で絞り込む」など）も、同梱のプラグインが登録した部品で、ここには、その中身（component）の実装を置く。
 * まとまりの中身が 1 つもなければ、見出しごと出さない。
 */

/** まとまりの見出し。label は読み上げ用の名前、caption は画面に出す見出し、title は見出しの説明。 */
const GROUPS: Record<Exclude<ToolbarGroupId, "save">, { label: string; caption: string; title?: string }> = {
  find: { label: "検索と条件", caption: "検索" },
  shortcuts: { label: "お気に入りのショートカット", caption: "ショートカット", title: "ツールバーに表示するよう設定したお気に入り（クリックで適用、再クリックで解除）" },
  columnFilters: { label: "列の値で絞り込む", caption: "列で絞り込む", title: "列の値で行を絞り込む" },
  rowStates: { label: "行の状態で絞り込む", caption: "状態で絞り込む", title: "選択した状態に該当する行のみ表示（再クリックで解除）" },
  operations: { label: "行とリソースの操作", caption: "操作" },
  view: { label: "表示", caption: "表示" },
  plugins: { label: "プラグインの部品", caption: "プラグイン", title: "プロジェクトの設定（toolbar）で選んだ、プラグインの部品" },
};
/** まとまりの並び。上の段と、下の段（「保存」のまとまりは、下の段の右端に、いつも出す）。 */
const FIRST_ROW = ["find", "shortcuts", "columnFilters", "rowStates"] as const;
const SECOND_ROW = ["operations", "view", "plugins"] as const;

export { EMPTY_FILTERS, type ToolbarFilters } from "@/lib/client/filters";

export interface ToolbarProps {
  columns: ColumnDef[];
  languages: LanguageDef[];
  visibleLanguages: string[];
  filters: ToolbarFilters;
  onFilters(f: ToolbarFilters): void;
  /** 設定の filters で選んだ絞り込み（プラグインの絞り込み）。「状態で絞り込む」に、ボタンで並べる。 */
  namedFilters?: RowFilterInfo[];
  onOpenLanguages(): void;
  density: Density;
  onDensity(d: Density): void;
  /** 検証の結果の出し方（セルの印か、言語ごとの「検証」の列か）。 */
  issueDisplay: IssueDisplay;
  onIssueDisplay(d: IssueDisplay): void;
  unsaved: number;
  onSave(): void;
  showDetail: boolean;
  onToggleDetail(): void;
  searchRef: React.RefObject<HTMLInputElement | null>;
  /** 探す範囲。resource: 開いているリソースの表。project: プロジェクト全体の結果（検索結果の表示）。検索欄と絞り込みは、どちらにも同じものが効く。 */
  scope: "resource" | "project";
  onScope(scope: "resource" | "project"): void;
  /** target: "file" のアクション（このリソースが対象）。 */
  fileActions: ActionInfo[];
  onFileAction(a: ActionInfo): void;
  onReload(): void;
  /** 元に戻す・やり直す。label は、戻す（やり直す）変更の説明。ないときは、ボタンを押せない。 */
  undo?: { undoLabel?: string; redoLabel?: string; onUndo(): void; onRedo(): void };
  onDiscardAll(): void;
  /** 行の追加・削除を始める（対象の行は呼び出し側が選択から決める）。キーの変更は、キーのセルのダブルクリックか、右クリックのメニューから。 */
  onStructure?(kind: "add" | "remove"): void;
  /** 選んでいる行の数（「行を削除」に出す。0 なら、削除は押せない）。 */
  selectedRows?: number;
  /** 行の構成を変えられないときの理由。 */
  structureDisabledReason?: string | undefined;
  /** 編集できないときの理由（読み取り専用など）。 */
  editDisabledReason?: string | undefined;
  runDisabledReason?: string | undefined;
  /** ツールバーに並べる部品（標準の並びに、設定の toolbar の show と hide を当てたもの。info の toolbarItems）。 */
  items: ToolbarItemInfo[];
  /**
   * アプリに組み込みの部品のうち、中身を呼び出し側が作るもの（条件、集計、お気に入り、ショートカット、一括アクション、列の表示）。
   * 出せないとき（リソースを開いていない、など）は、渡さない。
   */
  slots?: Partial<Record<ToolbarComponentId, React.ReactNode>>;
  /** プラグインのモジュールで描く部品の中身を作る。index は、items の中の位置。 */
  renderPluginItem?(item: ToolbarItemInfo, index: number): React.ReactNode;
}

function ActionsMenu({ actions, onRun, disabledReason }: { actions: ActionInfo[]; onRun(a: ActionInfo): void; disabledReason?: string | undefined }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("mousedown", onDown);
    ref.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);
  return (
    <div className="popover-anchor" ref={ref} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setOpen(false))}>
      <button type="button" className="btn small" aria-haspopup="menu" aria-expanded={open} title="このリソース全体を対象にしたアクションを実行する" onClick={() => setOpen((o) => !o)}>
        アクション ▾
      </button>
      {open && (
        <div className="popover right menu-pop" role="menu" aria-label="このリソースのアクション">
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
                onRun(a);
              }}
            >
              {a.icon && [...a.icon].length <= 2 ? `${a.icon} ` : ""}
              {a.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function FilterPopover({ col, languages, values, onChange }: { col: ColumnDef; languages: LanguageDef[]; values: Record<string, string[]>; onChange(cellId: string, vals: string[]): void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const options = enumOptions(col) ?? [];
  const cells = col.scope === "entry" ? [{ cellId: col.id, label: "" }] : languages.filter((l) => columnAppliesTo(col, l.id)).map((l) => ({ cellId: cellIdOf(col, l.id), label: l.label }));
  const active = cells.reduce((n, c) => n + (values[c.cellId]?.length ? 1 : 0), 0);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  return (
    <div className="popover-anchor" ref={ref} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setOpen(false))}>
      <button type="button" className={`btn small${active ? " on" : ""}`} aria-haspopup="true" aria-expanded={open} title={`「${columnLabel(col)}」列の値で行を絞り込む`} onClick={() => setOpen((o) => !o)}>
        {columnLabel(col)}
        {active > 0 && <span className="count-badge">{active}</span>} ▾
      </button>
      {open && (
        <div className="popover" role="group" aria-label={`${columnLabel(col)} で絞り込む`}>
          {cells.length === 0 && <p className="muted small">表示中の言語にこの列はありません。</p>}
          {cells.map((c) => {
            const sel = values[c.cellId] ?? [];
            return (
              <fieldset key={c.cellId} className="filter-set">
                {c.label && <legend>{c.label}</legend>}
                {options.map((o) => (
                  <label key={o.value} className="check">
                    <input
                      type="checkbox"
                      checked={sel.includes(o.value)}
                      onChange={(e) => onChange(c.cellId, e.target.checked ? [...sel, o.value] : sel.filter((v) => v !== o.value))}
                    />
                    <Chip option={o} />
                  </label>
                ))}
              </fieldset>
            );
          })}
          {active > 0 && (
            <button type="button" className="btn small" onClick={() => cells.forEach((c) => onChange(c.cellId, []))}>
              解除
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * 選択式でない列（キー、本文、文字、数値、日付、生成列、レビュー列など）の絞り込み。値が空かどうかと、含む文字で絞り込む。
 * 含む文字は、入力が止まってから反映する。startOpen は、「ほかの列」から選んだ直後に開いた状態で出すため。
 */
function ValuePopover({
  col,
  languages,
  contains,
  empty,
  startOpen,
  onChange,
  onEmpty,
}: {
  col: ColumnDef;
  languages: LanguageDef[];
  contains: Record<string, string>;
  empty: Record<string, boolean>;
  startOpen?: boolean;
  onChange(cellId: string, text: string): void;
  onEmpty(cellId: string, empty: boolean | undefined): void;
}) {
  const [open, setOpen] = useState(startOpen === true);
  const ref = useRef<HTMLDivElement>(null);
  const cells = col.scope === "entry" ? [{ cellId: col.id, label: "" }] : languages.filter((l) => columnAppliesTo(col, l.id)).map((l) => ({ cellId: cellIdOf(col, l.id), label: l.label }));
  const active = cells.filter((c) => (contains[c.cellId] ?? "") !== "" || empty[c.cellId] !== undefined).length;
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  useEffect(() => {
    const pending = Object.entries(drafts);
    if (pending.length === 0) return;
    const t = setTimeout(() => {
      for (const [cellId, text] of pending) onChangeRef.current(cellId, text);
      setDrafts({});
    }, 300);
    return () => clearTimeout(t);
  }, [drafts]);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);
  return (
    <div className="popover-anchor" ref={ref} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setOpen(false))}>
      <button type="button" className={`btn small${active ? " on" : ""}`} aria-haspopup="true" aria-expanded={open} title={`「${columnLabel(col)}」列の値（空かどうか、含む文字）で行を絞り込む`} onClick={() => setOpen((o) => !o)}>
        {columnLabel(col)}
        {active > 0 && <span className="count-badge">{active}</span>} ▾
      </button>
      {open && (
        <div className="popover" role="group" aria-label={`${columnLabel(col)} で絞り込む`}>
          {cells.length === 0 && <p className="muted small">表示中の言語にこの列はありません。</p>}
          {cells.map((c) => (
            <fieldset key={c.cellId} className="filter-set">
              {c.label && <legend>{c.label}</legend>}
              <label className="field">
                <span>値の有無</span>
                <select
                  className="input small"
                  aria-label={`${columnLabel(col)}${c.label ? `（${c.label}）` : ""} の値の有無`}
                  value={empty[c.cellId] === undefined ? "" : empty[c.cellId] ? "empty" : "filled"}
                  onChange={(e) => onEmpty(c.cellId, e.target.value === "" ? undefined : e.target.value === "empty")}
                >
                  <option value="">指定なし</option>
                  <option value="empty">空</option>
                  <option value="filled">空でない</option>
                </select>
              </label>
              <label className="field">
                <span>この文字を含む</span>
                <input
                  type="search"
                  className="input small"
                  aria-label={`${columnLabel(col)}${c.label ? `（${c.label}）` : ""} に含む文字`}
                  value={drafts[c.cellId] ?? contains[c.cellId] ?? ""}
                  onChange={(e) => setDrafts((d) => ({ ...d, [c.cellId]: e.target.value }))}
                />
              </label>
            </fieldset>
          ))}
          {active > 0 && (
            <button
              type="button"
              className="btn small"
              onClick={() => {
                setDrafts({});
                cells.forEach((c) => (onChange(c.cellId, ""), onEmpty(c.cellId, undefined)));
              }}
            >
              解除
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** ボタンで出していない列を選ぶメニュー。選ぶと、その列の絞り込みが開く。 */
function OtherColumnsMenu({ columns, onPick }: { columns: ColumnDef[]; onPick(col: ColumnDef): void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);
  return (
    <div className="popover-anchor" ref={ref} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), setOpen(false))}>
      <button type="button" className="btn small" aria-haspopup="menu" aria-expanded={open} title="ほかの列の値で行を絞り込む" onClick={() => setOpen((o) => !o)}>
        ほかの列 ▾
      </button>
      {open && (
        <div className="popover menu-pop" role="menu" aria-label="絞り込む列を選択">
          {columns.map((c) => (
            <button
              key={c.id}
              type="button"
              role="menuitem"
              className="menu-item"
              onClick={() => {
                setOpen(false);
                onPick(c);
              }}
            >
              {columnLabel(c)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const ISSUE_LEVELS: Severity[] = ["error", "warning", "info"];

export function Toolbar(props: ToolbarProps) {
  const { filters, onFilters } = props;
  const [search, setSearch] = useState(filters.search);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  useEffect(() => setSearch(filters.search), [filters.search]);
  // 入力が止まってから検索する
  useEffect(() => {
    if (search === filtersRef.current.search) return;
    const t = setTimeout(() => onFilters({ ...filtersRef.current, search }), 300);
    return () => clearTimeout(t);
  }, [search, onFilters]);

  const visibleLangs = props.languages.filter((l) => props.visibleLanguages.includes(l.id));
  /*
   * 値を持つ列は、どれも絞り込める（アクション列は、値を持たない）。選択式の列は値を選び、ほかの列は、空かどうかと含む文字で絞り込む。
   * ボタンで出すのは、選択式の列と、絞り込んでいる列と、「ほかの列」から選んだ列。残りは「ほかの列」に並べる。
   */
  const [picked, setPicked] = useState<string | null>(null);
  const filterable = props.columns.filter((c) => c.kind !== "actions");
  const filtering = (c: ColumnDef): boolean =>
    (c.scope === "entry" ? [c.id] : visibleLangs.map((l) => cellIdOf(c, l.id))).some(
      (id) => (filters.values[id]?.length ?? 0) > 0 || (filters.contains[id] ?? "") !== "" || filters.empty[id] !== undefined,
    );
  const enumCols = filterable.filter((c) => enumOptions(c) !== undefined);
  const textCols = filterable.filter((c) => enumOptions(c) === undefined && (filtering(c) || c.id === picked));
  const otherCols = filterable.filter((c) => !enumCols.includes(c) && !textCols.includes(c));
  const named = props.namedFilters ?? [];
  const toggle = (k: "onlyUntranslated" | "onlyIssues" | "onlyStale" | "onlyUnsaved", label: string, title: string) => (
    <button type="button" className={`btn small toggle${filters[k] ? " on" : ""}`} aria-pressed={filters[k]} title={title} onClick={() => onFilters({ ...filters, [k]: !filters[k] })}>
      {label}
    </button>
  );

  // 効いている絞り込みの数（検索、条件、列の値、含む、行の状態）。「絞り込みを解除」に出す。
  const activeCount =
    (filters.search.trim() !== "" ? 1 : 0) +
    (filters.where.trim() !== "" ? 1 : 0) +
    Object.values(filters.values).filter((v) => v.length > 0).length +
    Object.values(filters.contains).filter((v) => v !== "").length +
    Object.keys(filters.empty).length +
    filters.named.length +
    [filters.onlyUntranslated, filters.onlyIssues, filters.onlyStale, filters.onlyUnsaved].filter(Boolean).length;
  // 「問題あり」で数える重さは、解除しても選んだまま残す。
  const clearAll = () => {
    setSearch("");
    onFilters({ ...filters, search: "", where: "", builder: null, values: {}, contains: {}, empty: {}, named: [], onlyUntranslated: false, onlyIssues: false, onlyStale: false, onlyUnsaved: false });
  };

  /*
   * アプリに組み込みの部品（ToolbarItem の component）。名前ごとに、その部品の中身を返す。出すものがないとき
   * （対象のアクションがない、リソースを開いていない、など）は、null を返す。
   * どの部品を、どのまとまりに、どの順で並べるかは、ここでは決めない（props.items = 設定の toolbar が決める）。
   */
  const slot = (c: ToolbarComponentId): React.ReactNode => props.slots?.[c] ?? null;
  const components: Record<ToolbarComponentId, () => React.ReactNode> = {
    search: () => (
      <input
        ref={props.searchRef}
        type="search"
        className="input search"
        placeholder={props.scope === "project" ? "キーと本文を検索（プロジェクト全体）" : "キーと本文を検索（このファイル）"}
        aria-label="検索"
        title="キーと表示中言語の本文を検索（Ctrl+F / プロジェクト全体は Ctrl+Shift+F）"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") onFilters({ ...filters, search });
        }}
      />
    ),
    scope: () => (
      <div className="seg" role="group" aria-label="検索範囲">
        <button
          type="button"
          className={`seg-btn${props.scope === "resource" ? " on" : ""}`}
          aria-pressed={props.scope === "resource"}
          title="開いているファイル内を検索（Ctrl+F）"
          onClick={() => props.onScope("resource")}
        >
          このファイル
        </button>
        <button
          type="button"
          className={`seg-btn${props.scope === "project" ? " on" : ""}`}
          aria-pressed={props.scope === "project"}
          title="プロジェクト全体から検索（Ctrl+Shift+F。集計・CSV エクスポートも利用可）"
          onClick={() => props.onScope("project")}
        >
          全体
        </button>
      </div>
    ),
    query: () => slot("query"),
    summary: () => slot("summary"),
    favorites: () => slot("favorites"),
    shortcuts: () => slot("shortcuts"),
    columnFilters: () =>
      filterable.length === 0 ? null : (
        <>
          {enumCols.map((c) => (
            <FilterPopover
              key={c.id}
              col={c}
              languages={visibleLangs}
              values={filters.values}
              onChange={(cellId, vals) => {
                const values = { ...filters.values };
                if (vals.length) values[cellId] = vals;
                else delete values[cellId];
                onFilters({ ...filters, values });
              }}
            />
          ))}
          {textCols.map((c) => (
            <ValuePopover
              key={c.id}
              col={c}
              languages={visibleLangs}
              contains={filters.contains}
              empty={filters.empty}
              startOpen={c.id === picked}
              onChange={(cellId, text) => {
                const contains = { ...filtersRef.current.contains };
                if (text.trim() !== "") contains[cellId] = text.trim();
                else delete contains[cellId];
                onFilters({ ...filtersRef.current, contains });
              }}
              onEmpty={(cellId, value) => {
                const empty = { ...filtersRef.current.empty };
                if (value === undefined) delete empty[cellId];
                else empty[cellId] = value;
                onFilters({ ...filtersRef.current, empty });
              }}
            />
          ))}
          {otherCols.length > 0 && <OtherColumnsMenu columns={otherCols} onPick={(c) => setPicked(c.id)} />}
        </>
      ),
    "rowStates.untranslated": () => toggle("onlyUntranslated", "未翻訳のみ", "表示中の言語のいずれかが未入力の行のみ表示"),
    "rowStates.issues": () => (
      <>
        {toggle("onlyIssues", "問題あり", `検証で ${SEVERITY_LABEL[filters.issueLevel]} 以上の問題がある行のみ表示`)}
        {filters.onlyIssues && (
          <select
            className="input small"
            aria-label="問題の重要度"
            title="「問題あり」に含める最小重要度"
            value={filters.issueLevel}
            onChange={(e) => onFilters({ ...filters, issueLevel: e.target.value as Severity })}
          >
            {ISSUE_LEVELS.map((s) => (
              <option key={s} value={s}>
                {SEVERITY_LABEL[s]}以上
              </option>
            ))}
          </select>
        )}
      </>
    ),
    "rowStates.stale": () => toggle("onlyStale", "要確認", "レビュー後に値が変更された行、または基準言語の本文が更新された行のみ表示"),
    "rowStates.unsaved": () => toggle("onlyUnsaved", "未保存", "未保存の本文変更がある行のみ表示"),
    namedFilters: () =>
      named.length === 0 ? null : (
        <>
          {named.map((f) => {
            const on = filters.named.includes(f.id);
            return (
              <button
                key={f.id}
                type="button"
                className={`btn small toggle${on ? " on" : ""}`}
                aria-pressed={on}
                title={f.description ?? `「${f.label}」に該当する行のみ表示`}
                onClick={() => onFilters({ ...filters, named: on ? filters.named.filter((id) => id !== f.id) : [...filters.named, f.id] })}
              >
                {f.label}
              </button>
            );
          })}
        </>
      ),
    rows: () =>
      props.onStructure === undefined ? null : (
        <>
          <button
            type="button"
            className="btn small"
            disabled={props.structureDisabledReason !== undefined}
            title={props.structureDisabledReason ?? "選択行の直後に新しい行を追加（未選択時は末尾に追加）"}
            onClick={() => props.onStructure!("add")}
          >
            ＋ 行を追加
          </button>
          <button
            type="button"
            className="btn small"
            disabled={props.structureDisabledReason !== undefined || (props.selectedRows ?? 0) === 0}
            title={props.structureDisabledReason ?? ((props.selectedRows ?? 0) === 0 ? "削除する行を選択してください" : `選択中の ${props.selectedRows} 行を削除（Ctrl / Shift で複数選択可）`)}
            onClick={() => props.onStructure!("remove")}
          >
            行を削除{(props.selectedRows ?? 0) > 1 ? `（${props.selectedRows}）` : ""}
          </button>
        </>
      ),
    bulkActions: () => slot("bulkActions"),
    fileActions: () => (props.fileActions.length === 0 ? null : <ActionsMenu actions={props.fileActions} onRun={props.onFileAction} disabledReason={props.runDisabledReason} />),
    undo: () =>
      props.undo === undefined ? null : (
        <>
          <button
            type="button"
            className="btn small"
            disabled={props.undo.undoLabel === undefined}
            title={props.undo.undoLabel !== undefined ? `元に戻す（Ctrl+Z）: ${props.undo.undoLabel}` : "元に戻せる変更はありません"}
            onClick={props.undo.onUndo}
          >
            元に戻す
          </button>
          <button
            type="button"
            className="btn small"
            disabled={props.undo.redoLabel === undefined}
            title={props.undo.redoLabel !== undefined ? `やり直す（Ctrl+Y）: ${props.undo.redoLabel}` : "やり直せる変更はありません"}
            onClick={props.undo.onRedo}
          >
            やり直す
          </button>
        </>
      ),
    reload: () => (
      <button type="button" className="btn small" onClick={props.onReload} title="ファイルから再読み込み（外部変更を反映）">
        再読み込み
      </button>
    ),
    columns: () => slot("columns"),
    languages: () => (
      <button
        type="button"
        className="btn small"
        onClick={props.onOpenLanguages}
        aria-label={`表示する言語を選択（${props.visibleLanguages.length} / ${props.languages.length}）`}
        title="表示する言語を選択（表示中 / 全体）"
      >
        言語 {props.visibleLanguages.length} / {props.languages.length}
      </button>
    ),
    density: () => (
      <>
        <span className="tb-label" aria-hidden="true">
          行の高さ
        </span>
        <div className="seg" role="group" aria-label="表示密度">
          {DENSITIES.map((d) => (
            <button
              key={d}
              type="button"
              className={`seg-btn${props.density === d ? " on" : ""}`}
              aria-pressed={props.density === d}
              aria-label={d === "all" ? "全行表示" : `${d} 行表示`}
              title={d === "all" ? "内容に合わせて行の高さを自動調整し、全文を表示" : `本文を最大 ${d} 行まで表示（省略された行はダブルクリックで展開）`}
              onClick={() => props.onDensity(d)}
            >
              {d === "all" ? "全行" : `${d} 行`}
            </button>
          ))}
        </div>
      </>
    ),
    issueDisplay: () => (
      <>
        <span className="tb-label" aria-hidden="true">
          検証表示
        </span>
        <div className="seg" role="group" aria-label="検証結果の表示形式">
          <button
            type="button"
            className={`seg-btn${props.issueDisplay === "mark" ? " on" : ""}`}
            aria-pressed={props.issueDisplay === "mark"}
            aria-label="検証結果をアイコンで表示"
            title="問題のあるセルにアイコンを表示（ホバーで詳細表示）"
            onClick={() => props.onIssueDisplay("mark")}
          >
            アイコン
          </button>
          <button
            type="button"
            className={`seg-btn${props.issueDisplay === "column" ? " on" : ""}`}
            aria-pressed={props.issueDisplay === "column"}
            aria-label="検証結果を列で表示"
            title="アイコンに加え、各言語の本文右隣に「検証」列を表示"
            onClick={() => props.onIssueDisplay("column")}
          >
            列
          </button>
        </div>
      </>
    ),
    detail: () => (
      <button
        type="button"
        className={`btn small${props.showDetail ? " on" : ""}`}
        aria-pressed={props.showDetail}
        title="選択行の全言語本文・検証結果・レビュー・変更履歴を右パネルに表示"
        onClick={props.onToggleDetail}
      >
        詳細
      </button>
    ),
    discard: () => (
      <button
        type="button"
        className="btn small"
        disabled={props.unsaved === 0 || props.editDisabledReason !== undefined}
        onClick={props.onDiscardAll}
        title={props.editDisabledReason ?? "このリソースの未保存の変更をすべて取り消す"}
      >
        取り消す
      </button>
    ),
  };

  // まとまりに並べる部品（items の順）。どの部品を並べるかは、プロジェクトの設定（toolbar）が決めていて、ここでは選ばない。
  const nodesOf = (group: ToolbarGroupId): React.ReactNode[] =>
    props.items.flatMap((item, i) => {
      if (item.group !== group) return [];
      const node = item.component !== undefined ? components[item.component]() : (props.renderPluginItem?.(item, i) ?? null);
      return node === null || node === undefined || node === false ? [] : [<Fragment key={`${i}:${item.id}`}>{node}</Fragment>];
    });
  // まとまりは、出す部品が 1 つでもあるときだけ、見出しと一緒に出す。
  const groupOf = (id: Exclude<ToolbarGroupId, "save">) => {
    const nodes = nodesOf(id);
    if (nodes.length === 0) return null;
    const g = GROUPS[id];
    return (
      <div key={id} className="tb-group" role="group" aria-label={g.label}>
        <span className="tb-caption" aria-hidden="true" {...(g.title !== undefined ? { title: g.title } : {})}>
          {g.caption}
        </span>
        {nodes}
      </div>
    );
  };
  const firstRow = FIRST_ROW.map(groupOf).filter((g) => g !== null);

  /*
   * 上の段は「行を探す・絞り込む」、下の段は「行と表への操作」。それぞれ、役目ごとのまとまりに見出しを付ける。
   * 「絞り込みを解除」と「保存」は、設定の toolbar に関係なく、いつも出す（隠すと、絞り込みを外せない、保存できない画面になるため）。
   */
  return (
    <div className="toolbar" role="toolbar" aria-label="表の操作">
      {(firstRow.length > 0 || activeCount > 0) && (
        <div className="tb-row">
          {firstRow}
          {activeCount > 0 && (
            <button type="button" className="btn small tb-clear" title="検索・条件・列・状態の絞り込みをすべて解除" onClick={clearAll}>
              絞り込みを解除（{activeCount}）
            </button>
          )}
        </div>
      )}
      <div className="tb-row">
        {SECOND_ROW.map(groupOf)}
        <span className="tb-grow" />
        <div className="tb-group" role="group" aria-label="保存">
          {nodesOf("save")}
          <button
            type="button"
            className="btn small primary"
            disabled={props.unsaved === 0 || props.editDisabledReason !== undefined}
            onClick={props.onSave}
            title={props.editDisabledReason ?? "このリソースを保存（Ctrl+S）"}
          >
            保存{props.unsaved > 0 ? `（${props.unsaved}）` : ""}
          </button>
        </div>
      </div>
    </div>
  );
}
