"use client";
import { memo, useEffect, useRef, useState } from "react";
import type { ActionInfo, CellInfo, ProjectInfo, RowInfo } from "@loc-studio/server";
import { Chip, EnumSelect } from "@/components/EnumSelect";
import { Tip } from "@/components/Tip";
import { canEditCell, canGenerate, canRunAction, optionProblem } from "@/lib/client/permissions";
import { DisplayValue } from "./display";
import { RenderedCell } from "./renderers";
import {
  displayValue,
  enumDefault,
  enumOptions,
  findOption,
  languageIssues,
  SEVERITY_LABEL,
  textValue,
  worstSeverity,
  type GridColumn,
  type Severity,
} from "@/lib/client/model";

/* 表のセルの中身。列の種類ごとに出し分ける。 */

export interface CellHandlers {
  onEnumChoose(row: RowInfo, gc: GridColumn, value: string): void;
  onReviewChoose(row: RowInfo, gc: GridColumn, verdict: string): void;
  onCommitMeta(row: RowInfo, gc: GridColumn, value: unknown): void;
  /** 独自描画の setValue 用（保存が終わるまで待てる）。 */
  setCellValue?(row: RowInfo, gc: GridColumn, value: unknown): Promise<unknown>;
  onGenerate(row: RowInfo, gc: GridColumn): void;
  onRunAction(row: RowInfo, gc: GridColumn, action: ActionInfo): void;
  onCancelEdit(): void;
}

/** アクション列に並べるアクション（列の actions、対象、言語で絞る）。 */
export function actionsForColumn(info: ProjectInfo, gc: GridColumn): ActionInfo[] {
  const ids = gc.col.actions;
  return info.actions.filter((a) => {
    if (ids ? !ids.includes(a.id) : a.target !== "cell" && a.target !== "row") return false;
    if (a.target !== "cell" && a.target !== "row") return false;
    if (a.languages && gc.language !== undefined && !a.languages.includes(gc.language)) return false;
    if (!ids && a.columns && !a.columns.includes(gc.col.id)) return false;
    return true;
  });
}

/** ほかの人が書いた未保存の編集なら「○○さんが編集中」。 */
export function draftByOther(cell: CellInfo | undefined, me: string | undefined): string | undefined {
  return cell?.draft && cell.draftBy && me !== undefined && cell.draftBy !== me ? cell.draftBy : undefined;
}

export function TextMarks({ cell, me }: { cell: CellInfo | undefined; me?: string }) {
  if (!cell) return null;
  const other = draftByOther(cell, me);
  return (
    <span className="marks">
      {cell.draft && (
        <Tip className={`mark mark-unsaved${other ? " other" : ""}`} content={other ? `${other}さんが編集中（未保存）` : "未保存の変更があります"} label={other ? `${other}さんが編集中` : "未保存"}>
          ●
        </Tip>
      )}
      {cell.needsRecheck && (
        <Tip className="mark mark-recheck" content="基になる言語の本文が変わりました（要確認）" label="要確認">
          ↻
        </Tip>
      )}
      <IssueMark issues={cell.issues} />
    </span>
  );
}

function InlineEditor({ initial, kind, date, onCommit, onCancel }: { initial: string; kind: "string" | "number"; date?: boolean; onCommit(v: unknown): void; onCancel(): void }) {
  const [value, setValue] = useState(initial);
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const commit = () => {
    if (done.current) return;
    done.current = true;
    if (kind === "number") {
      if (value.trim() === "") return onCommit(null);
      const n = Number(value);
      if (Number.isNaN(n)) {
        done.current = false;
        ref.current?.setCustomValidity("数値を入力してください");
        ref.current?.reportValidity();
        return;
      }
      onCommit(n);
    } else if (date && value === "") onCommit(null); // 日付を空にしたら、値を消す
    else onCommit(value);
  };
  return (
    <input
      ref={ref}
      className="inline-input"
      aria-label="値を編集"
      {...(date ? { type: "date" } : {})}
      value={value}
      inputMode={kind === "number" ? "decimal" : undefined}
      onChange={(e) => {
        e.target.setCustomValidity("");
        setValue(e.target.value);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
          e.preventDefault();
          commit();
        } else if (e.key === "Escape") {
          e.preventDefault();
          done.current = true;
          onCancel();
        }
      }}
      onBlur={() => {
        if (!done.current) {
          done.current = true;
          onCancel();
        }
      }}
    />
  );
}

export interface CellContentProps {
  info: ProjectInfo;
  row: RowInfo;
  gc: GridColumn;
  editing: boolean;
  handlers: CellHandlers;
  actions: ActionInfo[];
  resourceId?: string;
}

