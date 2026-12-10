import { parseArgs } from "node:util";

export const COMMANDS = ["init", "plugins", "tree", "validate", "whoami", "generate", "run", "status", "query", "glossary", "save", "set", "entry", "resource", "user", "member", "server", "help"] as const;
export type Command = (typeof COMMANDS)[number];

export type FailOn = "error" | "warning" | "info" | "never";

export interface CliOptions {
  command: Command;
  project?: string;
  appDir?: string;
  userDataDir?: string;
  json: boolean;
  languages?: string[];
  resources?: string;
  failOn: FailOn;
  maxIssues: number;
  user?: string;
  /** generate / run / set の位置引数（列 ID、アクション ID、セル ID と値）。 */
  args: string[];
  dryRun: boolean;
  keys?: string[];
  /** set の対象リソース（パスまたは ID）。 */
  resource?: string;
  /** run で cell / column 対象のアクションに使う列の ID。 */
  column?: string;
  /** entry add で、この行の後ろに足す。 */
  after?: string;
  /** entry add で入れる本文（言語 ID → 本文）。 */
  text?: Record<string, string>;
  /** entry / resource / user / member / server のサブコマンド（add、list、check など）。 */
  sub?: string;
  /** サーバー管理: データフォルダと設定ファイル。 */
  dataDir?: string;
  serverConfig?: string;
  displayName?: string;
  /** user add / user set */
  admin: boolean;
  noAdmin: boolean;
  enable: boolean;
  disable: boolean;
  passwordStdin: boolean;
  passwordEnv?: string;
  generate: boolean;
  yes: boolean;
  role?: string;
  /** query / run / generate: 条件式。 */
  where?: string;
  /** run / generate: 1 回にまとめる数（run は行、generate は生成器に渡す入力）。 */
  batchSize?: number;
  /** generate: キャッシュ済みのセルも、生成し直す。 */
  force: boolean;
  /** generate: この実行だけの値（--param キー=値。生成器が宣言したキー）。 */
  params?: Record<string, string>;
  /** query: 集計の区切り（欄）。 */
  groupBy?: string[];
  /** query: 数える条件（--count 見出し=式）。指定すると、集計の表を出力する。 */
  counts?: { label: string; where: string }[];
  /** query: 計算列（--calc 見出し=計算式、--percent 見出し=計算式）。指定すると、集計の表を出力する。 */
  calcs?: { label: string; expr: string; format?: "percent" }[];
  /** query: 言語ごとに集計する（集計の表を出力する）。 */
  perLanguage: boolean;
  /** query: 出力するセル（セルの ID）。 */
  columns?: string[];
  /** query: csv / tsv で書き出す（省略時は、読むための表示）。 */
  format?: "csv" | "tsv";
  /** query: 書き出し先のファイル（省略時は標準出力）。 */
  out?: string;
  /** query: 書き出すファイルの先頭に BOM を付ける。 */
  bom: boolean;
  /** query: 表示する行の数。 */
  limit?: number;
  /** glossary: この本文に出てくる用語だけを出す。 */
  find?: string;
  /** glossary: --find の本文の言語。 */
  language?: string;
  /** init: プロジェクトの名前。 */
  name?: string;
  /** init: 言語（ID と表示名）。最初の言語が原文。 */
  newLanguages?: { id: string; label?: string }[];
  /** init: すでにある CSV / TSV の、キーの列の見出し。 */
  keyColumn?: string;
  /** init: すでにある CSV / TSV の、言語ごとの本文の列の見出し。 */
  textColumns?: Record<string, string>;
  /** init: すでにある CSV / TSV の文字コード。 */
  encoding?: string;
  /** init: 進捗の列、レビューの列、同梱の検証を付けない。 */
  noStatus: boolean;
  noReview: boolean;
  noValidators: boolean;
}

/** 使い方の誤り。終了コード 2 で、メッセージだけを表示する。 */
export class UsageError extends Error {}

