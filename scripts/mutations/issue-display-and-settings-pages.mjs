// 壊し方の一覧: 検証の印の、すぐに出る説明。検証の結果を列で出す表示。設定の画面のページ（項目ごと、プラグインごと）。
// 使い方: node scripts/mutation-check.mjs scripts/mutations/issue-display-and-settings-pages.mjs
// 実装を直して from の文字列が変わったら、ここも合わせる（合わないものは SKIP と出る）。
//
// 入れていない壊し方:
// - 「説明を、待ってから出す」（Tip.tsx の onMouseEnter で、時間を置く）: 入れる行がないので、壊し方として書けない。
//   Tip.test.tsx の「カーソルを合わせたその場で」が、時間を進めずに出ることを確かめる。
const TIP = "apps/web/components/Tip.tsx";
const TIP_TEST = "apps/web/components/Tip.test.tsx";
const CELLS = "apps/web/components/grid/cells.tsx";
const MODEL = "apps/web/lib/client/model.ts";
const PREFS = "apps/web/lib/client/prefs.ts";
const GRID = "apps/web/components/grid/Grid.tsx";
const MENU = "apps/web/components/cell-menu.ts";
const STUDIO = "apps/web/components/Studio.tsx";
const ISSUE_TEST = "apps/web/components/issue-display.test.tsx";
const STUDIO_TEST = "apps/web/components/Studio.test.tsx";
const SETTINGS = "apps/web/components/SettingsDialog.tsx";
const PLUGIN_SETTINGS = "apps/web/components/PluginSettings.tsx";
const SETTINGS_TEST = "apps/web/components/SettingsDialog.test.tsx";
const PLUGIN_TEST = "apps/web/components/plugin-settings.test.tsx";

