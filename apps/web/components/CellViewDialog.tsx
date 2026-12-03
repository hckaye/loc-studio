"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { CellInfo, RowInfo } from "@loc-studio/server";
import { Dialog } from "@/components/Dialog";
import { Chip } from "@/components/EnumSelect";
import { useStudio, useToasts } from "@/components/context";
import { DisplayValue } from "@/components/grid/display";
import type { CellOpenMode } from "@/components/grid/Grid";
import { RenderedCell } from "@/components/grid/renderers";
import { referenceLanguageItems, refKey, TokenText, useTokens, type Token } from "@/components/reference";
import {
  cellIdOf,
  columnAppliesTo,
  columnLabel,
  displayValue,
  findOption,
  languageColumns,
  SEVERITY_LABEL,
  textColumnOf,
  textValue,
  type ColumnDef,
  type GridColumn,
  type LanguageDef,
} from "@/lib/client/model";

/*
 * セルを開く画面（編集はしない）。列の open と、列の種類ごとの既定の動きで開く。
 * - view: 見比べる画面。左に参照（基になる言語の値、参照の言語と列）、右にセルの値と、その言語の本文。
 * - text: 値だけの画面。
 * - { renderer }: プラグインの独自描画（CellRenderer）が中身を描く画面。
 * Alt+↓ / Alt+↑ で次 / 前の行、Esc で閉じる。
 */

export interface CellViewDialogProps {
  resourceId: string;
  rowIndex: number;
  total: number;
  /** 開いたセルの列。 */
  gc: GridColumn;
  mode: CellOpenMode;
  loadRow(index: number): Promise<RowInfo | undefined>;
  onClose(): void;
  /** 表の行の位置を動かす（選択を合わせる）。 */
  onNavigate(index: number): void;
  /** 本文の編集画面に移る（言語ごとの列で、その言語に本文の列があるときだけ渡す）。 */
  onEdit?(rowIndex: number): void;
}

/** セルの値を文字にしたもの（本文の列は本文、ほかは値）。 */
const cellText = (col: ColumnDef, cell: CellInfo | undefined): string => (col.kind === "text" ? textValue(cell) : displayValue(cell?.value));

