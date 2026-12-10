import { describe, expect, it } from "vitest";
import { evalCalc, parseCalc, quoteCalcName as serverQuote } from "@loc-studio/core";
import { CALC_TEMPLATES, calcColumns, calcFromTemplate, quoteCalcName, suggestCalc, type CalcColumn } from "@/lib/client/calc-text";
import { applySuggestion } from "@/lib/client/query-text";

const def = {
  counts: [
    { label: "未翻訳", where: "text is empty" },
    { label: "レビュー 待ち", where: "status = in-review" },
  ],
  calcs: [
    { label: "翻訳率", expr: "(rows - 未翻訳) / rows" },
    { label: "残り", expr: "rows - 未翻訳" },
  ],
};
const columns = calcColumns(def);
/** カーソルを式の最後に置いたときの候補の表示名。 */
const labels = (text: string, cols: CalcColumn[] = columns) => suggestCalc(text, text.length, cols).items.map((i) => i.label);

describe("計算式に書ける列", () => {
  it("行数と原文の量、数える条件、計算列の順に並べる。いま書いている計算列は出さない", () => {
    expect(columns).toEqual([
      { name: "rows", label: "行数", kind: "base" },
      { name: "characters", label: "原文の文字数", kind: "base" },
      { name: "words", label: "原文の語数", kind: "base" },
      { name: "未翻訳", label: "未翻訳", kind: "count" },
      { name: "レビュー 待ち", label: "レビュー 待ち", kind: "count" },
      { name: "翻訳率", label: "翻訳率", kind: "calc" },
      { name: "残り", label: "残り", kind: "calc" },
    ]);
    expect(calcColumns(def, 0).map((c) => c.name)).toEqual(["rows", "characters", "words", "未翻訳", "レビュー 待ち", "残り"]);
    expect(calcColumns({}).map((c) => c.name)).toEqual(["rows", "characters", "words"]);
  });

  it("数える条件や計算列が、いつも使える列と同じ名前や見出しのときは、いつも使える列のほうを出さない（式では、数える条件や計算列になるため）", () => {
    expect(calcColumns({ counts: [{ label: "行数", where: "x" }], calcs: [{ label: "words", expr: "1" }] })).toEqual([
      { name: "characters", label: "原文の文字数", kind: "base" },
      { name: "行数", label: "行数", kind: "count" },
      { name: "words", label: "words", kind: "calc" },
    ]);
  });

  it("式に書ける名前にする決まりは、サーバーと同じ（囲んだ名前を、サーバーが同じ名前として読める）", () => {
    const names = ["未翻訳", "レビュー 待ち", "A-B", "率(%)", "100", "1回目", "total", "Subtotal", 'a"b', "a\\b", "×", "a,b", "rows"];
    for (const name of names) {
      expect(quoteCalcName(name)).toBe(serverQuote(name));
      const parsed = parseCalc(quoteCalcName(name));
      if ("problem" in parsed) throw new Error(`${name}: ${parsed.problem}`);
      const read: string[] = [];
      evalCalc(parsed.node, (n) => (read.push(n), 1));
      expect(read).toEqual([name]);
    }
    expect(quoteCalcName("未翻訳")).toBe("未翻訳");
    expect(quoteCalcName("レビュー 待ち")).toBe('"レビュー 待ち"');
    expect(quoteCalcName("total")).toBe('"total"');
  });
});

