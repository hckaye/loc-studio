import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ProjectInfo, SecretInfo } from "@loc-studio/server";
import { SettingsDialog } from "@/components/SettingsDialog";
import { StudioProvider, ToastArea, ToastProvider } from "@/components/context";
import { makeInfo, mockApi } from "@/test/fixtures";
import { renderWithStudio } from "@/test/render";

/*
 * 設定の画面。上の「設定する場所」（この PC / プロジェクト / このプロジェクトだけ）と、左の種類（一般 / 秘密情報 /
 * プロジェクト設定 / プラグインの設定）で、出す内容と、保存の送り先が決まる。
 * サーバー（settings / setLocalSetting / updateProjectSettings / updateProjectLocal）は API のモックで、送った値と表示を確かめる。
 */

type Api = ReturnType<typeof mockApi>["api"];

/** 設定の画面が読む値（サービス層の settings() と同じ形）。over で、テストごとに変える。 */
function settingsOf(info: ProjectInfo, over: Record<string, unknown> = {}) {
  return {
    local: [
      { key: "user.name", value: "tester", source: "local", locked: false },
      { key: "ui.theme", value: "light", source: "app", locked: false },
      { key: "review.forwardOnPost", value: "ask", source: "app", locked: false },
    ],
    localFile: "/home/u/.config/loc-studio/settings.json",
    localScopes: { user: { "user.name": "tester" }, projectLocal: {}, defaults: {}, enforce: {} },
    project: { name: "TestGame", languages: info.languages },
    projectBase: { name: "TestGame", languages: info.languages },
    projectLocal: {},
    projectFromCode: [],
    projectFromLocal: [],
    projectFile: "/tmp/test/loc-studio.project.json",
    projectLocalFile: "/tmp/test/loc-studio.local.json",
    secrets: [],
    available: { columns: [], validators: [] },
    ...over,
  };
}

function open(over: Record<string, unknown> = {}, opts: { info?: ProjectInfo; infrastructure?: boolean; web?: boolean; plugins?: string[] } = {}) {
  const info = opts.info ?? makeInfo();
  const { api } = mockApi(info);
  api.settings.mockResolvedValue(settingsOf(info, over) as never);
  // 設定を宣言しているプラグイン（左の一覧に、プラグインごとのページとして並ぶ）。
  if (opts.plugins) {
    api.pluginSettings.mockResolvedValue(
      opts.plugins.map((plugin) => ({
        plugin,
        layer: "project" as const,
        file: `/tmp/test/loc-studio-plugin-settings/${plugin}.json`,
        problems: [],
        items: [{ key: "limit", label: `${plugin} の上限`, type: "number" as const, default: 10, value: 10, stored: false, overridden: false }],
      })) as never,
    );
  }
  const onThemeChange = vi.fn();
  const dialog = <SettingsDialog onClose={vi.fn()} onThemeChange={onThemeChange} {...(opts.infrastructure === false ? { infrastructure: false } : {})} />;
  if (opts.web) {
    render(
      <ToastProvider>
        <StudioProvider value={{ api, project: "game", info, setInfo: () => {}, mode: "web" }}>{dialog}</StudioProvider>
        <ToastArea />
      </ToastProvider>,
    );
  } else renderWithStudio(dialog, api, info);
  return { api, onThemeChange, info };
}

/** 上の「設定する場所」と、左の種類を選ぶ。 */
async function go(scope: string, category: string) {
  fireEvent.click(await screen.findByRole("tab", { name: scope }));
  fireEvent.click(await screen.findByRole("tab", { name: category }));
}
/** 左の一覧で、種類の下のページ（プロジェクト設定の項目、プラグイン）を開く。 */
async function page(name: string) {
  const item = () => within(screen.getByRole("tablist", { name: "設定カテゴリ" })).getByRole("button", { name });
  fireEvent.click(item());
  await waitFor(() => expect(item().getAttribute("aria-current")).toBe("page"));
}
const tabNames = (label: string) => within(screen.getByRole("tablist", { name: label })).getAllByRole("tab").map((t) => t.textContent);
const selected = (label: string) => within(screen.getByRole("tablist", { name: label })).getAllByRole("tab").find((t) => t.getAttribute("aria-selected") === "true")?.textContent;

