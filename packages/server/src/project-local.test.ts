/**
 * プロジェクトのローカル設定（プロジェクトのフォルダの loc-studio.local.json。その PC だけの上書き）。
 * 値の優先順位は、個人の設定フォルダ（settings.json）、loc-studio.local.json、プロジェクトの設定の順。
 * 一時のプロジェクトに本物のファイルを置き、サービス層を通して確かめる。
 */
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CallContext, PluginSettingsInfo, Workspace } from "./api-types.js";
import { dispatch } from "./rpc.js";
import { CHAPTER, makeTestProject } from "./testing.js";
import type { TestProject } from "./testing.js";

let tp: TestProject;
beforeEach(async () => {
  tp = await makeTestProject();
});
afterEach(async () => {
  await tp.cleanup();
});

const LOCAL = "loc-studio.local.json";
const localFile = () => path.join(tp.root, LOCAL);
const putLocal = (content: unknown) => tp.write(LOCAL, JSON.stringify(content, null, 2));

/** 確認を待っているものを、なくなるまで信頼する（設定ファイル、ローカル設定、プラグインの順に出てくる）。 */
async function trustAll(ws: Workspace): Promise<void> {
  for (let i = 0; i < 5; i++) {
    const untrusted = (await ws.plugins()).untrusted;
    if (untrusted.length === 0) return;
    await ws.trustPlugins({ items: untrusted.map((u) => ({ path: u.path, hash: u.hash })) });
  }
  throw new Error("信頼しても、確認を待っているものがなくなりません。");
}

describe("settings の欄（ローカル設定と同じキー）", () => {
  it("個人の設定フォルダの値を優先し、ない項目はローカル設定、それもなければプロジェクトの既定値を使う", async () => {
    // サンプルのプロジェクト設定は、ui.theme の既定値が "light"、plugins.local.formats を "deny" に固定している。個人の設定には user.name がある。
    await putLocal({ settings: { "user.name": "from-local-file", "ui.theme": "dark", "my.custom": 1, "plugins.local.formats": "allow" } });
    const ws = await tp.open();
    const s = await ws.settings();
    expect(s.projectLocalFile).toBe(localFile());
    const byKey = Object.fromEntries(s.local.map((x) => [x.key, x]));
    expect(byKey["user.name"]).toEqual({ key: "user.name", value: "tester", source: "local", locked: false });
    expect(byKey["ui.theme"]).toEqual({ key: "ui.theme", value: "dark", source: "projectLocal", locked: false });
    expect(byKey["my.custom"]).toEqual({ key: "my.custom", value: 1, source: "projectLocal", locked: false });
    // プロジェクト設定の固定（enforce）は、ローカル設定でも変えられない。
    expect(byKey["plugins.local.formats"]).toEqual({ key: "plugins.local.formats", value: "deny", source: "enforce", locked: true });

    // 画面から変えた値は個人の設定フォルダに入り、ローカル設定より優先する。消すと、ローカル設定の値に戻る。
    let list = await ws.setLocalSetting({ key: "ui.theme", value: "system" });
    expect(list.find((x) => x.key === "ui.theme")).toEqual({ key: "ui.theme", value: "system", source: "local", locked: false });
    list = await ws.setLocalSetting({ key: "ui.theme", value: null });
    expect(list.find((x) => x.key === "ui.theme")).toEqual({ key: "ui.theme", value: "dark", source: "projectLocal", locked: false });
    await ws.setLocalSetting({ key: "user.name", value: null });
    expect((await ws.info()).user).toEqual({ name: "from-local-file", source: "projectLocal", locked: false });
    // ローカル設定のファイルは、アプリからは書き換えない。
    expect(JSON.parse(await tp.read(LOCAL))).toEqual({ settings: { "user.name": "from-local-file", "ui.theme": "dark", "my.custom": 1, "plugins.local.formats": "allow" } });
  });

  it("ファイルがなければ、これまでと同じ（層に出ず、場所だけを返す）", async () => {
    const ws = await tp.open();
    const s = await ws.settings();
    expect(s.projectLocalFile).toBe(localFile());
    expect(s.projectFromLocal).toEqual([]);
    expect(s.local.filter((x) => x.source === "projectLocal")).toEqual([]);
  });

  it("秘密情報は、個人の設定フォルダ、ローカル設定、環境変数の順に読む。一覧には値を出さない", async () => {
    await putLocal({ settings: { "secrets.a": "file-a", "secrets.b": "file-b" } });
    const ws = await tp.open({ env: { LOC_STUDIO_SECRET_A: "env-a", LOC_STUDIO_SECRET_B: "env-b", LOC_STUDIO_SECRET_C: "env-c" } });
    const secrets = ws.project.host.secrets;
    expect(secrets.get("a")).toBe("file-a");
    expect(secrets.get("b")).toBe("file-b");
    expect(secrets.get("c")).toBe("env-c");
    expect(secrets.get("none")).toBeUndefined();

    const list = await ws.setLocalSetting({ key: "secrets.a", value: "user-a" });
    expect(secrets.get("a")).toBe("user-a");
    expect(list.find((x) => x.key === "secrets.a")).toEqual({ key: "secrets.a", value: "********", source: "local", locked: false });
    expect(list.find((x) => x.key === "secrets.b")).toEqual({ key: "secrets.b", value: "********", source: "projectLocal", locked: false });
    await ws.setLocalSetting({ key: "secrets.a", value: null });
    expect(secrets.get("a")).toBe("file-a");

    const shown = JSON.stringify([await ws.settings(), await ws.info()]);
    expect(shown).not.toContain("file-a");
    expect(shown).not.toContain("file-b");
  });

  it("JSON として読めないローカル設定では、場所を添えて開けない（上書きを黙って捨てない）", async () => {
    await tp.write(LOCAL, "{ settings: ");
    await expect(tp.open()).rejects.toThrow(`プロジェクトのローカル設定 ${localFile()} を JSON として読めませんでした`);
  });
});

