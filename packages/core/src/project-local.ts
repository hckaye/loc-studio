/**
 * プロジェクトのローカル設定（loc-studio.local.json）。プロジェクトのフォルダに置く、その PC だけの上書き。
 * チームで共有する loc-studio.project.json と loc-studio-plugin-settings/ は変えずに、手元だけ値を変えるために使う
 * （バージョン管理には入れない）。
 *
 * 3 つの欄がある（どれも省略できる）。
 * - settings: ローカル設定と同じキー（"user.name"、"secrets.<名前>" など）。個人の設定フォルダの settings.json に
 *   ない項目に使う（settings.json の値が優先）。
 * - pluginSettings: プラグインの名前ごとの、プラグインの設定の値。loc-studio-plugin-settings/<名前>.json の値より優先。
 * - project: プロジェクト設定の最上位のキー。loc-studio.project.json とコードの設定の、同じキーを丸ごと置き換える。
 *   null は、そのキーを省略したことにする。
 *
 * このファイルはプロジェクトのフォルダにあるので、他人が用意したものが紛れ込むことがある。
 * - 信頼の記録（plugins.trust）は、ここからは読まない（フォルダを開いただけで、中のコードを信頼済みにできてしまうため）。
 * - 基盤の項目、${env:NAME} の参照、プラグインの設定の値、秘密情報は、確認のモードでは利用者が確認したものだけを使う
 *   （projectLocalCandidate）。
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import type { PluginCandidate } from "./plugin-loader.js";
import { envReferences, escapeControls, INFRA_CONFIG_KEYS, summarizeInfra } from "./settings-trust.js";
import type { SummaryRow } from "./settings-trust.js";
import { stableStringify } from "./validation.js";

/** プロジェクトのローカル設定のファイル名（プロジェクトのフォルダの直下）。 */
export const PROJECT_LOCAL_JSON = "loc-studio.local.json";

/** ファイルの最上位に書ける欄。 */
const SECTIONS = ["settings", "pluginSettings", "project"] as const;

const errorMessage = (err: unknown): string => (err instanceof Error ? err.message : String(err));
const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** 読み込んだプロジェクトのローカル設定。ファイルがなければ、どの欄も空。 */
export interface ProjectLocal {
  /** ファイルの絶対パス（なくてもよい）。 */
  file: string;
  exists: boolean;
  /** ファイルの中身（${env:NAME} の参照を探す）。なければ空文字。 */
  text: string;
  /** ローカル設定と同じキーの値。plugins.trust は入らない。 */
  settings: Record<string, unknown>;
  /** プラグインの名前 → 設定のキー → 値。 */
  pluginSettings: Record<string, Record<string, unknown>>;
  /** プロジェクト設定の最上位のキー → 値（null は、そのキーを省略したことにする）。 */
  project: Record<string, unknown>;
  /** 使わなかった値と、その理由（利用者に見せる警告）。 */
  warnings: string[];
}

export function projectLocalPath(projectRoot: string): string {
  return path.join(path.resolve(projectRoot), PROJECT_LOCAL_JSON);
}

export function emptyProjectLocal(projectRoot: string): ProjectLocal {
  return { file: projectLocalPath(projectRoot), exists: false, text: "", settings: {}, pluginSettings: {}, project: {}, warnings: [] };
}

const isTrustKey = (key: string): boolean => key === "plugins.trust" || key.startsWith("plugins.trust.");

/**
 * プロジェクトのローカル設定を読む。ファイルがなければ空。
 * JSON として読めない、欄の形が違うときは例外にする（上書きを黙って捨てると、手元だけのつもりの保存先や接続先が、
 * 共有のものに戻ってしまうため）。
 */
