// 壊し方の一覧: 画面の使い勝手（設定の画面の、保存していない変更の確認。下のバーの検証の結果と、設定とファイルの警告。
// 元に戻す・やり直す。列の表示の「本文だけを表示」）。
// 使い方: node scripts/mutation-check.mjs scripts/mutations/usability.mjs
// 実装を直して from の文字列が変わったら、ここも合わせる（合わないものは SKIP と出る）。
//
// 入れていない壊し方:
// - 「覚えておく数（UNDO_LIMIT）」を変える: テストは定数から件数を作るので、値そのものを変えても通る。上限で古いものから捨てることは、件数の差で確かめている。
const UNSAVED = "apps/web/components/unsaved.tsx";
const SETTINGS = "apps/web/components/SettingsDialog.tsx";
const SETTINGS_TEST = "apps/web/components/SettingsDialog.test.tsx";
const STUDIO = "apps/web/components/Studio.tsx";
const UNDO = "apps/web/lib/client/undo.ts";
const UNDO_TEST = "apps/web/lib/client/undo.test.ts";
const UNDO_UI_TEST = "apps/web/components/undo-ui.test.tsx";
const STATUS_TEST = "apps/web/components/status-bar.test.tsx";

export default [
  // ---- 設定の画面の、保存していない変更の確認
  { name: "閉じるときに確かめない", file: SETTINGS, from: "      onClose={() => guard(\"close\", onClose)}", to: "      onClose={onClose}", tests: SETTINGS_TEST },
  { name: "設定する場所を移るときに確かめない", file: SETTINGS, from: "onClick={() => scope !== s.id && guard(\"move\", () => setScope(s.id))}", to: "onClick={() => setScope(s.id)}", tests: SETTINGS_TEST },
  { name: "保存していない変更がなくても確かめる", file: SETTINGS, from: "    if (unsaved.current().length === 0) return run();", to: "", tests: SETTINGS_TEST },
  { name: "欄が消えても届け出を取り下げない", file: UNSAVED, from: "    return () => report(id, null);", to: "", tests: SETTINGS_TEST },
  { name: "言語の欄が、保存していない変更を届けない", file: "apps/web/components/ProjectConfigEditors.tsx", from: "  useUnsaved(\"言語\", !same(draft, languages) || newId.trim() !== \"\" || newLabel.trim() !== \"\");", to: "", tests: SETTINGS_TEST },
  { name: "設定を読み直しても、欄が前の値のまま", file: UNSAVED, from: "  if (!Object.is(state.base, saved)) {", to: "  if (false) {", tests: `${SETTINGS_TEST} apps/web/components/unsaved.test.tsx` },
  { name: "保存済みの値が変わっても編集中の値を捨てず、前の値に戻ると出し直す", file: UNSAVED, from: "    setState({ base: saved, value: saved });\n    return [saved, set];", to: "    return [saved, set];", tests: "apps/web/components/unsaved.test.tsx" },
  // ---- 下のバー
  { name: "検証の結果を出さない", file: STUDIO, from: "        {showResourceIssues && resourceId && resourceIssues?.resourceId === resourceId && (", to: "        {false && (", tests: STATUS_TEST },
  { name: "検証の結果を押しても絞り込まない", file: STUDIO, from: "            onClick={() => setFilters((f) => ({ ...f, onlyIssues: !f.onlyIssues }))}", to: "            onClick={() => undefined}", tests: STATUS_TEST },
  { name: "設定とファイルの警告を「問題なし」と出す", file: STUDIO, from: "            ? \"設定とファイルの警告: なし\"", to: "            ? \"問題なし\"", tests: STATUS_TEST },
  // ---- 元に戻す・やり直す
  { name: "ほかの人が変えた値も戻す", file: UNDO, from: "        if (!sameValue(current?.value, from)) {", to: "        if (false) {", tests: UNDO_TEST },
  { name: "列の値を戻すときに版を添えない", file: UNDO, from: "...(current?.version !== undefined ? { expectedVersion: current.version } : {}) });", to: "});", tests: UNDO_TEST },
  { name: "本文を戻すときに baseValue を添えない", file: UNDO, from: "value: to as string, baseValue: from as string });", to: "value: to as string });", tests: UNDO_TEST },
  { name: "新しい変更を覚えても、やり直す側を捨てない", file: UNDO, from: "  return { undo: [...stacks.undo, { ...entry, changes }].slice(-UNDO_LIMIT), redo: [] };", to: "  return { undo: [...stacks.undo, { ...entry, changes }].slice(-UNDO_LIMIT), redo: stacks.redo };", tests: UNDO_TEST },
  { name: "元に戻した記録を、やり直す側に移さない", file: UNDO, from: "  return direction === \"undo\" ? { undo: rest, redo: [...stacks.redo, entry] }", to: "  return direction === \"undo\" ? { undo: rest, redo: stacks.redo }", tests: `${UNDO_TEST} ${UNDO_UI_TEST}` },
  { name: "列の値を変えても覚えない", file: STUDIO, from: "        recordUndo({ resourceId, label: cellLabel(row.key, gc), changes:", to: "        void ({ resourceId, label: cellLabel(row.key, gc), changes:", tests: UNDO_UI_TEST },
  { name: "入力欄の中の Ctrl+Z でも表の変更を戻す", file: STUDIO, from: "        if (anyDialog || target?.closest?.(\"input, textarea, select, [contenteditable='true']\")) return;", to: "        if (anyDialog) return;", tests: UNDO_UI_TEST },
  { name: "Ctrl+Y でやり直さない（元に戻す）", file: STUDIO, from: "        void runUndo(k === \"y\" || e.shiftKey ? \"redo\" : \"undo\");", to: "        void runUndo(e.shiftKey ? \"redo\" : \"undo\");", tests: UNDO_UI_TEST },
  { name: "本文を確定しても、前後の本文を知らせない", file: "apps/web/components/EditModal.tsx", from: "        props.onTextChanged?.(row.key, base ?? initial, draft);", to: "", tests: "apps/web/components/EditModal.test.tsx" },
  // ---- 本文だけを表示
  { name: "「本文だけを表示」で、本文の列も隠す", file: "apps/web/components/FindBar.tsx", from: "  const textOnly = hideable.filter((c) => c.kind !== \"text\").map((c) => c.id);", to: "  const textOnly = hideable.map((c) => c.id);", tests: "apps/web/components/find.test.tsx" },
];
