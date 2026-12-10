// 壊し方の一覧: 使わない部品を出さない（設定の ui.hide と、設定の toolbar の hide）、プロジェクトのお気に入り（設定の favorites）とツールバーのボタン・パネル、
// 集計（summary）、ツールバーに並べる部品（設定の toolbar の show / hide / base。標準の部品は同梱のプラグインの部品）、サンプルの「逆翻訳が必要」「逆翻訳済み」。
// 使い方: node scripts/mutation-check.mjs scripts/mutations/workflow-ui.mjs
// 実装を直して from の文字列が変わったら、ここも合わせる（合わないものは SKIP と出る）。
//
// 入れていない壊し方:
// - 「区切りがないときに、合う行が 0 でも 1 行出す」を、言語ごとでない集計で外すこと: 合計の行と同じ数になるだけで、画面の表は「一致する行がありません」に
//   変わるが、それを確かめるのは言語ごとの集計のテスト（下の「行のない言語を出さない」）で足りる。
const SUMMARY = "packages/server/src/summary-api.ts";
const UI_CONFIG = "packages/core/src/ui-config.ts";
const INFO = "packages/server/src/plugins-api.ts";
const MODULES = "packages/server/src/renderers.ts";
const LOADER = "packages/core/src/plugin-loader.ts";
const ARGS = "apps/cli/src/args.ts";
const PARTS = "apps/web/lib/client/ui-parts.ts";
const TOOLBAR = "apps/web/components/Toolbar.tsx";
const TREE = "apps/web/components/ResourceTree.tsx";
const STUDIO = "apps/web/components/Studio.tsx";
const VIEW = "apps/web/components/SummaryView.tsx";
const ITEMS = "apps/web/components/ToolbarPlugins.tsx";
const BUILTIN = "packages/builtin/src/index.ts";
const BUILTIN_TEST = "packages/builtin/src/toolbar.test.ts";
const SAMPLE = "sample_projects/label-json/loc-studio-plugins/labeljson/index.ts";
const SERVER_TEST = "packages/server/src/summary.test.ts";
const SAMPLE_TEST = "packages/server/src/label-json-sample.test.ts";
const LOADER_TEST = "packages/core/src/plugin-loader.test.ts";
const CLI_TEST = "apps/cli/src/batch.test.ts";
const WEB_TEST = "apps/web/components/workflow-ui.test.tsx";
const CALC = "packages/core/src/summary-calc.ts";
const CALC_TEST = "packages/core/src/summary-calc.test.ts";
const BATCH = "apps/cli/src/batch.ts";
const QUERY_TEXT = "apps/web/lib/client/query-text.ts";
const QUERY_TEXT_TEST = "apps/web/lib/client/query-text.test.ts";
const CALC_TEXT = "apps/web/lib/client/calc-text.ts";
const CALC_TEXT_TEST = "apps/web/lib/client/calc-text.test.ts";
const EDITOR = "apps/web/components/ConditionEditor.tsx";
const FIND_TEST = "apps/web/components/find.test.tsx";

