// 壊し方の一覧: 独自描画に渡すトークン（CellRenderContext.tokens）、信頼の確認をしない設定（設定ファイルの trust）、
// ツリーをプラグインが出すプロジェクトを信頼したあとの読み直し、読み直したあとに残さない警告、
// 一括アクションの「表示中のすべての言語」の生成、配布物に入れるコマンドライン。
// 使い方: node scripts/mutation-check.mjs scripts/mutations/sample-and-trust.mjs
// 実装を直して from の文字列が変わったら、ここも合わせる（合わないものは SKIP と出る）。
const CELLS = "packages/server/src/cells.ts";
const ROWS = "packages/server/src/rows.ts";
const CONTEXT = "packages/server/src/context.ts";
const CONFIG = "packages/core/src/config.ts";
const PROJECT = "packages/core/src/project.ts";
const SAMPLE_TEST = "packages/server/src/label-json-sample.test.ts";
const STUDIO = "apps/web/components/Studio.tsx";
const RENDERERS = "apps/web/components/grid/renderers.tsx";
const WEB_CELLS = "apps/web/components/grid/cells.tsx";
const OPEN_TEST = "apps/web/components/cell-open.test.tsx";
const MATCH = "apps/web/lib/client/match-actions.ts";
const MATCH_TEST = "apps/web/lib/client/match-actions.test.ts";
const AFTER_PACK = "apps/desktop/scripts/after-pack.cjs";
const AFTER_PACK_TEST = "apps/desktop/scripts/after-pack.test.ts";

export default [
  // ---- サービス層: 独自描画のある列のセルに添えるトークン
  { name: "独自描画のない列のセルにも、トークンを添える", file: CELLS, from: "  const rendered = spec.tokens ? columns.filter((c) => c.renderer !== undefined) : [];", to: "  const rendered = spec.tokens ? columns : [];", tests: SAMPLE_TEST },
  { name: "空の値のセルにも、トークンを添える", file: CELLS, from: 'if (cell && typeof cell.value === "string" && cell.value !== "") cell.tokens', to: 'if (cell && typeof cell.value === "string") cell.tokens', tests: SAMPLE_TEST },
  { name: "トークンを、言語を渡さずに分ける（用語の印が付かない）", file: CELLS, from: "cell.tokens = tk.tokenize(cell.value, lang !== undefined ? ctx.language(lang) : undefined);", to: "cell.tokens = tk.tokenize(cell.value, undefined);", tests: SAMPLE_TEST },
  { name: "表の行に、トークンを添えない", file: ROWS, from: "{ columns: valueColumns(ctx), languages, issues: true, tokens: true });\n  const result: RowsResponse", to: "{ columns: valueColumns(ctx), languages, issues: true });\n  const result: RowsResponse", tests: SAMPLE_TEST },
  // ---- 信頼の確認をしない設定（設定ファイルの trust）
  { name: 'trust: "always" でも、設定とコードの設定の確認をする', file: CONFIG, from: '    if (json["trust"] === "always") trustConfig = undefined;\n', to: "", tests: SAMPLE_TEST },
  { name: 'trust: "always" でも、プラグインの確認をする', file: PROJECT, from: "    ...(opts.trust && !loaded.skipTrust ? { trust: opts.trust } : {}),", to: "    ...(opts.trust ? { trust: opts.trust } : {}),", tests: SAMPLE_TEST },
  { name: "trust を書かないプロジェクトでも、確認をしない", file: CONFIG, from: '    if (json["trust"] === "always") trustConfig = undefined;\n', to: "    trustConfig = undefined;\n", tests: SAMPLE_TEST },
  { name: "trust の、知らない値を通す", file: CONFIG, from: '  if (config.trust !== undefined && config.trust !== "prompt" && config.trust !== "always") {', to: "  if (false) {", tests: SAMPLE_TEST },
  // ---- 読み直したあとに残さない警告
  { name: "読み直す前の警告を、読み直したあとも残す", file: CONTEXT, from: "    this.runtimeWarnings.length = 0;\n", to: "", tests: SAMPLE_TEST },
  // ---- 画面: ツリーをプラグインが出すプロジェクト
  { name: "信頼の確認を待っているあいだも、ツリーの読み込みの失敗を通知に出す", file: STUDIO, from: '      if (!untrustedRef.current) reportError(err, "ツリーの読み込み");', to: '      reportError(err, "ツリーの読み込み");', tests: OPEN_TEST },
  { name: "ツリーの読み込みの失敗を、いつも通知に出さない", file: STUDIO, from: '      if (!untrustedRef.current) reportError(err, "ツリーの読み込み");', to: "", tests: OPEN_TEST },
  { name: "あとからツリーを読めたときに、最初のリソースを開かない", file: STUDIO, from: "      setResourceId((cur) => cur ?? (wanted !== undefined && findNode(t, wanted) ? wanted : firstResource(t)));\n      return t;", to: "      return t;", tests: OPEN_TEST },
  // ---- 画面: 一括アクションの「表示中のすべての言語」
  { name: "生成の選択肢に、「表示中のすべての言語」を足さない", file: MATCH, from: "    if (applicable.length >= 2) {", to: "    if (false) {", tests: MATCH_TEST },
  { name: "言語が 1 つだけの列にも、「表示中のすべての言語」を足す", file: MATCH, from: "    if (applicable.length >= 2) {", to: "    if (applicable.length >= 1) {", tests: MATCH_TEST },
  { name: "「表示中のすべての言語」で、言語を generate に渡さない", file: MATCH, from: "...(choice.languages !== undefined ? { languages: choice.languages } : choice.language !== undefined ? { languages: [choice.language] } : {}),", to: "...(choice.language !== undefined ? { languages: [choice.language] } : {}),", tests: MATCH_TEST },
  // ---- 画面: 通知のタイマー
  { name: "画面を片付けても、通知を消すタイマーを止めない", file: "apps/web/components/context.tsx", from: "      for (const t of pending) clearTimeout(t);\n", to: "", tests: "apps/web/components/context.test.tsx" },
  { name: "警告の通知も、4 秒で消す", file: "apps/web/components/context.tsx", from: "kind === \"warning\" ? 8000 : 4000,", to: "4000,", tests: "apps/web/components/context.test.tsx" },
  { name: "エラーの通知も、自動で消す", file: "apps/web/components/context.tsx", from: "      if (kind !== \"error\" && !action) {", to: "      if (!action) {", tests: "apps/web/components/context.test.tsx" },
  // ---- 配布物: コマンドラインが入っていること
  { name: "配布物に、コマンドラインの入口がなくても通す", file: AFTER_PACK, from: '  "apps/cli/dist/index.js",\n', to: "", tests: AFTER_PACK_TEST },
  { name: "配布物に、コマンドラインの package.json がなくても通す", file: AFTER_PACK, from: '  "apps/cli/package.json",\n', to: "", tests: AFTER_PACK_TEST },
  // ---- 画面: 独自描画に渡すトークン
  { name: "行のセルのトークンを、独自描画に渡さない", file: WEB_CELLS, from: "        ...(cell?.tokens ? { tokens: cell.tokens } : {}),\n", to: "", tests: OPEN_TEST },
  { name: "トークンだけが変わったときに、描き直さない", file: RENDERERS, from: "|${ctx.surface}|${tokenKey(ctx.tokens)}`;", to: "|${ctx.surface}`;", tests: OPEN_TEST },
];
