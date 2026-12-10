"use client";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ProjectInfo } from "@loc-studio/server";
import { ROW_LANGUAGE, applySuggestion, builderToText, defaultCondition, opsFor, type BuilderCondition, type BuilderState, type QueryFieldInfo, type SuggestResult } from "@/lib/client/query-text";

/*
 * 条件式と計算式を、書き方を覚えていなくても入力できるようにする部品。
 * - ConditionBuilder: 欄・言語・比べ方・値を選んで、条件式を作る。
 * - SuggestInput: 式を手で書く入力欄。カーソルの位置に合わせて、入れられるものを候補に出す。
 * ツールバーの「条件」と、集計の画面の「数える条件」「計算列」が使う。
 */

/** 外側を押すか Escape で閉じる、ボタンの下の小さな窓。 */
export function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    setOpen(false);
  };
  return { open, setOpen, ref, onKeyDown };
}

const LANGUAGE_ANY = "any";
const LANGUAGE_ALL = "all";

function ConditionRow({
  cond,
  fields,
  info,
  index,
  rowLanguage,
  onChange,
  onRemove,
}: {
  cond: BuilderCondition;
  fields: QueryFieldInfo[];
  info: ProjectInfo;
  index: number;
  rowLanguage: boolean;
  onChange(next: BuilderCondition): void;
  onRemove(): void;
}) {
  const field = fields.find((f) => f.name === cond.field) ?? fields[0]!;
  const ops = opsFor(field);
  const op = ops.find((o) => o.id === cond.op) ?? ops[0]!;
  const n = index + 1;
  const langLabel = (id: string) => info.languages.find((l) => l.id === id)?.label ?? id;
  const language = cond.language || (rowLanguage ? ROW_LANGUAGE : LANGUAGE_ANY);
  return (
    <div className="query-row" role="group" aria-label={`条件 ${n}`}>
      <select
        className="input small"
        aria-label={`条件 ${n} の欄`}
        value={field.name}
        onChange={(e) => {
          const next = fields.find((f) => f.name === e.target.value);
          // 言語ごとの欄どうしなら、選んでいた言語を引き継ぐ。
          if (next) onChange(defaultCondition(next, next.perLanguage && field.perLanguage ? cond.language : rowLanguage ? ROW_LANGUAGE : undefined));
        }}
      >
        <optgroup label="列">
          {fields
            .filter((f) => !f.builtin)
            .map((f) => (
              <option key={f.name} value={f.name}>
                {f.label}
              </option>
            ))}
        </optgroup>
        <optgroup label="その他">
          {fields
            .filter((f) => f.builtin)
            .map((f) => (
              <option key={f.name} value={f.name}>
                {f.label}
              </option>
            ))}
        </optgroup>
      </select>
      {field.perLanguage && (
        <select className="input small" aria-label={`条件 ${n} の言語`} value={language} onChange={(e) => onChange({ ...cond, language: e.target.value })}>
          {/* 言語ごとの集計では、集計する言語（その行の言語）の列を見るのが既定。言語を名指しして、決まった言語の列と比べることもできる。 */}
          {rowLanguage && <option value={ROW_LANGUAGE}>集計する言語</option>}
          {(!rowLanguage || language === LANGUAGE_ANY) && <option value={LANGUAGE_ANY}>表示中のいずれかの言語</option>}
          {(!rowLanguage || language === LANGUAGE_ALL) && <option value={LANGUAGE_ALL}>表示中のすべての言語</option>}
          {field.languages.map((l) => (
            <option key={l} value={l}>
              {langLabel(l)}
            </option>
          ))}
        </select>
      )}
      <select className="input small" aria-label={`条件 ${n} の演算子`} value={op.id} onChange={(e) => onChange({ ...cond, op: e.target.value })}>
        {ops.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label}
          </option>
        ))}
      </select>
      {op.needsValue &&
        (field.options ? (
          <select className="input small" aria-label={`条件 ${n} の値`} value={cond.value} onChange={(e) => onChange({ ...cond, value: e.target.value })}>
            {field.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        ) : (
          <input
            className="input small query-value"
            type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
            aria-label={`条件 ${n} の値`}
            placeholder={field.type === "code" ? "問題の種類（例: too-long）" : "値"}
            value={cond.value}
            onChange={(e) => onChange({ ...cond, value: e.target.value })}
          />
        ))}
      <button type="button" className="icon-btn" aria-label={`条件 ${n} を削除`} title="この条件を削除" onClick={onRemove}>
        ×
      </button>
    </div>
  );
}

export interface ConditionBuilderProps {
  state: BuilderState;
  onChange(next: BuilderState): void;
  fields: QueryFieldInfo[];
  info: ProjectInfo;
  /** true: 言語ごとの欄を、言語を付けずに書ける場所（言語ごとの集計の、数える条件）。 */
  rowLanguage?: boolean;
}

/** 欄・言語・比べ方・値を選んで、条件を作る。作った式（builderToText）を、下に出す。 */
export function ConditionBuilder({ state, onChange, fields, info, rowLanguage = false }: ConditionBuilderProps) {
  const firstField = fields[0];
  const built = builderToText(state, fields);
  return (
    <>
      {state.conditions.length > 1 && (
        <label className="field query-join">
          <span>条件の組み合わせ</span>
          <select className="input small" aria-label="条件の組み合わせ" value={state.join} onChange={(e) => onChange({ ...state, join: e.target.value as "and" | "or" })}>
            <option value="and">すべての条件に一致（AND）</option>
            <option value="or">いずれかの条件に一致（OR）</option>
          </select>
        </label>
      )}
      {state.conditions.length === 0 && <p className="muted small">条件がありません。「＋ 条件を追加」から作成してください。</p>}
      <div className="query-conditions">
        {state.conditions.map((c, i) => (
          <ConditionRow
            key={i}
            cond={c}
            fields={fields}
            info={info}
            index={i}
            rowLanguage={rowLanguage}
            onChange={(next) => onChange({ ...state, conditions: state.conditions.map((x, j) => (j === i ? next : x)) })}
            onRemove={() => onChange({ ...state, conditions: state.conditions.filter((_, j) => j !== i) })}
          />
        ))}
      </div>
      <button
        type="button"
        className="btn small"
        disabled={!firstField}
        onClick={() => firstField && onChange({ ...state, conditions: [...state.conditions, defaultCondition(firstField, rowLanguage ? ROW_LANGUAGE : undefined)] })}
      >
        ＋ 条件を追加
      </button>
      {built !== "" && (
        <p className="muted small query-preview">
          式: <span className="mono">{built}</span>
        </p>
      )}
    </>
  );
}

