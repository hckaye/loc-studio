import { describe, expect, it } from "vitest";
import { evalCalc, formatCalcValue, parseCalc, parseSummaryCalcs, quoteCalcName, resolveCalcName } from "./summary-calc.js";
import type { CalcScope } from "./summary-calc.js";

/** 式を、名前ごとの値で計算する（範囲ごとに値を変えられる）。 */
function calc(expr: string, values: Record<string, number>, scoped: Partial<Record<CalcScope, Record<string, number>>> = {}): number | null {
  const parsed = parseCalc(expr);
  if ("problem" in parsed) throw new Error(parsed.problem);
  return evalCalc(parsed.node, (name, scope) => scoped[scope]?.[name] ?? values[name] ?? null);
}

const problem = (expr: string): string => {
  const parsed = parseCalc(expr);
  return "problem" in parsed ? parsed.problem : "（誤りなし）";
};

describe("集計の計算式", () => {
  it("四則演算は、かけ算と割り算を先に計算し、かっこの中を先に計算する", () => {
    expect(calc("1 + 2 * 3", {})).toBe(7);
    expect(calc("(1 + 2) * 3", {})).toBe(9);
    expect(calc("10 - 4 - 3", {})).toBe(3);
    expect(calc("12 / 4 / 3", {})).toBe(1);
    expect(calc("-2 * 3 + 0.5", {})).toBe(-5.5);
    expect(calc("2 * -(1 + 2)", {})).toBe(-6);
    expect(calc("6 ÷ 3 × 4", {})).toBe(8);
  });

  it("列の名前は、そのままか、引用符で囲んで書く。空白や記号を含む名前は、引用符で囲めば使える", () => {
    expect(calc("翻訳済み / rows", { 翻訳済み: 3, rows: 12 })).toBe(0.25);
    expect(calc('"レビュー 待ち" + "A-B" + "(仮)"', { "レビュー 待ち": 1, "A-B": 2, "(仮)": 4 })).toBe(7);
    expect(calc('"引用符 \\" と \\\\"', { '引用符 " と \\': 5 })).toBe(5);
    // 数字で始まっても、数でなければ名前。
    expect(calc("1回目 + 1", { "1回目": 2 })).toBe(3);
    // 引用符で囲んだ数は、名前。
    expect(calc('"100" + 1', { "100": 2 })).toBe(3);
  });

  it("0 で割った結果と、値のない列を使った結果は、値なしになる", () => {
    expect(calc("a / b", { a: 1, b: 0 })).toBeNull();
    expect(calc("1 + a / b", { a: 1, b: 0 })).toBeNull();
    expect(calc("-(a / b)", { a: 1, b: 0 })).toBeNull();
    expect(calc("nope + 1", {})).toBeNull();
    expect(calc("0 / 5", {})).toBe(0);
  });

  it("total( ) は合計の行の値、subtotal( ) は小計の値で計算する。広い範囲の中の狭い範囲は、広いほうのまま", () => {
    const scoped = { row: { x: 2 }, subtotal: { x: 10 }, total: { x: 40 } };
    expect(calc("x / subtotal(x)", {}, scoped)).toBe(0.2);
    expect(calc("x / total(x)", {}, scoped)).toBe(0.05);
    expect(calc("subtotal(x) / total(x)", {}, scoped)).toBe(0.25);
    expect(calc("total(subtotal(x) + x)", {}, scoped)).toBe(80);
    expect(calc("subtotal(total(x))", {}, scoped)).toBe(40);
    expect(calc("TOTAL(x)", {}, scoped)).toBe(40);
    // 引用符で囲んだ total は、関数ではなく列の名前。
    expect(calc('"total" + 1', { total: 2 })).toBe(3);
  });

  it("誤った式は、どこが誤りかを返す", () => {
    expect(problem("")).toBe("計算式が空です。");
    expect(problem("   ")).toBe("計算式が空です。");
    expect(problem("rows /")).toBe("式が途中で終わっています。数か、列の名前を続けてください。");
    expect(problem("rows 2")).toBe('6 文字目: 2 の前に、演算子（+ - * /）が必要です。');
    expect(problem("(rows + 1")).toBe('式の終わり: 1 文字目の "(" を閉じる ")" がありません。');
    expect(problem("rows + )")).toBe('8 文字目: ")" の位置には、数か、列の名前を書いてください。');
    expect(problem("total(rows")).toBe('式の終わり: total( を閉じる ")" がありません。');
    expect(problem("sum(rows)")).toBe('1 文字目: "sum" は関数ではありません（使える関数: total, subtotal）。');
    // 引用符で囲んだ名前は、関数にならない（列の名前のあとに、かっこが続いた誤りになる）。
    expect(problem('"total"(rows)')).toBe('8 文字目: "(" の前に、演算子（+ - * /）が必要です。');
    expect(problem('rows + "abc')).toBe('8 文字目の " が閉じていません。');
    expect(problem('rows + ""')).toBe('8 文字目の "" は空です。列の名前を書いてください。');
    expect(problem("1,2")).toBe('2 文字目: "," の前に、演算子（+ - * /）が必要です。');
    expect(problem(`1${" + 1".repeat(130)}`)).toBe("計算式は 500 文字までにしてください。");
    expect(problem("(".repeat(45) + "1" + ")".repeat(45))).toBe("かっこの入れ子が深すぎます。");
  });

  it("名前は、数える条件の見出し、計算列の見出し、いつも使える列の順に探す", () => {
    const def = { counts: [{ label: "未翻訳", where: "" }, { label: "行数", where: "" }], calcs: [{ label: "率", expr: "" }] };
    expect(resolveCalcName("未翻訳", def)).toEqual({ kind: "count", index: 0 });
    expect(resolveCalcName("率", def)).toEqual({ kind: "calc", index: 0 });
    expect(resolveCalcName("rows", def)).toEqual({ kind: "base", id: "rows" });
    expect(resolveCalcName("ROWS", def)).toEqual({ kind: "base", id: "rows" });
    expect(resolveCalcName("characters", def)).toEqual({ kind: "base", id: "characters" });
    expect(resolveCalcName("原文の語数", def)).toEqual({ kind: "base", id: "words" });
    // 見出しが「行数」の数える条件があれば、そちらが優先。
    expect(resolveCalcName("行数", def)).toEqual({ kind: "count", index: 1 });
    expect(resolveCalcName("行数", {})).toEqual({ kind: "base", id: "rows" });
    // 見出しが「rows」の数える条件や計算列も、いつも使える列より優先。
    expect(resolveCalcName("rows", { counts: [{ label: "rows", where: "key ~ UI" }] })).toEqual({ kind: "count", index: 0 });
    expect(resolveCalcName("words", { calcs: [{ label: "words", expr: "rows * 2" }] })).toEqual({ kind: "calc", index: 0 });
    expect(resolveCalcName("nope", def)).toBeUndefined();
  });

  it("式に書ける名前にする: 空白や記号を含む名前、数に見える名前、関数と同じ名前は、引用符で囲む", () => {
    expect(quoteCalcName("未翻訳")).toBe("未翻訳");
    expect(quoteCalcName("レビュー 待ち")).toBe('"レビュー 待ち"');
    expect(quoteCalcName("A-B")).toBe('"A-B"');
    expect(quoteCalcName("率(%)")).toBe('"率(%)"');
    expect(quoteCalcName("100")).toBe('"100"');
    expect(quoteCalcName("total")).toBe('"total"');
    expect(quoteCalcName('a"b')).toBe('"a\\"b"');
    // 囲んだ名前は、式の中で同じ名前として読める。
    for (const name of ["レビュー 待ち", "A-B", "率(%)", "100", "total", 'a"b', "a\\b", "×"]) expect(calc(quoteCalcName(name), { [name]: 7 })).toBe(7);
  });

  it("結果を表に出す文字にする: 百分率は小数 1 桁、数は小数 2 桁まで。digits で桁数を決められる。値なしは -", () => {
    expect(formatCalcValue(0.91666, { format: "percent" })).toBe("91.7%");
    expect(formatCalcValue(1, { format: "percent" })).toBe("100.0%");
    expect(formatCalcValue(0.1666, { format: "percent", digits: 0 })).toBe("17%");
    expect(formatCalcValue(0.12345, { format: "percent", digits: 2 })).toBe("12.35%");
    expect(formatCalcValue(10, {})).toBe("10");
    expect(formatCalcValue(0.5, {})).toBe("0.5");
    expect(formatCalcValue(72.727272, {})).toBe("72.73");
    expect(formatCalcValue(2, { digits: 2 })).toBe("2.00");
    expect(formatCalcValue(2.345, { format: "number", digits: 1 })).toBe("2.3");
    expect(formatCalcValue(-0.0001, {})).toBe("0");
    expect(formatCalcValue(-0.0001, { format: "percent" })).toBe("0.0%");
    expect(formatCalcValue(null, { format: "percent" })).toBe("-");
    expect(formatCalcValue(null, {})).toBe("-");
  });
});

