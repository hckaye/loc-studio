import { describe, expect, it } from "vitest";
import type { ColumnDef, ColumnSource, LanguageDef, ProjectConfig, RowReader } from "@loc-studio/sdk";
import { columnAppliesTo, computedRowReader, DEFAULT_COLUMNS, groupColumns, resolveBaseColumn, resolveColumns, resolveColumnSource } from "./columns.js";
import { PluginRegistry } from "./registry.js";

const source = (id: string): ColumnSource => ({ id, saveMode: "immediate", load: async () => [], save: async () => [] });

const statusDef: ColumnDef = {
  id: "p.status",
  kind: "meta",
  scope: "language",
  source: "p.db",
  label: "状態",
  type: { enum: [{ value: "a" }, { value: "b" }], default: "a" },
};
const reviewDef: ColumnDef = { id: "p.review", kind: "review", of: "text", scope: "language", source: "p.reviews" };

function registry(): PluginRegistry {
  const r = new PluginRegistry();
  r.register(
    {
      name: "p",
      sources: [source("p.db"), source("p.reviews")],
      columns: [statusDef, reviewDef, { id: "p.key", kind: "key", scope: "entry" }],
    },
    { layer: "builtin" },
  );
  return r;
}

const config = (columns?: ProjectConfig["columns"], extra: Partial<ProjectConfig> = {}): ProjectConfig => ({
  languages: [],
  ...(columns !== undefined ? { columns } : {}),
  ...extra,
});

