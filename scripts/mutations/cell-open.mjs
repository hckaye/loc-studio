// 壊し方の一覧: 行の高さ（全行表示、行を広げる）、セルを開いたときの動き（列の open と既定の動き、見比べる画面）、
// 言語の「基にする列」（basedOnColumn）、計算列を row.get で読むことと計算列の検証、本文の列の独自描画、進捗の計算（grid.progress）。
// 使い方: node scripts/mutation-check.mjs scripts/mutations/cell-open.mjs
// 実装を直して from の文字列が変わったら、ここも合わせる（合わないものは SKIP と出る）。
//
// 入れていない壊し方:
// - 「全行表示でも、行を広げる処理を通す」: 全行表示では、広げた印を出す条件（!allLines）が別にあるので、外から見た結果が変わらない。
// - 「行の高さを測らない（measureElement）」: jsdom は大きさを測らないので、画面のテストでは結果が変わらない。
//   本物のブラウザでの確認（apps/web/scripts/browser-check.mjs の「行の高さ」）が、行が重ならずに並ぶことを確かめる。
const COLUMNS = "packages/core/src/columns.ts";
const COLUMNS_TEST = "packages/core/src/columns.test.ts";
const VALIDATION = "packages/core/src/validation.ts";
const VALIDATION_TEST = "packages/core/src/validation.test.ts";
const VALIDATE_PROJECT = "packages/core/src/validate-project.ts";
const PROJECT = "packages/core/src/project.ts";
const ISSUES = "packages/server/src/issues.ts";
const ROWS = "packages/server/src/rows.ts";
const INFO = "packages/server/src/plugins-api.ts";
const BASE_TEST = "packages/server/src/base-column.test.ts";
const PROGRESS_TEST = "packages/server/src/progress.test.ts";
const GRID = "apps/web/components/grid/Grid.tsx";
const CELLS = "apps/web/components/grid/cells.tsx";
const VIEW = "apps/web/components/CellViewDialog.tsx";
const STUDIO = "apps/web/components/Studio.tsx";
const TREE = "apps/web/components/ResourceTree.tsx";
const REFERENCE = "apps/web/components/reference.tsx";
const MODEL = "apps/web/lib/client/model.ts";
const PREFS = "apps/web/lib/client/prefs.ts";
const EDITORS = "apps/web/components/ProjectConfigEditors.tsx";
const OPEN_TEST = "apps/web/components/cell-open.test.tsx";
const EDIT_TEST = "apps/web/components/EditModal.test.tsx";
const EDITORS_TEST = "apps/web/components/settings-editors.test.tsx";

