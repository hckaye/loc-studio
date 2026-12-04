import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { GenerateResult } from "@loc-studio/server";
import { GenerateDialog, overridesFrom, type GenerateRequest } from "@/components/GenerateDialog";
import { makeInfo, mockApi } from "@/test/fixtures";
import { renderWithStudio } from "@/test/render";

/*
 * 生成を確かめる画面: 件数（全体、キャッシュ済み、対象外、実行する）、キャッシュ済みのセルの生成し直し、
 * 生成器が宣言した「この実行だけの設定」。
 */

type Params = NonNullable<GenerateResult["params"]>;
const PARAMS: Params = [
  { key: "runPrompt", label: "プロンプト", description: "この実行だけ、プロンプトを変えます。", type: "string", multiline: true, default: "日本語に訳して。" },
  { key: "runGlossary", label: "単語帳の訳語をプロンプトに渡す", type: "boolean", default: true },
  { key: "runModel", label: "モデル", type: "enum", options: [{ value: "small" }, { value: "large", label: "大きいモデル" }], default: "small" },
  { key: "runTemperature", label: "温度", type: "number", default: 0.2 },
];

/** result は、generate が返す件数など。関数なら、受けた引数から決める。 */
function renderDialog(over: Partial<GenerateRequest> = {}, result: Partial<GenerateResult> | ((p: { force?: boolean }) => Partial<GenerateResult>) = {}) {
  const info = makeInfo();
  const { api } = mockApi(info);
  api.generate.mockImplementation(async (p) => ({ total: 1, cached: 0, toRun: 1, skipped: 0, batchSize: 1, ...(typeof result === "function" ? result(p) : result), ...(p.dryRun ? {} : { jobId: "job-1" }) }));
  const onClose = vi.fn();
  const onStarted = vi.fn();
  const column = info.columns.find((c) => c.id === "back")!;
  const utils = renderWithStudio(<GenerateDialog req={{ column, resourceId: "res.csv", keys: ["KEY_0"], languages: ["en"], scope: "cell", ...over }} onClose={onClose} onStarted={onStarted} />, api, info);
  return { api, onClose, onStarted, unmount: utils.unmount, dialog: screen.getByRole("dialog", { name: "生成: 逆翻訳" }) };
}
const countsOf = async (dialog: HTMLElement) => {
  const table = await within(dialog).findByRole("table", { name: "生成するセルの件数" });
  return [...table.querySelectorAll("tr")].map((tr) => tr.textContent);
};
const startButton = (dialog: HTMLElement) => within(dialog).getByRole("button", { name: /生成$/ }) as HTMLButtonElement;
const lastCall = (api: ReturnType<typeof mockApi>["api"]) => api.generate.mock.calls.at(-1)![0];

afterEach(() => vi.useRealTimers());

