// 壊し方の一覧: 設定の画面の「設定する場所」（この PC / プロジェクト / このプロジェクトだけ）ごとの表示と編集、秘密情報の設定、
// プロジェクトのローカル設定（loc-studio.local.json）を画面から書くサービス層の updateProjectLocal、秘密情報の宣言（Plugin.secrets）。
// 使い方: node scripts/mutation-check.mjs scripts/mutations/settings-scopes.mjs
// 実装を直して from の文字列が変わったら、ここも合わせる（合わないものは SKIP と出る）。
//
// 入れていない壊し方:
// - 「updateProjectLocal を、Web モードで断らない」: 権限の表（local-only）と、メソッドの中の確認の 2 か所で断っている。
//   片方を外しても、もう片方が同じ forbidden で断るので、外から見た結果が変わらない。
const API = "packages/server/src/project-local-api.ts";
const SETTINGS_API = "packages/server/src/settings-api.ts";
const PLUGIN_API = "packages/server/src/plugin-settings-api.ts";
const REDACT = "packages/server/src/redact.ts";
const SERVER_TEST = "packages/server/src/project-local.test.ts";
const LOADER = "packages/core/src/plugin-loader.ts";
const LOADER_TEST = "packages/core/src/plugin-loader.test.ts";
const CONFIG = "packages/core/src/config.ts";
const CORE_TEST = "packages/core/src/project-local.test.ts";
const LLM = "packages/plugin-llm/src/index.ts";
const DIALOG = "apps/web/components/SettingsDialog.tsx";
const DIALOG_TEST = "apps/web/components/SettingsDialog.test.tsx";
const PANEL = "apps/web/components/PluginSettings.tsx";
const PANEL_TEST = "apps/web/components/plugin-settings.test.tsx";

