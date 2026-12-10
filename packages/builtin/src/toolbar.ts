import type { ToolbarItem } from "@loc-studio/sdk";

/**
 * 標準のツールバーの部品。描くのはアプリに組み込みの部品（component）で、ここでは、部品の ID、名前、並べるまとまりを登録する。
 * 設定に toolbar がないプロジェクトでは、ここに並べた順が、そのままツールバーの並びになる。
 * 「保存」と「絞り込みを解除」は、隠せない部品なので、ここには入れない（アプリがいつも出す）。
 */
export const builtinToolbarItems: ToolbarItem[] = [
  { id: "builtin.toolbar.search", label: "検索欄", group: "find", component: "search" },
  { id: "builtin.toolbar.scope", label: "検索範囲の切り替え（このファイル / 全体）", group: "find", component: "scope" },
  { id: "builtin.toolbar.query", label: "条件（条件式での絞り込み）", group: "find", component: "query" },
  { id: "builtin.toolbar.summary", label: "集計", group: "find", component: "summary" },
  { id: "builtin.toolbar.favorites", label: "お気に入りのメニュー", group: "find", component: "favorites" },
  { id: "builtin.toolbar.shortcuts", label: "ツールバーに出したお気に入りのボタン", group: "shortcuts", component: "shortcuts" },
  { id: "builtin.toolbar.columnFilters", label: "列で絞り込む", group: "columnFilters", component: "columnFilters" },
  { id: "builtin.toolbar.rowStates.untranslated", label: "未翻訳のみ", group: "rowStates", component: "rowStates.untranslated" },
  { id: "builtin.toolbar.rowStates.issues", label: "問題あり", group: "rowStates", component: "rowStates.issues" },
  { id: "builtin.toolbar.rowStates.stale", label: "要確認", group: "rowStates", component: "rowStates.stale" },
  { id: "builtin.toolbar.rowStates.unsaved", label: "未保存", group: "rowStates", component: "rowStates.unsaved" },
  { id: "builtin.toolbar.namedFilters", label: "設定の filters の絞り込みのボタン", group: "rowStates", component: "namedFilters" },
  { id: "builtin.toolbar.rows", label: "行を追加・行を削除", group: "operations", component: "rows" },
  { id: "builtin.toolbar.bulkActions", label: "一括アクション", group: "operations", component: "bulkActions" },
  { id: "builtin.toolbar.fileActions", label: "アクション（リソース全体が対象のアクション）", group: "operations", component: "fileActions" },
  { id: "builtin.toolbar.undo", label: "元に戻す・やり直す", group: "operations", component: "undo" },
  { id: "builtin.toolbar.reload", label: "再読み込み", group: "operations", component: "reload" },
  { id: "builtin.toolbar.columns", label: "列（列の表示）", group: "view", component: "columns" },
  { id: "builtin.toolbar.languages", label: "言語（表示する言語）", group: "view", component: "languages" },
  { id: "builtin.toolbar.density", label: "行の高さ", group: "view", component: "density" },
  { id: "builtin.toolbar.issueDisplay", label: "検証表示", group: "view", component: "issueDisplay" },
  { id: "builtin.toolbar.detail", label: "詳細（詳細パネル）", group: "view", component: "detail" },
  { id: "builtin.toolbar.discard", label: "取り消す（未保存の変更の取り消し）", group: "save", component: "discard" },
];
