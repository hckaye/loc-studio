/**
 * プロジェクトのローカル設定（プロジェクトのフォルダの loc-studio.local.json。その PC だけの上書き）を、設定の画面から書く。
 * 欄は settings（ローカル設定と同じキー。秘密情報を含む）、pluginSettings（プラグインの設定の値）、project（プロジェクト設定の最上位のキー）。
 * 読み込みと形の決まりは、コアの project-local.ts にある。Web モードでは、このファイルを読まないので、書くこともできない。
 */
import { existsSync } from "node:fs";
import { readFile, unlink } from "node:fs/promises";
import { settingValueProblem, UntrustedConfigError } from "@loc-studio/core";
import { ApiError } from "./api-types.js";
import type { ProjectInfo } from "./api-types.js";
import { currentCall } from "./call-context.js";
import type { WsContext } from "./context.js";
import { errorText } from "./context.js";
import { reloadProject, updateLocalSettings, writeAtomic } from "./settings-api.js";
import { currentSettingsCandidate, storeOf, TRUST_KEY } from "./trust.js";

export interface UpdateProjectLocalParams {
  /** ローカル設定と同じキー（"ui.theme"、"secrets.<名前>" など）。null は、その値を消す。 */
  settings?: Record<string, unknown>;
  /** プラグインの名前 → 設定のキー → 値。null は、その上書きを消す。 */
  pluginSettings?: Record<string, Record<string, unknown>>;
  /** プロジェクト設定の最上位のキー → 上書きの値。null は「そのキーを省略したことにする」という上書き。 */
  project?: Record<string, unknown>;
  /** 上書きをやめる、プロジェクト設定の最上位のキー。 */
  projectRemove?: string[];
}

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isTrustKey = (key: string): boolean => key === "plugins.trust" || key.startsWith("plugins.trust.");

function section(params: UpdateProjectLocalParams, name: "settings" | "pluginSettings" | "project"): Record<string, unknown> {
  const v = params[name];
  if (v === undefined) return {};
  if (!isPlainObject(v)) throw new ApiError("invalid", `${name} は「キー: 値」のオブジェクトで指定してください。`);
  return v;
}

/** 書く前に、値の形を確かめる（1 つでも誤りがあれば、何も書かない）。 */
function check(ctx: WsContext, params: UpdateProjectLocalParams): void {
  for (const [key, value] of Object.entries(section(params, "settings"))) {
    if (key.trim() === "") throw new ApiError("invalid", "settings のキーが空です。");
    if (isTrustKey(key)) {
      throw new ApiError("invalid", `「${key}」（プラグインと設定の信頼）はプロジェクトのローカル設定には指定できません。信頼は個人の設定フォルダにだけ記録します。`, { key });
    }
    if (key.startsWith("secrets.") && value !== null && value !== undefined) {
      if (key === "secrets.") throw new ApiError("invalid", "秘密情報の名前が空です。", { key });
      if (typeof value !== "string" || value === "") throw new ApiError("invalid", `秘密情報「${key.slice("secrets.".length)}」の値は空でない文字列にしてください（削除するときは null）。`, { key });
    }
  }
  for (const [plugin, values] of Object.entries(section(params, "pluginSettings"))) {
    if (!isPlainObject(values)) throw new ApiError("invalid", `pluginSettings の "${plugin}" は「設定のキー: 値」のオブジェクトで指定してください。`, { plugin });
    const state = ctx.project.pluginSettings.find((s) => s.plugin === plugin);
    if (!state) throw new ApiError("not-found", `プラグイン "${plugin}" は読み込まれていないか、設定（settings）を宣言していません。`, { plugin });
    for (const [key, value] of Object.entries(values)) {
      const def = state.defs.find((d) => d.key === key);
      if (!def) {
        throw new ApiError("invalid", `プラグイン "${plugin}" は設定 "${key}" を宣言していません（宣言している設定: ${state.defs.map((d) => d.key).join(", ")}）。`, { plugin, key });
      }
      if (value === null || value === undefined) continue;
      const problem = settingValueProblem(def, value);
      if (problem !== undefined) throw new ApiError("invalid", `プラグイン "${plugin}" の設定「${def.label}」（${key}）の値 ${JSON.stringify(value)} は${problem}`, { plugin, key });
    }
  }
  for (const key of Object.keys(section(params, "project"))) {
    if (key.trim() === "") throw new ApiError("invalid", "project のキーが空です。");
  }
  if (params.projectRemove !== undefined && (!Array.isArray(params.projectRemove) || params.projectRemove.some((k) => typeof k !== "string"))) {
    throw new ApiError("invalid", "projectRemove は上書きを解除するキーの配列で指定してください。");
  }
}

