/**
 * 独自描画（CellRenderer）と、ツールバーの部品（ToolbarItem）のモジュール。ブラウザが実行時に import する .js / .mjs のファイルを、
 * 読み込んだ（信頼された）プラグインに登録されたものに限って返す。
 */
import { readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { rendererModuleFile } from "@loc-studio/core";
import type { ToolbarItemInfo } from "./api-types.js";
import type { WsContext } from "./context.js";
import { errorText } from "./context.js";
import { textHash } from "./hash.js";

const MODULE_EXTS = new Set([".js", ".mjs"]);

/** ブラウザ用のモジュールを持つ拡張ポイントの種類。 */
export type ModuleKind = "renderer" | "toolbar";

/** 登録された独自描画、またはツールバーの部品の、モジュールのファイル。拡張子が違う、場所が決まらないものは undefined。 */
function moduleFileOf(ctx: WsContext, id: string, kind: ModuleKind = "renderer"): { file: string; base: string; pluginName: string } | undefined {
  const entry = ctx.project.registry.list(kind).find((e) => e.id === id);
  if (!entry) return undefined;
  // アプリに組み込みの部品（ToolbarItem の component）には、配るモジュールがない。
  if (entry.value.module === undefined) return undefined;
  const file = rendererModuleFile(entry.origin, entry.value.module);
  if (!file || !MODULE_EXTS.has(path.extname(file).toLowerCase())) return undefined;
  const base = entry.origin.path!;
  return { file, base, pluginName: entry.pluginName };
}

async function readModule(file: string, base: string): Promise<Buffer | undefined> {
  try {
    // シンボリックリンクでプラグインのフォルダの外を読まないよう、実体の場所で確かめる。
    const realBase = await realpath(base);
    const dir = (await stat(realBase)).isFile() ? path.dirname(realBase) : realBase;
    const realFile = await realpath(file);
    const rel = path.relative(dir, realFile);
    if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) return undefined;
    return await readFile(realFile);
  } catch {
    return undefined;
  }
}

export async function listRenderers(ctx: WsContext): Promise<{ id: string; pluginName: string; hash: string }[]> {
  const out: { id: string; pluginName: string; hash: string }[] = [];
  for (const entry of ctx.project.registry.list("renderer")) {
    const m = moduleFileOf(ctx, entry.id);
    if (!m) {
      ctx.warn(`独自描画 "${entry.id}" のモジュール "${entry.value.module}" は使えません（プラグインのフォルダの中の .js / .mjs にしてください）。`);
      continue;
    }
    const data = await readModule(m.file, m.base);
    if (!data) {
      ctx.warn(`独自描画 "${entry.id}" のモジュール ${m.file} を読めませんでした。`);
      continue;
    }
    out.push({ id: entry.id, pluginName: m.pluginName, hash: textHash(data.toString("utf8")) });
  }
  return out;
}

/**
 * ツールバーに並べる部品（設定の toolbar の順。設定にないときは、同梱のプラグインの部品）。
 * プラグインのモジュールで描く部品のうち、モジュールを配れないものは、警告を出して外す。
 */
export async function listToolbarItems(ctx: WsContext): Promise<ToolbarItemInfo[]> {
  const out: ToolbarItemInfo[] = [];
  const hashes = new Map<string, string | undefined>();
  for (const { item, options, group, pluginName } of ctx.project.toolbarItems()) {
    if (item.component !== undefined) {
      out.push({ id: item.id, label: item.label, pluginName, group, component: item.component, options });
      continue;
    }
    if (!hashes.has(item.id)) {
      const m = moduleFileOf(ctx, item.id, "toolbar");
      const data = m ? await readModule(m.file, m.base) : undefined;
      if (!m) ctx.warn(`ツールバーの部品 "${item.id}"（プラグイン "${pluginName}"）のモジュール "${item.module}" は使えません（プラグインのフォルダの中の .js / .mjs にしてください）。この部品は出しません。`);
      else if (!data) ctx.warn(`ツールバーの部品 "${item.id}"（プラグイン "${pluginName}"）のモジュール ${m.file} を読めませんでした。この部品は出しません。`);
      hashes.set(item.id, data ? textHash(data.toString("utf8")) : undefined);
    }
    const hash = hashes.get(item.id);
    if (hash !== undefined) out.push({ id: item.id, label: item.label, pluginName, group, hash, options });
  }
  return out;
}

export async function rendererModule(
  ctx: WsContext,
  id: string,
  kind: ModuleKind = "renderer",
): Promise<{ source: string; hash: string; contentType: "text/javascript" } | undefined> {
  if (typeof id !== "string" || id === "") return undefined;
  if (kind !== "renderer" && kind !== "toolbar") return undefined;
  const m = moduleFileOf(ctx, id, kind);
  if (!m) return undefined;
  const data = await readModule(m.file, m.base).catch((err: unknown) => {
    ctx.warn(`${kind === "toolbar" ? "ツールバーの部品" : "独自描画"} "${id}" のモジュールを読めませんでした: ${errorText(err)}`);
    return undefined;
  });
  if (!data) return undefined;
  const source = data.toString("utf8");
  return { source, hash: textHash(source), contentType: "text/javascript" };
}