describe("設定の画面の並び", () => {
  it("最初は「プロジェクト」の「プロジェクト設定」を出す。場所は 3 つ、種類は、その場所に置けるものだけを出す", async () => {
    open();
    await screen.findByLabelText("プロジェクト名");
    expect(tabNames("適用範囲")).toEqual(["この PC", "プロジェクト", "このプロジェクトのみ"]);
    expect(selected("適用範囲")).toBe("プロジェクト");
    expect(tabNames("設定カテゴリ")).toEqual(["一般", "秘密情報", "プロジェクト設定", "プラグイン設定"]);
    expect(selected("設定カテゴリ")).toBe("プロジェクト設定");
    // チームの設定ファイルの場所と、値の優先順位を出す。
    expect(screen.getByText("/tmp/test/loc-studio.project.json")).toBeTruthy();
    expect(screen.getByText(/「この PC」「このプロジェクトのみ」「プロジェクト」の順で優先されます/)).toBeTruthy();

    // 「この PC」には、プロジェクト設定とプラグイン設定はない。選んでいた種類がなくなるので、先頭の種類（一般）を出す。
    fireEvent.click(screen.getByRole("tab", { name: "この PC" }));
    expect(tabNames("設定カテゴリ")).toEqual(["一般", "秘密情報"]);
    expect(selected("設定カテゴリ")).toBe("一般");
    expect(await screen.findByLabelText("ユーザー名")).toBeTruthy();
    expect(screen.getByText("/home/u/.config/loc-studio/settings.json")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "このプロジェクトのみ" }));
    expect(tabNames("設定カテゴリ")).toEqual(["一般", "秘密情報", "プロジェクト設定", "プラグイン設定"]);
    expect(screen.getByText("/tmp/test/loc-studio.local.json")).toBeTruthy();
  });

  it("左の一覧は、種類の下に、ページを並べる（プロジェクト設定は項目ごと、プラグイン設定はプラグインごと）。開いたページの項目だけを出す", async () => {
    open({}, { plugins: ["alpha", "beta"] });
    await screen.findByLabelText("プロジェクト名");
    const nav = within(screen.getByRole("tablist", { name: "設定カテゴリ" }));
    const current = () => nav.getAllByRole("button").filter((b) => b.getAttribute("aria-current") === "page").map((b) => b.textContent);
    await waitFor(() =>
      expect(nav.getAllByRole("button").map((b) => b.textContent)).toEqual(["プロジェクト名", "言語", "列", "共有 DB", "検証", "CSV / TSV 列マッピング", "プラグインフォルダ", "その他の項目（JSON）", "alpha", "beta"]),
    );
    // 最初は、プロジェクト設定の先頭のページ。ほかのページの欄は、出ていない（1 画面に並べない）。
    expect(current()).toEqual(["プロジェクト名"]);
    expect(screen.queryByLabelText("ja の表示名")).toBeNull();
    expect(screen.queryByLabelText(/^パス/)).toBeNull();
    expect(screen.queryByRole("button", { name: "検証を保存" })).toBeNull();
    await page("言語");
    expect(current()).toEqual(["言語"]);
    expect(screen.getByLabelText("ja の表示名")).toBeTruthy();
    expect(screen.queryByLabelText("プロジェクト名")).toBeNull();
    expect(selected("設定カテゴリ")).toBe("プロジェクト設定");
    // プラグインのページを選ぶと、種類が「プラグイン設定」に移り、そのプラグインの欄だけを出す。
    await page("beta");
    expect(selected("設定カテゴリ")).toBe("プラグイン設定");
    expect(current()).toEqual(["beta"]);
    expect(await screen.findByRole("region", { name: "プラグイン beta の設定" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "プラグイン alpha の設定" })).toBeNull();
    // 種類の「プラグイン設定」を押したときは、覚えているページ（なければ先頭のプラグイン）を出す。
    fireEvent.click(screen.getByRole("tab", { name: "プロジェクト設定" }));
    expect(current()).toEqual(["言語"]);
    // ページの一覧は、ほかの種類を開いているあいだも並んだまま（どれも選んでいない）。
    fireEvent.click(screen.getByRole("tab", { name: "一般" }));
    expect(nav.getAllByRole("button")).toHaveLength(10);
    expect(current()).toEqual([]);
  });

  it("プラグインの設定は、最初は、先頭のプラグインのページを出す", async () => {
    open({}, { plugins: ["alpha", "beta"] });
    await screen.findByLabelText("プロジェクト名");
    fireEvent.click(screen.getByRole("tab", { name: "プラグイン設定" }));
    expect(await screen.findByRole("region", { name: "プラグイン alpha の設定" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "プラグイン beta の設定" })).toBeNull();
    const nav = within(screen.getByRole("tablist", { name: "設定カテゴリ" }));
    expect(nav.getByRole("button", { name: "alpha" }).getAttribute("aria-current")).toBe("page");
  });

  it("Web モードでは、場所は「個人設定」と「プロジェクト」の 2 つ。秘密情報は、画面からは設定できないと伝える", async () => {
    open({ localFile: "", projectFile: "", projectLocalFile: "" }, { web: true });
    await screen.findByLabelText("プロジェクト名");
    expect(tabNames("適用範囲")).toEqual(["個人設定", "プロジェクト"]);
    await go("個人設定", "秘密情報");
    expect(await screen.findByText(/Web モードでは、API キーなどの秘密情報はサーバーの環境変数/)).toBeTruthy();
    expect(screen.queryByLabelText("名前")).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "一般" }));
    await screen.findByLabelText("テーマ");
    expect(screen.queryByLabelText("ユーザー名")).toBeNull();
  });
});