/** 文字・数値・計算・生成の列の値（独自描画 → 同梱の見せ方 → そのまま、の順）。 */
export function ValueView({ info, row, gc, handlers, resourceId, className }: { info: ProjectInfo; row: RowInfo; gc: GridColumn; handlers?: CellHandlers; resourceId?: string; className?: string }) {
  const cell = row.cells[gc.cellId];
  const plain = gc.col.display ? (
    <DisplayValue kind={gc.col.display} value={cell?.value} {...(gc.col.options ? { options: gc.col.options } : {})} />
  ) : (
    <span className={className ?? "cell-value"}>{displayValue(cell?.value)}</span>
  );
  if (!gc.col.renderer) return plain;
  // 本文は編集画面で変えるので、独自描画には値を見せるだけにする。
  const readOnly = gc.kind === "text" || gc.kind === "computed" || gc.kind === "generated" || !canEditCell(info, gc).ok || !handlers?.setCellValue;
  const lang = gc.language ? info.languages.find((l) => l.id === gc.language) : undefined;
  return (
    <RenderedCell
      rendererId={gc.col.renderer}
      fallback={plain}
      ctx={{
        value: cell?.value,
        ...(cell?.error ? { error: cell.error } : {}),
        ...(cell?.tokens ? { tokens: cell.tokens } : {}),
        column: { id: gc.col.id, ...(gc.col.label ? { label: gc.col.label } : {}), ...(gc.col.type ? { type: gc.col.type } : {}), ...(gc.col.options ? { options: gc.col.options } : {}) },
        ...(lang ? { language: { id: lang.id, label: lang.label } } : {}),
        entryKey: row.key,
        resourceId: resourceId ?? "",
        surface: "cell",
        readOnly,
        ...(readOnly ? {} : { setValue: async (v: unknown) => void (await handlers!.setCellValue!(row, gc, v)) }),
      }}
    />
  );
}

/** 検証で見つかった問題の一覧（重さと、指摘の文）。印に合わせたときの説明と、検証の列に出す。 */
export function IssueList({ issues }: { issues: { severity: Severity; message: string; column?: string }[] }) {
  return (
    <ul className="issue-list">
      {issues.map((i, n) => (
        <li key={n} className={`issue-item sev-${i.severity}`}>
          <span className="issue-sev">[{SEVERITY_LABEL[i.severity]}]</span> {i.column !== undefined && <span className="issue-col">{i.column}: </span>}
          {i.message}
        </li>
      ))}
    </ul>
  );
}

/** 検証で見つかった問題の印（いちばん重い問題の記号）。カーソルを合わせると、すぐに、全件の説明が出る。 */
export function IssueMark({ issues }: { issues: CellInfo["issues"] }) {
  const worst = worstSeverity(issues);
  if (!worst) return null;
  return (
    <Tip className={`mark mark-${worst}`} content={<IssueList issues={issues!} />} label={`${SEVERITY_LABEL[worst]}: ${issues!.length} 件`}>
      {worst === "error" ? "!" : worst === "warning" ? "▲" : "i"}
    </Tip>
  );
}

/** セルの中身と、本文以外の列の検証の印（本文の印は TextMarks が出す）。 */
export const CellContent = memo(function CellContent(props: CellContentProps) {
  const issues = props.gc.kind === "text" ? undefined : props.row.cells[props.gc.cellId]?.issues;
  return (
    <>
      <CellBody {...props} />
      {issues && issues.length > 0 && (
        <span className="marks">
          <IssueMark issues={issues} />
        </span>
      )}
    </>
  );
});

