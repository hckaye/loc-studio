import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Plugin } from "@loc-studio/sdk";
import { loadProjectConfig, UntrustedConfigError } from "./config.js";
import { openProject } from "./project.js";
import { applyProjectLocal, emptyProjectLocal, projectLocalCandidate, readProjectLocal } from "./project-local.js";

/* プロジェクトのローカル設定（loc-studio.local.json）: 読み込みと形の確認、プロジェクト設定への重ね方、信頼の確認の対象、秘密情報の順。 */

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(path.join(os.tmpdir(), "loc-project-local-"));
});
afterEach(async () => {
  await rm(tmp, { recursive: true, force: true });
});

const put = (name: string, content: unknown) => writeFile(path.join(tmp, name), typeof content === "string" ? content : JSON.stringify(content));
const local = (content: unknown) => put("loc-studio.local.json", content);
const file = () => path.join(tmp, "loc-studio.local.json");
const langs = [
  { id: "ja", label: "日本語" },
  { id: "en", label: "English", basedOn: "ja" },
];

describe("読み込み", () => {
  it("ファイルがなければ、どの欄も空で、確認の対象もない", async () => {
    const r = await readProjectLocal(tmp);
    expect(r).toEqual({ file: file(), exists: false, text: "", settings: {}, pluginSettings: {}, project: {}, warnings: [] });
    expect(projectLocalCandidate(r)).toBeUndefined();
  });

  it("settings / pluginSettings / project の 3 つの欄を読む（先頭の BOM は無視する）", async () => {
    await local(
      "\uFEFF" +
        JSON.stringify({
          settings: { "user.name": "mine", "secrets.llm.apiKey": "sk-1" },
          pluginSettings: { "my-plugin": { max: 3 } },
          project: { name: "Mine", hooks: null },
        }),
    );
    const r = await readProjectLocal(tmp);
    expect(r.exists).toBe(true);
    expect(r.settings).toEqual({ "user.name": "mine", "secrets.llm.apiKey": "sk-1" });
    expect(r.pluginSettings).toEqual({ "my-plugin": { max: 3 } });
    expect(r.project).toEqual({ name: "Mine", hooks: null });
    expect(r.warnings).toEqual([]);
  });

  it("知らない欄は使わず、書ける欄を添えて警告にする", async () => {
    await local({ secrets: { a: "x" }, settings: { "ui.theme": "dark" } });
    const r = await readProjectLocal(tmp);
    expect(r.settings).toEqual({ "ui.theme": "dark" });
    expect(r.warnings).toEqual([`プロジェクトのローカル設定 ${file()} の "secrets" は使いません。最上位に書けるのは "settings" / "pluginSettings" / "project" です。`]);
  });

  it("信頼の記録（plugins.trust）は読まず、警告にする", async () => {
    await local({ settings: { "plugins.trust": { [tmp]: { x: "hash" } }, "plugins.trust.extra": 1, "ui.theme": "dark" } });
    const r = await readProjectLocal(tmp);
    expect(r.settings).toEqual({ "ui.theme": "dark" });
    expect(r.warnings).toHaveLength(1);
    expect(r.warnings[0]).toContain('"plugins.trust", "plugins.trust.extra" は使いません');
    expect(r.warnings[0]).toContain("個人の設定フォルダにだけ記録します");
  });

  it("JSON として読めない、欄がオブジェクトでないときは、ファイルの場所を添えた例外にする（黙って捨てない）", async () => {
    await local("{ settings: ");
    await expect(readProjectLocal(tmp)).rejects.toThrow(`プロジェクトのローカル設定 ${file()} を JSON として読めませんでした`);
    await local("[1]");
    await expect(readProjectLocal(tmp)).rejects.toThrow(`プロジェクトのローカル設定 ${file()} は、JSON のオブジェクト`);
    await local({ settings: ["user.name"] });
    await expect(readProjectLocal(tmp)).rejects.toThrow(`${file()} の "settings" は、JSON のオブジェクト`);
    await local({ project: "x" });
    await expect(readProjectLocal(tmp)).rejects.toThrow(`${file()} の "project" は、JSON のオブジェクト`);
    await local({ pluginSettings: { "my-plugin": 3 } });
    await expect(readProjectLocal(tmp)).rejects.toThrow(`${file()} の pluginSettings の "my-plugin" は、「設定のキー: 値」のオブジェクト`);
  });
});

