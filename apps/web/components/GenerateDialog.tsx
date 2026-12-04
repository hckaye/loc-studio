"use client";
import { useEffect, useRef, useState } from "react";
import type { GenerateParams, GenerateResult } from "@loc-studio/server";
import { Dialog } from "@/components/Dialog";
import { useStudio, useToasts } from "@/components/context";
import { columnLabel, type ColumnDef } from "@/lib/client/model";
import { canRun } from "@/lib/client/permissions";

/*
 * 生成の確認。先に dryRun で件数（全体 / キャッシュ済み / 対象外 / 実行する）を出し、確認してから始める。
 * - 生成器に 1 回で渡す件数（バッチサイズ）は、生成器の既定を入れた状態で出し、ここで変えられる。
 * - キャッシュ済みのセルも、生成し直せる（1 つのセルを選んで開いたときは、初めから生成し直す側にしておく）。
 * - 生成器が、実行のたびに変えられる値（プロンプト、モデルなど）を宣言していれば、入力欄を出す。
 *   変えた値は、この実行だけに使う（generate の overrides）。欄は、生成器の宣言から作る（項目を、画面のコードに決め打ちしない）。
 */

/** バッチサイズに指定できる数の上限（サービス層の上限と同じ。確かめるのはサービス層）。 */
const MAX_BATCH_SIZE = 1000;
/** この実行だけの値を変えてから、件数を数え直すまでの待ち時間（入力のたびに数え直さない）。 */
const RECOUNT_DELAY_MS = 300;

export interface GenerateRequest {
  column: ColumnDef;
  resourceId: string;
  keys: string[];
  languages: string[];
  /** 最初に選んでおく範囲。 */
  scope: GenerateParams["scope"];
}

type ParamDef = NonNullable<GenerateResult["params"]>[number];
type Draft = string | boolean;

const SCOPE_LABEL: Record<GenerateParams["scope"], string> = { cell: "このセル", selection: "選択した行", resource: "このリソース全体", project: "プロジェクト全体" };

/** 入力欄の初めの値（変えなかったときに使う値）。 */
const draftOf = (def: ParamDef): Draft => (def.type === "boolean" ? def.default === true : def.default === undefined ? "" : String(def.default));

/**
 * 入力欄の値のうち、初めの値から変えたものを、この実行だけの値（overrides）にする。数値でない文字は、理由。
 * 文字を空にした欄は、空の文字として送る（生成器が、値なしとして扱う）。
 */
export function overridesFrom(defs: ParamDef[], drafts: Record<string, Draft>): { overrides: Record<string, unknown> } | { error: string } {
  const overrides: Record<string, unknown> = {};
  for (const def of defs) {
    const draft = drafts[def.key];
    if (draft === undefined || draft === draftOf(def)) continue;
    if (def.type === "boolean") overrides[def.key] = draft === true;
    else if (def.type === "number") {
      const n = Number(draft);
      if (String(draft).trim() === "" || !Number.isFinite(n)) return { error: `「${def.label}」は、数値で入力してください。` };
      overrides[def.key] = n;
    } else overrides[def.key] = String(draft);
  }
  return { overrides };
}

