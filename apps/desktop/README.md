# @loc-studio/desktop

Electron のシェルです。Web アプリ（`apps/web`）の standalone ビルドを `127.0.0.1` の空きポートで子プロセスとして起動し、`BrowserWindow` に表示します（ローカルモード）。

配布物は実行ファイルを起動するだけで動作します。内部サーバーはアプリ自身が起動し、終了時に停止します。別途サーバーを用意する必要はなく、外部にも接続しません（プロジェクトの設定やプラグインが LLM などの外部サービスを使う場合を除きます）。データはプロジェクトフォルダと、その PC のユーザー設定フォルダ（SQLite）に保存します。

## 使い始め

- 初回起動時（開くプロジェクトがないとき）はスタート画面が表示されます。「新しいプロジェクトを作成…」でフォルダと言語を選んでプロジェクトを作成するか、既存のプロジェクトフォルダを開きます（[docs/GETTING-STARTED.md の 5 章](../../docs/GETTING-STARTED.md#5-プロジェクトを一から作る)）。
- 次回以降の起動では、最後に開いたプロジェクトが開きます。開いていたリソース、絞り込み、並べ替えなども復元されます。
- メニュー「ファイル」には、「新しいプロジェクト…」（Ctrl+N）、「プロジェクトを開く…」（Ctrl+O）、「最近使ったプロジェクト」があります。

## 方式とバージョン

Electron のバージョンは `apps/desktop/package.json` で 45.3.2 に固定しています（範囲で指定すると、electron-builder がバージョンを決定できずに停止します）。サーバーは Electron 同梱の Node で動作するため、その Node が `node:sqlite` に必要な 22.13 以上でなければなりません。Electron 45.3.2 に同梱されている Node は 24.22.2 で、`node:sqlite` を読み込めます（配布物の実行ファイルで確認しました）。

サーバーは Electron 自身の Node（`ELECTRON_RUN_AS_NODE=1`）で、`resources/watchdog.cjs` を `--require` して `launch.mjs` を起動します。`launch.mjs` は `server.js` を同じプロセスに読み込むため、子プロセスは 1 つです。親プロセスが強制終了されると標準入力が閉じ、watchdog がそのプロセスを終了させます。

## 起動の合言葉

起動のたびに `crypto.randomBytes(32)` の base64url を起動トークン（合言葉）として生成し、`LOC_STUDIO_LOCAL_TOKEN` として子プロセスに渡します。ウィンドウは最初だけ `http://127.0.0.1:<port>/?token=<合言葉>` を開きます。画面側がトークンを HttpOnly、SameSite=Strict のクッキーに交換し、URL から取り除きます。以降の遷移はトークンなしの URL で行われます。

起動待ちでは `/api/session` にトークンなしでリクエストし、401 を「起動している」とみなします（500 や接続拒否の場合は待ち続けます）。サーバーの出力は、トークンと `?token=` の値を `[token]` に置き換えてから保持し、エラーダイアログにもその文字列を使います。

子プロセスの環境変数は許可リスト方式です。PATH、HOME、`SystemRoot` などの OS の基本設定、`LC_*`、`XDG_*`、プロキシと証明書の設定、`LOC_STUDIO_PLUGIN_DIRS`、`LOC_STUDIO_SETTINGS`、`LOC_STUDIO_SECRET_*` だけを引き継ぎます。それ以外（`LOC_STUDIO_MODE`、`LOC_STUDIO_HOST`、`LOC_STUDIO_ALLOW_REMOTE_LOCAL`、`LOC_STUDIO_SERVER_CONFIG`、`LOC_STUDIO_ALLOWED_HOSTS`、`LOC_STUDIO_INTERNAL_SECRET`、`LOC_STUDIO_BIND_HOST`、`LOC_STUDIO_ADMIN_*`、`HOSTNAME`、`NODE_OPTIONS` など）は渡しません。そのうえで `LOC_STUDIO_MODE=local`、`PORT`、`LOC_STUDIO_DESKTOP=1`、`LOC_STUDIO_APP_DIR`、`LOC_STUDIO_USER_DATA_DIR` を設定し、プロジェクトがあれば `LOC_STUDIO_PROJECT` も設定します。

ウィンドウは `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true` です。アプリのオリジン以外への移動（リダイレクトを含む）と `window.open` は拒否し、http と https の外部リンクだけをシステムのブラウザで開きます。`<webview>` の追加と、権限の要求・確認は拒否します。

## 開発

```
npm run build:web      # 先に Web アプリをビルドします（自動では行いません）
npm run build:desktop  # tsc で dist/ に出力します
npm run start:desktop  # electron .（フォルダを引数に渡すと、そのプロジェクトを開きます）
```

開くプロジェクトは、コマンドライン引数、なければ前回開いたプロジェクト（`<userData>/web-session.json`）の順で決まります。どちらもなければスタート画面が表示されます。

## メニューからの操作

メニューの「新しいプロジェクト…」「プロジェクトを開く…」「最近使ったプロジェクト」と、2 つ目の起動に渡したフォルダは、ページを再読み込みせずに画面へ通知します。main は `webContents.send("loc-studio:command", { type: "open", path } | { type: "new" })` で送信し、preload の `window.locStudio.onCommand(handler)` が画面（`apps/web/components/App.tsx`）に渡します。画面側の受信準備が整う前に届いた操作は、preload が最後の 1 つを保持しておき、準備が整った時点で渡します。

以前は、選択したフォルダを `?project=` に付けてページを再読み込みしていました。画面は読み込みのたびに起動時のプロジェクトを開くため、起動時にプロジェクトがあると、選択したプロジェクトが開きませんでした。

画面は、プロジェクトを開いたあと、または作成したあとに `window.locStudio.projectsChanged()` を呼び出し、main が「最近使ったプロジェクト」を再構築します。IPC は、内部サーバーのページからの呼び出しだけを受け付けます。

## コマンドライン（loc-studio-cli）

配布物には CLI（[docs/CLI.md](../../docs/CLI.md)）も含まれています。配布物フォルダの `loc-studio-cli.cmd`（macOS と Linux は `loc-studio-cli`）が、配布物の Electron を Node.js として動かし（`ELECTRON_RUN_AS_NODE=1`）、`resources/server/apps/cli/dist/index.js` を実行します。画面を表示せずに、検証、進捗の取得、生成列の生成（結果は DB に残ります）、条件に一致する行の取得ができます。

```bat
loc-studio-cli.cmd validate --project C:\work\MyGame --json
```

- CLI 本体（`apps/cli/dist`）は、`scripts/stage-server.mjs` が `build/server/apps/cli` にコピーします。依存は内部サーバーと同じ `resources/server/node_modules` で解決します。
- `scripts/after-pack.cjs` は、配布物に `apps/cli/dist/index.js` がない場合、パッケージングを失敗させます。
- 起動スクリプトは `resources/loc-studio-cli.cmd` と `resources/loc-studio-cli` です（`package.json` の `extraFiles` で配布物フォルダの直下に配置します）。


## 配布物の作成

```
npm run build:web && npm run dist:desktop
```

`scripts/stage-server.mjs` が `apps/web/.next/standalone`（`launch.mjs` と静的ファイルがあること）を `build/server` にコピーし、`node_modules` のシンボリックリンクを実体に置き換えます。パッケージングの最後に、`scripts/after-pack.cjs`（electron-builder の `afterPack`）が `build/server` を配布物の `resources/server` にコピーします。`extraResources` に任せると、electron-builder が `node_modules` フォルダを除外してしまい、サーバーが起動しない配布物になるためです。コピー後に、起動とプラグインの読み込みに必要なファイル（`next`、`react`、`jiti`、`@loc-studio/sdk` など）が揃っているかを確認し、欠けていれば配布物を作成せずに失敗します。

サービス層（`@loc-studio/*`）の依存（`acorn`、`acorn-walk`、`pg` と、その先の依存）は、`npm run build:web` の最後に standalone の `node_modules` へ追加しています（`apps/web/scripts/copy-static.mjs` と `scripts/standalone-deps.cjs`）。Next の standalone は画面のコードが import するものしか収集せず、サービス層は実行時に Node が読み込むためです。`after-pack.cjs` は、配布物の中だけでこれらの依存を解決できるかを確認し（上位階層の `node_modules` は参照しません）、解決できないものがあれば配布物を作成せずに失敗します。

0.2.0 までの配布物には、これらの依存が含まれていませんでした。リポジトリの外に置くと、内部サーバーが `Cannot find package 'acorn'` で失敗し、プロジェクトを 1 つも開けません（2026-11-16 に、0.2.0 の zip を展開して確認しました）。リポジトリ内の `release/win-unpacked` を直接起動すると、上位階層の `node_modules` で解決されて動作するため、気づきにくい不具合です。

出力先は `apps/desktop/release/` です。対象は Windows（nsis、zip、dir）、macOS（dmg）、Linux（AppImage）です。署名は設定していないため、配布物は署名なしです。アプリのアイコンも設定していないため、Electron の既定のアイコンになります。

作成した配布物は、次のコマンドで起動して確認します。展開済みのフォルダ（Windows は `release/win-unpacked`）をリポジトリ外の一時フォルダにコピーして起動します（利用者の PC と同じく、リポジトリの `node_modules` が見えない場所で動かすためです）。プロジェクトを渡さない初回起動から新しいプロジェクトを作成するまで、メニューの操作、プラグインをあとから配置して読み込まれるまでを確認します。メニューは、メインプロセスにデバッガー（`--inspect`）で接続し、項目の `click` を呼び出して操作します。画面を表示できる環境が必要です。

```
npm run check:desktop
```

## プラグインフォルダ

プラグインは、配布物を作り直さずに追加できます。プラグインのファイル（`.ts` のままで構いません）をプラグインフォルダに置き、画面の「プラグイン」の一覧で「プラグインを再読み込み」を押すと読み込まれます。アプリを再起動しても読み込まれます。配置場所は次の 3 つです（[docs/plugins/loading.md](../../docs/plugins/loading.md)）。

- アプリの隣の `plugins` フォルダ（下の表）。その PC でこのアプリが開くすべてのプロジェクトに適用されます。信頼確認なしで読み込みます。
- プロジェクトの `loc-studio-plugins/`。プロジェクトと一緒に共有できます。初めて読み込むときと、書き換えたあとに信頼確認が表示されます。
- ユーザー設定フォルダの `plugins`。その人の PC だけで使われます。同じく信頼確認が表示されます。

アプリの隣の `plugins` フォルダは、存在しなければ起動時に作成します（作成できない場所でも起動は続行します）。「ヘルプ > プラグインフォルダを開く」でも開けます。インストーラーで導入したアプリを更新またはアンインストールしたときに、このフォルダの中身が残るかどうかは確認していません。消えると困るプラグインは、プロジェクトフォルダかユーザー設定フォルダに置いてください。

| OS | 場所 |
| --- | --- |
| Windows | `loc-studio.exe` のあるフォルダの `plugins`（ポータブル版は元の exe のフォルダ） |
| macOS | `loc-studio.app` を置いたフォルダの `plugins`（`.app` の中ではありません） |
| Linux | AppImage 本体のあるフォルダの `plugins` |
| 開発時 | `apps/desktop/plugins` |

設定フォルダ（`userData`）は「ヘルプ > 設定フォルダを開く」で開けます。

## 確認したこと

実行して確認したことは次のとおりです。

- `npx tsc -p apps/desktop` が通ります。
- `npx vitest run apps/desktop` が通ります。空きポート、appDir、環境変数の許可リスト、トークンの生成、起動待ち、URL、メニュー（「新しいプロジェクト…」を含む）、トークンの置き換え、watchdog、配布物へのサーバーのコピー、配布物の中だけで依存を解決できるかの確認（`after-pack.cjs`、`scripts/standalone-deps.cjs`）をテストしています。
- このテストには、standalone の `launch.mjs` を実際に起動する結合テストも含まれています。トークンなしの `/api/session` は 401、誤ったトークンも 401 になり、正しいトークンはクッキーに交換されて 303 で URL から取り除かれます。そのクッキーを付けると 200 になります。親の環境の `LOC_STUDIO_MODE=web`、`LOC_STUDIO_HOST=0.0.0.0` は子プロセスに渡らず、出力にトークンは残りません。停止後はポートが閉じます。
- 2026-11-16 に Windows 11（x64）で `npm run build:web` と `npm run dist:desktop` が通り、インストーラー（`loc-studio Setup 0.3.0.exe`）、zip、展開済みのフォルダ（`win-unpacked`）が作成されました。`build:web` がサービス層の依存 15 個（`acorn`、`acorn-walk`、`pg` と、`pg` の先の依存）を standalone に追加したことを、出力で確認しました。
- 同じ日に `npm run check:desktop`（42 項目）を実行し、すべて通りました（設定画面での編集と一括アクションを追加して作り直した配布物でも、もう一度通しました。この 2 つの機能そのものは、配布物では操作していません）。展開済みのフォルダをリポジトリ外の一時フォルダにコピーして、4 回起動しています。
  - プロジェクトを渡さず、設定フォルダも空の状態で起動すると、スタート画面に「新しいプロジェクトを作成…」が表示されます。「ファイル」メニューに「新しいプロジェクト…」があります。
  - 作成画面でフォルダを入力して作成すると、フォルダ、設定ファイル、最初のファイル（`key,ja,en` の見出しだけ）が作成され、信頼確認なしで開きます。ウィンドウのタイトルにプロジェクト名が表示されます。そのプロジェクトに行と本文を書き込めます。
  - メニューの「新しいプロジェクト…」を押すと、開いていたプロジェクトを離れて作成画面に切り替わり、2 つ目のプロジェクトを作成して開けます。
  - 作成した 2 つのプロジェクトが、メニューの「最近使ったプロジェクト」に新しい順で表示されます。その項目を押すと、選択したプロジェクトに切り替わります。
  - ウィンドウを閉じるとアプリと内部サーバーが停止し、次回の起動では（何も渡さなくても）最後に開いたプロジェクトが開きます。
  - プロジェクトを渡して起動すると、内部サーバーが起動してウィンドウにページが表示され、トークンが URL から取り除かれています。
  - 開いた直後は設定ファイルの信頼確認を待ち、信頼するとプロジェクトが開きます。
  - プロジェクトのプラグインフォルダにある TypeScript のプラグインが読み込まれます。
  - アプリの隣の `plugins` と、ユーザー設定フォルダの `plugins` が探索対象になっています。アプリの隣の `plugins` は起動時に作成されています。
  - アプリを起動したまま、アプリの隣の `plugins` に TypeScript のプラグイン（`@loc-studio/sdk` を実行時に import するもの）を置いて再読み込みすると、信頼確認なしで読み込まれ、設定の「登録されていません」の警告が消え、そのバリデータの指摘が行に表示されます。
  - 信頼したあとの画面にプロジェクトのツリーが表示されます。条件式で、リソースをまたいで行を数えられます。
  - 開いているリソースと絞り込みを変更すると、その PC の DB に保存されます。個人設定は、`--user-data-dir` で指定した設定フォルダに書き込まれます。
  - もう一度起動すると、内部サーバーは別のポートで動作します。信頼確認は表示されず、前回開いていたリソースが開き、前回の絞り込み（検索文字列）が復元されています。
- 同じ日に、公開済みの 0.2.0 の zip を展開して同じ確認を行い、プロジェクトを渡して起動する最初の確認で、内部サーバーが `Cannot find package 'acorn'` で失敗することを確認しました（上の「配布物の作成」）。
- 2026-11-17 に Windows 11（x64）で、0.4.0 の配布物（`loc-studio Setup 0.4.0.exe`、`loc-studio-0.4.0-win.zip`）を `npm run build:web` と `npm run dist:desktop` で作成し、`npm run check:desktop`（42 項目）がすべて通りました。インストーラーの実行は、この版でも確認していません。
- 2026-12-02 に、0.8.0 の配布物（`loc-studio Setup 0.8.0.exe`、`loc-studio-0.8.0-win.zip`）を `npm run build:web` と `npm run dist:desktop` で作成し、`npm run check:desktop`（42 項目）がすべて通りました。この版で追加した用語集と、元に戻す・やり直すは、配布物そのものでは操作していません（本番ビルドのサーバーに対しては `npm run check:browser` で確認しました）。インストーラーの実行は、この版でも確認していません。
- 2026-11-18 に Windows 11（x64）で、0.5.0 の配布物（`loc-studio Setup 0.5.0.exe`、`loc-studio-0.5.0-win.zip`）を `npm run build:web` と `npm run dist:desktop` で作成し、`npm run check:desktop`（42 項目）がすべて通りました。この版で追加した LLM のプラグイン（翻訳の評価、プロンプトの設定）と、一括アクションからの生成は、配布物では操作していません（本番ビルドのサーバーに対する `npm run check:browser` で確認しています）。インストーラーの実行は、この版でも確認していません。
- 同じ日に、0.5.1 の配布物（`loc-studio Setup 0.5.1.exe`、`loc-studio-0.5.1-win.zip`）を `npm run build:web` と `npm run dist:desktop` で作成し、`npm run check:desktop`（42 項目）がすべて通りました。0.5.1 は文書を追加した版で、プログラムのコードは 0.5.0 と同じです。インストーラーの実行は、この版でも確認していません。
- 2026-11-30 に Windows 11（x64）で、0.5.2 の配布物（`loc-studio Setup 0.5.2.exe`、`loc-studio-0.5.2-win.zip`）を `npm run build:web` と `npm run dist:desktop` で作成し、`npm run check:desktop`（42 項目）がすべて通りました。0.5.2 も文書を追加した版で、プログラムのコードは 0.5.0 と同じです。インストーラーの実行は、この版でも確認していません。
- 2026-12-01 に Windows 11（x64）で、0.6.0 の配布物（`loc-studio Setup 0.6.0.exe`、`loc-studio-0.6.0-win.zip`）を `npm run build:web` と `npm run dist:desktop` で作成し、`npm run check:desktop`（42 項目）がすべて通りました。この版で追加したプロジェクトのローカル設定（`loc-studio.local.json`）は、配布物そのものでは操作していません（本番ビルドのサーバーに対しては `npm run check:browser` で確認しました）。インストーラーの実行は、この版でも確認していません。
- 同じ日に、0.7.0 の配布物（`loc-studio Setup 0.7.0.exe`、`loc-studio-0.7.0-win.zip`）を `npm run build:web` と `npm run dist:desktop` で作成し、`npm run check:desktop`（42 項目）がすべて通りました。この版で作り直した設定画面と、秘密情報の設定は、配布物そのものでは操作していません（本番ビルドのサーバーに対しては `npm run check:browser` で確認しました）。インストーラーの実行は、この版でも確認していません。

- 2026-12-04 に Windows 11（x64）で、生成の再生成と「今回の実行のみの設定」、検証結果の列表示、設定画面のページ分けを加えた配布物を `npm run build:web` と `npm run dist:desktop` で作成し、`npm run check:desktop`（55 項目）を実行して、すべて通りました。確認項目は前の版と同じです（この版で追加した画面の操作は、配布物では操作していません。`npm run check:browser` で確認しています）。同じ日に、版を 0.9.0 に上げた配布物（`loc-studio Setup 0.9.0.exe`、`loc-studio-0.9.0-win.zip`）を同じ手順で作り直し、`npm run check:desktop`（55 項目）を 2 回実行して、どちらもすべて通りました。インストーラーの実行は、この版でも確認していません。同じ日に、列の絞り込み、絞り込みの拡張ポイント、画面の文言の書き直しを入れた配布物（版は 0.9.0 のままで、公開済みの 0.9.0 とは内容が異なります。公開はしていません）を作り直し、`npm run check:desktop`（55 項目）がすべて通りました。そのあと、版を 0.10.0 に上げた配布物（`loc-studio Setup 0.10.0.exe`、`loc-studio-0.10.0-win.zip`）を同じ手順で作り直し、`npm run check:desktop`（55 項目）がすべて通りました。インストーラーの実行は、この版でも確認していません。

- 2026-12-03 に Windows 11（x64）で、CLI（`loc-studio-cli.cmd`）を含めた配布物を `npm run build:web` と `npm run dist:desktop` で作成し、`npm run check:desktop`（55 項目）を実行して、すべて通りました。追加した 13 項目は、リポジトリ外にコピーした配布物の `loc-studio-cli.cmd` で `--help`、`plugins --json`、`validate --json`、`status --json` を実行できること、独自の JSON と言語コードのプロジェクト（`sample_projects/label-json`）で `generate` が逆翻訳を生成して DB に残し、2 回目は生成器を呼ばないこと、`query` でその結果を読み取れること、LLM の判定の列も `generate` で生成でき、判定が NG の行を `query` で取り出せることです。この配布物は版を上げておらず、公開もしていません。

- 2026-12-10 に Windows 11（x64）で、開発時の起動（`npm run build:web` と `npm run build:desktop` のあと、`electron apps/desktop` にプロジェクトのフォルダを渡す）を確認しました。`sample_projects/label-json` のコピーが Electron のウィンドウで開き、設定の `toolbar`（`show` と `hide`）のとおりにツールバーの部品が並び、設定を書き換えて読み直すと並びが変わり、ウィンドウを閉じるとアプリが終了します（[docs/plugins/toolbar.md の「確認した範囲」](../../docs/plugins/toolbar.md#確認した範囲)）。この時点では、配布物は作り直しておらず、`npm run check:desktop` は実行していません。

- 2026-12-10 に Windows 11（x64）で、版を 0.11.0 に上げた配布物（`loc-studio Setup 0.11.0.exe`、`loc-studio-0.11.0-win.zip`）を `npm run build:web` と `npm run dist:desktop` で作成し、`npm run check:desktop`（56 項目）を実行して、すべて通りました。前の版から追加した 1 項目は、リポジトリ外にコピーした配布物の `loc-studio-cli.cmd` で、`sample_projects/label-json` の言語ごとの集計に計算列（`--percent "翻訳率=(rows - 未翻訳) / rows"`）を足し、CSV で出力できることです（見出しと計算式に日本語とかっこを書いた引数が、そのまま渡ること）。この版で追加した画面の操作（集計の画面と計算列、プロジェクトのお気に入り、設定の `toolbar` によるツールバーの構成）は、配布物では操作していません（`npm run check:browser` で確認しています）。インストーラーの実行は、この版でも確認していません。

コードを読んで確認しただけのことは次のとおりです。

- `launch.mjs` が `server.js` を同じプロセスに読み込むこと。
- `main.ts` のナビゲーション制限、`window.open`、権限、`will-attach-webview` の処理。
- 2 つ目の起動にフォルダを渡すと、起動中のウィンドウでそのプロジェクトを開くこと（メニューの「プロジェクトを開く…」と同じ経路で画面に通知します）。

## 確認していないこと

- macOS と Linux の配布物に含める CLI の起動スクリプト（`resources/loc-studio-cli`）。作成しただけで、実行していません。

- 0.2.0 のときの `check:desktop`（26 項目）が通った理由。当時も配布物を一時フォルダにコピーして起動しており、依存が不足している配布物は開けないはずですが、通りました。現在、同じ 0.2.0 の配布物で実行すると失敗します。当時、上位階層のどこかに `node_modules` があったのか、別の理由なのかは特定できていません。
- インストーラー（nsis）の実行。インストール、更新、アンインストールと、その際にアプリの隣の `plugins` フォルダが残るかどうかは試していません。
- フォルダ選択ダイアログ。メニューの「プロジェクトを開く…」と、画面の「フォルダを選択…」は、OS のダイアログが表示されるため操作していません（選択後の経路は「最近使ったプロジェクト」と同じです）。
- 手動操作。外部リンク、2 つ目の起動、エラーダイアログ、「プラグインフォルダを開く」、キーボードショートカット（Ctrl+N、Ctrl+O）は操作していません。`check:desktop` は、ページ内のボタンを押し、ページ内から API を呼び、メニュー項目の `click` を呼び出して確認しています。
- 署名。配布物は署名なしです。
- macOS（dmg）と Linux（AppImage）の配布物の作成と起動。
- 親プロセスを強制終了したときに、watchdog が内部サーバーを停止すること（配布物では試していません。テストでは watchdog のスクリプトを単独で検証しています）。
