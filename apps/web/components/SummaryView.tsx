"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { SummaryCalc, SummaryCount, SummaryDef } from "@loc-studio/sdk";
import type { ProjectInfo, RowFilter, SummaryResponse, SummaryTableRow } from "@loc-studio/server";
import { ConditionBuilder, SuggestInput, usePopover } from "@/components/ConditionEditor";
import { useStudio, useToasts } from "@/components/context";
import { BOM, download } from "@/components/SearchView";
import { CALC_TEMPLATES, calcColumns, calcFromTemplate, suggestCalc, type CalcColumn, type CalcTemplate } from "@/lib/client/calc-text";
import { ROW_LANGUAGE, builderToText, defaultCondition, describeCondition, queryFields, suggest, type BuilderState, type QueryFieldInfo } from "@/lib/client/query-text";

/*
 * 集計の画面: いまの絞り込みに合う行を、プロジェクトのすべてのリソースから数える。
 * 言語ごと、または欄の値ごとに区切り、行数と原文の量のほかに、条件式ごとの数（「未翻訳」など）と、
 * それらから計算した列（率、差など）を出す。
 * 表は CSV に保存でき、定義は「★ お気に入り」に保存できる（プロジェクトの設定の favorites にも書ける）。
 * 数え方と計算はサービス層の summary が決める（表、ツリーの件数、コマンドラインの query --count と同じ条件の処理を通る）。
 */

/** 区切りの欄の数の上限（サービス層の上限と同じ）。 */
const MAX_GROUPS = 4;
/** 小数点以下の桁数として選べる値（サービス層は 0〜6 を受け付ける）。 */
const DIGIT_CHOICES = [0, 1, 2, 3, 4];

export interface SummaryViewProps {
  /** 絞り込みの条件（表と同じもの）。合う行だけを数える。 */
  filter: RowFilter;
  /** 対象の言語（表示中の言語）。 */
  languages: string[];
  summary: SummaryDef;
  onSummary(def: SummaryDef): void;
  /** 値が変わったら数え直す（保存や、ほかの人の変更のあと）。 */
  refreshToken: number;
  onClose(): void;
}

const completeCounts = (rows: SummaryCount[]): SummaryCount[] => rows.filter((c) => c.label.trim() !== "" && c.where.trim() !== "").map((c) => ({ label: c.label.trim(), where: c.where }));
const completeCalcs = (rows: SummaryCalc[]): SummaryCalc[] => rows.filter((c) => c.label.trim() !== "" && c.expr.trim() !== "").map((c) => ({ ...c, label: c.label.trim() }));

