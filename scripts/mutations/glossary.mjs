// 壊し方の一覧: 用語集（用語の集め方と探し方、用語の記法、用語ソース、サービス層の glossary と tokens、
// 生成器への受け渡し、LLM の機械翻訳、コマンドラインの glossary、画面の印と「原文の用語」）。
// 使い方: node scripts/mutation-check.mjs scripts/mutations/glossary.mjs
// 実装を直して from の文字列が変わったら、ここも合わせる（合わないものは SKIP と出る）。
//
// 入れていない壊し方:
// - 「同時に用語集が要っても、用語ソースを 1 回だけ呼ぶ」の処理を外す: テストは 1 つずつ順に呼ぶので、外から見た結果が変わらない。
// - 「用語集を覚えておく数（8）」を変える: 利用者ごとに見えるリソースが違うときの性能のためで、結果は変わらない。
const CORE = "packages/core/src/glossary.ts";
const CORE_TEST = "packages/core/src/glossary.test.ts";
const PROJECT = "packages/core/src/project.ts";
const SERVER_TEST = "packages/server/src/glossary.test.ts";
const CONTEXT = "packages/server/src/context.ts";
const LLM = "packages/plugin-llm/src/translate.ts";
const LLM_TEST = "packages/plugin-llm/src/translate.test.ts";
const MODAL = "apps/web/components/EditModal.tsx";
const MODAL_TEST = "apps/web/components/EditModal.test.tsx";
const WEB_TEST = "apps/web/components/glossary.test.tsx";