describe("この PC の一般", () => {
  it("固定された項目は変更できず、印が付く。ユーザー名は PC 名に戻せる", async () => {
    const { api } = open({
      local: [
        { key: "user.name", value: "tester", source: "local", locked: false },
        { key: "ui.theme", value: "dark", source: "enforce", locked: true },
        { key: "review.forwardOnPost", value: "ask", source: "app", locked: false },
        { key: "plugins.local.formats", value: "deny", source: "enforce", locked: true },
        { key: "secrets.llm.apiKey", value: "********", source: "local", locked: false },
      ],
    });
    await go("この PC", "一般");
    const theme = (await screen.findByLabelText("テーマ")) as HTMLSelectElement;
    expect(theme.disabled).toBe(true);
    expect((screen.getByLabelText("plugins.local.formats") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getAllByText("プロジェクト設定で固定")).toHaveLength(2);
    expect((screen.getByLabelText("ユーザー名") as HTMLInputElement).disabled).toBe(false);
    // 秘密情報は、「秘密情報」で扱う（一般には出さない）。
    expect(screen.queryByLabelText("secrets.llm.apiKey")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "PC 名に戻す" }));
    await waitFor(() => expect(api.setLocalSetting).toHaveBeenCalledWith({ key: "user.name", value: null }));
  });

  it("loc-studio.local.json から来た値は、出どころを示す。変えると、この PC の設定に書く", async () => {
    const { api } = open({
      local: [
        { key: "user.name", value: "tester", source: "local", locked: false },
        { key: "ui.theme", value: "dark", source: "projectLocal", locked: false },
      ],
    });
    await go("この PC", "一般");
    const theme = (await screen.findByLabelText("テーマ")) as HTMLSelectElement;
    expect([theme.value, theme.disabled]).toEqual(["dark", false]);
    expect(screen.getByText("ローカル上書き（loc-studio.local.json）")).toBeTruthy();
    expect(screen.getByText("この PC の設定")).toBeTruthy();
    fireEvent.change(theme, { target: { value: "light" } });
    await waitFor(() => expect(api.setLocalSetting).toHaveBeenCalledWith({ key: "ui.theme", value: "light" }));
  });

  it("キーを指定して項目を足せる（値は、JSON として読めれば JSON、読めなければ文字）。秘密情報と信頼の記録は、ここからは足せない", async () => {
    const { api } = open();
    await go("この PC", "一般");
    const key = (await screen.findByLabelText("キー")) as HTMLInputElement;
    const value = screen.getByLabelText("値（文字列または JSON）") as HTMLInputElement;
    const add = screen.getByRole("button", { name: "追加" }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    fireEvent.change(key, { target: { value: "secrets.x" } });
    fireEvent.change(value, { target: { value: "v" } });
    expect(add.disabled).toBe(true);
    expect(screen.getByRole("alert").textContent).toBe("秘密情報は「秘密情報」から設定してください。");
    fireEvent.change(key, { target: { value: "plugins.trust" } });
    expect(add.disabled).toBe(true);
    fireEvent.change(key, { target: { value: "my.limit" } });
    fireEvent.change(value, { target: { value: "12" } });
    fireEvent.click(add);
    await waitFor(() => expect(api.setLocalSetting).toHaveBeenCalledWith({ key: "my.limit", value: 12 }));
  });
});