export function GenerateDialog({ req, onClose, onStarted }: { req: GenerateRequest; onClose(): void; onStarted(jobId: string | undefined): void }) {
  const { api, info } = useStudio();
  const run = canRun(info);
  const { push, reportError } = useToasts();
  const [scope, setScope] = useState<GenerateParams["scope"]>(req.scope);
  const [counts, setCounts] = useState<{ total: number; cached: number; toRun: number; skipped: number } | null>(null);
  const [busy, setBusy] = useState(false);
  // キャッシュ済みのセルも、生成し直すか。1 つのセルを選んだときは、生成し直すつもりで開くので、初めからオン。
  const [force, setForce] = useState(req.scope === "cell");
  // まとめて送る件数。件数を数えたときに返る、生成器の既定を入れておく（利用者が書き換えたら、そのまま）。
  const [batchText, setBatchText] = useState<string | null>(null);
  const batchValue = batchText === null || batchText.trim() === "" ? undefined : Number(batchText);
  const batchProblem =
    batchValue !== undefined && (!Number.isInteger(batchValue) || batchValue < 1 || batchValue > MAX_BATCH_SIZE) ? `1 以上 ${MAX_BATCH_SIZE} 以下の整数で入力してください。` : undefined;
  // 生成器が宣言した、実行のたびに変えられる値と、その入力欄の値。
  const [defs, setDefs] = useState<ParamDef[] | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const parsed = overridesFrom(defs ?? [], drafts);
  const overrides = "overrides" in parsed ? parsed.overrides : undefined;
  const paramProblem = "error" in parsed ? parsed.error : undefined;
  const overridesKey = overrides ? JSON.stringify(overrides) : null;
  const changedCount = overrides ? Object.keys(overrides).length : 0;

  const params = (dryRun: boolean): GenerateParams => ({
    columnId: req.column.id,
    scope,
    ...(scope !== "project" ? { resourceId: req.resourceId } : {}),
    ...(scope === "cell" || scope === "selection" ? { keys: req.keys } : {}),
    ...(req.column.scope === "language" ? { languages: req.languages } : {}),
    ...(force ? { force: true } : {}),
    ...(overrides && changedCount > 0 ? { overrides } : {}),
    // 件数は、バッチサイズによらない。実行のときだけ渡す。
    ...(!dryRun && batchValue !== undefined ? { batchSize: batchValue } : {}),
    dryRun,
  });

  // 件数を数える。範囲と、生成し直すかどうかは、変えたらすぐ。この実行だけの値は、入力が止まってから。
  // countKey は、数える対象（範囲、生成し直すか、この実行だけの値）。入力に誤りがあるあいだは、数えない（null）。
  const countKey = overridesKey === null ? null : JSON.stringify([scope, force, overridesKey]);
  const [counted, setCounted] = useState<string | null>(null);
  const lastOverrides = useRef<string | null>(null);
  useEffect(() => {
    if (countKey === null) return;
    let alive = true;
    const count = () => {
      setCounts(null);
      api
        .generate(params(true))
        .then((c) => {
          if (!alive) return;
          setCounts({ total: c.total, cached: c.cached, toRun: c.toRun, skipped: c.skipped });
          setBatchText((cur) => cur ?? String(c.batchSize));
          setDefs((cur) => cur ?? c.params ?? []);
          setCounted(countKey);
        })
        .catch((err: unknown) => reportError(err, "件数を数えられませんでした"));
    };
    const typed = lastOverrides.current !== null && lastOverrides.current !== overridesKey;
    lastOverrides.current = overridesKey;
    const timer = typed ? setTimeout(count, RECOUNT_DELAY_MS) : undefined;
    if (!typed) count();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countKey]);
  // 数えた件数が、いまの入力のものか（入力を変えてから数え直すまでは、古い）。
  const upToDate = counts !== null && counted === countKey;

  const start = async () => {
    if (batchProblem !== undefined || paramProblem !== undefined) return;
    setBusy(true);
    try {
      const res = await api.generate(params(false));
      push("info", res.jobId ? "生成を始めました" : `生成しました（${res.toRun} 件）`);
      onStarted(res.jobId);
      onClose();
    } catch (err) {
      reportError(err, "生成を始められませんでした");
    } finally {
      setBusy(false);
    }
  };

  const scopes: GenerateParams["scope"][] = req.keys.length === 1 ? ["cell", "resource", "project"] : req.keys.length > 1 ? ["selection", "resource", "project"] : ["resource", "project"];
  /** 実行するセルがないときの、理由。 */
  const nothing =
    !upToDate || !counts || counts.toRun > 0
      ? undefined
      : counts.total === 0
        ? `この範囲に、生成の対象のセルはありません。${counts.skipped > 0 ? "対象外のセルは、生成器が生成しないとしたセルです（本文が空のセルや、まとめての生成では対象にしないセル）。セルや行を選んで生成すると、対象になるものがあります。" : ""}`
        : "すべてキャッシュ済みです（同じ入力の結果があります）。生成し直すには、下の「キャッシュ済みのセルも、生成し直す」をオンにします。";

  const field = (def: ParamDef) => {
    const id = `generate-param-${def.key}`;
    const draft = drafts[def.key] ?? draftOf(def);
    const set = (value: Draft) => setDrafts((cur) => ({ ...cur, [def.key]: value }));
    const changed = draft !== draftOf(def);
    return (
      <div key={def.key} className="field" data-param={def.key}>
        {def.type === "boolean" ? (
          <label className="check">
            <input id={id} type="checkbox" checked={draft === true} onChange={(e) => set(e.target.checked)} />
            {def.label}
          </label>
        ) : (
          <>
            <label htmlFor={id} className="field-label">
              {def.label}
            </label>
            {def.type === "enum" ? (
              <select id={id} className="input small" value={String(draft)} onChange={(e) => set(e.target.value)}>
                {(def.options ?? []).map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label ?? o.value}
                  </option>
                ))}
              </select>
            ) : def.multiline ? (
              <textarea id={id} className="input small" rows={5} value={String(draft)} onChange={(e) => set(e.target.value)} />
            ) : (
              <input id={id} className="input small" type="text" inputMode={def.type === "number" ? "decimal" : undefined} value={String(draft)} onChange={(e) => set(e.target.value)} />
            )}
          </>
        )}
        {def.description && <p className="muted small">{def.description}</p>}
        {changed && (
          <p className="small" role="note">
            <span className="badge warn">この実行だけ変更</span>{" "}
            <button type="button" className="btn small" aria-label={`${def.label} を、設定の値に戻す`} onClick={() => set(draftOf(def))}>
              設定の値に戻す
            </button>
          </p>
        )}
      </div>
    );
  };

  return (
    <Dialog
      sizeKey="generate"
      title={`生成: ${columnLabel(req.column)}`}
      className="small-dialog"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            キャンセル
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={busy || !run.ok || !upToDate || !counts || counts.toRun === 0 || batchProblem !== undefined || paramProblem !== undefined}
            title={run.reason}
            onClick={() => void start()}
          >
            {upToDate && counts && counts.toRun > 0 ? `${counts.toRun} 件を生成` : "生成"}
          </button>
        </>
      }
    >
      <fieldset className="radio-group">
        <legend>範囲</legend>
        {scopes.map((s) => (
          <label key={s} className="check">
            <input
              type="radio"
              name="gen-scope"
              checked={scope === s}
              onChange={() => {
                setScope(s);
                // まとめての生成では、キャッシュ済みのセルを、初めから生成し直す側にしない（送る件数が増えるため）。
                setForce(s === "cell");
              }}
            />
            {SCOPE_LABEL[s]}
            {s === "selection" ? `（${req.keys.length} 行）` : ""}
          </label>
        ))}
      </fieldset>
      {req.column.scope === "language" && <p className="small muted">対象の言語: {req.languages.join(", ")}</p>}
      {!upToDate || !counts ? (
        <p className="muted small">件数を数えています…</p>
      ) : (
        <>
          <table className="kv" aria-label="生成するセルの件数">
            <tbody>
              <tr>
                <th>全体</th>
                <td>{counts.total} 件</td>
              </tr>
              <tr>
                <th>キャッシュ済み</th>
                <td>
                  {counts.cached} 件（{force ? "生成し直します" : "実行しません"}）
                </td>
              </tr>
              <tr>
                <th>対象外</th>
                <td>{counts.skipped} 件（生成器が、生成しないとしたセル）</td>
              </tr>
              <tr>
                <th>実行する</th>
                <td>
                  <strong>{counts.toRun} 件</strong>
                </td>
              </tr>
            </tbody>
          </table>
          {nothing !== undefined && (
            <p className="small" role="note">
              {nothing}
            </p>
          )}
        </>
      )}
      <label className="check">
        <input type="checkbox" checked={force} onChange={(e) => setForce(e.target.checked)} />
        キャッシュ済みのセルも、生成し直す
      </label>
      <p className="muted small">オンにすると、前に生成した結果のあるセルも、もう一度生成して、結果を置き換えます。</p>
      {defs !== null && defs.length > 0 && (
        <fieldset className="radio-group" aria-label="この実行だけの設定">
          <legend>この実行だけの設定</legend>
          <p className="muted small">ここで変えた値は、この実行だけに使います。いつも使う値は、設定の画面で変えます。</p>
          {defs.map(field)}
          {paramProblem !== undefined && (
            <p className="hint-error" role="alert">
              {paramProblem}
            </p>
          )}
        </fieldset>
      )}
      <div className="field">
        <label htmlFor="generate-batch-size" className="field-label">
          まとめて送る件数（バッチサイズ）
        </label>
        <input
          id="generate-batch-size"
          className="input small"
          type="text"
          inputMode="numeric"
          value={batchText ?? ""}
          aria-invalid={batchProblem !== undefined}
          onChange={(e) => setBatchText(e.target.value)}
        />
        <p className="muted small">生成器に、何件分を 1 回で渡すかです。1 なら 1 件ずつ送ります。空なら、生成器の既定で実行します。</p>
        {batchProblem !== undefined && (
          <p className="hint-error" role="alert">
            {batchProblem}
          </p>
        )}
      </div>
    </Dialog>
  );
}
