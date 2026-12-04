// 壊し方の一覧: プラグインが登録する絞り込み（RowFilterDef。設定の filters）と、すべての列の値での絞り込み（空 / 空でない）。
// 使い方: node scripts/mutation-check.mjs scripts/mutations/row-filters.mjs
// 実装を直して from の文字列が変わったら、ここも合わせる（合わないものは SKIP と出る）。
//
// 入れていない壊し方:
// - 「行に 1 回の絞り込みにも、言語ごとの列を読ませる」（query.ts の `column.scope === "language" && !language`）:
//   言語がないと、セルの ID が作れず、どのみち読めないので、外から見た結果が変わらない。
const QUERY = "packages/server/src/query.ts";
const ROWS = "packages/server/src/rows.ts";
const RESOLVE = "packages/core/src/row-filters.ts";
const LOADER = "packages/core/src/plugin-loader.ts";
const FILTERS = "apps/web/lib/client/filters.ts";
const QUERY_TEXT = "apps/web/lib/client/query-text.ts";
const TOOLBAR = "apps/web/components/Toolbar.tsx";
const SERVER_TEST = "packages/server/src/row-filters.test.ts";
const SAMPLE_TEST = "packages/server/src/label-json-sample.test.ts";
const LOADER_TEST = "packages/core/src/plugin-loader.test.ts";
const STUDIO_TEST = "apps/web/components/Studio.test.tsx";
const TEXT_TEST = "apps/web/lib/client/query-text.test.ts";