describe("生成を確かめる画面: 件数と、生成し直し", () => {
  it("1 つのセルを選んで開くと、キャッシュ済みのセルも生成し直す側で件数を数える。オフにすると、実行しない側で数え直す", async () => {
    const { api, dialog } = renderDialog({}, (p) => ({ cached: 1, toRun: p.force ? 1 : 0 }));
    const force = within(dialog).getByRole("checkbox", { name: "キャッシュ済みのセルも、生成し直す" }) as HTMLInputElement;
    expect(force.checked).toBe(true);
    await waitFor(() => expect(startButton(dialog).textContent).toBe("1 件を生成"));
    expect(lastCall(api)).toEqual({ columnId: "back", scope: "cell", resourceId: "res.csv", keys: ["KEY_0"], languages: ["en"], force: true, dryRun: true });
    expect(await countsOf(dialog)).toEqual(["全体1 件", "キャッシュ済み1 件（生成し直します）", "対象外0 件（生成器が、生成しないとしたセル）", "実行する1 件"]);
    expect(startButton(dialog).disabled).toBe(false);

    fireEvent.click(force);
    await waitFor(() => expect(lastCall(api)).toEqual({ columnId: "back", scope: "cell", resourceId: "res.csv", keys: ["KEY_0"], languages: ["en"], dryRun: true }));
    expect(await countsOf(dialog)).toEqual(["全体1 件", "キャッシュ済み1 件（実行しません）", "対象外0 件（生成器が、生成しないとしたセル）", "実行する0 件"]);
    // 実行するセルがないときは、理由を出して、始められない。
    expect(within(dialog).getByRole("note").textContent).toBe("すべてキャッシュ済みです（同じ入力の結果があります）。生成し直すには、下の「キャッシュ済みのセルも、生成し直す」をオンにします。");
    expect(startButton(dialog).disabled).toBe(true);
  });

  it("生成し直す側で始めると、force を付けて生成を始める", async () => {
    const { api, dialog, onStarted, onClose } = renderDialog();
    await waitFor(() => expect(startButton(dialog).disabled).toBe(false));
    fireEvent.click(startButton(dialog));
    await waitFor(() => expect(onStarted).toHaveBeenCalledWith("job-1"));
    expect(lastCall(api)).toEqual({ columnId: "back", scope: "cell", resourceId: "res.csv", keys: ["KEY_0"], languages: ["en"], force: true, batchSize: 1, dryRun: false });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("範囲を、リソース全体やプロジェクト全体に変えると、生成し直す側をやめる（送る件数を、黙って増やさない）。選択した行で開いたときは、初めからオフ", async () => {
    const { api, dialog } = renderDialog();
    await countsOf(dialog);
    fireEvent.click(within(dialog).getByRole("radio", { name: "このリソース全体" }));
    await waitFor(() => expect(lastCall(api)).toEqual({ columnId: "back", scope: "resource", resourceId: "res.csv", languages: ["en"], dryRun: true }));
    expect((within(dialog).getByRole("checkbox", { name: "キャッシュ済みのセルも、生成し直す" }) as HTMLInputElement).checked).toBe(false);
    // このセルに戻すと、また生成し直す側になる。
    fireEvent.click(within(dialog).getByRole("radio", { name: "このセル" }));
    await waitFor(() => expect(lastCall(api)).toMatchObject({ scope: "cell", force: true }));
  });

  it("選択した行で開いたときは、初めから、キャッシュ済みのセルを実行しない側", async () => {
    const { api, dialog } = renderDialog({ keys: ["KEY_0", "KEY_1"], scope: "selection" });
    await countsOf(dialog);
    expect(lastCall(api)).toEqual({ columnId: "back", scope: "selection", resourceId: "res.csv", keys: ["KEY_0", "KEY_1"], languages: ["en"], dryRun: true });
  });

  it("対象のセルがないときは、対象外の件数と、理由を出す", async () => {
    const { dialog } = renderDialog({}, { total: 0, cached: 0, toRun: 0, skipped: 3 });
    expect(await countsOf(dialog)).toEqual(["全体0 件", "キャッシュ済み0 件（生成し直します）", "対象外3 件（生成器が、生成しないとしたセル）", "実行する0 件"]);
    expect(within(dialog).getByRole("note").textContent).toBe(
      "この範囲に、生成の対象のセルはありません。対象外のセルは、生成器が生成しないとしたセルです（本文が空のセルや、まとめての生成では対象にしないセル）。セルや行を選んで生成すると、対象になるものがあります。",
    );
    expect(startButton(dialog).disabled).toBe(true);
  });
});

describe("生成を確かめる画面: この実行だけの設定", () => {
  it("生成器が宣言した値を、種類に合った入力欄で出す。初めの値は、宣言の default。宣言のない生成器では、出さない", async () => {
    const { dialog, unmount } = renderDialog({}, { params: PARAMS });
    const group = await within(dialog).findByRole("group", { name: "この実行だけの設定" });
    expect((within(group).getByLabelText("プロンプト") as HTMLTextAreaElement).tagName).toBe("TEXTAREA");
    expect((within(group).getByLabelText("プロンプト") as HTMLTextAreaElement).value).toBe("日本語に訳して。");
    expect((within(group).getByLabelText("単語帳の訳語をプロンプトに渡す") as HTMLInputElement).checked).toBe(true);
    expect([...(within(group).getByLabelText("モデル") as HTMLSelectElement).options].map((o) => [o.value, o.textContent])).toEqual([["small", "small"], ["large", "大きいモデル"]]);
    expect((within(group).getByLabelText("モデル") as HTMLSelectElement).value).toBe("small");
    expect((within(group).getByLabelText("温度") as HTMLInputElement).value).toBe("0.2");
    expect(group.textContent).toContain("この実行だけ、プロンプトを変えます。");

    unmount();
    const none = renderDialog();
    await countsOf(none.dialog);
    expect(within(none.dialog).queryByRole("group", { name: "この実行だけの設定" })).toBeNull();
  });

  it("変えた値だけを、overrides に入れて、件数を数え直し、生成を始める。変えていなければ、overrides を送らない", async () => {
    const { api, dialog } = renderDialog({}, { params: PARAMS });
    const group = await within(dialog).findByRole("group", { name: "この実行だけの設定" });
    expect("overrides" in lastCall(api)).toBe(false);
    vi.useFakeTimers();
    fireEvent.change(within(group).getByLabelText("プロンプト"), { target: { value: "くだけた調子で。" } });
    fireEvent.click(within(group).getByLabelText("単語帳の訳語をプロンプトに渡す"));
    fireEvent.change(within(group).getByLabelText("モデル"), { target: { value: "large" } });
    fireEvent.change(within(group).getByLabelText("温度"), { target: { value: "0.8" } });
    // 入力のたびには、数え直さない。数え直すまでは、始められない。
    const before = api.generate.mock.calls.length;
    expect(startButton(dialog).disabled).toBe(true);
    await act(async () => void (await vi.advanceTimersByTimeAsync(300)));
    vi.useRealTimers();
    expect(api.generate.mock.calls.length).toBe(before + 1);
    const overrides = { runPrompt: "くだけた調子で。", runGlossary: false, runModel: "large", runTemperature: 0.8 };
    expect(lastCall(api)).toEqual({ columnId: "back", scope: "cell", resourceId: "res.csv", keys: ["KEY_0"], languages: ["en"], force: true, overrides, dryRun: true });
    expect(within(group).getAllByText("この実行だけ変更")).toHaveLength(4);
    await waitFor(() => expect(startButton(dialog).disabled).toBe(false));
    fireEvent.click(startButton(dialog));
    await waitFor(() => expect(lastCall(api)).toEqual({ columnId: "back", scope: "cell", resourceId: "res.csv", keys: ["KEY_0"], languages: ["en"], force: true, overrides, batchSize: 1, dryRun: false }));
  });

  it("「設定の値に戻す」で、その値を、初めの値に戻す（overrides から外れる）", async () => {
    const { api, dialog } = renderDialog({}, { params: PARAMS });
    const group = await within(dialog).findByRole("group", { name: "この実行だけの設定" });
    fireEvent.change(within(group).getByLabelText("モデル"), { target: { value: "large" } });
    await waitFor(() => expect(lastCall(api).overrides).toEqual({ runModel: "large" }));
    fireEvent.click(within(group).getByRole("button", { name: "モデル を、設定の値に戻す" }));
    expect((within(group).getByLabelText("モデル") as HTMLSelectElement).value).toBe("small");
    await waitFor(() => expect("overrides" in lastCall(api)).toBe(false));
    expect(within(group).queryByText("この実行だけ変更")).toBeNull();
  });

  it("数値の欄に、数値でない文字を入れると、理由を出して、始められない", async () => {
    const { dialog } = renderDialog({}, { params: PARAMS });
    const group = await within(dialog).findByRole("group", { name: "この実行だけの設定" });
    await waitFor(() => expect(startButton(dialog).disabled).toBe(false));
    fireEvent.change(within(group).getByLabelText("温度"), { target: { value: "高め" } });
    expect(within(group).getByRole("alert").textContent).toBe("「温度」は、数値で入力してください。");
    expect(startButton(dialog).disabled).toBe(true);
  });
});

describe("この実行だけの値（overrides）の組み立て", () => {
  it("初めの値から変えた項目だけを、宣言の種類の値にして入れる", () => {
    expect(overridesFrom(PARAMS, {})).toEqual({ overrides: {} });
    expect(overridesFrom(PARAMS, { runPrompt: "日本語に訳して。", runGlossary: true, runModel: "small", runTemperature: "0.2" })).toEqual({ overrides: {} });
    expect(overridesFrom(PARAMS, { runPrompt: "", runGlossary: false, runModel: "large", runTemperature: "1" })).toEqual({ overrides: { runPrompt: "", runGlossary: false, runModel: "large", runTemperature: 1 } });
  });

  it("数値の項目が、空や、数値でない文字なら、理由を返す", () => {
    expect(overridesFrom(PARAMS, { runTemperature: "" })).toEqual({ error: "「温度」は、数値で入力してください。" });
    expect(overridesFrom(PARAMS, { runTemperature: "abc" })).toEqual({ error: "「温度」は、数値で入力してください。" });
  });
});
