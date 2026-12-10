"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ProjectFavorite } from "@loc-studio/sdk";
import type { ActionInfo, CellInfo, JobInfo, ProjectInfo, RowInfo, SearchHit, TreeNodeInfo } from "@loc-studio/server";
import { isRpcError, type ClientApi } from "@/lib/client/api";
import { conflictCurrent, type ConflictCurrent } from "@/lib/client/conflict";
import {
  buildLayout,
  cellIdOf,
  columnAppliesTo,
  columnLabel,
  enumOptions,
  initialPartialPins,
  initialPins,
  optionLabel,
  textColumnOf,
  type ColumnDef,
  type GridColumn,
} from "@/lib/client/model";
import { EMPTY_FILTERS, normalizeFilters, toRowFilter, type ToolbarFilters } from "@/lib/client/filters";
import { densityOf, issueDisplayOf, loadPrefs, prefsFromServer, savePrefs, type Favorite, type GridPrefs, type LastState, type SortState, type TreeViewState } from "@/lib/client/prefs";
import { StudioProvider, useToasts } from "@/components/context";
import { Grid, type CellMenuRequest, type CellOpenMode, type GridHandle, type Selection } from "@/components/grid/Grid";
import { clampSelection, collapseSelection, isMultiSelection, selectedCellCount, selectedRows, singleSelection } from "@/components/grid/selection";
import { buildCellMenu } from "@/components/cell-menu";
import { ContextMenu } from "@/components/ContextMenu";
import { BulkReviewDialog, type BulkReviewTarget } from "@/components/BulkReviewDialog";
import { useRowPages, type RowQuery } from "@/components/grid/useRowPages";
import { ResourceTree } from "@/components/ResourceTree";
import { Toolbar } from "@/components/Toolbar";
import { ColumnsMenu, FavoritesMenu, QueryPanel } from "@/components/FindBar";
import { FavoriteShortcuts, FavoritesPane } from "@/components/Favorites";
import { SummaryView } from "@/components/SummaryView";
import { ToolbarPluginItem } from "@/components/ToolbarPlugins";
import { favoriteActive, favoriteItems, normalizeSummary, toolbarHas, uiHidden, type FavoriteItem, type StudioView, type UiPartId } from "@/lib/client/ui-parts";
import { MatchActions } from "@/components/MatchActions";
import { SearchView } from "@/components/SearchView";
import { EditModal } from "@/components/EditModal";
import { CellViewDialog } from "@/components/CellViewDialog";
import { ReviewPanel } from "@/components/ReviewPanel";
import { ConflictDialog } from "@/components/ConflictDialog";
import { DetailPanel } from "@/components/DetailPanel";
import { LanguagePicker } from "@/components/LanguagePicker";
import { SettingsDialog } from "@/components/SettingsDialog";
import { PluginsDialog } from "@/components/PluginsDialog";
import { JobsIndicator, useJobs } from "@/components/Jobs";
import { GenerateDialog, type GenerateRequest } from "@/components/GenerateDialog";
import { Dialog, DialogSizeProvider } from "@/components/Dialog";
import type { DialogSizeStore } from "@/lib/client/dialog-size";
import { applyTheme } from "@/components/theme";
import { SaveConflictsDialog, type SaveConflict } from "@/components/SaveConflictsDialog";
import { PluginTrustDialog } from "@/components/PluginTrustDialog";
import { defaultRendererLoader, defaultToolbarLoader, RendererProvider, type RendererLoader, type ToolbarLoader } from "@/components/grid/renderers";
import { UserMenu } from "@/components/web/UserMenu";
import { canEdit, canRun, canRunAction, canStructure, roleLabel } from "@/lib/client/permissions";
import { StructureDialog, type StructureRequest } from "@/components/StructureDialog";
import { openExternal } from "@/lib/client/url";
import { applyUndo, moveUndo, pushUndo, type UndoEntry, type UndoStacks } from "@/lib/client/undo";

/* メイン画面: 上のバー、左のツリー、右のツールバーと表、下のステータスバー、各種ダイアログ。 */

const POLL_MS = 4000;
const DEFAULT_VISIBLE_MAX = 8;

/** Web モードのログイン中の利用者と、その操作。 */
export interface WebSession {
  user: { name: string; displayName: string; admin: boolean };
  /** password: パスワードを変えられる。proxy: 前段のプロキシが認証する。 */
  authMode: "password" | "proxy";
  onLogout(): void;
  onOpenAdmin?(): void;
}

export interface StudioProps {
  api: ClientApi;
  project: string;
  initialInfo: ProjectInfo;
  onCloseProject?(): void;
  /** Web モードのとき。 */
  web?: WebSession;
  /** 独自描画のモジュールの読み込み（テストで差し替える）。 */
  rendererLoader?: RendererLoader;
  /** ツールバーの部品のモジュールの読み込み（テストで差し替える）。 */
  toolbarLoader?: ToolbarLoader;
  /** 読み直した info が制限された状態（コードの設定が変わった）になったとき。 */
  onRestricted?(): void;
  /** 設定ファイルを信頼して開いた直後。続けて出るコードの確認に、その旨を出す。 */
  trustContinued?: boolean;
  /** 表の画面を出したとき（1 回）。 */
  onReady?(): void;
  /** 値が変わったら、プロジェクトの情報と表を読み直す（制限された状態から戻ったとき）。 */
  resumeToken?: number;
}

function firstResource(nodes: TreeNodeInfo[]): string | undefined {
  for (const n of nodes) {
    if (n.kind === "resource" && n.resource) return n.resource.id;
    const c = n.children && firstResource(n.children);
    if (c) return c;
  }
  return undefined;
}

function findNode(nodes: TreeNodeInfo[], resourceId: string): TreeNodeInfo | undefined {
  for (const n of nodes) {
    if (n.kind === "resource" && n.resource?.id === resourceId) return n;
    const c = n.children && findNode(n.children, resourceId);
    if (c) return c;
  }
  return undefined;
}

function totalUnsaved(nodes: TreeNodeInfo[]): number {
  return nodes.reduce((s, n) => s + (n.kind === "resource" ? n.unsaved ?? 0 : totalUnsaved(n.children ?? [])), 0);
}

type Conflict = { row: RowInfo; gc: GridColumn; mine: unknown; current: ConflictCurrent | undefined };

export function Studio({ api, project, initialInfo, onCloseProject, web, rendererLoader, toolbarLoader, onRestricted, trustContinued, onReady, resumeToken }: StudioProps) {
  const [info, setInfo] = useState<ProjectInfo>(initialInfo);
  // プラグインの再読み込みなどで、コードの設定を信頼し直す必要が出たら、確認の画面に戻す
  useEffect(() => {
    if (info.restricted) onRestricted?.();
  }, [info.restricted, onRestricted]);
  const mode = web ? ("web" as const) : ("local" as const);
  const studio = useMemo(() => ({ api, project, info, setInfo, mode }), [api, project, info, mode]);
  const loader = useMemo(() => rendererLoader ?? defaultRendererLoader(project), [rendererLoader, project]);
  const toolbarModules = useMemo(() => toolbarLoader ?? defaultToolbarLoader(project), [toolbarLoader, project]);
  // 画面の状態（前回開いていたリソース、絞り込み、列の表示など）を、サーバー側から読んでから表を出す。
  // 読めなければ（保存したことがない、古いサーバーなど）、ブラウザに覚えていたものを使う。
  const [initialPrefs, setInitialPrefs] = useState<GridPrefs | undefined>(undefined);
  const apiRef = useRef(api);
  apiRef.current = api;
  useEffect(() => {
    let cancelled = false;
    apiRef.current
      .uiState()
      .then(
        (r) => prefsFromServer(r.state),
        () => undefined,
      )
      .then((fromServer) => {
        if (!cancelled) setInitialPrefs(fromServer ?? loadPrefs(project));
      });
    return () => {
      cancelled = true;
    };
  }, [project]);
  if (!initialPrefs) {
    return (
      <div className="app-loading" role="status">
        読み込み中…
      </div>
    );
  }
  return (
    <StudioProvider value={studio}>
      <RendererProvider loader={loader} toolbarLoader={toolbarModules} renderers={info.renderers ?? []}>
        <StudioInner
          api={api}
          project={project}
          initialPrefs={initialPrefs}
          info={info}
          setInfo={setInfo}
          trustContinued={trustContinued === true}
          {...(onReady ? { onReady } : {})}
          {...(resumeToken !== undefined ? { resumeToken } : {})}
          {...(onCloseProject ? { onCloseProject } : {})}
          {...(web ? { web } : {})}
        />
      </RendererProvider>
    </StudioProvider>
  );
}