/** いまのファイルの中身（JSON のオブジェクト）。なければ空。読めなければ例外。 */
async function readRaw(file: string): Promise<{ original: string | undefined; raw: Record<string, unknown> }> {
  if (!existsSync(file)) return { original: undefined, raw: {} };
  let original: string;
  let parsed: unknown;
  try {
    original = await readFile(file, "utf8");
    parsed = JSON.parse(original.replace(/^\uFEFF/, ""));
  } catch (err) {
    throw new ApiError("failed", `プロジェクトのローカル設定 ${file} を読めませんでした: ${errorText(err)}`);
  }
  if (!isPlainObject(parsed)) throw new ApiError("failed", `プロジェクトのローカル設定 ${file} は、JSON のオブジェクトではありません。ファイルを修正してから、もう一度保存してください。`);
  return { original, raw: parsed };
}

/** 欄（オブジェクト）の写し。欄がオブジェクトでなければ、空から始める。 */
const copyOf = (v: unknown): Record<string, unknown> => (isPlainObject(v) ? { ...v } : {});

/**
 * プロジェクトのローカル設定を書き換える。指定したキーだけを変え、ほかのキーと、知らない欄はそのまま残す。
 * 値がすべてなくなったら、ファイルを残さない。保存したら、設定とプラグインを読み直す。読み直せない内容は書かずに元に戻す。
 * 確認のモードでは、画面から保存した内容を確認済みとして記録する（保存する前のファイルが確認済みだったときだけ）。
 */
export async function updateProjectLocal(ctx: WsContext, params: UpdateProjectLocalParams, info: () => Promise<ProjectInfo>): Promise<ProjectInfo> {
  if (currentCall()) throw new ApiError("forbidden", "プロジェクトのローカル設定（loc-studio.local.json）は Web モードでは使えません。");
  if (typeof params !== "object" || params === null || Array.isArray(params)) throw new ApiError("invalid", "settings / pluginSettings / project のいずれかを指定してください。");
  check(ctx, params);
  const file = ctx.project.projectLocal.file;

  await ctx.locks.run("\u0000project-settings", async () => {
    const { original, raw } = await readRaw(file);
    const next: Record<string, unknown> = { ...raw };

    const settings = copyOf(raw.settings);
    for (const [key, value] of Object.entries(section(params, "settings"))) {
      if (value === null || value === undefined) delete settings[key];
      else settings[key] = value;
    }
    const pluginSettings = copyOf(raw.pluginSettings);
    for (const [plugin, values] of Object.entries(section(params, "pluginSettings"))) {
      const current = copyOf(pluginSettings[plugin]);
      for (const [key, value] of Object.entries(values as Record<string, unknown>)) {
        if (value === null || value === undefined) delete current[key];
        else current[key] = value;
      }
      if (Object.keys(current).length === 0) delete pluginSettings[plugin];
      else pluginSettings[plugin] = current;
    }
    const project = copyOf(raw.project);
    // project の null は「そのキーを省略したことにする」という値なので、消さずに書く。
    for (const [key, value] of Object.entries(section(params, "project"))) if (value !== undefined) project[key] = value;
    for (const key of params.projectRemove ?? []) delete project[key];

    for (const [name, value] of [["settings", settings], ["pluginSettings", pluginSettings], ["project", project]] as const) {
      if (Object.keys(value).length === 0) delete next[name];
      else next[name] = value;
    }

    // 確認のモード: 変える前の中身が確認済み（または確認の要らない中身）だったときだけ、保存した中身を確認済みにする。
    let trustedBefore = false;
    if (ctx.promptTrust) {
      if (original === undefined) trustedBefore = true;
      else {
        const before = await currentSettingsCandidate(file).catch(() => null);
        trustedBefore = before === undefined || (before !== null && storeOf(ctx.layers.local)[ctx.project.root]?.[file] === before.hash);
      }
    }

    const restore = async (): Promise<void> => {
      if (original !== undefined) await writeAtomic(file, original);
      else await unlink(file).catch(() => undefined);
    };
    if (Object.keys(next).length === 0) {
      await unlink(file).catch((err: unknown) => {
        if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw new ApiError("failed", `プロジェクトのローカル設定 ${file} を削除できませんでした: ${errorText(err)}`);
      });
    } else {
      await writeAtomic(file, JSON.stringify(next, null, 2) + "\n");
    }
    if (ctx.promptTrust && trustedBefore && existsSync(file)) {
      const after = await currentSettingsCandidate(file).catch(() => undefined);
      if (after) {
        await updateLocalSettings(ctx, (values) => {
          const store = storeOf(values);
          values[TRUST_KEY] = { ...store, [ctx.project.root]: { ...(store[ctx.project.root] ?? {}), [file]: after.hash } };
        });
      }
    }
    try {
      await reloadProject(ctx);
    } catch (err) {
      // 未確認の変更（アプリの外で書き換えられた中身）で開けなくなったときは、利用者の変更は残し、制限された状態に切り替える。
      if (err instanceof UntrustedConfigError) throw err;
      await restore();
      throw new ApiError("invalid", `プロジェクトのローカル設定を反映できなかったため、元に戻しました: ${errorText(err)}`);
    }
  });
  return info();
}