describe("計算式の補完", () => {
  it("値を書く場所（式の先頭、演算子や「(」のあと）では、列と、total( / subtotal( と、かっこを出す", () => {
    const first = suggestCalc("", 0, columns);
    expect(first.items.map((i) => [i.label, i.detail, i.insert])).toEqual([
      ["rows", "行数", "rows "],
      ["characters", "原文の文字数", "characters "],
      ["words", "原文の語数", "words "],
      ["未翻訳", "数える条件", "未翻訳 "],
      ['"レビュー 待ち"', "数える条件", '"レビュー 待ち" '],
      ["翻訳率", "計算列", "翻訳率 "],
      ["残り", "計算列", "残り "],
      ["total(", "合計の行での値", "total("],
      ["subtotal(", "先頭の列（言語など）が同じ行の小計での値", "subtotal("],
      ["(", "かっこ", "("],
    ]);
    expect(first.passive).toBeUndefined();
    expect(labels("未翻訳 / ")).toEqual(labels(""));
    expect(labels("total(")).toEqual(labels(""));
    expect(labels("(rows - ")).toEqual(labels(""));
    expect(labels("rows ÷ ")).toEqual(labels(""));
  });

  it("入力の途中では、前から合う列を先に、見出しに合う列も出す。引用符の途中でも探せる", () => {
    expect(labels("未")).toEqual(["未翻訳"]);
    // 見出し（「行数」）でも探せる。
    expect(labels("行")).toEqual(["rows"]);
    expect(labels("rows / to")).toEqual(["total(", "subtotal("]);
    expect(labels("レビ")).toEqual(['"レビュー 待ち"']);
    expect(labels('rows - "レビュー')).toEqual(['"レビュー 待ち"']);
    expect(labels("zzz")).toEqual([]);
    // 数を書いている途中は、候補を出さない（数で始まる名前の列があっても、数を書けるようにする）。数でなくなったら、候補を出す。
    expect(labels("rows * 10")).toEqual([]);
    const numbered: CalcColumn[] = [...columns, { name: "1回目", label: "1回目", kind: "count" }];
    expect(labels("rows * 1", numbered)).toEqual([]);
    expect(labels("rows * 1回", numbered)).toEqual(["1回目"]);
  });

  it("値のあとでは、演算子を出す（かっこが開いていれば「)」も）。選んだ状態にはしない", () => {
    const after = suggestCalc("未翻訳 ", 4, columns);
    expect(after.items.map((i) => [i.label, i.detail, i.insert])).toEqual([
      ["/", "割る（率）", "/ "],
      ["-", "引く", "- "],
      ["+", "足す", "+ "],
      ["*", "掛ける", "* "],
    ]);
    expect(after.passive).toBe(true);
    expect(labels("(rows - 未翻訳 ")).toEqual(["/", "-", "+", "*", ")"]);
    expect(labels("(rows - 未翻訳) ")).toEqual(["/", "-", "+", "*"]);
    expect(labels('"レビュー 待ち"')).toEqual(["/", "-", "+", "*"]);
    expect(labels("12 ")).toEqual(["/", "-", "+", "*"]);
    // 値のあとに、演算子なしで語を書いている途中は、候補を出さない。
    expect(labels("rows 未")).toEqual([]);
  });

  it("候補を入れると、書きかけの語を置き換えて、カーソルを後ろに置く。式の途中でも入る", () => {
    const text = "(rows - 未) / rows";
    const result = suggestCalc(text, 9, columns);
    expect(result.items.map((i) => i.label)).toEqual(["未翻訳"]);
    expect(applySuggestion(text, result, result.items[0]!)).toEqual({ text: "(rows - 未翻訳 ) / rows", caret: 12 });
    const quoted = suggestCalc('rows - "レビ', 11, columns);
    expect(applySuggestion('rows - "レビ', quoted, quoted.items[0]!)).toEqual({ text: 'rows - "レビュー 待ち" ', caret: 17 });
  });
});

describe("形と列を選んで、計算列を作る", () => {
  const col = (name: string) => columns.find((c) => c.name === name)!;

  it("選べる形は、率、全体に占める割合、小計に占める割合、差、合計", () => {
    expect(CALC_TEMPLATES.map((t) => [t.id, t.label, t.needsB, t.format])).toEqual([
      ["ratio", "率（A ÷ B）", true, "percent"],
      ["shareOfTotal", "全体に占める割合（A ÷ 合計の A）", false, "percent"],
      ["shareOfSubtotal", "小計に占める割合（A ÷ 小計の A）", false, "percent"],
      ["difference", "差（A − B）", true, undefined],
      ["sum", "合計（A ＋ B）", true, undefined],
    ]);
  });

  it("形ごとに、見出し、式、表示の形を作る。空白のある見出しの列は、式の中で引用符で囲む", () => {
    expect(calcFromTemplate("ratio", col("未翻訳"), col("rows"), [])).toEqual({ label: "未翻訳 ÷ 行数", expr: "未翻訳 / rows", format: "percent" });
    expect(calcFromTemplate("ratio", col("レビュー 待ち"), col("未翻訳"), [])).toEqual({ label: "レビュー 待ち ÷ 未翻訳", expr: '"レビュー 待ち" / 未翻訳', format: "percent" });
    expect(calcFromTemplate("shareOfTotal", col("rows"), undefined, [])).toEqual({ label: "行数（全体比）", expr: "rows / total(rows)", format: "percent" });
    expect(calcFromTemplate("shareOfSubtotal", col("レビュー 待ち"), undefined, [])).toEqual({ label: "レビュー 待ち（小計比）", expr: '"レビュー 待ち" / subtotal("レビュー 待ち")', format: "percent" });
    expect(calcFromTemplate("difference", col("rows"), col("未翻訳"), [])).toEqual({ label: "行数 − 未翻訳", expr: "rows - 未翻訳" });
    expect(calcFromTemplate("sum", col("未翻訳"), col("残り"), [])).toEqual({ label: "未翻訳 ＋ 残り", expr: "未翻訳 + 残り" });
  });

  it("見出しが、ほかの列と重なるときは、番号を付ける", () => {
    expect(calcFromTemplate("difference", col("rows"), col("未翻訳"), ["行数 − 未翻訳"]).label).toBe("行数 − 未翻訳 2");
    expect(calcFromTemplate("difference", col("rows"), col("未翻訳"), ["行数 − 未翻訳", "行数 − 未翻訳 2"]).label).toBe("行数 − 未翻訳 3");
  });

  it("作った式は、サーバーの決まりで読める", () => {
    for (const t of CALC_TEMPLATES) {
      const made = calcFromTemplate(t.id, col("レビュー 待ち"), col("rows"), []);
      expect("node" in parseCalc(made.expr)).toBe(true);
    }
  });
});
