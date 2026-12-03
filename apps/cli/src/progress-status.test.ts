/**
 * 進捗の計算（設定の grid.progress）を選んだプロジェクトでの、status と plugins の出力。
 * プラグインは、文書（docs/plugins/progress.md）の例をそのまま置く（文書の例が動くことも、ここで確かめる）。
 */
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { run } from "./commands.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");
const sample = path.join(repoRoot, "examples", "sample-project");
const sdkPath = path.join(repoRoot, "packages", "sdk", "src", "index.ts");

let tmp: string;
let project: string;
let ud: string;

async function cli(args: string[]) {
  let stdout = "";
  let stderr = "";
  const code = await run([...args, "--project", project, "--user-data-dir", ud], {
    stdout: (s) => void (stdout += s),
    stderr: (s) => void (stderr += s),
    env: { LOC_STUDIO_SDK_PATH: sdkPath, LOC_STUDIO_SETTINGS: path.join(os.tmpdir(), "loc-studio-cli-test-none", "settings.json") },
    cwd: repoRoot,
  });
  return { code, stdout, stderr };
}

beforeAll(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "loc-studio-cli-progress-"));
  project = path.join(tmp, "project");
  ud = path.join(tmp, "ud");
  await cp(sample, project, { recursive: true });
  // 文書の例のプラグインを、そのまま置く。
  const doc = await readFile(path.join(repoRoot, "docs", "plugins", "progress.md"), "utf8");
  const example = /`loc-studio-plugins\/weighted-progress\.mjs`:\n\n```js\n([\s\S]*?)```/.exec(doc);
  if (!example) throw new Error("docs/plugins/progress.md に、例のプラグイン（weighted-progress.mjs）がありません。");
  await writeFile(path.join(project, "loc-studio-plugins", "weighted-progress.mjs"), example[1]!);
  const file = path.join(project, "loc-studio.project.json");
  const config = JSON.parse(await readFile(file, "utf8")) as { columns: unknown[]; grid?: unknown };
  config.columns.push({ use: "mystudio.plain", id: "plain" });
  config.grid = { progress: "mystudio.weightedProgress" };
  await writeFile(file, JSON.stringify(config, null, 2));
});
afterAll(async () => {
  await rm(tmp, { recursive: true, force: true });
});

describe("進捗の計算を選んだプロジェクト", () => {
  it("plugins: 登録された進捗の計算を、progress の下に出す（読み込みエラーと警告はない）", async () => {
    const r = await cli(["plugins"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/ {2}progress:\n {4}mystudio\.weightedProgress\s+<- mystudio-weighted-progress \[project\]/);
    const j = JSON.parse((await cli(["plugins", "--json"])).stdout) as { errors: unknown[]; warnings: unknown[] };
    expect(j.errors).toEqual([]);
    expect(j.warnings).toEqual([]);
  });

  it("status: 列ごとの進捗に続けて、進捗の計算の結果を、計算の ID と単位を添えて出す", async () => {
    const r = await cli(["status"]);
    expect(r.code).toBe(0);
    // ui.csv の原文（日本語）は 2 + 5 + 8 + 12 = 27 文字。どの言語にも、すべての行に訳文がある。
    expect(r.stdout).toContain("  進捗の計算 mystudio.weightedProgress（文字）: JaEnglish 27/27 (100%)  zh-Hans 27/27 (100%)  ko 27/27 (100%)\n");
    // chapter01.csv は、韓国語に訳文のない行がある。
    expect(r.stdout).toContain("  進捗の計算 mystudio.weightedProgress（文字）: JaEnglish 102/102 (100%)  zh-Hans 102/102 (100%)  ko 94/102 (92.2%)\n");
    // 列ごとの進捗も、これまでどおり出す。
    expect(r.stdout).toContain("  textStatus: ja 0/4 (0%)  JaEnglish 0/4 (0%)  zh-Hans 0/4 (0%)  ko 0/4 (0%)\n");
  });

  it("status --languages: 進捗の計算の行の言語も絞る", async () => {
    const r = await cli(["status", "--resources", "**/chapter01.csv", "--languages", "ko"]);
    expect(r.stdout).toContain("  進捗の計算 mystudio.weightedProgress（文字）: ko 94/102 (92.2%)\n");
    expect(r.stdout).not.toContain("JaEnglish 102/102");
  });

  it("status --json: リソースに custom、全体に progressCalculator を入れる", async () => {
    const j = JSON.parse((await cli(["status", "--json", "--resources", "**/chapter01.csv"])).stdout) as {
      resources: { path: string; custom?: Record<string, { complete: number; total: number; percent: number }> }[];
      progressCalculator?: { id: string; unit?: string };
    };
    expect(j.progressCalculator).toEqual({ id: "mystudio.weightedProgress", unit: "文字" });
    expect(j.resources).toHaveLength(1);
    expect(j.resources[0]!.custom).toEqual({
      JaEnglish: { complete: 102, total: 102, percent: 100 },
      "zh-Hans": { complete: 102, total: 102, percent: 100 },
      ko: { complete: 94, total: 102, percent: 92.2 },
    });
  });
});
