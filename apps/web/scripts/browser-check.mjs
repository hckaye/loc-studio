// 画面を本物のブラウザ（ヘッドレスの Chrome / Edge）で操作して確かめる。
// コンポーネントのテスト（jsdom）では分からない、本番ビルドの画面とサーバーをつないだ動きを見る。
// 使い方: npm run build:web && npm run check:browser
//   ブラウザの場所は環境変数 LOC_STUDIO_CHROME で指定できる。見つからなければ、何も確かめずに終了コード 2 で終わる。
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(appDir, "../..");
const sample = path.join(repoRoot, "examples", "sample-project");

function findBrowser() {
  const candidates = [
    process.env.LOC_STUDIO_CHROME,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  return candidates.find((p) => p && existsSync(p));
}

const browserPath = findBrowser();
if (!browserPath) {
  console.error("ブラウザ（Chrome / Edge / Chromium）が見つからないため、確かめていません。LOC_STUDIO_CHROME に場所を指定してください。");
  process.exit(2);
}

let failures = 0;
function check(cond, label, detail) {
  if (cond) console.log(`  OK  ${label}`);
  else {
    failures++;
    console.log(`  NG  ${label}${detail !== undefined ? `\n      ${typeof detail === "string" ? detail : JSON.stringify(detail)}`.slice(0, 600) : ""}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });

// ---- 一時のプロジェクト（サンプルの写し）。確かめたい設定を足す。
const tmp = mkdtempSync(path.join(os.tmpdir(), "loc-studio-browser-"));
const project = path.join(tmp, "project");
const userData = path.join(tmp, "user");
cpSync(sample, project, { recursive: true });
const UI_FILE = path.join(project, "Assets", "Text", "system", "ui.csv");
{
  const file = path.join(project, "loc-studio.project.json");
  const config = JSON.parse(readFileSync(file, "utf8"));
  // 「確定」にできるのは「作業中」からだけ。編集画面の長さは幅で数える。
  config.columns = config.columns.map((c) =>
    c.id === "textStatus"
      ? { ...c, type: { default: "todo", enum: [{ value: "todo", label: "未着手" }, { value: "wip", label: "作業中" }, { value: "done", label: "確定", complete: true, from: ["wip"] }] } }
      : c,
  );
  config.editor = { count: { unit: "width" } };
  // 用語集: UI_GOLD の行に用語の印を付け、ツリーの外の CSV（用語ソース builtin.csvGlossary）から「所持金」を読む。用語の記法で色分けする。
  config.syntaxes = [...config.syntaxes, "builtin.glossary"];
  config.formats = config.formats.map((fm, i) => (i === 0 ? { ...fm, options: { ...fm.options, term: { keys: ["UI_GOLD"] } } } : fm));
  config.glossaries = [{ use: "builtin.csvGlossary", options: { path: "glossary/terms.csv", key: "ID", text: { ja: "JP", JaEnglish: "EN" } } }];
  mkdirSync(path.join(project, "glossary"), { recursive: true });
  writeFileSync(path.join(project, "glossary", "terms.csv"), "ID,JP,EN\nTERM_GOLD,所持金,Gold\n");
  // 日付の列（共有 DB に持つ、行に 1 つの列）。進捗は、原文の文字数で数える。
  config.columns.push({ id: "due", kind: "meta", scope: "entry", type: "date", source: "builtin.db", label: "期日" });
  config.grid = { progressUnit: "characters" };
  // 行が対象のアクション（「一括アクション」の確認に使う）。韓国語のステータスを「作業中」にする。
  config.actions = ["check.mark", "check.echo"];
  // 設定を宣言したプラグイン（入口が関数の形）。アクションが、設定の値を読んで結果の文言にする。
  writeFileSync(
    path.join(project, "loc-studio-plugins", "check-settings.mjs"),
    `export default (setup) => ({
  name: "browser-check-settings",
  version: "1.0.0",
  settings: [
    { key: "prefix", label: "接頭辞", description: "アクションの結果の先頭に付ける文字です。", type: "string", default: "既定" },
    { key: "limit", label: "上限", type: "number", default: 3 },
    { key: "mode", label: "やり方", type: "enum", options: [{ value: "strict", label: "きびしく" }, { value: "loose", label: "ゆるく" }], default: "strict" },
    { key: "enabled", label: "使う", type: "boolean", default: true },
  ],
  actions: [{
    id: "check.echo",
    label: "設定を読む",
    target: "row",
    async run() {
      return { message: "接頭辞: " + setup.settings.get("prefix") + " / 上限: " + setup.settings.get("limit") + " / " + setup.settings.get("mode") };
    },
  }],
});
`,
  );
  writeFileSync(
    path.join(project, "loc-studio-plugins", "check-actions.mjs"),
    `export default {
  name: "browser-check-actions",
  actions: [{
    id: "check.mark",
    label: "作業中にする",
    target: "row",
    async run(ctx) {
      return { patches: [{ resourceId: ctx.entry.resource.id, entryKey: ctx.entry.key, columnId: "textStatus", language: "ko", value: "wip" }] };
    },
  }],
};
`,
  );
  writeFileSync(file, JSON.stringify(config, null, 2));
}
const CONFIG_FILE = path.join(project, "loc-studio.project.json");
const readConfig = () => JSON.parse(readFileSync(CONFIG_FILE, "utf8"));

// ---- サーバー（本番ビルド）
const standalone = path.join(appDir, ".next", "standalone", "apps", "web", "server.js");
if (!existsSync(standalone)) {
  console.error("画面の本番ビルドがありません。先に npm run build:web を実行してください。");
  process.exit(2);
}
const launcher = existsSync(path.join(path.dirname(standalone), "launch.mjs")) ? path.join(path.dirname(standalone), "launch.mjs") : path.join(appDir, "scripts", "launch.mjs");
const TOKEN = "browser-check-token";
const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, [launcher], {
  env: { ...process.env, NODE_ENV: "production", PORT: String(port), LOC_STUDIO_MODE: "local", LOC_STUDIO_LOCAL_TOKEN: TOKEN, LOC_STUDIO_PROJECT: project, LOC_STUDIO_USER_DATA_DIR: userData },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));

// ---- ブラウザ（DevTools のプロトコルで操作する）
const profile = path.join(tmp, "chrome-profile");
const browser = spawn(browserPath, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--disable-gpu", "--window-size=1600,1000", "about:blank"], {
  stdio: ["ignore", "ignore", "pipe"],
});
const wsUrl = await new Promise((resolve, reject) => {
  let err = "";
  const timer = setTimeout(() => reject(new Error(`ブラウザが起動しませんでした: ${err.slice(0, 300)}`)), 30_000);
  browser.stderr.on("data", (d) => {
    err += d;
    const m = /DevTools listening on (ws:\/\/\S+)/.exec(err);
    if (m) {
      clearTimeout(timer);
      resolve(m[1]);
    }
  });
});

const socket = new WebSocket(wsUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});
let nextId = 1;
const pending = new Map();
socket.addEventListener("message", (ev) => {
  const msg = JSON.parse(ev.data);
  const p = pending.get(msg.id);
  if (!p) return;
  pending.delete(msg.id);
  if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`));
  else p.resolve(msg.result);
});
const send = (method, params = {}, sessionId) =>
  new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject, method });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
await send("Runtime.enable", {}, sessionId);
await send("Page.enable", {}, sessionId);

/** ページの中で式を評価して、値を返す。 */
async function evaluate(expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
  if (r.exceptionDetails) throw new Error(`ページの中で例外: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}\n${expression.slice(0, 200)}`);
  return r.result.value;
}

// ページの中で使う小さな道具（名前でボタンを探す、React の入力欄に値を入れる、など）。
const HELPERS = `
window.__t = {
  name: (el) => (el.getAttribute("aria-label") ?? el.textContent ?? "").replace(/\\s+/g, " ").trim(),
  all: (selector, root) => [...(root ?? document).querySelectorAll(selector)],
  button: (re, root) => __t.all("button", root).find((b) => re.test(__t.name(b))),
  dialog: (re) => __t.all('[role="dialog"]').find((d) => re.test(d.getAttribute("aria-label") ?? d.querySelector("h2, h1, .dialog-title")?.textContent ?? d.textContent ?? "")),
  setValue: (el, value) => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  },
  select: (el, value) => {
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(el, value);
    el.dispatchEvent(new Event("change", { bubbles: true }));
  },
  labeled: (label, root) => (root ?? document).querySelector('[aria-label="' + label + '"]'),
  // キーのセルには、用語の印（「用語」）が並ぶことがあるので、キーの部分だけを読む。
  keys: () => __t.all("[data-row] .k-key").map((c) => (c.querySelector(".cell-key") ?? c).textContent.trim()),
  toasts: () => __t.all(".toast-msg").map((t) => t.textContent),
};
true`;

async function until(expression, what, ms = 20_000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const v = await evaluate(expression);
    if (v) return v;
    if (Date.now() > deadline) throw new Error(`待っても起きませんでした: ${what}`);
    await sleep(100);
  }
}
const SHOTS = process.env.LOC_STUDIO_BROWSER_SHOTS;
/** 画面写真を撮る（LOC_STUDIO_BROWSER_SHOTS にフォルダを指定したときだけ。確認の結果には影響しない）。 */
async function shot(name) {
  if (!SHOTS) return;
  const r = await send("Page.captureScreenshot", { format: "png" }, sessionId);
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(path.join(SHOTS, `${name}.png`), Buffer.from(r.data, "base64"));
}
/**
 * 設定の画面の、左の一覧のページ（プロジェクト設定の項目、プラグイン）を開く。
 * 保存の直後は、設定を読み直すまで、欄に保存していない変更が残ることがある（移る前の確認が出る）。そのときは、編集に戻って、もう一度試す。
 */
async function settingsPage(name) {
  const item = `[...document.querySelectorAll('[role="dialog"] .settings-nav-sub')].find((b) => b.textContent.trim() === ${JSON.stringify(name)})`;
  const confirm = `document.querySelector('[role="alertdialog"][aria-label="未保存の変更の確認"]')`;
  for (let attempt = 0; ; attempt++) {
    await until(`(() => { const el = ${item}; if (!el) return false; if (el.getAttribute("aria-current") !== "page") el.click(); return true; })()`, `設定の「${name}」のページを押す`);
    try {
      await until(`${item}?.getAttribute("aria-current") === "page" || !!${confirm}`, `設定の「${name}」のページが開く`);
    } catch (err) {
      if (attempt >= 5) throw err;
    }
    if (await evaluate(`${item}?.getAttribute("aria-current") === "page"`)) return;
    if (attempt >= 5) throw new Error(`設定の「${name}」のページを開けませんでした（保存していない変更の確認が出たまま）`);
    await evaluate(`[...(${confirm}?.querySelectorAll("button") ?? [])].find((b) => b.textContent.trim() === "編集に戻る")?.click(), true`);
    await new Promise((r) => setTimeout(r, 300));
  }
}
const click = (finder, what) => until(`(() => { const el = ${finder}; if (!el || el.disabled) return false; el.click(); return true; })()`, `${what} を押す`);
const fileHas = (text) => readFileSync(UI_FILE, "utf8").includes(text);
const untilFile = async (cond, what) => {
  const deadline = Date.now() + 20_000;
  while (!cond()) {
    if (Date.now() > deadline) throw new Error(`待っても起きませんでした: ${what}`);
    await sleep(100);
  }
};

/** Web モードのサーバーと、役割を絞った利用者を用意する（アカウントと割り当てはコマンドラインで作る）。 */
function prepareWebMode() {
  const wproject = path.join(tmp, "web-project");
  cpSync(sample, wproject, { recursive: true });
  const file = path.join(wproject, "loc-studio.project.json");
  const config = JSON.parse(readFileSync(file, "utf8"));
  // ステータスだけ変えられる役割。本文、行の構成、リソースの作成はできない。
  config.roles = { lqa: { label: "LQA", can: ["edit", "review"], editColumns: ["textStatus"] } };
  writeFileSync(file, JSON.stringify(config, null, 2));
  const data = path.join(tmp, "web-data");
  const serverConfig = path.join(tmp, "server.json");
  writeFileSync(serverConfig, JSON.stringify({ projects: [{ id: "sample", name: "Sample", root: wproject }], auth: { mode: "password" }, serverDb: { driver: "sqlite", path: path.join(tmp, "server.db") } }));
  const cli = (args, env = {}) => {
    const r = spawnSync(process.execPath, [path.join(repoRoot, "apps", "cli", "dist", "index.js"), ...args, "--data-dir", data, "--server-config", serverConfig], {
      env: { ...process.env, ...env },
      encoding: "utf8",
    });
    if (r.status !== 0) throw new Error(`コマンドラインが失敗しました（${args.join(" ")}）: ${r.stderr || r.stdout}`);
  };
  cli(["user", "add", "lqa1", "--password-env", "LQA_PASSWORD"], { LQA_PASSWORD: "lqa-pass-1234" });
  cli(["member", "set", "sample", "lqa1", "--role", "lqa"]);
  return { data, serverConfig };
}