export default [
  // ---- すぐに出る説明
  { name: "カーソルを合わせても、説明を出さない", file: TIP, from: "        setPos(null);\n        setOpen(true);", to: "        setPos(null);", tests: TIP_TEST },
  { name: "カーソルを離しても、説明を消さない", file: TIP, from: "      onMouseLeave={() => setOpen(false)}", to: "", tests: TIP_TEST },
  { name: "スクロールしても、説明を消さない", file: TIP, from: '    window.addEventListener("scroll", close, true);', to: "", tests: TIP_TEST },
  { name: "どこかを押しても、説明を消さない", file: TIP, from: '    window.addEventListener("mousedown", close, true);', to: "", tests: TIP_TEST },
  { name: "説明を、セルの中に置く（ページの上に置かない）", file: TIP, from: "          </div>,\n          document.body,\n        )}", to: "          </div>,\n          anchor.current ?? document.body,\n        )}", tests: TIP_TEST },
  { name: "下に収まらなくても、印の下に置く", file: TIP, from: "  const top = below + size.height + EDGE <= viewport.height ? below : Math.max(EDGE, anchor.top - GAP - size.height);", to: "  const top = below;", tests: TIP_TEST },
  { name: "右にはみ出しても、左に寄せない", file: TIP, from: "  const left = Math.max(EDGE, Math.min(anchor.left, viewport.width - size.width - EDGE));", to: "  const left = Math.max(EDGE, anchor.left);", tests: TIP_TEST },
  { name: "検証の印の説明に、いちばん重い 1 件だけを出す", file: CELLS, from: "content={<IssueList issues={issues!} />}", to: "content={<IssueList issues={issues!.filter((i) => i.severity === worst).slice(0, 1)} />}", tests: `${ISSUE_TEST} ${STUDIO_TEST}` },

  // ---- 検証の結果を、列で出す
  { name: "知らない出し方を、列として扱う", file: PREFS, from: '  return value === "column" ? "column" : "mark";', to: '  return value === "mark" || value === undefined ? "mark" : "column";', tests: ISSUE_TEST },
  { name: "保存してあった出し方（列）を使わない", file: PREFS, from: '  return value === "column" ? "column" : "mark";', to: '  return "mark";', tests: ISSUE_TEST },
  { name: "出し方が印のときも、検証の列を足す", file: MODEL, from: "      if (input.issueColumn && cols.length > 0) {", to: "      if (cols.length > 0) {", tests: ISSUE_TEST },
  { name: "列をすべて隠した言語にも、検証の列を足す", file: MODEL, from: "      if (input.issueColumn && cols.length > 0) {", to: "      if (input.issueColumn) {", tests: ISSUE_TEST },
  { name: "検証の列を、言語の先頭に置く（本文の右に置かない）", file: MODEL, from: '        const at = cols.reduce((last, c, i) => (c.kind === "text" ? i + 1 : last), 0);', to: "        const at = 0;", tests: ISSUE_TEST },
  { name: "検証の列の幅を、覚えた幅にしない", file: MODEL, from: "width: widths[cellId] ?? DEFAULT_WIDTH.issues, language: l.id });", to: "width: DEFAULT_WIDTH.issues, language: l.id });", tests: ISSUE_TEST },
  { name: "一部の列だけを固定するとき、検証の列を、本文と一緒に固定しない", file: MODEL, from: '    const cols = g.columns.filter((c) => (c.kind === "issues" ? textPinned : ids.includes(c.col.id)));', to: "    const cols = g.columns.filter((c) => ids.includes(c.col.id));", tests: ISSUE_TEST },
  { name: "一部の列だけを固定するとき、本文を固定していなくても、検証の列を固定する", file: MODEL, from: '    const cols = g.columns.filter((c) => (c.kind === "issues" ? textPinned : ids.includes(c.col.id)));', to: '    const cols = g.columns.filter((c) => c.kind === "issues" || ids.includes(c.col.id));', tests: ISSUE_TEST },
  { name: "検証の列で、ほかの列の指摘に、列の名前を添えない", file: MODEL, from: '...(col.kind === "text" ? {} : { column: columnLabel(col) }) });', to: "});", tests: ISSUE_TEST },
  { name: "検証の列の見出しでも、並べ替えできる", file: GRID, from: '        {props.onSort && gc.kind !== "actions" && gc.kind !== "issues" ? (', to: '        {props.onSort && gc.kind !== "actions" ? (', tests: ISSUE_TEST },
  { name: "検証の列のセルをダブルクリックしても、編集画面を開かない", file: GRID, from: '    if (!gc) return;\n    if (openConfigured(rowIndex, colIndex, gc)) return;\n    if (gc.kind === "text" || gc.kind === "issues") props.onOpenEditor(rowIndex, gc);', to: '    if (!gc) return;\n    if (openConfigured(rowIndex, colIndex, gc)) return;\n    if (gc.kind === "text") props.onOpenEditor(rowIndex, gc);', tests: ISSUE_TEST },
  { name: "検証の列のセルに、指摘を出さない", file: CELLS, from: "      return found.length > 0 ? <IssueList issues={found} /> : null;", to: "      return null;", tests: ISSUE_TEST },
  { name: "検証の列のコピーを、空にする", file: MENU, from: '  if (gc.kind === "issues") {\n    return gc.language === undefined', to: '  if (false) {\n    return gc.language === undefined', tests: ISSUE_TEST },
  { name: "検証の列のセルのメニューに、見比べる画面を出す", file: MENU, from: '  if (cellCount === 1 && gc.kind !== "actions" && gc.kind !== "key" && gc.kind !== "issues") {', to: '  if (cellCount === 1 && gc.kind !== "actions" && gc.kind !== "key") {', tests: ISSUE_TEST },
  { name: "検証の列のセルのメニューに、セルが対象のアクションを出す", file: MENU, from: '    ...actionsForColumn(info, gc).filter((a) => gc.kind !== "issues" || a.target === "row"),', to: "    ...actionsForColumn(info, gc),", tests: ISSUE_TEST },
  { name: "選んだ出し方を、表の列に反映しない", file: STUDIO, from: 'hiddenColumns, issueColumn: issueDisplay === "column" }),', to: "hiddenColumns }),", tests: ISSUE_TEST },
  { name: "選んだ出し方を、画面の状態に入れない", file: STUDIO, from: "            onIssueDisplay={(d) => updatePrefs({ issueDisplay: d })}", to: "            onIssueDisplay={() => {}}", tests: ISSUE_TEST },

  // ---- 設定の画面のページ
  { name: "プロジェクト設定のページを選んでも、先頭のページを出す", file: SETTINGS, from: "  const projectPage = projectSections.some((s) => s.id === pages.project) ? pages.project! : projectSections[0]!.id;", to: "  const projectPage = projectSections[0]!.id;", tests: SETTINGS_TEST },
  { name: "プラグインのページを選んでも、先頭のプラグインを出す", file: SETTINGS, from: "  const pluginPage = plugins?.some((p) => p.plugin === pages.plugins) ? pages.plugins : plugins?.[0]?.plugin;", to: "  const pluginPage = plugins?.[0]?.plugin;", tests: `${SETTINGS_TEST} ${PLUGIN_TEST}` },
  { name: "ページを選んでも、その種類に移らない", file: SETTINGS, from: "      setCategory(c);\n      setPages((cur) => ({ ...cur, [c]: id }));", to: "      setPages((cur) => ({ ...cur, [c]: id }));", tests: SETTINGS_TEST },
  { name: "保存していない変更があっても、確かめずにページを移る", file: SETTINGS, from: '  const openPage = (c: "project" | "plugins", id: string) =>\n    guard("move", () => {', to: '  const openPage = (c: "project" | "plugins", id: string) =>\n    (() => {', tests: SETTINGS_TEST },
  { name: "言語のページに、プロジェクト名の欄も出す（1 画面に並べる）", file: SETTINGS, from: '      {section === "ps-sec-name" && (', to: "      {true && (", tests: SETTINGS_TEST },
  { name: "最初のページに、言語の欄も出す（1 画面に並べる）", file: SETTINGS, from: '      {section === "ps-sec-languages" && (', to: "      {true && (", tests: SETTINGS_TEST },
  { name: "最初のページに、検証の欄も出す（1 画面に並べる）", file: SETTINGS, from: '      {section === "ps-sec-validators" && (', to: "      {true && (", tests: SETTINGS_TEST },
  { name: "最初のページに、共有 DB の場所の欄も出す（1 画面に並べる）", file: SETTINGS, from: '      {section === "ps-sec-storage" && (infrastructure ? (', to: "      {true && (infrastructure ? (", tests: SETTINGS_TEST },
  { name: "基盤の設定を見られない人にも、管理者だけのページを並べる", file: SETTINGS, from: "  const projectSections = PROJECT_SECTIONS.filter((s) => infrastructure || !s.infra);", to: "  const projectSections = PROJECT_SECTIONS;", tests: SETTINGS_TEST },
  { name: "開いているページに、印（aria-current）を付けない", file: SETTINGS, from: '                    {...(s.on ? { "aria-current": "page" as const } : {})}', to: "", tests: SETTINGS_TEST },
  { name: "プラグインのページに、すべてのプラグインの欄を並べる", file: PLUGIN_SETTINGS, from: "        .filter((p) => plugin === undefined || p.plugin === plugin)\n", to: "", tests: `${SETTINGS_TEST} ${PLUGIN_TEST}` },
  { name: "渡された一覧があっても、プラグインの設定を、もう一度読み込む", file: PLUGIN_SETTINGS, from: "    if (controlled) return;\n", to: "", tests: PLUGIN_TEST },
];
