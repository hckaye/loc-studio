"use client";
import { useEffect, useState } from "react";
import type { ProjectInfo, RowInfo, WorkspaceApi } from "@loc-studio/server";
import type { ClientApi } from "@/lib/client/api";
import { baseOf, cellIdOf, columnLabel, displayValue, textValue, type ColumnDef, type LanguageDef } from "@/lib/client/model";

/*
 * 参照欄の部品。本文の編集画面（EditModal）と、見比べる画面（CellViewDialog）が使う。
 * - 参照に並べる言語の値（基になる言語の値と、設定の editor.referenceLanguages）。
 * - 値を、記法のトークン（変数・タグ・制御コード・用語）に分けて色を付けて出す。
 */

export type Token = Awaited<ReturnType<WorkspaceApi["tokens"]>>[number][number];

/** 参照の値のトークンを覚える鍵（用語は言語ごとに違うので、言語を入れる）。 */
export const refKey = (language: string | undefined, text: string): string => `${language ?? ""}\u0000${text}`;

/**
 * 値を、変数・タグ・制御コード・用語に色を付けて出す（トークンがまだなければ、そのまま出す）。
 * termTitle は、用語にマウスを置いたときに出す説明（訳語など）。
 */
export function TokenText({ text, tokens, termTitle }: { text: string; tokens: Token[] | undefined; termTitle?: (t: Token) => string | undefined }) {
  if (!tokens) return <>{text}</>;
  return (
    <>
      {tokens.map((t, i) =>
        t.term ? (
          <span key={i} className="tok tok-term" data-token="term" title={termTitle?.(t) ?? "用語集の用語"}>
            {t.value}
          </span>
        ) : t.kind === "text" ? (
          <span key={i}>{t.value}</span>
        ) : (
          <span key={i} className={`tok tok-${t.kind}`} data-token={t.kind}>
            {t.value}
          </span>
        ),
      )}
    </>
  );
}

/** 参照欄に並べる、言語の値の 1 つ。 */
export interface ReferenceItem {
  key: string;
  label: string;
  /** 名前の横に出す補足（「（基になる言語）」など）。 */
  note?: string;
  /** 値の言語（書字方向と、用語の色分けに使う）。 */
  language: LanguageDef;
  /** 値を文字にしたもの。行をまだ読み込んでいなければ undefined。 */
  text: string | undefined;
  /** 基の値（その言語の basedOn と basedOnColumn が指す値）。 */
  base: boolean;
}

/**
 * 参照欄に並べる言語の値: 基になる言語の値（言語の「基にする列」があればその列、なければ本文）と、
 * 設定の editor.referenceLanguages の本文（編集中の言語と、重なりは除く）。
 */
export function referenceLanguageItems(info: ProjectInfo, language: LanguageDef, textColumn: ColumnDef, detail: RowInfo | undefined): ReferenceItem[] {
  const items: ReferenceItem[] = [];
  const base = baseOf(info, language, textColumn);
  if (base) {
    const cell = detail?.cells[base.cellId];
    items.push({
      key: `base:${base.cellId}`,
      label: !base.custom ? base.language.label : base.column.scope === "language" ? `${base.language.label} / ${columnLabel(base.column)}` : columnLabel(base.column),
      note: base.custom ? "（基になる列）" : "（基になる言語）",
      language: base.language,
      text: detail ? (base.custom ? displayValue(cell?.value) : textValue(cell)) : undefined,
      base: true,
    });
  }
  const seen = new Set<string>(base && !base.custom ? [base.language.id] : []);
  for (const id of info.editor.referenceLanguages) {
    if (id === language.id || seen.has(id)) continue;
    seen.add(id);
    const l = info.languages.find((x) => x.id === id);
    if (!l) continue;
    items.push({ key: `lang:${l.id}`, label: l.label, language: l, text: detail ? textValue(detail.cells[cellIdOf(textColumn, l.id)]) : undefined, base: false });
  }
  return items;
}

/**
 * 値のトークンを読む（refKey(言語, 値) → トークン）。空の値は頼まない。用語は言語ごとに探すので、言語ごとに分けて頼む。
 */
export function useTokens(
  api: ClientApi,
  resourceId: string,
  items: { language?: string | undefined; text: string }[],
  onError: (err: unknown) => void,
): Record<string, Token[]> {
  const [tokens, setTokens] = useState<Record<string, Token[]>>({});
  const wanted = items.filter((r) => r.text !== "");
  const key = wanted.map((r) => refKey(r.language, r.text)).join("\u0001");
  useEffect(() => {
    if (wanted.length === 0) return;
    let cancelled = false;
    Promise.all(wanted.map((r) => api.tokens({ resourceId, texts: [r.text], ...(r.language !== undefined ? { language: r.language } : {}) })))
      .then((lists) => {
        if (!cancelled) setTokens(Object.fromEntries(wanted.map((r, i) => [refKey(r.language, r.text), lists[i]?.[0] ?? []])));
      })
      .catch((err: unknown) => {
        if (!cancelled) onError(err);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, resourceId, key]);
  return tokens;
}
