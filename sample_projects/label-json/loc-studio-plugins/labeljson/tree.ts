// ラベルの JSON を並べるツリー。設定の tree.options.root のフォルダの下を、フォルダの階層のまま並べる。
// どのフォルダとファイルを対象にするかは、プラグインの設定（設定の画面の「プラグインの設定」）の、名前の条件で決める。
// 名前の条件に合うファイル（と、条件に合うフォルダの下のファイル）は、単語帳（用語集のリソース）にする。
import { randomBytes } from "node:crypto";
import { mkdir, open, readdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { RevisionConflictError } from "@loc-studio/sdk";
import type { PluginSettingsReader, ResourceRef, TreeContext, TreeNode, TreeProvider } from "@loc-studio/sdk";

/** 名前の条件（コンマか改行で区切る。* は 0 文字以上、? は 1 文字。大文字と小文字は区別しない）。 */
function namePatterns(value: unknown): RegExp[] {
  return String(value ?? "")
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter((s) => s !== "")
    .map((glob) => new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "i"));
}
const matches = (name: string, patterns: RegExp[]): boolean => patterns.some((re) => re.test(name));

/** 対象を決める条件（プラグインの設定から、呼ぶたびに読む）。 */
interface Filter {
  includeFiles: RegExp[];
  excludeFiles: RegExp[];
  includeDirs: RegExp[];
  excludeDirs: RegExp[];
  glossary: RegExp[];
}
const filterOf = (settings: PluginSettingsReader): Filter => ({
  includeFiles: namePatterns(settings.get("includeFiles")),
  excludeFiles: namePatterns(settings.get("excludeFiles")),
  includeDirs: namePatterns(settings.get("includeDirs")),
  excludeDirs: namePatterns(settings.get("excludeDirs")),
  glossary: namePatterns(settings.get("glossaryNames")),
});

/** 設定の tree.options.root（プロジェクトからの相対パス。区切りは "/"。既定はプロジェクトのフォルダ）。 */
function rootOf(ctx: TreeContext): string {
  const raw = ctx.options["root"];
  if (raw === undefined) return "";
  if (typeof raw !== "string" || raw.includes("\\") || path.isAbsolute(raw) || raw.split("/").some((p) => p === "..")) {
    throw new Error(`labeljson.tree のオプション root は、プロジェクトからの相対パス（区切りは "/"）で指定してください: ${JSON.stringify(raw)}`);
  }
  return raw.split("/").filter((p) => p !== "" && p !== ".").join("/");
}

/** リソースのファイルの絶対パス。root の外を指すパスは受け付けない。 */
function fileOf(resourcePath: string, ctx: TreeContext): string {
  const absRoot = path.resolve(ctx.projectRoot, ...rootOf(ctx).split("/").filter(Boolean));
  const target = path.resolve(ctx.projectRoot, ...resourcePath.split("/"));
  const rel = path.relative(absRoot, target);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) throw new Error(`ツリーのフォルダの外は扱えません: ${resourcePath}`);
  return target;
}

/**
 * そのファイル（dirs はツリーのフォルダからの、途中のフォルダの名前）を対象にするか。
 * - 除くフォルダの名前に合うフォルダの下は、対象にしない。
 * - 対象にするフォルダの名前を書いたときは、名前の合うフォルダの下だけを対象にする。
 * - ファイルの名前が、対象にする条件に合い、除く条件に合わないこと。
 */
function included(dirs: string[], name: string, f: Filter): boolean {
  if (dirs.some((d) => matches(d, f.excludeDirs))) return false;
  if (f.includeDirs.length > 0 && !dirs.some((d) => matches(d, f.includeDirs))) return false;
  return matches(name, f.includeFiles) && !matches(name, f.excludeFiles);
}
const isGlossary = (dirs: string[], name: string, f: Filter): boolean => matches(name, f.glossary) || dirs.some((d) => matches(d, f.glossary));

function refOf(prefix: string, dirs: string[], name: string, f: Filter): ResourceRef {
  const id = [prefix, ...dirs, name].filter((p) => p !== "").join("/");
  return { id, path: id, name, ...(isGlossary(dirs, name, f) ? { glossary: true } : {}) };
}