/** コマンドごとに使えるオプション。ほかのコマンドのオプションは誤りとして知らせる。 */
/** コマンドごとの位置引数の数（コマンド名を除く）。 */
const COMMAND_ARITY: Record<Command, { count: number; names: string }> = {
  init: { count: 0, names: "" },
  plugins: { count: 0, names: "" },
  tree: { count: 0, names: "" },
  validate: { count: 0, names: "" },
  whoami: { count: 0, names: "" },
  generate: { count: 1, names: "<columnId>" },
  run: { count: 1, names: "<actionId>" },
  status: { count: 0, names: "" },
  query: { count: 0, names: "" },
  glossary: { count: 0, names: "" },
  save: { count: 0, names: "" },
  set: { count: 2, names: "<cellId> <value>" },
  entry: { count: 0, names: "" },
  resource: { count: 0, names: "" },
  user: { count: 0, names: "" },
  member: { count: 0, names: "" },
  server: { count: 0, names: "" },
  help: { count: 0, names: "" },
};

/** サブコマンドを持つコマンドの、サブコマンドごとの位置引数の数（サブコマンドを除く）と書式。 */
const SUBCOMMANDS: Partial<Record<Command, Record<string, { count: number; names: string }>>> = {
  entry: {
    add: { count: 1, names: "<key>" },
    remove: { count: 0, names: "" },
    rename: { count: 2, names: "<key> <newKey>" },
  },
  resource: { create: { count: 1, names: "<path>" } },
  user: {
    list: { count: 0, names: "" },
    add: { count: 1, names: "<name>" },
    passwd: { count: 1, names: "<name>" },
    set: { count: 1, names: "<name>" },
    delete: { count: 1, names: "<name>" },
    logout: { count: 1, names: "<name>" },
  },
  member: {
    list: { count: 0, names: "" },
    set: { count: 2, names: "<project> <user>" },
    remove: { count: 2, names: "<project> <user>" },
  },
  server: { check: { count: 0, names: "" } },
};

const ADMIN_COMMON = ["data-dir", "server-config"];

const COMMAND_OPTIONS: Record<string, string[]> = {
  "user list": ADMIN_COMMON,
  "user add": [...ADMIN_COMMON, "display-name", "admin", "password-stdin", "password-env"],
  "user passwd": [...ADMIN_COMMON, "password-stdin", "password-env", "generate"],
  "user set": [...ADMIN_COMMON, "admin", "no-admin", "enable", "disable", "display-name"],
  "user delete": [...ADMIN_COMMON, "yes"],
  "user logout": ADMIN_COMMON,
  "member list": [...ADMIN_COMMON],
  "member set": [...ADMIN_COMMON, "role", "languages"],
  "member remove": ADMIN_COMMON,
  "server check": ADMIN_COMMON,
  init: ["name", "languages", "resource", "key-column", "text-columns", "encoding", "no-status", "no-review", "no-validators"],
  plugins: [],
  tree: [],
  validate: ["languages", "resources", "fail-on", "max-issues"],
  whoami: ["user"],
  generate: ["languages", "resources", "keys", "where", "batch-size", "dry-run", "force", "param", "user"],
  run: ["languages", "resources", "keys", "where", "batch-size", "column", "user"],
  status: ["languages", "resources", "user"],
  query: ["languages", "resources", "where", "group-by", "count", "calc", "percent", "per-language", "columns", "format", "out", "bom", "limit", "user"],
  glossary: ["languages", "find", "language", "user"],
  save: ["user"],
  set: ["resource", "keys", "user"],
  "entry add": ["resource", "after", "text", "user"],
  "entry remove": ["resource", "keys", "user"],
  "entry rename": ["resource", "user"],
  "resource create": ["user"],
  help: [],
};