export async function readProjectLocal(projectRoot: string): Promise<ProjectLocal> {
  const local = emptyProjectLocal(projectRoot);
  const file = local.file;
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return local;
    throw new Error(`プロジェクトのローカル設定 ${file} を読めませんでした: ${errorMessage(err)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (err) {
    throw new Error(`プロジェクトのローカル設定 ${file} を JSON として読めませんでした: ${errorMessage(err)} ファイルを直すか、使わないなら消してください。`);
  }
  if (!isPlainObject(parsed)) {
    throw new Error(`プロジェクトのローカル設定 ${file} は、JSON のオブジェクト（{ "settings": …, "pluginSettings": …, "project": … }）にしてください。`);
  }
  local.exists = true;
  local.text = text;

  const unknown = Object.keys(parsed).filter((k) => !(SECTIONS as readonly string[]).includes(k));
  if (unknown.length > 0) {
    local.warnings.push(`プロジェクトのローカル設定 ${file} の ${unknown.map((k) => `"${k}"`).join(", ")} は使いません。最上位に書けるのは ${SECTIONS.map((k) => `"${k}"`).join(" / ")} です。`);
  }

  const section = (name: (typeof SECTIONS)[number]): Record<string, unknown> => {
    const v = parsed[name];
    if (v === undefined) return {};
    if (!isPlainObject(v)) throw new Error(`プロジェクトのローカル設定 ${file} の "${name}" は、JSON のオブジェクト（{ "キー": 値 }）にしてください。`);
    return v;
  };

  const settings = section("settings");
  const trustKeys = Object.keys(settings).filter(isTrustKey);
  if (trustKeys.length > 0) {
    local.warnings.push(
      `プロジェクトのローカル設定 ${file} の settings の ${trustKeys.map((k) => `"${k}"`).join(", ")} は使いません（プラグインと設定の信頼は、個人の設定フォルダにだけ記録します）。この行を消してください。`,
    );
  }
  for (const [k, v] of Object.entries(settings)) if (!isTrustKey(k)) local.settings[k] = v;

  for (const [plugin, values] of Object.entries(section("pluginSettings"))) {
    if (!isPlainObject(values)) {
      throw new Error(`プロジェクトのローカル設定 ${file} の pluginSettings の "${plugin}" は、「設定のキー: 値」のオブジェクトにしてください。`);
    }
    local.pluginSettings[plugin] = values;
  }

  local.project = section("project");
  return local;
}

/** プロジェクト設定に、ローカル設定の project の欄を重ねる（最上位のキーを丸ごと置き換える。null は、そのキーを消す）。 */
export function applyProjectLocal(config: Record<string, unknown>, local: ProjectLocal): { config: Record<string, unknown>; keys: string[] } {
  const merged: Record<string, unknown> = { ...config };
  const keys: string[] = [];
  for (const [k, v] of Object.entries(local.project)) {
    if (v === undefined) continue;
    keys.push(k);
    if (v === null) delete merged[k];
    else merged[k] = v;
  }
  return { config: merged, keys };
}

/** 秘密情報の名前（settings の "secrets.<名前>" のうち、空でない文字列のもの）。 */
function secretNames(local: ProjectLocal): string[] {
  return Object.keys(local.settings)
    .filter((k) => k.startsWith("secrets.") && k.length > "secrets.".length && typeof local.settings[k] === "string" && local.settings[k] !== "")
    .sort();
}

const digest = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

/**
 * プロジェクトのローカル設定の信頼の対象。確認が要るのは、基盤の項目、${env:NAME} の参照、プラグインの設定の値、秘密情報の
 * どれかがあるとき（どれもなければ undefined）。ユーザー名やテーマ、言語や列の上書きだけなら、確認しない
 * （loc-studio.project.json と同じ決まり）。
 *
 * 秘密情報は、名前と、値のハッシュだけをハッシュに入れる（値そのものは、信頼の記録にも要約にも出さない）。
 * 値が変わると確認をやり直す。他人が用意した値に差し替えられたまま、気づかずに使わないようにするため。
 */
export function projectLocalCandidate(local: ProjectLocal): PluginCandidate | undefined {
  if (!local.exists) return undefined;
  const infra: Record<string, unknown> = {};
  for (const k of INFRA_CONFIG_KEYS) if (local.project[k] !== undefined) infra[k] = local.project[k];
  const env = envReferences(local.text);
  const pluginNames = Object.keys(local.pluginSettings)
    .filter((n) => Object.keys(local.pluginSettings[n]!).length > 0)
    .sort();
  const secrets = secretNames(local);
  if (Object.keys(infra).length === 0 && env.length === 0 && pluginNames.length === 0 && secrets.length === 0) return undefined;

  const hashed = {
    format: "loc-studio/local-settings-trust/1",
    infra,
    env,
    pluginSettings: Object.fromEntries(pluginNames.map((n) => [n, local.pluginSettings[n]])),
    secrets: Object.fromEntries(secrets.map((k) => [k, digest(local.settings[k] as string)])),
  };
  const summary: SummaryRow[] = [
    { label: "このファイル", value: `この PC だけの上書きです（${PROJECT_LOCAL_JSON}）。プロジェクトの設定より優先して使います` },
    // null（そのキーを省略したことにする）は、要約では「既定に戻す」と出す。
    ...summarizeInfra(Object.fromEntries(Object.entries(infra).filter(([, v]) => v !== null)), env),
    ...Object.entries(infra)
      .filter(([, v]) => v === null)
      .map(([k]) => ({ label: escapeControls(k), value: "プロジェクトの設定を使わず、省略したときの動きにします" })),
    ...pluginNames.map((n) => ({
      label: escapeControls(`プラグインの設定の上書き（${n}）`),
      value: escapeControls(
        Object.entries(local.pluginSettings[n]!)
          .map(([k, v]) => `${k} = ${JSON.stringify(v)}`)
          .join("、"),
      ),
      note: "プラグインは、この値を読んで動きを変えます",
    })),
    ...secrets.map((k) => ({
      label: "秘密情報",
      value: escapeControls(k.slice("secrets.".length)),
      note: "値は表示しません。個人の設定フォルダにこの名前の値がなければ、プラグインはこのファイルの値を、設定の接続先へ送ることがあります",
    })),
  ];
  return { kind: "settings", path: local.file, layer: "project", hash: digest(stableStringify(hashed)), files: [local.file], summary };
}
