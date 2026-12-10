"use client";
import { useCallback, useEffect, useState } from "react";
import type { ProjectConfig } from "@loc-studio/sdk";
import type { PluginSettingsInfo, ProjectInfo, SecretInfo, SettingInfo, WorkspaceApi } from "@loc-studio/server";
import { Dialog } from "@/components/Dialog";
import { useStudio, useToasts } from "@/components/context";
import { canManage } from "@/lib/client/permissions";
import { ColumnsEditor, LanguagesEditor, MappingEditor, ValidatorsEditor } from "@/components/ProjectConfigEditors";
import { columnLabel } from "@/lib/client/model";
import { PluginSettingsPanel } from "@/components/PluginSettings";
import { useDraft, useUnsaved, useUnsavedRegistry } from "@/components/unsaved";

/*
 * 設定の画面。上で「設定する場所」を選び、左で項目の種類を選ぶ。
 *
 * 設定する場所は 3 つ（Web モードでは、個人設定とプロジェクトの 2 つ）。
 * - この PC: 個人の設定フォルダの settings.json。その PC で開く、すべてのプロジェクトに使う。
 * - プロジェクト: チームで共有する loc-studio.project.json と、loc-studio-plugin-settings/。
 * - このプロジェクトだけ: プロジェクトのフォルダの loc-studio.local.json。その PC の、そのプロジェクトだけの上書き。
 * 同じ項目が複数の場所にあるときは、この PC、このプロジェクトだけ、プロジェクトの順に使う。
 *
 * 項目の種類は、一般（ユーザー名、テーマなど）、秘密情報、プロジェクト設定、プラグインの設定。場所ごとに、その場所に置ける種類だけを出す。
 * コードの設定（loc-studio.config.ts）にある項目は読み取り専用、プロジェクト設定で固定された項目は「この PC」で変えられない。
 */

type SettingsData = Awaited<ReturnType<WorkspaceApi["settings"]>>;
export type SettingsScope = "user" | "project" | "projectLocal";
type Category = "general" | "secrets" | "project" | "plugins";

const SOURCE_LABEL: Record<SettingInfo["source"], string> = {
  enforce: "プロジェクト設定で固定",
  cli: "起動引数・環境変数",
  local: "この PC の設定",
  projectLocal: "ローカル上書き（loc-studio.local.json）",
  defaults: "プロジェクトの既定値",
  app: "アプリの既定値",
};

const KNOWN_LABEL: Record<string, string> = {
  "user.name": "ユーザー名",
  "ui.theme": "テーマ",
  "review.forwardOnPost": "レビュー投稿の自動転載",
};

const THEME_OPTIONS: [string, string][] = [
  ["light", "ライト"],
  ["dark", "ダーク"],
  ["system", "OS に合わせる"],
];
const FORWARD_OPTIONS: [string, string][] = [
  ["always", "常に転載する"],
  ["ask", "投稿のたびに確認"],
  ["never", "転載しない"],
];

/** 種類ごとの、出す場所。 */
const CATEGORIES: { id: Category; label: string; scopes: SettingsScope[] }[] = [
  { id: "general", label: "一般", scopes: ["user", "project", "projectLocal"] },
  { id: "secrets", label: "秘密情報", scopes: ["user", "project", "projectLocal"] },
  { id: "project", label: "プロジェクト設定", scopes: ["project", "projectLocal"] },
  { id: "plugins", label: "プラグイン設定", scopes: ["project", "projectLocal"] },
];

/** プロジェクト設定のページ（左の一覧で、「プロジェクト設定」の下に並べる。1 つずつ、別のページとして出す）。 */
const PROJECT_SECTIONS: { id: string; label: string; infra?: boolean }[] = [
  { id: "ps-sec-name", label: "プロジェクト名" },
  { id: "ps-sec-languages", label: "言語" },
  { id: "ps-sec-columns", label: "列" },
  { id: "ps-sec-storage", label: "共有 DB" },
  { id: "ps-sec-validators", label: "検証" },
  { id: "ps-sec-formats", label: "CSV / TSV 列マッピング", infra: true },
  { id: "ps-sec-plugindirs", label: "プラグインフォルダ", infra: true },
  { id: "ps-sec-others", label: "その他の項目（JSON）" },
];

export interface SettingsDialogProps {
  onClose(): void;
  onThemeChange(theme: string): void;
  /**
   * 保存先やプラグインフォルダなど、基盤の設定を見たり変えたりできるか。
   * Web モードではサーバーの管理者だけ（ほかの人には、サービス層がこれらの値を返さない）。省略時はできる。
   */
  infrastructure?: boolean;
}