describe("プロジェクト設定への重ね方", () => {
  it("最上位のキーを丸ごと置き換え、null はそのキーを消す。元の設定は変えない", () => {
    const base = { name: "Team", languages: langs, hooks: ["a"], grid: { pinCommon: true, maxPinnedRatio: 0.5 } };
    const r = applyProjectLocal(base, { ...emptyProjectLocal(tmp), project: { name: "Mine", hooks: null, grid: { pinCommon: false } } });
    expect(r.config).toEqual({ name: "Mine", languages: langs, grid: { pinCommon: false } });
    expect(r.keys).toEqual(["name", "hooks", "grid"]);
    expect(base.hooks).toEqual(["a"]);
  });

  it("JSON の設定とコードの設定のどちらよりも優先し、上書きしたキーを fromLocal に出す", async () => {
    await put("loc-studio.project.json", { name: "json", languages: langs, syntaxes: ["a"], validators: ["v"] });
    await put("loc-studio.config.mjs", `export default { syntaxes: ["b"], name: "code" };`);
    await local({ project: { name: "mine", validators: null } });
    const r = await loadProjectConfig(tmp);
    expect(r.config.name).toBe("mine");
    expect(r.config.syntaxes).toEqual(["b"]);
    expect(r.config.validators).toBeUndefined();
    expect(r.config.languages).toEqual(langs);
    expect(r.fromLocal).toEqual(["name", "validators"]);
    expect(r.fromCode.sort()).toEqual(["name", "syntaxes"]);
    expect(r.local.file).toBe(file());
    // 上書きを重ねる前の値（チームで共有している値: JSON にコードの設定を重ねたもの）も返す。
    expect(r.base).toEqual({ name: "code", languages: langs, syntaxes: ["b"], validators: ["v"] });
  });

  it("ファイルがなければ、設定はそのままで、fromLocal は空", async () => {
    await put("loc-studio.project.json", { name: "json", languages: langs });
    const r = await loadProjectConfig(tmp);
    expect(r.config).toEqual({ name: "json", languages: langs });
    expect(r.fromLocal).toEqual([]);
    expect(r.local.exists).toBe(false);
  });

  it("重ねた結果が設定として誤っていれば、ローカル設定の場所も添えて開けない", async () => {
    await put("loc-studio.project.json", { languages: langs });
    await local({ project: { languages: [] } });
    const err = await loadProjectConfig(tmp).catch((e: unknown) => e as Error);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toContain(file());
    expect((err as Error).message).toContain("languages には言語を 1 つ以上書いてください。");
  });

  it("ローカル設定だけでは、プロジェクトにならない", async () => {
    await local({ project: { languages: langs } });
    await expect(loadProjectConfig(tmp)).rejects.toThrow(/設定ファイル.*ありません/);
  });

  it("秘密を扱う予約された環境変数は、ローカル設定からも参照できない", async () => {
    await put("loc-studio.project.json", { languages: langs });
    await local({ project: { storage: { path: "${env:LOC_STUDIO_SECRET_X}/meta.db" } } });
    await expect(loadProjectConfig(tmp)).rejects.toThrow("${env:LOC_STUDIO_SECRET_X} は使えません");
  });

  it("projectLocal: false（Web モード）では読まず、ファイルがあれば警告にする。壊れていても開ける", async () => {
    await put("loc-studio.project.json", { name: "json", languages: langs });
    await local({ project: { name: "mine" }, settings: { "secrets.a": "x" } });
    const r = await loadProjectConfig(tmp, { projectLocal: false });
    expect(r.config.name).toBe("json");
    expect(r.fromLocal).toEqual([]);
    expect(r.local.settings).toEqual({});
    expect(r.local.warnings).toEqual([`プロジェクトのローカル設定 ${file()} は、Web モードでは使いません。サーバーでは、設定は loc-studio.project.json、秘密情報は環境変数に書いてください。`]);
    await local("{ 壊れている");
    expect((await loadProjectConfig(tmp, { projectLocal: false })).config.name).toBe("json");
    // ファイルがなければ、警告もない。
    await rm(file());
    expect((await loadProjectConfig(tmp, { projectLocal: false })).local.warnings).toEqual([]);
  });
});