export default [
  // ---- コア: 列の open の書き方の確認
  { name: "open の、知らない動きの名前を通す", file: COLUMNS, from: "    if (!(OPEN_MODES as readonly string[]).includes(open)) return", to: "    if (false) return", tests: COLUMNS_TEST },
  { name: "行に 1 つの列に、open: \"edit\" を許す", file: COLUMNS, from: "    if (open === \"edit\" && column.scope !== \"language\") return", to: "    if (false) return", tests: COLUMNS_TEST },
  { name: "open に、action と renderer と cards の 2 つ以上（か、どれもなし）を許す", file: COLUMNS, from: "  if ([action, renderer, cards].filter((v) => v !== undefined).length !== 1) return", to: "  if (false) return", tests: COLUMNS_TEST },
  // ---- 列の open の cards（カードを並べた画面）の書き方
  { name: "cards の、設定にない列を通す", file: COLUMNS, from: "      if (!ids.has(column)) return", to: "      if (false) return", tests: COLUMNS_TEST },
  { name: "cards の、操作の列を通す", file: COLUMNS, from: "      if (isActions(column)) return", to: "      if (false) return", tests: COLUMNS_TEST },
  { name: "cards の、設定にない言語を通す", file: COLUMNS, from: "      if (language !== undefined && (typeof language !== \"string\" || !languages.has(language))) {", to: "      if (false) {", tests: COLUMNS_TEST },
  { name: "cards の、language と basedOn の両方を通す", file: COLUMNS, from: "      if (basedOn === true && language !== undefined) return", to: "      if (false) return", tests: COLUMNS_TEST },
  { name: "cards の、空の段を通す", file: COLUMNS, from: "    if (!Array.isArray(row) || row.length === 0) return", to: "    if (!Array.isArray(row)) return", tests: COLUMNS_TEST },
  { name: "cards の、登録されていない独自描画を通す", file: COLUMNS, from: "        if (registry.get(\"renderer\", renderer) === undefined) {\n          const known", to: "        if (false) {\n          const known", tests: COLUMNS_TEST },
  // ---- 画面: カードを並べた画面
  { name: "open の cards を、独自描画の画面として開く", file: GRID, from: "    } else if (\"cards\" in open) props.onOpenCell(rowIndex, gc, { cards: open.cards });\n", to: "    }\n", tests: OPEN_TEST },
  { name: "カードの言語を、いつも開いたセルの言語にする", file: VIEW, from: "          const id = card.language ?? (card.basedOn ? language?.basedOn : language?.id);", to: "          const id = language?.id;", tests: OPEN_TEST },
  { name: "カードの basedOn を無視する", file: VIEW, from: "          const id = card.language ?? (card.basedOn ? language?.basedOn : language?.id);", to: "          const id = card.language ?? language?.id;", tests: OPEN_TEST },
  { name: "カードの見出しの {language} と {column} を置き換えない", file: VIEW, from: "card.label !== undefined ? card.label.replaceAll(\"{language}\", lang?.label ?? \"\").replaceAll(\"{column}\", name) :", to: "card.label !== undefined ? card.label :", tests: OPEN_TEST },
  { name: "カードの renderer より、列の renderer を使う", file: VIEW, from: "          const renderer = card.renderer ?? column.renderer;", to: "          const renderer = column.renderer;", tests: OPEN_TEST },
  { name: "カードの列の renderer を使わない", file: VIEW, from: "          const renderer = card.renderer ?? column.renderer;", to: "          const renderer = card.renderer;", tests: OPEN_TEST },
  { name: "その言語にない列のカードにも、値を出す", file: VIEW, from: "          if (!columnAppliesTo(column, lang.id)) return", to: "          if (false) return", tests: OPEN_TEST },
  { name: "操作の列も、カードにする", file: VIEW, from: "          if (!column || column.kind === \"actions\") return [];", to: "          if (!column) return [];", tests: OPEN_TEST },
  { name: "カードの残らない段も出す", file: VIEW, from: "      .filter((row) => row.length > 0);\n  }, [mode, info, language, detail]);", to: "      ;\n  }, [mode, info, language, detail]);", tests: OPEN_TEST },
  { name: "独自描画に、同じ行のセルの検証の指摘を渡さない（row.cell）", file: VIEW, from: "        ...(found.issues ? { issues: found.issues.map(", to: "        ...(false ? { issues: found.issues!.map(", tests: OPEN_TEST },
  { name: "独自描画に、同じ行のセルの生成の状態と説明を渡さない（row.cell）", file: VIEW, from: "        ...(found.generated ? { generated: found.generated } : {}),\n        ...(found.comment ? { comment: found.comment } : {}),\n", to: "", tests: OPEN_TEST },
  { name: "open の、セルにも行にも実行できないアクションを通す", file: COLUMNS, from: "    if (registered.target !== \"cell\" && registered.target !== \"row\") return", to: "    if (false) return", tests: COLUMNS_TEST },
  { name: "open の、設定の actions にないアクションを通す", file: COLUMNS, from: "    if (!configured) return", to: "    if (false) return", tests: COLUMNS_TEST },
  { name: "open の、登録されていない独自描画を通す", file: COLUMNS, from: "  if (registry.get(\"renderer\", renderer) === undefined) {\n    const ids = registry.list(\"renderer\")", to: "  if (false) {\n    const ids = registry.list(\"renderer\")", tests: COLUMNS_TEST },
  { name: "誤った open を、列に残す", file: COLUMNS, from: "        delete column.open;\n", to: "", tests: COLUMNS_TEST },
  // ---- コア: 言語の「基にする列」
  { name: "basedOn のない言語の basedOnColumn を使う", file: COLUMNS, from: "  if (language.basedOn === undefined) return { problem:", to: "  if (false) return { problem:", tests: `${COLUMNS_TEST} ${BASE_TEST}` },
  { name: "アクション列と生成列を、基にする列として通す", file: COLUMNS, from: "  if (column.kind === \"actions\" || column.kind === \"generated\") {", to: "  if (false) {", tests: COLUMNS_TEST },
  { name: "生成列を、基にする列として通す", file: COLUMNS, from: "  if (column.kind === \"actions\" || column.kind === \"generated\") {", to: "  if (column.kind === \"actions\") {", tests: COLUMNS_TEST },
  { name: "基にする言語にない列を、基にする列として通す", file: COLUMNS, from: "  if (column.scope === \"language\" && !columnAppliesTo(column, language.basedOn)) {", to: "  if (false) {", tests: COLUMNS_TEST },
  { name: "本文の列を指した basedOnColumn を、列の指定として扱う", file: COLUMNS, from: "  if (column.kind === \"text\") return {};\n", to: "", tests: `${COLUMNS_TEST} ${BASE_TEST}` },
  { name: "使えない basedOnColumn を、警告にしない", file: PROJECT, from: "    ...baseColumnWarnings,\n", to: "", tests: BASE_TEST },
  // ---- コア: 計算列を読む RowReader
  { name: "計算の途中で自分自身を読んでも、止めない", file: COLUMNS, from: "      if (running.has(k)) return { value: undefined };", to: "      if (false) return { value: undefined };", tests: COLUMNS_TEST },
  { name: "その言語にない計算列も、計算する", file: COLUMNS, from: "      if (column.scope === \"language\" && (lang === undefined || !columnAppliesTo(column, lang))) return { value: undefined };", to: "", tests: COLUMNS_TEST },
  { name: "計算列を、元の RowReader から読む（計算しない）", file: COLUMNS, from: "      if (column?.kind !== \"computed\") return base.get(columnId, language);", to: "      if (true) return base.get(columnId, language);", tests: `${COLUMNS_TEST} ${BASE_TEST}` },
  { name: "計算列に、列の options を渡さない", file: COLUMNS, from: "    const r = column.compute({ ...ctx, options: column.options ?? {} });", to: "    const r = column.compute({ ...ctx, options: {} });", tests: COLUMNS_TEST },
  // ---- コア: 計算列の検証と、コマンドラインの検証
  { name: "名指しされた計算列を、検証の対象にしない", file: VALIDATION, from: "(c.kind === \"meta\" || c.kind === \"computed\") && named.has(c.id)", to: "c.kind === \"meta\" && named.has(c.id)", tests: `${VALIDATION_TEST} ${BASE_TEST}` },
  { name: "コマンドラインの検証で、基にする列を使わない", file: VALIDATE_PROJECT, from: "        if (baseLanguage && baseColumn) {", to: "        if (false) {", tests: BASE_TEST },
  { name: "コマンドラインの検証で、計算列の値を計算しない", file: VALIDATE_PROJECT, from: "const raw = column.kind === \"computed\" ? row.get(column.id, language?.id) : language ?", to: "const raw = language ?", tests: BASE_TEST },
  // ---- サービス層: 基にする列の値
  { name: "検証の基の値に、基にする列を使わない", file: ISSUES, from: "    columnOf.set(language.id, column);\n", to: "", tests: BASE_TEST },
  { name: "基にする列の、列ソースの値を読まない", file: ISSUES, from: "    s.languages.add(column.scope === \"language\" ? language.basedOn : undefined);", to: "", tests: BASE_TEST },
  { name: "基にする列に値のない行にも、基の値を渡す", file: ISSUES, from: "      return raw === undefined || raw === null ? undefined : { language: baseLang, value: cellValueText(raw) };", to: "      return { language: baseLang, value: cellValueText(raw) };", tests: BASE_TEST },
  { name: "プロジェクトの情報に、基にする列を出さない", file: INFO, from: "        return column ? [[l.id, column.id] as const] : [];", to: "        return [];", tests: BASE_TEST },
  // ---- サービス層: 進捗の計算
  { name: "進捗の計算の結果を、集計に入れない", file: ROWS, from: "  if (custom) stats.custom = custom;\n", to: "", tests: PROGRESS_TEST },
  { name: "進捗の計算が返した、プロジェクトにない言語を通す", file: ROWS, from: "      if (!ctx.language(lang)) {\n        ctx.warn(`${where}が返した言語", to: "      if (false) {\n        ctx.warn(`${where}が返した言語", tests: PROGRESS_TEST },
  { name: "進捗の計算が返した、正しくない数を通す", file: ROWS, from: "      if (!ok) {", to: "      if (false) {", tests: PROGRESS_TEST },
  { name: "進捗の計算の、complete が total を超える値を通す", file: ROWS, from: " && complete >= 0 && total >= 0 && complete <= total;", to: " && complete >= 0 && total >= 0;", tests: PROGRESS_TEST },
  { name: "進捗の計算の、負の数を通す", file: ROWS, from: " && complete >= 0 && total >= 0 && complete <= total;", to: " && total >= 0 && complete <= total;", tests: PROGRESS_TEST },
  { name: "進捗の計算が失敗したら、結果なし（列の進捗に戻る形）にする", file: ROWS, from: "    ctx.warn(`${where}が失敗しました: ${errorText(err)}`);\n    return {};", to: "    ctx.warn(`${where}が失敗しました: ${errorText(err)}`);\n    return undefined;", tests: PROGRESS_TEST },
  { name: "進捗の計算の失敗を、警告にしない", file: ROWS, from: "    ctx.warn(`${where}が失敗しました: ${errorText(err)}`);\n", to: "", tests: PROGRESS_TEST },
  { name: "配列の結果を、失敗として扱わない", file: ROWS, from: "    if (typeof result !== \"object\" || result === null || Array.isArray(result)) throw", to: "    if (typeof result !== \"object\" || result === null) throw", tests: PROGRESS_TEST },
  { name: "進捗の計算に、設定の options を渡さない", file: ROWS, from: "languages: ctx.project.languages, columns: ctx.columns(), options });", to: "languages: ctx.project.languages, columns: ctx.columns(), options: {} });", tests: PROGRESS_TEST },
  { name: "プロジェクトの情報に、進捗の計算を出さない", file: INFO, from: "progressUnit: ctx.progressUnit(), ...(progress ? { progress } : {}) },", to: "progressUnit: ctx.progressUnit() },", tests: PROGRESS_TEST },
  { name: "プロジェクトの情報に、進捗の計算の単位を出さない", file: INFO, from: "...(typeof calculator.unit === \"string\" && calculator.unit !== \"\" ? { unit: calculator.unit } : {})", to: "", tests: PROGRESS_TEST },
  { name: "登録されていない進捗の計算を、警告にしない", file: PROJECT, from: "    } else if (registry.get(\"progress\", use) === undefined) {", to: "    } else if (false) {", tests: PROGRESS_TEST },
  { name: "書き方の誤った grid.progress を、警告にしない", file: PROJECT, from: "    if (typeof use !== \"string\" || use === \"\") {\n      warnings.push(`設定の grid.progress は", to: "    if (false) {\n      warnings.push(`設定の grid.progress は", tests: PROGRESS_TEST },
  // ---- 画面: 行の高さ
  { name: "覚えていない行の高さを、1 行表示にする", file: PREFS, from: "  return DENSITIES.includes(value as Density) ? (value as Density) : \"all\";", to: "  return DENSITIES.includes(value as Density) ? (value as Density) : 1;", tests: OPEN_TEST },
  { name: "知らない行の高さの値を、そのまま使う", file: PREFS, from: "  return DENSITIES.includes(value as Density) ? (value as Density) : \"all\";", to: "  return (value ?? \"all\") as Density;", tests: OPEN_TEST },
  { name: "全行表示でも、行の高さをそろえる", file: GRID, from: "          const auto = allLines || isExpanded;", to: "          const auto = isExpanded;", tests: OPEN_TEST },
  { name: "広げた行を、中身に合わせた高さにしない", file: GRID, from: "          const auto = allLines || isExpanded;", to: "          const auto = allLines;", tests: OPEN_TEST },
  { name: "切れていないセルでも、行を広げる", file: GRID, from: "    if (!open && !always && !(colIndex !== undefined && isTruncated(cellElement(rowIndex, colIndex)))) return;", to: "", tests: OPEN_TEST },
  { name: "広げた行を、もう一度のダブルクリックで戻さない", file: GRID, from: "    if (open) next.delete(row.key);\n    else next.add(row.key);", to: "    next.add(row.key);", tests: OPEN_TEST },
  { name: "開く動きのないセルを、広げない", file: GRID, from: "    } else toggleExpand(rowIndex, colIndex, false);", to: "    }", tests: OPEN_TEST },
  // ---- 画面: セルを開いたときの動き
  { name: "open: \"none\" でも、既定の動きをする", file: GRID, from: "    if (open === \"none\") return true;", to: "    if (open === \"none\") return false;", tests: OPEN_TEST },
  { name: "open: \"expand\" で、行を広げない", file: GRID, from: "    if (open === \"expand\") toggleExpand(rowIndex, colIndex, true);", to: "    if (open === \"expand\") return true;", tests: OPEN_TEST },
  { name: "open: \"expand\" を、切れているときだけにする", file: GRID, from: "    if (open === \"expand\") toggleExpand(rowIndex, colIndex, true);", to: "    if (open === \"expand\") toggleExpand(rowIndex, colIndex, false);", tests: OPEN_TEST },
  { name: "open: \"edit\" で、編集画面を開かない", file: GRID, from: "      if (gc.language !== undefined) props.onOpenEditor(rowIndex, gc);\n    } else if (open === \"view\"", to: "    } else if (open === \"view\"", tests: OPEN_TEST },
  { name: "open: \"text\" を、見比べる画面で開く", file: GRID, from: "    } else if (open === \"view\" || open === \"text\") props.onOpenCell(rowIndex, gc, open);", to: "    } else if (open === \"view\" || open === \"text\") props.onOpenCell(rowIndex, gc, \"view\");", tests: OPEN_TEST },
  { name: "open の { action } を、実行しない", file: GRID, from: "      if (row) props.onOpenAction(row, gc, open.action);", to: "", tests: OPEN_TEST },
  { name: "計算列と生成列のダブルクリックで、見比べる画面を開かない", file: GRID, from: "    else if (viewOnly(gc) || gc.kind === \"generated\") props.onOpenCell(rowIndex, gc, \"view\");", to: "    else if (false) props.onOpenCell(rowIndex, gc, \"view\");", tests: OPEN_TEST },
  { name: "生成列のダブルクリックで、見比べる画面を開かない", file: GRID, from: "    else if (viewOnly(gc) || gc.kind === \"generated\") props.onOpenCell(rowIndex, gc, \"view\");", to: "    else if (viewOnly(gc)) props.onOpenCell(rowIndex, gc, \"view\");", tests: OPEN_TEST },
  { name: "Enter で、計算列の見比べる画面を開かない", file: GRID, from: "    else if (viewOnly(gc)) props.onOpenCell(rowIndex, gc, \"view\");\n    else if (gc.kind === \"string\" || gc.kind === \"number\") setEditing({ row: rowIndex, cellId: gc.cellId });\n    else cellElement", to: "    else if (gc.kind === \"string\" || gc.kind === \"number\") setEditing({ row: rowIndex, cellId: gc.cellId });\n    else cellElement", tests: OPEN_TEST },
  { name: "編集できない文字・数値の列を、その場の入力欄で開く", file: GRID, from: "gc.kind === \"computed\" || ((gc.kind === \"string\" || gc.kind === \"number\") && !canEditCell(info, gc).ok);", to: "gc.kind === \"computed\";", tests: OPEN_TEST },
  { name: "編集できる文字・数値の列も、見比べる画面で開く", file: GRID, from: "gc.kind === \"computed\" || ((gc.kind === \"string\" || gc.kind === \"number\") && !canEditCell(info, gc).ok);", to: "gc.kind === \"computed\" || gc.kind === \"string\" || gc.kind === \"number\";", tests: OPEN_TEST },
  { name: "実行できない役割の人にも、open のアクションを実行する", file: STUDIO, from: "      if (!allowed.ok) return push(\"info\", allowed.reason ?? `${action.label} は実行できません`);", to: "", tests: OPEN_TEST },
  { name: "本文でない列から開いた編集画面に、その列を本文として渡す", file: STUDIO, from: "gc: gc.kind === \"text\" ? gc : { ...gc, col: textColumn, kind: \"text\", cellId: cellIdOf(textColumn, gc.language) } });", to: "gc });", tests: OPEN_TEST },
  { name: "編集画面に移っても、見比べる画面を閉じない", file: STUDIO, from: "      setCellView(null);\n      setEdit({ rowIndex, gc: gc.kind", to: "      setEdit({ rowIndex, gc: gc.kind", tests: OPEN_TEST },
  // ---- 画面: 見比べる画面
  { name: "本文の列を開いたときも、その言語の本文を並べる", file: VIEW, from: "language && textColumn && col.kind !== \"text\" && columnAppliesTo(textColumn, language.id) && detail", to: "language && textColumn && columnAppliesTo(textColumn, language.id) && detail", tests: OPEN_TEST },
  { name: "見比べる画面で、計算の失敗の理由を出さない", file: VIEW, from: "          {cell?.error && (\n            <div className=\"hint-error\" role=\"alert\">", to: "          {false && (\n            <div className=\"hint-error\" role=\"alert\">", tests: OPEN_TEST },
  { name: "見比べる画面で、最後の行より先に進む", file: VIEW, from: "      if (next < 0 || next >= props.total) return;\n", to: "", tests: OPEN_TEST },
  { name: "見比べる画面の値の欄を、列の独自描画で描かない", file: VIEW, from: "            ) : col.renderer ? (\n              rendered(col.renderer, plain)\n            ) : option ? (", to: "            ) : option ? (", tests: OPEN_TEST },
  { name: "独自描画の画面に、同じ行の値を読む窓口を渡さない", file: VIEW, from: "        readOnly: true,\n        row: rowGetter,", to: "        readOnly: true,", tests: OPEN_TEST },
  { name: "行に 1 つの列の参照に、訳し先の言語の本文も並べる", file: VIEW, from: "      .filter((l) => l.basedOn === undefined && columnAppliesTo(textColumn, l.id))", to: "      .filter((l) => columnAppliesTo(textColumn, l.id))", tests: OPEN_TEST },
  // ---- 画面: 本文の列の独自描画
  { name: "空の本文も、独自描画に渡す", file: CELLS, from: "          {gc.col.renderer && v !== \"\" ? (", to: "          {gc.col.renderer ? (", tests: OPEN_TEST },
  { name: "本文の独自描画に、保存の口を渡す", file: CELLS, from: "  const readOnly = gc.kind === \"text\" || gc.kind === \"computed\"", to: "  const readOnly = gc.kind === \"computed\"", tests: OPEN_TEST },
  // ---- 画面: 基にする列と参照欄
  { name: "参照欄で、基にする列を使わない（本文を出す）", file: MODEL, from: "  const id = info.baseColumns[language.id];", to: "  const id = undefined as string | undefined;", tests: EDIT_TEST },
  { name: "基の本文と同じ言語を、参照の言語として重ねて出す", file: REFERENCE, from: "  const seen = new Set<string>(base && !base.custom ? [base.language.id] : []);", to: "  const seen = new Set<string>();", tests: EDIT_TEST },
  { name: "基にする列のある言語で、基の言語の本文を、参照の言語に並べられない", file: REFERENCE, from: "  const seen = new Set<string>(base && !base.custom ? [base.language.id] : []);", to: "  const seen = new Set<string>(base ? [base.language.id] : []);", tests: EDIT_TEST },
  { name: "行に 1 つの基にする列の名前に、言語を付ける", file: REFERENCE, from: "label: !base.custom ? base.language.label : base.column.scope === \"language\" ? `${base.language.label} / ${columnLabel(base.column)}` : columnLabel(base.column),", to: "label: !base.custom ? base.language.label : `${base.language.label} / ${columnLabel(base.column)}`,", tests: EDIT_TEST },
  { name: "設定の画面: 原文にしても、基にする列を残す", file: EDITORS, from: "                      return e.target.value === \"\" ? rest : { ...rest, basedOn: e.target.value, ...(basedOnColumn !== undefined ? { basedOnColumn } : {}) };", to: "                      return e.target.value === \"\" ? { ...rest, ...(basedOnColumn !== undefined ? { basedOnColumn } : {}) } : { ...rest, basedOn: e.target.value, ...(basedOnColumn !== undefined ? { basedOnColumn } : {}) };", tests: EDITORS_TEST },
  { name: "設定の画面: 「（本文）」に戻しても、基にする列を消さない", file: EDITORS, from: "                      return e.target.value === \"\" ? rest : { ...rest, basedOnColumn: e.target.value };", to: "                      return { ...rest, basedOnColumn: e.target.value };", tests: EDITORS_TEST },
  { name: "設定の画面: 原文の言語でも、基にする列を選べる", file: EDITORS, from: "                  disabled={off || l.basedOn === undefined}", to: "                  disabled={off}", tests: EDITORS_TEST },
  // ---- 画面: ツリーの進捗
  { name: "進捗の計算を選んでいても、列から数えた進捗を出す", file: TREE, from: "      const per = custom ? stats[id]?.custom : col ? stats[id]?.progress[col.id] : undefined;", to: "      const per = col ? stats[id]?.progress[col.id] : undefined;", tests: OPEN_TEST },
  { name: "進捗の計算の結果がないとき、列から数えた進捗に戻す", file: TREE, from: "      const per = custom ? stats[id]?.custom : col ? stats[id]?.progress[col.id] : undefined;", to: "      const per = (custom ? stats[id]?.custom : undefined) ?? (col ? stats[id]?.progress[col.id] : undefined);", tests: OPEN_TEST },
  { name: "進捗の計算の単位ではなく、行数などの単位を出す", file: TREE, from: "  const progressUnit = custom ? custom.unit : UNIT_LABEL[info.grid.progressUnit];", to: "  const progressUnit = UNIT_LABEL[info.grid.progressUnit];", tests: OPEN_TEST },
];
