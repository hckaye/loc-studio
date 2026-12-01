// 壊し方の一覧: プロジェクトのローカル設定（プロジェクトのフォルダの loc-studio.local.json。その PC だけの上書き）。
// 読み込みと形の確認、プロジェクト設定への重ね方、値の優先順位、秘密情報の順、プラグインの設定の上書き、信頼の確認、
// Web モードで読まないこと、コマンドライン、設定の画面。
// 使い方: node scripts/mutation-check.mjs scripts/mutations/project-local.mjs
// 実装を直して from の文字列が変わったら、ここも合わせる（合わないものは SKIP と出る）。
//
// 入れていない壊し方:
// - 「信頼の記録（plugins.trust）を settings に残す」をサービス層のテストで見ること: 信頼の判定は個人の設定フォルダの層だけを読むので、
//   残しても外から見た結果は変わらない。コアのテスト（読み込んだ settings に入らないこと）で見る。
const LOCAL = "packages/core/src/project-local.ts";
const CONFIG = "packages/core/src/config.ts";
const LAYERS = "packages/core/src/settings.ts";
const PLUGIN_SETTINGS = "packages/core/src/plugin-settings.ts";
const PROJECT = "packages/core/src/project.ts";
const CORE_TEST = "packages/core/src/project-local.test.ts";
const LAYERS_TEST = "packages/core/src/settings.test.ts";
const PLUGIN_SETTINGS_TEST = "packages/core/src/plugin-settings.test.ts";
const CONTEXT = "packages/server/src/context.ts";
const SETTINGS_API = "packages/server/src/settings-api.ts";
const WORKSPACE = "packages/server/src/workspace.ts";
const TRUST = "packages/server/src/trust.ts";
const PLUGIN_API = "packages/server/src/plugin-settings-api.ts";
const SERVER_TEST = "packages/server/src/project-local.test.ts";
const COMMANDS = "apps/cli/src/commands.ts";
const CLI_TEST = "apps/cli/src/project-local.test.ts";
const DIALOG = "apps/web/components/SettingsDialog.tsx";
const DIALOG_TEST = "apps/web/components/SettingsDialog.test.tsx";
const PANEL = "apps/web/components/PluginSettings.tsx";
const PANEL_TEST = "apps/web/components/plugin-settings.test.tsx";