export default [
  // ---- サービス層: 集計
  { name: "言語ごとの集計を、全体で 1 つの集計にする", file: SUMMARY, from: "  const passes = def.perLanguage === true ? languages.map((l) => preparePass(ctx, req, def, [l], l)) : [preparePass(ctx, req, def, languages, undefined)];", to: "  const passes = [preparePass(ctx, req, def, languages, undefined)];", tests: SERVER_TEST },
  { name: "区切りがないとき、合う行のない言語を出さない", file: SUMMARY, from: "    if (pass.groupFields.length === 0) bucketOf([]);", to: "", tests: SERVER_TEST },
  { name: "数える条件に合わない行も数える", file: SUMMARY, from: "          if (c.test(row)) bucket.counts[j]!++;", to: "          bucket.counts[j]!++;", tests: SERVER_TEST },
  { name: "集計の空の値を、1 つの組にまとめない", file: SUMMARY, from: "            return isEmptyGroupValue(v) ? null : v;", to: "            return v;", tests: SERVER_TEST },
  { name: "集計の行を、選択肢の順に並べない", file: SUMMARY, from: "        if (c !== 0) return c;", to: "        if (c !== 0) return -c;", tests: SERVER_TEST },
  { name: "合計に、条件ごとの数を足さない", file: SUMMARY, from: "  from.counts.forEach((n, j) => (into.counts[j]! += n));", to: "", tests: SERVER_TEST },
  { name: "合計に、行数を足さない", file: SUMMARY, from: "  into.rows += from.rows;", to: "", tests: SERVER_TEST },
  { name: "集計の書き出しに、表示名を出す", file: SUMMARY, from: "    row.values.map((v, i) => (v === null", to: "    row.labels.map((v, i) => (v === null", tests: SERVER_TEST },
  { name: "集計の書き出しの format を確かめない", file: SUMMARY, from: '  if (req?.format !== "csv" && req?.format !== "tsv") throw new ApiError(', to: "  if (false) throw new ApiError(", tests: SERVER_TEST },
  { name: "集計の書き出しを、いつもコンマ区切りにする", file: SUMMARY, from: 'req.format === "csv" ? "," : "\\t"), rows: lines.length', to: '","), rows: lines.length', tests: SERVER_TEST },

  // ---- コア: 集計の定義とお気に入りの形
  { name: "集計の区切りの数の上限を確かめない", file: UI_CONFIG, from: "    if (groupBy.length > MAX_SUMMARY_GROUPS) return {", to: "    if (false) return {", tests: SERVER_TEST },
  { name: "数える条件の見出しの重なりを断らない", file: UI_CONFIG, from: "      if (counts.some((c) => c.label === label)) return {", to: "      if (false) return {", tests: SERVER_TEST },
  { name: "見出しや式が空の数える条件を断らない", file: UI_CONFIG, from: '      if (!isPlainObject(item) || typeof item["label"] !== "string" || item["label"].trim() === "" || typeof item["where"] !== "string" || item["where"].trim() === "") {', to: "      if (!isPlainObject(item)) {", tests: SERVER_TEST },
  { name: "ID の重なったお気に入りを外さない", file: UI_CONFIG, from: "    if (favorites.some((f) => f.id === id)) return skip(", to: "    if (false) return skip(", tests: SERVER_TEST },
  { name: "プロジェクトにない言語のお気に入りを外さない", file: UI_CONFIG, from: "      if (missing.length > 0) return skip(", to: "      if (false) return skip(", tests: SERVER_TEST },
  { name: "集計の定義のあるお気に入りを、集計の画面にしない", file: UI_CONFIG, from: '    const resolvedView = view ?? (favorite.summary ? "summary" : "grid");', to: '    const resolvedView = view ?? "grid";', tests: SERVER_TEST },
  { name: "お気に入りの toolbar の印を落とす", file: UI_CONFIG, from: '      if (item["toolbar"]) favorite.toolbar = true;', to: "", tests: SERVER_TEST },
  { name: "知らない部品の ID を、隠す一覧に入れる", file: UI_CONFIG, from: '    if (typeof id === "string" && known.has(id)) {', to: '    if (typeof id === "string") {', tests: SERVER_TEST },
  { name: "知らない部品の ID を、警告しない", file: UI_CONFIG, from: "  if (unknown.length > 0) {", to: "  if (false) {", tests: SERVER_TEST },
  { name: "登録されていないツールバーの部品を、警告しない", file: UI_CONFIG, from: "      if (!found) {\n        const ids = registered.map(", to: "      if (!found) return;\n      if (false) {\n        const ids = registered.map(", tests: SERVER_TEST },
  { name: "ツールバーの部品に、設定の options を渡さない", file: UI_CONFIG, from: "      shown.push(resolved(found, isPlainObject(ref[\"options\"]) ? (ref[\"options\"] as Options) : {}, group));", to: "      shown.push(resolved(found, {}, group));", tests: SERVER_TEST },

  // ---- サービス層: info() のお気に入りと、ツールバーの部品
  { name: "条件式の誤ったお気に入りを、そのまま返す", file: INFO, from: "      else compileQuery(ctx, favorite.where, languages);", to: "", tests: `${SERVER_TEST} ${SAMPLE_TEST}` },
  { name: "集計の定義の誤ったお気に入りを、そのまま返す", file: INFO, from: "      if (favorite.summary) checkSummary(ctx, {", to: "      if (false) checkSummary(ctx, {", tests: `${SERVER_TEST} ${SAMPLE_TEST}` },
  { name: "モジュールを配れない部品を、一覧に入れる", file: MODULES, from: "    if (hash !== undefined) out.push({ id: item.id, label: item.label, pluginName, group, hash, options });", to: "    out.push({ id: item.id, label: item.label, pluginName, group, hash: hash ?? \"\", options });", tests: SERVER_TEST },
  { name: "ツールバーの部品のモジュールを、独自描画として配る", file: MODULES, from: "  const entry = ctx.project.registry.list(kind).find((e) => e.id === id);", to: '  const entry = [...ctx.project.registry.list("renderer"), ...ctx.project.registry.list("toolbar")].find((e) => e.id === id);', tests: SERVER_TEST },
  { name: "ツールバーの部品の label を、必須にしない", file: LOADER, from: "  toolbar: [\"label\"],", to: "  toolbar: [],", tests: LOADER_TEST },
  { name: "ツールバーの部品のモジュールの場所を確かめない", file: LOADER, from: '      if ((kind === "renderer" || kind === "toolbar") && typeof obj.module === "string") {', to: '      if (kind === "renderer" && typeof obj.module === "string") {', tests: `${LOADER_TEST} ${SERVER_TEST}` },

  // ---- コマンドライン: query --count / --per-language
  { name: "--count の形（見出し=式）を確かめない", file: ARGS, from: '      if (at <= 0 || raw.slice(at + 1).trim() === "") throw new UsageError(`--count は', to: "      if (false) throw new UsageError(`--count は", tests: CLI_TEST },
  { name: "--per-language を渡さない", file: ARGS, from: '    perLanguage: values["per-language"] === true,', to: "    perLanguage: false,", tests: CLI_TEST },

  // ---- 画面: 部品を隠す
  { name: "ツールバーに並べていない行の高さの切り替えの、前の値を使う", file: STUDIO, from: "  const density = toolbarHas(info, \"density\") ? densityOf(prefs.density) : densityOf(undefined);", to: "  const density = densityOf(prefs.density);", tests: WEB_TEST },
  { name: "ツールバーに並べていない検証表示の切り替えの、前の値を使う", file: STUDIO, from: "  const issueDisplay = toolbarHas(info, \"issueDisplay\") ? issueDisplayOf(prefs.issueDisplay) : issueDisplayOf(undefined);", to: "  const issueDisplay = issueDisplayOf(prefs.issueDisplay);", tests: WEB_TEST },
  { name: "「詳細」をツールバーに並べていなくても、詳細パネルを開く", file: STUDIO, from: "  const showDetail = toolbarHas(info, \"detail\") && (prefs.showDetail ?? false);", to: "  const showDetail = prefs.showDetail ?? false;", tests: WEB_TEST },
  { name: "下のバーの検証を隠しても、そのための集計を読む", file: STUDIO, from: "    if (!resourceId || !showResourceIssues) return;", to: "    if (!resourceId) return;", tests: WEB_TEST },
  { name: "上のバーの「プラグイン」を隠さない", file: STUDIO, from: '        {!hide("topbar.plugins") && (', to: "        {(", tests: WEB_TEST },
  { name: "下のバーの DB の種類を隠さない", file: STUDIO, from: '        {!hide("status.storage") && (', to: "        {(", tests: WEB_TEST },
  { name: "ツリーの進捗を隠さない", file: TREE, from: '  const showProgress = !uiHidden(info, "tree.progress");', to: "  const showProgress = true;", tests: WEB_TEST },
  { name: "ツリーのエラーの数を隠さない", file: TREE, from: '  const showIssues = !uiHidden(info, "tree.issues");', to: "  const showIssues = true;", tests: WEB_TEST },
  { name: "進捗もエラーも出さないのに、集計を読む", file: TREE, from: "    if (!needStats) return;", to: "", tests: WEB_TEST },

  // ---- 画面: お気に入り
  { name: "プロジェクトのお気に入りで、ほかの絞り込みを消す", file: STUDIO, from: '      setFilters((cur) => ({ ...cur, where: f.where ?? "", builder: null }));', to: '      setFilters(() => ({ ...EMPTY_FILTERS, where: f.where ?? "", builder: null }));', tests: WEB_TEST },
  { name: "プロジェクトのお気に入りの languages を使わない", file: STUDIO, from: "      if (languages.length > 0) updatePrefs({ visibleLanguages: languages });", to: "", tests: WEB_TEST },
  { name: "プロジェクトのお気に入りの解除で、ほかの絞り込みも消す", file: STUDIO, from: '      if (item.project) setFilters((cur) => ({ ...cur, where: "", builder: null }));\n      else setFilters(', to: "      setFilters(", tests: WEB_TEST },
  { name: "効いているお気に入りを押しても、解除しない", file: STUDIO, from: "      if (!activeFavorites.has(item.key)) {", to: "      if (true) {", tests: WEB_TEST },
  { name: "お気に入りを解除しても、表に戻らない", file: STUDIO, from: '      else setFilters((cur) => ({ ...EMPTY_FILTERS, issueLevel: cur.issueLevel }));\n      setView("grid");', to: "      else setFilters((cur) => ({ ...EMPTY_FILTERS, issueLevel: cur.issueLevel }));", tests: WEB_TEST },
  { name: "ツールバーに、印のないお気に入りも出す", file: STUDIO, from: "  const toolbarFavorites = useMemo(() => allFavorites.filter((item) => item.toolbar), [allFavorites]);", to: "  const toolbarFavorites = useMemo(() => allFavorites, [allFavorites]);", tests: WEB_TEST },
  { name: "プロジェクトのお気に入りがあっても、パネルをはじめから出さない", file: STUDIO, from: "(prefs.showFavorites ?? (info.favorites ?? []).length > 0);", to: "(prefs.showFavorites ?? false);", tests: WEB_TEST },
  { name: "閉じたパネルを、また出す", file: STUDIO, from: "allFavorites.length > 0 && (prefs.showFavorites ?? (info.favorites ?? []).length > 0);", to: "allFavorites.length > 0 && (info.favorites ?? []).length > 0;", tests: WEB_TEST },
  { name: "集計の画面で保存したお気に入りに、集計の定義を覚えない", file: STUDIO, from: '        ...(view === "summary" ? { summary } : {}),', to: "", tests: WEB_TEST },
  { name: "保存するお気に入りに、ツールバーの印を付けない", file: STUDIO, from: "        ...(toolbar ? { toolbar: true } : {}),", to: "", tests: WEB_TEST },
  { name: "集計のお気に入りで、集計の定義を入れ替えない", file: STUDIO, from: '      if (next === "summary") setSummary(normalizeSummary(f.summary));', to: "", tests: WEB_TEST },
  { name: "画面の違うお気に入りを、効いているとみなす", file: PARTS, from: "  if (item.view !== state.view) return false;", to: "", tests: WEB_TEST },
  { name: "条件式の違うお気に入りを、効いているとみなす", file: PARTS, from: "    if (where !== state.filters.where.trim()) return false;", to: "", tests: WEB_TEST },
  { name: "集計の定義の違うお気に入りを、効いているとみなす", file: PARTS, from: '    if (item.view === "summary") return sameSummary(item.project.summary, state.summary);', to: '    if (item.view === "summary") return true;', tests: WEB_TEST },
  { name: "この PC のお気に入りを、絞り込みが違っても効いているとみなす", file: PARTS, from: "    if (mine !== JSON.stringify(toRowFilter(state.filters, state.visibleLanguages))) return false;", to: "", tests: WEB_TEST },

  // ---- 画面: 集計
  { name: "集計に、いまの絞り込みを渡さない", file: VIEW, from: "  const request = useMemo(() => ({ ...filter, languages, ...summary }), [filter, languages, summary]);", to: "  const request = useMemo(() => ({ languages, ...summary }), [filter, languages, summary]);", tests: WEB_TEST },
  { name: "書きかけの数える条件も、集計に使う", file: VIEW, from: 'rows.filter((c) => c.label.trim() !== "" && c.where.trim() !== "").map(', to: 'rows.filter((c) => c.label.trim() !== "").map(', tests: WEB_TEST },
  { name: "言語ごとの集計をやめても、言語を省いた区切りを残す", file: VIEW, from: '      return g.includes("@") ? [g] : [];', to: "      return [g];", tests: WEB_TEST },
  { name: "集計の CSV に BOM を付けない", file: VIEW, from: 'download("loc-studio-summary.csv", BOM + r.text, "text/csv;charset=utf-8");', to: 'download("loc-studio-summary.csv", r.text, "text/csv;charset=utf-8");', tests: WEB_TEST },
  { name: "集計のコピーを、CSV の形にする", file: VIEW, from: 'format: how === "csv" ? "csv" : "tsv" });', to: 'format: "csv" });', tests: WEB_TEST },
  { name: "集計の表に、合計の行を出さない", file: VIEW, from: "              {result.rows.length > 1 && (", to: "              {false && (", tests: WEB_TEST },
  { name: "開き直したときに、集計の画面を戻さない", file: STUDIO, from: 'useState<StudioView>(lastRef.current.view === "search" || lastRef.current.view === "summary" ? lastRef.current.view : "grid");', to: 'useState<StudioView>(lastRef.current.view === "search" ? lastRef.current.view : "grid");', tests: WEB_TEST },

  // ---- 画面: プラグインのツールバーの部品
  { name: "部品に、設定の options を渡さない", file: ITEMS, from: "            options: item.options,", to: "            options: {},", tests: WEB_TEST },
  { name: "部品に、いまの条件式を渡さない", file: ITEMS, from: "            where: s.where,", to: '            where: "",', tests: WEB_TEST },
  { name: "条件式が変わっても、部品を描き直さない", file: ITEMS, from: "  const key = JSON.stringify([state.resourceId ?? null, state.languages, state.view, state.where, item.options]);", to: "  const key = JSON.stringify([state.resourceId ?? null, state.languages, state.view, item.options]);", tests: WEB_TEST },
  { name: "描き直す前に、後片付けを呼ばない", file: ITEMS, from: "        if (!alive || !ref.current) return;\n        runCleanup();", to: "        if (!alive || !ref.current) return;", tests: WEB_TEST },
  { name: "描画の失敗を、部品の場所に出さない", file: ITEMS, from: "          setFailure(`描画に失敗しました: ${err instanceof Error ? err.message : String(err)}`);", to: "", tests: WEB_TEST },
  { name: "読み込みの失敗を、部品の場所に出さない", file: ITEMS, from: "        if (alive) setFailure(`読み込みに失敗しました: ${err instanceof Error ? err.message : String(err)}`);", to: "", tests: WEB_TEST },
  { name: "部品から、設定にないアクションを黙って無視する", file: STUDIO, from: "                    if (action) void runAction(action, []);\n                    else", to: "                    if (action) void runAction(action, []);\n                    else if (false)", tests: WEB_TEST },
  { name: "部品の setWhere で、ほかの絞り込みを消す", file: STUDIO, from: "                  setWhere: (where) => setFilters((f) => ({ ...f, where, builder: null })),", to: "                  setWhere: (where) => setFilters(() => ({ ...EMPTY_FILTERS, where, builder: null })),", tests: WEB_TEST },

  // ---- サンプル: 逆翻訳が必要 / 逆翻訳済み
  { name: "「逆翻訳が必要」に、古い逆翻訳の行を入れない", file: SAMPLE, from: '    return state === "missing" || (options["stale"] === true && state === "stale");', to: '    return state === "missing";', tests: SAMPLE_TEST },
  { name: "「逆翻訳未生成」に、古い逆翻訳の行を入れる", file: SAMPLE, from: '    return state === "missing" || (options["stale"] === true && state === "stale");', to: '    return state === "missing" || state === "stale";', tests: SAMPLE_TEST },
  { name: "「逆翻訳済み」に、古い逆翻訳の行を入れる", file: SAMPLE, from: '  test: ({ row, options }) => generatedState(row, options) === "fresh",', to: '  test: ({ row, options }) => generatedState(row, options) !== "missing" && generatedState(row, options) !== undefined,', tests: SAMPLE_TEST },
  { name: "訳文のない行を、逆翻訳の絞り込みに入れる", file: SAMPLE, from: '  if (typeof text !== "string" || text === "") return undefined;\n  const cell = row.cell(column);', to: "  const cell = row.cell(column);", tests: SAMPLE_TEST },
  // ---- ツールバーに並べる部品（設定の toolbar。標準の部品は、同梱のプラグインの部品）
  { name: "同梱のプラグインが、標準のツールバーの部品を登録しない", file: BUILTIN, from: "  toolbarItems: builtinToolbarItems,\n", to: "", tests: `${BUILTIN_TEST} ${SERVER_TEST}` },
  { name: "設定に toolbar がないとき、何も並べない", file: UI_CONFIG, from: "  if (raw === undefined) return { items: standard(), warnings };", to: "  if (raw === undefined) return { items: [], warnings };", tests: SERVER_TEST },
  { name: "標準の並びに、同梱でないプラグインの部品も入れる", file: UI_CONFIG, from: "    registered.filter((found) => found.origin.layer === \"builtin\").map(", to: "    registered.filter(() => true).map(", tests: SERVER_TEST },
  { name: "形の誤った toolbar のとき、標準のツールバーを出さない", file: UI_CONFIG, from: "標準のツールバーを出します。`);\n    return { items: standard(), warnings };", to: "標準のツールバーを出します。`);\n    return { items: [], warnings };", tests: SERVER_TEST },
  { name: "アプリに組み込みの部品を、2 回並べる", file: UI_CONFIG, from: "    if (before) {", to: "    if (false) {", tests: SERVER_TEST },
  { name: "設定の group を使わない", file: UI_CONFIG, from: "group = wanted as ToolbarGroupId;", to: "void wanted;", tests: SERVER_TEST },
  { name: "知らない group を、そのまま使う", file: UI_CONFIG, from: "      if (typeof wanted === \"string\" && groupIds.includes(wanted))", to: "      if (typeof wanted === \"string\")", tests: SERVER_TEST },
  { name: "部品の既定のまとまりを使わない", file: UI_CONFIG, from: "    let group = found.value.group ?? DEFAULT_TOOLBAR_GROUP;", to: "    let group = DEFAULT_TOOLBAR_GROUP;", tests: SERVER_TEST },
  { name: "アプリに組み込みの部品に、部品の名前を付けずに返す", file: MODULES, from: "      out.push({ id: item.id, label: item.label, pluginName, group, component: item.component, options });", to: "      out.push({ id: item.id, label: item.label, pluginName, group, options });", tests: SERVER_TEST },
  { name: "module と component の両方を書いた部品を通す", file: LOADER, from: "        if (hasModule && hasComponent) problems.push(", to: "        if (false) problems.push(", tests: LOADER_TEST },
  { name: "module も component もない部品を通す", file: LOADER, from: "        else if (!hasModule && !hasComponent) {", to: "        else if (false) {", tests: LOADER_TEST },
  { name: "知らない component の部品を通す", file: LOADER, from: "        else if (hasComponent && !(TOOLBAR_COMPONENTS as readonly unknown[]).includes(obj.component)) {", to: "        else if (false) {", tests: LOADER_TEST },
  { name: "知らない group の部品を通す", file: LOADER, from: "        if (obj.group !== undefined && !TOOLBAR_GROUPS.some((g) => g.id === obj.group)) {", to: "        if (false) {", tests: LOADER_TEST },
  { name: "部品を、まとまりに関係なく並べる", file: TOOLBAR, from: "      if (item.group !== group) return [];", to: "      if (false) return [];", tests: WEB_TEST },
  { name: "部品のないまとまりの見出しを出す", file: TOOLBAR, from: "    if (nodes.length === 0) return null;", to: "    if (false) return null;", tests: WEB_TEST },
  { name: "何も並べていないと、「絞り込みを解除」を出さない", file: TOOLBAR, from: "      {(firstRow.length > 0 || activeCount > 0) && (", to: "      {firstRow.length > 0 && (", tests: WEB_TEST },
  { name: "設定の filters がないとき、空のまとまりを出す", file: TOOLBAR, from: "      named.length === 0 ? null : (", to: "      false ? null : (", tests: WEB_TEST },
  { name: "対象のアクションがないとき、空の「アクション」を出す", file: TOOLBAR, from: "    fileActions: () => (props.fileActions.length === 0 ? null : ", to: "    fileActions: () => (false ? null : ", tests: WEB_TEST },
  // ---- 設定の toolbar の show / hide / base（標準の並びに足す部品と、消す部品）
  { name: "配列の toolbar を、足す部品（show）として扱わない", file: UI_CONFIG, from: "Array.isArray(raw) ? { show: raw } : raw;", to: "Array.isArray(raw) ? {} : raw;", tests: SERVER_TEST },
  { name: "toolbar の使えないキーを、警告しない", file: UI_CONFIG, from: "  if (unknownKeys.length > 0) {", to: "  if (false) {", tests: SERVER_TEST },
  { name: "base が \"empty\" でも、標準の並びを土台にする", file: UI_CONFIG, from: "  if (settings[\"base\"] === \"empty\") base = [];\n  else if", to: "  if", tests: SERVER_TEST },
  { name: "知らない base を、警告しない", file: UI_CONFIG, from: "  else if (settings[\"base\"] !== undefined && settings[\"base\"] !== \"standard\") {", to: "  else if (false) {", tests: SERVER_TEST },
  { name: "配列でない hide を、警告しない", file: UI_CONFIG, from: "  if (hide !== undefined && !Array.isArray(hide)) {", to: "  if (false) {", tests: SERVER_TEST },
  { name: "hide に書いた部品を、標準の並びから消さない", file: UI_CONFIG, from: "      base = base.filter((it) => !matches(pattern, it.item.id));\n", to: "", tests: SERVER_TEST },
  { name: "hide の値を、ID がまったく同じ部品にだけ当てる", file: UI_CONFIG, from: "id === pattern || id.startsWith(`${pattern}.`);", to: "id === pattern;", tests: SERVER_TEST },
  { name: "hide の値を、階層の区切りを見ずに、前方一致で当てる", file: UI_CONFIG, from: "|| id.startsWith(`${pattern}.`);", to: "|| id.startsWith(pattern);", tests: SERVER_TEST },
  { name: "文字列でない hide の値を、警告しない", file: UI_CONFIG, from: "      if (typeof pattern !== \"string\" || pattern === \"\") {", to: "      if (false) {", tests: SERVER_TEST },
  { name: "当てはまる部品のない hide の値を、警告しない", file: UI_CONFIG, from: "      if (!registered.some((e) => matches(pattern, e.id))) {", to: "      if (false) {", tests: SERVER_TEST },
  { name: "配列でない show を、警告しない", file: UI_CONFIG, from: "  if (show !== undefined && !Array.isArray(show)) {", to: "  if (false) {", tests: SERVER_TEST },
  { name: "show に書いた標準の部品を、標準の位置にも残す", file: UI_CONFIG, from: "      base = base.filter((it) => it.item.id !== use && (component === undefined || it.item.component !== component));\n", to: "", tests: SERVER_TEST },
  { name: "show に書いた部品と同じ組み込みの部品を描く標準の部品を、残す", file: UI_CONFIG, from: " && (component === undefined || it.item.component !== component));", to: ");", tests: SERVER_TEST },
  { name: "show に書いた部品を、標準の部品の前に並べる", file: UI_CONFIG, from: "  return { items: [...base, ...shown], warnings };", to: "  return { items: [...shown, ...base], warnings };", tests: `${SERVER_TEST} ${SAMPLE_TEST}` },
  { name: "ui.hide にツールバーの部品を書いても、toolbar の hide を案内しない", file: UI_CONFIG, from: "        (toolbar ? 'ツールバーの部品は、", to: "        (false ? 'ツールバーの部品は、", tests: SERVER_TEST },
  { name: "ui.hide の、ツールバーと関係のない誤りにも、toolbar の hide を案内する", file: UI_CONFIG, from: "        (toolbar ? 'ツールバーの部品は、", to: "        (true ? 'ツールバーの部品は、", tests: SERVER_TEST },
  { name: "部品が 1 つでも並んでいれば、組み込みの部品が並んでいるとみなす", file: PARTS, from: "  return info.toolbarItems.some((item) => item.component === component);", to: "  return info.toolbarItems.length > 0;", tests: WEB_TEST },
  { name: "お気に入りのショートカットを並べていなくても、「ツールバーに出す」の切り替えを出す", file: STUDIO, from: "{...(!toolbarHas(info, \"shortcuts\") ? {} : { onToolbar:", to: "{...(false ? {} : { onToolbar:", tests: WEB_TEST },

  // ---- 集計の計算列（calcs）: 式の解釈と計算、定義の確認
  { name: "値のない計算（0 で割ったあと）を、0 として続ける", file: CALC, from: "    if (l === null || r === null) return null;", to: "    if (l === null || r === null) return 0;", tests: `${CALC_TEST} ${SERVER_TEST}` },
  { name: "total( ) の中の subtotal( ) を、小計の値にする", file: CALC, from: "WIDER[n.scope] > WIDER[s] ? n.scope : s", to: "n.scope", tests: CALC_TEST },
  { name: "引用符で囲んだ名前を、関数として読む", file: CALC, from: "        const fn = !t.quoted && isOp(peek(), \"(\") ?", to: "        const fn = isOp(peek(), \"(\") ?", tests: CALC_TEST },
  { name: "関数でない名前のかっこを、関数の誤りとして知らせない", file: CALC, from: "        if (!t.quoted && isOp(peek(), \"(\")) throw new CalcError(", to: "        if (false) throw new CalcError(", tests: CALC_TEST },
  { name: "式のあとに続く余計な語を断らない", file: CALC, from: "    if (rest !== undefined) throw new CalcError(", to: "    if (false) throw new CalcError(", tests: CALC_TEST },
  { name: "数える条件より先に、いつも使える列の名前を探す", file: CALC, from: "  const count = (def.counts ?? []).findIndex((c) => c.label === name);\n  if (count >= 0) return", to: "  const count = (def.counts ?? []).findIndex((c) => c.label === name);\n  if (count >= 0 && !SUMMARY_BASE_COLUMNS.some((b) => b.id === name)) return", tests: CALC_TEST },
  { name: "いつも使える列を、見出し（行数 など）では探さない", file: CALC, from: " ?? SUMMARY_BASE_COLUMNS.find((b) => b.label === name);", to: ";", tests: `${CALC_TEST} ${SERVER_TEST}` },
  { name: "百分率を、100 倍しない", file: CALC, from: "`${fixed(value * 100, calc.digits ?? 1)}%`", to: "`${fixed(value, calc.digits ?? 1)}%`", tests: `${CALC_TEST} ${SERVER_TEST}` },
  { name: "百分率の既定の桁を、0 桁にする", file: CALC, from: "calc.digits ?? 1)}%`", to: "calc.digits ?? 0)}%`", tests: `${CALC_TEST} ${SERVER_TEST}` },
  { name: "数の末尾の 0 を残す", file: CALC, from: "String(Number(fixed(value, 2)))", to: "fixed(value, 2)", tests: `${CALC_TEST} ${SERVER_TEST}` },
  { name: "丸めて 0 になった負の数を、-0 と出す", file: CALC, from: "    return Number(text) === 0 ? (0).toFixed(digits) : text;", to: "    return text;", tests: CALC_TEST },
  { name: "値のない計算列を、- でなく空で出す", file: CALC, from: "  if (value === null) return \"-\";", to: "  if (value === null) return \"\";", tests: `${CALC_TEST} ${SERVER_TEST}` },
  { name: "計算列の数の上限を確かめない", file: CALC, from: "  if (value.length > MAX_SUMMARY_CALCS) return {", to: "  if (false) return {", tests: CALC_TEST },
  { name: "ほかの列と同じ見出しの計算列を断らない", file: CALC, from: "    if (counts.some((c) => c.label === label) || calcs.some((c) => c.label === label)) {", to: "    if (false) {", tests: `${CALC_TEST} ${SERVER_TEST}` },
  { name: "数える条件と同じ見出しの計算列を断らない", file: CALC, from: "    if (counts.some((c) => c.label === label) || calcs.some((c) => c.label === label)) {", to: "    if (calcs.some((c) => c.label === label)) {", tests: `${CALC_TEST} ${SERVER_TEST}` },
  { name: "計算列の format の誤りを断らない", file: CALC, from: "    if (format !== undefined && format !== \"number\" && format !== \"percent\") return {", to: "    if (false) return {", tests: `${CALC_TEST} ${SERVER_TEST}` },
  { name: "計算列の digits の誤りを断らない", file: CALC, from: "    if (digits !== undefined && (typeof digits !== \"number\" ||", to: "    if (false && (typeof digits !== \"number\" ||", tests: `${CALC_TEST} ${SERVER_TEST}` },
  { name: "計算列の digits の上限を確かめない", file: CALC, from: " || digits < 0 || digits > MAX_CALC_DIGITS)) {", to: " || digits < 0)) {", tests: CALC_TEST },
  { name: "誤った計算式の計算列を断らない", file: CALC, from: "    if (\"problem\" in parsed) return { problem: `${at}（${label}）の式", to: "    if (false) return { problem: `${at}（${label}）の式", tests: `${CALC_TEST} ${SERVER_TEST}` },
  { name: "列にない名前を書いた計算列を断らない", file: CALC, from: "    if (unknown !== undefined) {", to: "    if (false) {", tests: `${CALC_TEST} ${SERVER_TEST}` },
  { name: "互いを参照して輪になった計算列を断らない", file: CALC, from: "    if (loop !== undefined) return { problem: `${where} の calcs の計算列が", to: "    if (false) return { problem: `${where} の calcs の計算列が", tests: CALC_TEST },

  // ---- 集計の計算列: サービス層とコマンドライン
  { name: "subtotal( ) を、合計の値にする", file: SUMMARY, from: "scope === \"total\" ? total : scope === \"subtotal\" ? subtotal : row", to: "scope === \"total\" ? total : scope === \"subtotal\" ? total : row", tests: SERVER_TEST },
  { name: "total( ) を、その行の値にする", file: SUMMARY, from: "scope === \"total\" ? total : scope === \"subtotal\" ? subtotal : row", to: "scope === \"total\" ? row : scope === \"subtotal\" ? subtotal : row", tests: SERVER_TEST },
  { name: "計算列がほかの計算列を見るとき、その値を計算しない", file: SUMMARY, from: "      if (target.kind === \"calc\") return evalCalc(nodes[target.index]!, read, scope);", to: "      if (target.kind === \"calc\") return null;", tests: SERVER_TEST },
  { name: "計算列の値を、桁をそろえずに出す", file: SUMMARY, from: "...computed.map((v, i) => formatCalcValue(v, calcs[i]!))", to: "...computed.map((v) => String(v))", tests: `${SERVER_TEST} ${SAMPLE_TEST}` },
  { name: "合計の行の計算列を、合計の数から計算しない（最後の行の値を出す）", file: SUMMARY, from: "  const totals = numbersOf(total, total);", to: "  const totals = numbersOf(lines[lines.length - 1]?.bucket ?? total, total);", tests: `${SERVER_TEST} ${SAMPLE_TEST}` },
  { name: "集計の書き出しで、計算列を数のまま出す", file: SUMMARY, from: "r.columns[i]?.kind === \"calc\" ? (row.labels[i] ?? \"\") : Array.isArray(v)", to: "Array.isArray(v)", tests: `${SERVER_TEST} ${SAMPLE_TEST}` },
  { name: "お気に入りの集計の計算列を読まない", file: UI_CONFIG, from: "  if (value[\"calcs\"] !== undefined) {", to: "  if (false) {", tests: `${SERVER_TEST} ${SAMPLE_TEST}` },
  { name: "--calc と --percent の形（見出し=計算式）を確かめない", file: ARGS, from: "      if (at <= 0 || raw.slice(at + 1).trim() === \"\") throw new UsageError(`--${name} は", to: "      if (false) throw new UsageError(`--${name} は", tests: CLI_TEST },
  { name: "--percent の列を、パーセントにしない", file: ARGS, from: ", ...(name === \"percent\" ? { format: \"percent\" as const } : {}) };", to: " };", tests: CLI_TEST },
  { name: "--calc の列を、--percent の列のあとに並べる", file: ARGS, from: "    options.calcs = [...(values.calc ?? []).map((raw) => parse(\"calc\", raw)), ...(values.percent ?? []).map((raw) => parse(\"percent\", raw))];", to: "    options.calcs = [...(values.percent ?? []).map((raw) => parse(\"percent\", raw)), ...(values.calc ?? []).map((raw) => parse(\"calc\", raw))];", tests: CLI_TEST },
  { name: "--calc だけでは、集計の表を出さない", file: BATCH, from: "opts.counts !== undefined || opts.calcs !== undefined || opts.perLanguage", to: "opts.counts !== undefined || opts.perLanguage", tests: CLI_TEST },
  { name: "コマンドラインの計算列を、集計に渡さない", file: BATCH, from: "    ...(opts.calcs ? { calcs: opts.calcs } : {}),\n", to: "", tests: CLI_TEST },

  // ---- 画面: 条件式と計算式の入力候補、「選んで作成」
  { name: "言語を付けない条件（集計する言語）の式に、言語を付ける", file: QUERY_TEXT, from: "field.perLanguage && cond.language !== ROW_LANGUAGE ? `${field.name}@", to: "field.perLanguage ? `${field.name}@", tests: `${QUERY_TEXT_TEST} ${WEB_TEST}` },
  { name: "言語を付けない条件を文にするとき、言語を添える", file: QUERY_TEXT, from: "    !field.perLanguage || cond.language === ROW_LANGUAGE\n", to: "    !field.perLanguage\n", tests: `${QUERY_TEXT_TEST} ${WEB_TEST}` },
  { name: "言語ごとの集計の条件式の候補に、言語を付けない欄を出さない", file: QUERY_TEXT, from: "      return options.rowLanguage ? [{ label: f.name,", to: "      return false ? [{ label: f.name,", tests: `${QUERY_TEXT_TEST} ${WEB_TEST}` },
  { name: "言語ごとの集計でなくても、言語を付けない欄を候補に出す", file: QUERY_TEXT, from: "      return options.rowLanguage ? [{ label: f.name,", to: "      return true ? [{ label: f.name,", tests: `${QUERY_TEXT_TEST} ${FIND_TEST}` },
  { name: "条件を書き終えた場所の候補（and / or）を、選んだ状態にする", file: QUERY_TEXT, from: "...(partial === \"\" ? { passive: true } : {}) };", to: "};", tests: `${QUERY_TEXT_TEST} ${FIND_TEST} ${WEB_TEST}` },
  { name: "and / or を書いている途中の候補も、選んでいない状態にする", file: QUERY_TEXT, from: "...(partial === \"\" ? { passive: true } : {}) };", to: "...{ passive: true } };", tests: QUERY_TEXT_TEST },
  { name: "選んでいない状態の候補を、入力欄で選んだ状態にする", file: EDITOR, from: "    setActive(r.passive ? -1 : 0);", to: "    setActive(0);", tests: `${FIND_TEST} ${WEB_TEST}` },
  { name: "候補を選んでいないときの Enter で、式を確定しない", file: EDITOR, from: "              setResult(null);\n              onSubmit?.();", to: "              setResult(null);", tests: `${FIND_TEST} ${WEB_TEST}` },
  { name: "入力欄を離れても、候補の一覧を閉じない", file: EDITOR, from: "        onBlur={() => {\n          setResult(null);\n", to: "        onBlur={() => {\n", tests: WEB_TEST },
  { name: "言語ごとの集計の「選んで作成」に、「集計する言語」を出さない", file: EDITOR, from: "          {rowLanguage && <option value={ROW_LANGUAGE}>集計する言語</option>}\n", to: "", tests: WEB_TEST },
  { name: "言語ごとの集計の「選んで作成」に、「表示中のいずれかの言語」も出す", file: EDITOR, from: "          {(!rowLanguage || language === LANGUAGE_ANY) && <option value={LANGUAGE_ANY}>", to: "          {<option value={LANGUAGE_ANY}>", tests: WEB_TEST },
  { name: "言語ごとの集計の「選んで作成」で、欄を変えたときの言語を、集計する言語にしない", file: EDITOR, from: "next.perLanguage && field.perLanguage ? cond.language : rowLanguage ? ROW_LANGUAGE : undefined", to: "next.perLanguage && field.perLanguage ? cond.language : undefined", tests: WEB_TEST },
  { name: "言語ごとの集計の「選んで作成」で、足した条件の言語を、集計する言語にしない", file: EDITOR, from: "conditions: [...state.conditions, defaultCondition(firstField, rowLanguage ? ROW_LANGUAGE : undefined)] })}", to: "conditions: [...state.conditions, defaultCondition(firstField, undefined)] })}", tests: WEB_TEST },
  { name: "計算式の候補に、数える条件と同じ名前の、いつも使える列も出す", file: CALC_TEXT, from: "  return [...BASE_COLUMNS.filter((b) => !taken.has(b.name) && !taken.has(b.label)), ...own];", to: "  return [...BASE_COLUMNS, ...own];", tests: CALC_TEXT_TEST },
  { name: "計算式の候補に、いま書いている計算列も出す", file: CALC_TEXT, from: "(i === except ? [] : [{ name: c.label, label: c.label, kind: \"calc\" }])", to: "(false ? [] : [{ name: c.label, label: c.label, kind: \"calc\" }])", tests: CALC_TEXT_TEST },
  { name: "計算式の候補で、空白や記号のある名前を、引用符で囲まない", file: CALC_TEXT, from: "  return plain ? name : `\"${name.replace", to: "  return true ? name : `\"${name.replace", tests: CALC_TEXT_TEST },
  { name: "計算式の、値のあとの候補（演算子）を、選んだ状態にする", file: CALC_TEXT, from: ": [])], true);", to: ": [])], false);", tests: `${CALC_TEXT_TEST} ${WEB_TEST}` },
  { name: "かっこが開いていなくても、) を候補に出す", file: CALC_TEXT, from: "...(depth > 0 ? [{ label: \")\",", to: "...(true ? [{ label: \")\",", tests: `${CALC_TEXT_TEST} ${WEB_TEST}` },
  { name: "かっこが開いていても、) を候補に出さない", file: CALC_TEXT, from: "...(depth > 0 ? [{ label: \")\",", to: "...(false ? [{ label: \")\",", tests: CALC_TEXT_TEST },
  { name: "計算式の関数の候補を、説明の文でも探す", file: CALC_TEXT, from: "...(key === \"\" ? others : byName(others))", to: "...match(others, key)", tests: CALC_TEXT_TEST },
  { name: "数を書いている途中にも、列の候補を出す", file: CALC_TEXT, from: "    if (typing?.kind === \"number\") return result([]);\n", to: "", tests: CALC_TEXT_TEST },
  { name: "値のあとに語を書いている途中（演算子が抜けている）にも、演算子の候補を出す", file: CALC_TEXT, from: "  if (typing) return result([]);\n", to: "", tests: CALC_TEXT_TEST },
  { name: "「率」で作った計算列を、パーセントにしない", file: CALC_TEXT, from: "needsB: true, format: \"percent\" },", to: "needsB: true },", tests: `${CALC_TEXT_TEST} ${WEB_TEST}` },
  { name: "選んで作った計算列の見出しが重なっても、番号を付けない", file: CALC_TEXT, from: "  for (let n = 2; taken.includes(label); n++) label = `${made[id].label} ${n}`;\n", to: "", tests: CALC_TEXT_TEST },

  // ---- 画面: 集計の画面の計算列
  { name: "「選んで作成」で、見出しが空でも、条件の文を見出しに入れない", file: VIEW, from: "{ label: c.label.trim() === \"\" ? description : c.label, where }", to: "{ label: c.label, where }", tests: WEB_TEST },
  { name: "「選んで作成」で、書いてあった見出しを、条件の文で置き換える", file: VIEW, from: "{ label: c.label.trim() === \"\" ? description : c.label, where }", to: "{ label: description, where }", tests: WEB_TEST },
  { name: "「選んで作成」を開いたとき、条件を 1 つも置かない", file: VIEW, from: "    if (state.conditions.length === 0 && first) setState(", to: "    if (false) setState(", tests: WEB_TEST },
  { name: "条件式が空でも、「置き換わります」の説明を出す", file: VIEW, from: "          {replacing && <p className=\"muted small\">", to: "          {<p className=\"muted small\">", tests: WEB_TEST },
  { name: "言語ごとの集計の条件式の候補を、言語ごとでない書き方で出す", file: VIEW, from: "suggest(text, caret, fields, info, { rowLanguage: perLanguage })", to: "suggest(text, caret, fields, info, { rowLanguage: false })", tests: WEB_TEST },
  { name: "見出しや式が空の計算列も、集計に渡す", file: VIEW, from: "rows.filter((c) => c.label.trim() !== \"\" && c.expr.trim() !== \"\").map((c) => ({ ...c, label: c.label.trim() }));", to: "rows.map((c) => ({ ...c, label: c.label.trim() }));", tests: WEB_TEST },
  { name: "計算列がなくなっても、空の calcs を定義に残す", file: VIEW, from: "...(calcs.length > 0 ? { calcs } : {}) });", to: "...{ calcs } });", tests: WEB_TEST },
  { name: "計算列の値を、桁区切りの数として出す", file: VIEW, from: "    if (result?.columns[i]?.kind === \"calc\") return row.labels[i] ?? \"\";\n", to: "", tests: WEB_TEST },
  { name: "計算列の見出しに、計算式の説明を付けない", file: VIEW, from: "    return calc ? `計算式: ${calc.expr}` : undefined;", to: "    return undefined;", tests: WEB_TEST },
  { name: "計算式の候補に、自分自身の計算列も出す", file: VIEW, from: "calcColumns(committed).filter((col) => !(col.kind === \"calc\" && col.name === c.label.trim())),", to: "calcColumns(committed),", tests: WEB_TEST },
  { name: "ほかの列と同じ見出しの計算列を、「率や差を選んで追加」で追加できる", file: VIEW, from: "              disabled={!made || finalLabel === \"\" || duplicate}", to: "              disabled={!made || finalLabel === \"\"}", tests: WEB_TEST },
  { name: "B の列の要らない計算でも、B の列を出す", file: VIEW, from: "          {template.needsB && (", to: "          {true && (", tests: WEB_TEST },
  { name: "「率や差を選んで追加」の A の列を、数える条件から始めない", file: VIEW, from: "columns.find((c) => c.name === a) ?? columns.find((c) => c.kind === \"count\") ?? columns[0];", to: "columns.find((c) => c.name === a) ?? columns[0];", tests: WEB_TEST },
  { name: "表示形式を「数値」に戻しても、format を残す", file: VIEW, from: "e.target.value === \"percent\" ? { ...rest, format: \"percent\" } : rest", to: "e.target.value === \"percent\" ? { ...rest, format: \"percent\" } : c", tests: WEB_TEST },
  { name: "小数の桁数を「自動」に戻しても、digits を残す", file: VIEW, from: "e.target.value === \"\" ? rest : { ...rest, digits: Number(e.target.value) }", to: "e.target.value === \"\" ? c : { ...rest, digits: Number(e.target.value) }", tests: WEB_TEST },
  { name: "保存してあった集計の定義の、計算列を読まない", file: PARTS, from: "    ...(calcs.length > 0 ? { calcs } : {}),\n", to: "", tests: WEB_TEST },
  { name: "保存してあった計算列の、見出しや式の欠けたものを残す", file: PARTS, from: "        if (typeof label !== \"string\" || label.trim() === \"\" || typeof expr !== \"string\" || expr.trim() === \"\") return [];", to: "        if (typeof label !== \"string\" || typeof expr !== \"string\") return [];", tests: WEB_TEST },
  { name: "保存してあった計算列の、範囲の外の桁数を残す", file: PARTS, from: "typeof digits === \"number\" && Number.isInteger(digits) && digits >= 0 && digits <= 6;", to: "typeof digits === \"number\";", tests: WEB_TEST },
  { name: "保存してあった計算列の、percent でない format を残す", file: PARTS, from: "...(format === \"percent\" ? { format: \"percent\" as const } : {}), ...(validDigits ? { digits } : {}) }];", to: "...(typeof format === \"string\" ? { format: format as \"percent\" } : {}), ...(validDigits ? { digits } : {}) }];", tests: WEB_TEST },
];