let webServer;
let firstServer;
let llmServer;
let viewServer;
let labelServer;
let labelMock;
let mockLlm;
let exitCode = 1;
try {
  // サーバーが答えるまで待つ。
  for (let i = 0; ; i++) {
    try {
      await fetch(base);
      break;
    } catch {
      if (i > 100) throw new Error(`サーバーが起動しませんでした:\n${serverLog.slice(-500)}`);
      await sleep(300);
    }
  }
  console.log(`ブラウザ: ${browserPath}\nサーバー: ${base}\n`);

  await send("Page.navigate", { url: `${base}/?token=${TOKEN}` }, sessionId);
  await until("document.readyState === 'complete'", "ページの読み込み");
  await evaluate(HELPERS);

  console.log("== 開く（設定とプラグインの信頼の確認） ==");
  // 信頼の確認のボタンを押していき、表が出て、確認を待っているものがなくなるまで待つ。
  // （プラグインを読み込まなくても表は出るので、表が出たことだけでは、確認が済んだか分からない。）
  await until(
    `(async () => {
      const b = __t.button(/^(信頼して開く|信頼して読み込む)$/);
      if (b) {
        if (!b.disabled) b.click();
        return false;
      }
      if (!document.querySelector('[data-row="0"] .k-key')) return false;
      const info = await fetch("/api/rpc/info", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ params: {} }) }).then((r) => r.json());
      return info.result?.restricted !== true && info.result?.untrustedPlugins === 0;
    })()`,
    "信頼の確認を済ませて、表が出る",
    60_000,
  );
  check(true, "設定とプラグインを信頼すると、表が出る");

  console.log("== ツリーと並べ替え ==");
  await click(`__t.all(".tree-row.resource").find((b) => /ui\\.csv/.test(b.textContent))`, "ツリーの ui.csv");
  await until(`__t.keys()[0] === "UI_OK"`, "ui.csv の行が出る");
  check((await evaluate(`__t.keys().join(",")`)) === "UI_OK,UI_CANCEL,UI_SAVE_CONFIRM,UI_GOLD", "リソースの中の順で行が並ぶ");
  // ui.csv の原文（日本語）は 2 + 5 + 8 + 12 = 27 文字。進捗の列（レビュー）は 4 言語にあるので、27 × 4 = 108。
  const uiProgress = `__t.all(".tree-row.resource").find((b) => /ui\\.csv/.test(b.textContent))?.querySelector(".tree-progress")?.title.split("\\n")[0]`;
  await until(`!!(${uiProgress})`, "ツリーに ui.csv の進捗が出る");
  check((await evaluate(uiProgress)) === "合計 0 / 108 文字（原文）（0%）", "ツリーの進捗を、設定の単位（原文の文字数）で数え、単位を示す", await evaluate(uiProgress));
  await click(`__t.button(/^キー で並べ替え/)`, "キーの見出し");
  await until(`__t.keys()[0] === "UI_CANCEL"`, "キーの昇順になる");
  check((await evaluate(`__t.keys().join(",")`)) === "UI_CANCEL,UI_GOLD,UI_OK,UI_SAVE_CONFIRM", "見出しを押すと、キーの昇順になる");
  await click(`__t.button(/^キー で並べ替え/)`, "キーの見出し（2 回目）");
  await until(`__t.keys()[0] === "UI_SAVE_CONFIRM"`, "キーの降順になる");
  check(true, "もう一度押すと、降順になる");
  await click(`__t.button(/^キー で並べ替え/)`, "キーの見出し（3 回目）");
  await until(`__t.keys()[0] === "UI_OK"`, "リソースの中の順に戻る");
  check(true, "3 回目で、リソースの中の順に戻る");

  console.log("== 行の追加・キーの変更・削除 ==");
  const selectRow = (i) => evaluate(`document.querySelector('[data-row="${i}"] .k-key').dispatchEvent(new MouseEvent("mousedown", { bubbles: true })), true`);
  // 本物のマウスの操作（右クリック、Ctrl / Shift を押しながらのクリック）。メニューや選択は、ブラウザのイベントの順で決まるため。
  const MODS = { alt: 1, ctrl: 2, meta: 4, shift: 8 };
  const centerOf = (finder) => evaluate(`(() => { const el = ${finder}; if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + Math.min(r.width / 2, 40), y: r.top + r.height / 2 }; })()`);
  const mouseClick = async (finder, { button = "left", modifiers = 0 } = {}) => {
    const at = await centerOf(finder);
    if (!at) throw new Error(`押す場所が見つかりません: ${finder}`);
    await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y, modifiers }, sessionId);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button, buttons: button === "right" ? 2 : 1, clickCount: 1, modifiers }, sessionId);
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button, buttons: 0, clickCount: 1, modifiers }, sessionId);
  };
  const cellMenu = `document.querySelector('[role="menu"][aria-label="セルと行の操作"]')`;
  const menuItems = () => evaluate(`__t.all('[role="menuitem"]', ${cellMenu}).map((b) => b.querySelector("span").textContent)`);
  const menuItem = (name) => `__t.all('[role="menuitem"]', ${cellMenu}).find((b) => b.querySelector("span").textContent === ${JSON.stringify(name)})`;
  /** セルを右クリックして、メニューが出るのを待つ。 */
  const rightClick = async (finder) => {
    await mouseClick(finder, { button: "right" });
    await until(`!!${cellMenu}`, "右クリックのメニューが出る");
  };
  await selectRow(0);
  await click(`__t.button(/^＋ 行を追加$/)`, "＋ 行を追加");
  await until(`!!__t.all('[role="dialog"] input')[0]`, "行を追加のダイアログ");
  await evaluate(`__t.setValue(__t.all('[role="dialog"] input')[0], "UI_BROWSER"), true`);
  await click(`__t.button(/^追加する$/)`, "追加する");
  await untilFile(() => fileHas("UI_BROWSER"), "リソースに行が書かれる");
  const lines = readFileSync(UI_FILE, "utf8").split("\n");
  check(lines[1].startsWith("UI_OK,") && lines[2].startsWith("UI_BROWSER,"), "選んだ行の後ろに、行がリソースへ書かれる", lines.slice(0, 4));
  await until(`__t.keys()[1] === "UI_BROWSER"`, "表に足した行が出る");
  check(true, "足した行が、表にも出る");

  // キーの変更は、右クリックのメニューから（ダブルクリックでも開ける）。
  await rightClick(`document.querySelector('[data-row="1"] .k-key')`);
  check((await menuItems()).includes("キーを変更…"), "キーのセルの右クリックのメニューに、キーの変更がある", await menuItems());
  await click(menuItem("キーを変更…"), "メニューの「キーを変更…」");
  await until(`__t.all('[role="dialog"] input')[0]?.value === "UI_BROWSER"`, "キーを変更のダイアログに、いまのキーが入っている");
  await evaluate(`__t.setValue(__t.all('[role="dialog"] input')[0], "UI_RENAMED"), true`);
  await click(`__t.button(/^変更する$/)`, "変更する");
  await untilFile(() => fileHas("UI_RENAMED") && !fileHas("UI_BROWSER"), "キーが書き換わる");
  await until(`__t.keys()[1] === "UI_RENAMED"`, "表のキーが変わる");
  check(true, "キーを変えると、リソースと表の両方が変わる");

  await selectRow(1);
  check((await evaluate(`__t.button(/^行を削除/).disabled`)) === false, "行を選ぶと、「行を削除」を押せる");
  await click(`__t.button(/^行を削除/)`, "行を削除");
  await click(`__t.button(/^削除する$/)`, "削除する");
  await untilFile(() => !fileHas("UI_RENAMED"), "行が消える");
  await until(`__t.keys().join(",") === "UI_OK,UI_CANCEL,UI_SAVE_CONFIRM,UI_GOLD"`, "表から行が消える");
  check(true, "行を消すと、リソースと表の両方から消える");

  console.log("== 下のバーの、検証の結果と、設定とファイルの警告 ==");
  {
    const footerButtons = () => evaluate(`__t.all("footer button").map((b) => b.textContent.trim())`);
    await until(`__t.all("footer button").some((b) => b.textContent.trim().startsWith("このファイルの検証:"))`, "下のバーに、このファイルの検証の結果が出る");
    const labels = await footerButtons();
    check(labels.some((t) => /^このファイルの検証: (問題なし|.*(エラー|警告|情報) \d)/.test(t)), "このファイルの検証の結果を、重さごとの数で出す", labels);
    check(labels.some((t) => t.startsWith("設定とファイルの警告:")) && !labels.includes("問題なし"), "設定とファイルの警告は、検証の結果と別の名前で出す（「問題なし」だけの表示はない）", labels);
  }

  console.log("== 絞り込み ==");
  check((await evaluate(`!document.querySelector('select[aria-label="問題の重要度"]')`)) === true, "「問題あり」を押すまで、重さの選択は出ない");
  await click(`__t.button(/^問題あり$/)`, "問題あり");
  await until(`document.querySelector('select[aria-label="問題の重要度"]')?.value === "warning"`, "重さの選択が出る");
  check(true, "「問題あり」を押すと、重さを選べる（既定は警告以上）");
  await click(`__t.button(/^問題あり$/)`, "問題あり（解除）");
  await until(`__t.keys().length === 4`, "絞り込みを外すと全行が出る");

  console.log("== 選択肢の遷移の制限 ==");
  await click(`__t.all('[data-row="0"] .k-enum button')[0]`, "ステータスのセル");
  await until(`!!document.querySelector('[role="listbox"]')`, "選択肢が開く");
  const options = await evaluate(`__t.all('[role="listbox"] [role="option"]').map((o) => [o.textContent.trim(), o.getAttribute("aria-disabled"), o.title])`);
  check(
    JSON.stringify(options) === JSON.stringify([["未着手", "false", ""], ["作業中", "false", ""], ["確定", "true", "「確定」には 作業中 からのみ変更できます"]]),
    "いまの値から変えられない選択肢は、理由つきで選べない",
    options,
  );
  await evaluate(`__t.all('[role="listbox"] [role="option"]')[2].click(), true`);
  await sleep(300);
  check((await evaluate(`__t.all('[data-row="0"] .k-enum button')[0].textContent.trim()`)).startsWith("未着手"), "選べない選択肢を押しても、値は変わらない");
  await evaluate(`__t.all('[role="listbox"] [role="option"]')[1]?.click(), true`);
  await until(`__t.all('[data-row="0"] .k-enum button')[0].textContent.trim().startsWith("作業中")`, "作業中に変わる");
  check(true, "選べる選択肢は、押すと変わる");

  console.log("== 元に戻す・やり直す ==");
  await until(`!__t.button(/^元に戻す$/).disabled`, "「元に戻す」が押せるようになる");
  check((await evaluate(`__t.button(/^元に戻す$/).title`)) === "元に戻す（Ctrl+Z）: UI_OK の テキスト（日本語）", "「元に戻す」の説明に、戻す変更が出る", await evaluate(`__t.button(/^元に戻す$/).title`));
  await click(`__t.button(/^元に戻す$/)`, "元に戻す");
  await until(`__t.all('[data-row="0"] .k-enum button')[0].textContent.trim().startsWith("未着手")`, "未着手に戻る");
  check(true, "「元に戻す」で、ステータスが前の値に戻る");
  await evaluate(`document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "y", ctrlKey: true, bubbles: true })), true`);
  await until(`__t.all('[data-row="0"] .k-enum button')[0].textContent.trim().startsWith("作業中")`, "作業中に戻る");
  check(true, "Ctrl+Y で、元に戻した変更をやり直せる");
  await evaluate(`document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true })), true`);
  await until(`__t.all('[data-row="0"] .k-enum button')[0].textContent.trim().startsWith("未着手")`, "Ctrl+Z で未着手に戻る");
  check(true, "Ctrl+Z で元に戻せる");
  // あとの確認のために、作業中にしておく。
  await evaluate(`document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "y", ctrlKey: true, bubbles: true })), true`);
  await until(`__t.all('[data-row="0"] .k-enum button')[0].textContent.trim().startsWith("作業中")`, "作業中に戻す");

  console.log("== 日付の列 ==");
  const dueCell = `document.querySelector('[data-row="0"] .k-string')`;
  await evaluate(`${dueCell}.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })), true`);
  await until(`!!${dueCell}.querySelector("input")`, "日付のセルが編集の状態になる");
  check((await evaluate(`${dueCell}.querySelector("input").type`)) === "date", "日付の列のセルは、日付の入力欄で編集する");
  await evaluate(`(() => { const el = ${dueCell}.querySelector("input"); __t.setValue(el, "2026-11-15"); el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); return true; })()`);
  await until(`!${dueCell}.querySelector("input") && ${dueCell}.textContent.includes("2026-11-15")`, "日付がセルに出る");
  check(true, "日付を入れて Enter で、値が保存されて表に出る");
  // 読み直しても残っている（共有 DB に書かれた）。
  await click(`__t.all(".tree-row.resource").find((b) => /chapter01\\.csv/.test(b.textContent))`, "ツリーの chapter01.csv");
  await until(`__t.keys()[0] !== "UI_OK" && __t.keys().length > 0`, "別のリソースの行が出る");
  await click(`__t.all(".tree-row.resource").find((b) => /ui\\.csv/.test(b.textContent))`, "ツリーの ui.csv");
  await until(`__t.keys()[0] === "UI_OK"`, "ui.csv の行が出る");
  check((await evaluate(`${dueCell}.textContent.trim()`)) === "2026-11-15", "リソースを開き直しても、日付が残っている", await evaluate(`${dueCell}.textContent.trim()`));

  console.log("== 用語集（行の印） ==");
  check((await evaluate(`__t.all('[data-row="3"] .k-key .term-badge').map((e) => e.textContent).join(",")`)) === "用語", "用語の印を付けた行のキーに「用語」と出る");
  check((await evaluate(`__t.all('[data-row="0"] .k-key .term-badge').length`)) === 0, "ほかの行には出ない");

  console.log("== 編集モーダル（参照の変数と用語、長さの数え方） ==");
  // UI_GOLD（4 行目）の、2 つ目の言語（日本語を基にする言語）の本文を開く。
  await evaluate(`__t.all('[data-row="3"] .k-text')[1].dispatchEvent(new MouseEvent("dblclick", { bubbles: true })), true`);
  await until(`!!document.querySelector("#edit-textarea")`, "編集モーダルが開く");
  await until(`!!__t.button(/^\\{gold\\} を本文に挿入$/)`, "原文の変数のボタンが出る");
  await until(`!!document.querySelector('[aria-label="参照"] [data-token="term"]')`, "参照の本文の用語に印が付く");
  check((await evaluate(`__t.all('[aria-label="参照"] [data-token]').map((e) => e.getAttribute("data-token") + ":" + e.textContent).join(",")`)) === "term:所持金,variable:{gold}", "参照の本文の用語と変数に、種類の印が付く");
  check(
    (await evaluate(`document.querySelector('[aria-label="参照"] [data-token="term"]').getAttribute("title")`)) === "用語: 英語（日本語から翻訳）では「Gold」",
    "用語にマウスを置くと、編集中の言語の訳語が出る",
    await evaluate(`document.querySelector('[aria-label="参照"] [data-token="term"]').getAttribute("title")`),
  );
  await until(`!!__t.button(/^訳語「Gold」を本文に挿入$/)`, "「原文の用語」に訳語のボタンが出る");
  check(true, "用語ソース（ツリーの外の CSV）の用語の訳語が、「原文の用語」に出る");
  await evaluate(`__t.setValue(document.querySelector("#edit-textarea"), "Gold: "), true`);
  await until(`__t.button(/^\\{gold\\} を本文に挿入$/).className.includes("missing")`, "本文にない変数が目立つ");
  check(true, "本文から変数を消すと、ボタンが「まだない」の見た目になる");
  check((await evaluate(`document.querySelector("[data-count-unit]").textContent.replace(/\\s+/g, " ").trim()`)) === "6 幅", "長さを、設定の数え方（幅）で出す");
  await evaluate(`(() => { const ta = document.querySelector("#edit-textarea"); ta.focus(); ta.setSelectionRange(6, 6); return true; })()`);
  await click(`__t.button(/^\\{gold\\} を本文に挿入$/)`, "変数のボタン");
  await until(`document.querySelector("#edit-textarea").value === "Gold: {gold}"`, "変数が本文に入る");
  check(true, "ボタンを押すと、変数がカーソルの位置に入る");
  // 編集画面は、文字を入れたあと、次の描画フレームでカーソルを入れた文字のうしろに移す。それが済んでから、次の操作をする
  // （待たないと、あとから来たカーソルの移動で、次に入れる位置がずれる）。あとに登録したフレームの処理は、先のものより後に呼ばれる。
  await evaluate(`new Promise((resolve) => requestAnimationFrame(() => resolve(true)))`);
  await evaluate(`__t.setValue(document.querySelector("#edit-textarea"), ": {gold}"), true`);
  await until(`__t.button(/^訳語「Gold」を本文に挿入$/).className.includes("missing")`, "本文にない訳語が目立つ");
  await evaluate(`(() => { const ta = document.querySelector("#edit-textarea"); ta.focus(); ta.setSelectionRange(0, 0); return true; })()`);
  await click(`__t.button(/^訳語「Gold」を本文に挿入$/)`, "訳語のボタン");
  await until(`document.querySelector("#edit-textarea").value === "Gold: {gold}"`, "訳語が本文に入る");
  check(true, "訳語のボタンを押すと、訳語がカーソルの位置に入る");
  await click(`__t.button(/^キャンセル/)`, "キャンセル");
  await click(`__t.button(/^破棄して閉じる$/)`, "破棄して閉じる");
  await until(`!document.querySelector("#edit-textarea")`, "編集モーダルが閉じる");

  console.log("== リソースの作成 ==");
  await click(`__t.button(/^リソースを作成$/)`, "リソースを作成");
  await until(`__t.all('[role="dialog"] input')[0]?.value === "Assets/Text/system/"`, "選んでいるリソースと同じフォルダが入っている");
  check(true, "場所の初期値は、選んでいるリソースと同じフォルダ");
  await evaluate(`__t.setValue(__t.all('[role="dialog"] input')[0], "Assets/Text/system/new.csv"), true`);
  await click(`__t.button(/^作成する$/)`, "作成する");
  const created = path.join(project, "Assets", "Text", "system", "new.csv");
  await untilFile(() => existsSync(created), "リソースのファイルができる");
  check(readFileSync(created, "utf8") === "ID,JP,EN,CN,KR,MaxLen\n", "見出しだけのリソースができる", readFileSync(created, "utf8"));
  await until(`__t.all(".tree-row.resource").some((b) => /new\\.csv/.test(b.textContent))`, "ツリーに出る");
  check(true, "作ったリソースが、ツリーに出る");

  console.log("== 条件で絞り込む、ツリーの件数、検索結果の表示、列の表示、状態の復元 ==");
  const treeRow = (name) => `__t.all(".tree-row.resource").find((b) => /${name}/.test(b.textContent))`;
  const matchLabel = (name) => `${treeRow(name)}?.querySelector(".tree-match")?.getAttribute("aria-label")`;
  await click(treeRow("chapter01\\.csv"), "ツリーの chapter01.csv");
  await until(`__t.keys()[0] === "CH01_INTRO_001"`, "chapter01.csv の行が出る");
  check((await evaluate(`!document.querySelector(".tree-match")`)) === true, "絞り込んでいないあいだは、ツリーに件数を出さない");
  // 欄、言語、比べ方を選んで条件を組み立てる（式は書かない）。
  await click(`__t.button(/^条件/)`, "条件");
  await until(`!!__t.labeled("条件 1 の欄")`, "条件の窓が開く");
  await evaluate(`__t.select(__t.labeled("条件 1 の欄"), "text"), true`);
  await until(`!!__t.labeled("条件 1 の言語")`, "言語を選ぶ欄が出る");
  await evaluate(`__t.select(__t.labeled("条件 1 の言語"), "ko"), __t.select(__t.labeled("条件 1 の演算子"), "empty"), true`);
  await until(`document.querySelector(".query-preview .mono")?.textContent === "text@ko is empty"`, "組み立てた式が出る");
  check(true, "欄、言語、比べ方を選ぶと、式が組み立てられる（text@ko is empty）");
  await click(`__t.button(/^適用$/, __t.dialog(/^条件で絞り込む$/))`, "適用");
  await until(`__t.keys().join(",") === "CH01_CHOICE_001B"`, "韓国語の本文が空の行だけになる");
  check(true, "組み立てた条件で、表が絞り込まれる（韓国語の本文が空の 1 行）");
  // ツリーに、条件に合う行の数が出る。
  await until(`${matchLabel("chapter01\\.csv")} === "条件に一致する行 1 件" && ${matchLabel("ui\\.csv")} === "条件に一致する行 0 件"`, "ツリーに件数が出る");
  check(true, "ツリーのリソースに、条件に合う行の数が出る（chapter01.csv 1 件、ui.csv 0 件）");
  check((await evaluate(`document.querySelector(".tree-match-head strong")?.textContent`)) === "1 行", "ツリーの上に、合計が出る", await evaluate(`document.querySelector(".tree-match-head")?.textContent`));
  await click(`document.querySelector(".tree-match-head input[type=checkbox]")`, "該当ありだけ");
  await until(`!(${treeRow("ui\\.csv")}) && !!(${treeRow("chapter01\\.csv")})`, "合う行のないリソースが隠れる");
  check(true, "「該当ありだけ」で、合う行のないリソースをツリーから隠せる");
  await click(`document.querySelector(".tree-match-head input[type=checkbox]")`, "該当ありだけ（解除）");
  await until(`!!(${treeRow("ui\\.csv")})`, "すべてのリソースが出る");

  // カスタムクエリ（式で書く）。入力に合わせて候補が出て、選んで入れられる。
  await click(`__t.button(/^条件/)`, "条件（2 回目）");
  await click(`__t.button(/^カスタムクエリ$/)`, "カスタムクエリ");
  await until(`__t.labeled("条件式")?.value === "text@ko is empty"`, "組み立てた条件の式から書き始められる");
  check(true, "「カスタムクエリ」に切り替えると、選んで作った条件の式が入っている");
  const typeQuery = (text) => evaluate(`(() => { const el = __t.labeled("条件式"); el.focus(); __t.setValue(el, ${JSON.stringify(text)}); el.setSelectionRange(el.value.length, el.value.length); return true; })()`);
  const suggestions = `__t.all("#query-suggestions [role=option] .mono").map((o) => o.textContent)`;
  // 候補の一覧は、条件の窓に切り取られず、最後の候補まで選べる（一覧は窓の下にはみ出す位置に出る）。
  await typeQuery("");
  await until(`__t.all("#query-suggestions [role=option]").length > 5`, "欄の候補が並ぶ");
  const listShown = await evaluate(`(() => {
    const list = document.querySelector("#query-suggestions");
    const r = list.getBoundingClientRect();
    const hit = (y) => list.contains(document.elementFromPoint(r.left + 20, y));
    return { top: hit(r.top + 4), bottom: hit(r.bottom - 4), inView: r.bottom <= window.innerHeight, height: Math.round(r.height) };
  })()`);
  check(listShown.top && listShown.bottom && listShown.inView, "式の候補の一覧は、条件の窓に切り取られずに、下の端まで出る", listShown);
  const candidateCount = await evaluate(`__t.all("#query-suggestions [role=option]").length`);
  for (let i = 0; i < candidateCount - 1; i++) await evaluate(`__t.labeled("条件式").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })), true`);
  const lastCandidate = await evaluate(`(() => {
    const list = document.querySelector("#query-suggestions");
    const items = [...list.querySelectorAll("[role=option]")];
    const active = list.querySelector('[aria-selected="true"]');
    const r = active.getBoundingClientRect();
    const lr = list.getBoundingClientRect();
    return { count: items.length, isLast: active === items[items.length - 1], inside: r.top >= lr.top - 1 && r.bottom <= lr.bottom + 1, hit: active.contains(document.elementFromPoint(r.left + 20, r.top + r.height / 2)), label: active.querySelector(".mono").textContent };
  })()`);
  check(lastCandidate.isLast && lastCandidate.inside && lastCandidate.hit, "↓ で最後の候補まで進むと、その候補が見える位置に出ていて、押せる", lastCandidate);
  await evaluate(`document.querySelector('#query-suggestions [aria-selected="true"]').dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })), true`);
  await until(`__t.labeled("条件式").value.startsWith(${JSON.stringify(lastCandidate.label)})`, "最後の候補が入る");
  check(true, "最後の候補も、押して入れられる");
  await typeQuery("text@ko is empty or iss");
  await until(`${suggestions}.join(",") === "issues@,issueCode@"`, "欄の候補が出る");
  check(true, "欄を書く場所で、入力に合う欄の候補が出る（issues@、issueCode@）");
  await evaluate(`__t.labeled("条件式").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })), true`);
  await until(`__t.labeled("条件式").value === "text@ko is empty or issues@"`, "候補が入る");
  await until(`${suggestions}.includes("issues@ko")`, "続けて言語の候補が出る");
  check(true, "Enter で候補が入り、続けて言語の候補が出る");
  await typeQuery("text@ko is empty or issues@ko >= ");
  await until(`${suggestions}.join(",") === "none,info,warning,error"`, "値の候補が出る");
  check(true, "比べ方のあとで、値の候補が出る（問題の重さ）");
  // 誤った式は、当てる前にサーバーが断る。
  await typeQuery("text@ko is empty or nope = 1");
  await click(`__t.button(/^適用$/, __t.dialog(/^条件で絞り込む$/))`, "誤った式を当てる");
  await until(`/"nope" に対応する列がありません/.test(document.querySelector(".query-panel [role=alert]")?.textContent ?? "")`, "誤りの説明が出る");
  check((await evaluate(`__t.keys().join(",")`)) === "CH01_CHOICE_001B", "誤った式は、説明を出して当てない（表は前の条件のまま）");
  await typeQuery("text@ko is empty or issues@ko >= error");
  await click(`__t.button(/^適用$/, __t.dialog(/^条件で絞り込む$/))`, "式を当てる");
  await until(`__t.keys().join(",") === "CH01_CHOICE_001A,CH01_CHOICE_001B"`, "式で絞り込まれる");
  check(true, "「または」を含む式で絞り込める（空の本文、またはエラーのある行）");

  // お気に入りに保存する。
  await click(`__t.button(/お気に入り/)`, "お気に入り");
  await until(`!!__t.labeled("お気に入りの名前")`, "お気に入りの窓が開く");
  await evaluate(`__t.setValue(__t.labeled("お気に入りの名前"), "韓国語の残り"), true`);
  await click(`__t.button(/^保存$/, __t.dialog(/^お気に入りの条件$/))`, "お気に入りを保存");
  await until(`__t.toasts().includes("お気に入り「韓国語の残り」を保存しました")`, "保存の通知が出る");
  check(true, "いまの条件を、名前を付けてお気に入りに保存できる");
  await evaluate(`document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })), true`);

  // 検索結果の表示: プロジェクト全体の結果、集計、CSV への書き出し、行へ移る。
  await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: path.join(tmp, "downloads") });
  await click(`__t.button(/^全体$/)`, "検索の範囲を「全体」にする");
  const view = `document.querySelector('[role="region"][aria-label="検索結果"]')`;
  await until(`(${view}?.querySelector(".search-view-summary")?.textContent ?? "").startsWith("2 行（全 12 行中・1 / 3 リソース）")`, "検索結果の表示に件数が出る");
  check(true, "検索結果の表示に、プロジェクト全体で条件に合う行の数が出る（2 行、3 個のリソースのうち 1 個）");
  const resultKeys = `__t.all('table[aria-label="結果の表"] tbody tr.search-row').map((r) => r.children[1].textContent)`;
  check((await evaluate(`${resultKeys}.join(",")`)) === "CH01_CHOICE_001A,CH01_CHOICE_001B", "結果の表に、条件に合う行が並ぶ", await evaluate(resultKeys));
  await evaluate(`__t.select(__t.labeled("集計の区切り"), "issues@ko"), true`);
  const groupRows = `__t.all('table[aria-label="集計表"] tbody tr').map((r) => [...r.children].slice(0, 2).map((c) => c.textContent).join(":"))`;
  await until(`${groupRows}.join(",") === "warning:1,error:1"`, "集計が出る");
  check(true, "集計の区切り（韓国語の問題の重さ）を選ぶと、値ごとの行数が出る");
  await click(`__t.button(/^結果を CSV に保存$/)`, "結果を CSV に保存");
  const csvFile = path.join(tmp, "downloads", "loc-studio-search.csv");
  await untilFile(() => existsSync(csvFile), "CSV のファイルができる");
  const csv = readFileSync(csvFile);
  const csvText = csv.subarray(3).toString("utf8");
  check(csv[0] === 0xef && csv[1] === 0xbb && csv[2] === 0xbf, "CSV の先頭に BOM が付いている");
  check(csvText.startsWith("resource,key,") && csvText.split("\r\n").filter((l) => l.startsWith("Assets/Text/chapter01.csv,CH01_CHOICE_001")).length === 2, "CSV に、見出しと、条件に合う 2 行が入っている", csvText.slice(0, 300));
  // 一括アクション: 条件に合う行すべて（プロジェクト全体）に、アクションを実行する。
  const rpc = (method, params) =>
    evaluate(`fetch("/api/rpc/${method}", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ params: ${JSON.stringify(params)} }) }).then((r) => r.json()).then((b) => b.result ?? null)`);
  const koStatus = async (key) => (await rpc("rowDetail", { resourceId: "Assets/Text/chapter01.csv", key }))?.row?.cells?.["textStatus@ko"]?.value;
  check((await koStatus("CH01_CHOICE_001A")) === "todo" && (await koStatus("CH01_INTRO_001")) === "todo", "（前提）アクションの前は、韓国語のステータスが「未着手」");
  await click(`__t.button(/^一括アクション ▾$/, ${view})`, "検索結果の表示の一括アクション");
  await click(`__t.all('[role="menuitem"]', ${view}).find((b) => b.textContent.trim() === "作業中にする")`, "作業中にする");
  const bulkDialog = `__t.dialog(/^一括アクション: 作業中にする$/)`;
  await until(`(${bulkDialog}?.textContent ?? "").includes("プロジェクト全体の絞り込み条件に一致する 2 行に対して実行します")`, "確かめる窓に、対象の行数が出る");
  check((await koStatus("CH01_CHOICE_001A")) === "todo", "一括アクションは、確かめるまで実行しない（対象の行数を先に見せる）");
  await click(`__t.button(/^2 行に実行$/, ${bulkDialog})`, "2 行に実行");
  await until(`(${bulkDialog}?.querySelector('[role="status"]')?.textContent ?? "").includes("完了しました。")`, "実行が終わる");
  const bulkResult = await evaluate(`${bulkDialog}.querySelector('[role="status"]').textContent`);
  check(bulkResult.includes("リソース 1 / 1") && bulkResult.includes("対象行 2 / 反映した変更 2 / エラー 0 件"), "終わると、条件に合った行と、反映した変更の数が出る", bulkResult);
  await click(`__t.all("button", ${bulkDialog}).filter((b) => __t.name(b) === "閉じる").at(-1)`, "閉じる");
  check((await koStatus("CH01_CHOICE_001A")) === "wip" && (await koStatus("CH01_CHOICE_001B")) === "wip", "条件に合う 2 行に、アクションが実行される（韓国語のステータスが「作業中」になる）");
  check((await koStatus("CH01_INTRO_001")) === "todo", "条件に合わない行には、実行しない");
  await click(`${resultKeys.replace(".map((r) => r.children[1].textContent)", "")}[1]`, "結果の 2 行目");
  await until(`!${view} && __t.keys().join(",") === "CH01_CHOICE_001A,CH01_CHOICE_001B"`, "表に戻る");
  await until(`document.querySelector(".grid-scroll")?.getAttribute("aria-activedescendant")?.startsWith("gc-1-")`, "選んだ行が選択される");
  check(true, "結果の行を押すと、絞り込みを保ったまま表に戻り、その行が選ばれる");

  // 列を隠し、並べ替えて、横にスクロールする。
  const enumCells = `document.querySelectorAll('[data-row="0"] .k-enum').length`;
  const enumBefore = await evaluate(enumCells);
  await click(`__t.button(/^表示する列を選択/)`, "列");
  await click(`__t.all('[role="dialog"][aria-label="表示する列"] label.check').find((l) => l.textContent.trim().startsWith("テキスト"))?.querySelector("input")`, "ステータスの列のチェック");
  await until(`${enumCells} === 0`, "ステータスの列が消える");
  check(enumBefore > 0, "列の表示を切り替えると、その列が表から消える（ステータスの列）", enumBefore);
  await evaluate(`document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })), true`);
  await click(`__t.button(/^キー で並べ替え/)`, "キーの見出し");
  await click(`__t.button(/^キー で並べ替え/)`, "キーの見出し（2 回目）");
  await until(`__t.keys().join(",") === "CH01_CHOICE_001B,CH01_CHOICE_001A"`, "キーの降順になる");
  // ツリーのフォルダをたたむ（開き直したあとも、たたんだままであること）。
  const systemFolder = `__t.all(".tree-row.folder").find((b) => b.querySelector(".tree-name")?.textContent === "system")`;
  await click(systemFolder, "ツリーの system フォルダ");
  await until(`!(${treeRow("ui\\.csv")})`, "フォルダをたたむと、中のリソースが隠れる");
  const scrolled = await evaluate(`(() => { const el = document.querySelector(".grid-scroll"); el.scrollLeft = 180; return el.scrollLeft; })()`);
  check(scrolled > 0, "表は横にスクロールできる（復元の確認の前提）", scrolled);
  // 状態がサーバー側に保存されるのを待つ（ブラウザの保存領域は消して、サーバー側から戻ることを確かめる）。
  const savedLeft = `fetch("/api/rpc/uiState", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ params: {} }) }).then((r) => r.json()).then((b) => b.result?.state?.last?.scroll?.left)`;
  await until(`${savedLeft}.then((v) => v === ${scrolled})`, "状態が、サーバー側に保存される");
  check(true, "画面の状態（スクロールの位置を含む）が、サーバー側（その PC の DB）に保存される");
  await evaluate(`localStorage.clear(), true`);
  await send("Page.navigate", { url: base }, sessionId);
  await until(`document.readyState === "complete" && !!document.querySelector('[data-row="0"] .k-key')`, "開き直して、表が出る", 60_000);
  await evaluate(HELPERS);
  check((await evaluate(`document.querySelector(".tree-row.resource.selected")?.textContent.includes("chapter01.csv")`)) === true, "開き直すと、前回開いていたリソースが開く");
  await until(`__t.keys().join(",") === "CH01_CHOICE_001B,CH01_CHOICE_001A"`, "絞り込みと並べ替えが戻る");
  check(true, "前回の絞り込み（条件式）と並べ替え（キーの降順）が戻る");
  check((await evaluate(`__t.button(/^条件/).textContent.includes("式")`)) === true, "条件のボタンに、式で絞り込んでいることが出る");
  check((await evaluate(enumCells)) === 0, "隠した列は、隠れたまま");
  await until(`document.querySelector(".grid-scroll").scrollLeft === ${scrolled}`, "横のスクロールの位置が戻る");
  check(true, "スクロールの位置が戻る");
  check((await evaluate(`${systemFolder}?.closest('[role="treeitem"]')?.getAttribute("aria-expanded") === "false" && !(${treeRow("ui\\.csv")})`)) === true, "たたんだフォルダは、たたんだまま");
  await click(systemFolder, "ツリーの system フォルダ（開く）");
  await until(`!!(${treeRow("ui\\.csv")})`, "フォルダを開くと、中のリソースが出る");
  check((await evaluate(`__t.button(/お気に入り/).textContent.includes("1")`)) === true, "お気に入りが残っている");
  // お気に入りを選ぶと、その条件になる（いまは同じ条件なので、いったん条件を外してから選ぶ）。
  await click(`__t.button(/^条件/)`, "条件（外す）");
  await click(`__t.button(/^条件を解除$/)`, "条件を解除");
  await until(`__t.keys().length === 8`, "条件を外すと全行が出る");
  await until(`!document.querySelector(".tree-match")`, "ツリーの件数が消える");
  check(true, "条件を外すと、全行が出て、ツリーの件数も消える");
  await click(`__t.button(/お気に入り/)`, "お気に入り");
  await click(`__t.all('[role="dialog"][aria-label="お気に入りの条件"] .menu-item').find((b) => b.textContent.trim() === "韓国語の残り")`, "お気に入りの項目");
  await until(`__t.keys().length === 2`, "お気に入りの条件になる");
  check(true, "お気に入りを選ぶと、保存した条件で絞り込まれる");
  // 本文だけを表示する。
  await click(`__t.button(/^表示する列を選択/)`, "列");
  await click(`__t.button(/^本文のみ表示$/)`, "本文のみ表示");
  await until(`${enumCells} === 0 && document.querySelectorAll('[data-row="0"] .k-review').length === 0`, "ステータスとレビューの列が消える");
  check((await evaluate(`document.querySelectorAll('[data-row="0"] .k-text').length`)) > 0 && (await evaluate(`__t.button(/^本文のみ表示$/).getAttribute("aria-pressed")`)) === "true", "「本文のみ表示」で、キーと本文の列だけが残る");
  // あとの確認のために、列の表示を戻す。
  await click(`__t.button(/^すべて表示$/)`, "すべて表示");
  await until(`${enumCells} > 0`, "列が戻る");
  await evaluate(`document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })), true`);

  // 表のツールバーの一括アクション: 開いているリソースの、絞り込みに合う行が対象。
  await click(`__t.button(/^一括アクション ▾$/)`, "表の一括アクション");
  await until(`(document.querySelector('[role="menu"] .menu-note')?.textContent ?? "") === "このリソースの絞り込み条件に一致する 2 行に実行（確認ダイアログでプロジェクト全体へ変更可）"`, "メニューに、対象の行数が出る");
  check(true, "表のツールバーの一括アクションは、開いているリソースの、絞り込みに合う行を対象にする（2 行）");
  await evaluate(`document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })), true`);

  console.log("== 設定の画面で、プロジェクト設定を変える（言語、列の対応、列、検証） ==");
  {
    const settings = `__t.dialog(/^設定$/)`;
    const saved = async (what) => {
      await until(`__t.toasts().includes("プロジェクト設定を保存しました")`, `${what}: 保存の通知が出る`);
      // 通知を消して、次の保存の通知と区別できるようにする。
      await evaluate(`__t.all('.toast [aria-label="通知を閉じる"]').forEach((b) => b.click()), true`);
      await until(`!__t.toasts().includes("プロジェクト設定を保存しました")`, "通知が消える");
    };
    const original = readConfig();
    await click(`__t.button(/^設定$/)`, "設定");
    await until(`!!${settings}?.querySelector("#ps-name")`, "設定の画面の、最初のページ（プロジェクト名）が出る");
    // プロジェクト設定は、項目ごとに別のページ。最初のページには、ほかの項目の欄は出ていない。
    check(
      (await evaluate(`[!!__t.labeled("ko の表示名", ${settings}), !!${settings}.querySelector("#ps-mapping-key"), !!__t.button(/^検証を保存$/, ${settings})]`)).every((x) => x === false),
      "設定の画面は、項目ごとに別のページで、開いたページの項目だけを出す（最初は、プロジェクト名だけ）",
    );
    const pageNames = await evaluate(`[...${settings}.querySelectorAll(".settings-nav-group")].map((g) => [g.querySelector('[role="tab"]').textContent.trim(), [...g.querySelectorAll(".settings-nav-sub")].map((b) => b.textContent.trim())])`);
    check(
      JSON.stringify(pageNames.find((g) => g[0] === "プロジェクト設定")?.[1]) === JSON.stringify(["プロジェクト名", "言語", "列", "共有 DB", "検証", "CSV / TSV 列マッピング", "プラグインフォルダ", "その他の項目（JSON）"]) &&
        (pageNames.find((g) => g[0] === "プラグイン設定")?.[1] ?? []).includes("browser-check-settings"),
      "左の一覧は、種類の下に、ページを並べる（プロジェクト設定は項目ごと、プラグインの設定はプラグインごと）",
      pageNames,
    );
    await settingsPage("言語");
    await until(`!!__t.labeled("ko の表示名", ${settings})`, "設定の画面に、言語の編集が出る");
    check((await evaluate(`!!${settings}.querySelector("#ps-name")`)) === false, "ページを移ると、前のページの項目（プロジェクト名）は出ない");
    // 言語を足す。
    await evaluate(`__t.setValue(__t.labeled("追加する言語の ID"), "fr"), __t.setValue(__t.labeled("追加する言語の表示名"), "フランス語"), true`);
    await click(`__t.button(/^言語を追加$/, ${settings})`, "言語を追加");
    await click(`__t.button(/^言語を保存$/, ${settings})`, "言語を保存");
    await saved("言語");
    check(JSON.stringify(readConfig().languages.at(-1)) === JSON.stringify({ id: "fr", label: "フランス語", basedOn: "ja" }), "設定の画面で言語を足して保存すると、設定ファイルの languages に書かれる", readConfig().languages);
    check(JSON.stringify(readConfig().languages.slice(0, -1)) === JSON.stringify(original.languages), "すでにある言語の設定（グループなど、画面に欄のない項目を含む）は変わらない");
    check((await evaluate(`document.querySelectorAll('[role="dialog"]').length`)) === 1 && (await rpc("info", {}))?.restricted !== true, "基盤の項目のある設定ファイルを画面から変えても、信頼の確認は出ない（自分の変更なので）");
    check((await rpc("info", {}))?.languages?.some((l) => l.id === "fr") === true, "足した言語が、読み直したプロジェクトに入っている");
    // 列の対応: 足した言語の本文の列を決める。
    await settingsPage("CSV / TSV 列マッピング");
    const frHeader = `${settings}.querySelector("#ps-mapping-text-fr")`;
    await until(`!!${frHeader}`, "列の対応に、足した言語の欄が出る");
    check((await evaluate(`${settings}.querySelector("#ps-mapping-key").value + "/" + ${settings}.querySelector("#ps-mapping-text-ko").value`)) === "ID/KR", "列の対応の欄に、いまの設定（キーは ID、韓国語は KR）が入っている");
    await until(`__t.all("#ps-mapping-headers option").map((o) => o.value).includes("MaxLen")`, "見出しの候補が読み込まれる");
    check((await evaluate(`__t.all("#ps-mapping-headers option").map((o) => o.value).includes("MaxLen")`)) === true, "見出しの候補に、ファイルの見出しが出る（MaxLen など）");
    await evaluate(`__t.setValue(${frHeader}, "FR"), true`);
    await click(`__t.button(/^列マッピングを保存$/, ${settings})`, "列マッピングを保存");
    await saved("列の対応");
    const mapped = readConfig().formats[0];
    check(mapped.options.text.fr === "FR" && mapped.options.key === "ID" && mapped.options.text.ko === "KR" && mapped.options.columns.maxLength === "MaxLen", "列の対応を保存すると、formats のオプションに書かれ、ほかのオプションは残る", mapped);
    check((await evaluate(`document.querySelectorAll('[role="dialog"]').length`)) === 1 && (await rpc("info", {}))?.restricted !== true, "列の対応（基盤の項目）を画面から変えても、信頼の確認は出ない");
    // 列: 表示名を変える。
    await settingsPage("列");
    await until(`!!__t.labeled("列 due の表示名", ${settings})`, "列のページ");
    await evaluate(`__t.setValue(__t.labeled("列 due の表示名", ${settings}), "締め切り"), true`);
    await click(`__t.button(/^列を保存$/, ${settings})`, "列を保存");
    await saved("列");
    check(readConfig().columns.find((c) => c.id === "due")?.label === "締め切り" && readConfig().columns.length === original.columns.length, "列の表示名を変えて保存すると、設定ファイルの columns に書かれる");
    check((await rpc("info", {}))?.columns?.find((c) => c.id === "due")?.label === "締め切り", "変えた表示名が、読み直したプロジェクトに入っている");
    // 検証: 1 つ消して、足し直す。
    const validatorCount = original.validators.length;
    await settingsPage("検証");
    await click(`__t.button(/^未翻訳（5 番目）を削除$/, ${settings})`, "未翻訳の検証を削除");
    await click(`__t.button(/^検証を保存$/, ${settings})`, "検証を保存");
    await saved("検証");
    check(readConfig().validators.length === validatorCount - 1 && !readConfig().validators.includes("builtin.untranslated"), "検証を消して保存すると、設定ファイルの validators から消える", readConfig().validators);
    await until(`__t.all('[aria-label="追加する検証"] option', ${settings}).some((o) => o.value === "builtin.untranslated")`, "足せる検証の一覧が出る");
    await evaluate(`__t.select(__t.labeled("追加する検証", ${settings}), "builtin.untranslated"), true`);
    await click(`__t.button(/^検証を追加$/, ${settings})`, "検証を追加");
    await click(`__t.button(/^検証を保存$/, ${settings})`, "検証を保存（足し直す）");
    await saved("検証（足し直す）");
    check(readConfig().validators.at(-1) === "builtin.untranslated" && readConfig().validators.length === validatorCount, "登録済みの検証を選んで足すと、設定ファイルの validators に書かれる", readConfig().validators);
    // あとの確認のために、足した言語と列の対応、列の表示名を戻す。
    await settingsPage("CSV / TSV 列マッピング");
    await until(`!!${frHeader}`, "列の対応のページ");
    await evaluate(`__t.setValue(${frHeader}, ""), true`);
    await click(`__t.button(/^列マッピングを保存$/, ${settings})`, "列マッピングを保存（戻す）");
    await saved("列の対応（戻す）");
    await settingsPage("言語");
    await click(`__t.button(/^fr を削除$/, ${settings})`, "fr を削除");
    await click(`__t.button(/^言語を保存$/, ${settings})`, "言語を保存（戻す）");
    await saved("言語（戻す）");
    await settingsPage("列");
    await until(`!!__t.labeled("列 due の表示名", ${settings})`, "列のページ");
    await evaluate(`__t.setValue(__t.labeled("列 due の表示名", ${settings}), "期日"), true`);
    await click(`__t.button(/^列を保存$/, ${settings})`, "列を保存（戻す）");
    await saved("列（戻す）");
    const restored = readConfig();
    check(JSON.stringify(restored.languages) === JSON.stringify(original.languages) && JSON.stringify(restored.formats) === JSON.stringify(original.formats) && JSON.stringify(restored.columns) === JSON.stringify(original.columns), "言語を消し、列の対応と表示名を戻すと、設定ファイルの languages / formats / columns が元の内容に戻る", { languages: restored.languages, formats: restored.formats });
    // 保存していない変更があるまま閉じると、確かめる。
    await settingsPage("言語");
    await until(`!!__t.labeled("ko の表示名", ${settings})`, "言語のページ");
    await evaluate(`__t.setValue(__t.labeled("ko の表示名", ${settings}), "韓国語（変更）"), true`);
    // ほかのページに移るときも、確かめる（移ると、欄が作り直されるため）。
    await click(`[...${settings}.querySelectorAll(".settings-nav-sub")].find((b) => b.textContent.trim() === "列")`, "「列」のページ（保存していない変更あり）");
    await until(`!!document.querySelector('[role="alertdialog"][aria-label="未保存の変更の確認"]')`, "移る前の確認が出る");
    check(
      (await evaluate(`document.querySelector('[role="alertdialog"][aria-label="未保存の変更の確認"]').textContent`)).includes("未保存の変更があります（言語）。破棄して移動しますか？") &&
        (await evaluate(`!!__t.labeled("ko の表示名", ${settings})`)) === true,
      "保存していない変更があるまま、ほかのページに移ろうとすると、移る前に確かめる（まだ移っていない）",
    );
    await click(`__t.button(/^編集に戻る$/)`, "編集に戻る（ページの移動）");
    await click(`__t.all("button", ${settings}).find((b) => __t.name(b) === "閉じる")`, "設定を閉じる（保存していない変更あり）");
    await until(`!!document.querySelector('[role="alertdialog"][aria-label="未保存の変更の確認"]')`, "確認が出る");
    check((await evaluate(`document.querySelector('[role="alertdialog"][aria-label="未保存の変更の確認"]').textContent`)).includes("未保存の変更があります（言語）。破棄して閉じますか？"), "保存していない変更があるまま閉じると、欄の名前を添えて確かめる");
    await click(`__t.button(/^編集に戻る$/)`, "編集に戻る");
    check((await evaluate(`__t.labeled("ko の表示名", ${settings}).value`)) === "韓国語（変更）", "「編集に戻る」で、編集が残る");
    await click(`__t.all("button", ${settings}).find((b) => __t.name(b) === "閉じる")`, "設定を閉じる（もう一度）");
    await click(`__t.button(/^破棄して閉じる$/)`, "破棄して閉じる");
    await until(`document.querySelectorAll('[role="dialog"]').length === 0 && __t.keys().length === 2`, "設定を閉じると、表に戻る");
    check(JSON.stringify(readConfig().languages) === JSON.stringify(original.languages), "破棄して閉じると、設定ファイルは変わらない");
    check(true, "設定を変えたあとも、表はそのまま使える（絞り込みも残る）");
  }

  console.log("== ツールバーのまとまり、列の幅のドラッグ、レビューの投稿 ==");
  {
    // ---- ツールバー: 役目ごとのまとまりと、絞り込みの解除
    const groups = await evaluate(`__t.all('[role="toolbar"] > .tb-row > [role="group"]').map((g) => g.getAttribute("aria-label"))`);
    check(
      JSON.stringify(groups) === JSON.stringify(["検索と条件", "列の値で絞り込む", "行の状態で絞り込む", "行とリソースの操作", "表示", "保存"]),
      "ツールバーは、役目ごとのまとまり（検索、列の値、行の状態、操作、表示、保存）に分かれている",
      groups,
    );
    const captions = await evaluate(`__t.all('[role="toolbar"] .tb-caption').filter((c) => c.getBoundingClientRect().width > 0).map((c) => c.textContent.trim())`);
    check(JSON.stringify(captions) === JSON.stringify(["検索", "列で絞り込む", "状態で絞り込む", "操作", "表示"]), "まとまりの見出しが、画面に出ている", captions);
    const clearButton = `__t.button(/^絞り込みを解除（\\d+）$/)`;
    check((await evaluate(`!!${clearButton}`)) === true, "絞り込んでいる間は、「絞り込みを解除」が出る");
    await click(clearButton, "絞り込みを解除");
    await until(`!${clearButton} && __t.keys().length > 2`, "絞り込みが外れて、行が増える");
    check(true, "「絞り込みを解除」で、絞り込みがまとめて外れる");

    // ---- 探す範囲の切り替え（専用の検索の窓はない）、設定のボタン、キーのセルのダブルクリック
    const scopeButton = (name) => `__t.all('[role="group"][aria-label="検索範囲"] button').find((b) => b.textContent.trim() === ${JSON.stringify(name)})`;
    const resultsView = `document.querySelector('[role="region"][aria-label="検索結果"]')`;
    check((await evaluate(`!__t.button(/横断検索/)`)) === true, "上のバーに、専用の検索のボタンはない");
    check((await evaluate(`${scopeButton("このファイル")}?.getAttribute("aria-pressed")`)) === "true", "探す範囲は、最初は「このファイル」");
    await click(scopeButton("全体"), "探す範囲を「全体」にする");
    await until(`!!${resultsView} && !document.querySelector('[role="grid"]')`, "表の代わりに、プロジェクト全体の検索結果が出る");
    check((await evaluate(`document.querySelector('[role="toolbar"] input[type="search"]').placeholder`)) === "キーと本文を検索（プロジェクト全体）", "範囲を「全体」にすると、検索欄の説明も「プロジェクト全体」になる");
    await click(scopeButton("このファイル"), "探す範囲を「このファイル」に戻す");
    await until(`!${resultsView} && !!document.querySelector('[role="grid"]') && __t.keys().length > 0`, "開いているファイルの表に戻る");
    check(true, "探す範囲の「全体」でプロジェクト全体の検索結果が出て、「このファイル」で表に戻る");
    check((await evaluate(`__t.button(/^設定$/).textContent.replace(/\\s+/g, " ").trim()`)) === "⚙ 設定", "右上の設定のボタンは、「設定」と文字で出ている");
    const firstKey = await evaluate(`__t.keys()[0]`);
    await evaluate(`document.querySelector('[data-row="0"] .k-key').dispatchEvent(new MouseEvent("dblclick", { bubbles: true })), true`);
    await until(`!!__t.dialog(/^キーを変更$/)`, "キーのセルのダブルクリックで、キーの変更の窓が開く");
    check((await evaluate(`__t.dialog(/^キーを変更$/).querySelector("input").value`)) === firstKey, "キーの変更の窓に、その行のキーが入っている", firstKey);
    await click(`__t.labeled("閉じる", __t.dialog(/^キーを変更$/))`, "キーの変更を閉じる");
    await until(`!__t.dialog(/^キーを変更$/)`, "窓が閉じる");

    // ---- 列の幅: 本物のマウスの操作でドラッグする（境目のどこをつかめるかは、画面の重なりで決まるため）
    const mouse = (type, x, y, buttons) => send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons, clickCount: 1 }, sessionId);
    const widthOf = (cellId) => evaluate(`__t.all(".g-hcell").find((c) => c.title.endsWith("（" + ${JSON.stringify(cellId)} + "）"))?.getBoundingClientRect().width ?? null`);
    /** 取っ手の中央をつかんで dx だけ動かす。つかんだ点にあるのが取っ手そのものかと、幅を変える列を返す。 */
    const dragHandle = async (finder, dx) => {
      const at = await evaluate(`(() => {
        const handle = ${finder};
        if (!handle) return null;
        const r = handle.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        return { x, y, target: handle.dataset.resize, onTop: document.elementFromPoint(x, y) === handle };
      })()`);
      if (!at) return null;
      await mouse("mouseMoved", at.x, at.y, 0);
      await mouse("mousePressed", at.x, at.y, 1);
      for (let i = 1; i <= 5; i++) await mouse("mouseMoved", at.x + (dx * i) / 5, at.y, 1);
      await mouse("mouseReleased", at.x + dx, at.y, 0);
      return at;
    };
    const firstLanguage = `__t.all(".g-group").find((g) => g.querySelector(".g-group-tools"))`;
    const groupEdge = `${firstLanguage}?.querySelector(".g-resize:not(.g-resize-prev)")`;
    /** 取っ手を dx だけドラッグして、対象の列の幅が dx だけ変わることを確かめ、元の幅に戻す。 */
    const resizes = async (finder, label) => {
      const target = await evaluate(`${finder}?.dataset.resize ?? null`);
      const before = target === null ? null : await widthOf(target);
      const at = await dragHandle(finder, 30);
      const after = target === null ? null : await widthOf(target);
      check(at?.onTop === true && before !== null && after === before + 30, label, { target, before, after, onTop: at?.onTop });
      // ドラッグのあとで取っ手の位置が変わるので、もう一度つかんで戻す。
      await dragHandle(finder, -30);
      const restored = target === null ? null : await widthOf(target);
      check(restored === before, `${label}（逆向きにドラッグすると、元の幅に戻る）`, { before, restored });
      return target;
    };
    const lastOfGroup = await resizes(groupEdge, "言語の見出しの境目をドラッグすると、その言語の最後の列の幅が変わる");
    await resizes(`__t.all(".g-hcell").find((c) => c.title.endsWith("（" + ${JSON.stringify(lastOfGroup)} + "）"))?.querySelector(".g-resize:not(.g-resize-prev)")`, "列の見出しの右端をドラッグすると、その列の幅が変わる");
    // 列を本文だけにする（言語ごとの列が 1 つだけになる）。
    await click(`__t.button(/^表示する列を選択/)`, "列");
    await until(`!!document.querySelector(".columns-panel")`, "列のメニュー");
    for (;;) {
      const more = await evaluate(`(() => {
        const label = __t.all(".columns-panel fieldset label").find((l) => { const i = l.querySelector("input"); return !i.disabled && i.checked && !/^本文/.test(l.textContent.trim()); });
        if (!label) return false;
        label.querySelector("input").click();
        return true;
      })()`);
      if (!more) break;
      await sleep(50);
    }
    await evaluate(`document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })), true`);
    await until(`${groupEdge}?.dataset.resize?.startsWith("text@") && __t.all(".g-hcell").every((c) => /^(キー|本文)（/.test(c.title))`, "言語ごとの列が、本文だけになる");
    const single = await resizes(groupEdge, "列を本文だけにした言語でも、言語の見出しの境目をドラッグすると、本文の幅が変わる");
    const textHeader = `__t.all(".g-hcell").find((c) => c.title.endsWith("（" + ${JSON.stringify(single)} + "）"))`;
    await resizes(`${textHeader}?.querySelector(".g-resize:not(.g-resize-prev)")`, "列を本文だけにした言語でも、列の見出しの右端をドラッグすると、本文の幅が変わる");
    // 横にスクロールしていると、固定していない列の左端は固定した列の下に隠れるので、左端まで戻してから確かめる。
    await evaluate(`(document.querySelector(".grid-scroll").scrollLeft = 0), true`);
    await until(`document.querySelector(".grid-scroll").scrollLeft === 0 && !!${textHeader}?.nextElementSibling?.querySelector(".g-resize-prev")`, "表を左端まで戻す");
    await sleep(200);
    await resizes(`${textHeader}?.nextElementSibling?.querySelector(".g-resize-prev")`, "境目の右隣の見出しの左端をつかんでも、境目の左の列（本文）の幅が変わる");
    await click(`__t.button(/^表示する列を選択/)`, "列");
    await click(`__t.button(/^すべて表示$/)`, "すべて表示");
    await evaluate(`document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })), true`);
    await until(`__t.all('[data-row="0"] .k-review').length > 0`, "列が戻る");

    // ---- レビュー: セルのダブルクリックで投稿パネルを開き、投稿すると閉じて、セルにコメントと投稿者が出る
    const reviewCell = `__t.all('[data-row="0"] .k-review')[0]`;
    const reviewDialog = `__t.dialog(/^レビュー: /)`;
    const me = (await evaluate(`fetch("/api/rpc/info", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ params: {} }) }).then((r) => r.json())`)).result.user.name;
    check((await evaluate(`${reviewCell}.querySelector(".review-note")`)) === null, "投稿のないレビューのセルには、コメントが出ていない");
    await evaluate(`${reviewCell}.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })), true`);
    await until(`!!${reviewDialog}`, "レビューのセルのダブルクリックで、投稿パネルが開く");
    check((await evaluate(`__t.all('input[type="radio"]', ${reviewDialog}).every((r) => !r.checked)`)) === true, "ダブルクリックで開いたパネルは、判定を選んでいない状態");
    await click(`__t.all('input[type="radio"]', ${reviewDialog}).find((r) => /差し戻し/.test(r.closest("label").textContent))`, "差し戻し");
    await until(`__t.button(/^投稿$/, ${reviewDialog}).disabled === true`, "コメントがないと投稿できない");
    await evaluate(`__t.setValue(${reviewDialog}.querySelector("textarea"), "語尾をそろえてください"), true`);
    await click(`__t.button(/^投稿$/, ${reviewDialog})`, "投稿");
    await until(`!${reviewDialog}`, "投稿すると、パネルが閉じる");
    check(true, "レビューを投稿すると、パネルが閉じる");
    const noteOf = () => evaluate(`(() => { const c = ${reviewCell}; return { verdict: c.querySelector(".chip-label")?.textContent, by: c.querySelector(".review-note-by")?.textContent ?? null, text: c.querySelector(".review-note-text")?.textContent ?? null, visible: (c.querySelector(".review-note")?.getBoundingClientRect().width ?? 0) > 0 }; })()`);
    await until(`!!${reviewCell}.querySelector(".review-note-text")`, "セルにコメントが出る");
    const posted = await noteOf();
    check(posted.verdict === "差し戻し" && posted.by === me && posted.text === "語尾をそろえてください" && posted.visible, "投稿のあと、セルに判定、投稿者、コメントが出る", posted);
    // 読み直しても、サーバーが返す行に同じ内容が入っている（画面が投稿の結果を持っているだけではない）。
    await click(`__t.button(/^再読み込み$/)`, "再読み込み");
    await until(`__t.toasts().some((t) => /読み直しました|再読み込み/.test(t)) || true`, "読み直す");
    await sleep(500);
    await until(`!!${reviewCell}?.querySelector(".review-note-text")`, "読み直したあとも、コメントが出る");
    const reloaded = await noteOf();
    check(reloaded.by === me && reloaded.text === "語尾をそろえてください", "リソースを読み直しても、セルに投稿者とコメントが出る", reloaded);
  }

  console.log("== 複数選択と、右クリックのメニュー ==");
  {
    // 選択は、セルへの mousedown（Shift / Ctrl つき）で作る。メニューは、本物の右クリックで開く。
    const down = (finder, mods = {}) => evaluate(`${finder}.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, shiftKey: ${mods.shift === true}, ctrlKey: ${mods.ctrl === true} })), true`);
    const cellAt = (row, selector, nth = 0) => `__t.all('[data-row="${row}"] ${selector}')[${nth}]`;
    const statusText = `document.querySelector(".statusbar").textContent`;
    const closeMenu = async () => {
      await evaluate(`document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })), true`);
      await until(`!${cellMenu}`, "メニューが閉じる");
    };
    const toastWith = (text) => `__t.toasts().some((t) => t.includes(${JSON.stringify(text)}))`;
    await evaluate(`(document.querySelector(".grid-scroll").scrollLeft = 0), true`);

    // ---- Shift で範囲、Ctrl で離れたセル
    await down(cellAt(0, ".k-text"));
    await down(cellAt(1, ".k-text"), { shift: true });
    await until(`(${statusText}).includes("2 行・2 セルを選択")`, "Shift で 2 つのセルを選ぶ");
    await down(cellAt(3, ".k-text"), { ctrl: true });
    await until(`(${statusText}).includes("3 行・3 セルを選択")`, "Ctrl で離れたセルを足す");
    const picked = await evaluate(`[0, 1, 2, 3].map((r) => ${cellAt("' + r + '", ".k-text")}.getAttribute("aria-selected"))`);
    check(JSON.stringify(picked) === JSON.stringify(["true", "true", "false", "true"]), "Shift で起点からの範囲を、Ctrl で離れたセルを選べる（選んでいない行は選ばれない）", picked);
    check((await evaluate(`__t.button(/^行を削除/).textContent.trim()`)) === "行を削除（3）", "ツールバーの「行を削除」に、選んでいる行の数が出る");

    // ---- 右クリックのメニュー: 選択の中のセルを押すと、選択はそのまま
    const pickedKeys = await evaluate(`[0, 1, 3].map((r) => __t.keys()[r])`);
    await rightClick(cellAt(1, ".k-text"));
    const textMenu = await menuItems();
    check((await evaluate(statusText)).includes("3 行・3 セルを選択"), "選択の中のセルを右クリックしても、選択は変わらない");
    check(
      ["コピー（3 セル）", "貼り付け（3 件）", "＋ 行を追加…", "行を削除…（3 行）", "選択を解除"].every((n) => textMenu.includes(n)) && !textMenu.includes("キーを変更…"),
      "メニューに、コピー、貼り付け、行の追加と削除、選択の解除が、対象の数つきで並ぶ（複数の行では、キーの変更は出ない）",
      textMenu,
    );
    // プラグインが足したアクション（check.mark。行が対象）が、メニューに並ぶ。
    check(textMenu.includes("作業中にする"), "プラグインのアクション（行が対象）が、右クリックのメニューに並ぶ", textMenu);
    await click(menuItem("作業中にする"), "メニューのアクション");
    await until(toastWith("作業中にする: 3 件を更新しました"), "アクションが、選んでいる 3 行に実行される");
    check(true, "メニューからアクションを実行すると、選んでいる行すべてが対象になる（3 件を更新）");

    // ---- 行の削除: 選んでいる行のキーを見せて確かめる（ここでは消さずにやめる）
    await down(cellAt(0, ".k-text"));
    await down(cellAt(1, ".k-text"), { shift: true });
    await down(cellAt(3, ".k-text"), { ctrl: true });
    await rightClick(cellAt(3, ".k-text"));
    await click(menuItem("行を削除…（3 行）"), "メニューの「行を削除…」");
    await until(`!!__t.dialog(/^行を削除$/)`, "削除の確認が出る");
    check((await evaluate(`__t.dialog(/^行を削除$/).textContent`)).includes(pickedKeys.join("、")), "削除の確認に、選んでいる行のキーが並ぶ", pickedKeys);
    await click(`__t.button(/^キャンセル$/, __t.dialog(/^行を削除$/))`, "キャンセル");
    await until(`!__t.dialog(/^行を削除$/)`, "確認が閉じる");
    check((await evaluate(`__t.keys().length`)) >= 4, "やめると、行は消えない");

    // ---- 選択式の列の値を、まとめて変える
    await down(cellAt(1, ".k-enum"));
    await down(cellAt(2, ".k-enum"), { shift: true });
    await rightClick(cellAt(2, ".k-enum"));
    const enumHead = await evaluate(`__t.all(".context-menu-head", ${cellMenu}).map((h) => h.textContent)`);
    check(enumHead.some((h) => /を変更（2 件）$/.test(h)), "選択式の列のメニューに、値を変える項目が、対象の数つきで並ぶ", enumHead);
    await click(menuItem("「未着手」にする"), "「未着手」にする");
    await until(toastWith("を「未着手」に変更しました"), "まとめて変えたことを知らせる");
    await until(`[1, 2].every((r) => ${cellAt("' + r + '", ".k-enum")}.textContent.trim().startsWith("未着手"))`, "選んだ 2 つのセルが変わる");
    check(true, "メニューから値を選ぶと、選んだセルがまとめて変わり、変えた数を知らせる");

    // ---- コピーと貼り付け（クリップボードの権限を与えて、本物のクリップボードで確かめる）
    await send("Browser.grantPermissions", { permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"], origin: new URL(base).origin });
    const firstTexts = await evaluate(`[0, 1].map((r) => ${cellAt("' + r + '", ".k-text")}.querySelector(".cell-text").textContent)`);
    await down(cellAt(0, ".k-text"));
    await down(cellAt(1, ".k-text"), { shift: true });
    await rightClick(cellAt(0, ".k-text"));
    await click(menuItem("コピー（2 セル）"), "コピー");
    await until(toastWith("2 セルをコピーしました"), "コピーしたことを知らせる");
    // Windows のクリップボードは、読むときに改行を CRLF にするので、LF にそろえて比べる。
    const copied = (await evaluate(`navigator.clipboard.readText()`)).replace(/\r\n/g, "\n");
    check(copied === firstTexts.join("\n"), "コピーすると、選んだセルの本文が、行ごとにクリップボードに入る", { copied, firstTexts });
    await evaluate(`navigator.clipboard.writeText("貼り付けた本文").then(() => true)`);
    await rightClick(cellAt(1, ".k-text"));
    await click(menuItem("貼り付け（2 件）"), "貼り付け");
    await until(toastWith("2 件に貼り付けました"), "貼り付けたことを知らせる");
    await until(`[0, 1].every((r) => ${cellAt("' + r + '", ".k-text")}.querySelector(".cell-text").textContent === "貼り付けた本文")`, "選んだ 2 つのセルに、貼り付けた本文が入る");
    check((await evaluate(`[0, 1].every((r) => ${cellAt("' + r + '", ".k-text")}.classList.contains("unsaved"))`)) === true, "貼り付けた本文は、未保存の変更になる（保存するまで、ファイルには書かない）");

    // ---- レビューの一括の投稿
    await down(cellAt(0, ".k-review"));
    await down(cellAt(1, ".k-review"), { shift: true });
    await rightClick(cellAt(1, ".k-review"));
    await click(menuItem("レビューを一括投稿…（2 件）"), "レビューを一括投稿…");
    const bulkDialog = `__t.dialog(/^レビューを一括投稿: /)`;
    await until(`!!${bulkDialog}`, "一括の投稿の窓が開く");
    await click(`__t.all('input[type="radio"]', ${bulkDialog}).find((r) => /差し戻し/.test(r.closest("label").textContent))`, "差し戻し");
    await evaluate(`__t.setValue(${bulkDialog}.querySelector("textarea"), "用語をそろえてください"), true`);
    await click(`__t.button(/^2 件に投稿$/, ${bulkDialog})`, "2 件に投稿");
    await until(`!${bulkDialog}`, "すべて投稿できると、窓が閉じる");
    await until(`[0, 1].every((r) => ${cellAt("' + r + '", ".k-review")}.querySelector(".review-note-text")?.textContent === "用語をそろえてください")`, "選んだ 2 つのセルに、コメントが出る");
    check(true, "レビューを一括で投稿すると、選んだセルすべてに同じ判定とコメントが入り、窓が閉じる");
    await closeMenu().catch(() => {});
  }

  console.log("== プラグインの設定 ==");
  {
    const settings = `__t.dialog(/^設定$/)`;
    const pluginForm = `document.querySelector('[role="dialog"] section[aria-label="プラグイン browser-check-settings の設定"]')`;
    const field = (label) => `${pluginForm}?.querySelector('#' + CSS.escape([...${pluginForm}.querySelectorAll("label")].find((l) => l.textContent.trim() === ${JSON.stringify(label)})?.htmlFor ?? "none"))`;
    const pluginFile = path.join(project, "loc-studio-plugin-settings", "browser-check-settings.json");
    const toastHas = (text) => `__t.toasts().some((t) => t.includes(${JSON.stringify(text)}))`;
    // 保存する前は、既定の値で動いている（設定ファイルはまだない）。
    await rightClick(`document.querySelector('[data-row="0"] .k-key')`);
    await click(menuItem("設定を読む"), "メニューの「設定を読む」");
    await until(toastHas("接頭辞: 既定 / 上限: 3 / strict"), "既定の値で動く");
    check(!existsSync(pluginFile), "設定を保存するまで、プラグインは既定の値で動く（設定ファイルは作らない）");

    await click(`__t.button(/^設定$/)`, "設定");
    await until(`!!${settings}`, "設定の画面");
    await click(`__t.all('[role="tab"]', ${settings}).find((t) => t.textContent.trim() === "プラグイン設定")`, "「プラグイン設定」のタブ");
    // プラグインの設定は、プラグインごとに別のページ（1 画面に、すべてのプラグインを並べない）。
    await until(`document.querySelectorAll('[role="dialog"] section.plugin-settings').length === 1`, "プラグインの設定は、1 つのプラグインのページだけが出る");
    const pluginPages = await evaluate(`[...${settings}.querySelectorAll(".settings-nav-group")].find((g) => g.querySelector('[role="tab"]').textContent.trim() === "プラグイン設定") ? [...[...${settings}.querySelectorAll(".settings-nav-group")].find((g) => g.querySelector('[role="tab"]').textContent.trim() === "プラグイン設定").querySelectorAll(".settings-nav-sub")].map((b) => [b.textContent.trim(), b.getAttribute("aria-current")]) : []`);
    check(
      pluginPages.length >= 2 && pluginPages.filter((p) => p[1] === "page").length === 1 && pluginPages[0][1] === "page",
      "「プラグインの設定」を開くと、先頭のプラグインのページが出て、左の一覧で、そのプラグインが選ばれている",
      pluginPages,
    );
    await settingsPage("browser-check-settings");
    await until(`!!${pluginForm}`, "設定を宣言したプラグインの欄が出る");
    check((await evaluate(`document.querySelectorAll('[role="dialog"] section.plugin-settings').length`)) === 1, "プラグインのページには、そのプラグインの欄だけが出る");
    const fields = await evaluate(`(() => {
      const form = ${pluginForm};
      return [...form.querySelectorAll("input, select")].map((el) => [el.tagName === "SELECT" ? "select" : el.type, el.type === "checkbox" ? el.checked : el.value, el.placeholder ?? ""]);
    })()`);
    check(
      JSON.stringify(fields) === JSON.stringify([["text", "", "既定"], ["text", "", "3"], ["select", "", ""], ["checkbox", true, ""]]),
      "宣言した項目ごとに、種類に合った入力欄が出る（文字、数値、選択式、チェック。既定の値を添える）",
      fields,
    );
    check((await evaluate(`${pluginForm}.textContent`)).includes(pluginFile), "設定ファイルの場所が出る");
    await evaluate(`(__t.setValue(${field("接頭辞")}, "検査"), __t.setValue(${field("上限")}, "12"), __t.select(${field("やり方")}, "loose"), true)`);
    await click(`__t.button(/^設定を保存$/, ${pluginForm})`, "設定を保存");
    await until(toastHas("プラグイン「browser-check-settings」の設定を保存しました"), "保存したことを知らせる");
    const written = JSON.parse(readFileSync(pluginFile, "utf8"));
    check(JSON.stringify(written) === JSON.stringify({ prefix: "検査", limit: 12, mode: "loose" }), "変えた項目だけが、プラグインごとの設定ファイルに書かれる", written);
    await until(`${field("接頭辞")}?.value === "検査" && ${field("やり方")}?.value === "loose" && __t.button(/^設定を保存$/, ${pluginForm}).disabled`, "保存した値が、欄に入っている");
    const state = await evaluate(`fetch("/api/rpc/info", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ params: {} }) }).then((r) => r.json())`);
    check(state.result?.restricted !== true && state.result?.untrustedPlugins === 0, "画面から保存した値は、確認をやり直さずに使える（信頼の確認は出ない）", { restricted: state.result?.restricted, untrusted: state.result?.untrustedPlugins });
    await click(`__t.all("button", ${settings}).find((b) => __t.name(b) === "閉じる")`, "設定を閉じる");
    await until(`document.querySelectorAll('[role="dialog"]').length === 0`, "設定が閉じる");
    // プラグインは、次に呼ばれたときから、保存した値を受け取る。
    await rightClick(`document.querySelector('[data-row="0"] .k-key')`);
    await click(menuItem("設定を読む"), "メニューの「設定を読む」（保存のあと）");
    await until(toastHas("接頭辞: 検査 / 上限: 12 / loose"), "保存した値で動く");
    check(true, "保存すると、プラグインは次から新しい値で動く（アクションの結果が変わる）");
  }

  console.log("== 設定の画面（設定する場所ごとの値と、秘密情報。loc-studio.local.json を画面から書く） ==");
  {
    const localFile = path.join(project, "loc-studio.local.json");
    const readLocal = () => JSON.parse(readFileSync(localFile, "utf8"));
    const teamName = readConfig().name;
    const settings = `__t.dialog(/^設定$/)`;
    const tab = (name) => `__t.all('[role="tab"]', ${settings}).find((t) => t.textContent.trim() === ${JSON.stringify(name)})`;
    const tabsOf = (label) => evaluate(`__t.all('[role="tablist"]', ${settings}).filter((l) => (l.getAttribute("aria-label") ?? document.getElementById(l.getAttribute("aria-labelledby"))?.textContent.trim()) === ${JSON.stringify(label)}).flatMap((l) => __t.all('[role="tab"]', l).map((t) => t.textContent.trim()))`);
    const byId = (id) => `document.getElementById(${JSON.stringify(id)})`;
    const toastHas = (text) => `__t.toasts().some((t) => t.includes(${JSON.stringify(text)}))`;
    check(!existsSync(localFile), "（前提）プロジェクトのローカル設定のファイルは、まだない");

    await click(`__t.button(/^設定$/)`, "設定");
    await until(`!!${settings}?.querySelector("#ps-name")`, "設定の画面のプロジェクト設定");
    const places = await tabsOf("適用範囲");
    const kinds = await tabsOf("設定カテゴリ");
    check(
      JSON.stringify(places) === JSON.stringify(["この PC", "プロジェクト", "このプロジェクトのみ"]) && JSON.stringify(kinds) === JSON.stringify(["一般", "秘密情報", "プロジェクト設定", "プラグイン設定"]),
      "設定の画面は、上に「適用範囲」の 3 つ、左にカテゴリの 4 つが並び、最初は「プロジェクト」の「プロジェクト設定」が出る",
      { places, kinds },
    );
    // 左の一覧と内容が横に並び、内容がダイアログからはみ出していない（左右に分かれた配置になっている）。
    const layout = await evaluate(`(() => {
      const d = ${settings}.getBoundingClientRect();
      const nav = ${settings}.querySelector(".settings-nav").getBoundingClientRect();
      const content = ${settings}.querySelector(".settings-content").getBoundingClientRect();
      return { navLeftOfContent: nav.right <= content.left, sameRow: Math.abs(nav.top - content.top) < 4, inside: content.right <= d.right + 1 && content.bottom <= d.bottom + 1, navWidth: Math.round(nav.width), contentWidth: Math.round(content.width) };
    })()`);
    check(layout.navLeftOfContent && layout.sameRow && layout.inside && layout.contentWidth > layout.navWidth * 2, "種類の一覧が左、内容が右に並び、内容はダイアログの中に収まる", layout);
    await shot("settings-project");

    // ---- このプロジェクトのみ / 一般
    await click(tab("このプロジェクトのみ"), "「このプロジェクトのみ」");
    await click(tab("一般"), "「一般」");
    await until(`!!${byId("ss-projectLocal-review.forwardOnPost")}`, "「このプロジェクトだけ」の一般の欄");
    check((await evaluate(`${settings}.querySelector(".settings-scope-note").textContent`)).includes(localFile), "「このプロジェクトだけ」を選ぶと、保存先に loc-studio.local.json の場所が出る");
    await evaluate(`(__t.select(${byId("ss-projectLocal-review.forwardOnPost")}, "never"), true)`);
    await untilFile(() => existsSync(localFile) && readLocal().settings?.["review.forwardOnPost"] === "never", "ローカル設定のファイルに書かれる");
    check(JSON.stringify(readLocal()) === JSON.stringify({ settings: { "review.forwardOnPost": "never" } }), "「このプロジェクトだけ」の一般で変えた値は、loc-studio.local.json の settings に書かれる", readLocal());
    await until(`${byId("ss-projectLocal-review.forwardOnPost")}?.value === "never" && !${byId("ss-projectLocal-review.forwardOnPost")}.disabled`, "保存した値が欄に入る");
    await shot("settings-local-general");

    // ---- このプロジェクトだけ / 秘密情報
    await click(tab("秘密情報"), "「秘密情報」");
    const secretInput = byId("secret-projectLocal-llm.apiKey");
    await until(`!!${secretInput}`, "プラグインが宣言した秘密情報の欄");
    const secretRow = `${secretInput}.closest(".secret-row")`;
    const before = await evaluate(`({ type: ${secretInput}.type, text: ${secretRow}.textContent })`);
    check(before.type === "password" && before.text.includes("LLM API キー") && before.text.includes("llm.apiKey") && before.text.includes("未設定"), "秘密情報の欄に、プラグインが宣言した名前と説明が出る。入力欄は、入力した文字を見せない", before);
    await evaluate(`(__t.setValue(${secretInput}, "sk-browser-check-secret"), true)`);
    await click(`__t.all("button", ${secretRow}).find((b) => __t.name(b) === "LLM API キー を保存")`, "秘密情報の保存");
    await until(toastHas("秘密情報「llm.apiKey」を保存しました"), "秘密情報を保存したことを知らせる");
    check(readLocal().settings?.["secrets.llm.apiKey"] === "sk-browser-check-secret", "画面から入力した秘密情報が、loc-studio.local.json に書かれる", Object.keys(readLocal().settings ?? {}));
    await until(`${byId("secret-projectLocal-llm.apiKey")}?.closest(".secret-row").textContent.includes("設定済み: このプロジェクトのみ ／ 適用元: このプロジェクトのみ")`, "置いてある場所が出る");
    const shown = await evaluate(`({ value: ${byId("secret-projectLocal-llm.apiKey")}.value, text: document.body.textContent })`);
    check(shown.value === "" && !shown.text.includes("sk-browser-check-secret"), "保存した秘密情報の値は、画面のどこにも出ない（入力欄も空に戻る）");
    const afterSecret = await rpc("info", {});
    check(afterSecret?.restricted !== true && afterSecret?.untrustedPlugins === 0, "画面から保存した秘密情報は、確認をやり直さずに使える（信頼の確認は出ない）", { restricted: afterSecret?.restricted, untrusted: afterSecret?.untrustedPlugins });
    await shot("settings-local-secrets");

    // ---- このプロジェクトだけ / プロジェクト設定（上書き）
    await click(tab("プロジェクト設定"), "「プロジェクト設定」");
    await until(`!!${settings}?.querySelector("#ps-name") && ${settings}.querySelector("#ps-name").value === ${JSON.stringify(teamName)}`, "「このプロジェクトだけ」のプロジェクト設定");
    await evaluate(`(__t.setValue(${settings}.querySelector("#ps-name"), "手元だけの名前"), true)`);
    await click(`__t.all("button", ${settings}.querySelector("#ps-name").closest(".setting-row")).find((b) => __t.name(b) === "保存")`, "プロジェクト名の保存（上書き）");
    await untilFile(() => readLocal().project?.name === "手元だけの名前", "上書きがローカル設定のファイルに書かれる");
    check(readConfig().name === teamName, "「このプロジェクトだけ」で保存しても、チームの設定ファイルの名前は変わらない", readConfig().name);
    await until(`${settings}.querySelector("#ps-sec-name")?.textContent.includes("ローカル上書き中")`, "上書き中の印");
    check((await rpc("info", {}))?.name === "手元だけの名前", "上書きした名前で、プロジェクトが動く");
    await shot("settings-local-project");

    // ---- プロジェクト / プロジェクト設定: チームの値が見えて、変えられる
    await click(tab("プロジェクト"), "「プロジェクト」");
    await until(`${settings}.querySelector("#ps-name")?.value === ${JSON.stringify(teamName)}`, "「プロジェクト」には、チームの設定ファイルの値が出る");
    const teamField = await evaluate(`({ value: ${settings}.querySelector("#ps-name").value, disabled: ${settings}.querySelector("#ps-name").disabled, heading: ${settings}.querySelector("#ps-sec-name").textContent })`);
    check(teamField.value === teamName && teamField.disabled === false && teamField.heading.includes("ローカル上書き中"), "「プロジェクト」では、チームの設定ファイルの値を編集でき、この PC で上書きしていることが分かる", teamField);

    // ---- この PC / 一般: ローカル設定から来た値の出どころ
    await click(tab("この PC"), "「この PC」");
    await until(`!!${settings}?.querySelector("#ls-forward")`, "「この PC」の一般の欄");
    const forward = await evaluate(`(() => {
      const el = ${settings}.querySelector("#ls-forward");
      return { value: el.value, disabled: el.disabled, source: el.closest(".setting-row")?.querySelector(".muted.small")?.textContent.trim() ?? null, kinds: __t.all('[role="tablist"][aria-label="設定カテゴリ"] [role="tab"]', ${settings}).map((t) => t.textContent.trim()) };
    })()`);
    check(
      forward.value === "never" && forward.disabled === false && forward.source === "ローカル上書き（loc-studio.local.json）" && JSON.stringify(forward.kinds) === JSON.stringify(["一般", "秘密情報"]),
      "「この PC」には、一般と秘密情報だけが並び、ローカル設定から来た値に出どころが出る",
      forward,
    );
    await shot("settings-user-general");

    // ---- 上書きをやめる
    await click(tab("このプロジェクトのみ"), "「このプロジェクトのみ」に戻る");
    await click(tab("プロジェクト設定"), "「プロジェクト設定」");
    await click(`__t.all("button", ${settings}).find((b) => b.getAttribute("aria-label") === "name の上書きを解除")`, "プロジェクト名の上書きを解除");
    await untilFile(() => readLocal().project === undefined, "上書きがローカル設定のファイルから消える");
    check((await rpc("info", {}))?.name === teamName, "「上書きを解除」を押すと、チームの設定の名前に戻る");
    // 秘密情報を、この場所から消す。
    await click(tab("秘密情報"), "「秘密情報」");
    await click(`__t.all("button", ${settings}).find((b) => b.getAttribute("aria-label") === "LLM API キー を削除")`, "秘密情報を削除");
    await untilFile(() => readLocal().settings?.["secrets.llm.apiKey"] === undefined, "秘密情報がローカル設定のファイルから消える");
    await click(tab("一般"), "「一般」");
    await until(`${byId("ss-projectLocal-review.forwardOnPost")}?.value === "never" && !${byId("ss-projectLocal-review.forwardOnPost")}.disabled`, "一般の欄");
    await evaluate(`(__t.select(${byId("ss-projectLocal-review.forwardOnPost")}, ""), true)`);
    await untilFile(() => !existsSync(localFile), "値がすべてなくなると、ローカル設定のファイルが消える");
    check(!existsSync(localFile), "値をすべて消すと、loc-studio.local.json を残さない");
    await click(`__t.all("button", ${settings}).find((b) => __t.name(b) === "閉じる")`, "設定を閉じる");
    await until(`document.querySelectorAll('[role="dialog"]').length === 0`, "設定が閉じる");
  }

  const errors = await evaluate(`__t.toasts().filter((t) => /できませんでした|失敗/.test(t))`);
  check(errors.length === 0, "操作の途中で、失敗の通知は出ていない", errors);

  console.log("== はじめて使う（プロジェクトを指定せずに起動して、新しいプロジェクトを作る） ==");
  server.kill();
  {
    // プロジェクトも、前に開いた記録もない状態（配布物を初めて起動したときと同じ）で起動する。
    const fport = await freePort();
    const fbase = `http://127.0.0.1:${fport}`;
    const fenv = { ...process.env, NODE_ENV: "production", PORT: String(fport), LOC_STUDIO_MODE: "local", LOC_STUDIO_LOCAL_TOKEN: TOKEN, LOC_STUDIO_USER_DATA_DIR: path.join(tmp, "first-user") };
    delete fenv.LOC_STUDIO_PROJECT;
    firstServer = spawn(process.execPath, [launcher], { env: fenv, stdio: ["ignore", "pipe", "pipe"] });
    firstServer.stdout.on("data", (d) => (serverLog += d));
    firstServer.stderr.on("data", (d) => (serverLog += d));
    for (let i = 0; ; i++) {
      try {
        await fetch(fbase);
        break;
      } catch {
        if (i > 100) throw new Error(`2 つ目のサーバーが起動しませんでした:\n${serverLog.slice(-500)}`);
        await sleep(300);
      }
    }
    await send("Page.navigate", { url: `${fbase}/?token=${TOKEN}` }, sessionId);
    await until("document.readyState === 'complete' && !!document.querySelector('.open-card')", "最初の画面");
    await evaluate(HELPERS);
    const newButton = `__t.button(/^新しいプロジェクトを作成…$/)`;
    await until(`!!${newButton} && !${newButton}.disabled`, "「新しいプロジェクトを作成…」が押せる");
    check(true, "プロジェクトを指定せずに起動すると、最初の画面に「新しいプロジェクトを作成…」が出る");
    const pathField = `document.querySelector("#new-project-path")`;
    const status = `document.querySelector(".new-project-status")?.textContent ?? ""`;
    const noDialog = `document.querySelectorAll('[role="dialog"]').length === 0`;
    const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));

    // ---- 何もないところから作る
    const fresh = path.join(tmp, "fresh-game");
    await click(newButton, "新しいプロジェクトを作成…");
    await until(`!!${pathField}`, "作成の画面");
    await evaluate(`__t.setValue(${pathField}, ${JSON.stringify(fresh)}), true`);
    await until(`(${status}).includes("存在しないフォルダです")`, "フォルダがまだないことを伝える");
    check((await evaluate(`document.querySelector("#new-project-name").value`)) === "fresh-game", "プロジェクトの名前を、フォルダの名前で埋める");
    check(!existsSync(fresh), "確かめるだけでは、フォルダを作らない");
    await click(`__t.button(/^プロジェクトを作成$/)`, "プロジェクトを作成");
    const freshRow = `__t.all(".tree-row.resource").find((b) => /main\\.csv/.test(b.textContent))`;
    await until(`!!(${freshRow})`, "作ったプロジェクトが開き、ツリーに最初のファイルが出る", 60_000);
    check((await evaluate(noDialog)) === true, "作ったプロジェクトは、信頼の確認なしで開く");
    check((await evaluate(`document.querySelector(".project-name").textContent`)) === "fresh-game", "上のバーに、プロジェクトの名前が出る");
    const freshConfig = readJson(path.join(fresh, "loc-studio.project.json"));
    check(
      JSON.stringify(freshConfig) ===
        JSON.stringify({
          name: "fresh-game",
          languages: [
            { id: "ja", label: "日本語", pinned: true },
            { id: "en", label: "English", basedOn: "ja" },
          ],
          columns: [
            { use: "builtin.key", id: "key" },
            { use: "builtin.text", id: "text" },
            { use: "builtin.textStatus", id: "textStatus" },
            { use: "builtin.reviewStatus", id: "reviewStatus", of: "text" },
          ],
          validators: ["builtin.whitespace", "builtin.untranslated"],
        }),
      "設定ファイルに、選んだ言語と、同梱の列と検証が書かれる",
      freshConfig,
    );
    const mainFile = path.join(fresh, "text", "main.csv");
    check(readFileSync(mainFile, "utf8") === "key,ja,en\n", "最初のファイルは、キーと言語の列だけの、行のないファイル", readFileSync(mainFile, "utf8"));
    await until(`(document.querySelector(".grid-empty")?.textContent ?? "").includes("まだ行がありません")`, "行の足し方の案内が出る");
    check(true, "行のないファイルでは、行の足し方を案内する");
    // そのまま行を足して、本文を書いて保存できる。
    check((await evaluate(`__t.button(/^行を削除/).disabled`)) === true, "行のないファイルでは、「行を削除」は押せない");
    await click(`__t.button(/^＋ 行を追加$/)`, "＋ 行を追加");
    await until(`!!__t.all('[role="dialog"] input')[0]`, "行を追加のダイアログ");
    await evaluate(`__t.setValue(__t.all('[role="dialog"] input')[0], "TITLE"), true`);
    await click(`__t.button(/^追加する$/)`, "追加する");
    await until(`__t.keys()[0] === "TITLE"`, "足した行が表に出る");
    await evaluate(`__t.all('[data-row="0"] .k-text')[0].dispatchEvent(new MouseEvent("dblclick", { bubbles: true })), true`);
    await until(`!!document.querySelector("#edit-textarea")`, "編集モーダルが開く");
    await evaluate(`__t.setValue(document.querySelector("#edit-textarea"), "はじめる"), true`);
    await click(`__t.button(/^確定 /)`, "確定");
    await until(`!document.querySelector("#edit-textarea")`, "編集モーダルが閉じる");
    await click(`__t.button(/^すべて保存/)`, "すべて保存");
    {
      const deadline = Date.now() + 20_000;
      while (readFileSync(mainFile, "utf8") !== "key,ja,en\nTITLE,はじめる,\n") {
        if (Date.now() > deadline) throw new Error(`待っても起きませんでした: 本文がファイルに書かれる（${JSON.stringify(readFileSync(mainFile, "utf8"))}）`);
        await sleep(100);
      }
    }
    check(true, "作ったプロジェクトで、行を足し、本文を書いて、ファイルに保存できる");

    // ---- すでに CSV のあるフォルダから作る（開こうとして、作る案内から進む）
    const existing = path.join(tmp, "existing-game");
    mkdirSync(path.join(existing, "Text"), { recursive: true });
    const existingCsv = "Note,ID,JP,EN\nmemo,OK,はい,Yes\n";
    writeFileSync(path.join(existing, "Text", "ui.csv"), existingCsv);
    await click(`__t.button(/^別のプロジェクト$/)`, "別のプロジェクト");
    await until(`!!document.querySelector("#project-path")`, "最初の画面に戻る");
    check((await evaluate(`__t.all(".recent-btn").map((b) => b.textContent.trim())`)).includes(fresh), "作ったプロジェクトが、最近のプロジェクトに出る");
    await evaluate(`__t.setValue(document.querySelector("#project-path"), ${JSON.stringify(existing)}), true`);
    await click(`__t.button(/^開く$/)`, "開く");
    const offer = `__t.button(/^このフォルダに新規作成…$/)`;
    await until(`!!${offer}`, "プロジェクトでないフォルダを開こうとすると、作る案内が出る");
    check((await evaluate(`document.querySelector('[role="alert"]').textContent`)).includes("プロジェクトの設定ファイル"), "開けなかった理由（設定ファイルがない）も出る");
    await click(offer, "このフォルダに新規作成…");
    await until(`${pathField}?.value === ${JSON.stringify(existing)}`, "作成の画面に、そのフォルダが入っている");
    await until(`(${status}).includes("CSV / TSV ファイルが 1 件見つかりました")`, "すでにあるファイルを見つける");
    const jaSelect = `__t.all("select").find((x) => x.id.startsWith("new-project-text-") && document.querySelector('label[for="' + x.id + '"]').textContent.startsWith("日本語"))`;
    const enSelect = `__t.all("select").find((x) => x.id.startsWith("new-project-text-") && document.querySelector('label[for="' + x.id + '"]').textContent.startsWith("English"))`;
    await until(`!!${jaSelect}`, "本文の列の選択が出る");
    check((await evaluate(`[...document.querySelector("#new-project-key").options].map((o) => o.value).join(",")`)) === "Note,ID,JP,EN", "ファイルの見出しが、キーの列の候補に出る");
    check((await evaluate(`${enSelect}.value`)) === "EN", "言語の ID と同じ見出しは、最初から選ばれている");
    await evaluate(`(__t.select(document.querySelector("#new-project-key"), "ID"), __t.select(${jaSelect}, "JP"), true)`);
    // 検証は 1 つずつ選べる。未翻訳の検証だけを外す。
    const validatorCheck = (re) => `__t.all("label.check").find((l) => ${re}.test(l.textContent))?.querySelector("input")`;
    check((await evaluate(`[${validatorCheck("/空白チェック/")}?.checked, ${validatorCheck("/未翻訳チェック/")}?.checked]`)).join(",") === "true,true", "空白の検証と未翻訳の検証は、別々のチェックで、最初はどちらも付いている");
    await click(validatorCheck("/未翻訳チェック/"), "未翻訳チェック");
    await until(`${validatorCheck("/未翻訳チェック/")}.checked === false && ${validatorCheck("/空白チェック/")}.checked === true`, "未翻訳の検証だけが外れる");
    await click(`__t.button(/^プロジェクトを作成$/)`, "プロジェクトを作成");
    await until(`__t.keys()[0] === "OK"`, "すでにあるファイルの行が出る", 60_000);
    check((await evaluate(noDialog)) === true, "列を対応させたプロジェクトも、信頼の確認なしで開く");
    const texts = await evaluate(`__t.all('[data-row="0"] .k-text').map((c) => c.textContent.trim())`);
    check(texts.length === 2 && texts[0].includes("はい") && texts[1].includes("Yes"), "選んだ列の本文が、言語ごとに出る", texts);
    const formats = readJson(path.join(existing, "loc-studio.project.json")).formats;
    check(
      JSON.stringify(formats) ===
        JSON.stringify([
          { use: "builtin.csv", match: "**/*.csv", options: { key: "ID", text: { ja: "JP", en: "EN" } } },
          { use: "builtin.tsv", match: "**/*.tsv", options: { key: "ID", text: { ja: "JP", en: "EN" } } },
        ]),
      "設定ファイルに、選んだ列の対応が書かれる",
      formats,
    );
    const existingValidators = readJson(path.join(existing, "loc-studio.project.json")).validators;
    check(JSON.stringify(existingValidators) === JSON.stringify(["builtin.whitespace"]), "未翻訳の検証を外して作ると、設定ファイルの validators は空白の検証だけになる", existingValidators);
    check(readFileSync(path.join(existing, "Text", "ui.csv"), "utf8") === existingCsv, "すでにあるファイルは、作成では変えない");

    // ---- すでにプロジェクトのあるフォルダには作れない
    await click(`__t.button(/^別のプロジェクト$/)`, "別のプロジェクト");
    await click(newButton, "新しいプロジェクトを作る…");
    await until(`!!${pathField}`, "作成の画面");
    await evaluate(`__t.setValue(${pathField}, ${JSON.stringify(fresh)}), true`);
    await until(`(${status}).includes("既存のプロジェクトがあります")`, "すでにプロジェクトがあることを伝える");
    check((await evaluate(`__t.button(/^プロジェクトを作成$/).disabled`)) === true, "すでにプロジェクトのあるフォルダには作れない");
    await click(`__t.button(/^このプロジェクトを開く$/)`, "このプロジェクトを開く");
    await until(`__t.keys()[0] === "TITLE"`, "そのプロジェクトが開く", 60_000);
    check(true, "「このプロジェクトを開く」で、既存のプロジェクトとして開ける");
    const firstErrors = await evaluate(`__t.toasts().filter((t) => /できませんでした|失敗/.test(t))`);
    check(firstErrors.length === 0, "操作の途中で、失敗の通知は出ていない", firstErrors);
    firstServer.kill();
  }

  console.log("== LLM のプラグイン（機械翻訳と、翻訳の評価。手元の OpenAI 互換のサーバーを相手にする） ==");
  {
    // 手元の OpenAI 互換のサーバー（chat/completions）。受けた要求を覚える。
    // 翻訳は「訳:<本文>」、評価は訳文から決めた判定と理由を返す。まとめて送られたら、id ごとに返す。
    const llmRequests = [];
    mockLlm = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (d) => (raw += d));
      req.on("end", () => {
        const body = JSON.parse(raw);
        const system = body.messages[0].content;
        const user = body.messages[1].content;
        llmRequests.push({ system, user });
        let content;
        if (system.includes("verdict")) {
          const judge = (pair) => ({ verdict: pair.translation.includes("취소") ? "NG" : pair.translation.includes("?") ? "WARNING" : "OK", reason: "理由: " + pair.source });
          const parsed = JSON.parse(user);
          content = JSON.stringify(Array.isArray(parsed) ? parsed.map((pair) => ({ id: pair.id, ...judge(pair) })) : judge(parsed));
        } else if (system.includes('"translation"')) {
          content = JSON.stringify(JSON.parse(user).map((item) => ({ id: item.id, translation: "訳:" + item.text })));
        } else {
          content = "訳:" + user;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ model: "mock", choices: [{ message: { content } }] }));
      });
    });
    await new Promise((resolve) => mockLlm.listen(0, "127.0.0.1", resolve));
    const llmHost = `127.0.0.1:${mockLlm.address().port}`;
    const llmUrl = `http://${llmHost}/v1`;

    // 小さなプロジェクト（日本語と韓国語、リソース 2 つ）。韓国語に、機械翻訳の列と、翻訳の評価の列を足す。
    const lproject = path.join(tmp, "llm-project");
    mkdirSync(path.join(lproject, "text"), { recursive: true });
    writeFileSync(path.join(lproject, "text", "a.csv"), "ID,JP,KR\nA_OK,決定,확인\nA_CANCEL,キャンセル,취소\nA_SAVE,セーブしますか？,저장하시겠습니까?\nA_GOLD,所持金,소지금\n");
    writeFileSync(path.join(lproject, "text", "b.csv"), "ID,JP,KR\nB_YES,はい,예\nB_NO,いいえ,아니요\nB_BACK,戻る,뒤로\n");
    writeFileSync(
      path.join(lproject, "loc-studio.project.json"),
      JSON.stringify(
        {
          name: "LLM",
          languages: [
            { id: "ja", label: "日本語" },
            { id: "ko", label: "韓国語", basedOn: "ja" },
          ],
          tree: { use: "builtin.globTree", options: { include: ["text/*.csv"] } },
          formats: [{ use: "builtin.csv", match: "**/*.csv", options: { key: "ID", text: { ja: "JP", ko: "KR" } } }],
          generators: {
            mt: { use: "llm.translate", options: { endpoint: llmUrl, model: "mock" } },
            check: { use: "llm.evaluate", options: { endpoint: llmUrl, model: "mock" } },
          },
          columns: [
            { use: "builtin.key", id: "key" },
            { use: "builtin.text", id: "text" },
            { use: "llm.translation", id: "mt", generator: "mt", languages: ["ko"] },
            { use: "llm.evaluation", id: "mtCheck", generator: "check", languages: ["ko"] },
          ],
        },
        null,
        2,
      ),
    );
    const lport = await freePort();
    const lbase = `http://127.0.0.1:${lport}`;
    const lenv = { ...process.env, NODE_ENV: "production", PORT: String(lport), LOC_STUDIO_MODE: "local", LOC_STUDIO_LOCAL_TOKEN: TOKEN, LOC_STUDIO_PROJECT: lproject, LOC_STUDIO_USER_DATA_DIR: path.join(tmp, "llm-user") };
    llmServer = spawn(process.execPath, [launcher], { env: lenv, stdio: ["ignore", "pipe", "pipe"] });
    llmServer.stdout.on("data", (d) => (serverLog += d));
    llmServer.stderr.on("data", (d) => (serverLog += d));
    for (let i = 0; ; i++) {
      try {
        await fetch(lbase);
        break;
      } catch {
        if (i > 100) throw new Error(`LLM の確認用のサーバーが起動しませんでした:\n${serverLog.slice(-500)}`);
        await sleep(300);
      }
    }
    await send("Page.navigate", { url: `${lbase}/?token=${TOKEN}` }, sessionId);
    await until("document.readyState === 'complete'", "ページの読み込み");
    await evaluate(HELPERS);
    // 接続先（endpoint）は、設定ファイルの確認の対象。確認の画面に、接続先が出る。
    await until(`!!__t.button(/^(信頼して開く|信頼して読み込む)$/)`, "設定の確認が出る", 60_000);
    const confirmText = await evaluate(`[...document.querySelectorAll('[role="dialog"]')].map((d) => d.textContent).join(" / ")`);
    check(confirmText.includes(llmHost), "LLM の接続先（endpoint）は、設定の確認の画面に出る（確認するまで、つながない）", confirmText.slice(0, 300));
    await until(
      `(async () => {
        const b = __t.button(/^(信頼して開く|信頼して読み込む)$/);
        if (b) {
          if (!b.disabled) b.click();
          return false;
        }
        if (!document.querySelector('[data-row="0"] .k-key')) return false;
        const info = await fetch("/api/rpc/info", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ params: {} }) }).then((r) => r.json());
        return info.result?.restricted !== true && info.result?.untrustedPlugins === 0;
      })()`,
      "信頼の確認を済ませて、表が出る",
      60_000,
    );
    await click(`__t.all(".tree-row.resource").find((b) => /a\\.csv/.test(b.textContent))`, "ツリーの a.csv");
    await until(`__t.keys().join(",") === "A_OK,A_CANCEL,A_SAVE,A_GOLD"`, "a.csv の行が出る");

    // 行ごとの生成列のセル（機械翻訳、翻訳の評価の順）と、その印。
    const genCell = (row, n) => `__t.all('[data-row="${row}"] .k-generated')[${n}]`;
    const badge = (row, n) => `${genCell(row, n)}?.querySelector(".gen-badge")?.textContent.trim()`;
    const badges = (n) => `__t.all("[data-row]").map((r) => r.querySelectorAll(".k-generated")[${n}]?.querySelector(".gen-badge")?.textContent.trim()).filter((t) => t !== undefined).join(",")`;
    await until(`${badges(0)} === "未生成,未生成,未生成,未生成"`, "機械翻訳の列が、未生成で出る");
    check((await evaluate(badges(1))) === "未生成,未生成,未生成,未生成", "機械翻訳の列と、翻訳の評価の列が、未生成の印で出る");
    check(llmRequests.length === 0, "表を開いただけでは、LLM に何も送らない", llmRequests.length);

    // ---- セルの「⟳」から、1 行だけ生成する
    await click(`${genCell(0, 0)}?.querySelector("button")`, "機械翻訳のセルの生成のボタン");
    const genDialog = `__t.dialog(/^生成: 機械翻訳/)`;
    await until(`!!${genDialog}`, "生成の確認の窓");
    await until(`document.querySelector("#generate-batch-size")?.value === "1"`, "まとめて送る件数に、生成器の既定（1 件ずつ）が入る");
    check(true, "生成の確認の窓に、まとめて送る件数（既定は 1 件ずつ）が出る");
    await click(`__t.button(/^1 件を生成$/, ${genDialog})`, "1 件を生成");
    await until(`${badge(0, 0)} === "最新" && ${genCell(0, 0)}.textContent.includes("訳:확인")`, "機械翻訳の結果が、セルに出る");
    check(llmRequests.length === 1 && llmRequests[0].user === "확인" && llmRequests[0].system.includes("日本語に翻訳"), "セルの生成のボタンで、その行の本文を LLM に送り、結果を列に出す", llmRequests);

    // ---- 一括アクションから、プロジェクト全体を、3 行ずつまとめて生成する
    const menuItems2 = `__t.all('[role="menu"] [role="menuitem"]').map((b) => b.textContent.trim())`;
    await click(`__t.button(/^一括アクション ▾$/)`, "一括アクション");
    await until(`${menuItems2}.length > 0`, "一括アクションのメニュー");
    check(JSON.stringify(await evaluate(menuItems2)) === JSON.stringify(["機械翻訳 を生成（韓国語）", "翻訳の評価 を生成（韓国語）"]), "一括アクションのメニューに、生成列の生成が、列と言語ごとに並ぶ", await evaluate(menuItems2));
    await click(`__t.all('[role="menu"] [role="menuitem"]').find((b) => b.textContent.trim() === "機械翻訳 を生成（韓国語）")`, "機械翻訳 を生成（韓国語）");
    const bulk = `__t.dialog(/^一括アクション: 機械翻訳 を生成/)`;
    await until(`!!${bulk}`, "確かめる窓");
    check((await evaluate(`${bulk}.textContent`)).includes("このリソースのすべての 4 行に対して実行します。"), "はじめは、開いているリソースの行が対象");
    await click(`__t.all('input[type="radio"]', ${bulk})[1]`, "プロジェクト全体");
    await until(`${bulk}.textContent.includes("プロジェクト全体のすべての 7 行（2 リソース）に対して実行します。")`, "プロジェクト全体の行数を数える");
    check(true, "対象の範囲を「プロジェクト全体」に広げると、すべてのリソースの行数を数え直す（7 行、2 個のリソース）");
    await evaluate(`__t.setValue(document.querySelector("#match-batch-size"), "3"), true`);
    await click(`__t.button(/^7 行に実行$/, ${bulk})`, "7 行に実行");
    await until(`${bulk}.textContent.includes("完了しました。")`, "一括の生成が終わる", 60_000);
    const bulkStatus = await evaluate(`${bulk}.querySelector('[role="status"]').textContent`);
    check(bulkStatus.includes("対象セル 7 / キャッシュ済み（スキップ） 1 / 生成 6 / エラー 0 件"), "結果を数で出す（生成済みの 1 行は、もう一度は生成しない）", bulkStatus);
    const batchSizes = llmRequests.slice(1).map((r) => JSON.parse(r.user).length);
    check(JSON.stringify(batchSizes) === JSON.stringify([3, 3]), "まとめて送る行数を 3 にすると、リソースごとに、3 行を 1 回の要求で送る", batchSizes);
    await click(`__t.all("button", ${bulk}).filter((b) => __t.name(b) === "閉じる").at(-1)`, "閉じる");
    await until(`${badges(0)} === "最新,最新,最新,最新"`, "すべての行の機械翻訳が出る");
    check((await evaluate(`${genCell(3, 0)}.textContent`)).includes("訳:소지금"), "まとめて送っても、行ごとに自分の本文の翻訳が入る");

    // ---- 翻訳の評価を、このリソースに実行する
    const sent = llmRequests.length;
    await click(`__t.button(/^一括アクション ▾$/)`, "一括アクション");
    await click(`__t.all('[role="menu"] [role="menuitem"]').find((b) => b.textContent.trim() === "翻訳の評価 を生成（韓国語）")`, "翻訳の評価 を生成（韓国語）");
    const evalDialog = `__t.dialog(/^一括アクション: 翻訳の評価 を生成/)`;
    await until(`!!${evalDialog}`, "確かめる窓（評価）");
    await click(`__t.button(/^4 行に実行$/, ${evalDialog})`, "4 行に実行");
    await until(`${evalDialog}.textContent.includes("完了しました。")`, "評価が終わる", 60_000);
    await click(`__t.all("button", ${evalDialog}).filter((b) => __t.name(b) === "閉じる").at(-1)`, "閉じる");
    await until(`${badges(1)} === "最新,最新,最新,最新"`, "すべての行の評価が出る");
    const verdicts = await evaluate(`__t.all("[data-row]").map((r) => r.querySelectorAll(".k-generated")[1]?.querySelector(".chip-label")?.textContent).filter((t) => t !== undefined)`);
    check(JSON.stringify(verdicts) === JSON.stringify(["OK", "NG", "WARNING", "OK"]), "翻訳の評価の列に、OK / NG / WARNING の判定が、色つきの札で出る", verdicts);
    check((await evaluate(`${genCell(1, 1)}.querySelector(".review-note-text")?.textContent`)) === "理由: キャンセル", "判定の理由が、判定の横に出る");
    const evalRequests = llmRequests.slice(sent).map((r) => JSON.parse(r.user));
    check(evalRequests.length === 4 && evalRequests.some((r) => r.source === "キャンセル" && r.translation === "취소"), "評価は、原文（基にする言語の本文）と訳文を、1 組ずつ送る", evalRequests);

    // ---- 本文が変わると、機械翻訳と評価に「変更あり」の印が出る
    await evaluate(`__t.all('[data-row="0"] .k-text')[1].dispatchEvent(new MouseEvent("dblclick", { bubbles: true })), true`);
    await until(`!!document.querySelector("#edit-textarea")`, "編集モーダルが開く");
    await evaluate(`__t.setValue(document.querySelector("#edit-textarea"), "확인!"), true`);
    await click(`__t.button(/^確定 /)`, "確定");
    await until(`!document.querySelector("#edit-textarea")`, "編集モーダルが閉じる");
    await until(`${badge(0, 0)} === "変更あり" && ${badge(0, 1)} === "変更あり"`, "本文を変えた行の印が「変更あり」になる");
    check((await evaluate(`${genCell(0, 0)}.textContent`)).includes("訳:확인") && (await evaluate(badges(0))) === "変更あり,最新,最新,最新", "本文を変えると、その行の機械翻訳と評価に「変更あり」の印が出る（前の結果は残り、ほかの行は最新のまま）", await evaluate(badges(0)));

    // ---- プロンプトを、設定の画面で変える
    const settings = `__t.dialog(/^設定$/)`;
    const llmForm = `document.querySelector('[role="dialog"] section[aria-label="プラグイン @loc-studio/plugin-llm の設定"]')`;
    const field = (label) => `${llmForm}?.querySelector('#' + CSS.escape([...${llmForm}.querySelectorAll("label")].find((l) => l.textContent.trim() === ${JSON.stringify(label)})?.htmlFor ?? "none"))`;
    await click(`__t.button(/^設定$/)`, "設定");
    await until(`!!${settings}`, "設定の画面");
    await click(`__t.all('[role="tab"]', ${settings}).find((t) => t.textContent.trim() === "プラグイン設定")`, "「プラグイン設定」のタブ");
    await settingsPage("@loc-studio/plugin-llm");
    await until(`!!${llmForm}`, "LLM のプラグインの設定の欄が出る");
    const promptField = field("機械翻訳: プロンプト");
    check((await evaluate(`${promptField}?.tagName`)) === "TEXTAREA", "プロンプトは、複数行の入力欄で編集できる");
    check(
      JSON.stringify(await evaluate(`[...${llmForm}.querySelectorAll("label")].map((l) => l.textContent.trim())`)) ===
        JSON.stringify([
          "機械翻訳: 翻訳先の言語",
          "機械翻訳: プロンプト",
          "機械翻訳: 用語集を使用",
          "機械翻訳: 用語集の訳語言語",
          "機械翻訳: 用語集の指示文",
          "翻訳の評価: 比較元の原文言語",
          "翻訳の評価: プロンプト",
          "推論レベル（effort）",
        ]),
      "訳し先、機械翻訳のプロンプト、用語集の 3 つ、比べる原文の言語、評価のプロンプト、推論レベルの欄が出る",
    );
    await click(`__t.button(/^既定値を入力欄に反映$/, ${llmForm})`, "既定値を入力欄に反映");
    await until(`${promptField}.value.startsWith("ユーザーが送る文章を{to}に翻訳してください。")`, "既定のプロンプトが入力欄に入る");
    await evaluate(`__t.setValue(${promptField}, ${promptField}.value + "\\n敬語で訳すこと。"), true`);
    await click(`__t.button(/^設定を保存$/, ${llmForm})`, "設定を保存");
    await until(`__t.toasts().some((t) => t.includes("プラグイン「@loc-studio/plugin-llm」の設定を保存しました"))`, "保存したことを知らせる");
    const llmSettingsFile = path.join(lproject, "loc-studio-plugin-settings", "%40loc-studio%2Fplugin-llm.json");
    const savedPrompt = JSON.parse(readFileSync(llmSettingsFile, "utf8"));
    check(Object.keys(savedPrompt).join(",") === "translatePrompt" && savedPrompt.translatePrompt.endsWith("\n敬語で訳すこと。"), "変えたプロンプトが、プラグインの設定ファイルに書かれる", savedPrompt);
    const afterSave = await evaluate(`fetch("/api/rpc/info", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ params: {} }) }).then((r) => r.json())`);
    check(afterSave.result?.restricted !== true, "画面から保存したプロンプトは、確認をやり直さずに使える");
    await click(`__t.all("button", ${settings}).find((b) => __t.name(b) === "閉じる")`, "設定を閉じる");
    await until(`document.querySelectorAll('[role="dialog"]').length === 0`, "設定が閉じる");
    await until(`${badges(0)} === "変更あり,変更あり,変更あり,変更あり"`, "プロンプトを変えると、生成済みの結果が「変更あり」になる");
    check(true, "プロンプトを変えると、前のプロンプトで作った結果に「変更あり」の印が出る");
    const before = llmRequests.length;
    await click(`${genCell(1, 0)}?.querySelector("button")`, "機械翻訳のセルの生成のボタン（2 行目）");
    await until(`!!${genDialog}`, "生成の確認の窓");
    await click(`__t.button(/^1 件を生成$/, ${genDialog})`, "1 件を生成");
    await until(`${badge(1, 0)} === "最新"`, "生成し直すと、最新になる");
    check(llmRequests.length === before + 1 && llmRequests[before].system.includes("敬語で訳すこと。") && llmRequests[before].user === "취소", "生成し直すと、変えたプロンプトを LLM に送る", llmRequests[before]);

    const llmErrors = await evaluate(`__t.toasts().filter((t) => /できませんでした|失敗/.test(t))`);
    check(llmErrors.length === 0, "操作の途中で、失敗の通知は出ていない", llmErrors);
    llmServer.kill();
  }

  console.log("== 行の高さ、セルを開いたときの動き、基にする列、本文の独自描画、進捗の計算 ==");
  {
    // 小さなプロジェクト。本文にルビのタグがあり、本文の列は独自描画でルビにして出す。計算列「ルビなし」を、英語の「基にする列」にする。
    // 列の open で、値だけの画面と、独自描画の画面を選ぶ。ツリーの進捗は、プラグインの計算（原文のルビなしの文字数）で出す。
    const vproject = path.join(tmp, "view-project");
    const pack = path.join(vproject, "loc-studio-plugins", "view-pack");
    mkdirSync(path.join(vproject, "text"), { recursive: true });
    mkdirSync(pack, { recursive: true });
    const LONG = ["長い文の 1 行目", "2 行目", "3 行目", "4 行目", "5 行目", "6 行目"].join("\n");
    writeFileSync(
      path.join(vproject, "text", "a.csv"),
      `ID,JP,EN\nV_SHORT,<ruby=けってい>決定</ruby>,OK\nV_LONG,"${LONG}",Long\nV_GOLD,<ruby=かね>金</ruby>：{gold},\n`,
    );
    writeFileSync(path.join(pack, "plugin.json"), JSON.stringify({ name: "view-pack", version: "1.0.0", apiVersion: 1, main: "index.mjs" }));
    writeFileSync(
      path.join(pack, "index.mjs"),
      `const plain = (text) => String(text ?? "").replace(/<ruby=[^>]*>|<\\/ruby>/g, "");
export default {
  columns: [{ id: "view.plain", kind: "computed", scope: "language", label: "ルビなし", compute: ({ text }) => ({ value: plain(text) }) }],
  renderers: [{ id: "view.ruby", module: "ruby.js" }, { id: "view.card", module: "card.js" }],
  progress: [{
    id: "view.progress",
    unit: "文字",
    // 原文のルビなしの文字数で数える。訳文のある行を、済みとする。
    calculate(ctx) {
      const out = {};
      for (const l of ctx.languages) {
        if (l.basedOn === undefined) continue;
        let complete = 0;
        let total = 0;
        for (const r of ctx.rows) {
          const n = Array.from(String(r.row.get("plain", l.basedOn) ?? "")).length;
          total += n;
          if ((r.row.text(l.id) ?? "") !== "") complete += n;
        }
        out[l.id] = { complete, total };
      }
      return out;
    },
  }],
};
`,
    );
    writeFileSync(
      path.join(pack, "ruby.js"),
      `// <ruby=よみ>漢字</ruby> を、実際のルビにして出す。値（本文）は変えない。
export default {
  render(el, ctx) {
    el.replaceChildren();
    const text = String(ctx.value ?? "");
    let pos = 0;
    for (const m of text.matchAll(/<ruby=([^>]*)>(.*?)<\\/ruby>/gs)) {
      if (m.index > pos) el.append(text.slice(pos, m.index));
      const ruby = document.createElement("ruby");
      const rt = document.createElement("rt");
      rt.textContent = m[1];
      ruby.append(m[2], rt);
      el.append(ruby);
      pos = m.index + m[0].length;
    }
    if (pos < text.length) el.append(text.slice(pos));
  },
};
`,
    );
    writeFileSync(
      path.join(pack, "card.js"),
      `export default {
  render(el, ctx) {
    el.textContent = "[" + ctx.surface + "] " + String(ctx.value) + " / 原文: " + String(ctx.row ? ctx.row.get("text", "ja") : "なし");
  },
};
`,
    );
    writeFileSync(
      path.join(vproject, "loc-studio.project.json"),
      JSON.stringify(
        {
          name: "View",
          languages: [
            { id: "ja", label: "日本語", pinned: true },
            { id: "en", label: "英語", basedOn: "ja", basedOnColumn: "plain" },
          ],
          tree: { use: "builtin.globTree", options: { include: ["text/*.csv"] } },
          formats: [{ use: "builtin.csv", match: "**/*.csv", options: { key: "ID", text: { ja: "JP", en: "EN" } } }],
          syntaxes: ["builtin.braces", "builtin.tags"],
          columns: [
            { use: "builtin.key", id: "key" },
            { use: "builtin.text", id: "text", renderer: "view.ruby" },
            { use: "view.plain", id: "plain" },
            { use: "view.plain", id: "plainText", label: "値だけ", open: "text", languages: ["ja"] },
            { use: "view.plain", id: "plainCard", label: "独自", open: { renderer: "view.card" }, languages: ["ja"] },
          ],
          grid: { progress: "view.progress" },
        },
        null,
        2,
      ),
    );
    const vport = await freePort();
    const vbase = `http://127.0.0.1:${vport}`;
    const venv = { ...process.env, NODE_ENV: "production", PORT: String(vport), LOC_STUDIO_MODE: "local", LOC_STUDIO_LOCAL_TOKEN: TOKEN, LOC_STUDIO_PROJECT: vproject, LOC_STUDIO_USER_DATA_DIR: path.join(tmp, "view-user") };
    viewServer = spawn(process.execPath, [launcher], { env: venv, stdio: ["ignore", "pipe", "pipe"] });
    viewServer.stdout.on("data", (d) => (serverLog += d));
    viewServer.stderr.on("data", (d) => (serverLog += d));
    for (let i = 0; ; i++) {
      try {
        await fetch(vbase);
        break;
      } catch {
        if (i > 100) throw new Error(`表示の確認用のサーバーが起動しませんでした:\n${serverLog.slice(-500)}`);
        await sleep(300);
      }
    }
    await send("Page.navigate", { url: `${vbase}/?token=${TOKEN}` }, sessionId);
    await until("document.readyState === 'complete'", "ページの読み込み");
    await evaluate(HELPERS);
    await until(
      `(async () => {
        const b = __t.button(/^(信頼して開く|信頼して読み込む)$/);
        if (b) {
          if (!b.disabled) b.click();
          return false;
        }
        if (!document.querySelector('[data-row="0"] .k-key')) return false;
        const info = await fetch("/api/rpc/info", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ params: {} }) }).then((r) => r.json());
        return info.result?.restricted !== true && info.result?.untrustedPlugins === 0;
      })()`,
      "信頼の確認を済ませて、表が出る",
      60_000,
    );
    await until(`__t.keys().join(",") === "V_SHORT,V_LONG,V_GOLD"`, "a.csv の行が出る");
    const viewWarnings = await evaluate(`fetch("/api/rpc/info", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ params: {} }) }).then((r) => r.json()).then((j) => j.result.warnings)`);
    check(viewWarnings.length === 0, "基にする列、列の open、本文の独自描画、進捗の計算を書いた設定を、警告なしで読み込む", viewWarnings);

    // ---- 行の高さ: 全行表示が既定。行ごとに、中身の高さになる。
    /** 行の位置と高さ（上端、下端、高さ）。 */
    const rowBoxes = `__t.all("[data-row]").map((r) => { const b = r.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), height: Math.round(b.height) }; })`;
    /** 行が重ならず、すきまなく並んでいるか。 */
    const stacked = (boxes) => boxes.every((b, i) => i === 0 || Math.abs(b.top - boxes[i - 1].bottom) <= 1);
    /** 本文のセルの中身が、切れているか（中身の高さが、見えている高さより大きい）。 */
    const clipped = (row) => `(() => { const c = __t.all('[data-row="${row}"] .k-text')[0]; return [c, ...c.querySelectorAll("*")].some((e) => e.scrollHeight > e.clientHeight + 1); })()`;
    await until(`__t.button(/^全行表示$/)?.getAttribute("aria-pressed") === "true"`, "全行表示が選ばれている");
    check(true, "はじめて開いたプロジェクトは、全行表示（行の高さを中身に合わせる）になっている");
    await until(`(() => { const b = ${rowBoxes}; return b.length === 3 && b[1].height > b[0].height * 3; })()`, "長い本文の行が、高くなる");
    let boxes = await evaluate(rowBoxes);
    check(boxes[1].height >= 6 * 20 && boxes[0].height < 60, "全行表示では、6 行の本文の行が 6 行分の高さになり、短い行は低いまま", boxes);
    check(stacked(boxes), "高さの違う行が、重ならずに並ぶ", boxes);
    check((await evaluate(clipped(1))) === false, "全行表示では、長い本文も切れずに、すべて見える");
    await shot("view-all-lines");

    // ---- 本文の独自描画: ルビのタグが、実際のルビになる。
    const rubyOf = (row) => `(() => { const c = __t.all('[data-row="${row}"] .k-text')[0]; return [...c.querySelectorAll("ruby")].map((r) => r.querySelector("rt").textContent + ":" + r.firstChild.textContent).join(","); })()`;
    await until(`${rubyOf(0)} === "けってい:決定"`, "本文のルビが、独自描画で出る");
    check((await evaluate(rubyOf(2))) === "かね:金", "本文の列の独自描画が、ルビのタグを実際のルビにして出す（ほかの文字は、そのまま並ぶ）", await evaluate(`__t.all('[data-row="2"] .k-text')[0].textContent`));
    check((await evaluate(`__t.all('[data-row="2"] .k-text')[1].textContent`)).includes("未翻訳"), "空の本文は、独自描画にせず、未翻訳と出す");

    // ---- 1 行表示にすると、そろえた高さになり、長い本文は切れる。行番号のダブルクリックで、その行だけを広げる。
    await click(`__t.button(/^1 行表示$/)`, "1 行表示");
    await until(`(() => { const b = ${rowBoxes}; return b.every((x) => x.height === b[0].height); })()`, "行の高さがそろう");
    boxes = await evaluate(rowBoxes);
    check(boxes[0].height === 32 && stacked(boxes), "1 行表示では、どの行も同じ高さ（1 行分）になる", boxes);
    check((await evaluate(clipped(1))) === true, "1 行表示では、長い本文は切れる");
    await evaluate(`document.querySelector('[data-row="1"] .g-gutter').dispatchEvent(new MouseEvent("dblclick", { bubbles: true })), true`);
    await until(`(() => { const b = ${rowBoxes}; return b[1].height > b[0].height * 3; })()`, "広げた行が、高くなる");
    // 待たずに読む。行の高さの表示を切り替えた直後に広げても、その場で測り直して、下の行の位置を合わせる
    // （大きさが変わったという通知だけに頼ると、切り替えと同じ描画の間に広げた行を、測り損ねる）。
    boxes = await evaluate(rowBoxes);
    check(boxes[0].height === 32 && boxes[2].height === 32 && stacked(boxes), "行番号のダブルクリックで、その行だけが中身の高さに広がり、下の行は、その分だけ下にずれる", boxes);
    check((await evaluate(clipped(1))) === false, "広げた行は、長い本文も切れずに見える");
    // 行を広げたまま、3 行表示に切り替える。広げた行の高さは変わらず、ほかの行の高さだけが変わる。
    await click(`__t.button(/^3 行表示$/)`, "3 行表示");
    await until(`(() => { const b = ${rowBoxes}; return b[0].height === 72 && b[2].height === 72; })()`, "ほかの行が、3 行分の高さになる");
    boxes = await evaluate(rowBoxes);
    check(boxes[1].height > 100 && stacked(boxes), "行を広げたまま、行の高さの表示を切り替えても、行が重ならずに並ぶ（広げた行は、広げたまま）", boxes);
    await click(`__t.button(/^1 行表示$/)`, "1 行表示");
    await until(`(() => { const b = ${rowBoxes}; return b[0].height === 32 && b[2].height === 32; })()`, "1 行表示に戻る");
    boxes = await evaluate(rowBoxes);
    check(boxes[1].height > 100 && stacked(boxes), "1 行表示に戻しても、行が重ならずに並ぶ", boxes);
    await evaluate(`document.querySelector('[data-row="1"] .g-gutter').dispatchEvent(new MouseEvent("dblclick", { bubbles: true })), true`);
    await until(`(() => { const b = ${rowBoxes}; return b.every((x) => x.height === 32); })()`, "広げた行が、元の高さに戻る");
    check(stacked(await evaluate(rowBoxes)), "もう一度のダブルクリックで、元の高さに戻る");
    // ページを開き直しても、選んだ行の高さ（1 行表示）を覚えている。そのあと、全行表示に戻す。
    await sleep(700);
    await send("Page.reload", {}, sessionId);
    await until("document.readyState === 'complete'", "ページの読み込み");
    await evaluate(HELPERS);
    await until(`__t.keys().join(",") === "V_SHORT,V_LONG,V_GOLD"`, "開き直して、行が出る");
    check((await evaluate(`__t.button(/^1 行表示$/).getAttribute("aria-pressed")`)) === "true", "選んだ行の高さは、ページを開き直しても覚えている");
    await click(`__t.button(/^全行表示$/)`, "全行表示");
    await until(`(() => { const b = ${rowBoxes}; return b[1].height > b[0].height * 3; })()`, "全行表示に戻る");

    // ---- 計算列のセルを開く: 見比べる画面。
    const computed = (row, n) => `__t.all('[data-row="${row}"] .k-computed')[${n}]`;
    const dbl = (finder) => evaluate(`${finder}.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })), true`);
    const viewValue = (re) => `__t.dialog(${re})?.querySelector("[data-view-value]")?.textContent`;
    // 日本語の列は、ルビなし、値だけ、独自の順。英語の列は、ルビなしだけ。
    check((await evaluate(`${computed(0, 0)}.textContent`)) === "決定", "計算列（ルビなし）のセルに、タグを除いた値が出る");
    await dbl(computed(0, 3));
    await until(`${viewValue("/^値を比較$/")} === "OK"`, "見比べる画面が開く");
    const viewDialog = await evaluate(`(() => {
      const d = __t.dialog(/^値を比較$/);
      return {
        base: d.querySelector("[data-base] .ref-label").textContent.replace(/\\s+/g, " ").trim(),
        baseText: d.querySelector("[data-base] .ref-text").textContent,
        own: d.querySelector("[data-own-text]").textContent,
        inputs: d.querySelectorAll("textarea, input").length,
      };
    })()`);
    check(
      viewDialog.base === "日本語 / ルビなし （基準列）" && viewDialog.baseText === "決定" && viewDialog.own === "英語 の本文OK" && viewDialog.inputs === 0,
      "計算列のセルのダブルクリックで、見比べる画面が開き、値、その言語の本文、基になる言語の値（基にする列の値）が並ぶ（編集欄はない）",
      viewDialog,
    );
    await shot("view-compare");
    await click(`__t.button(/^次の行$/, __t.dialog(/^値を比較$/))`, "次の行");
    await until(`${viewValue("/^値を比較$/")} === "Long"`, "次の行の値が出る");
    check(true, "見比べる画面の「次の行」で、次の行の値に移る");
    await click(`__t.button(/^閉じる Esc$/, __t.dialog(/^値を比較$/))`, "閉じる");
    await until(`!__t.dialog(/^値を比較$/)`, "見比べる画面が閉じる");

    // ---- 列の open: 値だけの画面と、独自描画の画面。
    await dbl(computed(0, 1));
    await until(`${viewValue("/^セルの値$/")} === "決定"`, "値だけの画面が開く");
    check((await evaluate(`!!__t.dialog(/^セルの値$/).querySelector('[aria-label="参照"]')`)) === false, '列の open が "text" なら、値だけの画面が開く（参照は並べない）');
    await click(`__t.button(/^閉じる Esc$/, __t.dialog(/^セルの値$/))`, "閉じる");
    await until(`!__t.dialog(/^セルの値$/)`, "値だけの画面が閉じる");
    await dbl(computed(0, 2));
    await until(`${viewValue("/^カスタム表示$/")} === "[dialog] 決定 / 原文: <ruby=けってい>決定</ruby>"`, "独自描画の画面が開く");
    check(true, "列の open が { renderer } なら、プラグインの独自描画が中身を描く画面が開く（画面であることと、同じ行の本文を受け取る）");
    await click(`__t.button(/^閉じる Esc$/, __t.dialog(/^カスタム表示$/))`, "閉じる");
    await until(`!__t.dialog(/^カスタム表示$/)`, "独自描画の画面が閉じる");

    // ---- 編集画面の参照欄: 基にする列（計算列）の値が、基の値として出る。変数のボタンも、その値から作る。
    await dbl(`__t.all('[data-row="2"] .k-text')[1]`);
    await until(`!!document.querySelector("#edit-textarea") && !!__t.button(/^\\{gold\\} を本文に挿入$/)`, "編集画面が開き、変数のボタンが出る");
    const editRefs = await evaluate(`(() => {
      const d = __t.dialog(/^本文の編集$/);
      return { label: d.querySelector("[data-base] .ref-label").textContent.replace(/\\s+/g, " ").trim(), text: d.querySelector("[data-base] .ref-text").textContent, tokens: [...d.querySelectorAll("[data-base] [data-token]")].map((e) => e.textContent).join(",") };
    })()`);
    check(
      editRefs.label === "日本語 / ルビなし （基準列）" && editRefs.text === "金：{gold}" && editRefs.tokens === "{gold}",
      "編集画面の参照欄に、基にする列（計算列）の値が、変数に色を付けて出る（ルビのタグの付いた本文ではなく）",
      editRefs,
    );
    await click(`__t.button(/^\\{gold\\} を本文に挿入$/)`, "変数のボタン");
    await until(`document.querySelector("#edit-textarea").value === "{gold}"`, "変数が本文に入る");
    check(true, "基にする列の値の変数を、ボタンで本文に入れられる");
    await evaluate(`document.querySelector("#edit-textarea").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true })), true`);
    await until(`!document.querySelector("#edit-textarea")`, "確定して、編集画面が閉じる");

    // ---- ツリーの進捗: プラグインの計算（原文のルビなしの文字数。訳文のある行が済み）。
    // 原文のルビなし: 決定（2）、長い文（改行を含む）、金：{gold}（8）。英語は、いま 3 行とも訳文がある。
    const plainLengths = [2, Array.from(LONG).length, 8];
    const totalPlain = plainLengths.reduce((a, b) => a + b, 0);
    const progressTitle = `__t.all(".tree-row.resource").find((b) => /a\\.csv/.test(b.textContent))?.querySelector(".tree-progress")?.title.split("\\n")[0]`;
    await until(`${progressTitle} === "合計 ${totalPlain} / ${totalPlain} 文字（100%）"`, "ツリーに、進捗の計算の結果が出る");
    check(true, "ツリーの進捗は、設定で選んだ進捗の計算（プラグイン）の結果を、計算の単位で出す。未保存の本文も数える");
    const viewErrors = await evaluate(`__t.toasts().filter((t) => /できませんでした|失敗/.test(t))`);
    check(viewErrors.length === 0, "操作の途中で、失敗の通知は出ていない", viewErrors);
  }

  console.log("== サンプルプロジェクト label-json（独自の JSON と言語コード、単語帳、逆翻訳、レビュー） ==");
  {
    // sample_projects/label-json を写して開く。逆翻訳の接続先だけを、サンプルに入っている「逆翻訳のまね」のサーバーにする。
    // 言語の ID は、プロジェクト独自のコード（Japanese、Korean、British、English、Spanish、Chinese、Taiwanese）。
    const jproject = path.join(tmp, "label-json");
    cpSync(path.join(repoRoot, "sample_projects", "label-json"), jproject, { recursive: true });
    const mockPort = await freePort();
    const jrequests = [];
    const jjudges = [];
    /** 模擬 LLM が受けた要求ごとの、モデルと推論の強さ（PARAMS の行）。 */
    const jparams = [];
    labelMock = spawn(process.execPath, [path.join(jproject, "mock-llm", "server.mjs"), "--port", String(mockPort)], { stdio: ["ignore", "pipe", "pipe"] });
    let mockOut = "";
    labelMock.stdout.on("data", (d) => {
      mockOut += d;
      for (;;) {
        const nl = mockOut.indexOf("\n");
        if (nl < 0) break;
        const line = mockOut.slice(0, nl);
        mockOut = mockOut.slice(nl + 1);
        if (line.startsWith("REQUEST ")) jrequests.push(JSON.parse(line.slice("REQUEST ".length)));
        if (line.startsWith("JUDGE ")) jjudges.push(JSON.parse(line.slice("JUDGE ".length)));
        if (line.startsWith("PARAMS ")) jparams.push(JSON.parse(line.slice("PARAMS ".length)));
      }
    });
    {
      const file = path.join(jproject, "loc-studio.project.json");
      const config = JSON.parse(readFileSync(file, "utf8"));
      config.generators.backJa.options.endpoint = `http://127.0.0.1:${mockPort}/v1`;
      config.generators.judge.options.endpoint = `http://127.0.0.1:${mockPort}/v1`;
      // サンプルは信頼の確認をしない設定（trust: "always"）。ここでは外して、確認してから開く流れを通す
      // （ツリーをプラグインが出すプロジェクトで、信頼したあとに最初のリソースが開くこと）。確認しない設定は、この節の最後で確かめる。
      delete config.trust;
      writeFileSync(file, JSON.stringify(config, null, 2));
    }
    const CH1_FILE = path.join(jproject, "texts", "scenario", "chapter01.json");
    const jport = await freePort();
    const jbase = `http://127.0.0.1:${jport}`;
    const jenv = { ...process.env, NODE_ENV: "production", PORT: String(jport), LOC_STUDIO_MODE: "local", LOC_STUDIO_LOCAL_TOKEN: TOKEN, LOC_STUDIO_PROJECT: jproject, LOC_STUDIO_USER_DATA_DIR: path.join(tmp, "label-json-user") };
    labelServer = spawn(process.execPath, [launcher], { env: jenv, stdio: ["ignore", "pipe", "pipe"] });
    labelServer.stdout.on("data", (d) => (serverLog += d));
    labelServer.stderr.on("data", (d) => (serverLog += d));
    for (let i = 0; ; i++) {
      try {
        await fetch(jbase);
        break;
      } catch {
        if (i > 100) throw new Error(`label-json の確認用のサーバーが起動しませんでした:\n${serverLog.slice(-500)}`);
        await sleep(300);
      }
    }
    await send("Page.navigate", { url: `${jbase}/?token=${TOKEN}` }, sessionId);
    await until("document.readyState === 'complete'", "ページの読み込み");
    await evaluate(HELPERS);
    await until(
      `(async () => {
        const b = __t.button(/^(信頼して開く|信頼して読み込む)$/);
        if (b) {
          if (!b.disabled) b.click();
          return false;
        }
        if (!document.querySelector('[data-row="0"] .k-key')) return false;
        const info = await fetch("/api/rpc/info", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ params: {} }) }).then((r) => r.json());
        return info.result?.restricted !== true && info.result?.untrustedPlugins === 0;
      })()`,
      "信頼の確認を済ませて、表が出る",
      60_000,
    );
    check((await evaluate(`__t.toasts().filter((t) => t.includes("ツリーの読み込み")).length`)) === 0, "プラグインを信頼する前の、ツリーの読み込みの失敗は、通知に出ない（信頼の確認の窓が出ている）", await evaluate(`__t.toasts()`));
    check(true, "ツリーをプラグインが出すプロジェクトでも、設定とプラグインを信頼すると、最初のリソースが開いて、表が出る");
    const jinfo = await evaluate(
      `fetch("/api/rpc/info", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ params: {} }) }).then((r) => r.json()).then((j) => ({ warnings: j.result.warnings, errors: j.result.pluginErrors, languages: j.result.languages.map((l) => l.id) }))`,
    );
    check(jinfo.warnings.length === 0 && jinfo.errors.length === 0, "サンプルプロジェクト label-json を、プラグインと設定を信頼して、警告なしで開ける", jinfo);
    check(
      JSON.stringify(jinfo.languages) === JSON.stringify(["Japanese", "Korean", "British", "English", "Spanish", "Chinese", "Taiwanese"]),
      "言語の ID は、プロジェクト独自のコード（Japanese、Korean、British、English、Spanish、Chinese、Taiwanese）",
      jinfo.languages,
    );

    // ---- ツリー: フォルダの階層のまま並ぶ。名前の条件に合わないフォルダとファイルは出ない。単語帳のファイルに印が付く。
    const treeNames = `__t.all(".tree-row").map((b) => b.querySelector(".tree-name").textContent + (b.querySelector(".tree-glossary") ? "（用語集）" : ""))`;
    await until(`${treeNames}.length === 7`, "ツリーが出る");
    check(
      JSON.stringify(await evaluate(treeNames)) === JSON.stringify(["glossary", "terms.json（用語集）", "scenario", "chapter01.json", "chapter02.json", "ui", "menu.json"]),
      "ツリーに、フォルダの階層のまま JSON が並ぶ。プラグインの設定で除いたフォルダ（_draft、debug）とファイル（*.backup.json）は出ず、単語帳のファイルに印が付く",
      await evaluate(treeNames),
    );
    await click(`__t.all(".tree-row.resource").find((b) => /chapter01\\.json/.test(b.textContent))`, "ツリーの chapter01.json");
    await until(`__t.keys().join(",") === "GREETING_MORNING,SHOP_WELCOME,POTION_DESC"`, "1 つのファイルの 3 つのラベルが、行として出る");
    check(true, "1 つの JSON ファイルの複数のラベルが、行として並ぶ");
    // 全行表示（既定）の行は、高さが中身で決まる。どのセルも、行の高さいっぱいに広がること
    // （背の低いセルのままだと、固定した列の空のセルの下に、横にスクロールした列が透けて見える）。
    const shortCells = await evaluate(
      `__t.all(".g-row").flatMap((r) => [...r.querySelectorAll(".g-cell")].filter((c) => c.offsetHeight !== r.clientHeight).map((c) => "row " + r.dataset.row + " col " + c.dataset.col + ": " + c.offsetHeight + " / " + r.clientHeight))`,
    );
    const rowHeights = await evaluate(`__t.all(".g-row").map((r) => r.clientHeight)`);
    check(
      shortCells.length === 0 && rowHeights.length === 3 && new Set(rowHeights).size > 1,
      "全行表示の行（高さが行ごとに違う）で、どのセルも、行の高さいっぱいに広がる",
      { shortCells, rowHeights },
    );
    const groupLabels = await evaluate(`__t.all(".g-group-label").map((e) => e.textContent.trim())`);
    check(
      JSON.stringify(groupLabels.slice(0, 5)) === JSON.stringify(["共通", "日本語Japanese", "韓国語Korean", "イギリス英語British", "英語English"]),
      "表の言語の見出しに、表示名と、独自の言語コードが並ぶ",
      groupLabels,
    );

    // 列の位置（設定の言語の順）: 0 ラベル / 日本語: 1 本文、2 ステータス、3 更新日時 /
    // 韓国語: 4 本文、5 ステータス、6 更新日時、7 逆翻訳、8 LLM の判定 / イギリス英語: 9〜13 /
    // 英語: 14 本文、15 ステータス、16 更新日時、17 逆翻訳、18 LLM の判定 / スペイン語、中国語、台湾華語が続く。
    // 横にスクロールする側の列は、見えている分しか描かないので、見る言語に合わせて横にスクロールする。
    const COL = { Japanese: { text: 1, status: 2 }, Korean: { text: 4, status: 5, back: 7, judge: 8 }, English: { text: 14, status: 15, back: 17, judge: 18 }, Chinese: { text: 24, status: 25, back: 27, judge: 28 } };
    const cellAt = (row, col) => `document.querySelector('[data-row="${row}"] [data-col="${col}"]')`;
    /** その言語の列が見えるところまで、横にスクロールする（言語の見出しの位置から決める）。 */
    const show = async (language) => {
      await evaluate(`(() => {
        const scroll = document.querySelector(".grid-scroll");
        scroll.scrollLeft = 0;
        const head = __t.all(".g-group").find((g) => g.querySelector(".g-group-id")?.textContent === ${JSON.stringify(language)});
        if (head) scroll.scrollLeft = Math.max(0, head.offsetLeft - 20);
        return true;
      })()`);
      await until(`!!${cellAt(0, COL[language].text)}`, `${language} の列が見える`);
    };
    const markup = (row, col, kind) => `[...${cellAt(row, col)}.querySelectorAll('[data-markup="${kind}"]')].map((e) => e.textContent)`;

    // ---- 本文の独自描画: ルビは実際のルビ、タグは色つきの札、単語帳の単語は下線つき。
    await show("Japanese");
    await until(`${markup(1, COL.Japanese.text, "ruby")}.length === 2`, "日本語の本文に、ルビが出る");
    const jaCell = await evaluate(`(() => {
      const c = ${cellAt(1, COL.Japanese.text)};
      return {
        ruby: [...c.querySelectorAll("ruby")].map((r) => r.querySelector("rt").textContent + ":" + [...r.childNodes].filter((n) => n.nodeName !== "RT").map((n) => n.textContent).join("")),
        tags: [...c.querySelectorAll('[data-markup="tag"]')].map((e) => e.textContent),
        terms: [...c.querySelectorAll('[data-markup="term"]')].map((e) => e.textContent),
        tagColor: getComputedStyle(c.querySelector('[data-markup="tag"]')).color,
        textColor: getComputedStyle(c).color,
        termLine: getComputedStyle(c.querySelector('[data-markup="term"]')).textDecorationLine,
      };
    })()`);
    check(JSON.stringify(jaCell.ruby) === JSON.stringify(["おうと:王都", "どうぐや:道具屋"]), "本文のルビ（{親文字|読み}）が、実際のルビとして出る", jaCell.ruby);
    check(
      JSON.stringify(jaCell.tags) === JSON.stringify(["<color=yellow>", "</color>", "<wait=0.5>"]) && jaCell.tagColor !== jaCell.textColor,
      "本文のタグが、ほかの文字と違う色の札で出る（シンタックスハイライト）",
      jaCell,
    );
    check(JSON.stringify(jaCell.terms) === JSON.stringify(["王都"]) && jaCell.termLine.includes("underline"), "単語帳の単語（ルビの親文字の中でも）が、下線つきで出る", jaCell);
    await shot("label-json-grid");
    await show("English");
    await until(`${markup(1, COL.English.text, "term")}.length === 1`, "英語の本文に、単語の印が付く");
    // 横にスクロールした状態で、固定した列（日本語）のセルの下の端に見えているのは、そのセル自身（うしろの列が透けない）。
    const seeThrough = await evaluate(`(() => {
      const scroll = document.querySelector(".grid-scroll");
      const frozen = __t.all(".g-row .g-cell.frozen");
      const through = frozen
        .map((c) => {
          const cr = c.getBoundingClientRect();
          const rr = c.closest(".g-row").getBoundingClientRect();
          const top = document.elementFromPoint(cr.left + cr.width / 2, rr.bottom - 3);
          const cell = top?.closest(".g-cell");
          return cell === c ? null : "row " + c.closest(".g-row").dataset.row + " col " + c.dataset.col + " の下に col " + (cell?.dataset.col ?? top?.className);
        })
        .filter(Boolean);
      return { scrolled: scroll.scrollLeft, frozen: frozen.length, through };
    })()`);
    check(
      seeThrough.scrolled > 0 && seeThrough.frozen === 12 && seeThrough.through.length === 0,
      "横にスクロールしても、固定した列のセルの下に、うしろの列のセルが透けて見えない",
      seeThrough,
    );
    check(
      JSON.stringify(await evaluate(markup(1, COL.English.text, "term"))) === JSON.stringify(["Royal Capital"]) && JSON.stringify(await evaluate(markup(2, COL.English.text, "term"))) === JSON.stringify(["Potion"]),
      "英語（言語コード English）の本文では、単語帳の English の表記が、単語として出る",
      [await evaluate(markup(1, COL.English.text, "term")), await evaluate(markup(2, COL.English.text, "term"))],
    );

    // ---- 検証: タグの数が、基の言語と違うセルに印が付く（ルビの数は見ない）。
    const issueMark = (row, col) => `${cellAt(row, col)}.querySelector(".mark-error")`;
    const tipNow = `(() => { const t = document.querySelector('[role="tooltip"]'); if (!t) return null; const r = t.getBoundingClientRect(); return { text: [...t.querySelectorAll("li")].map((li) => li.textContent).join("\\n") || t.textContent, inside: r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight, visible: getComputedStyle(t).visibility }; })()`;
    check((await evaluate(`!!${issueMark(2, COL.English.text)}`)) === true, "タグの数が基の言語と違う訳文に、検証の印が付く");
    check((await evaluate(`!!${issueMark(0, COL.English.text)}`)) === false, "ルビの数だけが違う訳文（日本語にだけルビがある）には、印が付かない");
    // 印に、本物のマウスのカーソルを合わせる。ブラウザの title（出るまでに時間がかかる）ではなく、合わせたその場で説明が出る。
    {
      const at = await evaluate(`(() => { const r = ${issueMark(2, COL.English.text)}.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      check((await evaluate(tipNow)) === null && (await evaluate(`${issueMark(2, COL.English.text)}.hasAttribute("title")`)) === false, "検証の印に、ブラウザの title（出るまでに時間のかかる説明）を付けていない");
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y }, sessionId);
      // 次の描画までに出ていること（待ち時間がないこと）を確かめる。
      const shown = await evaluate(`new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(${tipNow}))))`);
      check(
        // 英語の POTION_DESC は、開くタグと閉じるタグの 2 件の指摘がある。
        shown?.text === "[エラー] タグ <b> の数が日本語の本文と一致しません（日本語 1 個、この本文 0 個）。\n[エラー] タグ </b> の数が日本語の本文と一致しません（日本語 1 個、この本文 0 個）。" && shown.inside === true && shown.visible === "visible",
        "検証の印にカーソルを合わせると、待たずに、そのセルの指摘の全件の説明が出る（窓の中に収まる）",
        shown,
      );
      await shot("label-json-issue-tip");
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 }, sessionId);
      await until(`!document.querySelector('[role="tooltip"]')`, "カーソルを離すと、説明が消える");
      check(true, "カーソルを離すと、説明が消える");
    }
    // 検証の結果を、列で出す（既定は、セルの印）。
    {
      // その行の、描かれている検証の列のセルごとの、指摘の文（1 件ずつ）。
      const issueCells = (row) => `[...document.querySelectorAll('[data-row="${row}"] .k-issues')].map((c) => [...c.querySelectorAll("li")].map((li) => li.textContent))`;
      const headerLabels = `[...document.querySelectorAll(".g-hcell .g-hlabel")].map((h) => h.textContent)`;
      const pressed = (re) => `__t.button(${re}).getAttribute("aria-pressed")`;
      check((await evaluate(pressed("/^検証結果をアイコンで表示$/"))) === "true" && !(await evaluate(headerLabels)).includes("検証"), "検証の結果は、初めは、セルの印で出す（検証の列はない）");
      await click(`__t.button(/^検証結果を列で表示$/)`, "検証結果を列で表示");
      await until(`${headerLabels}.includes("検証")`, "検証の列が出る");
      await show("English");
      await until(`${issueCells(2)}.some((list) => list.includes("[エラー] タグ <b> の数が日本語の本文と一致しません（日本語 1 個、この本文 0 個）。"))`, "検証の列に、指摘の文が出る");
      const englishHeaders = await evaluate(`(() => {
        const group = __t.all(".g-group").find((g) => g.querySelector(".g-group-id")?.textContent === "English").getBoundingClientRect();
        return [...document.querySelectorAll(".g-hcell")].filter((h) => { const r = h.getBoundingClientRect(); return r.left >= group.left - 1 && r.right <= group.right + 1; }).map((h) => h.querySelector(".g-hlabel").textContent);
      })()`);
      // 横にスクロールする側の列は、見えている分しか描かない。英語の先頭の 2 列（本文と、そのすぐ右）を確かめる。
      check(JSON.stringify(englishHeaders.slice(0, 2)) === JSON.stringify(["本文", "検証"]), "「列」にすると、言語ごとに、本文のすぐ右に「検証」の列が出る", englishHeaders);
      check(
        (await evaluate(issueCells(2))).some((list) => JSON.stringify(list) === JSON.stringify(["[エラー] タグ <b> の数が日本語の本文と一致しません（日本語 1 個、この本文 0 個）。", "[エラー] タグ </b> の数が日本語の本文と一致しません（日本語 1 個、この本文 0 個）。"])) &&
          (await evaluate(`!!document.querySelector('[data-row="2"] .mark-error')`)) === true,
        "検証の列に、その言語の指摘が、1 件ずつ文で出る（セルの印も残る）",
        await evaluate(issueCells(2)),
      );
      await until(
        `fetch("/api/rpc/uiState", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ params: {} }) }).then((r) => r.json()).then((j) => j.result?.state?.issueDisplay === "column")`,
        "検証の結果の出し方が、画面の状態に保存される",
      );
      check(true, "選んだ出し方（列）は、画面の状態として保存される");
      await shot("label-json-issue-column");
      await click(`__t.button(/^検証結果をアイコンで表示$/)`, "検証結果をアイコンで表示");
      await until(`!${headerLabels}.includes("検証") && document.querySelectorAll(".k-issues").length === 0`, "検証の列がなくなる");
      check(true, "「印」に戻すと、検証の列がなくなる");
      await show("English");
    }

    // ---- 1 日 1 回の「全逆翻訳」: 一括アクションの「表示中のすべての言語」で、プロジェクト全体の、レビュー待ちの訳文だけを逆翻訳する。
    const menuItems3 = `__t.all('[role="menu"] [role="menuitem"]').map((b) => b.textContent.trim())`;
    const generateAllVisible = async (name) => {
      await click(`__t.button(/^一括アクション ▾$/)`, "一括アクション");
      await until(`${menuItems3}.length > 0`, "一括アクションのメニュー");
      await click(`__t.all('[role="menu"] [role="menuitem"]').find((b) => b.textContent.trim() === ${JSON.stringify(`${name} を生成（表示中のすべての言語）`)})`, `${name} を生成（表示中のすべての言語）`);
      const dialog = `__t.dialog(new RegExp(${JSON.stringify(`^一括アクション: ${name} を生成`)}))`;
      await until(`!!${dialog}`, "確かめる窓");
      await click(`__t.all('input[type="radio"]', ${dialog})[1]`, "プロジェクト全体");
      await until(`${dialog}.textContent.includes("プロジェクト全体のすべての 10 行（4 リソース）に対して実行します。")`, "プロジェクト全体の行数を数える");
      await click(`__t.button(/^10 行に実行$/, ${dialog})`, "10 行に実行");
      await until(`${dialog}.textContent.includes("完了しました。")`, "一括の生成が終わる", 60_000);
      const status = await evaluate(`${dialog}.querySelector('[role="status"]').textContent`);
      await click(`__t.all("button", ${dialog}).filter((b) => __t.name(b) === "閉じる").at(-1)`, "閉じる");
      await until(`!${dialog}`, "確かめる窓が閉じる");
      return status;
    };
    const backTranslateAll = () => generateAllVisible("逆翻訳");
    await click(`__t.button(/^一括アクション ▾$/)`, "一括アクション");
    await until(`${menuItems3}.length > 0`, "一括アクションのメニュー");
    check(
      JSON.stringify(await evaluate(menuItems3)) ===
        JSON.stringify(
          ["逆翻訳", "LLM の判定"].flatMap((name) => ["表示中のすべての言語", "韓国語", "イギリス英語", "英語", "スペイン語", "中国語", "台湾華語"].map((l) => `${name} を生成（${l}）`)),
        ),
      "一括アクションのメニューに、逆翻訳と、LLM の判定の生成が、「表示中のすべての言語」と、言語ごとに並ぶ",
      await evaluate(menuItems3),
    );
    await evaluate(`document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })), true`);
    const allStatus = await backTranslateAll();
    check(allStatus.includes("対象セル 6 / キャッシュ済み（スキップ） 0 / 生成 6 / エラー 0 件"), "1 回の操作で、6 つの言語をまとめて、レビュー待ちの 6 件だけを逆翻訳する（承認済みと未翻訳は、対象にしない）", allStatus);
    check(
      JSON.stringify([...jrequests].sort()) ===
        JSON.stringify(
          [
            "<b>포션</b>은 체력을 <color=green>50</color> 회복한다.",
            "<icon=bag>Items",
            "A Potion restores <color=green>50</color> HP.",
            "Welcome to the item shop of the <color=yellow>Royal Capital</color>.<wait=0.5>What are you looking for?",
            "소지품",
            "좋은 아침이다, 용사여.",
          ].sort(),
        ),
      "LLM に送ったのは、レビュー待ちの訳文（韓国語 3 件、英語 3 件）だけ",
      jrequests,
    );
    const againStatus = await backTranslateAll();
    check(againStatus.includes("対象セル 6 / キャッシュ済み（スキップ） 6 / 生成 0 / エラー 0 件") && jrequests.length === 6, "もう一度押しても、逆翻訳の済んだ訳文は送らない", againStatus);
    await show("Korean");
    await until(`${cellAt(0, COL.Korean.back)}.textContent.includes("（逆翻訳のまね）좋은 아침이다, 용사여.")`, "逆翻訳の結果が、列に出る");
    check((await evaluate(`${cellAt(0, COL.Korean.back)}.querySelector(".gen-badge").textContent.trim()`)) === "最新", "逆翻訳の結果が、韓国語（Korean）の「逆翻訳」の列に出る");
    await shot("label-json-back-translated");

    // ---- LLM の判定: 一括アクションで、レビュー待ちの訳文を、原文（日本語）と比べさせる。
    const judgeStatus = await generateAllVisible("LLM の判定");
    check(judgeStatus.includes("対象セル 6 / キャッシュ済み（スキップ） 0 / 生成 6 / エラー 0 件") && jjudges.length === 6, "LLM の判定も、1 回の操作で、レビュー待ちの 6 件だけを送る", { judgeStatus, sent: jjudges.length });
    check(
      jjudges.includes("原文（日本語）:\nおはよう、{勇者|ゆうしゃ}よ。\n\n訳文（韓国語）:\n좋은 아침이다, 용사여."),
      "判定には、原文（日本語）と訳文を、言語の名前を付けて送る",
      jjudges,
    );

    // ---- レビュー: 逆翻訳か判定のセルを開くと、翻訳元（日本語）、逆翻訳の結果、逆翻訳した文章が横に並び、その下に LLM の判定が出る。
    const cardsDialog = `__t.dialog(/^値を並べて表示$/)`;
    const readCards = () =>
      evaluate(`(() => {
        const d = ${cardsDialog};
        return [...d.querySelectorAll(".view-card-row")].map((row) =>
          [...row.querySelectorAll(".view-card")].map((c) => {
            const r = c.getBoundingClientRect();
            return {
              title: c.querySelector(".view-card-title").textContent,
              value: c.querySelector("[data-card-value]").textContent,
              comment: c.querySelector("[data-card-comment]")?.textContent ?? null,
              issues: [...c.querySelectorAll(".issue-msg")].map((i) => i.textContent),
              ruby: c.querySelectorAll("ruby").length,
              tags: [...c.querySelectorAll('[data-markup="tag"]')].map((e) => e.textContent),
              terms: [...c.querySelectorAll('[data-markup="term"]')].map((e) => e.textContent),
              left: Math.round(r.left),
              top: Math.round(r.top),
              width: Math.round(r.width),
            };
          }),
        );
      })()`);
    const closeCards = async () => {
      await click(`__t.all("button", ${cardsDialog}).find((b) => __t.name(b) === "閉じる")`, "カードの画面を閉じる");
      await until(`!${cardsDialog}`, "カードの画面が閉じる");
    };
    // 判定が NG の訳文（英語の POTION_DESC。タグが足りない）: 判定のセルから開く。
    await show("English");
    await until(`${cellAt(2, COL.English.judge)}.textContent.includes("NG")`, "判定の結果が、列に出る");
    await evaluate(`${cellAt(2, COL.English.judge)}.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })), true`);
    await until(`${cardsDialog}?.querySelectorAll(".view-card").length === 4 && ${cardsDialog}.querySelectorAll('[data-markup="tag"]').length > 0`, "カードを並べた画面が開く");
    const ng = await readCards();
    check(
      JSON.stringify(ng.map((row) => row.map((c) => c.title))) === JSON.stringify([["翻訳元（日本語）", "逆翻訳の結果最新", "逆翻訳した文章（英語）"], ["LLM の判定最新"]]),
      "判定のセルを開くと、上の段に、翻訳元（日本語）、逆翻訳の結果、逆翻訳した文章のカードが並び、下の段に、LLM の判定のカードが出る",
      ng.map((row) => row.map((c) => c.title)),
    );
    check(
      ng[1][0].value === "NG" && ng[1][0].comment === "（判定のまね）タグの数が、原文と違います（原文 4 個、訳文 2 個）。",
      "LLM の判定のカードに、判定（NG）と、LLM の返した理由が出る",
      ng[1][0],
    );
    check(
      JSON.stringify(ng[0][2].issues) === JSON.stringify(["エラータグ <b> の数が日本語の本文と一致しません（日本語 1 個、この本文 0 個）。", "エラータグ </b> の数が日本語の本文と一致しません（日本語 1 個、この本文 0 個）。"]) &&
        ng[0][0].issues.length === 0 &&
        ng[0][1].issues.length === 0,
      "逆翻訳した文章のカードに、その本文の検証の指摘が出る（ほかのカードには出ない）",
      ng[0].map((c) => c.issues),
    );
    check(
      ng[0][0].ruby === 1 && JSON.stringify(ng[0][0].tags) === JSON.stringify(["<b>", "</b>", "<color=green>", "</color>"]) && JSON.stringify(ng[0][0].terms) === JSON.stringify(["ポーション"]) && JSON.stringify(ng[0][2].terms) === JSON.stringify(["Potion"]),
      "本文のカードは、本文の列の独自描画が描く（ルビは実際のルビ、タグは色つき、単語帳の単語は、その言語の表記に下線）",
      ng[0].map((c) => ({ ruby: c.ruby, tags: c.tags, terms: c.terms })),
    );
    check(
      ng[0][0].top === ng[0][1].top && ng[0][1].top === ng[0][2].top && ng[0][0].left < ng[0][1].left && ng[0][1].left < ng[0][2].left && Math.abs(ng[0][0].width - ng[0][2].width) <= 1 && ng[1][0].top > ng[0][0].top,
      "上の段の 3 枚は、同じ高さの位置に、同じ幅で横に並び、判定のカードは、その下に出る",
      ng.map((row) => row.map((c) => [c.left, c.top, c.width])),
    );
    await shot("label-json-review-ng");
    await closeCards();
    // 判定が OK の訳文（韓国語の GREETING_MORNING）: 逆翻訳のセルから開く。
    await show("Korean");
    await evaluate(`${cellAt(0, COL.Korean.back)}.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })), true`);
    await until(`${cardsDialog}?.querySelectorAll(".view-card").length === 4 && !!${cardsDialog}.querySelector("ruby")`, "カードを並べた画面が開く");
    const ok = await readCards();
    check(
      JSON.stringify(ok.map((row) => row.map((c) => `${c.title}=${c.value}`))) ===
        JSON.stringify([["翻訳元（日本語）=おはよう、勇者ゆうしゃよ。", "逆翻訳の結果最新=（逆翻訳のまね）좋은 아침이다, 용사여.", "逆翻訳した文章（韓国語）=좋은 아침이다, 용사여."], ["LLM の判定最新=OK"]]) &&
        ok[1][0].comment === "（判定のまね）タグの数は、原文と同じです。意味は見ていません。" &&
        ok[0][2].issues.length === 0 &&
        JSON.stringify(ok[0][2].terms) === JSON.stringify(["용사"]),
      "逆翻訳のセルを開くと、同じ並びで、翻訳元（日本語）、逆翻訳の結果、逆翻訳した文章（韓国語）と、LLM の判定（OK と理由）が出る",
      ok,
    );
    await shot("label-json-review");
    // 「本文を編集」で編集画面に移り、参照（英語、日本語、逆翻訳、判定）を見ながら、ステータスを承認にする。
    await click(`__t.button(/^本文を編集$/, ${cardsDialog})`, "本文を編集");
    await until(
      `!!document.querySelector("#edit-textarea") && __t.all('[role="dialog"] [aria-label="参照"] .ref-text').length >= 4 && !__t.all('[role="dialog"] [aria-label="参照"] .ref-text').some((e) => e.textContent.includes("読み込み中"))`,
      "編集画面が開き、参照が並ぶ",
    );
    const editRefs2 = await evaluate(
      `__t.all('[role="dialog"] [aria-label="参照"] .ref-block').filter((b) => b.querySelector(".ref-text")).map((b) => b.querySelector(".ref-label").textContent.replace(/\\s+/g, " ").trim() + " = " + b.querySelector(".ref-text").textContent)`,
    );
    check(
      JSON.stringify(editRefs2.slice(0, 3)) === JSON.stringify(["英語 （基準言語） = Good morning, hero.", "日本語 = おはよう、{勇者|ゆうしゃ}よ。", "逆翻訳 最新 = （逆翻訳のまね）좋은 아침이다, 용사여."]) &&
        editRefs2.length === 4 &&
        editRefs2[3].startsWith("LLM の判定 最新 = OK"),
      "編集画面の参照欄に、基の言語（英語）の本文、日本語の本文、逆翻訳の結果、LLM の判定が並ぶ",
      editRefs2,
    );
    await until(`__t.all('[role="dialog"] [aria-label="参照"] .term-item').length === 1`, "「原文の用語」が出る");
    const termList = await evaluate(`__t.all('[role="dialog"] [aria-label="参照"] .term-item').map((li) => li.textContent.replace(/\\s+/g, ""))`);
    check(JSON.stringify(termList) === JSON.stringify(["hero→용사"]), "編集画面の「原文の用語」に、基の本文（英語）に出てくる単語と、韓国語の訳語が並ぶ", termList);
    const editTokensOf = `[...__t.dialog(/^本文の編集$/).querySelectorAll('[aria-label="参照"] [data-token]')].map((e) => e.getAttribute("data-token") + ":" + e.textContent)`;
    await until(`${editTokensOf}.length >= 5`, "参照欄の本文に、種類の印が付く");
    const editTokens = await evaluate(editTokensOf);
    check(
      JSON.stringify(editTokens) === JSON.stringify(["term:hero", "control:{", "term:勇者", "control:|ゆうしゃ}", "term:용사"]),
      "編集画面の参照欄でも、単語帳の単語（英語、日本語、逆翻訳の結果の中の韓国語）とルビの印に、種類の印が付く",
      editTokens,
    );
    await click(`__t.dialog(/^本文の編集$/).querySelector(".edit-cols button.enum-btn")`, "ステータスの選択");
    await click(`__t.all('[role="listbox"] [role="option"]').find((o) => o.textContent.trim() === "承認")`, "承認");
    await untilFile(() => readFileSync(CH1_FILE, "utf8").includes('{ "kind": "Korean", "text": "좋은 아침이다, 용사여.", "status": "approved", "modifiedAt": "2026-12-02T08:40:00.000Z" }'), "ステータスが、JSON に書かれる");
    check(true, "編集画面でステータスを「承認」にすると、JSON のその言語の要素（kind: Korean）の status だけが変わる");
    await evaluate(`document.querySelector("#edit-textarea").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })), true`);
    await until(`!document.querySelector("#edit-textarea")`, "編集画面が閉じる");

    // ---- 翻訳: 未翻訳の訳文を入れて保存すると、ステータスがレビュー待ちになり、更新日時が入る。
    await evaluate(`${cellAt(1, COL.Korean.text)}.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })), true`);
    await until(`!!document.querySelector("#edit-textarea")`, "編集画面が開く");
    await evaluate(`__t.setValue(document.querySelector("#edit-textarea"), "<color=yellow>왕도</color>의 도구점에 어서 오세요.<wait=0.5>무엇을 찾으세요?"), true`);
    await evaluate(`document.querySelector("#edit-textarea").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true })), true`);
    await until(`!document.querySelector("#edit-textarea")`, "確定して、編集画面が閉じる");
    check((await evaluate(`${cellAt(1, COL.Korean.status)}.textContent`)).includes("未翻訳"), "本文を確定しただけ（未保存）では、ステータスは変わらない");
    await click(`document.querySelector('[role="group"][aria-label="保存"] button.primary')`, "保存");
    await until(`${cellAt(1, COL.Korean.status)}.textContent.includes("レビュー待ち")`, "ステータスが、レビュー待ちになる");
    const savedLine = readFileSync(CH1_FILE, "utf8").split("\n").find((l) => l.includes('"kind": "Korean", "text": "<color=yellow>왕도'));
    check(
      /^ {6}\{ "kind": "Korean", "text": "<color=yellow>왕도<\/color>의 도구점에 어서 오세요.<wait=0.5>무엇을 찾으세요\?", "status": "in-review", "modifiedAt": "\d{4}-\d\d-\d\dT[^"]+" \},$/.test(savedLine ?? ""),
      "訳文を保存すると、JSON のその言語の要素に、本文、status（in-review）、modifiedAt が入る（ほかの要素の並べ方に合わせて）",
      savedLine,
    );
    await until(`${markup(1, COL.Korean.text, "term")}.join(",") === "왕도"`, "保存した訳文の単語に、下線が付く");
    check(true, "保存した訳文も、タグと単語帳の単語（Korean の表記）に色が付く");
    // 新しく入った訳文だけが、次の「全逆翻訳」の対象になる。
    const nextStatus = await backTranslateAll();
    check(
      nextStatus.includes("対象セル 6 / キャッシュ済み（スキップ） 5 / 生成 1 / エラー 0 件") && jrequests.length === 7 && jrequests[6].startsWith("<color=yellow>왕도"),
      "次に「全逆翻訳」を押すと、新しく入った訳文の 1 件だけを LLM に送る（承認した訳文は、対象から外れる）",
      { nextStatus, sent: jrequests.slice(6) },
    );

    // ---- セルを選んでの生成: ステータスが承認の訳文でも実行でき、生成済みのセルは生成し直せる。プロンプトやモデルは、その実行だけ変えられる。
    {
      const gen = `__t.dialog(/^生成: 逆翻訳$/)`;
      const counts = `[...(${gen}?.querySelectorAll('table[aria-label="生成対象セルの件数"] tr') ?? [])].map((tr) => tr.textContent)`;
      const runGroup = `${gen}?.querySelector('fieldset[aria-label="今回の実行のみの設定"]')`;
      const param = (key) => `${runGroup}.querySelector('[data-param="${key}"]').querySelector("input, textarea, select")`;
      const startButton = `[...${gen}.querySelectorAll(".dialog-footer button, footer button, button.primary")].find((b) => /生成$/.test(b.textContent.trim()))`;
      const force = `[...${gen}.querySelectorAll("label.check")].find((l) => l.textContent.includes("キャッシュ済みのセルも再生成する")).querySelector("input")`;
      const openGenerate = async () => {
        await show("Chinese");
        await click(`${cellAt(1, COL.Chinese.back)}.querySelector("button.mini-btn")`, "中国語の SHOP_WELCOME の逆翻訳の、生成のボタン");
        await until(`${counts}.length === 4`, "生成を確かめる画面に、件数が出る");
      };
      const start = async (label) => {
        await until(`(() => { const b = ${startButton}; return !!b && !b.disabled && b.textContent.trim() === "1 件を生成"; })()`, `${label}: 「1 件を生成」を押せる`);
        await click(startButton, `${label}: 1 件を生成`);
        await until(`!${gen}`, "生成を確かめる画面が閉じる");
      };
      await show("Chinese");
      check((await evaluate(`${cellAt(1, COL.Chinese.status)}.textContent`)).includes("承認"), "中国語の SHOP_WELCOME は、ステータスが承認（まとめての生成の対象ではない）");
      const sentBefore = jrequests.length;
      await openGenerate();
      check(
        JSON.stringify(await evaluate(counts)) === JSON.stringify(["全体1 件", "キャッシュ済み0 件（再生成）", "対象外0 件（生成器がスキップしたセル）", "実行対象1 件"]),
        "ステータスが承認の訳文でも、セルを選べば、逆翻訳を実行できる（全体 1 件、実行対象 1 件）",
        await evaluate(counts),
      );
      // この実行だけの設定: 生成器が宣言した値の欄が出る。初めの値は、いまの設定の値。
      const fields = await evaluate(`(() => {
        const g = ${runGroup};
        return {
          labels: [...g.querySelectorAll("[data-param]")].map((f) => f.querySelector("label").textContent.trim()),
          prompt: [${param("runPrompt")}.tagName, ${param("runPrompt")}.value.split("\\n")[0]],
          glossary: ${param("runGlossary")}.checked,
          models: [...${param("runModel")}.options].map((o) => o.value),
          model: ${param("runModel")}.value,
          effort: ${param("runEffort")}.value,
        };
      })()`);
      check(
        JSON.stringify(fields) ===
          JSON.stringify({ labels: ["プロンプト", "単語帳の訳語をプロンプトに渡す", "モデル", "推論レベル（effort）"], prompt: ["TEXTAREA", "ユーザーが送る文章を{to}に翻訳してください。"], glossary: true, models: ["mock", "mock-large"], model: "mock", effort: "default" }),
        "生成を確かめる画面に、「この実行だけの設定」（プロンプト、単語帳を渡すか、モデル、推論の強さ）が出る。初めの値は、いまの設定の値",
        fields,
      );
      // モデルと推論の強さを、この実行だけ変えて、生成する。
      await evaluate(`(__t.select(${param("runModel")}, "mock-large"), __t.select(${param("runEffort")}, "high"), true)`);
      await start("この実行だけの設定を変えて");
      await show("Chinese");
      await until(`${cellAt(1, COL.Chinese.back)}.textContent.includes("（逆翻訳のまね）欢迎来到")`, "逆翻訳の結果が、列に出る", 60_000);
      check(
        jrequests.length === sentBefore + 1 && jrequests.at(-1).startsWith("欢迎来到") && JSON.stringify(jparams.at(-1)) === JSON.stringify({ model: "mock-large", effort: "high" }),
        "この実行だけ変えたモデルと推論の強さで、LLM に送る",
        { sent: jrequests.slice(sentBefore), params: jparams.at(-1) },
      );
      check((await evaluate(`${cellAt(1, COL.Chinese.back)}.querySelector(".gen-badge").textContent.trim()`)) === "最新", "この実行だけの設定で生成した結果は、「最新」として出る");
      // 設定の値のまま、もう一度生成する（設定の値での結果は、まだない）。
      await openGenerate();
      await start("設定の値で");
      await untilFile(() => jrequests.length === sentBefore + 2, "設定の値での要求が届く");
      check(JSON.stringify(jparams.at(-1)) === JSON.stringify({ model: "mock", effort: "" }), "変えなければ、設定のモデルで送り、推論の強さは付けない", jparams.at(-1));
      // 生成済みのセルを、生成し直す。
      await openGenerate();
      check(
        JSON.stringify(await evaluate(counts)) === JSON.stringify(["全体1 件", "キャッシュ済み1 件（再生成）", "対象外0 件（生成器がスキップしたセル）", "実行対象1 件"]) && (await evaluate(`${force}.checked`)) === true,
        "生成済みのセルでも、生成のボタンを押せば、生成し直す側で開く（キャッシュ済み 1 件を、実行対象 1 件に数える）",
        await evaluate(counts),
      );
      // 生成し直さない側にすると、実行するセルがなくなり、理由が出る。
      await click(force, "キャッシュ済みのセルも再生成する（オフ）");
      await until(`${counts}.join("|").includes("キャッシュ済み1 件（スキップ）")`, "数え直す");
      check(
        (await evaluate(`${startButton}.disabled`)) === true && (await evaluate(`${gen}.textContent`)).includes("すべてキャッシュ済みです。"),
        "生成し直さない側では、実行するセルがなく、理由を出して、始められない",
      );
      // リソース全体にすると、まとめての生成の対象でないセル（承認の訳文など）が、対象外に数えられる。
      await click(`[...${gen}.querySelectorAll('input[type="radio"]')][1]`, "このリソース全体");
      await until(`${counts}.length === 4 && !${counts}[2].startsWith("対象外0 件")`, "リソース全体の件数");
      const resourceCounts = await evaluate(counts);
      check(resourceCounts[0] === "全体0 件" && resourceCounts[2] === "対象外3 件（生成器がスキップしたセル）" && (await evaluate(`${gen}.textContent`)).includes("この範囲に生成対象のセルはありません。"), "リソース全体の生成では、ステータスが対象でない訳文を、対象外に数えて、理由を出す", resourceCounts);
      await shot("label-json-generate-dialog");
      await click(`[...${gen}.querySelectorAll('input[type="radio"]')][0]`, "このセル");
      await until(`${counts}.join("|").includes("キャッシュ済み1 件（再生成）")`, "このセルに戻すと、生成し直す側になる");
      await start("生成し直す");
      await untilFile(() => jrequests.length === sentBefore + 3, "生成し直しの要求が届く");
      check(jrequests.at(-1).startsWith("欢迎来到"), "生成済みのセルを、生成し直せる（同じ訳文を、もう一度 LLM に送る）", jrequests.slice(sentBefore));
    }

    // ---- 列の値での絞り込み（すべての列）と、設定の filters の絞り込み（プラグインの「逆翻訳未生成」）。
    {
      const CH1 = "texts/scenario/chapter01.json";
      const LANGS = ["Japanese", "Korean", "British", "English", "Spanish", "Chinese", "Taiwanese"];
      /** 絞り込まない行を API で読む（期待する行を、画面とは別に計算するため）。 */
      const allRows = () =>
        evaluate(
          `fetch("/api/rpc/rows", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ params: { resourceId: ${JSON.stringify(CH1)}, languages: ${JSON.stringify(LANGS)}, offset: 0, limit: 100 } }) }).then((r) => r.json()).then((j) => j.result.rows.map((row) => ({ key: row.key, cells: Object.fromEntries(Object.entries(row.cells).map(([id, c]) => [id, { value: c.value, generated: c.generated }])) })))`,
        );
      const filled = (v) => typeof v === "string" && v !== "";
      const closePopovers = () => evaluate(`(document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })), true)`);
      const pickOther = async (name) => {
        await click(`__t.button(/^ほかの列/)`, "ほかの列");
        await click(`[...(document.querySelector('[role="menu"][aria-label="絞り込む列を選択"]')?.querySelectorAll('[role="menuitem"]') ?? [])].find((b) => b.textContent === ${JSON.stringify(name)})`, `ほかの列の「${name}」`);
      };
      const presence = (label) => `document.querySelector('select[aria-label="${label} の値の有無"]')`;

      await click(`__t.button(/^ほかの列/)`, "ほかの列");
      const others = await until(
        `(() => { const m = document.querySelector('[role="menu"][aria-label="絞り込む列を選択"]'); return m ? [...m.querySelectorAll('[role="menuitem"]')].map((b) => b.textContent) : false; })()`,
        "「ほかの列」のメニュー",
      );
      check(JSON.stringify(others) === JSON.stringify(["ラベル", "本文", "更新日時", "逆翻訳", "LLM の判定"]), "「列で絞り込む」の「ほかの列」に、選択式でない列（ラベル、本文、更新日時、生成列）がすべて並ぶ", others);
      await closePopovers();

      // 中国語の本文が空でなく、中国語の逆翻訳が空の行。SHOP_WELCOME は、上で逆翻訳したので、GREETING_MORNING だけが残る。
      await pickOther("本文");
      await until(`!!${presence("本文（中国語）")}`, "本文の絞り込みが、言語ごとの欄を開いた状態で出る");
      await evaluate(`(__t.select(${presence("本文（中国語）")}, "filled"), true)`);
      await closePopovers();
      await pickOther("逆翻訳");
      await until(`!!${presence("逆翻訳（中国語）")}`, "逆翻訳の絞り込みが開く");
      check((await evaluate(`!${presence("逆翻訳（日本語）")}`)) === true, "その列のない言語（日本語の逆翻訳）の欄は、出ない");
      await evaluate(`(__t.select(${presence("逆翻訳（中国語）")}, "empty"), true)`);
      await closePopovers();
      const before = await allRows();
      const expectedColumn = before.filter((r) => filled(r.cells["text@Chinese"]?.value) && !filled(r.cells["backJa@Chinese"]?.value)).map((r) => r.key);
      await until(`__t.keys().join(",") === ${JSON.stringify(expectedColumn.join(","))}`, "本文が空でなく、逆翻訳が空の行だけが残る");
      check(
        JSON.stringify(expectedColumn) === JSON.stringify(["GREETING_MORNING"]) && (await evaluate(`__t.button(/^絞り込みを解除（\\d+）$/)?.textContent`)) === "絞り込みを解除（2）",
        "本文と生成列も、値の有無で絞り込める（中国語の訳文があって、逆翻訳が空の行だけが残る）",
        expectedColumn,
      );
      await shot("label-json-column-filter");
      await click(`__t.button(/^絞り込みを解除（\\d+）$/)`, "絞り込みを解除");
      await until(`__t.keys().join(",") === "GREETING_MORNING,SHOP_WELCOME,POTION_DESC"`, "解除すると、すべての行が戻る");
      await closePopovers();

      // 設定の filters の絞り込み（プラグインの labeljson.notGenerated）。表示中の言語のどれかで、訳文があり、逆翻訳がまだの行。
      const named = `__t.button(/^逆翻訳未生成$/)`;
      check(
        (await evaluate(`${named}?.title`)) === "訳文が入力済みで逆翻訳が未生成の行のみ表示" && (await evaluate(`${named}.getAttribute("aria-pressed")`)) === "false",
        "設定の filters の絞り込みが、「状態で絞り込む」に、説明の付いたボタンで出る",
      );
      const expectedNamed = (rows) => rows.filter((r) => LANGS.some((l) => filled(r.cells[`text@${l}`]?.value) && r.cells[`backJa@${l}`]?.generated === "missing")).map((r) => r.key);
      const namedBefore = expectedNamed(before);
      await click(named, "逆翻訳未生成");
      await until(`__t.keys().join(",") === ${JSON.stringify(namedBefore.join(","))} && ${named}.getAttribute("aria-pressed") === "true"`, "「逆翻訳未生成」で、訳文があり、逆翻訳がまだの行だけが残る");
      check(namedBefore.includes("GREETING_MORNING") && namedBefore.length < 3, "「逆翻訳未生成」で、表示中の言語のどれかに、訳文があって逆翻訳がまだの行だけが残る（期待する行は、絞り込まない行から別に計算）", namedBefore);

      // 残っている未生成のセルを、すべて生成すると、その行は絞り込みから外れる（GREETING_MORNING の、承認の済んだ訳文）。
      const missing = LANGS.filter((l) => filled(before[0].cells[`text@${l}`]?.value) && before[0].cells[`backJa@${l}`]?.generated === "missing");
      const sent = jrequests.length;
      const done = await evaluate(
        `fetch("/api/rpc/generate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ params: { columnId: "backJa", scope: "selection", resourceId: ${JSON.stringify(CH1)}, keys: ["GREETING_MORNING"], languages: ${JSON.stringify(missing)} } }) }).then((r) => r.json()).then((j) => j.result ?? j)`,
      );
      await untilFile(() => jrequests.length === sent + missing.length, "未生成のセルの逆翻訳の要求が届く");
      await until(
        `fetch("/api/rpc/rows", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ params: { resourceId: ${JSON.stringify(CH1)}, languages: ${JSON.stringify(LANGS)}, offset: 0, limit: 100, named: ["notBackTranslated"] } }) }).then((r) => r.json()).then((j) => !j.result.rows.some((row) => row.key === "GREETING_MORNING"))`,
        "生成が終わると、GREETING_MORNING は、絞り込みに合わなくなる",
        60_000,
      );
      await click(`__t.button(/^再読み込み$/)`, "再読み込み");
      await until(`!__t.keys().includes("GREETING_MORNING")`, "表からも、GREETING_MORNING が外れる");
      check(missing.length > 0 && done.toRun === missing.length, "逆翻訳を生成した行は、「逆翻訳未生成」から外れる", { missing, done });
      await click(named, "逆翻訳未生成（解除）");
      await until(`__t.keys().join(",") === "GREETING_MORNING,SHOP_WELCOME,POTION_DESC"`, "解除すると、すべての行が戻る");
    }

    // ---- ワークフローに合わせた画面: ツールバーに並べる部品（設定の toolbar）、プロジェクトのお気に入り（設定の favorites）、集計、プラグインのツールバーの部品、使わない部品を出さない（設定の ui.hide）。
    {
      const CH1 = "texts/scenario/chapter01.json";
      const LANGS = ["Japanese", "Korean", "British", "English", "Spanish", "Chinese", "Taiwanese"];
      const jrpc = (method, params) =>
        evaluate(`fetch("/api/rpc/${method}", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ params: ${JSON.stringify(params)} }) }).then((r) => r.json()).then((b) => b.result ?? null)`);
      /** 期待する行を、画面とは別に、API で読む（表示中の言語は、7 言語すべて）。 */
      const keysFor = async (extra) => (await jrpc("rows", { resourceId: CH1, languages: LANGS, offset: 0, limit: 100, ...extra })).rows.map((r) => r.key);
      const group = (name) => `document.querySelector('[role="toolbar"] [role="group"][aria-label="${name}"]')`;
      const groupButtons = (name) => evaluate(`(() => { const g = ${group(name)}; return g ? __t.all("button", g).map((b) => b.textContent.replace(/\\s+/g, " ").trim()) : null; })()`);
      const inGroup = (name, label) => `__t.all("button", ${group(name)} ?? document.createElement("div")).find((b) => b.textContent.replace(/\\s+/g, " ").trim() === ${JSON.stringify(label)})`;
      const clearButton = `__t.button(/^絞り込みを解除（\\d+）$/)`;

      // ツールバーに並べる部品（設定の toolbar）: サンプルは、標準の並びから「状態で絞り込む」の同梱のボタン（未翻訳のみ、問題あり、要確認、未保存）を
      // hide で消し、プラグインの部品を show で足している。ほかの標準の部品は、何も書かなくても並ぶ。
      const toolbarGroups = await evaluate(`__t.all('[role="toolbar"] > .tb-row > [role="group"]').map((g) => g.getAttribute("aria-label"))`);
      check(
        JSON.stringify(toolbarGroups) === JSON.stringify(["検索と条件", "お気に入りのショートカット", "列の値で絞り込む", "行の状態で絞り込む", "行とリソースの操作", "表示", "保存"]),
        "標準の部品と、設定の toolbar の show で足した部品が、まとまりごとに並ぶ（プラグインの部品だけの「プラグイン」のまとまりは出ない）",
        toolbarGroups,
      );
      const states = await groupButtons("行の状態で絞り込む");
      check(JSON.stringify(states) === JSON.stringify(["逆翻訳未生成", "逆翻訳が必要", "逆翻訳済み"]), "設定の toolbar の hide で消した同梱の状態のボタンは出ず、設定の filters の 3 つのボタンだけが並ぶ", states);
      check((await evaluate(`!__t.button(/^(未翻訳のみ|問題あり|要確認|未保存)$/)`)) === true, "消したボタン（未翻訳のみ、問題あり、要確認、未保存）は、画面のどこにも出ない");
      const operations = await groupButtons("行とリソースの操作");
      check(
        JSON.stringify(operations) === JSON.stringify(["＋ 行を追加", "行を削除", "一括アクション ▾", "元に戻す", "やり直す", "再読み込み"]),
        "設定に書いていない標準の部品は、標準の順に並ぶ（操作のまとまり）",
        operations,
      );
      // 同梱の部品は、同梱のプラグインが登録したもの（プラグインの一覧に、ツールバーの部品として出る）。
      const provided = (await jrpc("plugins", {})).plugins.find((p) => p.name === "@loc-studio/builtin")?.provides?.toolbar ?? [];
      check(
        provided.length === 23 && provided[0] === "builtin.toolbar.search" && provided.includes("builtin.toolbar.columnFilters") && provided[22] === "builtin.toolbar.discard",
        "標準のツールバーの部品 23 個は、同梱のプラグイン @loc-studio/builtin が登録している",
        provided,
      );

      // プロジェクトのお気に入り: ツリーの上のパネルと、ツールバーのボタン。
      const pane = `document.querySelector('[aria-label="お気に入り"].favorites-pane, section[aria-label="お気に入り"]')`;
      await until(`!!${pane}`, "お気に入りのパネルが出る");
      const paneButtons = await evaluate(`__t.all("button", ${pane}).map((b) => b.textContent.replace(/\\s+/g, " ").trim())`);
      check(
        ["未翻訳", "韓国語: レビュー待ちで逆翻訳が必要", "言語ごとの進み具合", "ステータスごとの行数"].every((label) => paneButtons.some((b) => b.endsWith(label))),
        "プロジェクトのお気に入り（設定の favorites）が、ツリーの上のパネルに並ぶ",
        paneButtons,
      );
      const shortcuts = await groupButtons("お気に入りのショートカット");
      check(JSON.stringify(shortcuts) === JSON.stringify(["未翻訳", "📊 言語ごとの進み具合"]), "toolbar: true のお気に入りだけが、ツールバーの「ショートカット」にボタンで並ぶ", shortcuts);

      // お気に入り「未翻訳」: 押すと条件式が当たり、設定の filters のボタンを重ねられる。もう一度押すと外れる。
      const all = await keysFor({});
      const untranslated = await keysFor({ where: "text@any is empty" });
      const favorite = inGroup("お気に入りのショートカット", "未翻訳");
      await click(favorite, "お気に入り「未翻訳」");
      await until(`__t.keys().join(",") === ${JSON.stringify(untranslated.join(","))} && ${favorite}.getAttribute("aria-pressed") === "true"`, "お気に入りの条件に合う行だけが残る");
      check(untranslated.length > 0 && untranslated.length < all.length, "ツールバーのお気に入りを押すと、その条件式で絞り込む（期待する行は、API で別に読む）", { untranslated, all });
      const combined = await keysFor({ where: "text@any is empty", named: ["backDone"] });
      const done = inGroup("行の状態で絞り込む", "逆翻訳済み");
      await click(done, "逆翻訳済み");
      await until(`__t.keys().join(",") === ${JSON.stringify(combined.join(","))} && ${done}.getAttribute("aria-pressed") === "true"`, "お気に入りと絞り込みの両方に合う行だけが残る");
      check(
        (await evaluate(`${favorite}.getAttribute("aria-pressed")`)) === "true" && combined.length <= untranslated.length,
        "お気に入りの条件に、設定の filters の絞り込みを重ねられる（お気に入りは、効いたまま）",
        { combined, untranslated },
      );
      await click(done, "逆翻訳済み（解除）");
      await click(favorite, "お気に入り「未翻訳」（解除）");
      await until(`__t.keys().join(",") === ${JSON.stringify(all.join(","))} && !${clearButton}`, "お気に入りを外すと、すべての行が戻る");
      check((await evaluate(`${favorite}.getAttribute("aria-pressed")`)) === "false", "効いているお気に入りをもう一度押すと、外れる");

      // 集計のお気に入り: 言語ごとの行数、条件ごとの数、そこから計算した率の表が出て、CSV に保存できる。
      const counts = [
        { label: "未翻訳", where: "text is empty" },
        { label: "逆翻訳が必要", where: "backPending" },
        { label: "逆翻訳済み", where: "backDone" },
        { label: "承認", where: "status = approved" },
      ];
      const calcs = [
        { label: "翻訳率", expr: "(rows - 未翻訳) / rows", format: "percent" },
        { label: "承認率", expr: "承認 / rows", format: "percent" },
      ];
      const expected = await jrpc("summary", { languages: LANGS, perLanguage: true, counts, calcs });
      const summaryFavorite = inGroup("お気に入りのショートカット", "📊 言語ごとの進み具合");
      await click(summaryFavorite, "お気に入り「言語ごとの進み具合」");
      const summaryView = `document.querySelector('[aria-label="集計"].search-view, [role="region"][aria-label="集計"]')`;
      const table = `document.querySelector('table[aria-label="集計表"]')`;
      await until(`!!${table} && ${table}.querySelectorAll("tbody tr").length === ${expected.rows.length}`, "集計の表が出る");
      const heads = await evaluate(`__t.all("thead th", ${table}).map((h) => h.textContent.trim())`);
      check(
        JSON.stringify(heads) === JSON.stringify(["言語", "行数", "原文の文字数", "原文の語数", "未翻訳", "逆翻訳が必要", "逆翻訳済み", "承認", "翻訳率", "承認率"]),
        "集計のお気に入りを押すと、集計の画面が開き、言語、行数、原文の量、数える条件、計算列の見出しの表が出る",
        heads,
      );
      const body = await evaluate(`__t.all("tbody tr", ${table}).map((r) => [...r.children].map((c) => c.textContent.trim()))`);
      check(
        JSON.stringify(body) === JSON.stringify(expected.rows.map((r) => r.labels)) && body.length === 7 && body[0][0] === "日本語",
        "集計の表に、言語ごとの行数と、未翻訳、逆翻訳、承認の数が並ぶ（サービス層の集計の結果と同じ）",
        body,
      );
      // 日本語は 10 行とも本文があるので、翻訳率は 100.0%。率は、行数と数える条件の数から、画面と別に計算した値と比べる。
      const percent = (n, d) => `${((n / d) * 100).toFixed(1)}%`;
      check(
        body[0][8] === "100.0%" && body.every((row, i) => row[8] === percent(expected.rows[i].values[1] - expected.rows[i].values[4], expected.rows[i].values[1]) && row[9] === percent(expected.rows[i].values[7], expected.rows[i].values[1])),
        "計算列（翻訳率、承認率）に、行数と数える条件の数から計算した率が、パーセントで並ぶ",
        body.map((row) => row.slice(8)),
      );
      const foot = await evaluate(`__t.all("tfoot td", ${table}).map((c) => c.textContent.trim())`);
      check(foot[0] === "合計" && foot[1] === String(expected.total.values[1]), "集計の表の最後に、合計の行が出る", foot);
      check(
        foot[8] === percent(expected.total.values[1] - expected.total.values[4], expected.total.values[1]) && foot[9] === percent(expected.total.values[7], expected.total.values[1]),
        "合計の行の率は、率の合計ではなく、合計の数から計算した率になる",
        foot,
      );
      check((await evaluate(`${summaryFavorite}.getAttribute("aria-pressed")`)) === "true" && (await evaluate(`!!${summaryView}`)) === true, "集計の画面を開いている間、お気に入りのボタンは押された状態になる");
      await shot("label-json-summary");
      await click(`__t.button(/^集計を CSV に保存$/)`, "集計を CSV に保存");
      const summaryFile = path.join(tmp, "downloads", "loc-studio-summary.csv");
      await untilFile(() => existsSync(summaryFile), "集計の CSV のファイルができる");
      const summaryCsv = readFileSync(summaryFile);
      const summaryLines = summaryCsv.subarray(3).toString("utf8").split("\r\n");
      check(summaryCsv[0] === 0xef && summaryCsv[1] === 0xbb && summaryCsv[2] === 0xbf, "集計の CSV の先頭に BOM が付いている");
      check(
        summaryLines[0] === "language,rows,characters,words,未翻訳,逆翻訳が必要,逆翻訳済み,承認,翻訳率,承認率" &&
          summaryLines[1] === [...expected.rows[0].values.slice(0, 8), ...expected.rows[0].labels.slice(8)].join(",") &&
          summaryLines.filter((l) => l !== "").length === 8,
        "集計の CSV に、見出しと、言語ごとの 7 行が入る（言語は ID、数はそのまま、計算列は画面と同じ文字）",
        summaryLines.slice(0, 3),
      );
      await click(summaryFavorite, "お気に入り「言語ごとの進み具合」（解除）");
      await until(`!${table} && __t.keys().join(",") === ${JSON.stringify(all.join(","))}`, "もう一度押すと、表に戻る");
      check(true, "集計のお気に入りをもう一度押すと、リソースの表に戻る");

      // 集計の画面で、数える条件と計算列を、式の書き方を覚えていなくても作れる（選んで作成、入力候補）。
      {
        await click(inGroup("検索と条件", "集計"), "集計");
        await until(`!!${table}`, "集計の画面が開く");
        const field = (name) => `document.querySelector('[role="region"][aria-label="集計"] [aria-label="${name}"]')`;
        const valueOf = (name) => evaluate(`${field(name)}?.value ?? null`);
        const headsNow = () => evaluate(`__t.all("thead th", ${table}).map((h) => h.textContent.trim())`);
        const columnOf = async (head) => {
          const index = (await headsNow()).indexOf(head);
          return index < 0 ? null : evaluate(`__t.all("tbody tr", ${table}).map((r) => r.children[${index}].textContent.trim())`);
        };
        const perLanguageBox = `[...document.querySelectorAll('[role="region"][aria-label="集計"] label.check')].find((l) => l.textContent.includes("言語ごとに集計"))?.querySelector("input")`;
        if (!(await evaluate(`${perLanguageBox}.checked`))) await click(perLanguageBox, "言語ごとに集計");
        const before = await headsNow();
        const countRows = await evaluate(`document.querySelectorAll('[role="region"][aria-label="集計"] [aria-label$="の条件式"]').length`);
        const calcRows = await evaluate(`document.querySelectorAll('[role="region"][aria-label="集計"] [aria-label$="の計算式"]').length`);

        // 数える条件を、欄と演算子を選んで作る。言語ごとの集計なので、言語は「集計する言語」（式には言語が付かない）。
        const n = countRows + 1;
        await click(`__t.button(/^＋ 数える条件を追加$/)`, "＋ 数える条件を追加");
        await click(field(`数える条件 ${n} を選んで作成`), "選んで作成");
        const builder = `document.querySelector('[role="dialog"][aria-label="数える条件 ${n} を選んで作成"]')`;
        await until(`!!${builder}`, "条件を選んで作る窓が開く");
        await evaluate(`(__t.select(__t.labeled("条件 1 の欄", ${builder}), "text"), true)`);
        await until(`!!__t.labeled("条件 1 の言語", ${builder})`, "言語の選択欄が出る");
        const languageChoices = await evaluate(`[...__t.labeled("条件 1 の言語", ${builder}).options].map((o) => o.textContent)`);
        check(languageChoices[0] === "集計する言語" && languageChoices.length === 8, "言語ごとの集計の「選んで作成」では、言語の最初の選択肢が「集計する言語」になる（続けて、名指しできる 7 言語）", languageChoices);
        await evaluate(`(__t.select(__t.labeled("条件 1 の演算子", ${builder}), "notEmpty"), true)`);
        await until(`${builder}.querySelector(".query-preview .mono")?.textContent === "text is not empty"`, "作った式が出る");
        await click(`__t.button(/^この条件を使う$/, ${builder})`, "この条件を使う");
        await until(`!${builder} && ${field(`数える条件 ${n} の条件式`)}?.value === "text is not empty"`, "作った式が、条件式の欄に入る");
        const filledLabel = await valueOf(`数える条件 ${n} の見出し`);
        check(typeof filledLabel === "string" && filledLabel.endsWith("が空でない"), "「選んで作成」で作った条件が条件式の欄に入り、空だった見出しには、条件を文にしたものが入る", filledLabel);
        await until(`__t.all("thead th", ${table}).some((h) => h.textContent.trim() === ${JSON.stringify(filledLabel)})`, "数える条件の列が表に出る");
        const filled = await jrpc("summary", { languages: LANGS, perLanguage: true, counts: [{ label: filledLabel, where: "text is not empty" }] });
        check(JSON.stringify(await columnOf(filledLabel)) === JSON.stringify(filled.rows.map((r) => r.labels[4])), "作った数える条件の列に、言語ごとの、本文のある行の数が並ぶ（サービス層の集計と同じ）", await columnOf(filledLabel));

        // 計算列を、計算の種類と列を選んで作る（率: 本文のある行 ÷ 行数）。
        await click(`__t.button(/^＋ 率や差を選んで追加/)`, "＋ 率や差を選んで追加");
        const menu = `document.querySelector('[role="dialog"][aria-label="率や差を選んで追加"]')`;
        await until(`!!${menu}`, "計算列を選んで作る窓が開く");
        const kinds = await evaluate(`[...__t.labeled("計算の種類", ${menu}).options].map((o) => o.textContent)`);
        check(kinds.length === 5 && kinds[0] === "率（A ÷ B）", "「率や差を選んで追加」で、計算の種類（率、全体に占める割合、小計に占める割合、差、合計）を選べる", kinds);
        await evaluate(`(__t.select(__t.labeled("A の列", ${menu}), ${JSON.stringify(filledLabel)}), __t.select(__t.labeled("B の列", ${menu}), "rows"), true)`);
        await until(`${menu}.querySelector(".query-preview .mono")?.textContent === ${JSON.stringify(`${filledLabel} / rows`)}`, "選んだ列から、式ができる");
        await evaluate(`(__t.setValue(__t.labeled("追加する計算列の見出し", ${menu}), "入力率"), true)`);
        await click(`__t.button(/^追加$/, ${menu})`, "追加");
        const k = calcRows + 1;
        await until(`!${menu} && ${field(`計算列 ${k} の計算式`)}?.value === ${JSON.stringify(`${filledLabel} / rows`)}`, "作った計算列が、行に入る");
        check((await valueOf(`計算列 ${k} の見出し`)) === "入力率" && (await valueOf(`計算列 ${k} の表示形式`)) === "percent", "選んで作った計算列は、見出し、式、表示形式（パーセント）が入った行になる");
        await until(`__t.all("thead th", ${table}).some((h) => h.textContent.trim() === "入力率")`, "計算列が表に出る");
        const rate = await columnOf("入力率");
        check(
          JSON.stringify(rate) === JSON.stringify(filled.rows.map((r) => percent(r.values[4], r.values[1]))) && rate[0] === "100.0%",
          "選んで作った計算列に、本文のある行 ÷ 行数の率が、言語ごとに並ぶ（数える条件の数から、別に計算した値と同じ）",
          rate,
        );

        // 計算式を、入力候補から選んで書く（行数 − 未翻訳）。候補の一覧は、まわりに切り取られずに出る。
        await click(`__t.button(/^＋ 計算式を入力して追加$/)`, "＋ 計算式を入力して追加");
        const m = k + 1;
        const exprInput = field(`計算列 ${m} の計算式`);
        const list = `${exprInput}?.parentElement.querySelector('[role="listbox"]')`;
        const candidates = `__t.all('[role="option"] .mono', ${list} ?? document.createElement("div")).map((o) => o.textContent)`;
        const pick = (label) =>
          until(`(() => { const o = __t.all('[role="option"]', ${list} ?? document.createElement("div")).find((x) => x.querySelector(".mono").textContent === ${JSON.stringify(label)}); if (!o) return false; o.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })); return true; })()`, `候補「${label}」を選ぶ`);
        await until(`!!${exprInput}`, "計算式の欄が出る");
        await evaluate(`(() => { const el = ${exprInput}; el.focus(); __t.setValue(el, ""); return true; })()`);
        await until(`${candidates}.includes("rows") && ${candidates}.includes("total(")`, "列と関数の候補が出る");
        const calcCandidates = await evaluate(candidates);
        check(
          ["rows", "characters", "words", "未翻訳", "承認", filledLabel, "翻訳率", "入力率", "total(", "subtotal("].every((c) => calcCandidates.includes(c)),
          "計算式の欄で、列（行数と原文の量、数える条件、ほかの計算列）と、total( / subtotal( の候補が出る",
          calcCandidates,
        );
        const calcList = await evaluate(`(() => {
          const el = ${list};
          const r = el.getBoundingClientRect();
          const hit = (y) => el.contains(document.elementFromPoint(r.left + 20, y));
          return { top: hit(r.top + 4), bottom: hit(r.bottom - 4), height: Math.round(r.height) };
        })()`);
        check(calcList.top && calcList.bottom, "計算式の候補の一覧は、集計の画面に切り取られずに、下の端まで出る", calcList);
        await pick("rows");
        await until(`${exprInput}.value === "rows " && ${candidates}.join(" ") === "/ - + *"`, "列のあとは、演算子の候補が出る");
        await pick("-");
        await pick("未翻訳");
        await until(`${exprInput}.value === "rows - 未翻訳 "`, "候補だけで、式が書ける");
        check(true, "計算式を、候補を選ぶだけで書ける（列、演算子、列の順に候補が出る）");
        await evaluate(`(() => { const el = ${field(`計算列 ${m} の見出し`)}; el.focus(); __t.setValue(el, "入力済みの行"); el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); return true; })()`);
        await until(`__t.all("thead th", ${table}).some((h) => h.textContent.trim() === "入力済みの行")`, "書いた計算列が表に出る");
        check(
          JSON.stringify(await columnOf("入力済みの行")) === JSON.stringify(filled.rows.map((r) => String(r.values[4]))),
          "書いた計算列（行数 − 未翻訳）に、本文のある行の数と同じ値が並ぶ",
          await columnOf("入力済みの行"),
        );
        check(
          JSON.stringify(await headsNow()) === JSON.stringify([...before.slice(0, 1 + 3 + countRows), filledLabel, ...before.slice(1 + 3 + countRows), "入力率", "入力済みの行"]),
          // 見出しは、言語（1 列）、行数と原文の量（3 列）、数える条件、計算列の順。
          "足した数える条件は数える条件の最後に、計算列は表の最後に、足した順で並ぶ",
          await headsNow(),
        );
        await shot("label-json-summary-calcs");

        // 足した行を消して、元の定義に戻す。
        await click(field(`計算列 ${m} を削除`), "計算列を削除");
        await click(field(`計算列 ${k} を削除`), "計算列を削除");
        await click(field(`数える条件 ${n} を削除`), "数える条件を削除");
        await until(`JSON.stringify(__t.all("thead th", ${table}).map((h) => h.textContent.trim())) === ${JSON.stringify(JSON.stringify(before))}`, "足した列が、表から消える");
        check(true, "計算列と数える条件を削除すると、表からその列が消える");
        await click(`__t.button(/^表に戻る$/)`, "表に戻る");
        await until(`!${table} && __t.keys().join(",") === ${JSON.stringify(all.join(","))}`, "表に戻る");
      }

      // プラグインのツールバーの部品（labeljson.languageFilter）: 言語を選ぶと、その言語の未翻訳の行に絞り込む。
      const picker = `${group("行の状態で絞り込む")}?.querySelector('select[aria-label="未翻訳の言語"]')`;
      await until(`!!${picker}`, "プラグインの部品が、ツールバーに出る");
      const options = await evaluate(`[...${picker}.options].map((o) => o.textContent)`);
      check(
        options.length === 8 && options[0] === "未翻訳の言語（選択しない）" && options[2] === "未翻訳の言語: 韓国語",
        "設定の toolbar の show で group を指定したプラグインの部品が、「状態で絞り込む」のまとまりに出る（選択欄に、表示中の言語が並ぶ）",
        options,
      );
      // まとまりの中は、設定に書いた順（設定の filters のボタンのあとに、プラグインの部品）。
      const stateControls = await evaluate(
        `[...${group("行の状態で絞り込む")}.querySelectorAll("button, select")].map((el) => (el.tagName === "SELECT" ? "select:" + el.getAttribute("aria-label") : el.textContent.trim()))`,
      );
      check(
        JSON.stringify(stateControls) === JSON.stringify(["逆翻訳未生成", "逆翻訳が必要", "逆翻訳済み", "select:未翻訳の言語"]),
        "プラグインの部品は、同梱の部品と同じまとまりの、設定に書いた位置に並ぶ",
        stateControls,
      );
      // 訳文が空の行が、一部だけ残っている言語を選ぶ（前の手順で訳文を入れた言語は、空の行がないため）。
      let picked;
      for (const language of LANGS) {
        const keys = await keysFor({ where: `text@${language} is empty` });
        if (keys.length > 0 && keys.length < all.length) {
          picked = { language, keys };
          break;
        }
      }
      check(picked !== undefined, "（前提）訳文が空の行が、一部だけ残っている言語がある", picked);
      await evaluate(`(__t.select(${picker}, ${JSON.stringify(picked.language)}), true)`);
      await until(`__t.keys().join(",") === ${JSON.stringify(picked.keys.join(","))} && ${picker}?.value === ${JSON.stringify(picked.language)}`, "選んだ言語の、訳文が空の行だけが残る");
      check(
        (await evaluate(`${clearButton}?.textContent`)) === "絞り込みを解除（1）",
        "プラグインの部品で言語を選ぶと、その言語の条件式で絞り込み、描き直したあとも、選んだ言語が残る",
        picked,
      );
      await shot("label-json-toolbar-plugin");
      await evaluate(`(__t.select(${picker}, ""), true)`);
      await until(`__t.keys().join(",") === ${JSON.stringify(all.join(","))} && !${clearButton}`, "「選択しない」に戻すと、すべての行が戻る");
      check(true, "プラグインの部品で「選択しない」に戻すと、条件式が外れる");

      // 使わない部品を出さない: 設定を書き換えて読み直すと、設定の toolbar の hide に足した部品と、設定の ui.hide に書いたツリーの進捗が出なくなる。
      const treeProgress = `document.querySelectorAll(".tree-progress").length`;
      /** 画面の状態が保存されるのを待ってから、ページを読み直す（設定は、ページを開くときに読む）。 */
      const reopen = async () => {
        await sleep(700);
        await send("Page.reload", {}, sessionId);
        await sleep(300);
        await until("document.readyState === 'complete'", "ページの読み込み");
        await evaluate(HELPERS);
      };
      const sampleToolbar = (await jrpc("settings", {})).projectBase?.toolbar;
      check(
        JSON.stringify(Object.keys(sampleToolbar ?? {})) === JSON.stringify(["hide", "show"]) && JSON.stringify(sampleToolbar.hide) === JSON.stringify(["builtin.toolbar.rowStates"]) && sampleToolbar.show.length === 1,
        "サンプルの設定の toolbar は、標準の並びから消す部品（hide が 1 つ）と、足す部品（show が 1 つ）だけを書いている",
        sampleToolbar,
      );
      await until(`${treeProgress} > 0`, "ツリーに進捗が出ている");
      check((await groupButtons("表示"))?.includes("詳細") === true, "（前提）設定を書き換える前は、「詳細」のボタンと、ツリーの進捗が出ている");
      await jrpc("updateProjectSettings", {
        patch: { ui: { hide: ["tree.progress"] }, toolbar: { ...sampleToolbar, hide: [...sampleToolbar.hide, "builtin.toolbar.undo", "builtin.toolbar.detail"] } },
      });
      await reopen();
      await until(`__t.keys().length === ${all.length} && !!${group("行とリソースの操作")}`, "設定を書き換えたあと、読み直した画面に表が出る");
      const hiddenOps = await groupButtons("行とリソースの操作");
      const hiddenView = await groupButtons("表示");
      check(
        JSON.stringify(hiddenOps) === JSON.stringify(["＋ 行を追加", "行を削除", "一括アクション ▾", "再読み込み"]) && hiddenView?.includes("詳細") === false,
        "設定の toolbar の hide に足した部品（元に戻す・やり直す、詳細）が、ツールバーから消える",
        { hiddenOps, hiddenView },
      );
      check((await evaluate(treeProgress)) === 0 && (await evaluate(`document.querySelectorAll('[role="tree"] [role="treeitem"]').length`)) > 0, "設定の ui.hide に tree.progress を書くと、ツリーの進捗（バーと率）が出ない");
      await shot("label-json-toolbar-hide");

      // 設定から toolbar を消すと、標準の部品がすべて並ぶ（プラグインの部品は、show に書くまで並ばない）。
      await jrpc("updateProjectSettings", { patch: { ui: null, toolbar: null } });
      await reopen();
      await until(`__t.keys().length === ${all.length} && ${treeProgress} > 0`, "ui.hide を消すと、ツリーの進捗が戻る");
      const fullStates = await groupButtons("行の状態で絞り込む");
      check(
        JSON.stringify(fullStates) === JSON.stringify(["未翻訳のみ", "問題あり", "要確認", "未保存", "逆翻訳未生成", "逆翻訳が必要", "逆翻訳済み"]),
        "設定に toolbar がなければ、同梱の状態のボタンを含む標準の部品が、すべて並ぶ",
        fullStates,
      );
      check(
        JSON.stringify(await groupButtons("行とリソースの操作")) === JSON.stringify(operations) && (await groupButtons("表示"))?.includes("詳細") === true,
        "設定に toolbar がなければ、消していた「元に戻す」「やり直す」「詳細」も並ぶ",
      );
      check((await evaluate(`${group("行の状態で絞り込む")}.querySelectorAll("select").length`)) === 0, "設定に toolbar がなければ、プラグインの部品（言語の選択欄）は並ばない");
      await shot("label-json-toolbar-standard");

      // サンプルの設定に戻す。
      await jrpc("updateProjectSettings", { patch: { toolbar: sampleToolbar } });
      await reopen();
      await until(`__t.keys().length === ${all.length} && !!${group("行の状態で絞り込む")}?.querySelector("select")`, "サンプルの設定に戻すと、プラグインの部品が戻る");
      check(JSON.stringify(await groupButtons("行の状態で絞り込む")) === JSON.stringify(states), "サンプルの設定に戻すと、同梱の状態のボタンが消え、設定の filters のボタンだけになる");
    }

    // ---- ダイアログの大きさ: 端をドラッグして変えられる。窓より大きくはならず、窓を小さくしても操作でき、窓を戻すと、変えた大きさに戻る。
    {
      const settings = `__t.dialog(/^設定$/)`;
      const rectOf = () =>
        evaluate(`(() => {
          const r = ${settings}.getBoundingClientRect();
          return { left: Math.round(r.left), top: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom), vw: window.innerWidth, vh: window.innerHeight };
        })()`);
      const handleAt = (edge) =>
        evaluate(`(() => {
          const r = ${settings}.querySelector('[data-resize="${edge}"]').getBoundingClientRect();
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        })()`);
      /** 取っ手を、本物のマウスの操作（押す、動かす、離す）で、dx / dy だけ動かす。 */
      const dragHandle = async (edge, dx, dy) => {
        const p = await handleAt(edge);
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p.x, y: p.y }, sessionId);
        await send("Input.dispatchMouseEvent", { type: "mousePressed", x: p.x, y: p.y, button: "left", clickCount: 1 }, sessionId);
        for (const t of [0.5, 1]) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: p.x + dx * t, y: p.y + dy * t, button: "left", buttons: 1 }, sessionId);
        await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x + dx, y: p.y + dy, button: "left", clickCount: 1 }, sessionId);
      };
      const openSettings = async () => {
        await click(`__t.button(/^設定$/)`, "設定");
        await until(`!!${settings}`, "設定の画面");
      };
      const closeSettings = async () => {
        await click(`__t.all("button", ${settings}).find((b) => __t.name(b) === "閉じる")`, "設定を閉じる");
        await until(`!${settings}`, "設定の画面が閉じる");
      };
      await openSettings();
      const before = await rectOf();
      check(before.width === 1080 && before.height === 780 && before.vw > 1200 && Math.abs(before.left - (before.vw - 1080) / 2) <= 1, "設定の画面は、はじめは、スタイルシートの大きさ（1080 x 780）で、窓のまん中に出る", before);
      // 右下の角を、左上に 150 / 100 動かす。まん中に置いたまま、幅が 300、高さが 200 小さくなる。
      await dragHandle("se", -150, -100);
      const smaller = await rectOf();
      check(
        smaller.width === 780 && smaller.height === 580 && smaller.left + smaller.width / 2 === before.left + before.width / 2 && smaller.top + smaller.height / 2 === before.top + before.height / 2,
        "ダイアログの右下の角をドラッグすると、まん中に置いたまま、動かした分の 2 倍、大きさが変わる（つかんだ角が、マウスに付いてくる）",
        { before, smaller },
      );
      check(await evaluate(`!!${settings}`), "取っ手のドラッグでは、ダイアログは閉じない");
      // 窓を小さくする（500 x 400）。ダイアログは窓に収まり、閉じるボタンと、中のタブを押せる。
      await send("Emulation.setDeviceMetricsOverride", { width: 500, height: 400, deviceScaleFactor: 1, mobile: false }, sessionId);
      await until(`window.innerWidth === 500`, "窓が小さくなる");
      const tiny = await rectOf();
      const reachable = await evaluate(`(() => {
        const d = ${settings};
        const hit = (el) => {
          const r = el.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight && (top === el || el.contains(top));
        };
        const close = __t.all("button", d).find((b) => __t.name(b) === "閉じる");
        const body = d.querySelector(".dialog-body");
        return { close: hit(close), bodyHeight: Math.round(body.getBoundingClientRect().height), scrollable: [...d.querySelectorAll("*")].some((e) => e.scrollHeight > e.clientHeight + 1 && getComputedStyle(e).overflowY !== "visible") };
      })()`);
      check(
        tiny.left >= 0 && tiny.top >= 0 && tiny.right <= 500 && tiny.bottom <= 400 && tiny.width === 452 && tiny.height === 352,
        "窓を小さくすると、ダイアログは、窓に収まる大きさに縮む（窓からはみ出さない）",
        tiny,
      );
      check(reachable.close && reachable.bodyHeight > 100 && reachable.scrollable, "小さくした窓でも、閉じるボタンが窓の中にあって押せ、中身はスクロールして見られる", reachable);
      // 窓を、変えた大きさ（780 x 580）より少し小さい大きさにしても、収まる。
      await send("Emulation.setDeviceMetricsOverride", { width: 700, height: 1000, deviceScaleFactor: 1, mobile: false }, sessionId);
      await until(`window.innerWidth === 700`, "窓の幅が 700 になる");
      const narrow = await rectOf();
      check(narrow.width === 652 && narrow.height === 580, "窓の幅だけを小さくすると、幅だけが縮み、高さは、変えた大きさのまま", narrow);
      // 窓を戻すと、ドラッグで変えた大きさに戻る。
      await send("Emulation.clearDeviceMetricsOverride", {}, sessionId);
      await until(`window.innerWidth === ${before.vw}`, "窓が元の大きさに戻る");
      const restored = await rectOf();
      check(restored.width === 780 && restored.height === 580 && restored.left === smaller.left && restored.top === smaller.top, "窓を元の大きさに戻すと、ダイアログは、ドラッグで変えた大きさに戻る", restored);
      // 窓より大きくは、ドラッグできない。
      await dragHandle("e", 3000, 0);
      await dragHandle("s", 0, 3000);
      const max = await rectOf();
      check(max.width === max.vw - 48 && max.height === max.vh - 48 && max.left === 24 && max.top === 24, "窓の外までドラッグしても、ダイアログは、窓からまわりの余白を引いた大きさまでしか広がらない", max);
      // 左の端で、幅を小さくする。小さくできるのは、幅 320 まで。
      await dragHandle("w", 3000, 0);
      const min = await rectOf();
      check(min.width === 320 && min.height === max.height, "左の端のドラッグでは、幅だけが変わる。小さくできるのは、幅 320 まで", min);
      await dragHandle("sw", -240, -100);
      const chosen = await rectOf();
      check(chosen.width === 800 && chosen.height === max.height - 200, "左下の角のドラッグで、幅と高さを変えられる", chosen);
      // 閉じて開き直しても、変えた大きさで出る。ほかの種類のダイアログの大きさは、変わらない。
      await closeSettings();
      await openSettings();
      const reopened = await rectOf();
      check(reopened.width === chosen.width && reopened.height === chosen.height, "ダイアログを閉じて開き直すと、変えた大きさで出る", reopened);
      // ページを読み直しても（サーバー側に保存した画面の状態から）、変えた大きさで出る。
      await until(
        `fetch("/api/rpc/uiState", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ params: {} }) }).then((r) => r.json()).then((j) => j.result?.state?.dialogSizes?.settings?.width === 800)`,
        "変えた大きさが、サーバー側の画面の状態に保存される",
      );
      await send("Page.navigate", { url: `${jbase}/?token=${TOKEN}` }, sessionId);
      await until("document.readyState === 'complete'", "ページの読み込み");
      await evaluate(HELPERS);
      await until(`!!document.querySelector('[data-row="0"] .k-key')`, "読み直したあとに、表が出る", 60_000);
      await openSettings();
      const reloaded = await rectOf();
      check(reloaded.width === chosen.width && reloaded.height === chosen.height, "ページを読み直しても、変えた大きさで出る（サーバー側に保存した画面の状態から戻す）", reloaded);
      // 取っ手のダブルクリックで、元の大きさに戻る。
      const p = await handleAt("e");
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x: p.x, y: p.y, button: "left", clickCount: 1 }, sessionId);
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x, y: p.y, button: "left", clickCount: 1 }, sessionId);
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x: p.x, y: p.y, button: "left", clickCount: 2 }, sessionId);
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x, y: p.y, button: "left", clickCount: 2 }, sessionId);
      await until(`Math.round(${settings}.getBoundingClientRect().width) === 1080`, "元の大きさに戻る");
      const reset = await rectOf();
      check(reset.width === 1080 && reset.height === 780, "取っ手をダブルクリックすると、元の大きさ（1080 x 780）に戻る", reset);
      await closeSettings();
    }

    // ---- プラグインの設定: 設定の画面に、対象にする名前、プロンプト、単語帳をプロンプトに渡すかの欄が出る。除くフォルダを変えると、ツリーが変わる。
    {
      const settings = `__t.dialog(/^設定$/)`;
      const form = `document.querySelector('[role="dialog"] section[aria-label="プラグイン labeljson の設定"]')`;
      const field = (label) => `(() => { const l = [...${form}.querySelectorAll("label")].find((x) => x.textContent.trim() === ${JSON.stringify(label)}); return l?.querySelector("input, textarea, select") ?? (l?.htmlFor ? document.getElementById(l.htmlFor) : null); })()`;
      await click(`__t.button(/^設定$/)`, "設定");
      await until(`!!${settings}`, "設定の画面");
      await click(`__t.all('[role="tab"]', ${settings}).find((t) => t.textContent.trim() === "プラグイン設定")`, "「プラグイン設定」のタブ");
      await settingsPage("labeljson");
      await until(`!!${form}`, "labeljson の設定の欄が出る");
      const labels = await evaluate(`[...${form}.querySelectorAll("label")].map((l) => l.textContent.trim())`);
      check(
        JSON.stringify(labels) ===
          JSON.stringify(["対象ファイル名", "除外ファイル名", "対象フォルダ名", "除外フォルダ名", "単語帳として扱う名前", "一括生成の対象ステータス", "逆翻訳のプロンプト", "単語帳の訳語をプロンプトに渡す", "単語帳の指示文", "逆翻訳のモデル", "翻訳の判定のモデル", "推論レベル（effort）", "翻訳の判定のプロンプト"]),
        "設定の画面の「プラグインの設定」に、対象にする名前、まとめての生成で対象にするステータス、プロンプト、単語帳をプロンプトに渡すか、モデル、推論の強さの欄が出る",
        labels,
      );
      const kinds = await evaluate(`[${field("逆翻訳のプロンプト")}.tagName, ${field("単語帳の訳語をプロンプトに渡す")}.type, ${field("単語帳の訳語をプロンプトに渡す")}.checked, ${field("除外フォルダ名")}.value]`);
      check(JSON.stringify(kinds) === JSON.stringify(["TEXTAREA", "checkbox", true, "_*, .*, debug"]), "プロンプトは複数行の入力欄、単語帳を渡すかはチェック、除くフォルダには設定ファイルの値が入っている", kinds);
      await evaluate(`(__t.setValue(${field("除外フォルダ名")}, "_*, .*"), true)`);
      await click(`__t.button(/^設定を保存$/, ${form})`, "設定を保存");
      await untilFile(() => JSON.parse(readFileSync(path.join(jproject, "loc-studio-plugin-settings", "labeljson.json"), "utf8")).excludeDirs === "_*, .*", "設定ファイルに書かれる");
      // 保存のあと、欄は値を読み直す（そのあいだ、欄がいったん消える）。読み直して、保存のボタンが無効に戻るまで待つ。
      await until(`!!${form} && __t.button(/^設定を保存$/, ${form})?.disabled === true && ${field("除外フォルダ名")}?.value === "_*, .*"`, "保存が済む");
      await click(`__t.all("button", ${settings}).find((b) => __t.name(b) === "閉じる")`, "設定を閉じる");
      await until(`!${settings}`, "設定の画面が閉じる");
      await until(`${treeNames}.includes("debug")`, "ツリーに、debug のフォルダが出る");
      check(
        JSON.stringify(await evaluate(treeNames)) === JSON.stringify(["debug", "test.json", "glossary", "terms.json（用語集）", "scenario", "chapter01.json", "chapter02.json", "ui", "menu.json"]),
        "設定の画面で「除外フォルダ名」から debug を外すと、ツリーに debug のフォルダとファイルが出る",
        await evaluate(treeNames),
      );
    }
    const labelErrors = await evaluate(`__t.toasts().filter((t) => /できませんでした|失敗/.test(t))`);
    check(labelErrors.length === 0, "操作の途中で、失敗の通知は出ていない", labelErrors);

    // ---- 信頼の確認をしない設定（trust: "always"）: はじめての PC（信頼の記録がない）でも、確認の窓を出さずに開く。
    labelServer.kill();
    {
      const file = path.join(jproject, "loc-studio.project.json");
      const config = JSON.parse(readFileSync(file, "utf8"));
      config.trust = "always";
      writeFileSync(file, JSON.stringify(config, null, 2));
    }
    const sport = await freePort();
    const sbase = `http://127.0.0.1:${sport}`;
    labelServer = spawn(process.execPath, [launcher], {
      env: { ...jenv, PORT: String(sport), LOC_STUDIO_USER_DATA_DIR: path.join(tmp, "label-json-user-2") },
      stdio: ["ignore", "pipe", "pipe"],
    });
    labelServer.stdout.on("data", (d) => (serverLog += d));
    labelServer.stderr.on("data", (d) => (serverLog += d));
    for (let i = 0; ; i++) {
      try {
        await fetch(sbase);
        break;
      } catch {
        if (i > 100) throw new Error(`label-json の確認用のサーバー（2 つ目）が起動しませんでした:\n${serverLog.slice(-500)}`);
        await sleep(300);
      }
    }
    await send("Page.navigate", { url: `${sbase}/?token=${TOKEN}` }, sessionId);
    await until("document.readyState === 'complete'", "ページの読み込み");
    await evaluate(HELPERS);
    // 確認の窓のボタンは押さない。表が出るまで待つ。
    await until(`!!document.querySelector('[data-row="0"] .k-key')`, "確認なしで、表が出る", 60_000);
    const skipped = await evaluate(`(async () => {
      const info = await fetch("/api/rpc/info", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ params: {} }) }).then((r) => r.json());
      return { dialogs: document.querySelectorAll('[role="dialog"]').length, untrusted: info.result.untrustedPlugins, restricted: info.result.restricted === true, tree: __t.all(".tree-row").length };
    })()`);
    check(
      skipped.dialogs === 0 && skipped.untrusted === 0 && !skipped.restricted && skipped.tree > 0,
      '設定ファイルに trust: "always" と書いたプロジェクトは、信頼の記録のない PC でも、確認の窓を出さずに、プラグインを読み込んで開く',
      skipped,
    );
  }

  console.log("== Web モード（ログインと、役割による操作の絞り込み） ==");
  const web = prepareWebMode();
  const wport = await freePort();
  const wbase = `http://127.0.0.1:${wport}`;
  const wenv = { ...process.env, NODE_ENV: "production", PORT: String(wport), LOC_STUDIO_MODE: "web", LOC_STUDIO_SERVER_CONFIG: web.serverConfig, LOC_STUDIO_USER_DATA_DIR: web.data };
  for (const k of ["LOC_STUDIO_PROJECT", "LOC_STUDIO_LOCAL_TOKEN", "LOC_STUDIO_HOST"]) delete wenv[k];
  webServer = spawn(process.execPath, [launcher], { env: wenv, stdio: ["ignore", "pipe", "pipe"] });
  webServer.stdout.on("data", (d) => (serverLog += d));
  webServer.stderr.on("data", (d) => (serverLog += d));
  for (let i = 0; ; i++) {
    try {
      await fetch(wbase);
      break;
    } catch {
      if (i > 100) throw new Error(`Web モードのサーバーが起動しませんでした:\n${serverLog.slice(-500)}`);
      await sleep(300);
    }
  }
  await send("Page.navigate", { url: wbase }, sessionId);
  await until("document.readyState === 'complete' && !!document.querySelector('input[type=password]')", "ログインの画面");
  await evaluate(HELPERS);
  check(true, "ログインしていなければ、ログインの画面が出る");
  await evaluate(`(() => { const [name] = __t.all("input.input").filter((i) => i.type !== "password"); __t.setValue(name, "lqa1"); __t.setValue(document.querySelector("input[type=password]"), "lqa-pass-1234"); return true; })()`);
  await click(`__t.button(/^ログイン$/)`, "ログイン");
  await until(`!!document.querySelector('[data-row="0"] .k-key')`, "ログインして、表が出る", 60_000);
  check(true, "ログインすると、割り当てられたプロジェクトの表が出る（信頼の確認は出ない）");
  check((await evaluate(`__t.all(".badge").some((b) => b.textContent.trim().startsWith("LQA"))`)) === true, "上のバーに、役割の表示名（設定の label）が出る");
  const REASON = "この列は現在の役割では変更できません";
  check((await evaluate(`document.querySelector('[data-row="0"] .k-text').title`)) === REASON, "役割で変えられない列（本文）は、理由つきで変えられない");
  const rowsBtn = await evaluate(`[__t.button(/^＋ 行を追加$/), __t.button(/^行を削除/)].flatMap((b) => [b.disabled, b.title])`);
  check(
    JSON.stringify(rowsBtn) === JSON.stringify([true, "行の追加・削除とリソース作成は現在の役割では実行できません", true, "行の追加・削除とリソース作成は現在の役割では実行できません"]),
    "行の操作（追加と削除）は、理由つきで無効",
    rowsBtn,
  );
  check((await evaluate(`__t.button(/^リソースを作成$/).disabled`)) === true, "リソースの作成も無効");
  // 変えられる列（ステータス）は、選んで保存できる。
  await click(`__t.all('[data-row="0"] .k-enum button')[0]`, "ステータスのセル");
  await click(`__t.all('[role="listbox"] [role="option"]').find((o) => o.textContent.trim() === "作業中")`, "作業中");
  await until(`__t.all('[data-row="0"] .k-enum button')[0].textContent.trim().startsWith("作業中")`, "ステータスが変わる");
  check(true, "役割で変えられる列（ステータス）は、変えられる");
  // 本文のセルを開いても、編集欄は読み取り専用。
  await evaluate(`__t.all('[data-row="0"] .k-text')[1].dispatchEvent(new MouseEvent("dblclick", { bubbles: true })), true`);
  await until(`!!document.querySelector("#edit-textarea")`, "編集モーダルが開く");
  check((await evaluate(`document.querySelector("#edit-textarea").readOnly`)) === true, "本文の編集欄は読み取り専用");
  const webErrors = await evaluate(`__t.toasts().filter((t) => /できませんでした|失敗/.test(t))`);
  check(webErrors.length === 0, "操作の途中で、失敗の通知は出ていない", webErrors);

  console.log(failures === 0 ? "\nすべての確認に成功しました。" : `\n${failures} 件の確認に失敗しました。`);
  exitCode = failures === 0 ? 0 : 1;
} catch (err) {
  console.error(`\n途中で止まりました: ${err instanceof Error ? err.message : String(err)}`);
  try {
    console.error("画面の通知:", await evaluate(`window.__t ? __t.toasts() : []`));
    console.error("開いているダイアログ:", await evaluate(`[...document.querySelectorAll('[role="dialog"]')].map((d) => d.textContent.slice(0, 200))`));
  } catch {
    // ページに届かないときは、そのまま終わる
  }
} finally {
  // 自分が起動したブラウザとサーバーだけを止める。
  // ブラウザは、まず正常に閉じる。強制終了すると、子プロセスがプロフィールのファイルをしばらく掴んだままになり、
  // 一時フォルダを消せない（Windows で確かめた）。
  const browserExited = new Promise((resolve) => (browser.exitCode !== null ? resolve() : browser.once("exit", resolve)));
  await Promise.race([send("Browser.close").catch(() => undefined), sleep(3000)]);
  await Promise.race([browserExited, sleep(10_000)]);
  socket.close();
  if (browser.exitCode === null) browser.kill();
  server.kill();
  firstServer?.kill();
  llmServer?.kill();
  viewServer?.kill();
  labelServer?.kill();
  labelMock?.kill();
  mockLlm?.closeAllConnections();
  mockLlm?.close();
  webServer?.kill();
  // 止めたブラウザとサーバーがファイルを離すまで、消すのを繰り返す（Windows では、少し遅れて離す）。
  try {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 40, retryDelay: 250 });
  } catch (err) {
    console.error(`一時フォルダを消せませんでした。手で消してください: ${tmp}（${err instanceof Error ? err.message : String(err)}）`);
  }
}
process.exit(exitCode);