export default [
  // ---- 読み込みと形の確認
  { name: "信頼の記録（plugins.trust）を settings に残す", file: LOCAL, from: "  for (const [k, v] of Object.entries(settings)) if (!isTrustKey(k)) local.settings[k] = v;", to: "  for (const [k, v] of Object.entries(settings)) local.settings[k] = v;", tests: CORE_TEST },
  { name: "信頼の記録を書いても、警告にしない", file: LOCAL, from: "  if (trustKeys.length > 0) {", to: "  if (false) {", tests: `${CORE_TEST} ${SERVER_TEST}` },
  { name: "知らない欄を警告にしない", file: LOCAL, from: "  if (unknown.length > 0) {", to: "  if (false) {", tests: `${CORE_TEST} ${CLI_TEST}` },
  { name: "欄がオブジェクトでなくても通す", file: LOCAL, from: "    if (!isPlainObject(v)) throw new Error(`プロジェクトのローカル設定 ${file} の \"${name}\" は", to: "    if (false) throw new Error(`プロジェクトのローカル設定 ${file} の \"${name}\" は", tests: CORE_TEST },
  { name: "プラグインごとの値がオブジェクトでなくても通す", file: LOCAL, from: "    if (!isPlainObject(values)) {", to: "    if (false) {", tests: CORE_TEST },
  { name: "先頭の BOM を取り除かない", file: LOCAL, from: "    parsed = JSON.parse(text.replace(/^\\uFEFF/, \"\"));", to: "    parsed = JSON.parse(text);", tests: CORE_TEST },
  // ---- プロジェクト設定への重ね方
  { name: "null でキーを消さない", file: LOCAL, from: "    if (v === null) delete merged[k];\n    else merged[k] = v;", to: "    merged[k] = v;", tests: `${CORE_TEST} ${SERVER_TEST}` },
  { name: "上書きしたキーを fromLocal に出さない", file: LOCAL, from: "    keys.push(k);\n", to: "", tests: `${CORE_TEST} ${SERVER_TEST}` },
  { name: "コードの設定を、ローカル設定より優先する", file: CONFIG, from: "  const { config: merged, keys: fromLocal } = applyProjectLocal(withCode, local);", to: "  const { config: mergedLocal, keys: fromLocal } = applyProjectLocal(withCode, local);\n  const merged = { ...mergedLocal };\n  for (const key of fromCode) merged[key] = code[key];", tests: CORE_TEST },
  { name: "予約された環境変数の参照を、ローカル設定では断らない", file: CONFIG, from: "    checkReservedEnv(local.text, local.file);\n", to: "", tests: CORE_TEST },
  { name: "Web モードでもローカル設定を読む（コア）", file: CONFIG, from: "  if (opts?.projectLocal === false) {", to: "  if (false) {", tests: `${CORE_TEST} ${SERVER_TEST}` },
  { name: "Web モードで、ファイルがあることを警告にしない", file: CONFIG, from: "    if (existsSync(local.file)) {\n      local.warnings.push(", to: "    if (false) {\n      local.warnings.push(", tests: `${CORE_TEST} ${SERVER_TEST}` },
  { name: "Web モードでもローカル設定を読む（サービス層）", file: WORKSPACE, from: "  const projectLocal = opts.webMode ? { projectLocal: false } : {};", to: "  const projectLocal = {};", tests: SERVER_TEST },
  // ---- 信頼の確認
  { name: "ローカル設定を、確認せずに使う", file: CONFIG, from: "    if (lc && !opts.trustConfig(lc)) untrustedLocal = lc;", to: "", tests: `${CORE_TEST} ${SERVER_TEST}` },
  { name: "秘密情報だけのローカル設定を、確認の対象にしない", file: LOCAL, from: "  if (Object.keys(infra).length === 0 && env.length === 0 && pluginNames.length === 0 && secrets.length === 0) return undefined;", to: "  if (Object.keys(infra).length === 0 && env.length === 0 && pluginNames.length === 0) return undefined;", tests: `${CORE_TEST} ${SERVER_TEST}` },
  { name: "プラグインの設定だけのローカル設定を、確認の対象にしない", file: LOCAL, from: "  if (Object.keys(infra).length === 0 && env.length === 0 && pluginNames.length === 0 && secrets.length === 0) return undefined;", to: "  if (Object.keys(infra).length === 0 && env.length === 0 && secrets.length === 0) return undefined;", tests: CORE_TEST },
  { name: "秘密情報の値をハッシュに入れない", file: LOCAL, from: "    secrets: Object.fromEntries(secrets.map((k) => [k, digest(local.settings[k] as string)])),", to: "    secrets: Object.fromEntries(secrets.map((k) => [k, \"\"])),", tests: `${CORE_TEST} ${SERVER_TEST}` },
  { name: "プラグインの設定の値をハッシュに入れない", file: LOCAL, from: "    pluginSettings: Object.fromEntries(pluginNames.map((n) => [n, local.pluginSettings[n]])),", to: "    pluginSettings: pluginNames,", tests: CORE_TEST },
  { name: "空文字の秘密情報も、確認の対象に数える", file: LOCAL, from: " && typeof local.settings[k] === \"string\" && local.settings[k] !== \"\")", to: " && typeof local.settings[k] === \"string\")", tests: CORE_TEST },
  { name: "ローカル設定のいまのハッシュを、設定ファイルと同じ決め方で求める", file: TRUST, from: "  if (path.basename(file) === PROJECT_LOCAL_JSON) {", to: "  if (false) {", tests: SERVER_TEST },
  // ---- 値の優先順位
  { name: "ローカル設定を、個人の設定フォルダより優先する", file: LAYERS, from: "const ORDER: SettingSource[] = [\"enforce\", \"cli\", \"local\", \"projectLocal\", \"defaults\", \"app\"];", to: "const ORDER: SettingSource[] = [\"enforce\", \"cli\", \"projectLocal\", \"local\", \"defaults\", \"app\"];", tests: `${LAYERS_TEST} ${SERVER_TEST} ${CLI_TEST}` },
  { name: "ローカル設定を、プロジェクトの既定値より後に見る", file: LAYERS, from: "const ORDER: SettingSource[] = [\"enforce\", \"cli\", \"local\", \"projectLocal\", \"defaults\", \"app\"];", to: "const ORDER: SettingSource[] = [\"enforce\", \"cli\", \"local\", \"defaults\", \"projectLocal\", \"app\"];", tests: `${LAYERS_TEST} ${SERVER_TEST}` },
  { name: "設定の層に、ローカル設定を入れない", file: SETTINGS_API, from: "  if (projectLocal && Object.keys(projectLocal).length > 0) layers.projectLocal = projectLocal;", to: "  if (false) layers.projectLocal = projectLocal;", tests: SERVER_TEST },
  { name: "一覧に、ローカル設定だけにあるキーを出さない", file: SETTINGS_API, from: "[layers.enforce, layers.cli, layers.local, layers.projectLocal, layers.defaults, layers.app]", to: "[layers.enforce, layers.cli, layers.local, layers.defaults, layers.app]", tests: SERVER_TEST },
  { name: "上書きされている項目の変更を断らない", file: SETTINGS_API, from: "  if (overridden.length > 0) {", to: "  if (false) {", tests: SERVER_TEST },
  { name: "上書きしているキーを、設定の画面に返さない", file: SETTINGS_API, from: "    projectFromLocal: [...ctx.project.configFromLocal],", to: "    projectFromLocal: [],", tests: SERVER_TEST },
  // ---- 秘密情報
  { name: "ローカル設定の秘密情報を読まない（サービス層）", file: CONTEXT, from: "        if (typeof projectLocal === \"string\" && projectLocal !== \"\") return projectLocal;\n", to: "", tests: SERVER_TEST },
  {
    name: "個人の設定フォルダより先に、ローカル設定の秘密情報を読む（サービス層）",
    file: CONTEXT,
    from: "        const local = layers().local?.[`secrets.${name}`];\n        if (typeof local === \"string\" && local !== \"\") return local;\n        const projectLocal = layers().projectLocal?.[`secrets.${name}`];",
    to: "        const projectLocal = layers().projectLocal?.[`secrets.${name}`];\n        if (typeof projectLocal === \"string\" && projectLocal !== \"\") return projectLocal;\n        const local = layers().local?.[`secrets.${name}`];\n        if (typeof local === \"string\" && local !== \"\") return local;",
    tests: SERVER_TEST,
  },
  { name: "ローカル設定の秘密情報を読まない（サービス層を通さないとき）", file: PROJECT, from: "          for (const layer of [opts.localSettings, self.project?.projectLocal.settings]) {", to: "          for (const layer of [opts.localSettings]) {", tests: `${CORE_TEST} ${CLI_TEST}` },
  { name: "個人の設定フォルダの秘密情報を読まない（サービス層を通さないとき）", file: PROJECT, from: "          for (const layer of [opts.localSettings, self.project?.projectLocal.settings]) {", to: "          for (const layer of [self.project?.projectLocal.settings]) {", tests: `${CORE_TEST} ${CLI_TEST}` },
  { name: "ローカル設定より先に、環境変数の秘密情報を読む（サービス層を通さないとき）", file: PROJECT, from: "          for (const layer of [opts.localSettings, self.project?.projectLocal.settings]) {", to: "          if (fromEnv.get(name) !== undefined) return fromEnv.get(name);\n          for (const layer of [opts.localSettings, self.project?.projectLocal.settings]) {", tests: `${CORE_TEST} ${CLI_TEST}` },
  { name: "コマンドラインが、個人の設定フォルダの秘密情報を渡さない", file: COMMANDS, from: "    localSettings: await readLocalSettings(localSettingsFile(opts, io)),\n", to: "", tests: CLI_TEST },
  { name: "whoami が、ローカル設定の名前を見ない", file: COMMANDS, from: "    ...(Object.keys(project.projectLocal.settings).length > 0 ? { projectLocal: project.projectLocal.settings } : {}),\n", to: "", tests: CLI_TEST },
  // ---- プラグインの設定の上書き
  { name: "上書きの値を使わない", file: PLUGIN_SETTINGS, from: "        local[def.key] = override as PluginSettingValue;\n        values[def.key] = override as PluginSettingValue;", to: "        local[def.key] = override as PluginSettingValue;", tests: `${PLUGIN_SETTINGS_TEST} ${SERVER_TEST}` },
  { name: "種類の合わない上書きを使う", file: PLUGIN_SETTINGS, from: "      const problem = settingValueProblem(def, override);", to: "      const problem = undefined;", tests: `${PLUGIN_SETTINGS_TEST} ${SERVER_TEST}` },
  { name: "プロジェクトを開くとき、上書きの値を渡さない", file: PROJECT, from: "{ file: loaded.local.file, pluginSettings: loaded.local.pluginSettings }", to: "{ file: loaded.local.file, pluginSettings: {} }", tests: `${CORE_TEST} ${SERVER_TEST}` },
  { name: "宣言にないキーの上書きを警告にしない", file: PLUGIN_SETTINGS, from: "      if (undeclared.length > 0) {", to: "      if (false) {", tests: PLUGIN_SETTINGS_TEST },
  { name: "設定を宣言していないプラグインの名前を警告にしない", file: PLUGIN_SETTINGS, from: "    if (unused.length > 0) {", to: "    if (false) {", tests: `${PLUGIN_SETTINGS_TEST} ${CORE_TEST}` },
  { name: "上書きの印を返さない", file: PLUGIN_API, from: "      if (Object.hasOwn(state.local, def.key)) item.overridden = true;\n", to: "", tests: SERVER_TEST },
  { name: "設定ファイルの値を返さない", file: PLUGIN_API, from: "      if (stored !== undefined) item.storedValue = stored;\n", to: "", tests: SERVER_TEST },
  // ---- 設定の画面
  { name: "上書きされた項目を、画面で編集できる", file: DIALOG, from: "  const fromCode = (k: string) => data.projectFromCode.includes(k) || fromLocal(k) || !manage.ok;", to: "  const fromCode = (k: string) => data.projectFromCode.includes(k) || !manage.ok;", tests: DIALOG_TEST },
  { name: "上書きの印でなく、コードの設定の印を出す", file: DIALOG, from: "  if (local) {\n    return (", to: "  if (false) {\n    return (", tests: DIALOG_TEST },
  { name: "ローカル設定の場所がなくても、案内を出す", file: DIALOG, from: "      {!web && data.projectLocalFile ? (", to: "      {!web ? (", tests: DIALOG_TEST },
  { name: "ローカル設定の場所の案内を出さない", file: DIALOG, from: "      {!web && data.projectLocalFile ? (", to: "      {false ? (", tests: DIALOG_TEST },
  { name: "入力欄に、設定ファイルの値でなく上書きの値を出す", file: PANEL, from: "item.stored ? (item.overridden ? item.storedValue : item.value)", to: "item.stored ? (item.value)", tests: PANEL_TEST },
  { name: "真偽の項目の入力欄に、上書きの値を出す", file: PANEL, from: "item.type === \"boolean\" ? (item.overridden ? item.default : item.value)", to: "item.type === \"boolean\" ? (item.value)", tests: PANEL_TEST },
  { name: "上書きの知らせを出さない", file: PANEL, from: "            {item.overridden && (", to: "            {false && (", tests: PANEL_TEST },
  { name: "上書きされた項目に、「既定の値で動いています」と出す", file: PANEL, from: "!item.stored && !item.overridden && \"（いまは既定の値で動いています）\"", to: "!item.stored && \"（いまは既定の値で動いています）\"", tests: PANEL_TEST },
];
