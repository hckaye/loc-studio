/**
 * builtin.csvGlossary: ツリーの外（リソースとは別）に置いた CSV / TSV を、用語集として読む用語ソース。
 * 1 行が 1 語で、キーの列が用語の ID、言語ごとの列がその言語の表記。読み方（見出しと言語の対応、文字コード）は同梱の CSV / TSV と同じ。
 */
import type { GlossaryEntry, GlossaryProvider, GlossaryProviderContext } from "@loc-studio/sdk";
import { csvFormat, tsvFormat } from "./csv.js";
import { readGlobTreeFile } from "./glob-tree.js";

/** ファイルを読み直すまでの秒数（ファイルを書き換えても、この時間がたつまでは前の内容を使う）。 */
export const CSV_GLOSSARY_CACHE_SECONDS = 10;

export const csvGlossary: GlossaryProvider = {
  id: "builtin.csvGlossary",
  cacheSeconds: CSV_GLOSSARY_CACHE_SECONDS,
  async terms(ctx: GlossaryProviderContext): Promise<GlossaryEntry[]> {
    const { path: filePath, ...formatOptions } = ctx.options;
    if (typeof filePath !== "string" || filePath === "") {
      throw new Error('options.path に用語集ファイルのパス（プロジェクトからの相対パス。例: "glossary/terms.csv"）を指定してください。');
    }
    // フォルダの外は読まない（".." や絶対パスは例外）。
    const data = await readGlobTreeFile(ctx.projectRoot, filePath);
    const format = filePath.toLowerCase().endsWith(".tsv") ? tsvFormat : csvFormat;
    const resource = { id: filePath, path: filePath, name: filePath.split("/").pop() ?? filePath };
    const doc = format.parse(data, { resource, languages: ctx.languages, options: formatOptions });
    const errors = (doc.diagnostics ?? []).filter((d) => d.severity === "error");
    if (errors.length > 0) throw new Error(`${filePath} を読み込めませんでした: ${errors.map((d) => d.message).join(" ")}`);
    return doc.entries.map((e) => ({ key: e.key, text: e.text }));
  },
};