describe("project の欄（プロジェクト設定の上書き）", () => {
  it("最上位のキーを置き換え、null はそのキーを省略したことにする。チームの設定ファイルの値は、上書きとは別に見られて、変えられる", async () => {
    await putLocal({ project: { name: "Mine", languageSets: { mine: ["ja"] }, validators: null } });
    const ws = await tp.open();
    const info = await ws.info();
    expect(info.name).toBe("Mine");
    expect(info.languageSets).toEqual({ mine: ["ja"] });
    const s = await ws.settings();
    expect(s.projectFromLocal).toEqual(["name", "languageSets", "validators"]);
    expect(s.project.name).toBe("Mine");
    expect(s.project.validators).toBeUndefined();
    // 置き場所ごとの値: チームの設定ファイルの値（projectBase）と、上書き（projectLocal）。
    expect(s.projectBase.name).toBe("SampleGame");
    expect(Array.isArray(s.projectBase.validators)).toBe(true);
    expect(s.projectLocal).toEqual({ name: "Mine", languageSets: { mine: ["ja"] }, validators: null });

    // チームの設定ファイルは、上書きしているキーも変えられる。この PC では、上書きの値のまま動く。上書きの値を、チームの設定ファイルに書かない。
    const next = await ws.updateProjectSettings({ patch: { name: "Team2", grid: { pinCommon: false } } });
    expect(next.name).toBe("Mine");
    expect(next.grid.pinCommon).toBe(false);
    const written = JSON.parse(await tp.read("loc-studio.project.json")) as Record<string, unknown>;
    expect(written.name).toBe("Team2");
    expect(written.languageSets).toBeUndefined();
    expect(Array.isArray(written.validators)).toBe(true);
    expect(written.grid).toEqual({ pinCommon: false });
    expect((await ws.settings()).projectBase.name).toBe("Team2");
    expect(JSON.parse(await tp.read(LOCAL))).toEqual({ project: { name: "Mine", languageSets: { mine: ["ja"] }, validators: null } });
  });

  it("保存先（storage）を上書きすると、その PC だけ別の共有 DB を使う", async () => {
    const ws = await tp.open();
    await ws.setCell({ resourceId: CHAPTER, key: "CH01_INTRO_001", cellId: "textStatus@ko", value: "wip" });
    expect((await ws.info()).storage.path).toBe(path.join(tp.root, ".loc-studio", "meta.db"));
    await ws.close();

    await putLocal({ project: { storage: { path: ".loc-studio/mine.db" } } });
    const ws2 = await tp.open();
    expect((await ws2.info()).storage.path).toBe(path.join(tp.root, ".loc-studio", "mine.db"));
    // 別の DB なので、さきほどの履歴はない。
    expect(await ws2.history({ resourceId: CHAPTER, key: "CH01_INTRO_001" })).toEqual([]);
  });
});

