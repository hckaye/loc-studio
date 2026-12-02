"use client";
import { createContext, useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

/*
 * 保存していない編集の届け出。設定の画面の欄は、それぞれ手元で編集してから「保存」で書くので、
 * 閉じたり別の場所に移ったりすると、保存していない編集が消える。欄は useUnsaved で「保存していない編集がある」ことを届け、
 * 画面（設定の画面）は、閉じる前や移る前に確かめる。
 */

type Report = (id: string, label: string | null) => void;

const UnsavedContext = createContext<Report | null>(null);

/**
 * 保存していない編集があることを届ける（dirty が false か、欄が消えたら取り下げる）。label は確認に出す欄の名前。
 * 描いた直後（useLayoutEffect）に届けるので、画面に出ている欄の値と、届け出が食い違う時間がない。
 */
export function useUnsaved(label: string, dirty: boolean): void {
  const report = useContext(UnsavedContext);
  const id = useId();
  useLayoutEffect(() => {
    if (!report) return;
    report(id, dirty ? label : null);
    return () => report(id, null);
  }, [report, id, label, dirty]);
}

/**
 * 保存済みの値（saved）から始まる、編集中の値。saved が変わったら（保存したあと、設定を読み直したあと）、編集中の値も saved にする。
 * 描く途中で決めるので、読み直した直後に古い値のまま「保存していない変更あり」になる瞬間がない。
 * saved が変わったときは、編集中の値を捨てる（あとで saved が前の値に戻っても、捨てた編集を出し直さない）。
 */
export function useDraft<T>(saved: T): [T, (value: T) => void] {
  const [state, setState] = useState({ base: saved, value: saved });
  const set = (next: T) => setState({ base: saved, value: next });
  if (!Object.is(state.base, saved)) {
    // 描く途中で状態を直す（React はこの描画を捨てて、直した状態で描き直す）。
    setState({ base: saved, value: saved });
    return [saved, set];
  }
  return [state.value, set];
}

/**
 * 届けられた欄の名前。labels は描くための値（重なりを除き、届いた順）、current() はいまの届け出をその場で読む
 * （押された操作の判定に使う。描き直しを待たない）。
 */
export function useUnsavedRegistry(): { labels: string[]; current(): string[]; Provider: (props: { children: ReactNode }) => ReactNode } {
  const entries = useRef(new Map<string, string>());
  const [version, setVersion] = useState(0);
  const report = useCallback<Report>((id, label) => {
    const map = entries.current;
    if ((map.get(id) ?? null) === label) return;
    if (label === null) map.delete(id);
    else map.set(id, label);
    setVersion((v) => v + 1);
  }, []);
  const current = useCallback(() => [...new Set(entries.current.values())], []);
  // version が変わるたびに、描くための一覧を作り直す。
  const labels = useMemo(() => current(), [current, version]);
  const Provider = useMemo(() => {
    const P = ({ children }: { children: ReactNode }) => <UnsavedContext.Provider value={report}>{children}</UnsavedContext.Provider>;
    return P;
  }, [report]);
  return { labels, current, Provider };
}
