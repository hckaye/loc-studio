/**
 * コマンドラインでの、プロジェクトのローカル設定（プロジェクトのフォルダの loc-studio.local.json）。
 * サービス層を通さないコマンド（whoami / tree / plugins / validate）と、通すコマンド（status / set）の両方で、
 * 画面と同じ順（個人の設定フォルダ、loc-studio.local.json、プロジェクトの設定）で値が決まることを確かめる。
 */
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createWorkspace } from "@loc-studio/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run } from "./commands.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");
const sample = path.join(repoRoot, "examples", "sample-project");
const sdkPath = path.join(repoRoot, "packages", "sdk", "src", "index.ts");

let tmp: string;
let project: string;
let userDataDir: string;

beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "loc-studio-cli-local-"));
  project = path.join(tmp, "project");
  userDataDir = path.join(tmp, "user");
  await cp(sample, project, { recursive: true });
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

async function cli(args: string[], env: Record<string, string | undefined> = {}, dir = project) {
  let stdout = "";
  let stderr = "";
  const code = await run([...args, "--project", dir, "--user-data-dir", userDataDir], {
    stdout: (s) => void (stdout += s),
    stderr: (s) => void (stderr += s),
    env: { LOC_STUDIO_SDK_PATH: sdkPath, ...env },
    cwd: repoRoot,
  });
  return { code, stdout, stderr };
}

const putLocal = (content: unknown, dir = project) => writeFile(path.join(dir, "loc-studio.local.json"), JSON.stringify(content, null, 2));
const putUserSettings = async (content: unknown) => {
  await mkdir(userDataDir, { recursive: true });
  await writeFile(path.join(userDataDir, "settings.json"), JSON.stringify(content));
};

describe("サービス層を通さないコマンド", () => {
  it("whoami: 個人の設定フォルダの名前を優先し、なければローカル設定の名前を使う", async () => {
    await putLocal({ settings: { "user.name": "from-local-file" } });
    const r = await cli(["whoami", "--json"]);
    const localFile = path.join(project, "loc-studio.local.json");
    expect(JSON.parse(r.stdout)).toMatchObject({ userName: "from-local-file", source: "projectLocal", locked: false, projectLocalSettingsPath: localFile, projectLocalSettingsExists: true });
    expect((await cli(["whoami"])).stdout).toContain(`出所: projectLocal\nローカル設定ファイル: ${path.join(userDataDir, "settings.json")}\nプロジェクトのローカル設定: ${localFile}\n`);
    await putUserSettings({ "user.name": "from-user-dir" });
    expect(JSON.parse((await cli(["whoami", "--json"])).stdout)).toMatchObject({ userName: "from-user-dir", source: "local" });
    // ファイルがなければ、そう分かるように出す。
    await rm(localFile);
    expect((await cli(["whoami"])).stdout).toContain(`プロジェクトのローカル設定: ${localFile}（ありません）\n`);
    expect(JSON.parse((await cli(["whoami", "--json"])).stdout)).toMatchObject({ projectLocalSettingsPath: localFile, projectLocalSettingsExists: false });
    await putLocal({ settings: { "user.name": "from-local-file" } });
    // 起動引数は、どちらよりも優先する。
    expect(JSON.parse((await cli(["whoami", "--json", "--user", "from-arg"])).stdout)).toMatchObject({ userName: "from-arg", source: "cli" });
  });

  it("tree / validate / plugins: project の上書きで動き、ローカル設定の警告を出す", async () => {
    const before = JSON.parse((await cli(["validate", "--json"])).stdout) as { resources: { issues: { validatorId: string }[] }[] };
    const idsBefore = new Set(before.resources.flatMap((r) => r.issues.map((i) => i.validatorId)));
    // 上書きの前は、サンプルの検証（1 行の幅など）の指摘がある。
    expect(idsBefore.has("mystudio.lineWidth")).toBe(true);

    await putLocal({ project: { name: "Mine", validators: ["builtin.untranslated"] }, extra: 1 });
    expect((await cli(["tree"])).stdout.split("\n")[0]).toBe("Mine/");
    const after = JSON.parse((await cli(["validate", "--json"])).stdout) as { resources: { issues: { validatorId: string }[] }[] };
    expect([...new Set(after.resources.flatMap((r) => r.issues.map((i) => i.validatorId)))]).toEqual(["builtin.untranslated"]);
    const plugins = JSON.parse((await cli(["plugins", "--json"])).stdout) as { warnings: string[] };
    expect(plugins.warnings).toContain(`プロジェクトのローカル設定 ${path.join(project, "loc-studio.local.json")} の "extra" は使いません。最上位に書けるのは "settings" / "pluginSettings" / "project" です。`);
    // チームの設定ファイルは変えない。
    expect((JSON.parse(await readFile(path.join(project, "loc-studio.project.json"), "utf8")) as { name: string }).name).toBe("SampleGame");
  });

  it("tree: プラグインが読む秘密情報は、個人の設定フォルダ、ローカル設定、環境変数の順に決まる", async () => {
    // 秘密情報の値をフォルダの名前にして返すツリー（確かめるためだけのもの）。
    const dir = path.join(tmp, "probe");
    await mkdir(path.join(dir, "loc-studio-plugins"), { recursive: true });
    await writeFile(path.join(dir, "loc-studio.project.json"), JSON.stringify({ name: "Probe", languages: [{ id: "ja", label: "日本語" }], tree: "probe.tree" }));
    await writeFile(
      path.join(dir, "loc-studio-plugins", "probe.mjs"),
      `export default {
        name: "probe",
        trees: [{
          id: "probe.tree",
          async list(ctx) {
            const name = ["a", "b", "c", "d"].map((n) => n + "=" + ctx.host.secrets.get(n)).join(" ");
            return [{ id: "f", name, kind: "folder", children: [] }];
          },
          async read() { return new Uint8Array(); },
          async write() {},
        }],
      };`,
    );
    await putUserSettings({ "secrets.a": "user-a" });
    await putLocal({ settings: { "secrets.a": "file-a", "secrets.b": "file-b" } }, dir);
    const env = { LOC_STUDIO_SECRET_A: "env-a", LOC_STUDIO_SECRET_B: "env-b", LOC_STUDIO_SECRET_C: "env-c" };
    const r = await cli(["tree"], env, dir);
    expect(r.stdout).toContain("a=user-a b=file-b c=env-c d=undefined");
  });

  it("JSON として読めないローカル設定では、場所を添えて失敗する", async () => {
    await writeFile(path.join(project, "loc-studio.local.json"), "{ settings: ");
    const r = await cli(["tree"]);
    expect(r.code).not.toBe(0);
    expect(r.stderr).toContain(`プロジェクトのローカル設定 ${path.join(project, "loc-studio.local.json")} を JSON として読めませんでした`);
  });
});

