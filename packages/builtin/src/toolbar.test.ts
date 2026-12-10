import { describe, expect, it } from "vitest";
import { builtinPlugin } from "./index.js";
import { builtinToolbarItems } from "./toolbar.js";

describe("標準のツールバーの部品", () => {
  it("同梱のプラグインは、標準のツールバーの部品を、標準の並びで登録する", () => {
    // 期待値は、ここに書き下す（設定に toolbar がないプロジェクトでは、この順が、そのままツールバーの並びになる）。
    expect(builtinToolbarItems.map((t) => [t.id, t.label, t.group, t.component])).toEqual([
      ["builtin.toolbar.search", "検索欄", "find", "search"],
      ["builtin.toolbar.scope", "検索範囲の切り替え（このファイル / 全体）", "find", "scope"],
      ["builtin.toolbar.query", "条件（条件式での絞り込み）", "find", "query"],
      ["builtin.toolbar.summary", "集計", "find", "summary"],
      ["builtin.toolbar.favorites", "お気に入りのメニュー", "find", "favorites"],
      ["builtin.toolbar.shortcuts", "ツールバーに出したお気に入りのボタン", "shortcuts", "shortcuts"],
      ["builtin.toolbar.columnFilters", "列で絞り込む", "columnFilters", "columnFilters"],
      ["builtin.toolbar.rowStates.untranslated", "未翻訳のみ", "rowStates", "rowStates.untranslated"],
      ["builtin.toolbar.rowStates.issues", "問題あり", "rowStates", "rowStates.issues"],
      ["builtin.toolbar.rowStates.stale", "要確認", "rowStates", "rowStates.stale"],
      ["builtin.toolbar.rowStates.unsaved", "未保存", "rowStates", "rowStates.unsaved"],
      ["builtin.toolbar.namedFilters", "設定の filters の絞り込みのボタン", "rowStates", "namedFilters"],
      ["builtin.toolbar.rows", "行を追加・行を削除", "operations", "rows"],
      ["builtin.toolbar.bulkActions", "一括アクション", "operations", "bulkActions"],
      ["builtin.toolbar.fileActions", "アクション（リソース全体が対象のアクション）", "operations", "fileActions"],
      ["builtin.toolbar.undo", "元に戻す・やり直す", "operations", "undo"],
      ["builtin.toolbar.reload", "再読み込み", "operations", "reload"],
      ["builtin.toolbar.columns", "列（列の表示）", "view", "columns"],
      ["builtin.toolbar.languages", "言語（表示する言語）", "view", "languages"],
      ["builtin.toolbar.density", "行の高さ", "view", "density"],
      ["builtin.toolbar.issueDisplay", "検証表示", "view", "issueDisplay"],
      ["builtin.toolbar.detail", "詳細（詳細パネル）", "view", "detail"],
      ["builtin.toolbar.discard", "取り消す（未保存の変更の取り消し）", "save", "discard"],
    ]);
    expect(builtinPlugin.toolbarItems).toBe(builtinToolbarItems);
  });

  it("標準の部品は、どれもアプリに組み込みの部品で描く（プラグインのモジュールは持たない）", () => {
    expect(builtinToolbarItems.filter((t) => t.module !== undefined || t.component === undefined)).toEqual([]);
  });
});