export function SettingsDialog({ onClose, onThemeChange, infrastructure = true }: SettingsDialogProps) {
  const { api, setInfo, mode } = useStudio();
  const { reportError } = useToasts();
  const web = mode === "web";
  const [scope, setScope] = useState<SettingsScope>("project");
  const [category, setCategory] = useState<Category>("project");
  // 種類ごとの、開いているページ（プロジェクト設定は項目、プラグインの設定はプラグインの名前）。覚えていなければ、先頭のページ。
  const [pages, setPages] = useState<{ project?: string; plugins?: string }>({});
  // 設定を宣言しているプラグイン（左の一覧に、プラグインごとのページとして並べる）。読み込むまでは null。
  const [plugins, setPlugins] = useState<PluginSettingsInfo[] | null>(null);
  const [data, setData] = useState<SettingsData | null>(null);
  // 保存していない編集のある欄。閉じる前と、設定する場所や種類を移る前に確かめる（移ると欄が作り直され、編集が消えるため）。
  const unsaved = useUnsavedRegistry();
  const [pending, setPending] = useState<{ action: "close" | "move"; run(): void } | null>(null);
  const guard = (action: "close" | "move", run: () => void) => {
    if (unsaved.current().length === 0) return run();
    setPending({ action, run });
  };

  const load = useCallback(() => {
    api
      .settings()
      .then(setData)
      .catch((err: unknown) => reportError(err, "設定の読み込み"));
  }, [api, reportError]);
  useEffect(load, [load]);
  useEffect(() => {
    api
      .pluginSettings()
      .then(setPlugins)
      .catch((err: unknown) => reportError(err, "プラグイン設定の読み込み"));
  }, [api, reportError]);

  // Web モードでは、プロジェクトのフォルダの loc-studio.local.json を使わない。
  const scopes: { id: SettingsScope; label: string; title: string }[] = [
    web
      ? { id: "user", label: "個人設定", title: "ログイン中ユーザー専用の設定（サーバーに保存）" }
      : { id: "user", label: "この PC", title: "この PC で開くすべてのプロジェクトに適用" },
    { id: "project", label: "プロジェクト", title: "チームで共有する設定" },
    ...(web ? [] : [{ id: "projectLocal" as const, label: "このプロジェクトのみ", title: "この PC のこのプロジェクトのみに適用（チームには共有されません）" }]),
  ];
  const categories = CATEGORIES.filter((c) => c.scopes.includes(scope));
  // 選んでいた種類が、その場所にないときは、先頭の種類を出す。
  const current: Category = categories.some((c) => c.id === category) ? category : categories[0]!.id;
  const projectSections = PROJECT_SECTIONS.filter((s) => infrastructure || !s.infra);
  const projectPage = projectSections.some((s) => s.id === pages.project) ? pages.project! : projectSections[0]!.id;
  const pluginPage = plugins?.some((p) => p.plugin === pages.plugins) ? pages.plugins : plugins?.[0]?.plugin;
  /** 左の一覧の、種類の下に並べるページ。 */
  const subPages = (c: Category): { id: string; label: string; on: boolean }[] =>
    c === "project"
      ? projectSections.map((s) => ({ id: s.id, label: s.label, on: current === "project" && projectPage === s.id }))
      : c === "plugins"
        ? (plugins ?? []).map((p) => ({ id: p.plugin, label: p.plugin, on: current === "plugins" && pluginPage === p.plugin }))
        : [];
  const openPage = (c: "project" | "plugins", id: string) =>
    guard("move", () => {
      setCategory(c);
      setPages((cur) => ({ ...cur, [c]: id }));
    });
  const onSaved = (next: ProjectInfo) => {
    setInfo(next);
    if (!next.restricted) load();
  };

  return (
    <Dialog
      sizeKey="settings"
      title="設定"
      className="settings-dialog"
      onClose={() => guard("close", onClose)}
      footer={
        pending ? (
          <div className="confirm-bar" role="alertdialog" aria-label="未保存の変更の確認">
            <span>
              未保存の変更があります（{unsaved.labels.join("、")}）。破棄して{pending.action === "close" ? "閉じますか？" : "移動しますか？"}
            </span>
            <button type="button" className="btn" onClick={() => setPending(null)}>
              編集に戻る
            </button>
            <button
              type="button"
              className="btn danger"
              onClick={() => {
                setPending(null);
                pending.run();
              }}
            >
              {pending.action === "close" ? "破棄して閉じる" : "破棄して移動"}
            </button>
          </div>
        ) : undefined
      }
    >
      <unsaved.Provider>
      <div className="settings-layout">
        <div className="settings-scopes">
          <span id="settings-scope-label" className="settings-scopes-label">
            適用範囲
          </span>
          <div className="tabs" role="tablist" aria-labelledby="settings-scope-label">
            {scopes.map((s) => (
              <button key={s.id} type="button" role="tab" id={`tab-scope-${s.id}`} aria-selected={scope === s.id} className={`tab${scope === s.id ? " on" : ""}`} title={s.title} onClick={() => scope !== s.id && guard("move", () => setScope(s.id))}>
                {s.label}
              </button>
            ))}
          </div>
        </div>
        <ScopeNote scope={scope} data={data} />
        <div className="settings-main">
          <nav className="settings-nav" role="tablist" aria-label="設定カテゴリ" aria-orientation="vertical">
            {categories.map((c) => (
              <div key={c.id} className="settings-nav-group">
                <button type="button" role="tab" id={`tab-cat-${c.id}`} aria-selected={current === c.id} aria-controls="settings-panel" className={`settings-nav-item${current === c.id ? " on" : ""}`} onClick={() => current !== c.id && guard("move", () => setCategory(c.id))}>
                  {c.label}
                </button>
                {subPages(c.id).map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`settings-nav-sub${s.on ? " on" : ""}`}
                    {...(s.on ? { "aria-current": "page" as const } : {})}
                    title={`${c.label} - ${s.label}`}
                    onClick={() => !s.on && openPage(c.id as "project" | "plugins", s.id)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            ))}
          </nav>
          <div className="settings-content" role="tabpanel" id="settings-panel" aria-labelledby={`tab-cat-${current}`}>
            {current === "plugins" ? (
              <PluginSettingsPanel key={`${scope}:${pluginPage ?? ""}`} scope={scope === "projectLocal" ? "projectLocal" : "project"} plugins={plugins} onPlugins={setPlugins} {...(pluginPage !== undefined ? { plugin: pluginPage } : {})} />
            ) : !data ? (
              <p className="muted small">読み込み中…</p>
            ) : current === "project" ? (
              <ProjectSettings key={`${scope}:${projectPage}`} scope={scope === "projectLocal" ? "projectLocal" : "project"} section={projectPage} data={data} infrastructure={infrastructure} onSaved={onSaved} />
            ) : current === "secrets" ? (
              <SecretSettings key={scope} scope={scope} data={data} onSaved={onSaved} reload={load} />
            ) : scope === "user" ? (
              <LocalSettings
                data={data}
                reload={load}
                onChanged={(local, key) => {
                  setData({ ...data, local });
                  if (key === "ui.theme") onThemeChange(String(local.find((s) => s.key === key)?.value ?? "light"));
                  if (key === "user.name") api.info().then(setInfo).catch((err: unknown) => reportError(err));
                }}
              />
            ) : (
              <ScopedGeneral
                key={scope}
                scope={scope}
                data={data}
                onSaved={(next, key) => {
                  onSaved(next);
                  if (key === "ui.theme") onThemeChange(String(next.localSettings["ui.theme"] ?? "light"));
                }}
              />
            )}
          </div>
        </div>
      </div>
      </unsaved.Provider>
    </Dialog>
  );
}

/** 選んだ場所の説明と、保存先。 */
function ScopeNote({ scope, data }: { scope: SettingsScope; data: SettingsData | null }) {
  const { info, mode } = useStudio();
  const web = mode === "web";
  const file = !data ? "" : scope === "user" ? data.localFile : scope === "project" ? data.projectFile : (data.projectLocalFile ?? "");
  return (
    <div className="muted small settings-scope-note">
      <p>
      {scope === "user"
        ? web
          ? `${info.user.name} の個人設定（サーバーに保存）`
          : "この PC で開くすべてのプロジェクトに適用される設定です。"
        : scope === "project"
          ? "チームで共有する設定です。"
          : "この PC のこのプロジェクトのみに適用される設定です（チームには共有されません）。"}
      {file !== "" && (
        <>
          {" "}
          保存先: <span className="mono">{file}</span>
        </>
      )}
      </p>
      {!web && <p>同じ項目が複数ある場合、「この PC」「このプロジェクトのみ」「プロジェクト」の順で優先されます。</p>}
    </div>
  );
}

/** 画面から変えられない項目の印（コードの設定にある、権限がない）。 */
function CodeMark() {
  const { info } = useStudio();
  const manage = canManage(info);
  if (!manage.ok) return <span className="badge" title={manage.reason}>変更不可</span>;
  return (
    <span className="badge" title="loc-studio.config.ts で定義されているため、画面からは変更できません">
      コード設定
    </span>
  );
}

// ---------------------------------------------------------------------------
// プロジェクト設定（「プロジェクト」と「このプロジェクトだけ」）
// ---------------------------------------------------------------------------

/** 専用の欄で、項目をまるごと編集できるキー。これ以外のキーは、「そのほかの項目」で JSON のまま編集する。 */
type EditorKey = "name" | "languages" | "columns" | "validators" | "pluginDirs";

/**
 * JSON のまま編集するキー。ProjectConfig にキーを足したら、ここに足さないと型の確認で失敗する。
 * admin は、Web モードでサーバーの管理者だけが見たり変えたりできるキー（基盤の項目と、役割の定義）。
 */
const JSON_KEYS: Record<Exclude<keyof ProjectConfig, EditorKey>, { label: string; admin: boolean; hint: string }> = {
  tree: { label: "ツリー", admin: true, hint: "リソースの一覧取得・読み書きを行う TreeProvider と options。省略時はフォルダ内の .csv / .tsv を読み込みます。" },
  formats: { label: "ファイル形式の割り当て", admin: true, hint: "パスごとのフォーマットと options の配列。「CSV / TSV 列マッピング」で表現できない割り当てを記述します。" },
  syntaxes: { label: "本文の記法", admin: true, hint: "本文に適用する記法 ID の配列（先頭から順に適用）。省略時は登録済みの記法をすべて使用します（用語集を使う記法は明示時のみ有効）。" },
  sources: { label: "列ソース", admin: true, hint: "列の値を保存・取得する列ソースの定義（名前と options）。" },
  generators: { label: "生成器", admin: true, hint: "生成器の定義（名前と接続先などの options）。" },
  actions: { label: "アクション", admin: true, hint: "使用するアクションの配列。" },
  hooks: { label: "フック", admin: true, hint: "書き込み前後に実行するフックの配列（記述順に実行）。" },
  glossaries: { label: "用語ソース", admin: true, hint: "外部 API や別形式ファイルなど、リソース外から用語を読み込む用語ソースと options の配列。" },
  review: { label: "レビュー転載先", admin: true, hint: "レビュー投稿の転載先（targets）。" },
  storage: { label: "共有 DB", admin: true, hint: "共有 DB の詳細設定。「共有 DB」画面にない項目（driver、url、schema）を記述します。" },
  roles: { label: "役割", admin: true, hint: "Web モードの役割定義。同梱の役割に追加、または同じ ID で上書きします。" },
  trust: {
    label: "信頼確認",
    admin: true,
    hint: '"always" を指定すると、開く際のプラグイン・設定の信頼確認をスキップします（プロジェクト内のコードが自動実行されます）。省略時または "prompt" の場合は確認します。',
  },
  filters: { label: "絞り込み", admin: false, hint: "ツールバーの「状態で絞り込む」に追加する絞り込み（プラグインが登録したもの）と options の配列。id は条件式の欄の名前になります。" },
  ui: { label: "画面に表示しない部品", admin: false, hint: 'ツリー、上下のバー、お気に入りのパネルの、使用しない部品を非表示にします。{ "hide": ["tree.progress", "status.storage"] } のように、部品の ID を並べます（ID の一覧は docs/CONFIG.md の「ui」）。ツールバーの部品は「ツールバーの部品」で決めます。' },
  favorites: {
    label: "プロジェクトのお気に入り",
    admin: false,
    hint: 'チームで共有する絞り込みと集計。{ "id", "label", "where"（条件式）, "summary"（集計の定義）, "toolbar": true（ツールバーにボタンを表示）} の配列。',
  },
  toolbar: {
    label: "ツールバーの部品",
    admin: false,
    hint: '省略すると、標準の部品がすべて並びます。{ "show": ["足す部品の ID"], "hide": ["消す部品の ID"] } の形で、標準の並びに足す部品と、消す部品を書きます。標準の部品の ID は "builtin.toolbar.search" など（一覧は docs/CONFIG.md の「toolbar」）で、"builtin.toolbar.rowStates" のように前半だけを書くと、その下の部品をまとめて消せます。足す部品は { "use": "ID", "group": "まとまり", "options": { … } } の形でも書けます。',
  },
  editor: { label: "本文編集画面", admin: false, hint: "編集画面で参照する言語・列、文字数のカウント方法。" },
  validation: { label: "検証の動作", admin: false, hint: "完了をブロックする重要度（blockComplete）と要再確認マーク（recheck）の設定。" },
  localSettings: { label: "ローカル設定の既定値と固定", admin: false, hint: "ユーザー設定の既定値（defaults）と固定値（enforce）。主要項目は「一般」から編集できます。" },
  languageSets: { label: "言語表示セット", admin: false, hint: "表に表示する言語セットの定義。" },
  grid: { label: "表とツリーの進捗", admin: false, hint: "列の固定、ツリーに表示する進捗列・集計方法の設定。" },
};

/** 1 つの項目を、JSON のまま編集する欄。空の欄は保存できない（消すときは、消すためのボタンを使う）。 */
function JsonKeyEditor({ label, value, disabled, onSave }: { label: string; value: unknown; disabled: boolean; onSave(value: unknown): void }) {
  const initial = value === undefined ? "" : JSON.stringify(value, null, 2);
  const [text, setText] = useDraft(initial);
  const [error, setError] = useState<string | null>(null);
  useUnsaved(label, text !== initial);
  return (
    <div className="config-detail">
      <textarea className="input mono" rows={Math.min(14, Math.max(3, text.split("\n").length))} aria-label={label} value={text} disabled={disabled} onChange={(e) => (setError(null), setText(e.target.value))} />
      <button
        type="button"
        className="btn small"
        disabled={disabled || text === initial || text.trim() === ""}
        onClick={() => {
          let parsed: unknown;
          try {
            parsed = JSON.parse(text);
          } catch {
            return setError("JSON の形式が正しくありません。");
          }
          setError(null);
          onSave(parsed);
        }}
      >
        保存
      </button>
      {error && (
        <span className="hint-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

function ProjectSettings({
  scope,
  section,
  data,
  onSaved,
  infrastructure,
}: {
  scope: "project" | "projectLocal";
  /** 出すページ（PROJECT_SECTIONS の id）。そのページの項目だけを出す。 */
  section: string;
  data: SettingsData;
  onSaved(info: ProjectInfo): void;
  infrastructure: boolean;
}) {
  const { api, info, mode } = useStudio();
  const { push, reportError } = useToasts();
  const local = scope === "projectLocal";
  // 「プロジェクト」では、チームの設定ファイルの値を出す。「このプロジェクトだけ」では、上書きを重ねた値（いま使われている値）を出す。
  const p: ProjectConfig = local ? data.project : (data.projectBase ?? data.project);
  const manage = canManage(info);
  // 設定で選べる登録済みの列と検証。制限された状態などで返ってこないときは、選択肢なし。
  const available = data.available ?? { columns: [], validators: [] };
  /** この PC の loc-studio.local.json が上書きしている項目。 */
  const overridden = (k: string) => (data.projectFromLocal ?? []).includes(k);
  /** 「プロジェクト」で変えられない項目（コードの設定にある、権限がない）。「このプロジェクトだけ」の上書きは、どの項目にも書ける。 */
  const locked = (k: string) => !local && (data.projectFromCode.includes(k) || !manage.ok);
  // 設定を読み直したら（保存したあと、上書きをやめたあとなど）、欄は読み直した値になる（useDraft）。
  const [name, setName] = useDraft(p.name ?? "");
  const [storagePath, setStoragePath] = useDraft(p.storage?.path ?? "");
  const [sharing, setSharing] = useDraft(p.storage?.sharing?.mode ?? "");
  const [pluginDirs, setPluginDirs] = useDraft((p.pluginDirs ?? []).join("\n"));
  const [busy, setBusy] = useState(false);
  useUnsaved("プロジェクト名", name !== (p.name ?? ""));
  useUnsaved("共有 DB", storagePath !== (p.storage?.path ?? "") || sharing !== (p.storage?.sharing?.mode ?? ""));
  useUnsaved("プラグインフォルダ", pluginDirs !== (p.pluginDirs ?? []).join("\n"));

  const run = async (call: () => Promise<ProjectInfo>, done: string) => {
    setBusy(true);
    try {
      const next = await call();
      // 設定ファイルがアプリの外で変わっていたときは、保存はされるが、内容を確かめるまで使わない（確認の画面に切り替わる）
      if (next.restricted) push("warning", "保存しました。設定ファイルが外部で変更されていたため、内容の再確認が必要です");
      else push("success", done);
      onSaved(next);
    } catch (err) {
      reportError(err, local ? "ローカル上書きを保存できませんでした" : "プロジェクト設定を保存できませんでした");
    } finally {
      setBusy(false);
    }
  };
  /** 項目を保存する。「このプロジェクトだけ」では、その項目を loc-studio.local.json で上書きする（null は「省略したことにする」上書き）。 */
  const save = (patch: Record<string, unknown>) =>
    void run(() => (local ? api.updateProjectLocal({ project: patch }) : api.updateProjectSettings({ patch })), local ? "ローカル上書きを保存しました" : "プロジェクト設定を保存しました");
  const stopOverride = (k: string) => void run(() => api.updateProjectLocal({ projectRemove: [k] }), "上書きを解除しました（プロジェクト設定が適用されます）");

  /** 見出しの横に出す印。「プロジェクト」: 変えられない理由と、この PC で上書きされていること。「このプロジェクトだけ」: 上書きしているかと、やめるボタン。 */
  const mark = (k: string) => {
    if (local) {
      return overridden(k) ? (
        <>
          <span className="badge warn" title="この PC では loc-studio.local.json の値が適用されています">
            ローカル上書き中
          </span>
          <button type="button" className="btn small" disabled={busy} aria-label={`${k} の上書きを解除`} title="loc-studio.local.json からこの項目を削除し、プロジェクト設定に戻します" onClick={() => stopOverride(k)}>
            上書きを解除
          </button>
        </>
      ) : (
        <span className="muted small settings-inherit">プロジェクト設定を継承中（保存するとローカル上書きになります）</span>
      );
    }
    return (
      <>
        {locked(k) && <CodeMark />}
        {overridden(k) && (
          <span className="badge warn" title="この PC では loc-studio.local.json の値が適用されています。ここで保存した値はチームに共有されますが、この PC では上書きを解除するまで反映されません">
            ローカル上書き中
          </span>
        )}
      </>
    );
  };

  const jsonKeys = (Object.keys(JSON_KEYS) as (keyof typeof JSON_KEYS)[]).filter((k) => infrastructure || !JSON_KEYS[k].admin);

  return (
    <div className="settings-section">
      {!local && !manage.ok && <p className="hint-error">{manage.reason}</p>}
      {section === "ps-sec-name" && (
        <>
      <h3 className="section-title" id="ps-sec-name">
        プロジェクト名
        {mark("name")}
      </h3>
      <div className="setting-row">
        <label htmlFor="ps-name">プロジェクト名</label>
        <input id="ps-name" className="input" value={name} placeholder="省略時はフォルダ名" disabled={locked("name") || busy} onChange={(e) => setName(e.target.value)} />
        {!locked("name") && (
          <button type="button" className="btn small" disabled={busy || name === (p.name ?? "")} onClick={() => save({ name: name.trim() === "" ? null : name })}>
            保存
          </button>
        )}
      </div>
        </>
      )}
      {section === "ps-sec-languages" && (
        <>
      <h3 className="section-title" id="ps-sec-languages">
        言語
        {mark("languages")}
      </h3>
      <LanguagesEditor key={`languages-${JSON.stringify(p.languages)}`} languages={p.languages ?? []}
        columns={info.columns.filter((c) => c.kind !== "text" && c.kind !== "actions").map((c) => ({ id: c.id, label: columnLabel(c) }))}
        locked={locked("languages")} busy={busy} onSave={(languages) => save({ languages })} />
        </>
      )}
      {section === "ps-sec-columns" && (
        <>
      <h3 className="section-title" id="ps-sec-columns">
        列
        {mark("columns")}
      </h3>
      <ColumnsEditor key={`columns-${JSON.stringify(p.columns)}`} columns={p.columns} resolved={info.columns} available={available.columns} locked={locked("columns")} busy={busy} onSave={(columns) => save({ columns })} />
        </>
      )}
      {section === "ps-sec-storage" && (infrastructure ? (
        <>
          <h3 className="section-title" id="ps-sec-storage">
            共有 DB
            {mark("storage")}
          </h3>
          <p className="small">
            現在の場所: <span className="mono">{info.storage.path}</span> {info.storage.shared ? <span className="badge warn">共有モード</span> : <span className="badge">ローカル</span>}
          </p>
          <p className="muted small">パスを変更すると、次回プロジェクトを開いたときから新しい DB が使用されます。</p>
          <div className="setting-row">
            <label htmlFor="ps-storage">パス（${"{env:NAME}"} 使用可）</label>
            <input id="ps-storage" className="input mono" value={storagePath} placeholder="省略時は .loc-studio/meta.db" disabled={locked("storage") || busy} onChange={(e) => setStoragePath(e.target.value)} />
          </div>
          <div className="setting-row">
            <label htmlFor="ps-sharing">共有方式</label>
            <select id="ps-sharing" className="input" value={sharing} disabled={locked("storage") || busy} onChange={(e) => setSharing(e.target.value as typeof sharing)}>
              <option value="">共有しない（WAL）</option>
              <option value="lockfile">ネットワーク共有（ロックファイル）</option>
            </select>
            {!locked("storage") && (
              <button
                type="button"
                className="btn small"
                disabled={busy}
                onClick={() => {
                  const storage: Record<string, unknown> = { ...(p.storage ?? { driver: "sqlite" }) };
                  if (storagePath.trim()) storage["path"] = storagePath.trim();
                  else delete storage["path"];
                  if (sharing === "lockfile") storage["sharing"] = { ...(p.storage?.sharing ?? {}), mode: "lockfile" };
                  else delete storage["sharing"];
                  save({ storage });
                }}
              >
                保存
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <h3 className="section-title" id="ps-sec-storage">
            共有 DB とプラグインフォルダ
          </h3>
          <p className="muted small">保存先、プラグインフォルダ、外部接続先の設定は、サーバー管理者のみ閲覧・変更できます。</p>
        </>
      ))}
      {section === "ps-sec-validators" && (
        <>
      <h3 className="section-title" id="ps-sec-validators">
        検証
        {mark("validators")}
      </h3>
      <ValidatorsEditor key={`validators-${JSON.stringify(p.validators)}`} validators={p.validators} available={available.validators} locked={locked("validators")} busy={busy} onSave={(validators) => save({ validators })} />
        </>
      )}
      {infrastructure && section === "ps-sec-formats" && (
        <>
          <h3 className="section-title" id="ps-sec-formats">
            CSV / TSV 列マッピング
            {mark("formats")}
          </h3>
          <MappingEditor
            key={`formats-${JSON.stringify([p.formats, p.languages])}`}
            formats={p.formats}
            languages={p.languages ?? []}
            {...(mode === "local" && info.root ? { inspectRoot: info.root } : {})}
            locked={locked("formats")}
            busy={busy}
            onSave={(formats) => save({ formats })}
          />
        </>
      )}
      {infrastructure && section === "ps-sec-plugindirs" && (
        <>
          <h3 className="section-title" id="ps-sec-plugindirs">
            プラグインフォルダ
            {mark("pluginDirs")}
          </h3>
          <div className="setting-row column">
            <label htmlFor="ps-plugindirs">プロジェクトルートからの相対パス（1 行に 1 つ。空欄時は既定の loc-studio-plugins）</label>
            <textarea id="ps-plugindirs" className="input mono" rows={3} value={pluginDirs} disabled={locked("pluginDirs") || busy} onChange={(e) => setPluginDirs(e.target.value)} />
            {!locked("pluginDirs") && (
              <button
                type="button"
                className="btn small"
                disabled={busy}
                onClick={() => {
                  const dirs = pluginDirs.split("\n").map((s) => s.trim()).filter(Boolean);
                  save({ pluginDirs: dirs.length ? dirs : null });
                }}
              >
                保存
              </button>
            )}
          </div>
        </>
      )}
      {section === "ps-sec-others" && (
        <>
      <h3 className="section-title" id="ps-sec-others">
        その他の項目（JSON）
      </h3>
      <p className="muted small">
        専用フォームのない項目を JSON 形式で編集します。
        {local ? "保存すると、この項目はこの PC のみ上書きされます。" : "保存すると、該当キー全体を置き換えます。"}仕様は docs/CONFIG.md を参照してください。
      </p>
      {jsonKeys.map((k) => {
        const def = JSON_KEYS[k];
        const value = (p as unknown as Record<string, unknown>)[k];
        // 「このプロジェクトだけ」で null にした項目は、「省略したことにする」上書き。
        const omitted = local && overridden(k) && (data.projectLocal ?? {})[k] === null;
        return (
          <details key={k} className="config-json">
            <summary>
              <span className="config-json-label">{def.label}</span> <span className="mono muted small">{k}</span>{" "}
              <span className="muted small">{omitted ? "（ローカルで未設定扱い）" : value === undefined ? "（未設定）" : "（設定済み）"}</span>
              {mark(k)}
            </summary>
            <p className="muted small">{def.hint}</p>
            <JsonKeyEditor label={`${def.label}（${k}）の JSON`} value={value} disabled={locked(k) || busy} onSave={(v) => save({ [k]: v })} />
            {!locked(k) && value !== undefined && (
              <button
                type="button"
                className="btn small"
                disabled={busy}
                aria-label={local ? `${k} をローカルで未設定にする` : `${k} を削除`}
                title={local ? "この PC ではこの項目を省略した状態にします（loc-studio.local.json に null を保存）" : "設定ファイルからこの項目を削除し、既定の動作に戻します"}
                onClick={() => save({ [k]: null })}
              >
                {local ? "ローカルで未設定にする" : "項目を削除"}
              </button>
            )}
          </details>
        );
      })}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 一般（ユーザー名、テーマなど）
// ---------------------------------------------------------------------------

/** 値を、説明に出す文字にする。 */
const show = (v: unknown): string => (typeof v === "string" ? v : (JSON.stringify(v) ?? ""));

/** 入力欄の文字を、保存する値にする。JSON として読めれば、その値（数、真偽、オブジェクト）。読めなければ、文字のまま。 */
function parseLoose(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/** 項目を、キーを指定して足す欄（専用の欄のない項目のため）。秘密情報と信頼の記録は、ここからは足せない。 */
function AddSettingForm({ disabled, title, extra, onAdd }: { disabled: boolean; title?: string | undefined; extra?: React.ReactNode; onAdd(key: string, value: unknown): void }) {
  const [key, setKey] = useState("");
  const [value, setValue] = useState("");
  useUnsaved("追加する項目", key.trim() !== "" || value !== "");
  const trimmed = key.trim();
  const problem = trimmed.startsWith("secrets.")
    ? "秘密情報は「秘密情報」から設定してください。"
    : trimmed === "plugins.trust" || trimmed.startsWith("plugins.trust.")
      ? "プラグインと設定の信頼は、確認ダイアログから記録されます。"
      : null;
  return (
    <>
      <h3 className="section-title">キーを指定して項目を追加</h3>
      <div className="setting-row">
        <label htmlFor="setting-add-key">キー</label>
        <input id="setting-add-key" className="input mono" value={key} placeholder="例: plugins.local.formats" disabled={disabled} title={title} onChange={(e) => setKey(e.target.value)} />
      </div>
      <div className="setting-row">
        <label htmlFor="setting-add-value">値（文字列または JSON）</label>
        <input id="setting-add-value" className="input mono" value={value} disabled={disabled} title={title} onChange={(e) => setValue(e.target.value)} />
        {extra}
        <button
          type="button"
          className="btn small"
          disabled={disabled || trimmed === "" || value === "" || problem !== null}
          title={title}
          onClick={() => {
            onAdd(trimmed, parseLoose(value));
            setKey("");
            setValue("");
          }}
        >
          追加
        </button>
      </div>
      {problem && (
        <p className="hint-error" role="alert">
          {problem}
        </p>
      )}
    </>
  );
}

function LocalSettings({ data, onChanged, reload }: { data: SettingsData; onChanged(local: SettingInfo[], key: string): void; reload(): void }) {
  const { api, info, mode } = useStudio();
  const web = mode === "web";
  const { push, reportError } = useToasts();
  const set = async (key: string, value: unknown) => {
    try {
      const local = await api.setLocalSetting({ key, value });
      push("success", `${KNOWN_LABEL[key] ?? key} を変更しました`);
      onChanged(local, key);
    } catch (err) {
      reportError(err, "設定を変更できませんでした");
    }
  };
  const byKey = new Map(data.local.map((s) => [s.key, s] as const));
  const user: SettingInfo = byKey.get("user.name") ?? { key: "user.name", value: info.user.name, source: info.user.source, locked: info.user.locked };
  const theme: SettingInfo = byKey.get("ui.theme") ?? { key: "ui.theme", value: "light", source: "app", locked: false };
  const forward = byKey.get("review.forwardOnPost");
  // 秘密情報は、「秘密情報」で扱う。
  const others = data.local.filter((s) => s.key !== "user.name" && s.key !== "ui.theme" && s.key !== "review.forwardOnPost" && !s.key.startsWith("secrets."));

  return (
    <div className="settings-section">
      <p className="muted small">
        各項目の右側に現在の適用元を表示します。変更は{web ? "個人設定に保存されます。" : "この PC の設定に保存され、プロジェクト設定より優先されます。"}
      </p>
      {/* Web モードではユーザー名はログイン名で、設定では変えられない */}
      {!web && <UserNameRow setting={user} onSet={set} />}
      <div className="setting-row">
        <label htmlFor="ls-theme">テーマ</label>
        <select id="ls-theme" className="input" value={String(theme.value ?? "light")} disabled={theme.locked} onChange={(e) => void set("ui.theme", e.target.value)}>
          {THEME_OPTIONS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <SourceMark s={theme} />
      </div>
      {forward && (
        <div className="setting-row">
          <label htmlFor="ls-forward">レビュー投稿の自動転載</label>
          <select id="ls-forward" className="input" value={String(forward.value ?? "ask")} disabled={forward.locked} onChange={(e) => void set("review.forwardOnPost", e.target.value)}>
            {FORWARD_OPTIONS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <SourceMark s={forward} />
        </div>
      )}
      {others.length > 0 && <h3 className="section-title">その他の設定</h3>}
      {others.map((s) => (
        <GenericRow key={s.key} setting={s} onSet={set} />
      ))}
      <AddSettingForm disabled={false} onAdd={(key, value) => void set(key, value).then(reload)} />
    </div>
  );
}

function SourceMark({ s }: { s: SettingInfo }) {
  if (s.locked)
    return (
      <span className="badge warn" title="プロジェクト設定の localSettings.enforce で固定されています">
        プロジェクト設定で固定
      </span>
    );
  return <span className="muted small">{SOURCE_LABEL[s.source]}</span>;
}

function UserNameRow({ setting, onSet }: { setting: SettingInfo; onSet(key: string, v: unknown): Promise<void> }) {
  const [value, setValue] = useDraft(String(setting.value ?? ""));
  useUnsaved("ユーザー名", value !== String(setting.value ?? ""));
  return (
    <div className="setting-row">
      <label htmlFor="ls-user">ユーザー名</label>
      <input id="ls-user" className="input" value={value} disabled={setting.locked} onChange={(e) => setValue(e.target.value)} />
      {!setting.locked && (
        <>
          <button type="button" className="btn small" disabled={value.trim() === "" || value === String(setting.value ?? "")} onClick={() => void onSet("user.name", value.trim())}>
            保存
          </button>
          <button type="button" className="btn small" disabled={setting.source === "app"} onClick={() => void onSet("user.name", null)} title="この PC の設定から削除し、PC 名を使用します">
            PC 名に戻す
          </button>
        </>
      )}
      <SourceMark s={setting} />
    </div>
  );
}

function GenericRow({ setting, onSet }: { setting: SettingInfo; onSet(key: string, v: unknown): Promise<void> }) {
  const v = setting.value;
  const kind = typeof v === "boolean" ? "boolean" : typeof v === "number" ? "number" : typeof v === "string" || v === undefined || v === null ? "string" : "json";
  const initial = kind === "json" ? JSON.stringify(v, null, 2) : v === undefined || v === null ? "" : String(v);
  const [text, setText] = useDraft(initial);
  const [error, setError] = useState<string | null>(null);
  useUnsaved(setting.key, kind !== "boolean" && text !== initial);
  const id = `ls-${setting.key}`;
  const commit = () => {
    let value: unknown = text;
    if (kind === "number") {
      value = Number(text);
      if (Number.isNaN(value)) return setError("数値を入力してください");
    } else if (kind === "json") {
      try {
        value = JSON.parse(text);
      } catch {
        return setError("JSON の形式が正しくありません");
      }
    }
    setError(null);
    void onSet(setting.key, value);
  };
  return (
    <div className={`setting-row${kind === "json" ? " column" : ""}`}>
      <label htmlFor={id}>
        {KNOWN_LABEL[setting.key] ?? setting.key}
        {KNOWN_LABEL[setting.key] && <span className="muted small mono"> {setting.key}</span>}
      </label>
      {kind === "boolean" ? (
        <input id={id} type="checkbox" checked={v === true} disabled={setting.locked} onChange={(e) => void onSet(setting.key, e.target.checked)} />
      ) : kind === "json" ? (
        <textarea id={id} className="input mono" rows={3} value={text} disabled={setting.locked} onChange={(e) => setText(e.target.value)} />
      ) : (
        <input id={id} className="input" value={text} disabled={setting.locked} inputMode={kind === "number" ? "decimal" : undefined} onChange={(e) => setText(e.target.value)} />
      )}
      {kind !== "boolean" && !setting.locked && (
        <button type="button" className="btn small" disabled={text === initial} onClick={commit}>
          保存
        </button>
      )}
      {!setting.locked && setting.source === "local" && (
        <button type="button" className="btn small" aria-label={`${setting.key} をこの PC の設定から削除`} title="この PC の設定からこの項目を削除します" onClick={() => void onSet(setting.key, null)}>
          削除
        </button>
      )}
      <SourceMark s={setting} />
      {error && <span className="hint-error">{error}</span>}
    </div>
  );
}

/** 「プロジェクト」（既定値と固定）と「このプロジェクトだけ」の、1 つの項目の欄。value は、その場所に書いてある値（なければ undefined）。 */
function ScopedRow({
  id,
  label,
  options,
  placeholder,
  value,
  fixed,
  canFix,
  effective,
  disabled,
  title,
  onSave,
}: {
  id: string;
  label: string;
  options?: [string, string][];
  placeholder?: string;
  value: unknown;
  /** 「プロジェクト」で、この値に固定しているか。 */
  fixed: boolean;
  /** 「固定する」のチェックを出すか（「プロジェクト」だけ）。 */
  canFix: boolean;
  /** いま使われている値と、その出どころ。 */
  effective: string;
  disabled: boolean;
  title?: string | undefined;
  /** 値を保存する（null は、この場所の値を消す）。fixed は、固定するか。 */
  onSave(value: unknown, fixed: boolean): void;
}) {
  const json = !options && value !== undefined && typeof value !== "string";
  const initial = value === undefined ? "" : json ? JSON.stringify(value, null, 2) : String(value);
  const [text, setText] = useDraft(initial);
  const [error, setError] = useState<string | null>(null);
  useUnsaved(label, !options && text !== initial);
  const commit = () => {
    if (!json) return onSave(text, fixed);
    try {
      onSave(JSON.parse(text), fixed);
      setError(null);
    } catch {
      setError("JSON の形式が正しくありません");
    }
  };
  return (
    <div className="setting-row">
      <label htmlFor={id}>{label}</label>
      {options ? (
        <select id={id} className="input" value={initial} disabled={disabled} title={title} onChange={(e) => onSave(e.target.value === "" ? null : e.target.value, fixed)}>
          <option value="">（未設定）</option>
          {options.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
      ) : json ? (
        <textarea id={id} className="input mono" rows={3} value={text} disabled={disabled} title={title} onChange={(e) => setText(e.target.value)} />
      ) : (
        <input id={id} className="input" value={text} placeholder={placeholder ?? "（未設定）"} disabled={disabled} title={title} onChange={(e) => setText(e.target.value)} />
      )}
      {!options && (
        <button type="button" className="btn small" aria-label={`${label} を保存`} disabled={disabled || text === initial || text.trim() === ""} title={title} onClick={commit}>
          保存
        </button>
      )}
      {!options && value !== undefined && (
        <button type="button" className="btn small" aria-label={`${label} を削除`} disabled={disabled} title={title ?? "この適用範囲から値を削除します"} onClick={() => onSave(null, false)}>
          削除
        </button>
      )}
      {canFix && (
        <label className="check" title={title ?? "ユーザーが変更できないようこの値に固定します（localSettings.enforce に保存）"}>
          <input type="checkbox" aria-label={`${label} を固定`} checked={fixed} disabled={disabled || value === undefined} onChange={(e) => onSave(value, e.target.checked)} />
          <span>固定</span>
        </label>
      )}
      <span className="muted small setting-effective">{effective}</span>
      {error && <span className="hint-error">{error}</span>}
    </div>
  );
}

function ScopedGeneral({ scope, data, onSaved }: { scope: "project" | "projectLocal"; data: SettingsData; onSaved(info: ProjectInfo, key: string): void }) {
  const { api, info, mode } = useStudio();
  const { push, reportError } = useToasts();
  const web = mode === "web";
  const manage = canManage(info);
  const project = scope === "project";
  const [busy, setBusy] = useState(false);
  const [addFixed, setAddFixed] = useState(false);
  // 「プロジェクト」は、設定ファイルの localSettings（利用者ごとの設定の、既定値と固定）を編集する。
  const ls: { defaults?: Record<string, unknown>; enforce?: Record<string, unknown> } = (data.projectBase ?? data.project).localSettings ?? {};
  const defaults = ls.defaults ?? {};
  const enforce = ls.enforce ?? {};
  const values: Record<string, unknown> = project ? { ...defaults, ...enforce } : (data.localScopes?.projectLocal ?? {});
  const fixed = (key: string) => project && Object.hasOwn(enforce, key);
  const fromCode = project && data.projectFromCode.includes("localSettings");
  const disabled = busy || (project && (fromCode || !manage.ok));
  const title = !project ? undefined : !manage.ok ? manage.reason : fromCode ? "loc-studio.config.ts で定義されているため、画面からは変更できません" : undefined;
  const effective = (key: string): string => {
    const s = data.local.find((x) => x.key === key);
    return s ? `適用中: ${show(s.value)}（${SOURCE_LABEL[s.source]}）` : "適用中: なし";
  };

  const save = async (key: string, value: unknown, fix: boolean) => {
    setBusy(true);
    try {
      let next: ProjectInfo;
      if (project) {
        const d = { ...defaults };
        const e = { ...enforce };
        delete d[key];
        delete e[key];
        if (value !== null && value !== undefined) (fix ? e : d)[key] = value;
        // 画面に欄のない項目（localSettings のほかのキー）は、そのまま残す。
        const nextLs: Record<string, unknown> = { ...ls };
        if (Object.keys(d).length > 0) nextLs["defaults"] = d;
        else delete nextLs["defaults"];
        if (Object.keys(e).length > 0) nextLs["enforce"] = e;
        else delete nextLs["enforce"];
        next = await api.updateProjectSettings({ patch: { localSettings: Object.keys(nextLs).length > 0 ? nextLs : null } });
      } else {
        next = await api.updateProjectLocal({ settings: { [key]: value ?? null } });
      }
      if (next.restricted) push("warning", "保存しました。設定ファイルが外部で変更されていたため、内容の再確認が必要です");
      else push("success", `${KNOWN_LABEL[key] ?? key} を${value === null || value === undefined ? "削除しました" : "保存しました"}`);
      onSaved(next, key);
    } catch (err) {
      reportError(err, "設定を保存できませんでした");
    } finally {
      setBusy(false);
    }
  };

  const known = ["user.name", "ui.theme", "review.forwardOnPost"];
  const others = Object.keys(values).filter((k) => !known.includes(k) && !k.startsWith("secrets.") && k !== "plugins.trust" && !k.startsWith("plugins.trust."));
  const row = (key: string, label: string, extra: { options?: [string, string][]; placeholder?: string } = {}) => (
    <ScopedRow
      key={key}
      id={`ss-${scope}-${key}`}
      label={label}
      {...extra}
      value={values[key]}
      fixed={fixed(key)}
      canFix={project}
      effective={effective(key)}
      disabled={disabled}
      title={title}
      onSave={(value, fix) => void save(key, value, fix)}
    />
  );

  return (
    <div className="settings-section">
      <p className="muted small">
        {project
          ? "ユーザー設定のプロジェクト既定値です。「固定」をチェックすると、ユーザー側で変更できなくなります。"
          : "この PC のこのプロジェクトのみの設定です。「この PC」に同じ項目がある場合はそちらが優先されます。"}
      </p>
      {project && !manage.ok && <p className="hint-error">{manage.reason}</p>}
      {project && fromCode && (
        <p className="small">
          <CodeMark /> この項目（localSettings）はコード設定で定義されています。
        </p>
      )}
      {project && (data.projectFromLocal ?? []).includes("localSettings") && (
        <p className="small">
          <span className="badge warn">ローカル上書き中</span> この PC では loc-studio.local.json の localSettings が適用されています。ここで保存した値はチームに共有されます。
        </p>
      )}
      {/* Web モードではユーザー名はログイン名で、設定では変えられない */}
      {!web && row("user.name", "ユーザー名", { placeholder: project ? "例: {osUser}（{hostname} 使用可）" : "（未設定）" })}
      {row("ui.theme", "テーマ", { options: THEME_OPTIONS })}
      {row("review.forwardOnPost", "レビュー投稿の自動転載", { options: FORWARD_OPTIONS })}
      {others.length > 0 && <h3 className="section-title">その他の設定</h3>}
      {others.map((k) => row(k, k))}
      <AddSettingForm
        disabled={disabled}
        title={title}
        extra={
          project ? (
            <label className="check" title="ユーザーが変更できないようこの値に固定します">
              <input type="checkbox" aria-label="追加する項目を固定" checked={addFixed} disabled={disabled} onChange={(e) => setAddFixed(e.target.checked)} />
              <span>固定</span>
            </label>
          ) : undefined
        }
        onAdd={(key, value) => void save(key, value, project && addFixed)}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// 秘密情報
// ---------------------------------------------------------------------------

const PLACE_LABEL = { user: "この PC", projectLocal: "このプロジェクトのみ", env: "環境変数" } as const;

/** 秘密情報が置いてある場所と、プラグインが使う値の出どころ。 */
function secretStatus(s: SecretInfo): string {
  const places = (["user", "projectLocal", "env"] as const).filter((p) => s[p]).map((p) => PLACE_LABEL[p]);
  if (places.length === 0) return "未設定";
  return `設定済み: ${places.join("、")} ／ 適用元: ${s.source ? PLACE_LABEL[s.source] : "なし"}`;
}

function SecretSettings({ scope, data, onSaved, reload }: { scope: SettingsScope; data: SettingsData; onSaved(info: ProjectInfo): void; reload(): void }) {
  const { api, mode } = useStudio();
  const { push, reportError } = useToasts();
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  useUnsaved("追加する秘密情報", name.trim() !== "" || value !== "");
  const secrets = data.secrets ?? [];

  if (mode === "web") {
    return (
      <div className="settings-section">
        <p className="small">Web モードでは、API キーなどの秘密情報はサーバーの環境変数（LOC_STUDIO_SECRET_&lt;名前&gt;）で設定します。画面からは設定できません。</p>
      </div>
    );
  }

  const place = scope === "user" ? "user" : "projectLocal";
  const set = async (secret: string, next: string | null): Promise<boolean> => {
    setBusy(true);
    try {
      if (scope === "user") {
        await api.setLocalSetting({ key: `secrets.${secret}`, value: next });
        reload();
      } else {
        onSaved(await api.updateProjectLocal({ settings: { [`secrets.${secret}`]: next } }));
      }
      push("success", next === null ? `秘密情報「${secret}」を「${PLACE_LABEL[place]}」から削除しました` : `秘密情報「${secret}」を保存しました`);
      return true;
    } catch (err) {
      reportError(err, `秘密情報「${secret}」を保存できませんでした`);
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (scope === "project") {
    return (
      <div className="settings-section">
        <p className="small">
          API キーなどの秘密情報はチーム共有の設定ファイルには保存できません。上の適用範囲から「この PC」または「このプロジェクトのみ」を選んで設定するか、環境変数（LOC_STUDIO_SECRET_&lt;名前&gt;）で指定してください。
        </p>
        {secrets.length > 0 && <h3 className="section-title">このプロジェクトで使用する秘密情報</h3>}
        {secrets.map((s) => (
          <section key={s.name} className="secret-row" aria-label={`秘密情報 ${s.name}`}>
            <SecretHead secret={s} />
          </section>
        ))}
      </div>
    );
  }

  return (
    <div className="settings-section">
      <p className="muted small">
        プラグインが外部サービスへ接続する際に使用する API キーなどの値です。保存した値は画面に表示されません。
        {scope === "user" ? "この PC で開くすべてのプロジェクトで使用されます。" : "この PC のこのプロジェクトのみで使用されます。「この PC」に同じ名前がある場合はそちらが優先されます。"}
      </p>
      {secrets.map((s) => (
        <SecretRow key={s.name} secret={s} here={s[place]} scope={scope} busy={busy} onSet={set} />
      ))}
      <h3 className="section-title">名前を指定して秘密情報を追加</h3>
      <p className="muted small">一覧にない秘密情報は、プラグインの仕様に記載された名前を入力して追加してください。</p>
      <div className="setting-row">
        <label htmlFor="secret-add-name">名前</label>
        <input id="secret-add-name" className="input mono" value={name} disabled={busy} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="setting-row">
        <label htmlFor="secret-add-value">値</label>
        <input id="secret-add-value" className="input mono" type="password" autoComplete="off" value={value} disabled={busy} onChange={(e) => setValue(e.target.value)} />
        <button
          type="button"
          className="btn small"
          disabled={busy || name.trim() === "" || value === ""}
          onClick={() =>
            void set(name.trim(), value).then((ok) => {
              if (ok) {
                setName("");
                setValue("");
              }
            })
          }
        >
          追加
        </button>
      </div>
    </div>
  );
}

function SecretHead({ secret }: { secret: SecretInfo }) {
  return (
    <>
      <div className="secret-head">
        <strong>{secret.label ?? secret.name}</strong> <span className="mono muted small">{secret.name}</span>
        {secret.plugin && (
          <span className="badge" title="この秘密情報を宣言しているプラグイン">
            {secret.plugin}
          </span>
        )}
      </div>
      {secret.description && <p className="muted small">{secret.description}</p>}
      <p className="small secret-status">{secretStatus(secret)}</p>
    </>
  );
}

function SecretRow({ secret, here, scope, busy, onSet }: { secret: SecretInfo; here: boolean; scope: SettingsScope; busy: boolean; onSet(name: string, value: string | null): Promise<boolean> }) {
  const [value, setValue] = useState("");
  useUnsaved(`秘密情報 ${secret.label ?? secret.name}`, value !== "");
  const id = `secret-${scope}-${secret.name}`;
  const label = secret.label ?? secret.name;
  return (
    <section className="secret-row" aria-label={`秘密情報 ${secret.name}`}>
      <SecretHead secret={secret} />
      <div className="setting-row">
        <label htmlFor={id}>{here ? `${label} の新しい値` : `${label} の値`}</label>
        <input id={id} className="input mono" type="password" autoComplete="off" value={value} placeholder={here ? "設定済み（変更する場合のみ入力）" : "未設定"} disabled={busy} onChange={(e) => setValue(e.target.value)} />
        <button type="button" className="btn small" aria-label={`${label} を保存`} disabled={busy || value === ""} onClick={() => void onSet(secret.name, value).then((ok) => ok && setValue(""))}>
          保存
        </button>
        {here && (
          <button type="button" className="btn small" aria-label={`${label} を削除`} disabled={busy} title={`「${PLACE_LABEL[scope === "user" ? "user" : "projectLocal"]}」からこの秘密情報を削除します`} onClick={() => void onSet(secret.name, null)}>
            削除
          </button>
        )}
      </div>
    </section>
  );
}
