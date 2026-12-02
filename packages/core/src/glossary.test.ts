import { describe, expect, it } from "vitest";
import type { EntryData, GlossaryTerm, ResourceRef, TextSyntax } from "@loc-studio/sdk";
import { collectGlossary, createGlossary, glossaryHash, termsFromProvider, termsOfResource } from "./glossary.js";
import { combineSyntaxes } from "./project.js";

const term = (key: string, text: GlossaryTerm["text"]): GlossaryTerm => ({ resourceId: "g.csv", key, text });
const found = (g: ReturnType<typeof createGlossary>, text: string, language: string) =>
  g.find(text, language).map((m) => [text.slice(m.range.start, m.range.end), m.term.key, m.range.start]);

describe("Glossary.find（本文の中の用語の探し方）", () => {
  it("前から順に、長い表記を優先して、重ならないように選ぶ", () => {
    const g = createGlossary([term("POTION", { ja: "回復薬" }), term("BIG_POTION", { ja: "大回復薬" }), term("MEDICINE", { ja: "薬" })]);
    expect(found(g, "大回復薬と回復薬と薬", "ja")).toEqual([
      ["大回復薬", "BIG_POTION", 0],
      ["回復薬", "POTION", 5],
      ["薬", "MEDICINE", 9],
    ]);
  });

  it("頭の文字が同じ表記は、一覧の並びにかかわらず長いほうを選ぶ", () => {
    // 短い表記の用語を先に並べても、長い表記が当たる位置では長いほうを選ぶ。
    const g = createGlossary([term("RECOVER", { ja: "回復" }), term("POTION", { ja: "回復薬" })]);
    expect(found(g, "回復薬で回復", "ja")).toEqual([
      ["回復薬", "POTION", 0],
      ["回復", "RECOVER", 4],
    ]);
  });

  it("同じ表記の用語が 2 つあれば、先の用語を選ぶ", () => {
    const g = createGlossary([term("A", { ja: "剣" }), term("B", { ja: "剣" })]);
    expect(found(g, "剣", "ja")).toEqual([["剣", "A", 0]]);
  });

  it("大文字と小文字は区別しない", () => {
    const g = createGlossary([term("HP", { en: "HP" })]);
    expect(found(g, "Max hp and HP", "en")).toEqual([
      ["hp", "HP", 4],
      ["HP", "HP", 11],
    ]);
  });

  it("ラテン文字で始まる表記は、語の頭でだけ見つける（語の終わりは確かめない）", () => {
    const g = createGlossary([term("ART", { en: "art" }), term("POTION", { en: "Potion" })]);
    expect(found(g, "start art Potions", "en")).toEqual([
      ["art", "ART", 6],
      ["Potion", "POTION", 10],
    ]);
  });

  it("漢字や仮名の直後のラテン文字の表記は見つける（日本語の本文の中の英字の用語）", () => {
    const g = createGlossary([term("HP", { ja: "HP" })]);
    expect(found(g, "最大HPが上がる", "ja")).toEqual([["HP", "HP", 2]]);
  });

  it("数字の直後のラテン文字の表記は、語の頭として扱わない", () => {
    const g = createGlossary([term("G", { ja: "G" })]);
    expect(found(g, "100G と G", "ja")).toEqual([["G", "G", 7]]);
  });

  it("漢字や仮名で始まる表記は、どこでも見つける", () => {
    const g = createGlossary([term("CLINIC", { ja: "診療所" })]);
    expect(found(g, "王都の診療所", "ja")).toEqual([["診療所", "CLINIC", 3]]);
  });

  it("サロゲートペアの後ろでも、位置を UTF-16 の添字で返す", () => {
    const g = createGlossary([term("STAR", { ja: "星" })]);
    expect(g.find("😀星", "ja").map((m) => m.range)).toEqual([{ start: 2, end: 3 }]);
  });

  it("その言語の表記がない用語と、空の本文では何も見つけない", () => {
    const g = createGlossary([term("CLINIC", { ja: "診療所" })]);
    expect(g.find("診療所", "en")).toEqual([]);
    expect(g.find("", "ja")).toEqual([]);
  });
});

describe("termsOfResource（リソースの用語）", () => {
  const entries: EntryData[] = [
    { key: "A", text: { ja: " 薬草 ", en: "herb" } },
    { key: "B", text: { ja: "", en: "" } },
    { key: "C", text: { ja: "王都" }, term: true },
  ];
  const plain: ResourceRef = { id: "r.csv", path: "r.csv", name: "r.csv" };

  it("用語集のリソースでは、表記のある行がすべて用語になる（前後の空白は除く）", () => {
    expect(termsOfResource({ ...plain, glossary: true }, entries, ["ja", "en"])).toEqual([
      { resourceId: "r.csv", key: "A", text: { ja: "薬草", en: "herb" } },
      { resourceId: "r.csv", key: "C", text: { ja: "王都" } },
    ]);
  });

  it("用語集でないリソースでは、用語の印の付いた行だけが用語になる", () => {
    expect(termsOfResource(plain, entries, ["ja", "en"]).map((t) => t.key)).toEqual(["C"]);
  });

  it("textOf を渡すと、その本文（未保存の編集など）を表記にする", () => {
    expect(termsOfResource(plain, entries, ["ja"], () => "編集中")).toEqual([{ resourceId: "r.csv", key: "C", text: { ja: "編集中" } }]);
  });
});