describe("このプロジェクトだけの一般", () => {
  const LOCAL = {
    local: [
      { key: "user.name", value: "tester", source: "local", locked: false },
      { key: "ui.theme", value: "dark", source: "projectLocal", locked: false },
      { key: "review.forwardOnPost", value: "ask", source: "app", locked: false },
      { key: "my.note", value: { a: 1 }, source: "projectLocal", locked: false },
    ],
    localScopes: { user: { "user.name": "tester" }, projectLocal: { "ui.theme": "dark", "my.note": { a: 1 }, "secrets.llm.apiKey": "********" }, defaults: {}, enforce: {} },
  };

  it("loc-studio.local.json に書いてある値だけを欄に出し、いま使われる値と出どころを添える", async () => {
    open(LOCAL);
    await go("このプロジェクトのみ", "一般");
    const theme = (await screen.findByLabelText("テーマ")) as HTMLSelectElement;
    expect(theme.value).toBe("dark");
    expect([...theme.options].map((o) => o.textContent)).toEqual(["（未設定）", "ライト", "ダーク", "OS に合わせる"]);
    // ユーザー名は、このファイルには書いていない（この PC の値が使われている）。
    expect((screen.getByLabelText("ユーザー名") as HTMLInputElement).value).toBe("");
    expect(screen.getByText("適用中: tester（この PC の設定）")).toBeTruthy();
    expect(screen.getByText("適用中: dark（ローカル上書き（loc-studio.local.json））")).toBeTruthy();
    // 専用の欄のない項目は、キーの名前で出す。秘密情報は出さない。
    expect((screen.getByLabelText("my.note") as HTMLTextAreaElement).value).toBe(JSON.stringify({ a: 1 }, null, 2));
    expect(screen.queryByLabelText("secrets.llm.apiKey")).toBeNull();
  });

  it("変えた値は loc-studio.local.json に書き、「（未設定）」と「削除」は、その値を消す", async () => {
    const { api, onThemeChange } = open(LOCAL);
    await go("このプロジェクトのみ", "一般");
    const theme = (await screen.findByLabelText("テーマ")) as HTMLSelectElement;
    fireEvent.change(theme, { target: { value: "system" } });
    await waitFor(() => expect(api.updateProjectLocal).toHaveBeenLastCalledWith({ settings: { "ui.theme": "system" } }));
    await waitFor(() => expect(onThemeChange).toHaveBeenCalled());
    await waitFor(() => expect((screen.getByLabelText("テーマ") as HTMLSelectElement).disabled).toBe(false));
    fireEvent.change(screen.getByLabelText("テーマ"), { target: { value: "" } });
    await waitFor(() => expect(api.updateProjectLocal).toHaveBeenLastCalledWith({ settings: { "ui.theme": null } }));

    await waitFor(() => expect((screen.getByLabelText("ユーザー名") as HTMLInputElement).disabled).toBe(false));
    fireEvent.change(screen.getByLabelText("ユーザー名"), { target: { value: "alice" } });
    fireEvent.click(screen.getByRole("button", { name: "ユーザー名 を保存" }));
    await waitFor(() => expect(api.updateProjectLocal).toHaveBeenLastCalledWith({ settings: { "user.name": "alice" } }));
    await waitFor(() => expect((screen.getByRole("button", { name: "my.note を削除" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "my.note を削除" }));
    await waitFor(() => expect(api.updateProjectLocal).toHaveBeenLastCalledWith({ settings: { "my.note": null } }));
    // チームの設定ファイルと、この PC の設定には書かない。
    expect(api.updateProjectSettings).not.toHaveBeenCalled();
    expect(api.setLocalSetting).not.toHaveBeenCalled();
  });
});

describe("プロジェクトの一般（既定値と固定）", () => {
  const PROJECT = {
    projectBase: { name: "TestGame", languages: makeInfo().languages, localSettings: { defaults: { "ui.theme": "light" }, enforce: { "plugins.local.formats": "deny" }, note: "欄のない項目" } },
  };

  it("設定ファイルの localSettings の既定値と固定を出す。固定している項目には、チェックが付く", async () => {
    open(PROJECT);
    await go("プロジェクト", "一般");
    expect(((await screen.findByLabelText("テーマ")) as HTMLSelectElement).value).toBe("light");
    expect((screen.getByLabelText("テーマ を固定") as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText("plugins.local.formats") as HTMLInputElement).value).toBe("deny");
    expect((screen.getByLabelText("plugins.local.formats を固定") as HTMLInputElement).checked).toBe(true);
    // 値のない項目は、固定できない。
    expect((screen.getByLabelText("レビュー投稿の自動転載 を固定") as HTMLInputElement).disabled).toBe(true);
  });

  it("既定値を変えると、localSettings をまるごと書く（固定と、欄のない項目は残す）。「固定」で、既定値から固定に移す", async () => {
    const { api } = open(PROJECT);
    await go("プロジェクト", "一般");
    fireEvent.change(await screen.findByLabelText("レビュー投稿の自動転載"), { target: { value: "never" } });
    await waitFor(() =>
      expect(api.updateProjectSettings).toHaveBeenLastCalledWith({
        patch: { localSettings: { defaults: { "ui.theme": "light", "review.forwardOnPost": "never" }, enforce: { "plugins.local.formats": "deny" }, note: "欄のない項目" } },
      }),
    );
    await waitFor(() => expect((screen.getByLabelText("テーマ を固定") as HTMLInputElement).disabled).toBe(false));
    fireEvent.click(screen.getByLabelText("テーマ を固定"));
    await waitFor(() =>
      expect(api.updateProjectSettings).toHaveBeenLastCalledWith({
        patch: { localSettings: { enforce: { "plugins.local.formats": "deny", "ui.theme": "light" }, note: "欄のない項目" } },
      }),
    );
    // 固定を外すと、既定値に戻す。
    await waitFor(() => expect((screen.getByLabelText("plugins.local.formats を固定") as HTMLInputElement).disabled).toBe(false));
    fireEvent.click(screen.getByLabelText("plugins.local.formats を固定"));
    await waitFor(() =>
      expect(api.updateProjectSettings).toHaveBeenLastCalledWith({
        patch: { localSettings: { defaults: { "ui.theme": "light", "plugins.local.formats": "deny" }, note: "欄のない項目" } },
      }),
    );
    expect(api.updateProjectLocal).not.toHaveBeenCalled();
  });

  it("キーを指定して、固定する項目を足せる。値をすべて消すと、localSettings を設定ファイルから消す", async () => {
    const { api } = open({ projectBase: { languages: makeInfo().languages, localSettings: { defaults: { "ui.theme": "light" } } } });
    await go("プロジェクト", "一般");
    fireEvent.change(await screen.findByLabelText("キー"), { target: { value: "plugins.local" } });
    fireEvent.change(screen.getByLabelText("値（文字列または JSON）"), { target: { value: "deny" } });
    fireEvent.click(screen.getByLabelText("追加する項目を固定"));
    fireEvent.click(screen.getByRole("button", { name: "追加" }));
    await waitFor(() => expect(api.updateProjectSettings).toHaveBeenLastCalledWith({ patch: { localSettings: { defaults: { "ui.theme": "light" }, enforce: { "plugins.local": "deny" } } } }));
    await waitFor(() => expect((screen.getByLabelText("テーマ") as HTMLSelectElement).disabled).toBe(false));
    fireEvent.change(screen.getByLabelText("テーマ"), { target: { value: "" } });
    await waitFor(() => expect(api.updateProjectSettings).toHaveBeenLastCalledWith({ patch: { localSettings: null } }));
  });

  it("管理者でない人と、コードの設定にあるときは、変えられない（理由を出す）", async () => {
    open(PROJECT, { info: makeInfo({ permissions: { role: "translator", can: { edit: true, review: false, run: false, structure: false, manage: false } } }) });
    await go("プロジェクト", "一般");
    const theme = (await screen.findByLabelText("テーマ")) as HTMLSelectElement;
    expect([theme.disabled, theme.title]).toEqual([true, "プロジェクト管理者のみ変更できます"]);
    expect((screen.getByRole("button", { name: "追加" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("秘密情報", () => {
  const SECRETS: SecretInfo[] = [
    { name: "llm.apiKey", label: "LLM の API キー", description: "機械翻訳の要求に付けます。", plugin: "@loc-studio/plugin-llm", user: false, projectLocal: true, env: true, source: "projectLocal" },
    { name: "tracker.token", user: true, projectLocal: false, env: false, source: "user" },
    { name: "unset.key", label: "まだないキー", plugin: "tracker", user: false, projectLocal: false, env: false },
  ];
  const row = (name: string) => within(screen.getByRole("region", { name: `秘密情報 ${name}` }));

  it("この PC: 名前、説明、置いてある場所、使われる出どころを出す。値は出さず、入力した値を、この PC の設定に書く", async () => {
    const { api } = open({ secrets: SECRETS });
    await go("この PC", "秘密情報");
    await screen.findByRole("region", { name: "秘密情報 llm.apiKey" });
    const llm = row("llm.apiKey");
    expect(llm.getByText("LLM の API キー")).toBeTruthy();
    expect(llm.getByText("機械翻訳の要求に付けます。")).toBeTruthy();
    expect(llm.getByText("@loc-studio/plugin-llm")).toBeTruthy();
    expect(llm.getByText("設定済み: このプロジェクトのみ、環境変数 ／ 適用元: このプロジェクトのみ")).toBeTruthy();
    expect(row("unset.key").getByText("未設定")).toBeTruthy();
    // この PC には、まだ値がない。入力欄は、入力した文字を見せない。
    const input = llm.getByLabelText("LLM の API キー の値") as HTMLInputElement;
    expect([input.type, input.value, input.placeholder]).toEqual(["password", "", "未設定"]);
    expect(llm.queryByRole("button", { name: "LLM の API キー を削除" })).toBeNull();
    const save = llm.getByRole("button", { name: "LLM の API キー を保存" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(input, { target: { value: "sk-new" } });
    fireEvent.click(save);
    await waitFor(() => expect(api.setLocalSetting).toHaveBeenCalledWith({ key: "secrets.llm.apiKey", value: "sk-new" }));
    // 保存したら、入力欄を空に戻す（値を画面に残さない）。
    await waitFor(() => expect((row("llm.apiKey").getByLabelText("LLM の API キー の値") as HTMLInputElement).value).toBe(""));
    expect(api.updateProjectLocal).not.toHaveBeenCalled();
  });

  it("この PC: 値のある秘密情報は、「設定済み」と出し、この場所から消せる", async () => {
    const { api } = open({ secrets: SECRETS });
    await go("この PC", "秘密情報");
    await screen.findByRole("region", { name: "秘密情報 tracker.token" });
    const token = row("tracker.token");
    const input = token.getByLabelText("tracker.token の新しい値") as HTMLInputElement;
    expect([input.value, input.placeholder]).toEqual(["", "設定済み（変更する場合のみ入力）"]);
    fireEvent.click(token.getByRole("button", { name: "tracker.token を削除" }));
    await waitFor(() => expect(api.setLocalSetting).toHaveBeenCalledWith({ key: "secrets.tracker.token", value: null }));
  });

  it("このプロジェクトのみ: 入力した値を loc-studio.local.json に書き、消すと、そこから消す", async () => {
    const { api } = open({ secrets: SECRETS });
    await go("このプロジェクトのみ", "秘密情報");
    await screen.findByRole("region", { name: "秘密情報 llm.apiKey" });
    // このファイルに値がある llm.apiKey は「設定済み」、ない tracker.token は「未設定」。
    expect((row("llm.apiKey").getByLabelText("LLM の API キー の新しい値") as HTMLInputElement).placeholder).toContain("設定済み");
    const token = row("tracker.token").getByLabelText("tracker.token の値") as HTMLInputElement;
    fireEvent.change(token, { target: { value: "tok-1" } });
    fireEvent.click(row("tracker.token").getByRole("button", { name: "tracker.token を保存" }));
    await waitFor(() => expect(api.updateProjectLocal).toHaveBeenLastCalledWith({ settings: { "secrets.tracker.token": "tok-1" } }));
    await waitFor(() => expect((row("llm.apiKey").getByRole("button", { name: "LLM の API キー を削除" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(row("llm.apiKey").getByRole("button", { name: "LLM の API キー を削除" }));
    await waitFor(() => expect(api.updateProjectLocal).toHaveBeenLastCalledWith({ settings: { "secrets.llm.apiKey": null } }));
    expect(api.setLocalSetting).not.toHaveBeenCalled();
  });

  it("一覧にない名前の秘密情報を、名前を指定して足せる", async () => {
    const { api } = open({ secrets: [] });
    await go("このプロジェクトのみ", "秘密情報");
    const add = (await screen.findByRole("button", { name: "追加" })) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("名前"), { target: { value: " custom.key " } });
    expect(add.disabled).toBe(true);
    const value = screen.getByLabelText("値") as HTMLInputElement;
    expect(value.type).toBe("password");
    fireEvent.change(value, { target: { value: "v-1" } });
    fireEvent.click(add);
    await waitFor(() => expect(api.updateProjectLocal).toHaveBeenCalledWith({ settings: { "secrets.custom.key": "v-1" } }));
    await waitFor(() => expect((screen.getByLabelText("値") as HTMLInputElement).value).toBe(""));
  });

  it("プロジェクト: チームの設定ファイルには置けないと伝え、入力欄を出さない（使う秘密情報と、置いてある場所は見られる）", async () => {
    open({ secrets: SECRETS });
    await go("プロジェクト", "秘密情報");
    expect(await screen.findByText(/API キーなどの秘密情報はチーム共有の設定ファイルには保存できません/)).toBeTruthy();
    expect(row("llm.apiKey").getByText(/設定済み: このプロジェクトのみ、環境変数/)).toBeTruthy();
    expect(screen.queryByLabelText("LLM の API キー の値")).toBeNull();
    expect(screen.queryByLabelText("名前")).toBeNull();
  });
});

describe("プロジェクトのプロジェクト設定", () => {
  it("コードの設定にある項目は読み取り専用、ほかは updateProjectSettings で書く", async () => {
    const info = makeInfo();
    const { api } = open({ project: { name: "TestGame", languages: info.languages, storage: { driver: "sqlite" } }, projectBase: { name: "TestGame", languages: info.languages, storage: { driver: "sqlite" } }, projectFromCode: ["validators", "storage"] });
    await screen.findByLabelText("プロジェクト名");
    await page("共有 DB");
    expect((screen.getByLabelText(/^パス/) as HTMLInputElement).disabled).toBe(true); // storage はコードの設定
    expect(screen.getAllByText("コード設定")).toHaveLength(1);
    await page("検証");
    expect(screen.getAllByText("コード設定")).toHaveLength(1);
    await page("プロジェクト名");
    expect(screen.queryByText("コード設定")).toBeNull();
    const name = screen.getByLabelText("プロジェクト名") as HTMLInputElement;
    fireEvent.change(name, { target: { value: "NewName" } });
    fireEvent.click(screen.getAllByRole("button", { name: "保存" })[0]!);
    await waitFor(() => expect(api.updateProjectSettings).toHaveBeenCalledWith({ patch: { name: "NewName" } }));
  });

  it("基盤の設定を見られない利用者（Web モードの管理者でない人）には、保存先とプラグインフォルダの欄、管理者だけの JSON の項目を出さない", async () => {
    open({ localFile: "", projectFile: "", projectLocalFile: "" }, { info: makeInfo({ storage: { path: "", shared: false } }), infrastructure: false, web: true });
    await screen.findByLabelText("プロジェクト名");
    // 左の一覧に、管理者だけのページ（CSV / TSV 列マッピング、プラグインフォルダ）は出さない。
    expect(within(screen.getByRole("tablist", { name: "設定カテゴリ" })).getAllByRole("button").map((b) => b.textContent)).toEqual(["プロジェクト名", "言語", "列", "共有 DB", "検証", "その他の項目（JSON）"]);
    await page("共有 DB");
    expect(screen.queryByLabelText(/^パス/)).toBeNull();
    expect(screen.queryByLabelText("共有方式")).toBeNull();
    expect(screen.queryByLabelText(/プロジェクトルートからの相対パス/)).toBeNull();
    expect(screen.getByText(/サーバー管理者のみ閲覧・変更できます/)).toBeTruthy();
    // JSON で編集できるのは、manage の役割が変えられる項目だけ。
    await page("その他の項目（JSON）");
    expect(screen.queryByLabelText("生成器（generators）の JSON")).toBeNull();
    expect(screen.queryByLabelText("役割（roles）の JSON")).toBeNull();
    expect(screen.getByLabelText("表とツリーの進捗（grid）の JSON")).toBeTruthy();
    expect(screen.getByLabelText("本文編集画面（editor）の JSON")).toBeTruthy();
  });

  it("保存したら確認が必要になった（設定ファイルがアプリの外でも変わっていた）ときは、その旨を知らせる", async () => {
    const { api } = open();
    const name = (await screen.findByLabelText("プロジェクト名")) as HTMLInputElement;
    api.updateProjectSettings.mockResolvedValueOnce(makeInfo({ restricted: true }));
    fireEvent.change(name, { target: { value: "NewName" } });
    fireEvent.click(screen.getAllByRole("button", { name: "保存" })[0]!);
    expect(await screen.findByText(/内容の再確認が必要です/)).toBeTruthy();
  });

  it("この PC で上書きしている項目は、チームの設定ファイルの値を出して編集でき、「ローカル上書き中」の印が付く", async () => {
    const info = makeInfo();
    const { api } = open({
      project: { name: "Mine", languages: info.languages },
      projectBase: { name: "TestGame", languages: info.languages },
      projectLocal: { name: "Mine" },
      projectFromLocal: ["name"],
    });
    const name = (await screen.findByLabelText("プロジェクト名")) as HTMLInputElement;
    expect([name.value, name.disabled]).toEqual(["TestGame", false]);
    const marks = screen.getAllByText("ローカル上書き中");
    expect(marks).toHaveLength(1);
    expect(marks[0]!.getAttribute("title")).toContain("この PC では上書きを解除するまで反映されません");
    fireEvent.change(name, { target: { value: "Team2" } });
    fireEvent.click(screen.getAllByRole("button", { name: "保存" })[0]!);
    await waitFor(() => expect(api.updateProjectSettings).toHaveBeenCalledWith({ patch: { name: "Team2" } }));
    expect(api.updateProjectLocal).not.toHaveBeenCalled();
  });

  it("専用の欄のない項目は、JSON のまま編集できる（保存、JSON の誤り、項目を消す）", async () => {
    const info = makeInfo();
    const { api } = open({ projectBase: { name: "TestGame", languages: info.languages, grid: { pinCommon: true } } });
    await screen.findByLabelText("プロジェクト名");
    await page("その他の項目（JSON）");
    const generators = screen.getByLabelText("生成器（generators）の JSON") as HTMLTextAreaElement;
    expect(generators.value).toBe("");
    const section = within(generators.closest("details")!);
    expect(section.getByText("（未設定）")).toBeTruthy();
    const save = section.getByRole("button", { name: "保存" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(generators, { target: { value: "{ mt: " } });
    fireEvent.click(save);
    expect(section.getByRole("alert").textContent).toBe("JSON の形式が正しくありません。");
    expect(api.updateProjectSettings).not.toHaveBeenCalled();
    fireEvent.change(generators, { target: { value: '{ "mt": { "use": "llm.translate", "options": { "model": "m" } } }' } });
    fireEvent.click(save);
    await waitFor(() => expect(api.updateProjectSettings).toHaveBeenLastCalledWith({ patch: { generators: { mt: { use: "llm.translate", options: { model: "m" } } } } }));
    // 値のない項目には、消すボタンを出さない。値のある項目は、消せる。
    expect(section.queryByRole("button", { name: "generators を削除" })).toBeNull();
    const grid = screen.getByLabelText("表とツリーの進捗（grid）の JSON") as HTMLTextAreaElement;
    expect(grid.value).toBe(JSON.stringify({ pinCommon: true }, null, 2));
    await waitFor(() => expect((screen.getByRole("button", { name: "grid を削除" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "grid を削除" }));
    await waitFor(() => expect(api.updateProjectSettings).toHaveBeenLastCalledWith({ patch: { grid: null } }));
  });
});

describe("このプロジェクトのみのプロジェクト設定", () => {
  const info = makeInfo();
  const OVER = {
    project: { name: "Mine", languages: info.languages, grid: { pinCommon: false } },
    projectBase: { name: "TestGame", languages: info.languages, hooks: ["team.hook"], grid: { pinCommon: true } },
    projectLocal: { name: "Mine", hooks: null, grid: { pinCommon: false } },
    projectFromLocal: ["name", "hooks", "grid"],
  };

  it("いま使われている値（上書きを重ねた値）を出し、上書きしている項目に印と「上書きを解除」を出す", async () => {
    open(OVER);
    await go("このプロジェクトのみ", "プロジェクト設定");
    const name = (await screen.findByLabelText("プロジェクト名")) as HTMLInputElement;
    expect([name.value, name.disabled]).toEqual(["Mine", false]);
    expect(screen.getAllByText("ローカル上書き中")).toHaveLength(1);
    // 上書きしていない項目には、プロジェクトの値だと添える。
    await page("言語");
    expect(screen.queryByText("ローカル上書き中")).toBeNull();
    expect(screen.getAllByText("プロジェクト設定を継承中（保存するとローカル上書きになります）")).toHaveLength(1);
    // null で上書きした項目は、省略したことにしていると出す。
    await page("その他の項目（JSON）");
    expect(screen.getAllByText("ローカル上書き中")).toHaveLength(2);
    const hooks = within((screen.getByLabelText("フック（hooks）の JSON") as HTMLTextAreaElement).closest("details")!);
    expect(hooks.getByText("（ローカルで未設定扱い）")).toBeTruthy();
    expect((screen.getByLabelText("表とツリーの進捗（grid）の JSON") as HTMLTextAreaElement).value).toBe(JSON.stringify({ pinCommon: false }, null, 2));
  });

  it("保存は、その項目を loc-studio.local.json で上書きする。「上書きを解除」は、その項目を消す。チームの設定ファイルには書かない", async () => {
    const { api } = open(OVER);
    await go("このプロジェクトのみ", "プロジェクト設定");
    const name = (await screen.findByLabelText("プロジェクト名")) as HTMLInputElement;
    fireEvent.change(name, { target: { value: "Mine2" } });
    fireEvent.click(screen.getAllByRole("button", { name: "保存" })[0]!);
    await waitFor(() => expect(api.updateProjectLocal).toHaveBeenLastCalledWith({ project: { name: "Mine2" } }));
    await waitFor(() => expect((screen.getByRole("button", { name: "name の上書きを解除" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "name の上書きを解除" }));
    await waitFor(() => expect(api.updateProjectLocal).toHaveBeenLastCalledWith({ projectRemove: ["name"] }));
    // このテストのモックは、保存したあとも同じ設定を返すので、欄に、保存していない変更が残る。欄を戻してから、ページを移る
    // （保存していない変更があると、移る前に確かめるため）。
    fireEvent.change(screen.getByLabelText("プロジェクト名"), { target: { value: "Mine" } });
    await page("その他の項目（JSON）");
    // 「ローカルで未設定にする」は、null で上書きする。
    await waitFor(() => expect((screen.getByRole("button", { name: "grid をローカルで未設定にする" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "grid をローカルで未設定にする" }));
    await waitFor(() => expect(api.updateProjectLocal).toHaveBeenLastCalledWith({ project: { grid: null } }));
    expect(api.updateProjectSettings).not.toHaveBeenCalled();
  });

  it("上書きを解除して設定を読み直すと、欄は読み直した値になり、未保存の変更としては扱わない", async () => {
    const { api } = open(OVER);
    await go("このプロジェクトのみ", "プロジェクト設定");
    const name = (await screen.findByLabelText("プロジェクト名")) as HTMLInputElement;
    expect(name.value).toBe("Mine");
    api.settings.mockResolvedValue(settingsOf(info, { ...OVER, project: { ...OVER.project, name: "TestGame" }, projectLocal: { hooks: null, grid: { pinCommon: false } }, projectFromLocal: ["hooks", "grid"] }) as never);
    fireEvent.click(screen.getByRole("button", { name: "name の上書きを解除" }));
    await waitFor(() => expect((screen.getByLabelText("プロジェクト名") as HTMLInputElement).value).toBe("TestGame"));
    fireEvent.click(screen.getByRole("tab", { name: "秘密情報" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await waitFor(() => expect(screen.getByRole("tab", { name: "秘密情報" }).getAttribute("aria-selected")).toBe("true"));
  });

  it("コードの設定にある項目も、この PC だけなら上書きできる", async () => {
    const { api } = open({ ...OVER, projectFromCode: ["name"] });
    await go("このプロジェクトのみ", "プロジェクト設定");
    const name = (await screen.findByLabelText("プロジェクト名")) as HTMLInputElement;
    expect(name.disabled).toBe(false);
    expect(screen.queryByText("コード設定")).toBeNull();
    fireEvent.change(name, { target: { value: "Mine3" } });
    fireEvent.click(screen.getAllByRole("button", { name: "保存" })[0]!);
    await waitFor(() => expect(api.updateProjectLocal).toHaveBeenLastCalledWith({ project: { name: "Mine3" } }));
  });
});

describe("未保存の変更の確認", () => {
  /** onClose を受け取れる形で開く。 */
  function openWithClose() {
    const info = makeInfo();
    const { api } = mockApi(info);
    api.settings.mockResolvedValue(settingsOf(info) as never);
    const onClose = vi.fn();
    renderWithStudio(<SettingsDialog onClose={onClose} onThemeChange={vi.fn()} />, api, info);
    return { api, onClose };
  }
  /** 言語のページの、日本語の表示名の欄（まだ開いていなければ、言語のページを開く）。 */
  const languageLabel = async () => {
    if (!screen.queryByRole("textbox", { name: "ja の表示名" })) await page("言語");
    return (await screen.findByRole("textbox", { name: "ja の表示名" })) as HTMLInputElement;
  };
  const closeButton = () => within(screen.getByRole("dialog", { name: "設定" })).getByRole("button", { name: "閉じる" });

  it("変更がなければ、確かめずに閉じる", async () => {
    const { onClose } = openWithClose();
    await languageLabel();
    fireEvent.click(closeButton());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("保存していない変更があれば、閉じる前に欄の名前を添えて確かめる。「編集に戻る」で編集を残し、「破棄して閉じる」で閉じる", async () => {
    const { api, onClose } = openWithClose();
    fireEvent.change(await languageLabel(), { target: { value: "日本語（原文）" } });
    fireEvent.click(closeButton());
    expect(onClose).not.toHaveBeenCalled();
    const bar = screen.getByRole("alertdialog", { name: "未保存の変更の確認" });
    expect(bar.textContent).toContain("未保存の変更があります（言語）。破棄して閉じますか？");
    fireEvent.click(within(bar).getByRole("button", { name: "編集に戻る" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect((await languageLabel()).value).toBe("日本語（原文）");
    // Esc でも同じに確かめる。
    fireEvent.keyDown(await languageLabel(), { key: "Escape" });
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "未保存の変更の確認" })).getByRole("button", { name: "破棄して閉じる" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(api.updateProjectSettings).not.toHaveBeenCalled();
  });

  it("保存していない変更があるまま、適用範囲やカテゴリを移るときも確かめる。「破棄して移動」で移る", async () => {
    openWithClose();
    fireEvent.change(await languageLabel(), { target: { value: "日本語（原文）" } });
    // 同じ種類の、ほかのページに移るときも確かめる（ページを移ると、欄が作り直されるため）。
    const nav = within(screen.getByRole("tablist", { name: "設定カテゴリ" }));
    fireEvent.click(nav.getByRole("button", { name: "列" }));
    expect(screen.getByRole("alertdialog", { name: "未保存の変更の確認" }).textContent).toContain("未保存の変更があります（言語）。破棄して移動しますか？");
    expect(nav.getByRole("button", { name: "言語" }).getAttribute("aria-current")).toBe("page");
    fireEvent.click(within(screen.getByRole("alertdialog", { name: "未保存の変更の確認" })).getByRole("button", { name: "編集に戻る" }));
    expect((await languageLabel()).value).toBe("日本語（原文）");
    fireEvent.click(screen.getByRole("tab", { name: "この PC" }));
    const bar = screen.getByRole("alertdialog", { name: "未保存の変更の確認" });
    expect(bar.textContent).toContain("破棄して移動しますか？");
    // まだ移っていない。
    expect(screen.getByRole("tab", { name: "プロジェクト" }).getAttribute("aria-selected")).toBe("true");
    fireEvent.click(within(bar).getByRole("button", { name: "破棄して移動" }));
    await waitFor(() => expect(screen.getByRole("tab", { name: "この PC" }).getAttribute("aria-selected")).toBe("true"));
    // 移った先には変更がないので、閉じるときには確かめない。
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("保存すると、確かめずに閉じられる", async () => {
    const { api, onClose } = openWithClose();
    api.updateProjectSettings.mockResolvedValue(makeInfo());
    fireEvent.change(await languageLabel(), { target: { value: "日本語（原文）" } });
    api.settings.mockResolvedValue(
      settingsOf(makeInfo(), {
        project: { name: "TestGame", languages: makeInfo().languages.map((l) => (l.id === "ja" ? { ...l, label: "日本語（原文）" } : l)) },
        projectBase: { name: "TestGame", languages: makeInfo().languages.map((l) => (l.id === "ja" ? { ...l, label: "日本語（原文）" } : l)) },
      }) as never,
    );
    fireEvent.click(screen.getByRole("button", { name: "言語を保存" }));
    await waitFor(() => expect(api.updateProjectSettings).toHaveBeenCalled());
    await waitFor(() => expect((screen.getByRole("textbox", { name: "ja の表示名" }) as HTMLInputElement).value).toBe("日本語（原文）"));
    fireEvent.click(closeButton());
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
