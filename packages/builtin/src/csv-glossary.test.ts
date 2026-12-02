import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GlossaryProviderContext, Options } from "@loc-studio/sdk";
import { createMemoryDb, createPluginHost } from "@loc-studio/core";
import { csvGlossary } from "./csv-glossary.js";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), "csvglossary-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function put(rel: string, content: string): Promise<void> {
  const file = path.join(root, ...rel.split("/"));
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
}
const ctx = (options: Options): GlossaryProviderContext => ({
  projectRoot: root,
  options,
  languages: [
    { id: "ja", label: "日本語" },
    { id: "en", label: "英語" },
  ],
  host: createPluginHost({ db: createMemoryDb(), userName: () => "tester", projectRoot: root, env: {} }),
});

describe("builtin.csvGlossary", () => {
  it("CSV の 1 行を 1 語にする（キーの列が ID、言語の列がその言語の表記）", async () => {
    await put("glossary/terms.csv", "ID,JP,EN,Note\nHERB,薬草,herb,回復に使う\nCLINIC,診療所,,\n");
    expect(await csvGlossary.terms(ctx({ path: "glossary/terms.csv", key: "ID", text: { ja: "JP", en: "EN" } }))).toEqual([
      { key: "HERB", text: { ja: "薬草", en: "herb" } },
      { key: "CLINIC", text: { ja: "診療所", en: "" } },
    ]);
    expect(csvGlossary.id).toBe("builtin.csvGlossary");
    expect(csvGlossary.cacheSeconds).toBe(10);
  });

  it("拡張子が .tsv なら、タブ区切りで読む", async () => {
    await put("terms.tsv", "key\tja\ten\nHERB\t薬草\therb\n");
    expect(await csvGlossary.terms(ctx({ path: "terms.tsv" }))).toEqual([{ key: "HERB", text: { ja: "薬草", en: "herb" } }]);
  });

  it("path がない、フォルダの外を指す、キーの列がないときは、理由の分かる例外にする", async () => {
    await expect(csvGlossary.terms(ctx({}))).rejects.toThrow("options.path に、用語集のファイルの場所");
    await expect(csvGlossary.terms(ctx({ path: "../outside.csv" }))).rejects.toThrow("プロジェクトのルートの外は扱えません");
    await put("terms.csv", "ID,ja\nHERB,薬草\n");
    await expect(csvGlossary.terms(ctx({ path: "terms.csv", key: "Key" }))).rejects.toThrow("terms.csv を読めませんでした: キーの列「Key」が見出しにありません");
  });
});