describe("計算列の定義の確認（parseSummaryCalcs）", () => {
  const counts = [{ label: "未翻訳" }, { label: "確定" }];
  const check = (value: unknown) => parseSummaryCalcs(value, counts, "summary");

  it("正しい定義は、見出しの前後の空白を除き、既定の値（format の number）を省いて返す", () => {
    expect(
      check([
        { label: " 翻訳率 ", expr: "(rows - 未翻訳) / rows", format: "percent", digits: 0 },
        { label: "残り", expr: "rows - 確定", format: "number" },
        { label: "残りの率", expr: "残り / 行数" },
      ]),
    ).toEqual({
      calcs: [
        { label: "翻訳率", expr: "(rows - 未翻訳) / rows", format: "percent", digits: 0 },
        { label: "残り", expr: "rows - 確定" },
        { label: "残りの率", expr: "残り / 行数" },
      ],
    });
    expect(check([])).toEqual({ calcs: [] });
  });

  it("形の誤りは、どの計算列かを添えて返す", () => {
    const form = '{ "label": "見出し", "expr": "計算式", "format": "percent" }';
    expect(check("rows")).toEqual({ problem: `summary の calcs は ${form} の配列にしてください。` });
    expect(check(["rows"])).toEqual({ problem: `summary の calcs[0] は ${form} の形にしてください。` });
    expect(check([{ label: "a", expr: "1" }, { label: "", expr: "1" }])).toEqual({ problem: `summary の calcs[1] は ${form} の形にしてください（label と expr は空にできません）。` });
    expect(check([{ label: "a", expr: " " }])).toEqual({ problem: `summary の calcs[0] は ${form} の形にしてください（label と expr は空にできません）。` });
    expect(check([{ label: "a", expr: "1", format: "%" }])).toEqual({ problem: 'summary の calcs[0]（a）の format は "number" か "percent" にしてください（"%"）。' });
    expect(check([{ label: "a", expr: "1", digits: 7 }])).toEqual({ problem: "summary の calcs[0]（a）の digits は 0 以上 6 以下の整数にしてください（7）。" });
    expect(check([{ label: "a", expr: "1", digits: 1.5 }])).toEqual({ problem: "summary の calcs[0]（a）の digits は 0 以上 6 以下の整数にしてください（1.5）。" });
    expect(check(Array.from({ length: 31 }, (_, i) => ({ label: `c${i}`, expr: "1" })))).toEqual({ problem: "summary の calcs は 30 個までにしてください。" });
  });

  it("見出しは、数える条件とも、ほかの計算列とも重ねられない", () => {
    expect(check([{ label: "確定", expr: "1" }])).toEqual({ problem: 'summary の calcs に、ほかの列と同じ見出し "確定" があります（見出しは、表の列の名前になります）。' });
    expect(check([{ label: "a", expr: "1" }, { label: "a", expr: "2" }])).toEqual({ problem: 'summary の calcs に、ほかの列と同じ見出し "a" があります（見出しは、表の列の名前になります）。' });
  });

  it("式の誤りと、列にない名前は、使える名前を添えて返す", () => {
    expect(check([{ label: "率", expr: "確定 /" }])).toEqual({ problem: 'summary の calcs[0]（率）の式 "確定 /" に誤りがあります。式が途中で終わっています。数か、列の名前を続けてください。' });
    expect(check([{ label: "残り", expr: "rows - 確定" }, { label: "率", expr: "nope / rows" }])).toEqual({
      problem: 'summary の calcs[1]（率）の式にある "nope" は、列の名前ではありません（使える名前: rows, characters, words, 未翻訳, 確定, 残り）。',
    });
  });

  it("計算列どうしが互いを参照して輪になる定義は、断る。あとの計算列を参照するのは構わない", () => {
    expect(check([{ label: "a", expr: "b + 1" }, { label: "b", expr: "rows" }])).toEqual({ calcs: [{ label: "a", expr: "b + 1" }, { label: "b", expr: "rows" }] });
    expect(check([{ label: "a", expr: "b + 1" }, { label: "b", expr: "c" }, { label: "c", expr: "a" }])).toEqual({ problem: "summary の calcs の計算列が、互いを参照して輪になっています（a → b → c → a）。" });
    expect(check([{ label: "a", expr: "a + 1" }])).toEqual({ problem: "summary の calcs の計算列が、互いを参照して輪になっています（a → a）。" });
  });
});