/** 設定で上限を変えられる検証（plugin-settings.test.ts と同じ形）。 */
const WIDTH_PLUGIN = `
export default (setup) => ({
  name: "mystudio-width",
  settings: [
    { key: "maxLength", label: "文字数の上限", type: "number", default: 5 },
    { key: "severity", label: "重さ", type: "enum", options: [{ value: "warning" }, { value: "error" }], default: "warning" },
    { key: "skipEmpty", label: "空の本文を飛ばす", type: "boolean", default: true },
    { key: "note", label: "メモ", type: "string" },
  ],
  validators: [
    {
      id: "mystudio.width",
      label: "文字数（設定つき）",
      version: "1",
      severity: "warning",
      validate(ctx) {
        const max = setup.settings.get("maxLength");
        if (ctx.value === "" && setup.settings.get("skipEmpty")) return [];
        if (ctx.value.length <= max) return [];
        return [{ code: "too-wide", message: ctx.value.length + " 文字（上限 " + max + "）", severity: setup.settings.get("severity") }];
      },
    },
  ],
});
`;

describe("pluginSettings の欄（プラグインの設定の上書き）", () => {
  const settingsFile = "loc-studio-plugin-settings/mystudio-width.json";
  const own = (list: PluginSettingsInfo[]) => list.find((p) => p.plugin === "mystudio-width")!;
  /** サンプルの CH01_INTRO_002 の韓国語は 10 文字。その行の、この検証の指摘。 */
  async function widthIssues(ws: Workspace): Promise<{ message: string; severity: string }[]> {
    const page = await ws.rows({ resourceId: CHAPTER, languages: ["ko"], offset: 0, limit: 1000 });
    const cell = page.rows.find((r) => r.key === "CH01_INTRO_002")!.cells["text@ko"]!;
    return (cell.issues ?? []).filter((i) => i.code === "too-wide").map((i) => ({ message: i.message, severity: i.severity }));
  }

  beforeEach(async () => {
    await tp.write("loc-studio-plugins/width.mjs", WIDTH_PLUGIN);
    await tp.patchConfig({ validators: ["mystudio.width"] });
  });

  it("プラグインは上書きの値で動く。一覧には、動いている値と、設定ファイルの値の両方を出す", async () => {
    await tp.write(settingsFile, JSON.stringify({ maxLength: 9, note: "team" }));
    await putLocal({ pluginSettings: { "mystudio-width": { maxLength: 4, severity: "error" } } });
    const ws = await tp.open();
    expect(await widthIssues(ws)).toEqual([{ message: "10 文字（上限 4）", severity: "error" }]);
    const plugin = own(await ws.pluginSettings());
    expect(plugin.problems).toEqual([]);
    expect(plugin.items.map((i) => ({ key: i.key, value: i.value, stored: i.stored, storedValue: i.storedValue, overridden: i.overridden }))).toEqual([
      { key: "maxLength", value: 4, stored: true, storedValue: 9, overridden: true },
      { key: "severity", value: "error", stored: false, storedValue: undefined, overridden: true },
      { key: "skipEmpty", value: true, stored: false, storedValue: undefined, overridden: undefined },
      { key: "note", value: "team", stored: true, storedValue: "team", overridden: undefined },
    ]);
  });

  it("画面から保存した値は、チームの設定ファイルに入る。この PC では、上書きをやめるまで上書きの値で動く", async () => {
    await putLocal({ pluginSettings: { "mystudio-width": { maxLength: 4 } } });
    const ws = await tp.open();
    const saved = own(await ws.setPluginSettings({ plugin: "mystudio-width", values: { maxLength: 7 } }));
    expect(saved.items.find((i) => i.key === "maxLength")).toMatchObject({ value: 4, stored: true, storedValue: 7, overridden: true });
    expect(JSON.parse(await tp.read(settingsFile))).toEqual({ maxLength: 7 });
    expect(JSON.parse(await tp.read(LOCAL))).toEqual({ pluginSettings: { "mystudio-width": { maxLength: 4 } } });
    expect(await widthIssues(ws)).toEqual([{ message: "10 文字（上限 4）", severity: "warning" }]);

    // 上書きを消して読み直すと、設定ファイルの値で動く。
    await putLocal({});
    await ws.reloadPlugins();
    expect(await widthIssues(ws)).toEqual([{ message: "10 文字（上限 7）", severity: "warning" }]);
    expect(own(await ws.pluginSettings()).items.find((i) => i.key === "maxLength")).toMatchObject({ value: 7, stored: true, storedValue: 7 });
  });

  it("種類の合わない上書きは使わず、設定ファイルの値で動かして、設定の画面と警告に理由を出す", async () => {
    await tp.write(settingsFile, JSON.stringify({ maxLength: 9 }));
    await putLocal({ pluginSettings: { "mystudio-width": { maxLength: "短く" } } });
    const ws = await tp.open();
    expect(await widthIssues(ws)).toEqual([{ message: "10 文字（上限 9）", severity: "warning" }]);
    const problem = `プラグイン "mystudio-width" の設定「文字数の上限」の上書き（${localFile()} の pluginSettings の "mystudio-width" の "maxLength"）は数値ではありません。 上書きせずに、設定ファイルの値で動かします。${localFile()} を直してください。`;
    expect(own(await ws.pluginSettings()).problems).toEqual([problem]);
    expect((await ws.info()).warnings).toContain(problem);
  });
});