export function CellViewDialog(props: CellViewDialogProps) {
  const { api, info } = useStudio();
  const { push, reportError } = useToasts();
  const { resourceId, gc, mode } = props;
  const col = gc.col;
  const language = useMemo(() => (gc.language !== undefined ? info.languages.find((l) => l.id === gc.language) : undefined), [info.languages, gc.language]);
  const textColumn = textColumnOf(info);
  const [index, setIndex] = useState(props.rowIndex);
  /** 全言語の値を持つ行（参照の言語は、表に出していないこともある）。 */
  const [detail, setDetail] = useState<RowInfo | undefined>();
  const [rowKey, setRowKey] = useState<string | undefined>();

  const loadRow = props.loadRow;
  useEffect(() => {
    let cancelled = false;
    setDetail(undefined);
    (async () => {
      const row = await loadRow(index);
      if (!row) throw new Error(`${index + 1} 行目を読み込めませんでした。`);
      if (cancelled) return;
      setRowKey(row.key);
      const d = await api.rowDetail({ resourceId, key: row.key });
      if (!cancelled) setDetail(d.row);
    })().catch((err: unknown) => {
      if (!cancelled) reportError(err, "行の読み込み");
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, resourceId, index]);

  const cell = detail?.cells[gc.cellId];
  const value = cellText(col, cell);
  const columnName = columnLabel(col);

  // 参照欄の言語の値: 言語ごとの列では、基の値と、設定の参照の言語。行に 1 つの列では、原文の言語（basedOn のない言語）の本文。
  const refItems = useMemo(() => {
    if (!textColumn) return [];
    if (language) return referenceLanguageItems(info, language, textColumn, detail);
    return info.languages
      .filter((l) => l.basedOn === undefined && columnAppliesTo(textColumn, l.id))
      .map((l) => ({ key: `lang:${l.id}`, label: l.label, note: "（原文）", language: l, text: detail ? textValue(detail.cells[cellIdOf(textColumn, l.id)]) : undefined, base: false }));
  }, [info, language, textColumn, detail]);
  // 参照欄の列: 設定の editor.referenceColumns。書かれていなければ、その言語の生成列。開いている列は除く。
  const refColumns = useMemo(() => {
    const langCols = language ? languageColumns(info, language.id).filter((c) => c.kind !== "text") : [];
    const ids = info.editor.referenceColumns;
    const cols = ids ? ids.flatMap((id) => info.columns.find((c) => c.id === id && (c.scope === "entry" || langCols.includes(c))) ?? []) : langCols.filter((c) => c.kind === "generated");
    return cols.filter((c) => c.id !== col.id);
  }, [info, language, col.id]);
  const refCellOf = (c: ColumnDef): CellInfo | undefined => detail?.cells[cellIdOf(c, c.scope === "language" ? language?.id : undefined)];
  // その言語の本文（開いている列が本文の列でないとき）。
  const ownText = language && textColumn && col.kind !== "text" && columnAppliesTo(textColumn, language.id) && detail ? textValue(detail.cells[cellIdOf(textColumn, language.id)]) : undefined;

  // 値を、記法のトークンに分けて色を付ける（本文、計算列の値、参照の値）。
  const tokenItems = [
    ...(mode === "view" && value !== "" ? [{ language: language?.id, text: value }] : []),
    ...(ownText !== undefined ? [{ language: language?.id, text: ownText }] : []),
    ...refItems.flatMap((r) => (r.text === undefined ? [] : [{ language: r.language.id, text: r.text }])),
    ...refColumns.flatMap((c) => {
      const v = refCellOf(c)?.value;
      return typeof v === "string" && !findOption(c, v) ? [{ language: c.scope === "language" ? language?.id : undefined, text: v }] : [];
    }),
  ];
  const tokens = useTokens(api, resourceId, mode === "view" ? tokenItems : [], (err) => reportError(err, "変数・タグ・用語の読み込み"));

  const go = useCallback(
    (step: 1 | -1) => {
      const next = index + step;
      if (next < 0 || next >= props.total) return;
      props.onNavigate(next);
      setIndex(next);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [index, props.total, props.onNavigate],
  );
  // Alt+↓ / Alt+↑ で次 / 前の行（フォーカスが、見出しや下のボタンにあっても効くように、窓で受ける）。
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
      e.preventDefault();
      go(e.key === "ArrowDown" ? 1 : -1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go]);

  const title = (
    <span className="edit-title">
      <span className="mono">{rowKey ?? "…"}</span>
      {language && <span className="edit-lang">{language.label}</span>}
      <span>{columnName}</span>
      <span className="muted small">
        {index + 1} / {props.total}
      </span>
    </span>
  );
  const nav = (
    <span className="edit-nav">
      <button type="button" className="btn small" aria-label="前の行" title="前の行（Alt+↑）" disabled={index <= 0} onClick={() => go(-1)}>
        ↑ 前
      </button>
      <button type="button" className="btn small" aria-label="次の行" title="次の行（Alt+↓）" disabled={index >= props.total - 1} onClick={() => go(1)}>
        ↓ 次
      </button>
    </span>
  );
  const editButton = props.onEdit && (
    <button type="button" className="btn" onClick={() => props.onEdit!(index)} title="この言語の本文を、編集画面で開く">
      本文を編集
    </button>
  );
  const closeButton = (
    <button type="button" className="btn primary" onClick={props.onClose}>
      閉じる <kbd>Esc</kbd>
    </button>
  );
  /** 独自描画に渡す、同じ行のほかの値を読む窓口。 */
  const rowGetter = {
    get: (columnId: string, lang?: string): unknown => {
      const c = info.columns.find((x) => x.id === columnId);
      if (!c || !detail) return undefined;
      if (c.kind === "key") return detail.key;
      return detail.cells[cellIdOf(c, c.scope === "language" ? lang : undefined)]?.value;
    },
  };
  const rendered = (rendererId: string, fallback: React.ReactNode) => (
    <RenderedCell
      rendererId={rendererId}
      className="rendered-dialog"
      fallback={fallback}
      ctx={{
        value: cell?.value,
        ...(cell?.error ? { error: cell.error } : {}),
        column: { id: col.id, ...(col.label ? { label: col.label } : {}), ...(col.type ? { type: col.type } : {}), ...(col.options ? { options: col.options } : {}) },
        ...(language ? { language: { id: language.id, label: language.label } } : {}),
        entryKey: detail?.key ?? "",
        resourceId,
        surface: "dialog",
        readOnly: true,
        row: rowGetter,
      }}
    />
  );
  const plain = <span className="view-plain">{value}</span>;

  if (mode === "text") {
    return (
      <Dialog
        title={title}
        ariaLabel="セルの値"
        className="small-dialog wide text-view"
        onClose={props.onClose}
        headerExtra={nav}
        footer={
          <>
            <button
              type="button"
              className="btn"
              disabled={!detail || value === ""}
              onClick={() => {
                navigator.clipboard
                  ?.writeText(value)
                  .then(() => push("success", "値をコピーしました"))
                  .catch((err: unknown) => reportError(err, "コピーできませんでした"));
              }}
            >
              値をコピー
            </button>
            {closeButton}
          </>
        }
      >
        <div className="view-text" {...hintOf(language)} data-view-value="">
          {!detail ? "読み込み中…" : value === "" ? <span className="muted">（空）</span> : plain}
        </div>
      </Dialog>
    );
  }

  if (typeof mode === "object") {
    return (
      <Dialog title={title} ariaLabel="セルの独自の表示" className="edit-modal view-modal" onClose={props.onClose} headerExtra={nav} footer={<>{editButton}{closeButton}</>}>
        <div className="view-custom" data-view-value="">
          {!detail ? "読み込み中…" : rendered(mode.renderer, plain)}
        </div>
      </Dialog>
    );
  }

  const option = findOption(col, cell?.value);
  return (
    <Dialog title={title} ariaLabel="値を見比べる" className="edit-modal view-modal" onClose={props.onClose} headerExtra={nav} footer={<>{editButton}{closeButton}</>}>
      <div className="edit-body">
        <section className="edit-refs" aria-label="参照">
          <h3 className="pane-title">参照</h3>
          {language && language.basedOn === undefined && <p className="muted small">この言語は原文です（基になる言語はありません）。</p>}
          {refItems.map((item) => (
            <div className="ref-block" key={item.key} {...(item.base ? { "data-base": "" } : {})}>
              <div className="ref-label">
                {item.label} {item.note && <span className="muted small">{item.note}</span>}
              </div>
              <div className="ref-text" {...hintOf(item.language)}>
                {item.text === undefined ? "読み込み中…" : item.text === "" ? <span className="muted">（空）</span> : <TokenText text={item.text} tokens={tokens[refKey(item.language.id, item.text)]} />}
              </div>
            </div>
          ))}
          {refColumns.map((c) => {
            const rc = refCellOf(c);
            const opt = findOption(c, rc?.value);
            return (
              <div className="ref-block" key={c.id}>
                <div className="ref-label">{columnLabel(c)}</div>
                <div className="ref-text">
                  {opt ? (
                    <Chip option={opt} />
                  ) : typeof rc?.value === "string" && rc.value !== "" ? (
                    <TokenText text={rc.value} tokens={tokens[refKey(c.scope === "language" ? language?.id : undefined, rc.value)]} />
                  ) : (
                    displayValue(rc?.value) || <span className="muted">（なし）</span>
                  )}
                </div>
              </div>
            );
          })}
        </section>
        <section className="edit-main view-main" aria-label="値">
          <h3 className="pane-title">
            {language ? `${language.label} の${columnName}` : columnName}
            <span className="badge">表示のみ</span>
          </h3>
          <div className="view-value ref-text" data-view-value="" {...hintOf(language)}>
            {!detail ? (
              "読み込み中…"
            ) : col.renderer ? (
              rendered(col.renderer, plain)
            ) : option ? (
              <Chip option={option} />
            ) : col.display ? (
              <DisplayValue kind={col.display} value={cell?.value} {...(col.options ? { options: col.options } : {})} />
            ) : value === "" ? (
              <span className="muted">（空）</span>
            ) : (
              <TokenText text={value} tokens={tokens[refKey(language?.id, value)] as Token[] | undefined} />
            )}
          </div>
          {cell?.error && (
            <div className="hint-error" role="alert">
              {cell.error}
            </div>
          )}
          {typeof cell?.comment === "string" && cell.comment !== "" && <div className="ref-text muted small">{cell.comment}</div>}
          {cell?.issues && cell.issues.length > 0 && (
            <ul className="issue-list" aria-label="検証結果">
              {cell.issues.map((iss, i) => (
                <li key={`${iss.validatorId}-${iss.code}-${i}`} className={`issue sev-${iss.severity}`}>
                  <span className="issue-msg">
                    <span className={`sev-badge sev-${iss.severity}`}>{SEVERITY_LABEL[iss.severity]}</span>
                    {iss.message}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {ownText !== undefined && language && (
            <div className="ref-block" data-own-text="">
              <div className="ref-label">{language.label} の本文</div>
              <div className="ref-text" {...hintOf(language)}>
                {ownText === "" ? <span className="muted">（空）</span> : <TokenText text={ownText} tokens={tokens[refKey(language.id, ownText)]} />}
              </div>
            </div>
          )}
        </section>
      </div>
    </Dialog>
  );
}

/** 言語の書字方向と lang 属性。 */
function hintOf(language: LanguageDef | undefined): { dir?: "ltr" | "rtl"; lang?: string } {
  return { ...(language?.hint?.dir ? { dir: language.hint.dir } : {}), ...(language?.hint?.lang ? { lang: language.hint.lang } : {}) };
}