export default [
  // ---- サービス層: updateProjectLocal の確認
  { name: "信頼の記録を、ローカル設定に書ける", file: API, from: "    if (isTrustKey(key)) {", to: "    if (false) {", tests: SERVER_TEST },
  { name: "空や文字でない秘密情報を書ける", file: API, from: "      if (typeof value !== \"string\" || value === \"\") throw", to: "      if (false) throw", tests: SERVER_TEST },
  { name: "名前のない秘密情報を書ける", file: API, from: "      if (key === \"secrets.\") throw", to: "      if (false) throw", tests: SERVER_TEST },
  { name: "種類の合わないプラグインの設定の値を書ける", file: API, from: "      if (problem !== undefined) throw new ApiError(\"invalid\", `プラグイン \"${plugin}\" の設定「${def.label}」", to: "      if (false) throw new ApiError(\"invalid\", `プラグイン \"${plugin}\" の設定「${def.label}」", tests: SERVER_TEST },
  { name: "欄がオブジェクトでなくても通す", file: API, from: "  if (!isPlainObject(v)) throw new ApiError(\"invalid\", `${name} は", to: "  if (false) throw new ApiError(\"invalid\", `${name} は", tests: SERVER_TEST },
  { name: "projectRemove が配列でなくても通す", file: API, from: "  if (params.projectRemove !== undefined && (!Array.isArray(params.projectRemove) ||", to: "  if (false && (!Array.isArray(params.projectRemove) ||", tests: SERVER_TEST },
  // ---- サービス層: updateProjectLocal の書き込み
  { name: "settings の null で、値を消さない", file: API, from: "      if (value === null || value === undefined) delete settings[key];\n      else settings[key] = value;", to: "      settings[key] = value;", tests: SERVER_TEST },
  { name: "プラグインの設定の null で、上書きを消さない", file: API, from: "        if (value === null || value === undefined) delete current[key];\n        else current[key] = value;", to: "        current[key] = value;", tests: SERVER_TEST },
  { name: "project の null（省略したことにする上書き）を書かない", file: API, from: "if (value !== undefined) project[key] = value;", to: "if (value !== undefined && value !== null) project[key] = value;", tests: SERVER_TEST },
  { name: "projectRemove を無視する", file: API, from: "    for (const key of params.projectRemove ?? []) delete project[key];\n", to: "", tests: SERVER_TEST },
  { name: "値がすべてなくなっても、ファイルを残す", file: API, from: "    if (Object.keys(next).length === 0) {\n      await unlink(file)", to: "    if (false) {\n      await unlink(file)", tests: SERVER_TEST },
  { name: "空になった欄を残す", file: API, from: "      if (Object.keys(value).length === 0) delete next[name];\n      else next[name] = value;", to: "      next[name] = value;", tests: SERVER_TEST },
  { name: "空になったプラグインの欄を残す", file: API, from: "      if (Object.keys(current).length === 0) delete pluginSettings[plugin];\n      else pluginSettings[plugin] = current;", to: "      pluginSettings[plugin] = current;", tests: SERVER_TEST },
  { name: "知らない欄を消す", file: API, from: "    const next: Record<string, unknown> = { ...raw };", to: "    const next: Record<string, unknown> = {};", tests: SERVER_TEST },
  { name: "指定しなかった settings のキーを消す", file: API, from: "    const settings = copyOf(raw.settings);", to: "    const settings: Record<string, unknown> = {};", tests: SERVER_TEST },
  { name: "指定しなかった project のキーを消す", file: API, from: "    const project = copyOf(raw.project);", to: "    const project: Record<string, unknown> = {};", tests: SERVER_TEST },
  { name: "指定しなかったプラグインの上書きを消す", file: API, from: "    const pluginSettings = copyOf(raw.pluginSettings);", to: "    const pluginSettings: Record<string, unknown> = {};", tests: SERVER_TEST },
  { name: "読み直せない内容を、元に戻さない", file: API, from: "      await restore();\n", to: "", tests: SERVER_TEST },
  { name: "画面から保存した内容を、確認済みにしない", file: API, from: "    if (ctx.promptTrust && trustedBefore && existsSync(file)) {", to: "    if (false) {", tests: SERVER_TEST },
  { name: "未確認の中身のファイルも、保存で確認済みにする", file: API, from: "        trustedBefore = before === undefined || (before !== null && storeOf(ctx.layers.local)[ctx.project.root]?.[file] === before.hash);", to: "        trustedBefore = true;", tests: SERVER_TEST },
  // ---- サービス層: 置き場所ごとの値と、秘密情報の一覧
  { name: "置き場所ごとの値で、秘密情報を伏せない", file: SETTINGS_API, from: "    out[key] = key.startsWith(\"secrets.\") ? SECRET_MASK : value;", to: "    out[key] = value;", tests: SERVER_TEST },
  { name: "Web モードの呼び出しにも、秘密情報の一覧を返す", file: SETTINGS_API, from: "  if (currentCallState()) return [];\n", to: "", tests: SERVER_TEST },
  { name: "プラグインが宣言した秘密情報を、一覧に出さない", file: SETTINGS_API, from: "    for (const def of plugin.secrets ?? []) {", to: "    for (const def of [] as { name: string; label: string; description?: string }[]) {", tests: SERVER_TEST },
  { name: "空の値の秘密情報を、置いてあると数える", file: SETTINGS_API, from: "    return typeof value === \"string\" && value !== \"\";\n  };\n  const declared", to: "    return typeof value === \"string\";\n  };\n  const declared", tests: SERVER_TEST },
  { name: "秘密情報の出どころを、ローカル設定を先にして返す", file: SETTINGS_API, from: "    if (user) info.source = \"user\";\n    else if (projectLocal) info.source = \"projectLocal\";", to: "    if (projectLocal) info.source = \"projectLocal\";\n    else if (user) info.source = \"user\";", tests: SERVER_TEST },
  { name: "環境変数にあるかを返さない", file: SETTINGS_API, from: "    const env = ctx.hasEnvSecret(name);", to: "    const env = false;", tests: SERVER_TEST },
  { name: "チームの値（projectBase）に、上書きを重ねた値を返す", file: SETTINGS_API, from: "    projectBase: ctx.project.configBase as unknown as ProjectConfig,", to: "    projectBase: ctx.project.config,", tests: SERVER_TEST },
  { name: "上書きの欄（projectLocal）を返さない", file: SETTINGS_API, from: "    projectLocal: { ...ctx.project.projectLocal.project },", to: "    projectLocal: {},", tests: SERVER_TEST },
  { name: "プラグインの設定の、上書きの値を返さない", file: PLUGIN_API, from: "        item.localValue = state.local[def.key]!;\n", to: "", tests: SERVER_TEST },
  { name: "projectBase の基盤の項目を、管理者でない人にも返す", file: REDACT, from: "    for (const field of [\"project\", \"projectBase\", \"projectLocal\"] as const) {", to: "    for (const field of [\"project\", \"projectLocal\"] as const) {", tests: SERVER_TEST },
  // ---- コア、同梱のプラグイン
  { name: "秘密情報の宣言の形を確かめない", file: LOADER, from: "  problems.push(...validateSecretDefs(p.secrets));\n", to: "", tests: LOADER_TEST },
  { name: "秘密情報の宣言の、名前の重複を見ない", file: LOADER, from: "    if (seen.has(def.name)) problems.push(`${label} の name が重複しています。`);\n", to: "", tests: LOADER_TEST },
  { name: "秘密情報の宣言の、表示名を確かめない", file: LOADER, from: "    if (typeof def.label !== \"string\" || def.label === \"\") problems.push(`${label} の label は空でない文字列にしてください。`);\n", to: "", tests: LOADER_TEST },
  { name: "上書きを重ねる前の値（base）に、上書きを重ねた値を返す", file: CONFIG, from: "local, base: withCode };", to: "local, base: merged };", tests: CORE_TEST },
  { name: "LLM のプラグインが、API キーを宣言しない", file: LLM, from: "        name: DEFAULT_API_KEY_SECRET,", to: "        name: \"llm.other\",", tests: SERVER_TEST },
  // ---- 設定の画面: 場所と種類
  { name: "Web モードでも「このプロジェクトだけ」を出す", file: DIALOG, from: "    ...(web ? [] : [{ id: \"projectLocal\" as const,", to: "    ...(false ? [] : [{ id: \"projectLocal\" as const,", tests: DIALOG_TEST },
  { name: "どの場所にも、すべての種類を出す", file: DIALOG, from: "  const categories = CATEGORIES.filter((c) => c.scopes.includes(scope));", to: "  const categories = CATEGORIES;", tests: DIALOG_TEST },
  { name: "見出しへの移動に、管理者だけの欄も出す", file: DIALOG, from: "PROJECT_SECTIONS.filter((s) => infrastructure || !s.infra)", to: "PROJECT_SECTIONS.filter(() => true)", tests: DIALOG_TEST },
  { name: "見出しへの移動を、ほかの種類のときも出す", file: DIALOG, from: "                {c.id === \"project\" &&\n                  current === \"project\" &&", to: "                {c.id === \"project\" &&", tests: DIALOG_TEST },
  // ---- 設定の画面: プロジェクト設定
  { name: "「プロジェクト」に、上書きを重ねた値を出す", file: DIALOG, from: "  const p: ProjectConfig = local ? data.project : (data.projectBase ?? data.project);", to: "  const p: ProjectConfig = data.project;", tests: DIALOG_TEST },
  { name: "「このプロジェクトだけ」でも、コードの設定の項目を変えられなくする", file: DIALOG, from: "  const locked = (k: string) => !local && (data.projectFromCode.includes(k) || !manage.ok);", to: "  const locked = (k: string) => data.projectFromCode.includes(k) || !manage.ok;", tests: DIALOG_TEST },
  { name: "「このプロジェクトだけ」の保存を、チームの設定ファイルに書く", file: DIALOG, from: "void run(() => (local ? api.updateProjectLocal({ project: patch }) : api.updateProjectSettings({ patch })),", to: "void run(() => api.updateProjectSettings({ patch }),", tests: DIALOG_TEST },
  { name: "「プロジェクト」の保存を、ローカル設定に書く", file: DIALOG, from: "void run(() => (local ? api.updateProjectLocal({ project: patch }) : api.updateProjectSettings({ patch })),", to: "void run(() => api.updateProjectLocal({ project: patch }),", tests: DIALOG_TEST },
  { name: "「上書きをやめる」で、項目を消さない", file: DIALOG, from: "api.updateProjectLocal({ projectRemove: [k] })", to: "api.updateProjectLocal({ projectRemove: [] })", tests: DIALOG_TEST },
  { name: "「この PC では上書き中」の印を出さない", file: DIALOG, from: "        {overridden(k) && (\n          <span className=\"badge warn\" title=\"この PC では、loc-studio.local.json の値を使っています。", to: "        {false && (\n          <span className=\"badge warn\" title=\"この PC では、loc-studio.local.json の値を使っています。", tests: DIALOG_TEST },
  { name: "上書きしていない項目にも、「上書き中」の印を出す", file: DIALOG, from: "      return overridden(k) ? (\n        <>\n          <span className=\"badge warn\" title=\"この PC では、loc-studio.local.json に書いた値を使っています\">", to: "      return true ? (\n        <>\n          <span className=\"badge warn\" title=\"この PC では、loc-studio.local.json に書いた値を使っています\">", tests: DIALOG_TEST },
  { name: "管理者だけの JSON の項目を、だれにでも出す", file: DIALOG, from: ".filter((k) => infrastructure || !JSON_KEYS[k].admin);", to: ".filter(() => true);", tests: DIALOG_TEST },
  { name: "JSON の誤りを知らせない", file: DIALOG, from: "            return setError(\"JSON の形が正しくありません。\");", to: "            return;", tests: DIALOG_TEST },
  { name: "項目を消すボタンで、null を送らない", file: DIALOG, from: "                onClick={() => save({ [k]: null })}", to: "                onClick={() => save({})}", tests: DIALOG_TEST },
  { name: "値のない JSON の項目にも、消すボタンを出す", file: DIALOG, from: "            {!locked(k) && value !== undefined && (", to: "            {!locked(k) && (", tests: DIALOG_TEST },
  { name: "null で上書きした項目に、「省略したことにしています」と出さない", file: DIALOG, from: "        const omitted = local && overridden(k) && (data.projectLocal ?? {})[k] === null;", to: "        const omitted = false;", tests: DIALOG_TEST },
  // ---- 設定の画面: 一般
  { name: "「この PC」の一般に、秘密情報を出す", file: DIALOG, from: "s.key !== \"review.forwardOnPost\" && !s.key.startsWith(\"secrets.\"));", to: "s.key !== \"review.forwardOnPost\");", tests: DIALOG_TEST },
  { name: "「このプロジェクトだけ」の一般に、秘密情報を出す", file: DIALOG, from: "!known.includes(k) && !k.startsWith(\"secrets.\") && k !== \"plugins.trust\"", to: "!known.includes(k) && k !== \"plugins.trust\"", tests: DIALOG_TEST },
  { name: "キーを指定して足す欄で、秘密情報を足せる", file: DIALOG, from: "  const problem = trimmed.startsWith(\"secrets.\")", to: "  const problem = false", tests: DIALOG_TEST },
  { name: "キーを指定して足す欄で、信頼の記録を足せる", file: DIALOG, from: "    : trimmed === \"plugins.trust\" || trimmed.startsWith(\"plugins.trust.\")\n      ? \"プラグインと設定の信頼は", to: "    : false\n      ? \"プラグインと設定の信頼は", tests: DIALOG_TEST },
  { name: "足す値を、JSON として読まない", file: DIALOG, from: "            onAdd(trimmed, parseLoose(value));", to: "            onAdd(trimmed, value);", tests: DIALOG_TEST },
  { name: "「このプロジェクトだけ」の一般を、チームの設定ファイルに書く", file: DIALOG, from: "        next = await api.updateProjectLocal({ settings: { [key]: value ?? null } });", to: "        next = await api.updateProjectSettings({ patch: { [key]: value ?? null } });", tests: DIALOG_TEST },
  { name: "「プロジェクト」の一般で、固定する値を既定値に書く", file: DIALOG, from: "        if (value !== null && value !== undefined) (fix ? e : d)[key] = value;", to: "        if (value !== null && value !== undefined) d[key] = value;", tests: DIALOG_TEST },
  { name: "「プロジェクト」の一般で、欄のない localSettings の項目を消す", file: DIALOG, from: "        const nextLs: Record<string, unknown> = { ...ls };", to: "        const nextLs: Record<string, unknown> = {};", tests: DIALOG_TEST },
  { name: "「プロジェクト」の一般で、値がなくなっても localSettings を消さない", file: DIALOG, from: "{ patch: { localSettings: Object.keys(nextLs).length > 0 ? nextLs : null } }", to: "{ patch: { localSettings: nextLs } }", tests: DIALOG_TEST },
  { name: "値のない項目を、固定できる", file: DIALOG, from: "checked={fixed} disabled={disabled || value === undefined} onChange", to: "checked={fixed} disabled={disabled} onChange", tests: DIALOG_TEST },
  { name: "「（設定しない）」で、値を消さない", file: DIALOG, from: "onChange={(e) => onSave(e.target.value === \"\" ? null : e.target.value, fixed)}", to: "onChange={(e) => onSave(e.target.value, fixed)}", tests: DIALOG_TEST },
  { name: "いま使われる値の出どころを出さない", file: DIALOG, from: "    return s ? `いま使われる値: ${show(s.value)}（${SOURCE_LABEL[s.source]}）` : \"いま使われる値: なし\";", to: "    return s ? `いま使われる値: ${show(s.value)}` : \"いま使われる値: なし\";", tests: DIALOG_TEST },
  { name: "管理者でない人も、プロジェクトの既定値を変えられる", file: DIALOG, from: "  const disabled = busy || (project && (fromCode || !manage.ok));", to: "  const disabled = busy || (project && fromCode);", tests: DIALOG_TEST },
  // ---- 設定の画面: 秘密情報
  { name: "「この PC」の秘密情報を、ローカル設定のファイルに書く", file: DIALOG, from: "      if (scope === \"user\") {\n        await api.setLocalSetting({ key: `secrets.${secret}`, value: next });", to: "      if (false) {\n        await api.setLocalSetting({ key: `secrets.${secret}`, value: next });", tests: DIALOG_TEST },
  { name: "「このプロジェクトだけ」の秘密情報を、この PC の設定に書く", file: DIALOG, from: "      if (scope === \"user\") {\n        await api.setLocalSetting({ key: `secrets.${secret}`, value: next });", to: "      if (true) {\n        await api.setLocalSetting({ key: `secrets.${secret}`, value: next });", tests: DIALOG_TEST },
  { name: "秘密情報の入力欄で、入力した文字を見せる", file: DIALOG, from: "<input id={id} className=\"input mono\" type=\"password\"", to: "<input id={id} className=\"input mono\" type=\"text\"", tests: DIALOG_TEST },
  { name: "足す秘密情報の値の欄で、入力した文字を見せる", file: DIALOG, from: "<input id=\"secret-add-value\" className=\"input mono\" type=\"password\"", to: "<input id=\"secret-add-value\" className=\"input mono\" type=\"text\"", tests: DIALOG_TEST },
  { name: "保存したあと、秘密情報の値を入力欄に残す", file: DIALOG, from: "onSet(secret.name, value).then((ok) => ok && setValue(\"\"))", to: "onSet(secret.name, value)", tests: DIALOG_TEST },
  { name: "足したあと、秘密情報の値を入力欄に残す", file: DIALOG, from: "              if (ok) {\n                setName(\"\");\n                setValue(\"\");\n              }", to: "", tests: DIALOG_TEST },
  { name: "値のない場所にも、「この場所の値を消す」を出す", file: DIALOG, from: "        {here && (\n          <button type=\"button\" className=\"btn small\" aria-label={`${label} を、この場所から消す`}", to: "        {true && (\n          <button type=\"button\" className=\"btn small\" aria-label={`${label} を、この場所から消す`}", tests: DIALOG_TEST },
  { name: "「プロジェクト」の秘密情報にも、入力欄を出す", file: DIALOG, from: "  if (scope === \"project\") {", to: "  if (false) {", tests: DIALOG_TEST },
  { name: "Web モードの秘密情報にも、入力欄を出す", file: DIALOG, from: "  if (mode === \"web\") {", to: "  if (false) {", tests: DIALOG_TEST },
  { name: "秘密情報の名前の前後の空白を、取り除かない", file: DIALOG, from: "            void set(name.trim(), value).then((ok) => {", to: "            void set(name, value).then((ok) => {", tests: DIALOG_TEST },
  { name: "秘密情報が、どこにも置いていないときの文言を出さない", file: DIALOG, from: "  if (places.length === 0) return \"どこにも設定していません。\";\n", to: "", tests: DIALOG_TEST },
  // ---- 設定の画面: プラグインの設定
  { name: "「このプロジェクトだけ」の欄に、設定ファイルの値を出す", file: PANEL, from: "      ? toDraft(item, item.localValue !== undefined ? item.localValue : item.type === \"boolean\" ? item.value : undefined)", to: "      ? toDraft(item, item.storedValue)", tests: PANEL_TEST },
  { name: "「このプロジェクトだけ」の保存を、チームの設定ファイルに書く", file: PANEL, from: "      if (local) {\n        const next = await api.updateProjectLocal(", to: "      if (false) {\n        const next = await api.updateProjectLocal(", tests: PANEL_TEST },
  { name: "「このプロジェクトだけ」の保存のあと、一覧を読み直さない", file: PANEL, from: "        if (!next.restricted) onSaved(await api.pluginSettings());\n", to: "", tests: PANEL_TEST },
  { name: "「このプロジェクトだけ」の、上書きの知らせを出さない", file: PANEL, from: "            {local &&\n              (item.overridden ? (", to: "            {false &&\n              (item.overridden ? (", tests: PANEL_TEST },
  { name: "「上書きをやめる」で、null を送らない", file: PANEL, from: "onClick={() => void write({ [item.key]: null },", to: "onClick={() => void write({},", tests: PANEL_TEST },
  { name: "「このプロジェクトだけ」の欄に、上書きしないときの値を添えない", file: PANEL, from: "        const placeholder = local ? (inherited", to: "        const placeholder = false ? (inherited", tests: PANEL_TEST },
  { name: "「このプロジェクトだけ」にも、チームの設定ファイルの場所を出す", file: PANEL, from: "      {!local && plugin.file !== \"\" && (", to: "      {plugin.file !== \"\" && (", tests: PANEL_TEST },
  { name: "「このプロジェクトだけ」の選択式の、空の選択肢の文言を変えない", file: PANEL, from: "{local ? \"（上書きしない）\" : \"（既定の値を使う）\"}", to: "{\"（既定の値を使う）\"}", tests: PANEL_TEST },
];