describe("確認のモード（ローカルモードの画面）", () => {
  it("保存先や秘密情報を決めるローカル設定は、確認するまで使わない。確認の画面には、秘密情報の名前だけを出す", async () => {
    const ws = await tp.open({ pluginTrust: "prompt" });
    await trustAll(ws);
    expect(ws.restricted).toBe(false);
    await ws.close();

    await putLocal({ settings: { "secrets.llm.apiKey": "sk-from-file" }, project: { name: "Mine", storage: { path: ".loc-studio/mine.db" } } });
    const ws2 = await tp.open({ pluginTrust: "prompt" });
    expect(ws2.restricted).toBe(true);
    // 確認するまで、上書きは使わない（名前も、上書きしているキーも出ない）。
    expect((await ws2.info()).name).toBe("SampleGame");
    expect((await ws2.settings()).projectFromLocal).toEqual([]);
    const untrusted = (await ws2.plugins()).untrusted;
    expect(untrusted.map((u) => [u.kind, u.path, u.files])).toEqual([["settings", localFile(), [localFile()]]]);
    expect(untrusted[0]!.summary).toContainEqual({ label: "共有 DB の path", value: '".loc-studio/mine.db"' });
    expect(untrusted[0]!.summary).toContainEqual({
      label: "秘密情報",
      value: "llm.apiKey",
      note: "値は表示しません。個人の設定フォルダにこの名前の値がなければ、プラグインはこのファイルの値を、設定の接続先へ送ることがあります",
    });
    expect(JSON.stringify(untrusted)).not.toContain("sk-from-file");

    await ws2.trustPlugins({ items: untrusted.map((u) => ({ path: u.path, hash: u.hash })) });
    expect(ws2.restricted).toBe(false);
    const info = await ws2.info();
    expect(info.name).toBe("Mine");
    expect(info.storage.path).toBe(path.join(tp.root, ".loc-studio", "mine.db"));
    expect(ws2.project.host.secrets.get("llm.apiKey")).toBe("sk-from-file");
    await ws2.close();

    // 同じ中身なら、開き直しても確認は出ない。
    const ws3 = await tp.open({ pluginTrust: "prompt" });
    expect(ws3.restricted).toBe(false);
    expect((await ws3.plugins()).untrusted).toEqual([]);
    await ws3.close();

    // 秘密情報の値だけが変わっても、もう一度確認する。
    await putLocal({ settings: { "secrets.llm.apiKey": "sk-replaced" }, project: { name: "Mine", storage: { path: ".loc-studio/mine.db" } } });
    const ws4 = await tp.open({ pluginTrust: "prompt" });
    expect(ws4.restricted).toBe(true);
    expect((await ws4.plugins()).untrusted.map((u) => u.path)).toEqual([localFile()]);
  });

  it("確認したあとで中身が変わっていたら、信頼せずに conflict にする", async () => {
    const ws = await tp.open({ pluginTrust: "prompt" });
    await trustAll(ws);
    await ws.close();
    await putLocal({ pluginSettings: { "@loc-studio/plugin-llm": {} }, settings: { "secrets.a": "one" } });
    const ws2 = await tp.open({ pluginTrust: "prompt" });
    const untrusted = (await ws2.plugins()).untrusted;
    await putLocal({ settings: { "secrets.a": "two" } });
    await expect(ws2.trustPlugins({ items: untrusted.map((u) => ({ path: u.path, hash: u.hash })) })).rejects.toMatchObject({ code: "conflict" });
    expect(ws2.restricted).toBe(true);
  });

  it("ユーザー名やテーマ、言語や列だけのローカル設定は、確認なしで使う", async () => {
    const ws = await tp.open({ pluginTrust: "prompt" });
    await trustAll(ws);
    await ws.close();
    await putLocal({ settings: { "ui.theme": "dark" }, project: { name: "Mine" } });
    const ws2 = await tp.open({ pluginTrust: "prompt" });
    expect(ws2.restricted).toBe(false);
    expect((await ws2.plugins()).untrusted).toEqual([]);
    expect((await ws2.info()).name).toBe("Mine");
    expect((await ws2.settings()).local.find((x) => x.key === "ui.theme")).toMatchObject({ value: "dark", source: "projectLocal" });
  });

  it("ローカル設定に書いた信頼の記録（plugins.trust）は使わない（個人の設定フォルダに書いた同じ記録は使う）", async () => {
    const ws = await tp.open({ pluginTrust: "prompt" });
    expect(ws.restricted).toBe(true);
    const untrusted = (await ws.plugins()).untrusted;
    expect(untrusted.map((u) => u.kind)).toEqual(["settings"]);
    const record = { [tp.root]: Object.fromEntries(untrusted.map((u) => [u.path, u.hash])) };
    await ws.close();

    // プロジェクトのフォルダに置いたファイルが、自分で自分を信頼済みにはできない。
    await putLocal({ settings: { "plugins.trust": record } });
    const ws2 = await tp.open({ pluginTrust: "prompt" });
    expect(ws2.restricted).toBe(true);
    expect((await ws2.plugins()).untrusted.map((u) => u.path)).toEqual(untrusted.map((u) => u.path));
    await ws2.close();

    // 同じ記録が個人の設定フォルダにあれば、信頼済みとして開く（上の確認が、記録の形の誤りで通っているのではないこと）。
    const settingsJson = path.join(tp.userDataDir, "settings.json");
    const user = JSON.parse(await readFile(settingsJson, "utf8")) as Record<string, unknown>;
    await writeFile(settingsJson, JSON.stringify({ ...user, "plugins.trust": record }));
    const ws3 = await tp.open({ pluginTrust: "prompt" });
    expect(ws3.restricted).toBe(false);
    expect((await ws3.info()).warnings.some((w) => w.includes('"plugins.trust" は使いません'))).toBe(true);
  });
});