export function parseCliArgs(argv: string[]): CliOptions {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        project: { type: "string" },
        "app-dir": { type: "string" },
        "user-data-dir": { type: "string" },
        json: { type: "boolean" },
        help: { type: "boolean" },
        languages: { type: "string" },
        resources: { type: "string" },
        "fail-on": { type: "string" },
        "max-issues": { type: "string" },
        user: { type: "string" },
        "dry-run": { type: "boolean" },
        keys: { type: "string" },
        resource: { type: "string" },
        column: { type: "string" },
        after: { type: "string" },
        text: { type: "string", multiple: true },
        "data-dir": { type: "string" },
        "server-config": { type: "string" },
        "display-name": { type: "string" },
        admin: { type: "boolean" },
        "no-admin": { type: "boolean" },
        enable: { type: "boolean" },
        disable: { type: "boolean" },
        "password-stdin": { type: "boolean" },
        "password-env": { type: "string" },
        generate: { type: "boolean" },
        yes: { type: "boolean" },
        role: { type: "string" },
        where: { type: "string" },
        "batch-size": { type: "string" },
        force: { type: "boolean" },
        param: { type: "string", multiple: true },
        "group-by": { type: "string" },
        count: { type: "string", multiple: true },
        calc: { type: "string", multiple: true },
        percent: { type: "string", multiple: true },
        "per-language": { type: "boolean" },
        columns: { type: "string" },
        format: { type: "string" },
        out: { type: "string" },
        bom: { type: "boolean" },
        limit: { type: "string" },
        find: { type: "string" },
        language: { type: "string" },
        name: { type: "string" },
        "key-column": { type: "string" },
        "text-columns": { type: "string" },
        encoding: { type: "string" },
        "no-status": { type: "boolean" },
        "no-review": { type: "boolean" },
        "no-validators": { type: "boolean" },
      },
    });
  } catch (err) {
    throw new UsageError(err instanceof Error ? err.message : String(err));
  }
  const { values, positionals } = parsed;

  let command: Command;
  let sub: string | undefined;
  if (values.help || positionals.length === 0) {
    command = "help";
  } else {
    const name = positionals[0] as string;
    if (!(COMMANDS as readonly string[]).includes(name)) {
      throw new UsageError(`不明なコマンドです: ${name}`);
    }
    command = name as Command;
    let arity = COMMAND_ARITY[command];
    let rest = positionals.slice(1);
    const subs = SUBCOMMANDS[command];
    if (subs) {
      sub = rest[0];
      if (sub === undefined) throw new UsageError(`${command} コマンドにはサブコマンドが必要です（${Object.keys(subs).join(" / ")}）。`);
      const spec = subs[sub];
      if (!spec) throw new UsageError(`不明なサブコマンドです: ${command} ${sub}（${Object.keys(subs).join(" / ")}）`);
      arity = spec;
      rest = rest.slice(1);
    }
    if (rest.length > arity.count) {
      throw new UsageError(`余計な引数があります: ${rest.slice(arity.count).join(" ")}`);
    }
    if (rest.length < arity.count) {
      throw new UsageError(`${command} コマンドには ${arity.names} が必要です。`);
    }
  }

  if (command !== "help") {
    const key = sub !== undefined ? `${command} ${sub}` : command;
    const allowed = new Set(COMMAND_OPTIONS[key]);
    for (const name of Object.values(COMMAND_OPTIONS).flat()) {
      if ((values as Record<string, unknown>)[name] !== undefined && !allowed.has(name)) {
        throw new UsageError(`オプション --${name} は ${key} コマンドでは使えません。`);
      }
    }
  }

  const failOn = values["fail-on"] ?? "error";
  if (!["error", "warning", "info", "never"].includes(failOn)) {
    throw new UsageError(`--fail-on には error / warning / info / never のいずれかを指定してください: ${failOn}`);
  }
  let maxIssues = 200;
  if (values["max-issues"] !== undefined) {
    const n = Number(values["max-issues"]);
    if (!Number.isInteger(n) || n < 0) {
      throw new UsageError(`--max-issues には 0 以上の整数を指定してください: ${values["max-issues"]}`);
    }
    maxIssues = n;
  }

  const options: CliOptions = {
    command,
    json: values.json === true,
    failOn: failOn as FailOn,
    maxIssues,
    args: positionals.slice(sub !== undefined ? 2 : 1),
    dryRun: values["dry-run"] === true,
    force: values.force === true,
    admin: values.admin === true,
    noAdmin: values["no-admin"] === true,
    enable: values.enable === true,
    disable: values.disable === true,
    passwordStdin: values["password-stdin"] === true,
    generate: values.generate === true,
    yes: values.yes === true,
    bom: values.bom === true,
    noStatus: values["no-status"] === true,
    noReview: values["no-review"] === true,
    noValidators: values["no-validators"] === true,
    perLanguage: values["per-language"] === true,
  };
  const list = (value: string): string[] => value.split(",").map((s) => s.trim()).filter((s) => s !== "");
  if (values.where !== undefined) options.where = values.where;
  if (values.param !== undefined) {
    const params: Record<string, string> = {};
    for (const raw of values.param) {
      const at = raw.indexOf("=");
      if (at <= 0) throw new UsageError(`--param は「キー=値」の形で指定してください: ${raw}`);
      params[raw.slice(0, at)] = raw.slice(at + 1);
    }
    options.params = params;
  }
  if (values["batch-size"] !== undefined) {
    const n = Number(values["batch-size"]);
    if (!Number.isInteger(n) || n < 1) throw new UsageError(`--batch-size には 1 以上の整数を指定してください: ${values["batch-size"]}`);
    options.batchSize = n;
  }
  if (values["group-by"] !== undefined) options.groupBy = list(values["group-by"]);
  if (values.count !== undefined) {
    options.counts = values.count.map((raw) => {
      const at = raw.indexOf("=");
      if (at <= 0 || raw.slice(at + 1).trim() === "") throw new UsageError(`--count は「見出し=条件式」の形で指定してください（例: --count "未翻訳=text@ko is empty"）: ${raw}`);
      return { label: raw.slice(0, at).trim(), where: raw.slice(at + 1) };
    });
  }
  if (values.calc !== undefined || values.percent !== undefined) {
    const parse = (name: "calc" | "percent", raw: string): { label: string; expr: string; format?: "percent" } => {
      const at = raw.indexOf("=");
      if (at <= 0 || raw.slice(at + 1).trim() === "") throw new UsageError(`--${name} は「見出し=計算式」の形で指定してください（例: --${name} "翻訳率=翻訳済み / rows"）: ${raw}`);
      return { label: raw.slice(0, at).trim(), expr: raw.slice(at + 1).trim(), ...(name === "percent" ? { format: "percent" as const } : {}) };
    };
    // 表の列は、--calc の列、--percent の列の順に並ぶ。
    options.calcs = [...(values.calc ?? []).map((raw) => parse("calc", raw)), ...(values.percent ?? []).map((raw) => parse("percent", raw))];
  }
  if (values.columns !== undefined) options.columns = list(values.columns);
  if (values.format !== undefined) {
    if (values.format !== "csv" && values.format !== "tsv") throw new UsageError(`--format には csv か tsv を指定してください: ${values.format}`);
    options.format = values.format;
  }
  if (values.out !== undefined) options.out = values.out;
  if (values.find !== undefined) options.find = values.find;
  if (values.language !== undefined) options.language = values.language;
  if ((options.find === undefined) !== (options.language === undefined)) throw new UsageError("--find と --language は一緒に指定してください（--language は --find の本文の言語）。");
  if (values.limit !== undefined) {
    const n = Number(values.limit);
    if (!Number.isInteger(n) || n < 0) throw new UsageError(`--limit には 0 以上の整数を指定してください: ${values.limit}`);
    options.limit = n;
  }
  if ((options.out !== undefined || options.bom) && options.format === undefined) throw new UsageError("--out と --bom は --format csv か --format tsv と一緒に指定してください。");
  if (options.format !== undefined && options.json) throw new UsageError("--format と --json は同時に指定できません。");
  if ((options.counts !== undefined || options.calcs !== undefined || options.perLanguage) && (options.limit !== undefined || options.columns !== undefined)) {
    throw new UsageError("--count、--calc、--percent、--per-language は集計の表を出力するので、行を出力する --limit と --columns とは同時に指定できません。");
  }
  if (sub !== undefined) options.sub = sub;
  if (values["data-dir"] !== undefined) options.dataDir = values["data-dir"];
  if (values["server-config"] !== undefined) options.serverConfig = values["server-config"];
  if (values["display-name"] !== undefined) options.displayName = values["display-name"];
  if (values["password-env"] !== undefined) options.passwordEnv = values["password-env"];
  if (values.role !== undefined) options.role = values.role;
  const conflict = (a: boolean, b: boolean, an: string, bn: string): void => {
    if (a && b) throw new UsageError(`${an} と ${bn} は同時に指定できません。`);
  };
  conflict(options.admin, options.noAdmin, "--admin", "--no-admin");
  conflict(options.enable, options.disable, "--enable", "--disable");
  if ([options.passwordStdin, options.passwordEnv !== undefined, options.generate].filter(Boolean).length > 1) {
    throw new UsageError("--password-stdin、--password-env、--generate は 1 つだけ指定できます。");
  }
  if (values.keys !== undefined) options.keys = values.keys.split(",").map((s) => s.trim()).filter((s) => s !== "");
  if (values.resource !== undefined) options.resource = values.resource;
  if (values.after !== undefined) options.after = values.after;
  if (values.text !== undefined) {
    // --text <言語 ID>=<本文> を、言語ごとに 1 つずつ書く。本文に "=" があってもよい（最初の "=" で分ける）。
    options.text = {};
    for (const item of values.text) {
      const at = item.indexOf("=");
      if (at <= 0) throw new UsageError(`--text は <言語 ID>=<本文> の形で指定してください: ${item}`);
      options.text[item.slice(0, at)] = item.slice(at + 1);
    }
  }
  if (values.column !== undefined) options.column = values.column;
  if (values.project !== undefined) options.project = values.project;
  if (values["app-dir"] !== undefined) options.appDir = values["app-dir"];
  if (values["user-data-dir"] !== undefined) options.userDataDir = values["user-data-dir"];
  if (values.languages !== undefined) {
    options.languages = values.languages.split(",").map((s) => s.trim()).filter((s) => s !== "");
  }
  if (command === "init") {
    // init の --languages は <ID>=<表示名> を並べる（表示名は省ける）。最初の "=" で分ける。
    const pairs = (value: string, what: string): [string, string | undefined][] =>
      list(value).map((item) => {
        const at = item.indexOf("=");
        if (at === 0) throw new UsageError(`${what} は <言語 ID>=<値> の形で指定してください: ${item}`);
        return at < 0 ? [item, undefined] : [item.slice(0, at).trim(), item.slice(at + 1).trim()];
      });
    if (values.languages === undefined || list(values.languages).length === 0) {
      throw new UsageError("init には --languages が必要です（例: --languages ja=日本語,en=English。最初の言語が原文）。");
    }
    options.newLanguages = pairs(values.languages, "--languages").map(([id, label]) => (label !== undefined && label !== "" ? { id, label } : { id }));
    delete options.languages;
    if (values.name !== undefined) options.name = values.name;
    if (values["key-column"] !== undefined) options.keyColumn = values["key-column"];
    if (values["text-columns"] !== undefined) {
      options.textColumns = {};
      for (const [id, header] of pairs(values["text-columns"], "--text-columns")) {
        if (header === undefined || header === "") throw new UsageError(`--text-columns は <言語 ID>=<見出し> の形で指定してください: ${id}`);
        options.textColumns[id] = header;
      }
    }
    if (values.encoding !== undefined) options.encoding = values.encoding;
  }
  if (values.resources !== undefined) options.resources = values.resources;
  if (values.user !== undefined) options.user = values.user;
  return options;
}