describe("信頼の確認（確認のモード）", () => {
  const candidate = async (content: unknown) => {
    await local(content);
    return projectLocalCandidate(await readProjectLocal(tmp));
  };

  it("ユーザー名やテーマ、言語や列の上書きだけなら、確認しない", async () => {
    expect(await candidate({ settings: { "user.name": "mine", "ui.theme": "dark" }, project: { name: "Mine", languages: langs, columns: [] }, pluginSettings: { p: {} } })).toBeUndefined();
  });

  it("基盤の項目、${env:} の参照、プラグインの設定の値、秘密情報のどれかがあれば、確認の対象になる", async () => {
    const infra = await candidate({ project: { storage: { path: "D:/mine/meta.db" } } });
    expect(infra).toMatchObject({ kind: "settings", path: file(), layer: "project", files: [file()] });
    expect(infra!.summary).toContainEqual({ label: "共有 DB の path", value: '"D:/mine/meta.db"' });
    expect(infra!.summary![0]).toEqual({ label: "このファイル", value: "この PC だけの上書きです（loc-studio.local.json）。プロジェクトの設定より優先して使います" });

    const env = await candidate({ project: { name: "${env:MY_NAME}" } });
    expect(env!.summary).toContainEqual({ label: "環境変数", value: "MY_NAME" });

    const plugin = await candidate({ pluginSettings: { "my-plugin": { max: 3, mode: "loose" } } });
    expect(plugin!.summary).toContainEqual({ label: "プラグインの設定の上書き（my-plugin）", value: 'max = 3、mode = "loose"', note: "プラグインは、この値を読んで動きを変えます" });

    const removed = await candidate({ project: { hooks: null } });
    expect(removed!.summary).toContainEqual({ label: "hooks", value: "プロジェクトの設定を使わず、省略したときの動きにします" });
  });

  it("秘密情報は、名前だけを要約に出す（値は、要約にもハッシュにもそのまま出さない）。値が変わると、ハッシュが変わる", async () => {
    const a = await candidate({ settings: { "secrets.llm.apiKey": "sk-very-secret-1", "secrets.empty": "" } });
    const b = await candidate({ settings: { "secrets.llm.apiKey": "sk-very-secret-2", "secrets.empty": "" } });
    expect(a!.summary!.filter((r) => r.label === "秘密情報").map((r) => r.value)).toEqual(["llm.apiKey"]);
    expect(JSON.stringify(a)).not.toContain("sk-very-secret-1");
    expect(a!.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(a!.hash).not.toBe(b!.hash);
  });

  it("確認の要らない項目（ユーザー名、言語）を変えても、ハッシュは変わらない。確認の要る項目を変えると変わる", async () => {
    const base = { settings: { "user.name": "a" }, project: { name: "A", storage: { path: "x.db" } }, pluginSettings: { p: { max: 1 } } };
    const a = await candidate(base);
    const same = await candidate({ settings: { "user.name": "b", "ui.theme": "dark" }, project: { name: "B", storage: { path: "x.db" } }, pluginSettings: { p: { max: 1 } } });
    expect(same!.hash).toBe(a!.hash);
    expect((await candidate({ ...base, project: { name: "A", storage: { path: "y.db" } } }))!.hash).not.toBe(a!.hash);
    expect((await candidate({ ...base, pluginSettings: { p: { max: 2 } } }))!.hash).not.toBe(a!.hash);
  });

  it("確認していないローカル設定があると、設定を使わずに UntrustedConfigError にする。確認すると読み込む", async () => {
    await put("loc-studio.project.json", { name: "json", languages: langs });
    await local({ project: { name: "mine", storage: { path: "mine.db" } } });
    const err = await loadProjectConfig(tmp, { trustConfig: () => false }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UntrustedConfigError);
    const candidates = (err as UntrustedConfigError).candidates;
    expect(candidates.map((c) => [c.kind, c.path])).toEqual([["settings", file()]]);
    expect((err as UntrustedConfigError).message).toContain(`プロジェクトのローカル設定 ${file()}`);

    const r = await loadProjectConfig(tmp, { trustConfig: (c) => c.hash === candidates[0]!.hash });
    expect(r.config.name).toBe("mine");
    expect(r.config.storage).toEqual({ path: "mine.db" });
  });

  it("設定ファイルとローカル設定の両方が未確認なら、両方を確認の対象に出す（設定ファイルが先）", async () => {
    await put("loc-studio.project.json", { languages: langs, tree: "t" });
    await local({ settings: { "secrets.a": "x" } });
    const err = await loadProjectConfig(tmp, { trustConfig: () => false }).catch((e: unknown) => e);
    expect((err as UntrustedConfigError).candidates.map((c) => c.path)).toEqual([path.join(tmp, "loc-studio.project.json"), file()]);
  });

  it("確認の要らないローカル設定は、確認のモードでもそのまま使う", async () => {
    await put("loc-studio.project.json", { name: "json", languages: langs });
    await local({ project: { name: "mine" }, settings: { "ui.theme": "dark" } });
    const r = await loadProjectConfig(tmp, { trustConfig: () => false });
    expect(r.config.name).toBe("mine");
    expect(r.local.settings).toEqual({ "ui.theme": "dark" });
  });
});

describe("プロジェクトを開く（サービス層を通さないとき）", () => {
  /** 呼ばれたときの秘密情報と設定の値を返す検証を持つプラグイン。 */
  const probe: Plugin = { name: "probe", settings: [{ key: "max", label: "上限", type: "number", default: 10 }] };

  it("上書きした設定、プラグインの設定の値、警告が、開いたプロジェクトに出る", async () => {
    await put("loc-studio.project.json", { name: "json", languages: langs });
    await local({ project: { name: "mine" }, pluginSettings: { probe: { max: 3 }, missing: { x: 1 } }, extra: 1 });
    const project = await openProject(tmp, { builtins: [probe], env: {} });
    expect(project.config.name).toBe("mine");
    expect(project.configBase).toEqual({ name: "json", languages: langs });
    expect(project.configFromLocal).toEqual(["name"]);
    expect(project.projectLocal.file).toBe(file());
    expect(project.pluginSettings.map((s) => [s.plugin, s.local, s.values])).toEqual([["probe", { max: 3 }, { max: 3 }]]);
    expect(project.warnings).toContain(`プロジェクトのローカル設定 ${file()} の "extra" は使いません。最上位に書けるのは "settings" / "pluginSettings" / "project" です。`);
    expect(project.warnings).toContain(
      `${file()} の pluginSettings の "missing" は使いません。その名前のプラグインは読み込まれていないか、設定（settings）を宣言していません（設定を宣言しているプラグイン: probe）。`,
    );
  });

  it("秘密情報は、個人の設定フォルダ、ローカル設定、環境変数の順に読む（空文字は「ない」として扱う）", async () => {
    await put("loc-studio.project.json", { languages: langs });
    await local({ settings: { "secrets.a": "local-a", "secrets.b": "local-b", "secrets.c": "" } });
    const env = { LOC_STUDIO_SECRET_A: "env-a", LOC_STUDIO_SECRET_B: "env-b", LOC_STUDIO_SECRET_C: "env-c", LOC_STUDIO_SECRET_D: "env-d" };
    const project = await openProject(tmp, { env, localSettings: { "secrets.a": "user-a", "secrets.d": "" } });
    expect(project.host.secrets.get("a")).toBe("user-a");
    expect(project.host.secrets.get("b")).toBe("local-b");
    expect(project.host.secrets.get("c")).toBe("env-c");
    expect(project.host.secrets.get("d")).toBe("env-d");
    expect(project.host.secrets.get("none")).toBeUndefined();
  });

  it("読み直すと、書き換えたローカル設定が反映される", async () => {
    await put("loc-studio.project.json", { name: "json", languages: langs });
    const project = await openProject(tmp, { builtins: [probe], env: {} });
    expect(project.config.name).toBe("json");
    expect(project.host.secrets.get("a")).toBeUndefined();
    await local({ project: { name: "mine" }, settings: { "secrets.a": "x" }, pluginSettings: { probe: { max: 4 } } });
    await project.reload();
    expect(project.config.name).toBe("mine");
    expect(project.host.secrets.get("a")).toBe("x");
    expect(project.pluginSettings[0]!.values).toEqual({ max: 4 });
  });
});