describe("Web モード", () => {
  const as = (name: string, role: string, admin = false): CallContext => ({ user: { name }, role, ...(admin ? { admin: true } : {}) });

  it("ローカル設定を読まない（設定、秘密情報、プラグインの設定のどれも上書きしない）。ファイルがあることは、警告で知らせる", async () => {
    await putLocal({ settings: { "secrets.a": "file-a", "ui.theme": "dark" }, project: { name: "Mine" }, pluginSettings: { "@loc-studio/plugin-llm": { nope: 1 } } });
    const ws = await tp.open({ webMode: { allowedEnv: [], pluginDirRoots: [tp.root] } });
    const info = await ws.info();
    expect(info.name).toBe("SampleGame");
    expect(ws.project.host.secrets.get("a")).toBeUndefined();
    expect(info.warnings).toContain(`プロジェクトのローカル設定 ${localFile()} は、Web モードでは使いません。サーバーでは、設定は loc-studio.project.json、秘密情報は環境変数に書いてください。`);
    // pluginSettings の誤り（宣言にないキー）の警告も出ない（読んでいないので）。
    expect(info.warnings.filter((w) => w.includes("pluginSettings"))).toEqual([]);

    for (const call of [as("m", "manager"), as("a", "manager", true)]) {
      const r = await dispatch(ws, "settings", {}, call);
      const s = "result" in r ? (r.result as Awaited<ReturnType<Workspace["settings"]>>) : undefined;
      expect(s?.projectLocalFile).toBe("");
      expect(s?.projectFromLocal).toEqual([]);
      expect(s?.local.filter((x) => x.source === "projectLocal")).toEqual([]);
      expect(s?.projectLocal).toEqual({});
      expect(s?.localScopes.projectLocal).toEqual({});
    }
  });

  it("置き場所ごとの値（projectBase）でも、基盤の項目は、サーバーの管理者にだけ返す", async () => {
    const ws = await tp.open({ webMode: { allowedEnv: [], pluginDirRoots: [tp.root] } });
    const settingsOf = async (call: CallContext) => {
      const r = await dispatch(ws, "settings", {}, call);
      return "result" in r ? (r.result as Awaited<ReturnType<Workspace["settings"]>>) : undefined;
    };
    // サンプルの設定には、基盤の項目（tree、formats）と、manage の役割が変えられる項目（languages）がある。
    const manager = await settingsOf(as("m", "manager"));
    expect(Object.keys(manager!.projectBase).filter((k) => ["tree", "formats", "storage", "generators"].includes(k))).toEqual([]);
    expect(manager!.projectBase.languages).toHaveLength(4);
    expect(manager!.projectBase.name).toBe("SampleGame");
    const admin = await settingsOf(as("a", "manager", true));
    expect(admin!.projectBase.tree).toBeDefined();
    expect(admin!.projectBase.formats).toBeDefined();
  });
});