const CellBody = memo(function CellBody({ info, row, gc, editing, handlers, actions, resourceId }: CellContentProps) {
  const cell = row.cells[gc.cellId];
  const allowed = canEditCell(info, gc);
  switch (gc.kind) {
    case "key":
      return (
        <>
          <span className="cell-key">{row.key}</span>
          {row.term && (
            <span className="term-badge" title="この行は用語です（用語集の 1 語）">
              用語
            </span>
          )}
        </>
      );
    case "text": {
      const v = textValue(cell);
      return (
        <>
          {gc.col.renderer && v !== "" ? (
            // 本文の独自描画（タグを実際の見た目にして出すなど）。値は変えず、見せ方だけを変える。
            <span className="cell-grow">
              <ValueView info={info} row={row} gc={gc} handlers={handlers} className="cell-text" {...(resourceId ? { resourceId } : {})} />
            </span>
          ) : (
            <span className={v === "" ? "cell-text empty" : "cell-text"}>{v === "" ? "（未翻訳）" : v}</span>
          )}
          <TextMarks cell={cell} me={info.user.name} />
        </>
      );
    }
    case "enum":
    case "review": {
      const options = enumOptions(gc.col) ?? [];
      const raw = cell?.value;
      const value = raw === undefined || raw === null || raw === "" ? enumDefault(gc.col) : String(raw);
      if (gc.kind === "enum" && gc.col.renderer) return <ValueView info={info} row={row} gc={gc} handlers={handlers} {...(resourceId ? { resourceId } : {})} />;
      // レビュー列: 最新の投稿にコメントがあれば、投稿者と一緒に判定の横に出す（差し戻しの理由を、表で読めるようにする）。
      const note = gc.kind === "review" && typeof cell?.comment === "string" && cell.comment !== "" ? cell.comment : undefined;
      return (
        <>
          <EnumSelect
            inCell
            options={options}
            value={value}
            label={gc.col.label ?? gc.col.id}
            {...(cell?.stale ? { stale: true } : {})}
            {...(!allowed.ok ? { disabled: true, title: allowed.reason } : {})}
            optionProblem={(o) => optionProblem(info, gc.col, o, raw)}
            onChoose={(v) => (gc.kind === "review" ? handlers.onReviewChoose(row, gc, v) : handlers.onEnumChoose(row, gc, v))}
          />
          {note !== undefined && (
            <span className="review-note" title={cell?.updatedBy ? `${cell.updatedBy}: ${note}` : note}>
              {cell?.updatedBy && <span className="review-note-by">{cell.updatedBy}</span>}
              <span className="review-note-text">{note}</span>
            </span>
          )}
        </>
      );
    }
    case "string":
    case "number":
      if (editing && allowed.ok) {
        return (
          <InlineEditor
            initial={displayValue(cell?.value)}
            kind={gc.kind}
            {...(gc.col.type === "date" ? { date: true } : {})}
            onCommit={(v) => handlers.onCommitMeta(row, gc, v)}
            onCancel={handlers.onCancelEdit}
          />
        );
      }
      return <ValueView info={info} row={row} gc={gc} handlers={handlers} className={gc.kind === "number" ? "cell-value num" : "cell-value"} {...(resourceId ? { resourceId } : {})} />;
    case "boolean":
      return (
        <input
          type="checkbox"
          data-cell-primary=""
          aria-label={gc.col.label ?? gc.col.id}
          checked={cell?.value === true}
          disabled={!allowed.ok}
          title={allowed.reason}
          onChange={(e) => handlers.onCommitMeta(row, gc, e.target.checked)}
          onDoubleClick={(e) => e.stopPropagation()}
        />
      );
    case "generated": {
      const run = canGenerate(info, gc.col.id);
      const state = cell?.generated ?? (cell?.value ? "fresh" : "missing");
      const label = state === "fresh" ? "最新" : state === "stale" ? "変更あり" : "未生成";
      const title =
        state === "fresh"
          ? "生成結果: 最新（いまの本文から生成した結果です）"
          : state === "stale"
            ? "生成結果: 変更あり（生成のあとで、元の本文や設定が変わりました。生成し直すと、最新になります）"
            : "生成結果: 未生成";
      // 選択式の生成列（判定など）は、選択肢の色と表示名で出す。
      const option = findOption(gc.col, cell?.value);
      // 生成器が値に添えた説明（判定の理由など）。
      const note = typeof cell?.comment === "string" && cell.comment !== "" ? cell.comment : undefined;
      return (
        <>
          {gc.col.renderer || gc.col.display ? (
            <span className="cell-grow">
              <ValueView info={info} row={row} gc={gc} handlers={handlers} {...(resourceId ? { resourceId } : {})} />
            </span>
          ) : option ? (
            <span className={`gen-${state}`}>
              <Chip option={option} />
            </span>
          ) : (
            <span className={`cell-text gen-${state}`}>{displayValue(cell?.value)}</span>
          )}
          {note !== undefined && (
            <span className="review-note" title={note}>
              <span className="review-note-text">{note}</span>
            </span>
          )}
          <span className="gen-tools">
            <span className={`gen-badge gen-badge-${state}`} title={title}>
              {label}
            </span>
            <button
              type="button"
              className="mini-btn"
              data-cell-primary=""
              aria-label={`${gc.col.label ?? gc.col.id} を生成`}
              title={run.ok ? "生成" : run.reason}
              disabled={!run.ok}
              onClick={(e) => {
                e.stopPropagation();
                handlers.onGenerate(row, gc);
              }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              ⟳
            </button>
          </span>
        </>
      );
    }
    case "issues": {
      // 検証の列: その言語のセルの、検証の指摘を文で出す（指摘がなければ、空）。
      const found = gc.language !== undefined ? languageIssues(info, row, gc.language) : [];
      return found.length > 0 ? <IssueList issues={found} /> : null;
    }
    case "actions":
      return (
        <span className="cell-actions">
          {actions.length === 0 && <span className="muted small">—</span>}
          {actions.map((a, i) => {
            const run = canRunAction(info, a.id);
            return (
              <button
                key={a.id}
                type="button"
                className="mini-btn"
                {...(i === 0 ? { "data-cell-primary": "" } : {})}
                title={run.ok ? a.label : run.reason}
                aria-label={a.label}
                disabled={!run.ok}
                onClick={(e) => {
                  e.stopPropagation();
                  handlers.onRunAction(row, gc, a);
                }}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                {a.icon && [...a.icon].length <= 2 ? a.icon : a.label}
              </button>
            );
          })}
        </span>
      );
    case "computed":
    default:
      return (
        <>
          <span className="cell-grow">
            <ValueView info={info} row={row} gc={gc} handlers={handlers} className={`cell-value readonly${gc.col.type === "number" ? " num" : ""}`} {...(resourceId ? { resourceId } : {})} />
          </span>
          {cell?.error && (
            <span className="marks">
              <Tip className="mark mark-error" content={cell.error} label={`計算できませんでした: ${cell.error}`}>
                !
              </Tip>
            </span>
          )}
        </>
      );
  }
});