describe("サービス層を通すコマンド", () => {
  const UI = "Assets/Text/system/ui.csv";

  it("status: project の上書き（進捗の数え方）で動く", async () => {
    expect((await cli(["status", "--resources", "**/ui.csv", "--languages", "ko"])).stdout).not.toContain("進捗は、原文の文字数で数えています。");
    await putLocal({ project: { grid: { progressUnit: "characters" } } });
    const text = await cli(["status", "--resources", "**/ui.csv", "--languages", "ko"]);
    expect(text.code).toBe(0);
    expect(text.stdout).toContain("進捗は、原文の文字数で数えています。");
    const data = JSON.parse((await cli(["status", "--resources", "**/ui.csv", "--json"])).stdout) as { progressUnit: string };
    expect(data.progressUnit).toBe("characters");
  });

  it("set: 記録に残る名前は、個人の設定フォルダ、ローカル設定の順に決まる", async () => {
    await putLocal({ settings: { "user.name": "from-local-file" } });
    expect((await cli(["set", "textStatus@ko", "wip", "--resource", UI, "--keys", "UI_OK"])).code).toBe(0);
    await putUserSettings({ "user.name": "from-user-dir" });
    expect((await cli(["set", "textStatus@ko", "done", "--resource", UI, "--keys", "UI_OK"])).code).toBe(0);
    // 履歴は、サービス層で読む（コマンドラインに、履歴を出すコマンドはない）。
    const ws = await createWorkspace({ projectRoot: project, userDataDir, env: {}, sdkPath, pluginTrust: "always" });
    try {
      expect((await ws.history({ resourceId: UI, key: "UI_OK" })).map((h) => h.by)).toEqual(["from-user-dir", "from-local-file"]);
    } finally {
      await ws.close();
    }
  });
});