describe("設定の画面から書く（updateProjectLocal）", () => {
  const readLocal = async () => JSON.parse(await tp.read(LOCAL)) as unknown;

  it("settings: 指定したキーだけを書き、null で消す。秘密情報は、書いた値でプラグインが動き、一覧には値を出さない。すべて消えたら、ファイルを残さない", async () => {
    const ws = await tp.open();
    expect(existsSync(localFile())).toBe(false);
    let info = await ws.updateProjectLocal({ settings: { "ui.theme": "dark", "secrets.llm.apiKey": "sk-screen" } });
    expect(info.localSettings["ui.theme"]).toBe("dark");
    expect(await readLocal()).toEqual({ settings: { "ui.theme": "dark", "secrets.llm.apiKey": "sk-screen" } });
    expect(ws.project.host.secrets.get("llm.apiKey")).toBe("sk-screen");
    const s = await ws.settings();
    expect(s.localScopes.projectLocal).toEqual({ "ui.theme": "dark", "secrets.llm.apiKey": "********" });
    expect(JSON.stringify([s, info])).not.toContain("sk-screen");

    info = await ws.updateProjectLocal({ settings: { "ui.theme": null } });
    expect(info.localSettings["ui.theme"]).toBe("light");
    expect(await readLocal()).toEqual({ settings: { "secrets.llm.apiKey": "sk-screen" } });
    await ws.updateProjectLocal({ settings: { "secrets.llm.apiKey": null } });
    expect(existsSync(localFile())).toBe(false);
    expect(ws.project.host.secrets.get("llm.apiKey")).toBeUndefined();
  });

  it("project: 上書きを書き、null は「省略したことにする」上書きとして残す。projectRemove で上書きをやめる", async () => {
    const ws = await tp.open();
    let info = await ws.updateProjectLocal({ project: { name: "Mine", validators: null } });
    expect(info.name).toBe("Mine");
    expect(info.validators).toEqual([]);
    expect(await readLocal()).toEqual({ project: { name: "Mine", validators: null } });
    expect((await ws.settings()).projectFromLocal).toEqual(["name", "validators"]);

    info = await ws.updateProjectLocal({ projectRemove: ["validators"] });
    expect(info.name).toBe("Mine");
    expect(info.validators.length).toBeGreaterThan(0);
    expect(await readLocal()).toEqual({ project: { name: "Mine" } });
    info = await ws.updateProjectLocal({ projectRemove: ["name"] });
    expect(info.name).toBe("SampleGame");
    expect(existsSync(localFile())).toBe(false);
  });

  it("project: 読み直せない上書きは書かずに元に戻し、invalid にする（ファイルがなかったなら、作らない）", async () => {
    const ws = await tp.open();
    await expect(ws.updateProjectLocal({ project: { languages: [] } })).rejects.toMatchObject({ code: "invalid" });
    expect(existsSync(localFile())).toBe(false);
    expect((await ws.info()).languages).toHaveLength(4);

    await putLocal({ project: { name: "Mine" } });
    await ws.reloadPlugins();
    const before = await tp.read(LOCAL);
    await expect(ws.updateProjectLocal({ project: { languages: [] } })).rejects.toMatchObject({ code: "invalid" });
    expect(await tp.read(LOCAL)).toBe(before);
    expect((await ws.info()).name).toBe("Mine");
  });

  it("指定しなかったキーと、知らない欄は、そのまま残す", async () => {
    await putLocal({ memo: "手で書いた欄", settings: { "user.name": "mine" }, pluginSettings: { someone: { x: 1 } }, project: { name: "Mine" } });
    const ws = await tp.open();
    await ws.updateProjectLocal({ settings: { "ui.theme": "dark" }, project: { grid: { pinCommon: false } } });
    expect(await readLocal()).toEqual({
      memo: "手で書いた欄",
      settings: { "user.name": "mine", "ui.theme": "dark" },
      pluginSettings: { someone: { x: 1 } },
      project: { name: "Mine", grid: { pinCommon: false } },
    });
  });

  it("信頼の記録、空の秘密情報、形の誤った引数は、何も書かずに invalid", async () => {
    const ws = await tp.open();
    const trust = await ws.updateProjectLocal({ settings: { "plugins.trust": {} } }).catch((e: unknown) => e as { code: string; message: string });
    expect(trust).toMatchObject({ code: "invalid" });
    expect((trust as { message: string }).message).toContain("信頼は、個人の設定フォルダにだけ記録します");
    await expect(ws.updateProjectLocal({ settings: { "secrets.a": "" } })).rejects.toMatchObject({ code: "invalid" });
    await expect(ws.updateProjectLocal({ settings: { "secrets.a": 1 } })).rejects.toMatchObject({ code: "invalid" });
    await expect(ws.updateProjectLocal({ settings: { "secrets.": "x" } })).rejects.toMatchObject({ code: "invalid" });
    await expect(ws.updateProjectLocal({ settings: [] as never })).rejects.toMatchObject({ code: "invalid" });
    await expect(ws.updateProjectLocal({ projectRemove: "name" as never })).rejects.toMatchObject({ code: "invalid" });
    expect(existsSync(localFile())).toBe(false);
  });

  it("Web モードでは使えない（管理者でも）。ファイルは作らない", async () => {
    const ws = await tp.open({ webMode: { allowedEnv: [], pluginDirRoots: [tp.root] } });
    for (const call of [{ user: { name: "m" }, role: "manager" }, { user: { name: "a" }, role: "manager", admin: true }]) {
      const r = await dispatch(ws, "updateProjectLocal", { settings: { "secrets.a": "x" } }, call);
      expect(r).toMatchObject({ error: { code: "forbidden" } });
    }
    expect(existsSync(localFile())).toBe(false);
  });
});