describe("resolveColumns", () => {
  it("省略時はキーと本文", () => {
    const { columns, warnings } = resolveColumns(config(), registry());
    // 既定の列は、ここに書いたとおり（実装の定数と比べると、定数を誤って変えても気づけない）。
    expect(columns).toEqual([
      { id: "key", kind: "key", scope: "entry" },
      { id: "text", kind: "text", scope: "language" },
    ]);
    expect(columns).not.toBe(DEFAULT_COLUMNS);
    // 返した列を書き換えても、既定の定義は変わらない。
    columns[0]!.id = "changed";
    expect(DEFAULT_COLUMNS[0]!.id).toBe("key");
    expect(warnings).toEqual([]);
  });

  it("定義そのものと use を混ぜられる。use は登録された定義を上書きする", () => {
    const r = registry();
    const { columns, warnings } = resolveColumns(
      config([
        { use: "p.key" },
        { id: "text", kind: "text", scope: "language" },
        { use: "p.status", id: "status", type: { enum: [{ value: "x" }] }, label: undefined },
        { use: "p.review", id: "rev", of: "text", languages: ["ja"] },
      ]),
      r,
    );
    expect(warnings).toEqual([]);
    expect(columns).toEqual([
      { id: "p.key", kind: "key", scope: "entry" },
      { id: "text", kind: "text", scope: "language" },
      { ...statusDef, id: "status", type: { enum: [{ value: "x" }] } },
      { ...reviewDef, id: "rev", languages: ["ja"] },
    ]);
    // 登録された定義は変わらない。
    expect(r.get("column", "p.status")).toEqual(statusDef);
    (columns[2]!.type as { enum: unknown[] }).enum.push({ value: "y" });
    expect(statusDef.type).toEqual({ enum: [{ value: "a" }, { value: "b" }], default: "a" });
  });

  it("問題のある列は飛ばして警告する", () => {
    const { columns, warnings } = resolveColumns(
      config([
        { id: "text", kind: "text", scope: "language" },
        { use: "nope" },
        { id: "text", kind: "meta", scope: "entry" },
        { use: "p.review", id: "r1" }, // of: "text" は存在する
        { use: "p.review", id: "r2", of: "missing" },
        { id: "r3", kind: "review", scope: "language" },
        { id: "r4", kind: "review", scope: "language", of: "r4" },
        { id: "nokind", scope: "entry" } as unknown as ColumnDef,
        { id: "noscope", kind: "meta" } as unknown as ColumnDef,
        { kind: "meta", scope: "entry" } as unknown as ColumnDef,
      ]),
      registry(),
    );
    expect(columns.map((c) => c.id)).toEqual(["text", "r1"]);
    expect(warnings).toHaveLength(8);
    expect(warnings[0]).toContain('"nope"');
    expect(warnings.some((w) => w.includes("重複して"))).toBe(true);
    expect(warnings.some((w) => w.includes('"r2"') && w.includes('"missing"'))).toBe(true);
    expect(warnings.some((w) => w.includes('"r3"'))).toBe(true);
    expect(warnings.some((w) => w.includes('"r4"'))).toBe(true);
    expect(warnings.some((w) => w.includes('"nokind"') && w.includes("kind"))).toBe(true);
    expect(warnings.some((w) => w.includes('"noscope"') && w.includes("scope"))).toBe(true);
  });

  it("出所が見つからない列は出すが警告する", () => {
    const { columns, warnings } = resolveColumns(
      config([
        { id: "a", kind: "meta", scope: "entry", source: "unknown" },
        { id: "b", kind: "meta", scope: "entry", source: "file" },
      ]),
      registry(),
    );
    expect(columns.map((c) => c.id)).toEqual(["a", "b"]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('"unknown"');
  });
});

describe("resolveColumnSource", () => {
  const r = registry();
  const cfg = config(undefined, { sources: { shared: { use: "p.db", options: { namespace: "team" } }, plain: "p.reviews", broken: "nope" } });

  it("設定の sources の名前を先に、なければ登録された id で引く", () => {
    const named = resolveColumnSource({ id: "s", kind: "meta", scope: "language", source: "shared" }, cfg, r);
    expect(named?.source.id).toBe("p.db");
    expect(named?.options).toEqual({ namespace: "team" });
    expect(named?.name).toBe("shared");

    expect(resolveColumnSource({ id: "s", kind: "meta", scope: "language", source: "plain" }, cfg, r)?.source.id).toBe("p.reviews");
    const direct = resolveColumnSource({ id: "s", kind: "review", of: "text", scope: "language", source: "p.db" }, cfg, r);
    expect(direct).toMatchObject({ options: {}, name: "p.db" });
    expect(direct?.source.id).toBe("p.db");
  });

  it("列ソースを使わない列と、見つからない出所は undefined", () => {
    for (const kind of ["key", "text", "computed", "actions", "generated"] as const) {
      expect(resolveColumnSource({ id: "x", kind, scope: "entry", source: "p.db" }, cfg, r)).toBeUndefined();
    }
    expect(resolveColumnSource({ id: "x", kind: "meta", scope: "entry", source: "file" }, cfg, r)).toBeUndefined();
    expect(resolveColumnSource({ id: "x", kind: "meta", scope: "entry" }, cfg, r)).toBeUndefined();
    expect(resolveColumnSource({ id: "x", kind: "meta", scope: "entry", source: "broken" }, cfg, r)).toBeUndefined();
    expect(resolveColumnSource({ id: "x", kind: "meta", scope: "entry", source: "none" }, cfg, r)).toBeUndefined();
  });
});

describe("columnAppliesTo / groupColumns", () => {
  it("languages の指定で絞る", () => {
    const all: ColumnDef = { id: "a", kind: "meta", scope: "language" };
    const some: ColumnDef = { id: "b", kind: "meta", scope: "language", languages: ["ja"] };
    expect(columnAppliesTo(all, "en")).toBe(true);
    expect(columnAppliesTo(some, "ja")).toBe(true);
    expect(columnAppliesTo(some, "en")).toBe(false);
  });

  it("scope で分け、順番を保つ", () => {
    const cols: ColumnDef[] = [
      { id: "k", kind: "key", scope: "entry" },
      { id: "t", kind: "text", scope: "language" },
      { id: "n", kind: "meta", scope: "entry" },
      { id: "s", kind: "meta", scope: "language" },
    ];
    const { common, perLanguage } = groupColumns(cols);
    expect(common.map((c) => c.id)).toEqual(["k", "n"]);
    expect(perLanguage.map((c) => c.id)).toEqual(["t", "s"]);
  });
});

describe("列の open（セルを開いたときの動き）", () => {
  const withOpen = (): PluginRegistry => {
    const r = registry();
    r.register(
      {
        name: "o",
        actions: [
          { id: "o.cell", label: "セル", target: "cell", run: async () => ({}) },
          { id: "o.row", label: "行", target: "row", run: async () => ({}) },
          { id: "o.file", label: "ファイル", target: "file", run: async () => ({}) },
          { id: "o.unlisted", label: "設定にない", target: "cell", run: async () => ({}) },
        ],
        renderers: [{ id: "o.view", module: "view.js" }],
      },
      { layer: "builtin" },
    );
    return r;
  };
  const resolve = (open: unknown, over: Partial<ColumnDef> = {}) =>
    resolveColumns(
      config([{ id: "key", kind: "key", scope: "entry" }, { id: "note", kind: "meta", scope: "language", ...over, open } as ColumnDef], { actions: ["o.cell", { use: "o.row" }, "o.file"] }),
      withOpen(),
    );

  it("正しい書き方（動きの名前、設定にあるアクション、登録された独自描画）は、そのまま残す", () => {
    for (const open of ["edit", "view", "text", "expand", "none", { action: "o.cell" }, { action: "o.row" }, { renderer: "o.view" }]) {
      const { columns, warnings } = resolve(open);
      expect(warnings).toEqual([]);
      expect(columns[1]!.open).toEqual(open);
    }
  });

  it("プラグインが登録した列の open を、設定の use で上書きできる", () => {
    const r = withOpen();
    r.register({ name: "c", columns: [{ id: "c.len", kind: "computed", scope: "language", open: "text", compute: () => ({ value: 1 }) }] }, { layer: "builtin" });
    expect(resolveColumns(config([{ use: "c.len", id: "len" }]), r).columns[0]!.open).toBe("text");
    expect(resolveColumns(config([{ use: "c.len", id: "len", open: "expand" }]), r).columns[0]!.open).toBe("expand");
  });

  it("誤った書き方は、理由を添えて警告にし、open を外す（列は出し、既定の動きにする）", () => {
    const cases: [unknown, string, Partial<ColumnDef>?][] = [
      ["popup", '"popup" という動作はありません'],
      [5, 'のいずれかにしてください'],
      [{}, "action、renderer、cards のいずれか 1 つを指定してください"],
      [{ action: "o.cell", renderer: "o.view" }, "action、renderer、cards のいずれか 1 つを指定してください"],
      [{ renderer: "o.view", cards: [[{ column: "note" }]] }, "action、renderer、cards のいずれか 1 つを指定してください"],
      [{ action: "o.nothing" }, 'アクション "o.nothing" は登録されていません（使えるアクション: "o.cell", "o.row", "o.file", "o.unlisted"）'],
      [{ action: "o.file" }, 'アクション "o.file" の対象（target: "file"）は、セルにも行にも実行できません'],
      [{ action: "o.unlisted" }, 'アクション "o.unlisted" が設定の actions にありません'],
      [{ renderer: "o.nothing" }, '独自描画 "o.nothing" は登録されていません（使える renderer: "o.view"）'],
      ["edit", '"edit"（本文の編集画面）は、言語ごとの列（scope: "language"）にだけ使えます', { scope: "entry" }],
    ];
    for (const [open, message, over] of cases) {
      const { columns, warnings } = resolve(open, over);
      expect(warnings).toEqual([expect.stringContaining('設定の columns[1]（"note"） の open は使えません')]);
      expect(warnings[0]).toContain(message);
      expect(warnings[0]).toContain("この列は既定の動作にします。");
      expect(columns.map((c) => c.id)).toEqual(["key", "note"]);
      expect("open" in columns[1]!).toBe(false);
    }
  });
});

describe("列の open の cards（カードを並べた画面）", () => {
  const reg = (): PluginRegistry => {
    const r = registry();
    r.register({ name: "o", renderers: [{ id: "o.view", module: "view.js" }], columns: [{ id: "o.tools", kind: "actions", scope: "language", actions: [] }] }, { layer: "builtin" });
    return r;
  };
  const resolve = (cards: unknown) =>
    resolveColumns(
      config(
        [
          { id: "key", kind: "key", scope: "entry" },
          { id: "text", kind: "text", scope: "language" },
          { id: "note", kind: "meta", scope: "language", open: { cards } } as ColumnDef,
          { id: "ops", kind: "actions", scope: "language", actions: [] },
          { use: "o.tools" },
        ],
        { languages: [{ id: "ja", label: "日本語" }, { id: "en", label: "英語", basedOn: "ja" }] },
      ),
      reg(),
    );

  it("正しい書き方（段ごとのカード。列、言語、基にする言語、見出し、独自描画）は、そのまま残す", () => {
    const cards = [
      [{ column: "text", language: "ja", label: "原文（{language}）" }, { column: "note" }, { column: "text", basedOn: true }],
      [{ column: "key", renderer: "o.view" }],
    ];
    const { columns, warnings } = resolve(cards);
    expect(warnings).toEqual([]);
    expect(columns[2]!.open).toEqual({ cards });
  });

  it("誤った書き方は、何段目の何枚目が、なぜ使えないかを添えて警告にし、open を外す", () => {
    const cases: [unknown, string][] = [
      [{ column: "text" }, "cards は段の配列にしてください"],
      [[], "cards は段の配列にしてください"],
      [[{ column: "text" }], "cards の 1 段目はカードの配列にしてください（1 枚以上）"],
      [[[{ column: "text" }], []], "cards の 2 段目はカードの配列にしてください（1 枚以上）"],
      [[["text"]], 'cards の 1 段目の 1 枚目は { "column": "列の ID" } の形にしてください'],
      [[[{ column: "text" }, {}]], "cards の 1 段目の 2 枚目の column は列の ID（文字列）にしてください"],
      [[[{ column: "nope" }]], 'cards の 1 段目の 1 枚目の列 "nope" は設定の columns にありません（使える列: "key", "text", "note", "ops", "o.tools"）'],
      [[[{ column: "ops" }]], 'cards の 1 段目の 1 枚目の列 "ops" はアクション列（kind: "actions"）なので、カードにできません'],
      [[[{ column: "o.tools" }]], 'cards の 1 段目の 1 枚目の列 "o.tools" はアクション列（kind: "actions"）なので、カードにできません'],
      [[[{ column: "text", language: "fr" }]], 'cards の 1 段目の 1 枚目の language "fr" という言語はありません（使える言語: "ja", "en"）'],
      [[[{ column: "text", basedOn: "yes" }]], "cards の 1 段目の 1 枚目の basedOn は true か false にしてください"],
      [[[{ column: "text", language: "ja", basedOn: true }]], "cards の 1 段目の 1 枚目に language と basedOn の両方は指定できません"],
      [[[{ column: "text", label: 3 }]], "cards の 1 段目の 1 枚目の label は文字列にしてください"],
      [[[{ column: "text", renderer: "o.nothing" }]], 'cards の 1 段目の 1 枚目の独自描画 "o.nothing" は登録されていません（使える renderer: "o.view"）'],
    ];
    for (const [cards, message] of cases) {
      const { columns, warnings } = resolve(cards);
      expect(warnings).toEqual([expect.stringContaining('設定の columns[2]（"note"） の open は使えません')]);
      expect(warnings[0]).toContain(message);
      expect("open" in columns[2]!).toBe(false);
    }
  });
});

describe("resolveBaseColumn（言語の「基にする列」）", () => {
  const columns: ColumnDef[] = [
    { id: "key", kind: "key", scope: "entry" },
    { id: "text", kind: "text", scope: "language" },
    { id: "plain", kind: "computed", scope: "language" },
    { id: "note", kind: "meta", scope: "entry" },
    { id: "jaOnly", kind: "meta", scope: "language", languages: ["ja"] },
    { id: "enOnly", kind: "meta", scope: "language", languages: ["en"] },
    { id: "tools", kind: "actions", scope: "language" },
    { id: "mt", kind: "generated", scope: "language" },
  ];
  const lang = (over: Partial<LanguageDef>): LanguageDef => ({ id: "en", label: "英語", basedOn: "ja", ...over });

  it("指定がなければ、列も警告もない（基の値は本文）", () => {
    expect(resolveBaseColumn(lang({}), columns)).toEqual({});
  });

  it("値を持つ列（計算列、行に 1 つの列、基にする言語にある列）を指せる", () => {
    expect(resolveBaseColumn(lang({ basedOnColumn: "plain" }), columns).column?.id).toBe("plain");
    expect(resolveBaseColumn(lang({ basedOnColumn: "note" }), columns).column?.id).toBe("note");
    expect(resolveBaseColumn(lang({ basedOnColumn: "jaOnly" }), columns).column?.id).toBe("jaOnly");
    expect(resolveBaseColumn(lang({ basedOnColumn: "key" }), columns)).toEqual({ column: columns[0] });
  });

  it("本文の列を指したときは、指定がないのと同じ", () => {
    expect(resolveBaseColumn(lang({ basedOnColumn: "text" }), columns)).toEqual({});
  });

  it("使えない指定は、列を返さず、理由を返す", () => {
    const problem = (over: Partial<LanguageDef>): string => {
      const r = resolveBaseColumn(lang(over), columns);
      expect(r.column).toBeUndefined();
      return r.problem ?? "";
    };
    expect(problem({ basedOnColumn: "nope" })).toContain('basedOnColumn "nope" という列は設定の columns にありません（使える列: "key", "text", "plain", "note", "jaOnly", "enOnly"）');
    expect(problem({ basedOnColumn: "tools" })).toContain("アクション列で、値を持ちません");
    expect(problem({ basedOnColumn: "mt" })).toContain('basedOnColumn "mt" は生成列で、参照値には使えません');
    // 基にする言語（ja）にない列。
    expect(problem({ basedOnColumn: "enOnly" })).toContain('基準言語 "ja" にはない列です');
    expect(problem({ basedOnColumn: 3 as unknown as string })).toContain("列の ID（文字列）にしてください");
    const { basedOn: _basedOn, ...source } = lang({ basedOnColumn: "plain" });
    const r = resolveBaseColumn(source, columns);
    expect(r.column).toBeUndefined();
    expect(r.problem).toContain('言語 "en" には basedOn がないため、basedOnColumn "plain" は使いません');
  });
});

describe("computedRowReader（計算列も読める RowReader）", () => {
  const ja: LanguageDef = { id: "ja", label: "日本語" };
  const en: LanguageDef = { id: "en", label: "英語", basedOn: "ja" };
  const calls: string[] = [];
  const columns: ColumnDef[] = [
    { id: "text", kind: "text", scope: "language" },
    { id: "note", kind: "meta", scope: "entry" },
    {
      id: "len",
      kind: "computed",
      scope: "language",
      options: { add: 100 },
      compute: ({ text, language, entry, options }) => (calls.push(`len:${language?.id}`), { value: (text ?? "").length + Number(options.add), error: entry.key === "bad" ? "だめ" : undefined }),
    },
    { id: "double", kind: "computed", scope: "language", compute: ({ row, language }) => ({ value: Number(row.get("len", language!.id)) * 2 }) },
    { id: "tag", kind: "computed", scope: "entry", compute: ({ entry, row }) => ({ value: `${entry.key}:${String(row.get("note"))}` }) },
    { id: "jaOnly", kind: "computed", scope: "language", languages: ["ja"], compute: () => ({ value: "ja だけ" }) },
    { id: "boom", kind: "computed", scope: "entry", compute: () => { throw new Error("計算できません"); } },
    { id: "self", kind: "computed", scope: "entry", compute: ({ row }) => ({ value: `self:${String(row.get("self"))}` }) },
    { id: "empty", kind: "computed", scope: "entry" },
  ];
  const base: RowReader = {
    text: (l) => ({ ja: "こんにちは", en: "Hi" })[l],
    get: (id, l) => (id === "note" ? "メモ" : id === "text" ? base.text(l ?? "") : undefined),
  };
  let entryCalls = 0;
  const reader = (key = "k1") =>
    computedRowReader(base, {
      column: (id) => columns.find((c) => c.id === id),
      language: (id) => [ja, en].find((l) => l.id === id),
      entry: () => (entryCalls++, { key, resource: { id: "a", path: "a", name: "a" } }),
    });

  it("計算列でない列と本文は、元の RowReader からそのまま読む（行の情報は作らない）", () => {
    entryCalls = 0;
    const r = reader();
    expect(r.text("ja")).toBe("こんにちは");
    expect(r.get("note")).toBe("メモ");
    expect(r.get("text", "en")).toBe("Hi");
    expect(r.get("nothing")).toBeUndefined();
    expect(entryCalls).toBe(0);
  });

  it("計算列は、その言語の本文と定義、列の options を渡して計算する。ほかの計算列を読む計算列も計算できる", () => {
    calls.length = 0;
    const r = reader();
    expect(r.get("len", "ja")).toBe(105);
    expect(r.get("len", "en")).toBe(102);
    expect(calls).toEqual(["len:ja", "len:en"]);
    expect(r.get("double", "en")).toBe(204);
    expect(r.get("tag")).toBe("k1:メモ");
  });

  it("compute は、値と、計算に失敗したときの理由を返す。get は値だけを返す", () => {
    expect(reader("bad").compute(columns[2]!, "ja")).toEqual({ value: 105, error: "だめ" });
    expect(reader().compute(columns[2]!, "ja")).toEqual({ value: 105 });
    const boom = reader().compute(columns.find((c) => c.id === "boom")!);
    expect(boom.value).toBeUndefined();
    expect(boom.error).toBe('計算列 "boom" の計算に失敗しました: 計算できません');
    expect(reader().get("boom")).toBeUndefined();
  });

  it("その言語にない列、言語を渡さない言語ごとの列、知らない言語、compute のない列は undefined", () => {
    const r = reader();
    expect(r.get("jaOnly", "ja")).toBe("ja だけ");
    expect(r.get("jaOnly", "en")).toBeUndefined();
    expect(r.get("len")).toBeUndefined();
    expect(r.get("len", "fr")).toBeUndefined();
    expect(r.get("empty")).toBeUndefined();
  });

  it("計算の途中で自分自身を読んだら、undefined を返して止める（次に読んだときは、また計算する）", () => {
    const r = reader();
    expect(r.get("self")).toBe("self:undefined");
    expect(r.get("self")).toBe("self:undefined");
  });
});