function StudioInner({
  api,
  project,
  initialPrefs,
  info,
  setInfo,
  onCloseProject,
  web,
  trustContinued,
  onReady,
  resumeToken,
}: {
  api: ClientApi;
  project: string;
  /** 前回の画面の状態（最初の表示に使う）。 */
  initialPrefs: GridPrefs;
  info: ProjectInfo;
  setInfo(i: ProjectInfo): void;
  onCloseProject?(): void;
  web?: WebSession;
  trustContinued?: boolean;
  onReady?(): void;
  resumeToken?: number;
}) {
  const { push, reportError } = useToasts();
  const langIds = useMemo(() => info.languages.map((l) => l.id), [info.languages]);

  // ---- 画面の状態（プロジェクトごとに覚える）
  const [prefs, setPrefs] = useState<GridPrefs>(initialPrefs);
  useEffect(() => savePrefs(project, prefs), [project, prefs]);
  // サーバー側（その PC の DB）にも保存する。アプリを起動し直したときは、ここから戻す。変更が続くあいだは待って、まとめて送る。
  const savedPrefsRef = useRef(prefs);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const flushPrefs = useCallback(() => {
    if (savedPrefsRef.current === prefsRef.current) return;
    savedPrefsRef.current = prefsRef.current;
    // 保存できなくても作業は続けられるので、通知は出さない。
    api.setUiState({ state: prefsRef.current as unknown as Record<string, unknown> }).catch((err: unknown) => console.warn("画面の状態を保存できませんでした", err));
  }, [api]);
  useEffect(() => {
    if (savedPrefsRef.current === prefs) return;
    const t = setTimeout(flushPrefs, 400);
    return () => clearTimeout(t);
  }, [prefs, flushPrefs]);
  useEffect(() => {
    // 画面を閉じる直前の変更も送る。
    window.addEventListener("pagehide", flushPrefs);
    return () => window.removeEventListener("pagehide", flushPrefs);
  }, [flushPrefs]);
  /** 前回の状態（開いていたリソース、絞り込み、並べ替え、位置）。最初の表示にだけ使う。 */
  const lastRef = useRef<LastState>(initialPrefs.last ?? {});
  const hiddenColumns = useMemo(() => prefs.hiddenColumns ?? [], [prefs.hiddenColumns]);
  const visibleLanguages = useMemo(() => {
    const v = prefs.visibleLanguages?.filter((id) => langIds.includes(id));
    return v && v.length > 0 ? v : langIds.slice(0, DEFAULT_VISIBLE_MAX);
  }, [prefs.visibleLanguages, langIds]);
  const pins = useMemo(() => (prefs.pinnedLanguages ?? initialPins(info)).filter((id) => langIds.includes(id)), [prefs.pinnedLanguages, info, langIds]);
  const partialPins = useMemo(() => prefs.partialPins ?? initialPartialPins(info), [prefs.partialPins, info]);
  // プロジェクトの設定（ui.hide）で隠した、ツールバーのほかの部品（ツリー、上下のバー、お気に入りのパネル）。
  const hide = useCallback((id: UiPartId) => uiHidden(info, id), [info]);
  // 切り替えの部品をツールバーに並べていないときは、前に選んだ見え方が残っていても、既定に戻す（戻す手段がないため）。
  const density = toolbarHas(info, "density") ? densityOf(prefs.density) : densityOf(undefined);
  const issueDisplay = toolbarHas(info, "issueDisplay") ? issueDisplayOf(prefs.issueDisplay) : issueDisplayOf(undefined);
  const showDetail = toolbarHas(info, "detail") && (prefs.showDetail ?? false);
  const widths = useMemo(() => prefs.widths ?? {}, [prefs.widths]);
  const [viewportWidth, setViewportWidth] = useState(0);

  const layout = useMemo(
    () => buildLayout({ info, visibleLanguages, pinnedLanguages: pins, partialPins, widths, viewportWidth, hiddenColumns, issueColumn: issueDisplay === "column" }),
    [info, visibleLanguages, pins, partialPins, widths, viewportWidth, hiddenColumns, issueDisplay],
  );
  // 検索結果の表示に出す列（設定の列だけ。検証の列は、表だけに出す）。
  const searchColumns = useMemo(() => layout.all.filter((c) => c.kind !== "issues"), [layout.all]);

  // ---- ツリーとリソース
  const [tree, setTree] = useState<TreeNodeInfo[]>([]);
  // ツリーを読み終えたか（読み終えて空なら、リソースの作り方を案内する）
  const [treeLoaded, setTreeLoaded] = useState(false);
  const [resourceId, setResourceId] = useState<string | undefined>();
  const [statsToken, setStatsToken] = useState(0);
  // 読み込んでいないプラグイン（信頼の確認を待っているもの）があるか。ツリーの読み込みの失敗の伝え方に使う。
  const untrustedRef = useRef(!web && info.untrustedPlugins > 0);
  untrustedRef.current = !web && info.untrustedPlugins > 0;
  const loadTree = useCallback(async () => {
    try {
      const t = await api.tree();
      setTree(t);
      setTreeLoaded(true);
      // リソースをまだ開いていなければ、前回開いていたリソース（まだあれば）か、最初のリソースを開く。
      // 最初の読み込みが失敗したあと（ツリーを出すプラグインを、まだ信頼していなかったときなど）に読めたときも、ここで開く。
      const wanted = lastRef.current.resourceId;
      setResourceId((cur) => cur ?? (wanted !== undefined && findNode(t, wanted) ? wanted : firstResource(t)));
      return t;
    } catch (err) {
      // 信頼の確認を待っているプラグインがあるあいだは、ツリーやフォーマットがまだ読み込まれていないための失敗でありうる。
      // 確認の窓と、上の案内がそのことを伝えているので、失敗の通知は重ねない（信頼すると、読み直す）。
      if (!untrustedRef.current) reportError(err, "ツリーの読み込み");
      return undefined;
    }
  }, [api, reportError]);
  useEffect(() => {
    void loadTree();
  }, [loadTree]);

  // テーマ（ローカル設定 ui.theme。info.localSettings に解決済みの値がある）
  const themeSetting = info.localSettings?.["ui.theme"];
  useEffect(() => {
    applyTheme(typeof themeSetting === "string" ? themeSetting : "light");
  }, [themeSetting]);

  // ---- 行
  const [filters, setFilters] = useState<ToolbarFilters>(() => normalizeFilters(lastRef.current.filters));
  // 表（リソース 1 つ）か、検索結果の表示（プロジェクト全体の結果）か、集計（プロジェクト全体の数）か。
  const [view, setView] = useState<StudioView>(lastRef.current.view === "search" || lastRef.current.view === "summary" ? lastRef.current.view : "grid");
  // 集計の画面の定義（言語ごとに集計するか、区切りの欄、数える条件）。
  const [summary, setSummary] = useState(() => normalizeSummary(lastRef.current.summary));
  const [groupBy, setGroupBy] = useState<string[]>(() => (Array.isArray(lastRef.current.groupBy) ? lastRef.current.groupBy.filter((g) => typeof g === "string").slice(0, 2) : []));
  // 並べ替え。リソースを切り替えたら、リソースの中の順に戻す（最初に開いたリソースでは、前回の並べ替えを保つ）。
  const [sort, setSort] = useState<SortState | null>(() => {
    const v = lastRef.current.sort;
    return v && typeof v.cellId === "string" && (v.dir === "asc" || v.dir === "desc") ? { cellId: v.cellId, dir: v.dir } : null;
  });
  const sortResourceRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const prev = sortResourceRef.current;
    sortResourceRef.current = resourceId;
    if (prev !== undefined && prev !== resourceId) setSort(null);
  }, [resourceId]);
  /** 列見出しを押すたびに、昇順、降順、解除の順に切り替える。 */
  const toggleSort = useCallback((gc: GridColumn) => {
    setSort((cur) => (cur?.cellId !== gc.cellId ? { cellId: gc.cellId, dir: "asc" } : cur.dir === "asc" ? { cellId: gc.cellId, dir: "desc" } : null));
  }, []);
  /** サービス層に送る絞り込みの条件（表、ツリーの件数、検索結果の表示で同じもの）。 */
  const rowFilter = useMemo(() => toRowFilter(filters, visibleLanguages), [filters, visibleLanguages]);
  const query: RowQuery | null = useMemo(() => {
    if (!resourceId) return null;
    const shown = (cellId: string): boolean => !cellId.includes("@") || visibleLanguages.includes(cellId.split("@")[1]!);
    return {
      resourceId,
      languages: visibleLanguages,
      ...rowFilter,
      // 表示していない言語の列での並べ替えは外す。
      ...(sort && shown(sort.cellId) ? { sort } : {}),
    };
  }, [resourceId, visibleLanguages, rowFilter, sort]);
  // 絞り込んでいるあいだは、条件に合う行の数をツリーに出す。
  const treeMatch = useMemo(() => (Object.keys(rowFilter).length > 0 ? { ...rowFilter, languages: visibleLanguages } : undefined), [rowFilter, visibleLanguages]);
  // 前回の絞り込みや並べ替えが、いまの設定に合わなくなっていたら（列がなくなったなど）、外して続ける。
  const restoredRef = useRef(Object.keys(toRowFilter(normalizeFilters(lastRef.current.filters), langIds)).length > 0 || lastRef.current.sort != null);
  const onRowsError = useCallback(
    (err: unknown) => {
      if (restoredRef.current && (isRpcError(err, "invalid") || isRpcError(err, "not-found"))) {
        restoredRef.current = false;
        setFilters(EMPTY_FILTERS);
        setSort(null);
        push("warning", "前回の絞り込み・並べ替えが現在の設定に合わないため解除しました");
        return;
      }
      reportError(err, "行の読み込み");
    },
    [reportError, push],
  );
  const rows = useRowPages(api, query, onRowsError);
  useEffect(() => {
    if (rows.loaded) restoredRef.current = false;
  }, [rows.loaded]);

  // 選んでいるセルとスクロールの位置。最初に開いたリソースが前回と同じなら、前回の位置から始める。
  const [selection, setSelection] = useState<Selection>(() => {
    const sc = lastRef.current.scroll;
    return sc && Number.isInteger(sc.row) && Number.isInteger(sc.col) && sc.row >= 0 && sc.col >= 0 ? { row: sc.row, col: sc.col, anchor: sc.row } : { row: 0, col: 0, anchor: 0 };
  });
  const [restoreScroll, setRestoreScroll] = useState(lastRef.current.scroll);
  const scrollPosRef = useRef({ top: lastRef.current.scroll?.top ?? 0, left: lastRef.current.scroll?.left ?? 0 });
  const [scrollTick, setScrollTick] = useState(0);
  const onGridScrolled = useCallback((top: number, left: number) => {
    scrollPosRef.current = { top, left };
    setScrollTick((t) => t + 1);
  }, []);
  const selectionResourceRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    const prev = selectionResourceRef.current;
    selectionResourceRef.current = resourceId;
    if (prev === undefined) {
      // 最初に開いたリソースが前回と違えば、前回の位置は使わない。
      if (resourceId !== undefined && lastRef.current.scroll?.resourceId !== resourceId) {
        setSelection({ row: 0, col: 0, anchor: 0 });
        setRestoreScroll(undefined);
        scrollPosRef.current = { top: 0, left: 0 };
      }
      return;
    }
    if (prev === resourceId) return;
    setSelection({ row: 0, col: 0, anchor: 0 });
    setRestoreScroll(undefined);
    scrollPosRef.current = { top: 0, left: 0 };
  }, [resourceId]);
  // ツリーの見え方（たたんだフォルダ、名前の絞り込み、「該当ありだけ」）。
  const [treeView, setTreeView] = useState<TreeViewState | undefined>(lastRef.current.tree);
  // いまの状態を、前回の状態として覚える（開いているリソース、絞り込み、並べ替え、画面、位置、ツリーの見え方）。
  useEffect(() => {
    if (!resourceId) return;
    const last: LastState = {
      resourceId,
      filters,
      sort,
      view,
      groupBy,
      summary,
      ...(treeView ? { tree: treeView } : {}),
      scroll: { resourceId, top: scrollPosRef.current.top, left: scrollPosRef.current.left, row: selection.row, col: selection.col },
    };
    setPrefs((p) => ({ ...p, last }));
  }, [resourceId, filters, sort, view, groupBy, summary, selection.row, selection.col, scrollTick, treeView]);
  const gridRef = useRef<GridHandle>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // ---- 他の人の変更（共有 DB）と自分の別ウィンドウの変更を数秒ごとに確かめる
  const seqRef = useRef({ changeSeq: info.changeSeq, localSeq: -1 });
  const [detailToken, setDetailToken] = useState(0);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const refreshAll = useCallback(() => {
    rowsRef.current.refresh();
    void loadTree();
    setStatsToken((t) => t + 1);
    setDetailToken((t) => t + 1);
  }, [loadTree]);
  // 表の画面を出したことを伝える（作業の途中で制限された状態になったとき、この画面を残すかどうかの判断に使う）
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  useEffect(() => {
    onReadyRef.current?.();
  }, []);
  // 制限された状態から戻ったら、プロジェクトの情報と表を読み直す（開いている編集欄はそのまま）
  const resumeRef = useRef(resumeToken);
  useEffect(() => {
    if (resumeRef.current === resumeToken) return;
    resumeRef.current = resumeToken;
    api
      .info()
      .then((i) => {
        setInfo(i);
        if (!web && i.untrustedPlugins > 0 && !i.restricted) setTrustOpen(true);
        refreshAll();
      })
      .catch((err: unknown) => reportError(err, "プロジェクトの再読み込み"));
  }, [resumeToken, api, web, refreshAll, reportError]);
  useEffect(() => {
    const poll = () => {
      if (document.visibilityState === "hidden") return;
      api
        .changes({ since: seqRef.current.changeSeq })
        .then((c) => {
          const prevLocal = seqRef.current.localSeq;
          const changed = c.changed || c.changeSeq !== seqRef.current.changeSeq || (prevLocal >= 0 && c.localSeq !== prevLocal);
          seqRef.current = { changeSeq: c.changeSeq, localSeq: c.localSeq };
          if (changed) refreshAll();
        })
        .catch((err: unknown) => {
          // 接続が切れたときに通知を出し続けないよう、ネットワークの失敗はコンソールだけ
          if (isRpcError(err, "network")) console.warn(err);
          else reportError(err, "変更の確認");
        });
    };
    // 開いた直後に 1 回確かめて、比べる基準（この PC での変更の番号）を取っておく。
    // 最初の確認を数秒後まで待つと、そのあいだの変更（開いてすぐに設定を保存した、など）に気づけない。
    poll();
    const t = setInterval(poll, POLL_MS);
    return () => clearInterval(t);
  }, [api, refreshAll, reportError]);

  // ---- ダイアログ
  const [edit, setEdit] = useState<{ rowIndex: number; gc: GridColumn } | null>(null);
  // セルを開く画面（見比べる画面、値だけの画面、独自描画の画面）。
  const [cellView, setCellView] = useState<{ rowIndex: number; gc: GridColumn; mode: CellOpenMode } | null>(null);
  const [review, setReview] = useState<{ rowKey: string; gc: GridColumn; verdict?: string } | null>(null);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [langPicker, setLangPicker] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [pluginsOpen, setPluginsOpen] = useState(false);
  const [problemsOpen, setProblemsOpen] = useState(false);
  // 開いているファイルの検証の結果の数（下のバーに出す）。統計を読み直すときに、合わせて読み直す。
  const [resourceIssues, setResourceIssues] = useState<{ resourceId: string; error: number; warning: number; info: number } | null>(null);
  const showResourceIssues = !hide("status.resourceIssues");
  useEffect(() => {
    // 下のバーに出さないプロジェクトでは、そのための集計を読まない。
    if (!resourceId || !showResourceIssues) return;
    let cancelled = false;
    api
      .stats({ resourceIds: [resourceId] })
      .then(([s]) => {
        if (!cancelled && s) setResourceIssues({ resourceId, ...s.issues });
      })
      .catch(() => {
        // 数を出せないだけで、ほかの操作には響かない（ツリーの統計の失敗は、ツリーが知らせる）。
        if (!cancelled) setResourceIssues(null);
      });
    return () => {
      cancelled = true;
    };
  }, [api, resourceId, statsToken, showResourceIssues]);
  const [generate, setGenerate] = useState<GenerateRequest | null>(null);
  const [saveConflicts, setSaveConflicts] = useState<SaveConflict[] | null>(null);
  const [confirmDiscardAll, setConfirmDiscardAll] = useState(false);
  const [structure, setStructure] = useState<StructureRequest | null>(null);
  // 信頼していないプラグインがあれば、開いたときに最初に確認する
  // Web モードではプラグインの確認は出さない（置いたのは管理者）
  const [trustOpen, setTrustOpen] = useState(!web && info.untrustedPlugins > 0);
  // 右クリックのメニューと、レビューの一括の投稿
  const [cellMenu, setCellMenu] = useState<CellMenuRequest | null>(null);
  const [bulkReview, setBulkReview] = useState<{ column: ColumnDef; targets: BulkReviewTarget[] } | null>(null);
  const anyDialog =
    edit || review || bulkReview || conflict || langPicker || settingsOpen || pluginsOpen || problemsOpen || generate || saveConflicts || confirmDiscardAll || structure || trustOpen;

  const onJobFinished = useCallback(
    (job: JobInfo) => {
      push(job.status === "done" ? "success" : job.status === "failed" ? "error" : "info", `${job.label}: ${job.status === "done" ? "完了" : job.status === "failed" ? `失敗 ${job.error ?? ""}` : "取消"}`);
      refreshAll();
    },
    [push, refreshAll],
  );
  const jobs = useJobs(onJobFinished);

  // ---- 元に戻す・やり直す（自分が画面で変えた列の値と、確定した本文）
  const [undoStacks, setUndoStacks] = useState<UndoStacks>({ undo: [], redo: [] });
  const undoBusy = useRef(false);
  const recordUndo = useCallback((entry: UndoEntry) => setUndoStacks((s) => pushUndo(s, entry)), []);
  const languageLabel = useCallback((id: string | undefined) => (id === undefined ? "" : (info.languages.find((l) => l.id === id)?.label ?? id)), [info.languages]);
  /** 記録の説明（「UI_OK の テキスト（日本語）」など）。 */
  const cellLabel = useCallback(
    (key: string, gc: GridColumn) => `${key} の ${columnLabel(gc.col)}${gc.language ? `（${languageLabel(gc.language)}）` : ""}`,
    [languageLabel],
  );
  const runUndo = useCallback(
    async (direction: "undo" | "redo") => {
      const stack = direction === "undo" ? undoStacks.undo : undoStacks.redo;
      const entry = stack[stack.length - 1];
      if (!entry || undoBusy.current) return;
      undoBusy.current = true;
      try {
        const r = await applyUndo(api, entry, direction);
        setUndoStacks((s) => moveUndo(s, direction));
        refreshAll();
        const verb = direction === "undo" ? "元に戻しました" : "やり直しました";
        if (r.errors.length > 0) {
          push("error", `${entry.label}: ${r.errors.length} 件を${direction === "undo" ? "元に戻せませんでした" : "やり直せませんでした"}（${r.errors[0]}）`);
        } else if (r.skipped.length > 0) {
          push("warning", `${entry.label}: ${r.applied} 件を${verb}（${r.skipped.length} 件は後続の変更があるためスキップ: ${r.skipped.slice(0, 3).join("、")}${r.skipped.length > 3 ? " など" : ""}）`);
        } else {
          push("success", `${verb}: ${entry.label}`);
        }
      } finally {
        undoBusy.current = false;
      }
    },
    [api, undoStacks, refreshAll, push],
  );

  // ---- 書き込み
  const patchRow = rows.patchRow;
  const patchCells = useCallback(
    (key: string, cells: Record<string, CellInfo>) => {
      patchRow(key, cells);
      setDetailToken((t) => t + 1);
    },
    [patchRow],
  );

  const setCellValue = useCallback(
    async (row: RowInfo, gc: GridColumn, value: unknown, expectedVersion?: number): Promise<CellInfo | undefined> => {
      if (!resourceId) return undefined;
      const version = expectedVersion ?? row.cells[gc.cellId]?.version;
      try {
        const cell = await api.setCell({ resourceId, key: row.key, cellId: gc.cellId, value, ...(version !== undefined ? { expectedVersion: version } : {}) });
        recordUndo({ resourceId, label: cellLabel(row.key, gc), changes: [{ kind: "cell", key: row.key, cellId: gc.cellId, before: row.cells[gc.cellId]?.value ?? null, after: cell.value ?? null }] });
        patchCells(row.key, { [gc.cellId]: cell });
        setStatsToken((t) => t + 1);
        return cell;
      } catch (err) {
        if (isRpcError(err, "conflict")) {
          setConflict({ row, gc, mine: value, current: conflictCurrent(err.data) });
          return undefined;
        }
        reportError(err, `${columnLabel(gc.col)} を変更できませんでした`);
        return undefined;
      }
    },
    [api, resourceId, patchCells, reportError, recordUndo, cellLabel],
  );

  const onEnumChoose = useCallback((row: RowInfo, gc: GridColumn, value: string) => void setCellValue(row, gc, value), [setCellValue]);
  const onCommitMeta = useCallback((row: RowInfo, gc: GridColumn, value: unknown) => void setCellValue(row, gc, value), [setCellValue]);
  const onReviewChoose = useCallback((row: RowInfo, gc: GridColumn, verdict: string) => setReview({ rowKey: row.key, gc, verdict }), []);
  const onOpenReview = useCallback((row: RowInfo, gc: GridColumn) => setReview({ rowKey: row.key, gc }), []);
  /** キーのセルのダブルクリック: 右クリックのメニューの「キーを変更…」と同じ窓を、その行のキーで開く。できない役割の人には、理由を知らせる。 */
  const onRenameKey = useCallback(
    (row: RowInfo) => {
      if (!resourceId) return;
      const allowed = canStructure(info);
      if (!allowed.ok) return push("info", allowed.reason ?? "キーは変更できません");
      setStructure({ kind: "rename", resourceId, key: row.key });
    },
    [resourceId, info, push],
  );

  /** 選んでいるセルのある行（行番号の小さい順）。まだ読み込んでいない行は、読み込む。 */
  const selectedRowInfos = useCallback(async (): Promise<RowInfo[]> => {
    const out: RowInfo[] = [];
    for (const i of selectedRows(selection)) {
      const r = rowsRef.current.getRow(i) ?? (await rowsRef.current.loadRow(i));
      if (r) out.push(r);
    }
    return out;
  }, [selection]);

  /** 選んでいるセルのある行のキー（行番号の小さい順）。まだ読み込んでいない行は、読み込む。 */
  const selectedKeys = useCallback(async (): Promise<string[]> => {
    const keys: string[] = [];
    for (const i of selectedRows(selection)) {
      const r = rowsRef.current.getRow(i) ?? (await rowsRef.current.loadRow(i));
      if (r) keys.push(r.key);
    }
    return keys;
  }, [selection]);

  const onGenerate = useCallback(
    (row: RowInfo, gc: GridColumn) => {
      if (!resourceId) return;
      setGenerate({ column: gc.col, resourceId, keys: [row.key], languages: gc.language ? [gc.language] : visibleLanguages, scope: "cell" });
    },
    [resourceId, visibleLanguages],
  );

  /** アクションの結果の open。ファイルはデスクトップ版なら開き、ブラウザではパスを見せてコピーできるようにする。 */
  const openResult = useCallback(
    (open: NonNullable<Awaited<ReturnType<ClientApi["runAction"]>>["open"]>) => {
      if ("url" in open) {
        // http / https だけを開く。ほかの形式は開かずに文字として知らせる
        if (!openExternal(open.url)) push("warning", `サポートされていない URL 形式のため開けませんでした: ${String(open.url).slice(0, 200)}`);
        return;
      }
      const label = `${open.file}${open.line ? `:${open.line}` : ""}`;
      const opener = window.locStudio?.openPath;
      if (opener) {
        Promise.resolve(opener(open.file, open.line)).catch((err: unknown) => reportError(err, `開けませんでした: ${label}`));
        return;
      }
      push("info", `ファイル: ${label}`, {
        label: "パスをコピー",
        run: () => {
          navigator.clipboard
            ?.writeText(open.file)
            .then(() => push("success", "パスをコピーしました"))
            .catch((err: unknown) => reportError(err, "コピーできませんでした"));
        },
      });
    },
    [push, reportError],
  );

  const runAction = useCallback(
    async (action: ActionInfo, keys: string[], gc?: GridColumn) => {
      if (!resourceId) return;
      try {
        const textCol = textColumnOf(info);
        // cell が対象のアクションには cellId が要る。アクション列のボタンはその言語の本文を対象にする。
        const cellId =
          gc && action.target === "cell"
            ? gc.kind === "actions" && gc.language && textCol
              ? cellIdOf(textCol, gc.language)
              : gc.cellId
            : gc && action.target === "column"
              ? gc.cellId
              : undefined;
        const res = await api.runAction({
          actionId: action.id,
          resourceId,
          ...(keys.length ? { keys } : {}),
          ...(cellId ? { cellId } : {}),
          ...(gc?.language ? { language: gc.language } : {}),
        });
        if (res.jobId) {
          jobs.track(res.jobId);
          push("info", `${action.label} をジョブとして開始しました`);
        } else {
          push("success", res.message ?? `${action.label}: ${res.patched} 件を更新しました`);
        }
        for (const e of res.errors ?? []) push("warning", e);
        if (res.open) openResult(res.open);
        if (res.patched > 0) refreshAll();
      } catch (err) {
        reportError(err, `${action.label} を実行できませんでした`);
      }
    },
    [api, resourceId, info, jobs, push, refreshAll, reportError, openResult],
  );
  const onRunAction = useCallback((row: RowInfo, gc: GridColumn, action: ActionInfo) => void runAction(action, [row.key], gc), [runAction]);
  /** 列の open で選んだアクションを、開いたセルに実行する。使えないときは、理由を知らせる。 */
  const onOpenAction = useCallback(
    (row: RowInfo, gc: GridColumn, actionId: string) => {
      const action = info.actions.find((a) => a.id === actionId);
      if (!action) return push("warning", `アクション "${actionId}" はこのプロジェクトで利用できません（設定の actions を確認してください）`);
      const allowed = canRunAction(info, action.id);
      if (!allowed.ok) return push("info", allowed.reason ?? `${action.label} は実行できません`);
      void runAction(action, [row.key], gc);
    },
    [info, push, runAction],
  );
  /**
   * 本文の編集画面を開く。本文の列でないセルから開いたとき（列の open が "edit"、見比べる画面の「本文を編集」）は、
   * その言語の本文を編集する。
   */
  const openEditor = useCallback(
    (rowIndex: number, gc: GridColumn) => {
      const textColumn = textColumnOf(info);
      if (gc.language === undefined || !textColumn || !columnAppliesTo(textColumn, gc.language)) {
        return push("info", "この言語には本文列がないため、編集画面を開けません");
      }
      setCellView(null);
      setEdit({ rowIndex, gc: gc.kind === "text" ? gc : { ...gc, col: textColumn, kind: "text", cellId: cellIdOf(textColumn, gc.language) } });
    },
    [info, push],
  );
  const openCellView = useCallback((rowIndex: number, gc: GridColumn, mode: CellOpenMode) => setCellView({ rowIndex, gc, mode }), []);

  const save = useCallback(async () => {
    if (!resourceId) return;
    try {
      const res = await api.save({ resourceId });
      if (res.conflicts.length > 0) {
        push("warning", `${res.saved} 件を保存しました（${res.conflicts.length} 件は外部変更との競合により未保存）`);
        setSaveConflicts(res.conflicts);
      } else push("success", res.saved > 0 ? `${res.saved} 件を保存しました` : "保存する変更はありません");
      refreshAll();
    } catch (err) {
      reportError(err, "保存できませんでした");
    }
  }, [api, resourceId, push, refreshAll, reportError]);

  const saveAll = useCallback(async () => {
    try {
      const res = await api.saveAll();
      push(res.conflicts ? "warning" : "success", `${res.resources} 個のリソースに ${res.saved} 件を保存しました${res.conflicts ? `（競合 ${res.conflicts} 件は未保存）` : ""}`);
      if (res.conflictList.length > 0) setSaveConflicts(res.conflictList);
      refreshAll();
    } catch (err) {
      reportError(err, "すべて保存できませんでした");
    }
  }, [api, push, refreshAll, reportError]);

  // ---- 全体のキー操作
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const k = e.key.toLowerCase();
      // 元に戻す（Ctrl+Z）・やり直す（Ctrl+Y、Ctrl+Shift+Z）。入力欄の中では、入力欄の元に戻すに任せる。
      if (k === "z" || k === "y") {
        const target = e.target as HTMLElement | null;
        if (anyDialog || target?.closest?.("input, textarea, select, [contenteditable='true']")) return;
        e.preventDefault();
        void runUndo(k === "y" || e.shiftKey ? "redo" : "undo");
        return;
      }
      if (k === "f" && e.shiftKey) {
        e.preventDefault();
        // プロジェクト全体から探す: 検索の範囲を「全体」にして、検索欄に入る（専用の窓は開かない）。
        if (!anyDialog) {
          setView("search");
          searchRef.current?.focus();
          searchRef.current?.select();
        }
        return;
      }
      if (k === "s") {
        e.preventDefault();
        if (edit) {
          // 編集中の本文はまだドラフトになっていないので、確定してから保存してもらう
          push("info", "編集中の本文を確定（Ctrl+Enter）してから保存してください");
          return;
        }
        if (e.shiftKey) void saveAll();
        else void save();
      } else if (k === "f" && !anyDialog) {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save, saveAll, anyDialog, edit, push, runUndo]);

  // 絞り込みで行が減ったら、選択を範囲の中に戻す
  useEffect(() => {
    if (!rows.loaded) return;
    setSelection((s) => clampSelection(s, rows.total, Number.MAX_SAFE_INTEGER));
  }, [rows.total, rows.loaded]);
  // 列を隠したり言語を減らしたりして列が減ったら、選択を残っている列に戻す
  useEffect(() => {
    setSelection((s) => clampSelection(s, Number.MAX_SAFE_INTEGER, layout.all.length));
  }, [layout.all.length]);

  // ---- 言語の表示とピン
  const updatePrefs = useCallback((patch: Partial<GridPrefs>) => setPrefs((p) => ({ ...p, ...patch })), []);
  // ダイアログの大きさ（利用者が端をドラッグして変えたもの）も、画面の状態として覚える。
  const dialogSizes = useMemo<DialogSizeStore>(
    () => ({
      // 形の確かめ（古い状態、壊れた状態）は、ダイアログの側でする。
      get: (key) => prefsRef.current.dialogSizes?.[key],
      set: (key, size) =>
        setPrefs((p) => {
          const next = { ...(p.dialogSizes ?? {}) };
          if (size) next[key] = size;
          else delete next[key];
          return { ...p, dialogSizes: next };
        }),
    }),
    [],
  );
  const togglePin = useCallback(
    (lang: string, part?: "pinned" | "rest") => {
      const nextPartial = { ...partialPins };
      delete nextPartial[lang];
      if (part === "rest") {
        // 一部だけ固定していた言語の、残りの列も固定する
        updatePrefs({ pinnedLanguages: pins.includes(lang) ? pins : [...pins, lang], partialPins: nextPartial });
        return;
      }
      updatePrefs({ pinnedLanguages: pins.includes(lang) ? pins.filter((p) => p !== lang) : [...pins, lang], partialPins: nextPartial });
    },
    [pins, partialPins, updatePrefs],
  );
  const hideLanguage = useCallback(
    (lang: string) => {
      if (visibleLanguages.length <= 1) return push("info", "少なくとも 1 つの言語を表示する必要があります");
      updatePrefs({ visibleLanguages: visibleLanguages.filter((l) => l !== lang), pinnedLanguages: pins.filter((p) => p !== lang) });
    },
    [visibleLanguages, pins, updatePrefs, push],
  );
  const onResize = useCallback((cellId: string, width: number) => setPrefs((p) => ({ ...p, widths: { ...(p.widths ?? {}), [cellId]: width } })), []);


  // ---- プロジェクト全体の結果（検索の範囲が「全体」のときの表）の行へ移る
  // index: 絞り込みを保ったまま移るときの、そのリソースで条件に合う行のうち何番目か。
  const [pendingJump, setPendingJump] = useState<(SearchHit & { index?: number }) | null>(null);
  /** 検索結果の表示の結果の行へ移る。絞り込みは保つ（並べ替えは、行の位置を決めるために外す）。 */
  const jumpToMatch = useCallback((target: { resourceId: string; key: string; index: number }) => {
    setSort(null);
    setView("grid");
    setResourceId(target.resourceId);
    setPendingJump({ resourceId: target.resourceId, key: target.key, snippet: target.key, index: target.index });
  }, []);
  useEffect(() => {
    const hit = pendingJump;
    if (!hit || resourceId !== hit.resourceId || !rows.loaded || !query) return;
    if (hit.language && !query.languages.includes(hit.language)) return; // 言語の表示が反映されるのを待つ
    setPendingJump(null);
    void (async () => {
      try {
        // 絞り込みを保って移るときは、条件に合う行の中での位置。そうでなければ、リソースの中での位置。
        let idx = hit.index ?? (await api.rowDetail({ resourceId: hit.resourceId, key: hit.key })).row.index;
        const r = await rowsRef.current.loadRow(idx);
        if (r?.key !== hit.key) idx = rowsRef.current.findIndex(hit.key);
        if (idx < 0) {
          push("warning", `${hit.key} の行が見つかりませんでした`);
          return;
        }
        let col = hit.language ? layout.all.findIndex((c) => c.kind === "text" && c.language === hit.language) : -1;
        if (col < 0) col = Math.max(0, layout.all.findIndex((c) => c.kind === "key"));
        setSelection({ row: idx, col, anchor: idx });
        requestAnimationFrame(() => {
          gridRef.current?.scrollToCell(idx, col);
          gridRef.current?.focus();
        });
      } catch (err) {
        reportError(err, "検索結果の行へ移動できませんでした");
      }
    })();
  }, [pendingJump, resourceId, rows.loaded, query, layout, api, push, reportError]);

  // ---- お気に入りの条件（この PC に保存）
  const favorites = useMemo(() => prefs.favorites ?? [], [prefs.favorites]);
  const saveFavorite = useCallback(
    (name: string, includeColumns: boolean, toolbar: boolean) => {
      const favorite: Favorite = {
        id: name,
        name,
        filters,
        sort,
        view,
        groupBy,
        // 集計の画面で保存したら、集計の定義も覚える。
        ...(view === "summary" ? { summary } : {}),
        ...(toolbar ? { toolbar: true } : {}),
        ...(includeColumns ? { columns: { hidden: hiddenColumns, languages: visibleLanguages } } : {}),
      };
      // 同じ名前があれば置き換える。
      updatePrefs({ favorites: [...favorites.filter((f) => f.name !== name), favorite] });
      push("success", `お気に入り「${name}」を保存しました`);
    },
    [filters, sort, view, groupBy, summary, hiddenColumns, visibleLanguages, favorites, updatePrefs, push],
  );
  const applyFavorite = useCallback(
    (f: Favorite) => {
      setFilters(normalizeFilters(f.filters));
      setSort(f.sort && typeof f.sort.cellId === "string" ? f.sort : null);
      setView(f.view === "search" || f.view === "summary" ? f.view : "grid");
      setGroupBy(Array.isArray(f.groupBy) ? f.groupBy.slice(0, 2) : []);
      if (f.view === "summary") setSummary(normalizeSummary(f.summary));
      if (f.columns) {
        const languages = f.columns.languages.filter((l) => langIds.includes(l));
        updatePrefs({ hiddenColumns: f.columns.hidden, ...(languages.length > 0 ? { visibleLanguages: languages } : {}) });
      }
    },
    [langIds, updatePrefs],
  );
  // ---- プロジェクトのお気に入り（設定の favorites）と、ツールバーのボタン、ツリーの上のパネル
  /**
   * プロジェクトのお気に入りを当てる。決めるのは、条件式と画面（集計なら集計の定義）と、表示する言語。
   * 列の値や行の状態の絞り込みは、そのまま残す（お気に入りの条件に、列の値の絞り込みを重ねられるように）。
   */
  const applyProjectFavorite = useCallback(
    (f: ProjectFavorite) => {
      setFilters((cur) => ({ ...cur, where: f.where ?? "", builder: null }));
      const next = f.view ?? "grid";
      setView(next);
      if (next === "summary") setSummary(normalizeSummary(f.summary));
      const languages = (f.languages ?? []).filter((l) => langIds.includes(l));
      if (languages.length > 0) updatePrefs({ visibleLanguages: languages });
    },
    [langIds, updatePrefs],
  );
  const allFavorites = useMemo(() => favoriteItems(info.favorites, favorites), [info.favorites, favorites]);
  const activeFavorites = useMemo(() => {
    const state = { filters, view, summary, visibleLanguages };
    return new Set(allFavorites.filter((item) => favoriteActive(item, state)).map((item) => item.key));
  }, [allFavorites, filters, view, summary, visibleLanguages]);
  /** ツールバーのボタンと、パネルの項目を押した。効いていなければ当て、効いていれば解除する（表に戻る）。 */
  const toggleFavorite = useCallback(
    (item: FavoriteItem) => {
      if (!activeFavorites.has(item.key)) {
        if (item.project) applyProjectFavorite(item.project);
        else if (item.local) applyFavorite(item.local);
        return;
      }
      // プロジェクトのお気に入りは条件式だけを外す。この PC のお気に入りは、覚えた絞り込みの全体を外す。
      if (item.project) setFilters((cur) => ({ ...cur, where: "", builder: null }));
      else setFilters((cur) => ({ ...EMPTY_FILTERS, issueLevel: cur.issueLevel }));
      setView("grid");
    },
    [activeFavorites, applyProjectFavorite, applyFavorite],
  );
  const toolbarFavorites = useMemo(() => allFavorites.filter((item) => item.toolbar), [allFavorites]);
  // お気に入りのパネルは、プロジェクトのお気に入りがあれば、はじめから出す（利用者が閉じたら、閉じたまま）。
  const showFavoritesPane = !hide("sidebar.favorites") && allFavorites.length > 0 && (prefs.showFavorites ?? (info.favorites ?? []).length > 0);
  /** 条件式をサーバーで確かめる（リソースは読まない）。正しければ null。 */
  const validateWhere = useCallback(
    async (where: string): Promise<string | null> => {
      try {
        await api.query({ languages: visibleLanguages, resourceIds: [], where, limit: 0 });
        return null;
      } catch (err) {
        return err instanceof Error ? err.message : String(err);
      }
    },
    [api, visibleLanguages],
  );

  const resourceNames = useMemo(() => {
    const map = new Map<string, string>();
    const walk = (nodes: TreeNodeInfo[]) =>
      nodes.forEach((n) => {
        if (n.kind === "resource" && n.resource) map.set(n.resource.id, n.resource.path);
        if (n.children) walk(n.children);
      });
    walk(tree);
    return map;
  }, [tree]);

  const reload = useCallback(async () => {
    if (!resourceId) return;
    try {
      await api.reloadResource({ resourceId });
      push("success", "リソースを再読み込みしました");
      refreshAll();
    } catch (err) {
      reportError(err, "再読み込みできませんでした");
    }
  }, [api, resourceId, push, refreshAll, reportError]);

  const discardKeys = useCallback(
    async (keys?: string[]) => {
      if (!resourceId) return;
      try {
        const res = await api.discardDrafts({ resourceId, ...(keys ? { keys } : {}) });
        push("success", `未保存の変更を取り消しました（残り ${res.unsaved} 件）`);
        refreshAll();
      } catch (err) {
        reportError(err, "取り消せませんでした");
      }
    },
    [api, resourceId, push, refreshAll, reportError],
  );

  const columnActions = useCallback(
    (gc: GridColumn) =>
      info.actions.filter(
        (a) =>
          // 検証の列は、設定の列ではないので、列のアクションを出さない。
          gc.kind !== "issues" &&
          a.target === "column" &&
          (!a.columns || a.columns.includes(gc.col.id)) &&
          (!a.languages || gc.language === undefined || a.languages.includes(gc.language)),
      ),
    [info.actions],
  );
  const onColumnAction = useCallback((gc: GridColumn, a: ActionInfo) => void runAction(a, [], gc), [runAction]);
  const fileActions = useMemo(() => info.actions.filter((a) => a.target === "file"), [info.actions]);

  const setWatching = jobs.setWatching;
  const onJobsOpen = useCallback((o: boolean) => setWatching(o ? 1 : 0), [setWatching]);

  // ---- 表示用の値
  const unsavedTotal = totalUnsaved(tree);
  const currentNode = resourceId ? findNode(tree, resourceId) : undefined;
  const currentUnsaved = currentNode?.unsaved ?? 0;
  const selRow = rows.getRow(selection.row);
  const selCol = layout.all[selection.col];
  const selectedRowCount = useMemo(() => selectedRows(selection).length, [selection]);
  const selectedCells = useMemo(() => selectedCellCount(selection), [selection]);
  const multi = isMultiSelection(selection);
  const problemCount = info.warnings.length + info.pluginErrors.length + rows.diagnostics.length;
  const errorCount = info.pluginErrors.length + rows.diagnostics.filter((d) => d.severity === "error").length;
  const textCol = textColumnOf(info);

  return (
    <DialogSizeProvider value={dialogSizes}>
    <div className="app">
      <header className="topbar">
        <div className="brand" title={info.root}>
          <span className="logo" aria-hidden="true">
            ◧
          </span>
          <span className="project-name">{info.name}</span>
        </div>
        {onCloseProject && (
          <button type="button" className="btn small ghost" onClick={onCloseProject}>
            {web ? "プロジェクト一覧" : "別のプロジェクト"}
          </button>
        )}
        {web && info.permissions && (
          <span className="badge" title={info.permissions.languages ? `担当言語: ${info.permissions.languages.join(", ")}` : "すべての言語"}>
            {roleLabel(info)}
            {info.permissions.languages ? `（${info.permissions.languages.join(", ")}）` : ""}
          </span>
        )}
        <span className="tb-grow" />
        {web ? (
          <UserMenu session={web} />
        ) : (
          <span className="user" title={`ユーザー名（${info.user.locked ? "プロジェクト設定で固定" : "ローカル設定で変更可"}）`}>
            👤 {info.user.name}
          </span>
        )}
        <button
          type="button"
          className="btn small topbar-btn"
          disabled={unsavedTotal === 0 || !canEdit(info).ok}
          onClick={() => void saveAll()}
          title={canEdit(info).reason ?? "すべて保存（Ctrl+Shift+S）"}
        >
          すべて保存{unsavedTotal > 0 ? `（${unsavedTotal}）` : ""}
        </button>
        <JobsIndicator jobs={jobs.jobs} active={jobs.active} onCancel={(id) => void jobs.cancel(id)} onOpenChange={onJobsOpen} />
        {!hide("topbar.plugins") && (
          <button type="button" className="btn small topbar-btn" onClick={() => setPluginsOpen(true)}>
            プラグイン{info.pluginErrors.length > 0 && <span className="count-badge err">{info.pluginErrors.length}</span>}
          </button>
        )}
        <button type="button" className="btn small topbar-btn" aria-label="設定" title="プロジェクト設定・ローカル設定を開く" onClick={() => setSettingsOpen(true)}>
          <span aria-hidden="true">⚙</span> 設定
        </button>
      </header>
      {!web && info.untrustedPlugins > 0 && !trustOpen && (
        <div className="trust-banner" role="status">
          <span>
            ⚠ 未信頼のプラグインが {info.untrustedPlugins} 件あります。対象のバリデータ・列・アクションなどは無効です。
          </span>
          <button type="button" className="btn small" onClick={() => setTrustOpen(true)}>
            確認する
          </button>
        </div>
      )}
      <div className="main">
        <div className="sidebar">
        {showFavoritesPane && <FavoritesPane items={allFavorites} active={activeFavorites} onToggle={toggleFavorite} onHide={() => updatePrefs({ showFavorites: false })} />}
        <ResourceTree
          nodes={tree}
          selected={resourceId}
          onSelect={setResourceId}
          statsToken={statsToken}
          match={treeMatch}
          initialView={lastRef.current.tree}
          onViewChange={setTreeView}
          onError={(err) => reportError(err, "進捗の読み込み")}
          {...(hide("tree.create") ? {} : { onCreate: () => setStructure({ kind: "resource", ...(resourceId ? { near: resourceId } : {}) }) })}
          createDisabledReason={canStructure(info).reason}
        />
        </div>
        <section className="content" aria-label="表">
          <Toolbar
            columns={info.columns}
            languages={info.languages}
            visibleLanguages={visibleLanguages}
            filters={filters}
            onFilters={setFilters}
            namedFilters={info.filters}
            onOpenLanguages={() => setLangPicker(true)}
            density={density}
            onDensity={(d) => updatePrefs({ density: d })}
            issueDisplay={issueDisplay}
            onIssueDisplay={(d) => updatePrefs({ issueDisplay: d })}
            unsaved={currentUnsaved}
            onSave={() => void save()}
            showDetail={showDetail}
            onToggleDetail={() => updatePrefs({ showDetail: !showDetail })}
            searchRef={searchRef}
            scope={view === "grid" ? "resource" : "project"}
            onScope={(scope) => setView(scope === "project" ? "search" : "grid")}
            fileActions={fileActions}
            onFileAction={(a) => void runAction(a, [])}
            onReload={() => void reload()}
            undo={{
              ...(undoStacks.undo.length > 0 ? { undoLabel: undoStacks.undo[undoStacks.undo.length - 1]!.label } : {}),
              ...(undoStacks.redo.length > 0 ? { redoLabel: undoStacks.redo[undoStacks.redo.length - 1]!.label } : {}),
              onUndo: () => void runUndo("undo"),
              onRedo: () => void runUndo("redo"),
            }}
            onDiscardAll={() => setConfirmDiscardAll(true)}
            {...(resourceId
              ? {
                  onStructure: async (kind: "add" | "remove") => {
                    // 対象は、選んでいるセルのある行（追加は、その最後の行の後ろ。行がなければ末尾）。
                    const keys = rows.total > 0 ? await selectedKeys() : [];
                    if (kind === "add") setStructure({ kind, resourceId, ...(keys.length > 0 ? { after: keys[keys.length - 1]! } : {}) });
                    else if (keys.length === 0) push("info", "行を選択してから実行してください");
                    else setStructure({ kind, resourceId, keys });
                  },
                  selectedRows: rows.total > 0 ? selectedRowCount : 0,
                }
              : {})}
            structureDisabledReason={canStructure(info).reason}
            editDisabledReason={canEdit(info).reason}
            runDisabledReason={canRun(info).reason}
            items={info.toolbarItems}
            slots={{
              query: (
                <QueryPanel info={info} where={filters.where} builder={filters.builder} onApply={(where, builder) => setFilters((f) => ({ ...f, where, builder }))} validate={validateWhere} />
              ),
              summary: (
                <button
                  type="button"
                  className={`btn small toggle${view === "summary" ? " on" : ""}`}
                  aria-pressed={view === "summary"}
                  title="条件に一致する行を、プロジェクト全体で集計する（言語ごと、列の値ごとの行数と、条件ごとの数。CSV に保存可）"
                  onClick={() => setView(view === "summary" ? "grid" : "summary")}
                >
                  集計
                </button>
              ),
              favorites: (
                <FavoritesMenu
                  favorites={favorites}
                  onApply={applyFavorite}
                  onSave={saveFavorite}
                  onDelete={(id) => updatePrefs({ favorites: favorites.filter((f) => f.id !== id) })}
                  projectFavorites={info.favorites ?? []}
                  onApplyProject={applyProjectFavorite}
                  {...(!toolbarHas(info, "shortcuts") ? {} : { onToolbar: (id: string, toolbar: boolean) => updatePrefs({ favorites: favorites.map((f) => (f.id === id ? { ...f, toolbar } : f)) }) })}
                  {...(hide("sidebar.favorites") ? {} : { pane: { shown: showFavoritesPane, onToggle: (shown: boolean) => updatePrefs({ showFavorites: shown }) } })}
                />
              ),
              ...(toolbarFavorites.length === 0 ? {} : { shortcuts: <FavoriteShortcuts items={toolbarFavorites} active={activeFavorites} onToggle={toggleFavorite} /> }),
              ...(resourceId && view === "grid"
                ? {
                    bulkActions: (
                      <MatchActions
                        filter={rowFilter}
                        languages={visibleLanguages}
                        targets={[{ resourceId, path: resourceNames.get(resourceId) ?? resourceId }]}
                        rows={rows.total}
                        scope="このリソース"
                        allowProject
                        onDone={refreshAll}
                        onJob={jobs.track}
                      />
                    ),
                  }
                : {}),
              columns: (
                <ColumnsMenu
                  columns={info.columns}
                  hidden={hiddenColumns}
                  onChange={(hidden) => updatePrefs({ hiddenColumns: hidden })}
                  sets={prefs.columnSets ?? {}}
                  onSaveSet={(name) => updatePrefs({ columnSets: { ...(prefs.columnSets ?? {}), [name]: hiddenColumns } })}
                  onDeleteSet={(name) => {
                    const next = { ...(prefs.columnSets ?? {}) };
                    delete next[name];
                    updatePrefs({ columnSets: next });
                  }}
                />
              ),
            }}
            renderPluginItem={(item) => (
              <ToolbarPluginItem
                item={item}
                state={{
                  resourceId,
                  languages: info.languages.filter((l) => visibleLanguages.includes(l.id)).map((l) => ({ id: l.id, label: l.label })),
                  view,
                  where: filters.where,
                  setWhere: (where) => setFilters((f) => ({ ...f, where, builder: null })),
                  openSummary: (def) => {
                    setSummary(normalizeSummary(def));
                    setView("summary");
                  },
                  runAction: (actionId) => {
                    const action = fileActions.find((a) => a.id === actionId);
                    if (action) void runAction(action, []);
                    else push("warning", `ツールバーの部品が実行しようとしたアクション "${actionId}" は、リソース全体が対象のアクション（設定の actions）にありません。`);
                  },
                }}
              />
            )}
          />
          {multi && resourceId && view === "grid" && (
            <BulkBar
              editReason={canEdit(info).reason}
              runReason={canRun(info).reason}
              count={selectedRowCount}
              layout={layout.all}
              actions={info.actions.filter((a) => a.target === "row" || a.target === "selection" || a.target === "cell")}
              onSetEnum={async (gc, value) => {
                const targets = await selectedRowInfos();
                const keys = targets.map((r) => r.key);
                try {
                  const res = await api.setCells({ resourceId, keys, cellId: gc.cellId, value });
                  const blocked = new Set(res.blocked);
                  recordUndo({
                    resourceId,
                    label: `${keys.length - blocked.size} 行の ${columnLabel(gc.col)}${gc.language ? `（${languageLabel(gc.language)}）` : ""}`,
                    changes: targets.filter((r) => !blocked.has(r.key)).map((r) => ({ kind: "cell" as const, key: r.key, cellId: gc.cellId, before: r.cells[gc.cellId]?.value ?? null, after: value })),
                  });
                  push(res.blocked.length ? "warning" : "success", `${res.updated} 行の「${columnLabel(gc.col)}」を変更しました${res.blocked.length ? `（${res.blocked.length} 行は問題があるため未変更）` : ""}`);
                  refreshAll();
                } catch (err) {
                  reportError(err, "一括変更できませんでした");
                }
              }}
              onAction={async (a) => runAction(a, await selectedKeys(), selCol)}
              onGenerate={async (gc) => setGenerate({ column: gc.col, resourceId, keys: await selectedKeys(), languages: gc.language ? [gc.language] : visibleLanguages, scope: "selection" })}
              onClear={() => setSelection(collapseSelection)}
            />
          )}
          <div className="grid-area">
            {view === "search" ? (
              <SearchView
                filter={rowFilter}
                languages={visibleLanguages}
                columns={searchColumns}
                groupBy={groupBy}
                onGroupBy={setGroupBy}
                refreshToken={statsToken}
                onJump={jumpToMatch}
                onChanged={refreshAll}
                onJob={jobs.track}
                onClose={() => setView("grid")}
              />
            ) : view === "summary" ? (
              <SummaryView filter={rowFilter} languages={visibleLanguages} summary={summary} onSummary={setSummary} refreshToken={statsToken} onClose={() => setView("grid")} />
            ) : resourceId ? (
              <Grid
                key={resourceId}
                resourceId={resourceId}
                setCellValue={setCellValue}
                ref={gridRef}
                info={info}
                layout={layout}
                rows={rows}
                density={density}
                sort={sort ?? undefined}
                onSort={toggleSort}
                selection={selection}
                onSelectionChange={setSelection}
                onOpenEditor={openEditor}
                onOpenCell={openCellView}
                onOpenAction={onOpenAction}
                onOpenReview={onOpenReview}
                onRenameKey={onRenameKey}
                onCellMenu={setCellMenu}
                onEnumChoose={onEnumChoose}
                onReviewChoose={onReviewChoose}
                onCommitMeta={onCommitMeta}
                onGenerate={onGenerate}
                onRunAction={onRunAction}
                onTogglePin={togglePin}
                onHideLanguage={hideLanguage}
                onResize={onResize}
                columnActions={columnActions}
                onColumnAction={onColumnAction}
                onViewportWidth={setViewportWidth}
                initialScroll={restoreScroll && restoreScroll.resourceId === resourceId ? restoreScroll : undefined}
                onScrolled={onGridScrolled}
                emptyMessage={rows.totalAll > 0 ? "条件に一致する行がありません" : "このリソースにはまだ行がありません。ツールバーの「＋ 行を追加」から追加できます。"}
              />
            ) : (
              <div className="grid-empty">
                {treeLoaded && firstResource(tree) === undefined
                  ? "このプロジェクトにはまだリソースがありません。左ツリーの「リソースを作成」から作成できます。"
                  : "左のツリーからリソースを選択してください。"}
              </div>
            )}
            {showDetail && resourceId && view === "grid" && (
              <DetailPanel
                resourceId={resourceId}
                rowKey={selRow?.key}
                reloadToken={detailToken}
                onDiscardRow={(key) => void discardKeys([key])}
                onClose={() => updatePrefs({ showDetail: false })}
                {...(selCol?.language ? { preferLanguage: selCol.language } : {})}
              />
            )}
          </div>
        </section>
      </div>
      <footer className="statusbar" aria-label="ステータス">
        <span>
          {rows.loaded ? (
            <>
              {rows.total.toLocaleString()} 行{rows.total !== rows.totalAll && ` / 全 ${rows.totalAll.toLocaleString()} 行`}
            </>
          ) : (
            "読み込み中…"
          )}
          {rows.loading && <span className="spinner small" aria-label="読み込み中" />}
        </span>
        {multi && (
          <span>
            {selectedRowCount} 行・{selectedCells} セルを選択
          </span>
        )}
        {selRow && selCol && (
          <span className="status-cell" title={selCol.cellId}>
            <span className="mono">{selRow.key}</span> ・ {selCol.language ? `${info.languages.find((l) => l.id === selCol.language)?.label ?? selCol.language} / ` : ""}
            {selCol.col.label ?? (selCol.kind === "text" ? "本文" : selCol.kind === "key" ? "キー" : selCol.col.id)}
            {selRow.cells[selCol.cellId]?.updatedBy && (
              <span className="muted"> ・ 最終更新 {selRow.cells[selCol.cellId]?.updatedBy}</span>
            )}
          </span>
        )}
        <span className="tb-grow" />
        {layout.autoUnpinned.length > 0 && (
          <span className="badge" title="固定列が幅の上限（grid.maxPinnedRatio）を超えたため一部を一時解除しています。表を広げると復元されます">
            固定を一時解除: {layout.autoUnpinned.map((id) => info.languages.find((l) => l.id === id)?.label ?? id).join("、")}
          </span>
        )}
        {!hide("status.storage") && (
          <span title={info.storage.path} className={info.storage.shared ? "badge warn" : "badge"}>
            {info.storage.shared ? "共有 DB" : "ローカル DB"}
          </span>
        )}
        {showResourceIssues && resourceId && resourceIssues?.resourceId === resourceId && (
          <button
            type="button"
            className={`btn small ghost${resourceIssues.error ? " err" : resourceIssues.warning ? " warn" : ""}`}
            aria-pressed={filters.onlyIssues}
            title="現在のファイルの検証結果（クリックで「問題あり」の絞り込みを切り替え）"
            onClick={() => setFilters((f) => ({ ...f, onlyIssues: !f.onlyIssues }))}
          >
            {resourceIssues.error + resourceIssues.warning + resourceIssues.info === 0
              ? "このファイルの検証: 問題なし"
              : `このファイルの検証: ${[
                  resourceIssues.error > 0 ? `エラー ${resourceIssues.error}` : "",
                  resourceIssues.warning > 0 ? `警告 ${resourceIssues.warning}` : "",
                  resourceIssues.info > 0 ? `情報 ${resourceIssues.info}` : "",
                ]
                  .filter(Boolean)
                  .join("・")}`}
          </button>
        )}
        <button
          type="button"
          className={`btn small ghost${errorCount ? " err" : problemCount ? " warn" : ""}`}
          title="設定・プラグイン・ファイル形式の警告とエラー一覧を表示（本文の検証結果は除く）"
          onClick={() => setProblemsOpen(true)}
        >
          {problemCount === 0
            ? "設定とファイルの警告: なし"
            : `設定とファイルの警告: ${[errorCount > 0 ? `エラー ${errorCount}` : "", problemCount - errorCount > 0 ? `警告 ${problemCount - errorCount}` : ""].filter(Boolean).join("・")}`}
        </button>
      </footer>

      {edit && resourceId && edit.gc.language && (
        <EditModal
          resourceId={resourceId}
          rowIndex={edit.rowIndex}
          total={rows.total}
          language={info.languages.find((l) => l.id === edit.gc.language)!}
          textColumn={edit.gc.col}
          loadRow={rows.loadRow}
          onClose={() => {
            setEdit(null);
            requestAnimationFrame(() => gridRef.current?.focus());
          }}
          onNavigate={(i) => {
            setSelection((s) => singleSelection(i, s.col));
            gridRef.current?.scrollToRow(i);
          }}
          onCellsChanged={(key, cells) => {
            patchCells(key, cells);
            void loadTree();
          }}
          onTextChanged={(key, before, after) =>
            recordUndo({ resourceId, label: `${key} の本文（${edit.gc.language ? languageLabel(edit.gc.language) : ""}）`, changes: [{ kind: "text", key, language: edit.gc.language!, before, after }] })
          }
          onSetCell={(row, gc, value) => setCellValue(row, gc, value)}
          onOpenReview={(row, gc) => setReview({ rowKey: row.key, gc })}
        />
      )}
      {cellView && resourceId && (
        <CellViewDialog
          key={`${cellView.gc.cellId}:${typeof cellView.mode === "string" ? cellView.mode : "cards" in cellView.mode ? "cards" : cellView.mode.renderer}`}
          resourceId={resourceId}
          rowIndex={cellView.rowIndex}
          total={rows.total}
          gc={cellView.gc}
          mode={cellView.mode}
          loadRow={rows.loadRow}
          onClose={() => {
            setCellView(null);
            requestAnimationFrame(() => gridRef.current?.focus());
          }}
          onNavigate={(i) => {
            setSelection((s) => singleSelection(i, s.col));
            gridRef.current?.scrollToRow(i);
          }}
          {...(cellView.gc.language !== undefined && textCol && columnAppliesTo(textCol, cellView.gc.language) ? { onEdit: (i: number) => openEditor(i, cellView.gc) } : {})}
        />
      )}
      {cellMenu && resourceId && view === "grid" && (
        <ContextMenu
          x={cellMenu.x}
          y={cellMenu.y}
          label="セルと行の操作"
          items={buildCellMenu(cellMenu, {
            api,
            info,
            resourceId,
            columns: layout.all,
            rows,
            visibleLanguages,
            notify: push,
            reportError,
            refresh: refreshAll,
            setCellValue,
            runAction,
            editText: openEditor,
            viewCell: (rowIndex, gc) => openCellView(rowIndex, gc, "view"),
            openReview: onOpenReview,
            bulkReview: (column, targets) => setBulkReview({ column, targets }),
            generate: setGenerate,
            structure: setStructure,
            clearSelection: () => setSelection(collapseSelection),
          })}
          onClose={() => {
            setCellMenu(null);
            requestAnimationFrame(() => gridRef.current?.focus());
          }}
        />
      )}
      {bulkReview && resourceId && (
        <BulkReviewDialog
          resourceId={resourceId}
          column={bulkReview.column}
          targets={bulkReview.targets}
          onClose={() => setBulkReview(null)}
          onPosted={(key, cellId, cell) => {
            patchCells(key, { [cellId]: cell });
            setStatsToken((t) => t + 1);
          }}
        />
      )}
      {review && resourceId && (
        <ReviewPanel
          resourceId={resourceId}
          rowKey={review.rowKey}
          gc={review.gc}
          {...(review.verdict ? { initialVerdict: review.verdict } : {})}
          onClose={() => setReview(null)}
          onPosted={(key, cellId, cell) => {
            patchCells(key, { [cellId]: cell });
            setStatsToken((t) => t + 1);
          }}
        />
      )}
      {conflict && (
        <ConflictDialog
          col={conflict.gc.col}
          rowKey={conflict.row.key}
          mine={conflict.mine}
          current={conflict.current}
          onUseCurrent={() => {
            const c = conflict;
            setConflict(null);
            if (c.current) patchCells(c.row.key, { [c.gc.cellId]: { ...c.row.cells[c.gc.cellId], value: c.current.value, ...(c.current.version !== undefined ? { version: c.current.version } : {}) } });
            rows.refresh();
          }}
          onUseMine={() => {
            const c = conflict;
            setConflict(null);
            void setCellValue(c.row, c.gc, c.mine, c.current?.version ?? 0);
          }}
        />
      )}
      {langPicker && (
        <LanguagePicker
          languages={info.languages}
          projectSets={info.languageSets}
          userSets={prefs.languageSets ?? {}}
          visible={visibleLanguages}
          pins={pins}
          onApply={(v, p) => updatePrefs({ visibleLanguages: v, pinnedLanguages: p })}
          onSaveSet={(name, ids) => updatePrefs({ languageSets: { ...(prefs.languageSets ?? {}), [name]: ids } })}
          onDeleteSet={(name) => {
            const next = { ...(prefs.languageSets ?? {}) };
            delete next[name];
            updatePrefs({ languageSets: next });
          }}
          onClose={() => setLangPicker(false)}
        />
      )}
      {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} onThemeChange={applyTheme} infrastructure={!web || web.user.admin} />}
      {pluginsOpen && (
        <PluginsDialog
          onClose={() => setPluginsOpen(false)}
          onUntrusted={() => {
            setPluginsOpen(false);
            setTrustOpen(true);
            refreshAll();
          }}
        />
      )}
      {generate && <GenerateDialog req={generate} onClose={() => setGenerate(null)} onStarted={(jobId) => (jobId ? jobs.track(jobId) : refreshAll())} />}
      {saveConflicts && saveConflicts.length > 0 && (
        <SaveConflictsDialog
          resourceId={resourceId ?? saveConflicts[0]!.resourceId ?? ""}
          conflicts={saveConflicts}
          resourceNames={resourceNames}
          onClose={() => setSaveConflicts(null)}
          onChanged={refreshAll}
        />
      )}
      {trustOpen && (
        <PluginTrustDialog
          continued={trustContinued === true}
          onTrusted={(next) => {
            setInfo(next);
            setTrustOpen(next.untrustedPlugins > 0);
            refreshAll();
          }}
          onSkip={() => setTrustOpen(false)}
        />
      )}
      {structure && (
        <StructureDialog
          request={structure}
          onClose={() => setStructure(null)}
          onDone={({ message, created }) => {
            setStructure(null);
            push("success", message);
            refreshAll();
            if (created) setResourceId(created.id);
          }}
        />
      )}
      {confirmDiscardAll && resourceId && (
        <Dialog
          sizeKey="discard-all"
          title="未保存の変更をすべて取り消しますか？"
          className="small-dialog"
          onClose={() => setConfirmDiscardAll(false)}
          footer={
            <>
              <button type="button" className="btn" onClick={() => setConfirmDiscardAll(false)}>
                キャンセル
              </button>
              <button
                type="button"
                className="btn danger"
                onClick={() => {
                  setConfirmDiscardAll(false);
                  void discardKeys();
                }}
              >
                すべて取り消す
              </button>
            </>
          }
        >
          <p>
            <span className="mono">{resourceNames.get(resourceId) ?? resourceId}</span> の未保存の変更 {currentUnsaved} 件を取り消します。元に戻せません。
          </p>
        </Dialog>
      )}
      {problemsOpen && (
        <Dialog sizeKey="problems" title="警告とエラー" className="small-dialog wide" onClose={() => setProblemsOpen(false)}>
          {problemCount === 0 && <p className="muted">問題はありません。</p>}
          <ul className="plain-list">
            {info.pluginErrors.map((e, i) => (
              <li key={`p${i}`} className="issue sev-error">
                <span className="sev-badge sev-error">プラグイン</span> <span className="mono small">{e.path}</span>
                <div>{e.message}</div>
              </li>
            ))}
            {info.warnings.map((w, i) => (
              <li key={`w${i}`} className="issue sev-warning">
                <span className="sev-badge sev-warning">設定</span> {w}
              </li>
            ))}
            {rows.diagnostics.map((d, i) => (
              <li key={`d${i}`} className={`issue sev-${d.severity}`}>
                <span className={`sev-badge sev-${d.severity}`}>リソース</span> {d.line !== undefined && <span className="mono small">{d.line} 行目: </span>}
                {d.message}
              </li>
            ))}
          </ul>
        </Dialog>
      )}
      {!textCol && <div className="hint-error pad">本文列（kind: "text"）が設定にありません。</div>}
    </div>
    </DialogSizeProvider>
  );
}