describe("collectGlossary（すべてのリソースから用語集を作る）", () => {
  const good: ResourceRef = { id: "good.csv", path: "good.csv", name: "good.csv", glossary: true };
  const bad: ResourceRef = { id: "bad.csv", path: "bad.csv", name: "bad.csv", glossary: true };
  const deps = {
    resources: async () => [bad, good],
    entries: async (r: ResourceRef): Promise<EntryData[]> => {
      if (r.id === "bad.csv") throw new Error("読めません");
      return [{ key: "T", text: { ja: "薬草" } }];
    },
    languages: ["ja"],
  };

  it("onResourceError を渡すと、読めないリソースを知らせて飛ばし、ほかのリソースの用語で作る", async () => {
    const failed: string[] = [];
    const g = await collectGlossary({ ...deps, onResourceError: (r, err) => failed.push(`${r.id}: ${(err as Error).message}`) });
    expect(g.terms).toEqual([{ resourceId: "good.csv", key: "T", text: { ja: "薬草" } }]);
    expect(failed).toEqual(["bad.csv: 読めません"]);
  });

  it("onResourceError を渡さなければ、読めないリソースの例外をそのまま投げる", async () => {
    await expect(collectGlossary(deps)).rejects.toThrow("読めません");
  });
});

describe("termsFromProvider（用語ソースの用語）", () => {
  it("プロジェクトにない言語と空の表記を捨て、ID が空か重複した用語と、表記の残らない用語を数える", () => {
    const r = termsFromProvider(
      "api",
      [
        { key: "K1", text: { ja: "王都", fr: "capitale" } },
        { key: "K1", text: { ja: "重複" } },
        { key: "", text: { ja: "空" } },
        { key: "K2", text: { ja: " " } },
        { key: "K3", text: { ja: 1 } },
        null,
      ],
      ["ja", "en"],
    );
    expect(r).toEqual({ terms: [{ source: "api", key: "K1", text: { ja: "王都" } }], dropped: 5 });
  });

  it("配列でない結果は例外にする", () => {
    expect(() => termsFromProvider("api", { terms: [] }, ["ja"])).toThrow("terms の結果が配列ではありません");
  });
});

describe("glossaryHash", () => {
  it("中身が同じなら同じ値、表記が 1 つ違えば違う値", () => {
    const a = glossaryHash(createGlossary([term("A", { ja: "剣" })]));
    expect(glossaryHash(createGlossary([term("A", { ja: "剣" })]))).toBe(a);
    expect(glossaryHash(createGlossary([term("A", { ja: "盾" })]))).not.toBe(a);
  });
});

describe("combineSyntaxes と用語集", () => {
  const glossary = createGlossary([term("HERB", { ja: "薬草" })]);
  const seen: { id: string; glossary: boolean }[] = [];
  const spy = (id: string, usesGlossary: boolean): TextSyntax => ({
    id,
    usesGlossary,
    tokenize(text, ctx) {
      seen.push({ id, glossary: ctx?.glossary !== undefined });
      if (!usesGlossary || !ctx?.glossary || !ctx.language) return [];
      return ctx.glossary.find(text, ctx.language.id).map((m) => ({ kind: "text", value: m.term.key, range: m.range, term: { key: m.term.key } }));
    },
  });

  it("用語集は usesGlossary の記法にだけ渡し、term の付いたトークンは後ろの記法に渡さない", () => {
    seen.length = 0;
    const later: string[] = [];
    const tagLike: TextSyntax = {
      id: "later",
      tokenize(text) {
        later.push(text);
        return [];
      },
    };
    const tokenize = combineSyntaxes([spy("plain", false), spy("terms", true), tagLike]);
    expect(tokenize.usesGlossary).toBe(true);
    const tokens = tokenize("薬草を買う", { language: { id: "ja", label: "日本語" }, glossary });
    expect(tokens.map((t) => [t.value, t.term?.key ?? null])).toEqual([
      ["薬草", "HERB"],
      ["を買う", null],
    ]);
    expect(seen).toEqual([
      { id: "plain", glossary: false },
      { id: "terms", glossary: true },
    ]);
    expect(later).toEqual(["を買う"]);
  });

  it("言語がなければ、用語集を渡さない", () => {
    seen.length = 0;
    combineSyntaxes([spy("terms", true)])("薬草", { glossary });
    expect(seen).toEqual([{ id: "terms", glossary: false }]);
  });

  it("用語集を使う記法がなければ usesGlossary は false", () => {
    expect(combineSyntaxes([spy("plain", false)]).usesGlossary).toBe(false);
  });
});