describe("設定の画面から書く（プラグインの設定の上書き）", () => {
  const settingsFile = "loc-studio-plugin-settings/mystudio-width.json";
  const own = (list: PluginSettingsInfo[]) => list.find((p) => p.plugin === "mystudio-width")!;
  async function widthIssues(ws: Workspace): Promise<string[]> {
    const page = await ws.rows({ resourceId: CHAPTER, languages: ["ko"], offset: 0, limit: 1000 });
    const cell = page.rows.find((r) => r.key === "CH01_INTRO_002")!.cells["text@ko"]!;
    return (cell.issues ?? []).filter((i) => i.code === "too-wide").map((i) => i.message);
  }

  beforeEach(async () => {
    await tp.write("loc-studio-plugins/width.mjs", WIDTH_PLUGIN);
    await tp.patchConfig({ validators: ["mystudio.width"] });
  });

  it("上書きを書くと、プラグインはその値で動く。チームの設定ファイルは変えない。null で上書きをやめる", async () => {
    await tp.write(settingsFile, JSON.stringify({ maxLength: 9 }));
    const ws = await tp.open();
    await ws.updateProjectLocal({ pluginSettings: { "mystudio-width": { maxLength: 4, note: "手元" } } });
    expect(await widthIssues(ws)).toEqual(["10 文字（上限 4）"]);
    expect(JSON.parse(await tp.read(LOCAL))).toEqual({ pluginSettings: { "mystudio-width": { maxLength: 4, note: "手元" } } });
    expect(JSON.parse(await tp.read(settingsFile))).toEqual({ maxLength: 9 });
    const items = own(await ws.pluginSettings()).items;
    expect(items.find((i) => i.key === "maxLength")).toMatchObject({ value: 4, stored: true, storedValue: 9, overridden: true, localValue: 4 });
    expect(items.find((i) => i.key === "note")).toMatchObject({ value: "手元", stored: false, overridden: true, localValue: "手元" });
    expect(items.find((i) => i.key === "severity")!.localValue).toBeUndefined();

    await ws.updateProjectLocal({ pluginSettings: { "mystudio-width": { maxLength: null } } });
    expect(await widthIssues(ws)).toEqual(["10 文字（上限 9）"]);
    expect(JSON.parse(await tp.read(LOCAL))).toEqual({ pluginSettings: { "mystudio-width": { note: "手元" } } });
    await ws.updateProjectLocal({ pluginSettings: { "mystudio-width": { note: null } } });
    expect(existsSync(localFile())).toBe(false);
  });

  it("宣言にないキー、種類の合わない値、知らないプラグインは、何も書かずに断る", async () => {
    const ws = await tp.open();
    await expect(ws.updateProjectLocal({ pluginSettings: { "mystudio-width": { nope: 1 } } })).rejects.toMatchObject({ code: "invalid", data: { plugin: "mystudio-width", key: "nope" } });
    await expect(ws.updateProjectLocal({ pluginSettings: { "mystudio-width": { maxLength: "長い" } } })).rejects.toMatchObject({ code: "invalid", data: { key: "maxLength" } });
    await expect(ws.updateProjectLocal({ pluginSettings: { unknown: { x: 1 } } })).rejects.toMatchObject({ code: "not-found" });
    // 1 つでも誤りがあれば、合っている値も書かない。
    await expect(ws.updateProjectLocal({ settings: { "ui.theme": "dark" }, pluginSettings: { "mystudio-width": { nope: 1 } } })).rejects.toMatchObject({ code: "invalid" });
    expect(existsSync(localFile())).toBe(false);
  });
});