export default [
  // ---- コア: 用語の探し方
  { name: "長い表記を先に試さない", file: CORE, from: "    for (const list of index.values()) list.sort((a, b) => b.raw.length - a.raw.length);", to: "", tests: CORE_TEST },
  { name: "大文字と小文字を区別する", file: CORE, from: "            if (text.slice(i, end).toLowerCase() !== form.lower) continue;", to: "            if (text.slice(i, end) !== form.raw) continue;", tests: CORE_TEST },
  { name: "語の頭を確かめない", file: CORE, from: "            if (form.boundary && WORDISH.test(charBefore(text, i))) continue;", to: "", tests: CORE_TEST },
  { name: "見つけた用語の中から、また探す（重なりを許す）", file: CORE, from: "        i += matched > 0 ? matched : 1;", to: "        i += 1;", tests: CORE_TEST },
  // ---- コア: 用語の集め方
  { name: "用語集のリソースの行を用語にしない", file: CORE, from: "  return resource.glossary === true || data.term === true;", to: "  return data.term === true;", tests: `${CORE_TEST} ${SERVER_TEST}` },
  { name: "表記の前後の空白を除かない", file: CORE, from: "      const v = textOf(data, language)?.trim();", to: "      const v = textOf(data, language);", tests: `${CORE_TEST} ${SERVER_TEST}` },
  { name: "用語ソースの、重複した ID の用語を捨てない", file: CORE, from: "e.key === \"\" || seen.has(e.key) ||", to: "e.key === \"\" ||", tests: `${CORE_TEST} ${SERVER_TEST}` },
  { name: "用語ソースの、プロジェクトにない言語の表記を捨てない", file: CORE, from: "      if (!known.has(language) || typeof value !== \"string\") continue;", to: "      if (typeof value !== \"string\") continue;", tests: `${CORE_TEST} ${SERVER_TEST}` },
  // ---- コア: 記法を重ねる処理
  { name: "term の付いたトークンも、後ろの記法に渡す", file: PROJECT, from: "        if (token.kind !== \"text\" || token.term) {", to: "        if (token.kind !== \"text\") {", tests: CORE_TEST },
  { name: "用語集を使わない記法にも、用語集を渡す", file: PROJECT, from: "      const sctx = syntax.usesGlossary === true ? withGlossary : withoutGlossary;", to: "      const sctx = withGlossary;", tests: CORE_TEST },
  // ---- 同梱の実装
  { name: "用語の記法が、言語のない本文でも探す", file: "packages/builtin/src/syntax.ts", from: "    if (!ctx?.glossary || !ctx.language) return [];", to: "    if (!ctx?.glossary) return [];", tests: "packages/builtin/src/syntax.test.ts" },
  { name: "ツリーが用語集の印を付けない", file: "packages/builtin/src/glob-tree.ts", from: "  if (isGlossary(rel)) resource.glossary = true;", to: "", tests: `packages/builtin/src/glob-tree.test.ts ${SERVER_TEST}` },
  { name: "CSV の印の列の値を、空でなければ印ありとする", file: "packages/builtin/src/csv.ts", from: "isTermMark(cellValue(rec, layout.term.index))", to: "cellValue(rec, layout.term.index) !== \"\"", tests: "packages/builtin/src/csv.test.ts" },
  { name: "CSV のキーの glob で印を付けない", file: "packages/builtin/src/csv.ts", from: " || opts.term?.keys?.(key)) entry.term = true;", to: ") entry.term = true;", tests: `packages/builtin/src/csv.test.ts ${SERVER_TEST}` },
  { name: "新しいリソースに印の列の見出しを入れない", file: "packages/builtin/src/csv.ts", from: "  if (opts.term?.column !== undefined && !headers.includes(opts.term.column)) {", to: "  if (false) {", tests: "packages/builtin/src/csv.test.ts" },
  { name: "csvGlossary が .tsv もカンマ区切りで読む", file: "packages/builtin/src/csv-glossary.ts", from: "filePath.toLowerCase().endsWith(\".tsv\") ? tsvFormat : csvFormat", to: "csvFormat", tests: "packages/builtin/src/csv-glossary.test.ts" },
  // ---- サービス層
  { name: "用語ソースの結果を覚えておかない", file: CONTEXT, from: "      if (!cached || cached.gen !== gen || this.now() - cached.at >= ttl) {", to: "      if (true) {", tests: SERVER_TEST },
  { name: "用語ソースが失敗したら、前に読めた用語を捨てる", file: CONTEXT, from: "              const keep = prev && prev.gen === gen;", to: "              const keep = false;", tests: SERVER_TEST },
  { name: "用語集のリソースも、読み込み済みなら読み直さない", file: CONTEXT, from: "(resource.glossary === true ? undefined : this.docs.peek(resource.id))", to: "this.docs.peek(resource.id)", tests: SERVER_TEST },
  { name: "用語集が変わっても、検証の結果を使い回す", file: "packages/server/src/documents.ts", from: "  const issues = cached.issues.get(glossary);", to: "  const issues = [...cached.issues.values()].pop();", tests: SERVER_TEST },
  { name: "用語集を使わない生成器にも、用語集を渡す", file: "packages/server/src/cells.ts", from: "  if (generator.usesGlossary === true) {", to: "  if (true) {", tests: SERVER_TEST },
  { name: "glossary の text だけの指定を断らない", file: "packages/server/src/glossary.ts", from: "  if (p.text !== undefined && p.language === undefined) throw", to: "  if (false) throw", tests: SERVER_TEST },
  { name: "glossary が用語ソースの ID を返さない", file: "packages/server/src/glossary.ts", from: "    if (term.source !== undefined) out.source = term.source;", to: "", tests: SERVER_TEST },
  { name: "tokens が language を記法に渡さない", file: "packages/server/src/issues.ts", from: "  return texts.map((t) => tokenize(t, language));", to: "  return texts.map((t) => tokenize(t));", tests: SERVER_TEST },
  { name: "行に用語の印を付けない", file: "packages/server/src/rows.ts", from: "  if (doc.resource.glossary === true || data.term === true) row.term = true;", to: "", tests: SERVER_TEST },
  // ---- LLM の機械翻訳
  { name: "本文に用語がなくても、入力に用語集を足す", file: LLM, from: "      if (items.length > 0) {\n        input.extra = { glossary: items };", to: "      if (true) {\n        input.extra = { glossary: items };", tests: LLM_TEST },
  { name: "訳語の言語の表記のない用語も渡す", file: LLM, from: "        if (target !== undefined) items.push({ source, target });", to: "        items.push({ source, target: target ?? \"\" });", tests: LLM_TEST },
  { name: "用語集の指示をプロンプトに足さない", file: LLM, from: "    if (glossary.items.length > 0) lines.push(", to: "    if (false) lines.push(", tests: LLM_TEST },
  // ---- コマンドライン
  { name: "--find だけの指定を断らない", file: "apps/cli/src/args.ts", from: "  if ((options.find === undefined) !== (options.language === undefined)) throw", to: "  if (false) throw", tests: "apps/cli/src/batch.test.ts" },
  // ---- 画面
  { name: "参照の本文の用語に印を付けない", file: MODAL, from: "const term = t.term ? termByKey.get(termKey(t.term)) : undefined;", to: "const term = false ? termByKey.get(\"\") : undefined;", tests: MODAL_TEST },
  { name: "「原文の用語」に、印のない用語集の用語も並べる", file: MODAL, from: "  const terms = baseTermRefs.flatMap((k) => termByKey.get(k) ?? []);", to: "  const terms = [...termByKey.values()];", tests: MODAL_TEST },
  { name: "ツリーに「用語集」を出さない", file: "apps/web/components/ResourceTree.tsx", from: "            {n.resource?.glossary && (", to: "            {false && (", tests: WEB_TEST },
  { name: "表のキーに「用語」を出さない", file: "apps/web/components/grid/cells.tsx", from: "          {row.term && (", to: "          {false && (", tests: WEB_TEST },
  // ---- 読めないリソースと、記法の並び
  { name: "サービス層: 読めないリソースがあると、用語集を作れずにほかのリソースも失敗する", file: CONTEXT, from: "        parts.push(`${resource.id}\\u0000failed`);\n        continue;", to: "        throw err;", tests: SERVER_TEST },
  { name: "コア: 読めないリソースを飛ばさない", file: CORE, from: "      deps.onResourceError(resource, err);\n      continue;", to: "      throw err;", tests: CORE_TEST },
  // ---- Web モード: 生成器の用語集と、検証の結果の使い回し
  { name: "生成器に渡す用語集を、見えるリソースだけで作る（サービス層）", file: CONTEXT, from: "    const scope = opts.unrestricted ? { ignoreVisibility: true } : {};", to: "    const scope = {};", tests: SERVER_TEST },
  { name: "表示の「変更あり」の判定で、見えるリソースだけの用語集を渡す", file: "packages/server/src/cells.ts", from: "      glossary = await ctx.glossary({ unrestricted: true });", to: "      glossary = await ctx.glossary();", tests: SERVER_TEST },
  { name: "生成するときに、見えるリソースだけの用語集を渡す", file: "packages/server/src/generate.ts", from: "await ctx.glossary({ unrestricted: true }) : undefined;", to: "await ctx.glossary() : undefined;", tests: SERVER_TEST },
  { name: "検証の結果を、用語集の中身ごとに 1 つしか覚えない", file: "packages/server/src/documents.ts", from: "  while (cached.issues.size > VALIDATION_GLOSSARY_VARIANTS)", to: "  while (cached.issues.size > 1)", tests: SERVER_TEST },
  { name: "設定に syntaxes がないとき、用語集を使う記法も使う", file: PROJECT, from: "        .filter((s) => s.usesGlossary !== true);", to: ";", tests: SERVER_TEST },
];