/* 複数行を選んだときの一括操作。 */
function BulkBar({
  editReason,
  runReason,
  count,
  layout,
  actions,
  onSetEnum,
  onAction,
  onGenerate,
  onClear,
}: {
  editReason?: string | undefined;
  runReason?: string | undefined;
  count: number;
  layout: GridColumn[];
  actions: ActionInfo[];
  onSetEnum(gc: GridColumn, value: string): void;
  onAction(a: ActionInfo): void;
  onGenerate(gc: GridColumn): void;
  onClear(): void;
}) {
  const enumCols = layout.filter((c) => c.kind === "enum");
  const genCols = layout.filter((c) => c.kind === "generated");
  const [cellId, setCellId] = useState(enumCols[0]?.cellId ?? "");
  const gc = enumCols.find((c) => c.cellId === cellId) ?? enumCols[0];
  const [value, setValue] = useState("");
  const opts = gc ? enumOptions(gc.col) ?? [] : [];
  const label = (c: GridColumn) => `${c.language ? `${c.language} / ` : ""}${columnLabel(c.col)}`;
  return (
    <div className="bulkbar" role="toolbar" aria-label="選択した行の一括操作">
      <strong>{count} 行を選択中</strong>
      {gc && (
        <>
          <select className="input small" aria-label="一括変更する列" value={gc.cellId} onChange={(e) => (setCellId(e.target.value), setValue(""))}>
            {enumCols.map((c) => (
              <option key={c.cellId} value={c.cellId}>
                {label(c)}
              </option>
            ))}
          </select>
          <select className="input small" aria-label="設定する値" value={value} onChange={(e) => setValue(e.target.value)}>
            <option value="">値を選択…</option>
            {opts.map((o) => (
              <option key={o.value} value={o.value}>
                {optionLabel(o)}
              </option>
            ))}
          </select>
          <button type="button" className="btn small" disabled={!value || editReason !== undefined} title={editReason} onClick={() => onSetEnum(gc, value)}>
            一括設定
          </button>
        </>
      )}
      {actions.length > 0 && (
        <select
          className="input small"
          aria-label="アクションを実行"
          value=""
          disabled={runReason !== undefined}
          title={runReason}
          onChange={(e) => {
            const a = actions.find((x) => x.id === e.target.value);
            if (a) onAction(a);
          }}
        >
          <option value="">アクション…</option>
          {actions.map((a) => (
            <option key={a.id} value={a.id}>
              {a.label}
            </option>
          ))}
        </select>
      )}
      {genCols.length > 0 && (
        <select
          className="input small"
          aria-label="生成"
          value=""
          disabled={runReason !== undefined}
          title={runReason}
          onChange={(e) => {
            const c = genCols.find((x) => x.cellId === e.target.value);
            if (c) onGenerate(c);
          }}
        >
          <option value="">生成…</option>
          {genCols.map((c) => (
            <option key={c.cellId} value={c.cellId}>
              {label(c)}
            </option>
          ))}
        </select>
      )}
      <button type="button" className="btn small ghost" onClick={onClear}>
        選択を解除
      </button>
    </div>
  );
}