/** 「選んで作成」: 欄・比べ方・値を選んで、数える条件の条件式を作る小さな窓。 */
function CountBuilder({
  index,
  fields,
  info,
  perLanguage,
  replacing,
  onApply,
}: {
  index: number;
  fields: QueryFieldInfo[];
  info: ProjectInfo;
  perLanguage: boolean;
  /** いまの条件式が空でない（作った式で置き換わる）。 */
  replacing: boolean;
  /** 作った式と、その条件を文にしたもの（見出しの案）。 */
  onApply(where: string, description: string): void;
}) {
  const pop = usePopover();
  const [state, setState] = useState<BuilderState>({ join: "and", conditions: [] });
  const built = builderToText(state, fields);
  const open = () => {
    // 条件がまだなければ、最初の欄の条件を 1 つ置いて始める（前に作った条件があれば、そこから）。
    const first = fields[0];
    if (state.conditions.length === 0 && first) setState({ join: "and", conditions: [defaultCondition(first, perLanguage ? ROW_LANGUAGE : undefined)] });
    pop.setOpen(true);
  };
  return (
    <div className="popover-anchor" ref={pop.ref} onKeyDown={pop.onKeyDown}>
      <button
        type="button"
        className="btn small"
        aria-haspopup="dialog"
        aria-expanded={pop.open}
        aria-label={`数える条件 ${index + 1} を選んで作成`}
        title="列、演算子、値を選んで条件式を作成（式の書き方を覚えていなくても作れます）"
        onClick={() => (pop.open ? pop.setOpen(false) : open())}
      >
        選んで作成 ▾
      </button>
      {pop.open && (
        <div className="popover right query-panel" role="dialog" aria-label={`数える条件 ${index + 1} を選んで作成`}>
          <ConditionBuilder state={state} onChange={setState} fields={fields} info={info} rowLanguage={perLanguage} />
          {replacing && <p className="muted small">入力済みの条件式は、作成した式に置き換わります。</p>}
          <div className="row query-foot">
            <span className="tb-grow" />
            <button type="button" className="btn small" onClick={() => pop.setOpen(false)}>
              キャンセル
            </button>
            <button
              type="button"
              className="btn small primary"
              disabled={built === ""}
              onClick={() => {
                const parts = state.conditions.map((c) => describeCondition(c, fields, info)).filter((t) => t !== "");
                onApply(built, parts.join(state.join === "and" ? " かつ " : " または "));
                pop.setOpen(false);
              }}
            >
              この条件を使う
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** 「率や差を選んで追加」: 計算の形（率、差など）と列を選んで、計算列を作る小さな窓。 */
function CalcTemplateMenu({ columns, taken, onAdd }: { columns: CalcColumn[]; taken: string[]; onAdd(calc: SummaryCalc): void }) {
  const pop = usePopover();
  const [kind, setKind] = useState<CalcTemplate["id"]>("ratio");
  const [a, setA] = useState("");
  const [b, setB] = useState("");
  // 見出しは、選んだ形と列から作る。手で書き換えたら、そのまま使う。
  const [label, setLabel] = useState<string | null>(null);
  const template = CALC_TEMPLATES.find((t) => t.id === kind)!;
  // 選んでいた列がなくなっていたら、選べる列に直す（A は数える条件を優先、B は行数を優先）。
  const columnA = columns.find((c) => c.name === a) ?? columns.find((c) => c.kind === "count") ?? columns[0];
  const columnB = columns.find((c) => c.name === b) ?? columns[0];
  const made = columnA ? calcFromTemplate(kind, columnA, template.needsB ? columnB : undefined, taken) : undefined;
  const finalLabel = (label ?? made?.label ?? "").trim();
  const duplicate = finalLabel !== "" && taken.includes(finalLabel);
  return (
    <div className="popover-anchor" ref={pop.ref} onKeyDown={pop.onKeyDown}>
      <button
        type="button"
        className="btn small"
        aria-haspopup="dialog"
        aria-expanded={pop.open}
        title="率（A ÷ B）、差（A − B）などの形と列を選んで、計算列を追加（式の書き方を覚えていなくても作れます）"
        onClick={() => {
          setLabel(null);
          pop.setOpen(!pop.open);
        }}
      >
        ＋ 率や差を選んで追加 ▾
      </button>
      {pop.open && (
        <div className="popover query-panel summary-calc-menu" role="dialog" aria-label="率や差を選んで追加">
          <label className="field">
            <span>計算の種類</span>
            <select className="input small" aria-label="計算の種類" value={kind} onChange={(e) => (setKind(e.target.value as CalcTemplate["id"]), setLabel(null))}>
              {CALC_TEMPLATES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </label>
          <p className="muted small">{template.description}</p>
          <label className="field">
            <span>A の列</span>
            <select className="input small" aria-label="A の列" value={columnA?.name ?? ""} onChange={(e) => (setA(e.target.value), setLabel(null))}>
              {columns.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          {template.needsB && (
            <label className="field">
              <span>B の列</span>
              <select className="input small" aria-label="B の列" value={columnB?.name ?? ""} onChange={(e) => (setB(e.target.value), setLabel(null))}>
                {columns.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="field">
            <span>列の見出し</span>
            <input type="text" className="input small" aria-label="追加する計算列の見出し" value={label ?? made?.label ?? ""} onChange={(e) => setLabel(e.target.value)} />
          </label>
          {made && (
            <p className="muted small query-preview">
              式: <span className="mono">{made.expr}</span>
              {made.format === "percent" ? "（パーセントで表示）" : ""}
            </p>
          )}
          {!columns.some((c) => c.kind === "count") && <p className="muted small">「数える条件」を追加すると、その数も列として選べます。</p>}
          {duplicate && (
            <p className="hint-error" role="alert">
              同じ見出しの列があります。別の見出しにしてください。
            </p>
          )}
          <div className="row query-foot">
            <span className="tb-grow" />
            <button type="button" className="btn small" onClick={() => pop.setOpen(false)}>
              キャンセル
            </button>
            <button
              type="button"
              className="btn small primary"
              disabled={!made || finalLabel === "" || duplicate}
              onClick={() => {
                if (!made) return;
                onAdd({ ...made, label: finalLabel });
                pop.setOpen(false);
              }}
            >
              追加
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function SummaryView({ filter, languages, summary, onSummary, refreshToken, onClose }: SummaryViewProps) {
  const { api, info } = useStudio();
  const { push, reportError } = useToasts();
  const [result, setResult] = useState<SummaryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const perLanguage = summary.perLanguage === true;
  const groupBy = useMemo(() => summary.groupBy ?? [], [summary.groupBy]);
  const request = useMemo(() => ({ ...filter, languages, ...summary }), [filter, languages, summary]);
  const requestKey = JSON.stringify(request);

  useEffect(() => {
    const n = ++seq.current;
    setLoading(true);
    setError(null);
    api
      .summary(request)
      .then((r) => seq.current === n && setResult(r))
      .catch((err: unknown) => {
        if (seq.current !== n) return;
        setResult(null);
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => seq.current === n && setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, requestKey, refreshToken]);

  // 数える条件と計算列は、書いている途中の行を手元に持ち、欄を離れたとき（Enter でも）に、書き終えた行だけを反映する。
  const [draft, setDraft] = useState<SummaryCount[]>(() => summary.counts ?? []);
  const countsKey = JSON.stringify(summary.counts ?? []);
  useEffect(() => {
    setDraft((cur) => (JSON.stringify(completeCounts(cur)) === countsKey ? cur : (JSON.parse(countsKey) as SummaryCount[])));
  }, [countsKey]);
  const [calcDraft, setCalcDraft] = useState<SummaryCalc[]>(() => summary.calcs ?? []);
  const calcsKey = JSON.stringify(summary.calcs ?? []);
  useEffect(() => {
    setCalcDraft((cur) => (JSON.stringify(completeCalcs(cur)) === calcsKey ? cur : (JSON.parse(calcsKey) as SummaryCalc[])));
  }, [calcsKey]);

  /** 書き終えた行だけを、集計の定義に反映する（変わっていなければ、何もしない）。 */
  const commit = (countRows: SummaryCount[], calcRows: SummaryCalc[]): void => {
    const counts = completeCounts(countRows);
    const calcs = completeCalcs(calcRows);
    if (JSON.stringify(counts) === countsKey && JSON.stringify(calcs) === calcsKey) return;
    const { counts: _counts, calcs: _calcs, ...rest } = summary;
    onSummary({ ...rest, ...(counts.length > 0 ? { counts } : {}), ...(calcs.length > 0 ? { calcs } : {}) });
  };
  const setCount = (i: number, next: SummaryCount): SummaryCount[] => {
    const rows = draft.map((x, j) => (j === i ? next : x));
    setDraft(rows);
    return rows;
  };
  const setCalc = (i: number, next: SummaryCalc): SummaryCalc[] => {
    const rows = calcDraft.map((x, j) => (j === i ? next : x));
    setCalcDraft(rows);
    return rows;
  };

  const fields = useMemo(() => queryFields(info), [info]);
  // 区切りに選べる欄: 値の種類が少ないもの（選択式、問題の重さ、はい／いいえ、問題の種類）と、リソース。
  // 言語ごとの集計では、言語ごとの欄は言語を付けずに選ぶ（その行の言語の値になる）。
  const groupOptions = useMemo(() => {
    const langLabel = (id: string) => info.languages.find((l) => l.id === id)?.label ?? id;
    const out: { value: string; label: string }[] = [];
    for (const f of fields) {
      if (f.name === "resource") out.push({ value: f.name, label: "リソース" });
      if (!["enum", "severity", "flag", "boolean", "code"].includes(f.type)) continue;
      if (!f.perLanguage || perLanguage) out.push({ value: f.name, label: f.label });
      else for (const l of f.languages.filter((id) => languages.includes(id))) out.push({ value: `${f.name}@${l}`, label: `${f.label}（${langLabel(l)}）` });
    }
    return out;
  }, [fields, info.languages, languages, perLanguage]);

  const setGroupBy = (next: string[]): void => {
    const { groupBy: _old, ...rest } = summary;
    onSummary({ ...rest, ...(next.length > 0 ? { groupBy: next } : {}) });
  };
  /** 言語ごとの集計を切り替える。区切りの欄は、切り替えたあとも使える書き方に直す（使えないものは外す）。 */
  const setPerLanguage = (on: boolean): void => {
    const next = groupBy.flatMap((g) => {
      const name = g.split("@")[0]!;
      const field = fields.find((f) => f.name === name);
      if (!field?.perLanguage) return [g];
      // 言語ごとにするときは、言語を外す。やめるときは、言語の付いていない欄は 1 つの値に決まらないので外す。
      if (on) return [name];
      return g.includes("@") ? [g] : [];
    });
    const { groupBy: _g, perLanguage: _p, ...rest } = summary;
    const unique = [...new Set(next)];
    onSummary({ ...rest, ...(on ? { perLanguage: true } : {}), ...(unique.length > 0 ? { groupBy: unique } : {}) });
  };

  const exportTable = async (how: "csv" | "copy") => {
    try {
      const r = await api.exportSummary({ ...request, format: how === "csv" ? "csv" : "tsv" });
      if (how === "csv") {
        // 表計算ソフトが文字コードを見分けられるよう、先頭に BOM を付ける。
        download("loc-studio-summary.csv", BOM + r.text, "text/csv;charset=utf-8");
        push("success", `集計 ${r.rows.toLocaleString()} 行を CSV に書き出しました`);
      } else {
        await navigator.clipboard.writeText(r.text);
        push("success", `集計 ${r.rows.toLocaleString()} 行をコピーしました（TSV 形式）`);
      }
    } catch (err) {
      reportError(err, "書き出せませんでした");
    }
  };

  const filtering = Object.keys(filter).length > 0;
  const cell = (row: SummaryTableRow, i: number): string => {
    const v = row.values[i];
    // 計算列は、サーバーが桁をそろえた文字（百分率は %、値なしは -）をそのまま出す。
    if (result?.columns[i]?.kind === "calc") return row.labels[i] ?? "";
    return typeof v === "number" ? v.toLocaleString() : (row.labels[i] ?? "");
  };
  const isNumber = (i: number): boolean => {
    const kind = result?.columns[i]?.kind;
    return kind !== "language" && kind !== "group";
  };
  /** 計算列の見出しに出す説明（計算式）。 */
  const columnTitle = (i: number): string | undefined => {
    const column = result?.columns[i];
    const calc = column?.kind === "calc" ? (summary.calcs ?? []).find((c) => c.label === column.id) : undefined;
    return calc ? `計算式: ${calc.expr}` : undefined;
  };

  // 計算式に書ける列。数える条件は、書き終えて反映したものだけ（集計の定義と同じ）。
  const committed = useMemo(() => ({ counts: summary.counts ?? [], calcs: summary.calcs ?? [] }), [summary.counts, summary.calcs]);
  const takenLabels = [...committed.counts.map((c) => c.label), ...committed.calcs.map((c) => c.label)];

  return (
    <div className="search-view summary-view" role="region" aria-label="集計">
      <div className="search-view-head">
        <strong>集計（プロジェクト全体）</strong>
        <span className="muted small">{filtering ? "現在の絞り込み条件に一致する行を全リソースから集計しています。" : "全リソースのすべての行を集計しています（上のツールバーで絞り込み可能）。"}</span>
        <span className="tb-grow" />
        <button type="button" className="btn small" onClick={onClose}>
          表に戻る
        </button>
      </div>

      <section className="summary-def" aria-label="集計の定義">
        <div className="row">
          <strong>区切り</strong>
          <label className="check" title="表示中の言語を 1 つずつ集計し、言語ごとの行を出力する。条件式と区切りの、言語を省略した列は、その行の言語の列になる">
            <input type="checkbox" checked={perLanguage} onChange={(e) => setPerLanguage(e.target.checked)} />
            言語ごとに集計
          </label>
          {Array.from({ length: Math.min(MAX_GROUPS, groupBy.length + 1) }, (_, i) => (
            <select
              key={i}
              className="input small"
              aria-label={`集計の区切り（${i + 1} つ目）`}
              value={groupBy[i] ?? ""}
              onChange={(e) => setGroupBy([...groupBy.slice(0, i), ...(e.target.value ? [e.target.value] : []), ...groupBy.slice(i + 1)])}
            >
              <option value="">{i === 0 ? "列の値で区切らない" : "追加の区切りなし"}</option>
              {groupOptions
                .filter((o) => o.value === groupBy[i] || !groupBy.includes(o.value))
                .map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              {/* 選択肢にない区切り（設定のお気に入りに書いた欄など）も、選んだまま出す。 */}
              {groupBy[i] !== undefined && !groupOptions.some((o) => o.value === groupBy[i]) && <option value={groupBy[i]}>{groupBy[i]}</option>}
            </select>
          ))}
        </div>

        <div className="summary-counts" role="group" aria-label="数える条件">
          <div className="row">
            <strong>数える条件</strong>
            <span className="muted small">
              条件に一致する行の数を、列として追加します。条件式は「選んで作成」で作るか、直接入力します（入力候補あり。例: {perLanguage ? "text is not empty" : "text@any is empty"}）。
            </span>
          </div>
          {draft.map((c, i) => (
            <div key={i} className="row summary-count">
              <input
                type="text"
                className="input small summary-count-label"
                aria-label={`数える条件 ${i + 1} の見出し`}
                placeholder="見出し（例: 未翻訳）"
                value={c.label}
                onChange={(e) => setCount(i, { ...c, label: e.target.value })}
                onBlur={() => commit(draft, calcDraft)}
                onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && commit(draft, calcDraft)}
              />
              <div className="summary-count-where">
                <SuggestInput
                  value={c.where}
                  onChange={(v) => setCount(i, { ...c, where: v })}
                  suggest={(text, caret) => suggest(text, caret, fields, info, { rowLanguage: perLanguage })}
                  ariaLabel={`数える条件 ${i + 1} の条件式`}
                  placeholder="条件式（入力すると候補が出ます）"
                  inputClassName="small"
                  onBlur={() => commit(draft, calcDraft)}
                  onSubmit={() => commit(draft, calcDraft)}
                />
              </div>
              <CountBuilder
                index={i}
                fields={fields}
                info={info}
                perLanguage={perLanguage}
                replacing={c.where.trim() !== ""}
                onApply={(where, description) => commit(setCount(i, { label: c.label.trim() === "" ? description : c.label, where }), calcDraft)}
              />
              <button
                type="button"
                className="btn small"
                aria-label={`数える条件 ${i + 1} を削除`}
                onClick={() => {
                  const next = draft.filter((_, j) => j !== i);
                  setDraft(next);
                  commit(next, calcDraft);
                }}
              >
                削除
              </button>
            </div>
          ))}
          <div className="row">
            <button type="button" className="btn small" onClick={() => setDraft([...draft, { label: "", where: "" }])}>
              ＋ 数える条件を追加
            </button>
          </div>
        </div>

        <div className="summary-counts" role="group" aria-label="計算列">
          <div className="row">
            <strong>計算列</strong>
            <span className="muted small">行数や「数える条件」の数から、率や差を計算した列を追加します。「率や差を選んで追加」で作るか、計算式を直接入力します（入力候補あり。例: 翻訳済み / rows）。</span>
          </div>
          {calcDraft.map((c, i) => (
            <div key={i} className="row summary-count">
              <input
                type="text"
                className="input small summary-count-label"
                aria-label={`計算列 ${i + 1} の見出し`}
                placeholder="見出し（例: 翻訳率）"
                value={c.label}
                onChange={(e) => setCalc(i, { ...c, label: e.target.value })}
                onBlur={() => commit(draft, calcDraft)}
                onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && commit(draft, calcDraft)}
              />
              <div className="summary-count-where">
                <SuggestInput
                  value={c.expr}
                  onChange={(v) => setCalc(i, { ...c, expr: v })}
                  suggest={(text, caret) =>
                    suggestCalc(
                      text,
                      caret,
                      // 自分自身は、候補に出さない。
                      calcColumns(committed).filter((col) => !(col.kind === "calc" && col.name === c.label.trim())),
                    )
                  }
                  ariaLabel={`計算列 ${i + 1} の計算式`}
                  placeholder="計算式（入力すると候補が出ます）"
                  inputClassName="small"
                  onBlur={() => commit(draft, calcDraft)}
                  onSubmit={() => commit(draft, calcDraft)}
                />
              </div>
              <select
                className="input small"
                aria-label={`計算列 ${i + 1} の表示形式`}
                title="結果の表示形式。パーセントは、0.5 を 50.0% と表示"
                value={c.format === "percent" ? "percent" : "number"}
                onChange={(e) => {
                  const { format: _format, ...rest } = c;
                  commit(draft, setCalc(i, e.target.value === "percent" ? { ...rest, format: "percent" } : rest));
                }}
              >
                <option value="number">数値</option>
                <option value="percent">パーセント</option>
              </select>
              <select
                className="input small"
                aria-label={`計算列 ${i + 1} の小数の桁数`}
                title="小数点以下の桁数。「自動」は、パーセントが 1 桁、数値が 2 桁まで"
                value={c.digits === undefined ? "" : String(c.digits)}
                onChange={(e) => {
                  const { digits: _digits, ...rest } = c;
                  commit(draft, setCalc(i, e.target.value === "" ? rest : { ...rest, digits: Number(e.target.value) }));
                }}
              >
                <option value="">小数: 自動</option>
                {[...new Set([...DIGIT_CHOICES, ...(c.digits !== undefined ? [c.digits] : [])])]
                  .sort((x, y) => x - y)
                  .map((d) => (
                    <option key={d} value={d}>
                      小数: {d} 桁
                    </option>
                  ))}
              </select>
              <button
                type="button"
                className="btn small"
                aria-label={`計算列 ${i + 1} を削除`}
                onClick={() => {
                  const next = calcDraft.filter((_, j) => j !== i);
                  setCalcDraft(next);
                  commit(draft, next);
                }}
              >
                削除
              </button>
            </div>
          ))}
          <div className="row">
            <CalcTemplateMenu
              columns={calcColumns(committed)}
              taken={takenLabels}
              onAdd={(calc) => {
                const next = [...calcDraft, calc];
                setCalcDraft(next);
                commit(draft, next);
              }}
            />
            <button type="button" className="btn small" title="計算式を直接入力する行を追加" onClick={() => setCalcDraft([...calcDraft, { label: "", expr: "" }])}>
              ＋ 計算式を入力して追加
            </button>
          </div>
        </div>
      </section>

      {error !== null && (
        <p className="hint-error" role="alert">
          {error}
        </p>
      )}
      {result && result.unreadable.length > 0 && (
        <p className="hint-error" role="alert">
          読み込めなかったリソースが {result.unreadable.length} 件あります（集計対象外）: {result.unreadable.map((u) => u.path).join("、")}
        </p>
      )}

      <section className="search-view-rows" aria-label="集計の結果">
        <div className="row">
          <strong>結果</strong>
          <button type="button" className="btn small" disabled={!result} onClick={() => void exportTable("csv")}>
            集計を CSV に保存
          </button>
          <button type="button" className="btn small" disabled={!result} onClick={() => void exportTable("copy")}>
            集計をコピー
          </button>
          {loading && <span className="spinner small" aria-label="集計中" />}
          <span className="muted small">この集計は「★ お気に入り」に保存できます（ツールバーにボタンとして出すこともできます）。</span>
        </div>
        {result && (
          <div className="search-table-wrap">
            <table className="search-table groups" aria-label="集計表">
              <thead>
                <tr>
                  {result.columns.map((c, i) => (
                    <th key={i} scope="col" className={isNumber(i) ? "num" : undefined} title={columnTitle(i)}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {result.rows.map((row, r) => (
                  <tr key={r}>
                    {result.columns.map((_, i) => (
                      <td key={i} className={isNumber(i) ? "num" : undefined}>
                        {cell(row, i)}
                      </td>
                    ))}
                  </tr>
                ))}
                {result.rows.length === 0 && (
                  <tr>
                    <td colSpan={result.columns.length} className="muted">
                      条件に一致する行がありません。
                    </td>
                  </tr>
                )}
              </tbody>
              {result.rows.length > 1 && (
                <tfoot>
                  <tr className="summary-total">
                    {result.columns.map((_, i) => (
                      <td key={i} className={isNumber(i) ? "num" : undefined}>
                        {cell(result.total, i)}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
        {!result && loading && <p className="muted">集計中…</p>}
      </section>
    </div>
  );
}