export default [
  // ---- サービス層: 絞り込みを、条件式の欄として解決する
  { name: "絞り込みが知らせた列を、読み込まない", file: QUERY, from: "    readable.set(column.id, column);\n    needs.columns.set(column.id, column);", to: "    readable.set(column.id, column);", tests: SERVER_TEST },
  { name: "絞り込みに、知らせていない列も読ませる", file: QUERY, from: "      const column = readable.get(columnId);\n      if (!column) return undefined;", to: "      const column = readable.get(columnId) ?? ctx.column(columnId);\n      if (!column) return undefined;", tests: SERVER_TEST },
  { name: "絞り込みに、設定の options を渡さない", file: QUERY, from: "row: { cell }, options: named.options }) === true;", to: "row: { cell }, options: {} }) === true;", tests: SERVER_TEST },
  { name: "絞り込みが失敗しても、合わない行として続ける", file: QUERY, from: '      throw new ApiError("failed", `絞り込み "${named.id}"（${named.filter.id}）が行 "${row.data.key}" で失敗しました: ${errorText(err)}`);', to: "      return false;", tests: SERVER_TEST },
  { name: "言語ごとの絞り込みの ID だけを書いたら、すべての言語が合う行にする", file: QUERY, from: '    return { raw, quantifier: "any", variants: targets.map((l) => filterVariant(ctx, namedDirect, l, needs)), kind: "filter" };', to: '    return { raw, quantifier: "all", variants: targets.map((l) => filterVariant(ctx, namedDirect, l, needs)), kind: "filter" };', tests: `${SERVER_TEST} ${SAMPLE_TEST}` },
  { name: "行に 1 回の絞り込みに、言語を付けても断らない", file: QUERY, from: '      if (named.scope !== "language") throw invalid(', to: "      if (false) throw invalid(", tests: SERVER_TEST },
  { name: "絞り込みの @all を、どれかの言語として扱う", file: QUERY, from: '      return { raw, quantifier: lowerSuffix === "all" ? "all" : "any", variants: targets.map((l) => filterVariant(ctx, named, l, needs)), kind: "filter" };', to: '      return { raw, quantifier: "any", variants: targets.map((l) => filterVariant(ctx, named, l, needs)), kind: "filter" };', tests: SERVER_TEST },
  { name: "絞り込みの @言語 を、対象の言語のどれかとして扱う", file: QUERY, from: '      if (one) return { raw, quantifier: "one", variants: [filterVariant(ctx, named, one, needs)], kind: "filter" };', to: "", tests: `${SERVER_TEST} ${SAMPLE_TEST}` },
  { name: "絞り込みを、true / false 以外と比べても断らない", file: QUERY, from: '  if (field.kind === "stale" || field.kind === "unsaved" || field.kind === "filter") {', to: '  if (field.kind === "stale" || field.kind === "unsaved") {', tests: SERVER_TEST },
  { name: "ない欄の説明に、使える絞り込みを並べない", file: QUERY, from: '${filters.length > 0 ? `絞り込み: ${filters.map((f) => (f.scope === "language" ? `${f.id}@言語` : f.id)).join(", ")}。` : ""}', to: "", tests: SERVER_TEST },

  // ---- サービス層: named（ボタンで選んだ絞り込み）
  { name: "named を、絞り込みに使わない", file: ROWS, from: "    named: compileNamed(ctx, req.named, languages),", to: "    named: undefined,", tests: `${SERVER_TEST} ${SAMPLE_TEST}` },
  { name: "named にない ID を、設定の filters にないと言って断らない", file: QUERY, from: "    if (!known.some((f) => f.id === id)) {", to: "    if (false) {", tests: SERVER_TEST },
  { name: "named に並べた絞り込みの、どれかに合う行にする（すべて、ではなく）", file: QUERY, from: "  return { needs, test: (row) => tests.every((t) => t(row)) };", to: "  return { needs, test: (row) => tests.some((t) => t(row)) };", tests: SERVER_TEST },
  { name: "named が配列でなくても断らない", file: QUERY, from: '  if (!Array.isArray(named) || named.some((id) => typeof id !== "string")) throw invalid("named は絞り込みの ID の配列で指定してください。");', to: "  if (!Array.isArray(named)) return undefined;", tests: SERVER_TEST },

  // ---- サービス層: 列の値の「空 / 空でない」
  { name: "empty の条件を、当てない", file: ROWS, from: "        if (p.empty !== undefined && isEmptyCellValue(v) !== p.empty) return false;\n", to: "", tests: SERVER_TEST },
  { name: "empty の true と false を、逆にする", file: ROWS, from: "        if (p.empty !== undefined && isEmptyCellValue(v) !== p.empty) return false;", to: "        if (p.empty !== undefined && isEmptyCellValue(v) === p.empty) return false;", tests: SERVER_TEST },
  { name: "empty が true / false でなくても断らない", file: ROWS, from: '      if (f?.empty !== undefined && typeof f.empty !== "boolean") throw new ApiError(', to: "      if (false) throw new ApiError(", tests: SERVER_TEST },
  { name: "empty だけの条件を、条件がないとして断る", file: ROWS, from: "      if (f?.values === undefined && f?.contains === undefined && f?.empty === undefined) throw new ApiError(", to: "      if (f?.values === undefined && f?.contains === undefined) throw new ApiError(", tests: SERVER_TEST },
  { name: "条件が 1 つもなくても断らない", file: ROWS, from: "      if (f?.values === undefined && f?.contains === undefined && f?.empty === undefined) throw new ApiError(", to: "      if (false) throw new ApiError(", tests: SERVER_TEST },

  // ---- コア: 設定の filters の解決
  { name: "登録されていない絞り込みを、警告せずに外す", file: RESOLVE, from: "      warnings.push(`${where} にある絞り込み \"${use.use}\" は登録されていません（使える絞り込み: ${ids.join(\", \") || \"なし\"}）。`);\n", to: "", tests: SERVER_TEST },
  { name: "列と同じ id の絞り込みを、そのまま使う", file: RESOLVE, from: "    if (columns.some((c) => c.id === id)) {", to: "    if (false) {", tests: SERVER_TEST },
  { name: "前の絞り込みと同じ id の絞り込みを、そのまま使う", file: RESOLVE, from: "    if (filters.some((f) => f.id === id)) {", to: "    if (false) {", tests: SERVER_TEST },
  { name: "条件式の欄に書けない id（空白や記号）を、そのまま使う", file: RESOLVE, from: '    if (typeof id !== "string" || id === "" || ID_FORBIDDEN.test(id) || RESERVED.has(id.toLowerCase())) {', to: '    if (typeof id !== "string" || id === "" || RESERVED.has(id.toLowerCase())) {', tests: SERVER_TEST },
  { name: "条件式の予約語の id を、そのまま使う", file: RESOLVE, from: '    if (typeof id !== "string" || id === "" || ID_FORBIDDEN.test(id) || RESERVED.has(id.toLowerCase())) {', to: '    if (typeof id !== "string" || id === "" || ID_FORBIDDEN.test(id)) {', tests: SERVER_TEST },
  { name: "設定の id を使わず、絞り込みの登録 ID を欄の名前にする", file: RESOLVE, from: "    const id = use.id === undefined ? use.use : use.id;", to: "    const id = use.use;", tests: `${SERVER_TEST} ${SAMPLE_TEST}` },
  { name: "設定の label で、ボタンの名前を上書きしない", file: RESOLVE, from: '      label: typeof use.label === "string" && use.label !== "" ? use.label : filter.label,', to: "      label: filter.label,", tests: `${SERVER_TEST} ${SAMPLE_TEST}` },
  { name: "設定の description で、説明を上書きしない", file: RESOLVE, from: '    const description = typeof use.description === "string" && use.description !== "" ? use.description : filter.description;', to: "    const description = filter.description;", tests: SAMPLE_TEST },
  { name: "設定の options を、絞り込みに渡さない", file: RESOLVE, from: '    const options: Options = typeof use.options === "object" && use.options !== null && !Array.isArray(use.options) ? (use.options as Options) : {};', to: "    const options: Options = {};", tests: `${SERVER_TEST} ${SAMPLE_TEST}` },
  { name: "読む列が設定にないことを、警告しない", file: RESOLVE, from: "    if (unknown.length > 0) {", to: "    if (false) {", tests: SERVER_TEST },
  { name: "形の違う filters の項目を、警告せずに外す", file: RESOLVE, from: '      warnings.push(`${where} は絞り込みの ID か { "use": "ID", "id": "欄の名前", "label": "ボタンの名前", "options": { … } } の形にしてください。この絞り込みは使いません。`);\n', to: "", tests: SERVER_TEST },
  { name: "絞り込みの scope に、entry と language 以外も通す", file: LOADER, from: '      if (kind === "filter" && typeof obj.scope === "string" && obj.scope !== "entry" && obj.scope !== "language") {', to: "      if (false) {", tests: LOADER_TEST },
  { name: "絞り込みに、関数 test がなくても通す", file: LOADER, from: '  filter: ["columns", "test"],', to: '  filter: ["columns"],', tests: LOADER_TEST },
  { name: "絞り込みに、label がなくても通す", file: LOADER, from: '  filter: ["label", "scope"],', to: '  filter: ["scope"],', tests: LOADER_TEST },

  // ---- 画面: 絞り込みの状態を、サービス層に送る形にする
  { name: "「空 / 空でない」の条件を、送らない", file: FILTERS, from: "    ...Object.entries(filters.empty)\n      .filter(([cellId]) => shown(cellId))\n      .map(([cellId, empty]) => ({ cellId, empty })),\n", to: "", tests: `${TEXT_TEST} ${STUDIO_TEST}` },
  { name: "表示していない言語の「空 / 空でない」の条件も、送る", file: FILTERS, from: "    ...Object.entries(filters.empty)\n      .filter(([cellId]) => shown(cellId))", to: "    ...Object.entries(filters.empty)", tests: TEXT_TEST },
  { name: "オンにした絞り込みの ID を、送らない", file: FILTERS, from: "    ...(filters.named.length ? { named: filters.named } : {}),\n", to: "", tests: `${TEXT_TEST} ${STUDIO_TEST}` },
  { name: "保存してあった「空 / 空でない」を、捨てる", file: FILTERS, from: '    empty: record(v.empty, (x): x is boolean => typeof x === "boolean"),', to: "    empty: {},", tests: TEXT_TEST },
  { name: "保存してあった「空 / 空でない」の、真偽でない値も通す", file: FILTERS, from: '    empty: record(v.empty, (x): x is boolean => typeof x === "boolean"),', to: "    empty: record(v.empty, (x): x is boolean => true),", tests: TEXT_TEST },
  { name: "保存してあった絞り込みの ID を、捨てる", file: FILTERS, from: '    named: Array.isArray(v.named) ? [...new Set(v.named.filter((x): x is string => typeof x === "string"))] : [],', to: "    named: [],", tests: TEXT_TEST },
  { name: "保存してあった絞り込みの ID の、文字でない値も通す", file: FILTERS, from: '    named: Array.isArray(v.named) ? [...new Set(v.named.filter((x): x is string => typeof x === "string"))] : [],', to: "    named: Array.isArray(v.named) ? [...new Set(v.named as string[])] : [],", tests: TEXT_TEST },
  { name: "設定の filters の絞り込みを、条件式の欄に出さない", file: QUERY_TEXT, from: "  for (const f of info.filters ?? []) {", to: "  for (const f of []) {", tests: TEXT_TEST },
  { name: "行に 1 回の絞り込みにも、言語を付けられることにする", file: QUERY_TEXT, from: 'perLanguage: f.scope === "language", languages: f.scope === "language" ? langIds : [], builtin: false });', to: "perLanguage: true, languages: langIds, builtin: false });", tests: TEXT_TEST },

  // ---- 画面: ツールバー
  { name: "アクション列も、絞り込む列に並べる", file: TOOLBAR, from: '  const filterable = props.columns.filter((c) => c.kind !== "actions");', to: "  const filterable = props.columns;", tests: STUDIO_TEST },
  { name: "絞り込んでいる列を、ボタンで残さない", file: TOOLBAR, from: "  const textCols = filterable.filter((c) => enumOptions(c) === undefined && (filtering(c) || c.id === picked));", to: "  const textCols = filterable.filter((c) => enumOptions(c) === undefined && c.id === picked);", tests: STUDIO_TEST },
  { name: "「ほかの列」から選んでも、その列の絞り込みを出さない", file: TOOLBAR, from: "  const textCols = filterable.filter((c) => enumOptions(c) === undefined && (filtering(c) || c.id === picked));", to: "  const textCols = filterable.filter((c) => enumOptions(c) === undefined && filtering(c));", tests: STUDIO_TEST },
  { name: "ボタンで出している列も、「ほかの列」に並べる", file: TOOLBAR, from: "  const otherCols = filterable.filter((c) => !enumCols.includes(c) && !textCols.includes(c));", to: "  const otherCols = filterable.filter((c) => !enumCols.includes(c));", tests: STUDIO_TEST },
  { name: "「ほかの列」から選んだ列の絞り込みを、閉じた状態で出す", file: TOOLBAR, from: "                startOpen={c.id === picked}", to: "                startOpen={false}", tests: STUDIO_TEST },
  { name: "値の有無を選んでも、絞り込みに入れない", file: TOOLBAR, from: "                  if (value === undefined) delete empty[cellId];\n                  else empty[cellId] = value;", to: "                  delete empty[cellId];", tests: STUDIO_TEST },
  { name: "値の有無を「指定なし」に戻しても、条件を外さない", file: TOOLBAR, from: '                  onChange={(e) => onEmpty(c.cellId, e.target.value === "" ? undefined : e.target.value === "empty")}', to: '                  onChange={(e) => onEmpty(c.cellId, e.target.value === "empty")}', tests: STUDIO_TEST },
  { name: "列の「解除」で、値の有無の条件を外さない", file: TOOLBAR, from: '                cells.forEach((c) => (onChange(c.cellId, ""), onEmpty(c.cellId, undefined)));', to: '                cells.forEach((c) => onChange(c.cellId, ""));', tests: STUDIO_TEST },
  { name: "効いている絞り込みの数に、値の有無と、設定の filters の絞り込みを数えない", file: TOOLBAR, from: "    Object.keys(filters.empty).length +\n    filters.named.length +\n", to: "", tests: STUDIO_TEST },
  { name: "「絞り込みを解除」で、設定の filters の絞り込みを外さない", file: TOOLBAR, from: 'where: "", builder: null, values: {}, contains: {}, empty: {}, named: [], onlyUntranslated: false,', to: 'where: "", builder: null, values: {}, contains: {}, empty: {}, onlyUntranslated: false,', tests: STUDIO_TEST },
  { name: "設定の filters の絞り込みを、ツールバーに出さない", file: TOOLBAR, from: "  const named = props.namedFilters ?? [];", to: "  const named: RowFilterInfo[] = [];", tests: STUDIO_TEST },
  { name: "絞り込みのボタンを、もう一度押しても外さない", file: TOOLBAR, from: "named: on ? filters.named.filter((id) => id !== f.id) : [...filters.named, f.id] })}", to: "named: on ? filters.named : [...filters.named, f.id] })}", tests: STUDIO_TEST },
  { name: "絞り込みのボタンに、説明を出さない", file: TOOLBAR, from: "                title={f.description ?? `「${f.label}」に該当する行のみ表示`}", to: "", tests: STUDIO_TEST },
];