export interface SuggestInputProps {
  value: string;
  onChange(value: string): void;
  /** カーソルの位置で入れられるものを返す。 */
  suggest(text: string, caret: number): SuggestResult;
  ariaLabel: string;
  placeholder?: string;
  /** 候補を選んでいないときに Enter を押した（式の確定）。 */
  onSubmit?(): void;
  /** 入力欄を離れた。 */
  onBlur?(): void;
  /** 候補の一覧（`${idBase}s`）と、候補（`${idBase}-0` など）の id の頭。省略すると、重ならない id を付ける。 */
  idBase?: string;
  /** 入力欄に足すクラス。 */
  inputClassName?: string;
}

/**
 * 式の入力欄。カーソルの位置に合わせて、入れられるもの（欄、比べ方、値、and / or。計算式なら、列と演算子）を出す。
 * ↑↓ で選び、Enter / Tab で入れる。Ctrl+Space で出し直し、Escape で閉じる。
 */
export function SuggestInput({ value, onChange, suggest, ariaLabel, placeholder, onSubmit, onBlur, idBase, inputClassName }: SuggestInputProps) {
  const generated = useId();
  const base = idBase ?? `suggest-${generated.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const inputRef = useRef<HTMLInputElement>(null);
  const [result, setResult] = useState<SuggestResult | null>(null);
  // 選んでいる候補。-1 は、どれも選んでいない（式がひと区切り付いた場所。Enter は式の確定になる）。
  const [active, setActive] = useState(0);
  const caretRef = useRef<number | null>(null);
  const refresh = (text: string, caret: number) => {
    const r = suggest(text, caret);
    setResult(r.items.length > 0 ? r : null);
    setActive(r.passive ? -1 : 0);
  };
  // ↑↓ で選んだ候補が、一覧の見えている範囲の外にあれば、見えるところまで一覧をスクロールする。
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (!result || active < 0) return;
    listRef.current?.querySelector<HTMLElement>(`#${base}-${active}`)?.scrollIntoView?.({ block: "nearest" });
  }, [active, result, base]);
  // 候補を入れたあと、カーソルを入れた文字の後ろに置く。
  useLayoutEffect(() => {
    if (caretRef.current === null || !inputRef.current) return;
    inputRef.current.setSelectionRange(caretRef.current, caretRef.current);
    caretRef.current = null;
  }, [value]);
  const accept = (index: number) => {
    const item = result?.items[index];
    if (!result || !item) return;
    const next = applySuggestion(value, result, item);
    caretRef.current = next.caret;
    onChange(next.text);
    refresh(next.text, next.caret);
  };
  return (
    <div className="query-text">
      <input
        ref={inputRef}
        type="text"
        className={`input mono${inputClassName ? ` ${inputClassName}` : ""}`}
        aria-label={ariaLabel}
        role="combobox"
        aria-expanded={result !== null}
        aria-controls={`${base}s`}
        aria-autocomplete="list"
        aria-activedescendant={result && active >= 0 ? `${base}-${active}` : undefined}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          refresh(e.target.value, e.target.selectionStart ?? e.target.value.length);
        }}
        onFocus={(e) => refresh(e.target.value, e.target.selectionStart ?? e.target.value.length)}
        onClick={(e) => refresh(e.currentTarget.value, e.currentTarget.selectionStart ?? e.currentTarget.value.length)}
        onBlur={() => {
          setResult(null);
          onBlur?.();
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === " " && e.ctrlKey) {
            e.preventDefault();
            refresh(value, e.currentTarget.selectionStart ?? value.length);
            return;
          }
          if (!result) {
            if (e.key === "Enter") {
              e.preventDefault();
              onSubmit?.();
            }
            return;
          }
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => Math.min(result.items.length - 1, i + 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => (i <= 0 ? i : i - 1));
          } else if (e.key === "Enter" || e.key === "Tab") {
            if (active >= 0) {
              e.preventDefault();
              accept(active);
            } else if (e.key === "Enter") {
              // どの候補も選んでいないときの Enter は、式の確定。
              e.preventDefault();
              setResult(null);
              onSubmit?.();
            }
          } else if (e.key === "Escape") {
            // 候補だけを閉じる（窓は閉じない）。
            e.preventDefault();
            e.stopPropagation();
            setResult(null);
          }
        }}
      />
      {result && (
        // 一覧を押しても（スクロールバーを含む）、入力欄のフォーカスを失わないようにする。
        <ul ref={listRef} className="query-suggestions" id={`${base}s`} role="listbox" aria-label="入力候補" onMouseDown={(e) => e.preventDefault()}>
          {result.items.map((item, i) => (
            <li
              key={`${item.label}-${i}`}
              id={`${base}-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? "active" : undefined}
              onMouseDown={(e) => {
                e.preventDefault();
                accept(i);
              }}
            >
              <span className="mono">{item.label}</span>
              {item.detail && <span className="muted small">{item.detail}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