describe("設定の画面から書く（確認のモード）", () => {
  it("画面から保存した秘密情報と上書きは、確認済みになる（開き直しても、確認は出ない）", async () => {
    const ws = await tp.open({ pluginTrust: "prompt" });
    await trustAll(ws);
    const info = await ws.updateProjectLocal({ settings: { "secrets.llm.apiKey": "sk-screen" }, project: { storage: { path: ".loc-studio/mine.db" } } });
    expect(info.restricted).not.toBe(true);
    await ws.close();
    const ws2 = await tp.open({ pluginTrust: "prompt" });
    expect(ws2.restricted).toBe(false);
    expect((await ws2.plugins()).untrusted).toEqual([]);
    // 共有 DB の場所は、開き直したときに切り替わる（開いているあいだは、開いたときの DB を使い続ける）。
    expect((await ws2.info()).storage.path).toBe(path.join(tp.root, ".loc-studio", "mine.db"));
    expect(ws2.project.host.secrets.get("llm.apiKey")).toBe("sk-screen");
  });

  it("アプリの外で書き換えられた未確認の中身は、画面から保存しても確認済みにしない（制限された状態に切り替わる）", async () => {
    const ws = await tp.open({ pluginTrust: "prompt" });
    await trustAll(ws);
    // 開いているあいだに、外から秘密情報を書き足す（まだ読み直していない）。
    await putLocal({ settings: { "secrets.llm.apiKey": "sk-outside" } });
    const info = await ws.updateProjectLocal({ settings: { "ui.theme": "dark" } });
    expect(info.restricted).toBe(true);
    expect((await ws.plugins()).untrusted.map((u) => u.path)).toEqual([localFile()]);
    // 利用者の変更は残る。
    expect(JSON.parse(await tp.read(LOCAL))).toEqual({ settings: { "secrets.llm.apiKey": "sk-outside", "ui.theme": "dark" } });
  });
});

describe("秘密情報の一覧（settings().secrets）", () => {
  it("プラグインが宣言した名前を先に、置いてあるほかの名前を名前の順に出す。値は出さず、置いてある場所と、使われる出どころを出す", async () => {
    await putLocal({ settings: { "secrets.zeta": "file-z", "secrets.alpha": "file-a", "secrets.empty": "" } });
    const ws = await tp.open({ env: { LOC_STUDIO_SECRET_LLM_APIKEY: "env-key", LOC_STUDIO_SECRET_ALPHA: "env-a" } });
    await ws.setLocalSetting({ key: "secrets.zeta", value: "user-z" });
    const s = await ws.settings();
    expect(s.secrets).toEqual([
      {
        name: "llm.apiKey",
        label: "LLM の API キー",
        description: "機械翻訳と翻訳の評価の要求に、Authorization: Bearer として付けます。なければ、付けずに送ります。生成器の options の apiKeySecret で名前を変えているときは、その名前で足してください。",
        plugin: "@loc-studio/plugin-llm",
        user: false,
        projectLocal: false,
        env: true,
        source: "env",
      },
      { name: "alpha", user: false, projectLocal: true, env: true, source: "projectLocal" },
      { name: "zeta", user: true, projectLocal: true, env: false, source: "user" },
    ]);
    expect(JSON.stringify(s)).not.toMatch(/file-z|file-a|user-z|env-key|env-a/);
  });

  it("どこにも置いていない宣言済みの名前は、出どころなしで出る。Web モードの呼び出しでは、一覧は空", async () => {
    const ws = await tp.open();
    expect((await ws.settings()).secrets.map((x) => [x.name, x.user, x.projectLocal, x.env, x.source])).toEqual([["llm.apiKey", false, false, false, undefined]]);
    const web = await tp.open({ webMode: { allowedEnv: [], pluginDirRoots: [tp.root] } });
    const r = await dispatch(web, "settings", {}, { user: { name: "a" }, role: "manager", admin: true });
    expect("result" in r && (r.result as Awaited<ReturnType<Workspace["settings"]>>).secrets).toEqual([]);
  });

  it("置き場所ごとの値（localScopes）は、個人の設定、ローカル設定、プロジェクトの既定値と固定を、別々に返す", async () => {
    await putLocal({ settings: { "ui.theme": "dark" } });
    const ws = await tp.open();
    const s = await ws.settings();
    expect(s.localScopes).toEqual({
      user: { "user.name": "tester" },
      projectLocal: { "ui.theme": "dark" },
      defaults: { "ui.theme": "light" },
      enforce: { "plugins.local.formats": "deny" },
    });
  });
});