async function walk(absDir: string, prefix: string, dirs: string[], f: Filter): Promise<TreeNode[]> {
  let entries;
  try {
    entries = await readdir(absDir, { withFileTypes: true });
  } catch (err) {
    throw new Error(`フォルダを読み取れませんでした: ${absDir}（${(err as Error).message}）`);
  }
  const nodes: TreeNode[] = [];
  for (const entry of entries) {
    // シンボリックリンクは辿らない（Dirent の isFile / isDirectory は、リンクでは false）。
    if (entry.isDirectory()) {
      if (matches(entry.name, f.excludeDirs)) continue;
      const children = await walk(path.join(absDir, entry.name), prefix, [...dirs, entry.name], f);
      // 対象のファイルが 1 つもないフォルダは出さない。
      if (children.length > 0) nodes.push({ id: [prefix, ...dirs, entry.name].filter((p) => p !== "").join("/"), name: entry.name, kind: "folder", children });
    } else if (entry.isFile() && included(dirs, entry.name, f)) {
      const resource = refOf(prefix, dirs, entry.name, f);
      nodes.push({ id: resource.id, name: entry.name, kind: "resource", resource });
    }
  }
  return nodes.sort((a, b) => (a.kind !== b.kind ? (a.kind === "folder" ? -1 : 1) : a.name.localeCompare(b.name, undefined, { numeric: true })));
}

/** ファイルの版: 更新時刻（ナノ秒）と大きさ。 */
async function revisionOf(file: string): Promise<string | undefined> {
  try {
    const st = await stat(file, { bigint: true });
    return `${st.mtimeNs.toString(36)}-${st.size.toString(36)}`;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw new Error(`ファイルの版を確かめられませんでした: ${file}（${(err as Error).message}）`);
  }
}

export function labelJsonTree(settings: PluginSettingsReader): TreeProvider {
  return {
    id: "labeljson.tree",

    async list(ctx) {
      const root = rootOf(ctx);
      return walk(path.resolve(ctx.projectRoot, ...root.split("/").filter(Boolean)), root, [], filterOf(settings));
    },

    async read(resource, ctx) {
      return (await this.readWithRevision!(resource, ctx)).data;
    },

    // 中身と版を、同じファイルハンドルから読む（読んでいる途中で置き換えられても、取り違えない）。
    async readWithRevision(resource, ctx) {
      const file = fileOf(resource.path, ctx);
      let handle;
      try {
        handle = await open(file, "r");
        const st = await handle.stat({ bigint: true });
        return { data: new Uint8Array(await handle.readFile()), revision: `${st.mtimeNs.toString(36)}-${st.size.toString(36)}` };
      } catch (err) {
        throw new Error(`ファイルを読み込めませんでした: ${file}（${(err as Error).message}）`);
      } finally {
        await handle?.close();
      }
    },

    async revision(resource, ctx) {
      return revisionOf(fileOf(resource.path, ctx));
    },

    // 同じフォルダに一時ファイルを書いてから置き換える。読んだあとで書き換えられていたら、書かずに RevisionConflictError を投げる。
    async write(resource, data, ctx, opts) {
      const file = fileOf(resource.path, ctx);
      const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${randomBytes(6).toString("hex")}.tmp`);
      try {
        await writeFile(tmp, data);
        if (opts?.expectedRevision !== undefined) {
          const current = await revisionOf(file);
          if (current !== opts.expectedRevision) {
            throw new RevisionConflictError(resource.id, `ファイル ${file} は、読み込んだあとで書き換えられています。`);
          }
        }
        await rename(tmp, file);
      } catch (err) {
        await unlink(tmp).catch(() => undefined);
        if (err instanceof RevisionConflictError) throw err;
        throw new Error(`ファイルを書き込めませんでした: ${file}（${(err as Error).message}）`);
      }
    },

    // 新しいファイルを作る。ツリーに出ない場所（名前の条件に合わない場所）には作らない。
    async create(resourcePath, data, ctx) {
      const root = rootOf(ctx);
      const parts = resourcePath.split("/");
      const prefix = root === "" ? [] : root.split("/");
      if (parts.some((p) => p === "" || p === "." || p === "..") || prefix.some((p, i) => parts[i] !== p) || parts.length <= prefix.length) {
        throw new Error(`リソースの場所は、ツリーのフォルダ（${root || "プロジェクトのフォルダ"}）の下の相対パスで指定してください: ${resourcePath}`);
      }
      const dirs = parts.slice(prefix.length, -1);
      const name = parts[parts.length - 1]!;
      const f = filterOf(settings);
      if (!included(dirs, name, f)) throw new Error(`${resourcePath} は、ツリーの対象にならない名前です（プラグインの設定の、対象にするファイルとフォルダの名前を確かめてください）。`);
      const file = fileOf(resourcePath, ctx);
      try {
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, data, { flag: "wx" }); // すでにあれば失敗する（上書きしない）
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "EEXIST") throw new Error(`${resourcePath} はすでにあります。`);
        throw new Error(`ファイルを作れませんでした: ${file}（${(err as Error).message}）`);
      }
      return refOf(root, dirs, name, f);
    },
  };
}