/** `**`・`*`・`?` だけを扱う簡易のグロブ。パスの区切りは "/"。 */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i] as string;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        i++;
        if (glob[i + 1] === "/") {
          i++;
          re += "(?:.*/)?"; // 0 個以上のフォルダ
        } else {
          re += ".*";
        }
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else {
      re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(`^${re}$`);
}

export const USAGE = `loc-studio — ゲーム向けローカライゼーションテキスト管理ツール（コマンドライン）

使い方:
  loc-studio <コマンド> [オプション]

コマンド:
  init       新しいプロジェクトを作成する（設定ファイル loc-studio.project.json を書き込む）
  plugins    読み込まれたプラグイン、登録された実装、探したフォルダを表示する
  tree       リソースのツリーをエントリ数とフォーマット付きで表示する
  validate   プロジェクトを検証する（問題があれば終了コード 1）
  whoami     解決されたユーザー名とその出所、ローカル設定のパスを表示する
  generate <columnId>      生成列（逆翻訳など）をプロジェクト全体または一部に実行する（失敗があれば終了コード 1）
  run <actionId>           アクションをリソースに対して実行する（失敗があれば終了コード 1）
  status     リソースごとの件数、未保存、問題、列ごと・言語ごとの進捗を表示する
  query      リソースをまたいで条件に一致する行を数えて集計し、CSV / TSV に書き出す
  glossary   用語集（用語集のリソースの行、用語の印の付いた行、用語ソースの用語）を表示する
  save       未保存の本文をすべてリソースに書き込む（競合があれば終了コード 1）
  set <cellId> <値>        セルの値を複数行へ一括で設定する（例: set textStatus@ko done --resource Assets/Text/chapter01.csv --keys A,B）
  entry <add|remove|rename>  行の追加・削除とキーの変更（すぐにリソースへ書き込む）
  resource create <path>   行のない新しいリソースを作成する
  user <list|add|passwd|set|delete|logout>   サーバーのアカウントを管理する（Web モード。サーバーのマシンで実行する）
  member <list|set|remove>                   プロジェクトごとの役割を管理する（同上）
  server check   サーバーの設定、DB、プロジェクトのフォルダを確認する（問題があれば終了コード 1）
  help       この説明を表示する

共通オプション:
  --project <dir>         プロジェクトのフォルダ（既定: カレントディレクトリ）
  --app-dir <dir>         アプリのフォルダ。その中の plugins/ を読み込む（既定: 環境変数 LOC_STUDIO_APP_DIR）
  --user-data-dir <dir>   個人の設定フォルダ。その中の plugins/ を読み込む（既定: ローカル設定ファイルのあるフォルダ）
  --json                  機械可読の JSON で出力する
  --help                  この説明を表示する

init のオプション（--project のフォルダに作成する。フォルダがなければ作成する。すでにプロジェクトのあるフォルダには作成しない）:
  --languages <a=名前,b=名前>  言語の ID と表示名（必須。表示名は省略できる。最初の言語を原文にして、ほかの言語をそこから翻訳する）
  --name <text>           プロジェクトの名前（既定: フォルダの名前）
  --resource <path>       最初のファイルも作成する（例: text/main.csv。キーと言語ごとの列だけを持つ、行のないファイル）
  --key-column <見出し>   既存の CSV / TSV のキーの列（既定: 先頭の列）
  --text-columns <a=見出し,b=見出し>  既存の CSV / TSV の言語ごとの本文の列（既定: 言語 ID と同じ見出しの列）
  --encoding <名前>       既存の CSV / TSV の文字コード（auto | utf-8 | utf-16le | utf-16be | shift_jis。既定: auto）
  --no-status / --no-review / --no-validators   進捗の列、レビューの列、同梱の検証（空白、未翻訳）を付けない

validate のオプション:
  --languages <a,b>       検証する言語 ID（カンマ区切り）
  --resources <glob>      検証するリソースのパス（** * ? が使える。例: "**/ui.csv"）
  --fail-on <重さ>        error | warning | info | never（既定: error）。この重さ以上があれば終了コード 1
  --max-issues <n>        表示する問題の数（既定: 200。集計は常に全件）

whoami のオプション:
  --user <name>           ユーザー名を指定する（環境変数 LOC_STUDIO_USER より優先）

generate のオプション:
  --resources <glob>      対象のリソース（指定すると 1 リソースにつき 1 ジョブ。省略時はプロジェクト全体で 1 ジョブ）
  --languages <a,b>       対象の言語 ID
  --keys <k1,k2>          対象のキー（そのキーの行だけを生成する。--where とは併用できない）
  --where <式>            条件に一致する行だけを生成する（式は query と同じ。例: "mt@ko is empty"）
  --batch-size <n>        生成器に 1 回で渡す件数（省略時は生成器の既定。同梱の llm.translate / llm.evaluate は 1 件ずつ）
  --force                 キャッシュ済みのセルも再生成する（結果を新しい結果で置き換える）
  --param <キー=値>       今回の実行のみの値（生成器が宣言したキー。プロンプト、モデルなど）。複数指定できる。使えるキーは、誤ったキーを指定すると表示される
  --dry-run               件数（全体 / キャッシュ済み / 実行する分。対象外のセルがあれば次の行にその数）だけ表示して終了する（生成器は呼ばない）

run のオプション:
  --resources <glob>      対象のリソース
  --languages <a,b>       対象の言語 ID（cell / column 対象は列 × 言語のセルごとに実行）
  --keys <k1,k2>          対象のキー（cell / row / selection 対象。省略時は全行）
  --where <式>            条件に一致する行だけを対象にする（cell / row / selection 対象。式は query と同じ。--keys とは併用できない）
  --batch-size <n>        1 回の呼び出しにまとめる行数（既定は 1 行ずつ。2 以上は行をまとめて受け取れるアクションだけ）
  --column <id>           cell / column 対象のアクションで使う列（省略時はアクションの columns）

query のオプション:
  --where <式>            条件式（例: "textStatus@ko = done and text@ko is empty"。書き方は docs/QUERY.md）。省略時はすべての行
  --resources <glob>      対象のリソース
  --languages <a,b>       対象の言語 ID（式の "@any" / "@all" と、出力する列の言語。省略時はすべての言語）
  --group-by <欄,欄>      集計の区切り（例: textStatus@ko、resource、issues@ko）。値ごとの行数と原文の量を出力する
  --count <見出し=式>     条件に一致する行のうち、この式にも一致する行の数を、集計の表の列として出力する（複数指定できる。
                          例: --count "未翻訳=text@ko is empty"）。指定すると、集計の表を出力する
  --calc <見出し=計算式>  集計の表に、計算列を足す（複数指定できる）。計算式には、rows / characters / words、--count の見出し、
                          ほかの計算列の見出し、+ - * / とかっこ、total(式)（合計の行の値）、subtotal(式)（先頭の列の値が同じ行を
                          合わせた値）が書ける。例: --calc "残り=rows - 翻訳済み"
  --percent <見出し=計算式>  --calc と同じ計算列を、百分率で出す（例: --percent "翻訳率=翻訳済み / rows"）。--calc の列のあとに並ぶ
  --per-language          言語ごとに集計する（--languages の言語を 1 つずつ見る。式と --group-by の、言語を省いた列は、その言語の列になる）
  --limit <n>             表示する行数（既定: 0。件数と集計だけを出力する）
  --format <csv|tsv>      条件に一致する行（--group-by があれば集計）を CSV / TSV で出力する
  --columns <a,b>         出力するセルの ID（例: text@ja,text@ko,textStatus@ko。省略時は対象言語のすべての列）
  --out <file>            --format の出力先のファイル（省略時は標準出力）
  --bom                   --format の出力の先頭に BOM を付ける（表計算ソフトで開くとき）

glossary のオプション:
  --languages <a,b>       表示する表記の言語 ID（省略時はすべての言語）
  --find <本文> --language <id>
                          その本文（言語は --language）に含まれる用語だけを出現順に表示する

set のオプション:
  --resource <path>       対象のリソース（パスまたは ID）。必須
  --keys <k1,k2>          対象のキー。必須

entry のオプション:
  entry add <key> --resource <path> [--after <key>] [--text <言語 ID>=<本文> ...]
                          行を追加する。--after を省略すると末尾。--text は言語ごとに繰り返せる
  entry remove --resource <path> --keys <k1,k2>
                          行を削除する（ステータスなどの記録は残り、同じキーの行を追加し直すと戻る）
  entry rename <key> <newKey> --resource <path>
                          キーを変更する（ステータス、レビュー、履歴、未保存の編集は新しいキーに引き継ぐ）

サーバー管理（user / member / server check）の共通オプション:
  --data-dir <dir>        サーバーのデータフォルダ（環境変数 LOC_STUDIO_USER_DATA_DIR と同じ意味）
  --server-config <file>  サーバーの設定ファイル（既定: LOC_STUDIO_SERVER_CONFIG、なければ <データフォルダ>/server.json）
  server check は Web サーバーと同じ開き方（環境変数 LOC_STUDIO_APP_DIR のアプリのフォルダを含む）で確認する。
  サーバーの DB を直接開くので、サーバーのマシンで実行する。管理者の権限で動く。パスワードをコマンドラインの引数で渡すことはできない。

user のオプション:
  user list                                  アカウントの一覧
  user add <name> [--display-name <text>] [--admin] [--password-stdin | --password-env <VAR>]
                                             追加する。パスワードの指定がなければ、ランダムに生成して 1 回だけ表示する
  user passwd <name> (--password-stdin | --password-env <VAR> | --generate)
                                             パスワードを変更する（そのユーザーのセッションは無効になる）
  user set <name> [--admin | --no-admin] [--enable | --disable] [--display-name <text>]
  user delete <name> --yes                   削除する
  user logout <name>                         そのユーザーのセッションをすべて無効にする
  ユーザー名は小文字にそろえる。英数字で始まり、英数字と . _ @ - だけの 1〜64 文字（member のユーザー名も同じ）。
  最後の有効な管理者は、削除・無効化・管理者の解除ができない。

member のオプション:
  member list [--project <id>]               割り当ての一覧（--project はこのコマンドではプロジェクトの ID）
  member set <project> <user> --role <役割の ID> [--languages a,b]
  member remove <project> <user>

generate / run / status / query / save / set は、画面と同じサービス層を通るので、キャッシュと履歴を画面と共有する。
どれも --user <name> で記録に残すユーザー名を指定できる（履歴の by）。値が - で始まるときは -- の後ろに書く。

環境変数:
  LOC_STUDIO_APP_DIR      --app-dir の既定
  LOC_STUDIO_PLUGIN_DIRS  プラグインを探す追加のフォルダ
  LOC_STUDIO_SETTINGS     ローカル設定ファイルのパス
  LOC_STUDIO_USER         ユーザー名
  LOC_STUDIO_SDK_PATH     プラグインが import する SDK の入口（テストなどで使う）
  LOC_STUDIO_DEBUG        設定するとエラー時にスタックトレースも表示する

終了コード: 0 正常 / 1 検証の問題・プラグインの読み込み失敗・生成やアクションの失敗・保存の競合 / 2 使い方の誤り・プロジェクトを開けない・対象が見つからない
`;
