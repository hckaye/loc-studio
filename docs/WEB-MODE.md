# Web モード（複数人・認証・権限）

ローカルモードは、1 人が自分の PC で画面を動かす利用形態で、認証はありません。Web モードは、サーバーに配置した 1 つの画面を複数人がブラウザから利用する形態です。利用者はログインし、プロジェクトごとに割り当てられた役割の範囲で操作します。

この文書の前半（1〜9 章）は、サーバーを構築して運用する管理者向けの手順と仕様です。10 章は、Web 層（`apps/web`）が使うサービス層の API を扱う実装者向けの内容です。

## 1. 構成

Web モードのサーバーは、画面の本番ビルド（Next.js の standalone 出力）を、ランチャー（`npm run start:web`、または standalone 内の `apps/web/launch.mjs`）から `LOC_STUDIO_MODE=web` を設定して起動した 1 つの Node プロセスです。HTTPS は扱わないため、前段にリバースプロキシを配置します。

サーバーが使用するものは次のとおりです。

| 対象 | 場所 | 内容 |
| --- | --- | --- |
| データフォルダ | 環境変数 `LOC_STUDIO_USER_DATA_DIR`。未設定の場合はローカル設定ファイルのフォルダ（Linux は `~/.config/loc-studio`） | 下の 3 つの既定の保存場所 |
| サーバー設定ファイル | 環境変数 `LOC_STUDIO_SERVER_CONFIG`。未設定の場合は `<データフォルダ>/server.json` | 公開するプロジェクト、認証方式、サーバー DB の場所 |
| サーバー DB | 設定 `serverDb`。省略時は設定ファイルと同じフォルダの `server.db`（SQLite） | アカウント、セッション、プロジェクトごとの権限、利用者ごとの設定、ログイン失敗の記録 |
| ワークスペースのデータ | `<データフォルダ>/workspaces/<プロジェクト ID>/projects/<ハッシュ>/local.db` | プロジェクトごとのその PC の DB。全員で共有するドラフト（未保存の本文） |
| プロジェクトフォルダ | 設定 `projects[].root` | リソース、プロジェクト設定、プラグイン。共有 DB（既定は `<プロジェクト>/.loc-studio/meta.db`。設定 `storage` で Postgres にも変更できる） |

サーバープロセスには、プロジェクトフォルダへの書き込み権限が必要です（保存時にリソースを書き換え、共有 DB を作成するため）。

## 2. 配置の手順

例として、データフォルダを `/srv/loc/data`、プロジェクトを `/srv/loc/mygame` に配置します。コマンドはリポジトリのルートで実行します。

1. 依存パッケージをインストールし、画面の本番ビルドを作成します。

   ```sh
   npm install
   npm run build:web     # tsc -b のあと next build（standalone 出力）と静的ファイルのコピー
   ```

2. データフォルダに `server.json` を作成します。各キーの説明は [3 章](#3-サーバーの設定ファイル)を参照してください。

   ```json
   {
     "projects": [
       { "id": "mygame", "name": "MyGame", "root": "/srv/loc/mygame", "env": [] }
     ],
     "allowedHosts": ["loc.example.com"],
     "auth": { "mode": "password", "trustedProxyHops": 1 }
   }
   ```

   `allowedHosts` には、利用者がブラウザで開くホスト名（リバースプロキシの外側の名前）を指定します。サーバーは、`Host` がこの一覧にもループバックの名前にも含まれないリクエストを 421 で拒否します。指定しない場合はループバック（`localhost` など）からのリクエストしか受け付けないため、プロキシ経由のリクエストはすべて拒否されます（最初のリクエストを受けたときに、警告が 1 度ログに出力されます）。`trustedProxyHops` は前段のプロキシの段数です（手順 6）。

   プロジェクト設定で `${env:NAME}` を使用する場合（共有 DB の場所や接続文字列など）は、その環境変数名を `env` に列挙します。列挙していない名前は、プロジェクト設定からもプラグインからも参照できません。

3. 最初の管理者を作成します。CLI の `user add` では、パスワードを標準入力から渡せます（[CLI.md のサーバー管理](CLI.md#サーバー管理)）。

   ```sh
   printf '%s' "$ADMIN_PASSWORD" | node apps/cli/dist/index.js user add alice --admin --password-stdin --data-dir /srv/loc/data
   ```

   ログイン名は英小文字または数字で始める必要があります（[5 章](#5-アカウントとセッション)）。日本語のログイン名は使用できません。表示名（`--display-name`）には日本語を使用できます。

   環境変数 `LOC_STUDIO_ADMIN_USER` と `LOC_STUDIO_ADMIN_PASSWORD` を設定してサーバーを起動する方法でも作成できます。この 2 つは、`auth.mode` が `password` で、アカウントが 1 つもない場合にのみ使用されます。サーバーは最初のリクエストを受けたときにサーバー DB を開き、その時点で管理者を作成します。その後、この 2 つの変数はサーバープロセスの環境から削除されます（プラグインからは読み取れません）。

4. 設定を検証します。設定ファイル、サーバー DB、有効な管理者の有無（`password` モード）、各プロジェクトをサーバーと同じ条件で開けるか（プラグイン、`env` の許可）を確認し、問題があれば終了コード 1 で終了します。プロジェクトを実際に開くため、各プロジェクトフォルダに共有 DB（`.loc-studio/`）が、データフォルダに `workspaces/` が作成されます。

   ```sh
   node apps/cli/dist/index.js server check --data-dir /srv/loc/data
   ```

5. サーバーを起動します。待受アドレスは `LOC_STUDIO_HOST`（既定値 `127.0.0.1`）で指定します。前段のプロキシからのみ到達できるよう、既定値のままにしてください。環境変数 `HOSTNAME` は参照しません。設定ファイルの場所は、`LOC_STUDIO_SERVER_CONFIG`、それがなければ `LOC_STUDIO_USER_DATA_DIR` の `server.json`、どちらもなければ既定の設定フォルダの `server.json` です。運用時は、保存場所が明確になるよう、どちらかを設定することを推奨します。

   ```sh
   LOC_STUDIO_MODE=web \
   LOC_STUDIO_USER_DATA_DIR=/srv/loc/data \
   PORT=3000 \
   npm run start:web     # node apps/web/scripts/launch.mjs
   ```

   ランチャーは、`LOC_STUDIO_MODE` が未設定・`local`・`web` のいずれでもない場合や、Web モードのサーバー設定ファイルを読み込めないか形式が正しくない場合に、メッセージを表示して起動を中止します。standalone の `server.js` を直接起動しないでください。

6. 前段のリバースプロキシで HTTPS を終端し、`127.0.0.1:3000` へ転送します。サーバーは次のように動作するため、プロキシとサーバーの設定を合わせてください。

   - サーバーが検証するホスト名は、`auth.trustedProxyHops` が 0（既定）の場合は `Host` ヘッダー、1 以上の場合は `X-Forwarded-Host`（存在すれば）です。どちらの場合も、その名前が `allowedHosts` になければ 421 を返します。プロキシが `Host` を書き換える場合は、`X-Forwarded-Host` を付与し、`trustedProxyHops` を設定してください。
   - API へのリクエストでは、`Origin` がある場合、そのホストが上で検証したホスト名（ポートを含む）と一致しなければ 403 を返します。
   - HTTPS かどうかは、`trustedProxyHops` が 1 以上の場合にのみ `X-Forwarded-Proto` で判断し、`https` であればセッションクッキーに `Secure` を付与します。
   - ログインの総当たり対策で使う接続元アドレスも、`trustedProxyHops` が 1 以上の場合にのみ `X-Forwarded-For` から取得します（5 章）。

7. ブラウザで開き、管理者としてログインします。利用者メニューの「管理」で利用者を追加し、「プロジェクト権限」で役割を割り当てます（[7 章](#7-画面)）。CLI の `user add` と `member set` でも同じ操作ができます。

この手順のうち、手順 2〜5 と 7 の操作（`server check`、`user add`、`member set`、起動、ログイン、管理用のエンドポイント）と、`allowedHosts` の有無による 421、`trustedProxyHops: 1` での `X-Forwarded-Host` / `X-Forwarded-Proto` の扱いは、一時フォルダで `curl` を使って確認しました。実際のリバースプロキシ（nginx など）での動作は未確認です。

## 3. サーバーの設定ファイル

```json
{
  "projects": [
    { "id": "mygame", "name": "MyGame", "root": "/srv/loc/mygame", "env": ["LOC_PG_URL"] }
  ],
  "auth": {
    "mode": "password",
    "sessionTtlHours": 168,
    "sessionMaxHours": 720,
    "proxyHeader": "x-forwarded-user",
    "admins": [],
    "trustedProxyHops": 0
  },
  "serverDb": { "driver": "sqlite", "path": "/srv/loc/server.db" }
}
```

| キー | 既定 | 意味 |
| --- | --- | --- |
| `projects` | なし（必須） | サーバーが公開するプロジェクトの配列。空の配列でもよい。利用者はこの中から選択し、Web モードでは任意のフォルダを開けない。画面から新しいプロジェクトを作成することもできない（管理者でも 403）。プロジェクトを追加する場合は、サーバーマシン上でフォルダを用意し（CLI の `init` を使用できる）、ここに追加する |
| `projects[].id` | なし（必須） | 英数字と `. _ -` の 1〜64 文字。重複不可。URL の `?project=` と CLI の `member` で使用する |
| `projects[].name` | `id` | 画面に表示する名前 |
| `projects[].root` | なし（必須） | プロジェクトフォルダ |
| `allowedHosts` | `[]` | 受け付けるホスト名（ポートは参照しない）。ループバックの名前は常に受け付ける。環境変数 `LOC_STUDIO_ALLOWED_HOSTS`（カンマ区切り）の名前も追加される |
| `projects[].env` | `[]` | そのプロジェクトの設定の `${env:NAME}` と、プラグインのホストの `env` に公開する環境変数名。列挙していない名前は参照できない |
| `auth.mode` | `"password"` | `"password"`（組み込みアカウント）または `"proxy"`（前段のプロキシが認証する）。[4 章](#4-認証) |
| `auth.sessionTtlHours` | `168` | セッションの有効期限。最後に使用してからの時間 |
| `auth.sessionMaxHours` | `720` | セッションの最長有効期限。ログインからの時間で、使い続けても延長されない |
| `auth.proxyHeader` | `"x-forwarded-user"` | `proxy` モードで利用者名を受け取る HTTP ヘッダー。小文字に正規化して扱う |
| `auth.proxySecretHeader`、`auth.proxySecretEnv` | なし | `proxy` モードのシークレット。プロキシが付与するヘッダーの名前と、その値を格納した環境変数の名前。両方指定するか、どちらも指定しない |
| `auth.admins` | `[]` | `proxy` モードで、アカウントの初回作成時に管理者とするログイン名。`password` モードでは使用しない |
| `auth.trustedProxyHops` | `0` | 前段のプロキシの段数（0〜10）。0 の場合は `X-Forwarded-For`、`X-Forwarded-Host`、`X-Forwarded-Proto` を参照しない。N の場合は、接続元アドレスとして `X-Forwarded-For` の右から N 番目を使い、ホスト名と HTTPS の判断に `X-Forwarded-Host` と `X-Forwarded-Proto` を使う |
| `serverDb` | 設定ファイルと同じフォルダの `server.db` | サーバー DB。`{ "driver": "sqlite", "path" }` または `{ "driver": "postgres", "url", "schema"? }`。プロジェクトの共有 DB（プロジェクト設定の `storage`）とは別の DB |

相対パス（`projects[].root`、`serverDb.path`）は、設定ファイルのフォルダを基準に解決されます。`projects[].root`、`serverDb.path`、`serverDb.url` には `${env:NAME}` を記述できます。これらはサーバー設定であるため、`projects[].env` の制限を受けません。Postgres の接続文字列はパスワードを含むため、`${env:NAME}` で渡してください。

```json
"serverDb": { "driver": "postgres", "url": "${env:LOC_SERVER_PG_URL}", "schema": "loc_server" }
```

`schema` の省略時は `loc_studio` になります。プロジェクトの共有 DB と同じデータベースを使う場合は、スキーマを分けてください。

プロジェクト設定の `${env:NAME}`（`storage.path`、`storage.url`）で使用できるのは、`projects[].env` に列挙した名前のみです。列挙していない名前は「環境変数が設定されていません」として扱われ、プロジェクトを開けません。プラグインのホストの `env`（`ctx.host.env`）にも、列挙した名前のみが含まれます。秘密情報（`LOC_STUDIO_SECRET_<名前>`）はこの制限を受けず、サーバーの環境全体から読み込まれます。

設定に問題がある場合、サーバーはすべての問題を 1 つのエラーにまとめて出力します（ファイルのパスと項目付き）。`server check` でも同じ内容が出力されます。

## 4. 認証

### password モード

組み込みアカウント（ログイン名とパスワード）でログインします。ログインすると、セッションクッキー `loc_studio_session` が発行されます。プロキシのヘッダー（`auth.proxyHeader`）は参照しません。

### proxy モード

前段のリバースプロキシ（社内 SSO など）が認証を行い、利用者名を `auth.proxyHeader` のヘッダーで渡します。サーバーはリクエストごとにこのヘッダーを読み取ります。ログイン画面、パスワード、ログアウトはありません。ヘッダーのないリクエストは 401 となり、画面には「認証済みの URL から開き直してください」と表示されます。

- 初めてアクセスした利用者は、パスワードなしのアカウントとして自動登録されます。割り当てがなければ、プロジェクト一覧は空になります。
- `auth.admins` は、アカウントの初回作成時にのみ使用されます。その名前のアカウントは管理者として作成されます。既存のアカウントには適用されないため、`admins` に名前を追加しても、既存のアカウントは管理者になりません（管理画面または `user set <name> --admin` を使用してください）。`admins` から名前を削除しても管理者のままです。管理者が別の管理者を管理者から外した場合は、`admins` に名前が残っていても外れたままになります。
- ヘッダーの値は、ログイン名の規則（5 章）に従って小文字に正規化されます。規則に合わない場合は、未ログインとして扱われます。

シークレットを設定しない場合、サーバーは利用者名のヘッダーを無条件に信頼します。サーバーにはプロキシからしか到達できないようにし、プロキシでは、利用者が送信した同名のヘッダーを削除してから自身の値を設定してください。

シークレット（`auth.proxySecretHeader` と `auth.proxySecretEnv`）を設定すると、サーバーは、`proxySecretHeader` のヘッダーの値が環境変数 `proxySecretEnv` の値と一致するリクエストに限り、利用者名のヘッダーを信頼します。一致しないリクエストは、未ログインとして扱われます。`proxySecretEnv` の環境変数が設定されていない場合、サーバーの初期化に失敗します（「auth.proxySecretEnv の環境変数 … が設定されていません」）。

## 5. アカウントとセッション

アカウントには、ログイン名（一意）、表示名、パスワードのハッシュ、管理者かどうか、無効かどうかの情報があります。

ログイン名は、Unicode の NFC に正規化し、前後の空白を除去し、小文字に変換してから扱います。変換後の名前は、英小文字または数字で始まり、英小文字、数字、`. _ @ -` のみで構成される 1〜64 文字です（`[a-z0-9][a-z0-9._@-]{0,63}`）。`Alice` と `alice` は同じアカウントです。日本語のログイン名は使用できません。表示名には日本語を使用できます（128 文字まで）。パスワードは 8〜1024 文字です。

パスワードは scrypt でハッシュ化して保存します。形式は `scrypt$<N>$<r>$<p>$<塩>$<ハッシュ>` で、既定値は N=16384、r=8、p=1、塩 16 バイト、鍵 64 バイトです。比較は定数時間で行います。既定のパラメータより弱いハッシュは、次回のログイン成功時に再計算します。

セッショントークンは 32 バイトの乱数（base64url）で、クッキー `loc_studio_session` で受け渡します。クッキーの属性は `HttpOnly`、`SameSite=Lax`、`Path=/` で、`Max-Age` はセッションの有効期限（`sessionMaxHours` を超えない）です。HTTPS のリクエスト（`trustedProxyHops` が 1 以上の場合は `X-Forwarded-Proto: https` を含む）では `Secure` も付与されます。サーバー DB には、トークンの SHA-256 のみを保存します。有効期限は最後に使用してから `sessionTtlHours` で、期限を延長する書き込みは 1 分に 1 回までです。使い続けても、ログインから `sessionMaxHours`（既定値 720 時間）で期限切れになります。ここでいう延長は、サーバー DB に記録された期限に対するものです。クッキーを発行するのはログイン時とパスワード変更時のみで、クッキーの `Max-Age` は発行時の値のまま延長されません（ブラウザがクッキーを破棄する時点の動作は未確認です）。

ログアウトすると、そのセッションが無効になります。次の操作を行うと、その利用者のセッションがすべて無効になります: 本人によるパスワードの変更（変更を行った画面には新しいセッションが発行されます）、管理者によるパスワードの再設定、利用者の無効化と削除、CLI の `user passwd` と `user logout`。

ログインの失敗は、次の 3 つの単位で数えます。

| 数える単位 | 待機なしで失敗できる回数 | 超えた場合 |
| --- | --- | --- |
| ログイン名と接続元アドレスの組 | 5 回 | 5 回目の失敗後に 30 秒待機させ、以後は失敗のたびに待機時間を倍にする（最長 1 時間） |
| 接続元アドレス（ログイン名を問わない） | 20 回 | 10 秒から倍にしていく（最長 1 時間） |
| ログイン名（アドレスを問わない） | 100 回 | 拒否せず、サーバー側で応答を遅延させるのみ（超過回数 × 100 ミリ秒、最長 3 秒） |

待機中の試行は、正しいパスワードであっても `throttled`（HTTP 429。`Retry-After` ヘッダーに残り秒数、`data.retryAfterMs` に残りミリ秒）になります。ログイン画面には、再試行できるまでの残り秒数が表示されます。ログイン名のみの単位では拒否しないため、他の人が失敗を重ねても、本人が別のアドレスからログインできなくなることはありません。ログインに成功すると、ログイン名とアドレスの組の記録は削除され、他の 2 つは 1 回分減ります。記録は、最後の失敗から 24 時間で削除されます。存在しないログイン名も同じように数え、同じだけ時間をかけて応答します。本人によるパスワードの変更（現在のパスワードの確認）にも、同じ数え方を使用します。

接続元アドレスは、IPv4 の場合はそのアドレス、IPv6 の場合は先頭 64 ビット（/64）単位でまとめます（IPv4 を IPv6 形式で表記したアドレスは IPv4 として扱います）。IPv6 では 1 人の利用者が多数のアドレスを使用できるためです。どのアドレスを接続元とみなすかは、`auth.trustedProxyHops` で指定します。0（既定）の場合は接続そのもののアドレスを使用し、`X-Forwarded-For` は参照しません。リバースプロキシの背後では、全員がプロキシのアドレスから接続しているように見えるため、プロキシの段数を指定します（1 段なら 1）。このヘッダーは誰でも付与できるため、実際の段数より大きい値は指定しないでください。

エラーメッセージは「名前かパスワードが違います。」の 1 種類のみで、ログイン名が存在するか、パスワードが設定されているか、アカウントが無効かどうかは区別しません。パスワードを検証する計算（scrypt）は、1 つのサーバープロセスで同時に 2 つまで、待機は 32 個までで、それを超えると `throttled` になります。このうち、同じ接続元アドレスが占有できるのは、計算中と待機中を合わせて 2 つまでです。超えた試行は、即座に `throttled`（`data.reason` が `"address-busy"`）になり、失敗として数えます。1 つのアドレスから大量のログイン試行を送っても、他のアドレスからのログインを待たせることができないようにするためです。待機枠 32 個のうち 8 個は、過去 30 日間にそのアドレス（IPv6 は /64）からログインに成功したことがある試行のみが使用でき、枠が空くとこちらを優先して処理します。

`/api/auth/login`、`/api/auth/logout`、`/api/session` 以外の API は、セッションがなければ 401 を返します。他サイトからのリクエストの扱いは 10.1 を参照してください。

## 6. 権限

管理者は、サーバー全体の管理者です。利用者と権限を管理でき、すべてのプロジェクトで manager として扱われます。管理者以外の利用者には、プロジェクトごとに役割を 1 つ割り当てます。割り当てのないプロジェクトは開けず、一覧にも表示されません。

役割はプロジェクトごとに定義できます。次の表は、同梱の 4 つの役割です。プロジェクト設定の `roles` で、役割を追加したり、同梱の役割を置き換えたりできます。編集できる列、実行できるアクション、閲覧できるリソースを役割ごとに制限することもできます（[CONFIG.md の roles](CONFIG.md#roles)）。

| 操作 | viewer | translator | reviewer | manager |
| --- | --- | --- | --- | --- |
| 閲覧（行、履歴、レビュー、検索、検証）と、自分の設定の変更 | ○ | ○ | ○ | ○ |
| 本文の編集と保存、列の値の変更（レビュー列以外） | － | ○ | － | ○ |
| レビューの投稿と転載 | － | － | ○ | ○ |
| アクションと生成の実行 | － | ○ | ○ | ○ |
| 行の追加・削除・キーの変更、リソースの作成 | － | － | － | ○ |
| 他の利用者が開始したジョブの取り消し | － | － | － | ○ |
| プロジェクト設定の一部の変更（下記）、プラグイン設定の保存（同梱の LLM プラグインのプロンプトを含む）、プラグインの再読み込み | － | － | － | ○ |
| プロジェクト設定のその他の項目の変更 | 管理者のみ | | | |
| 利用者と権限の管理（サーバー全体） | 管理者のみ | | | |

画面では、役割の定義の `label` を表示します（同梱の役割は「閲覧」「翻訳」「レビュー」「管理」）。

割り当てられるのは、そのプロジェクトで定義された役割のみです。プロジェクトにない役割を割り当てようとすると、`invalid` で拒否します。プロジェクトを開けない場合（設定が壊れているなど）は、同梱の役割のみ割り当てられます。割り当て後に役割が設定から削除されると、その利用者は閲覧も含めて何もできなくなります（`forbidden`）。

ステータスや判定の値ごとに、選択できる役割を指定することもできます（[CONFIG.md の列挙の選択肢](CONFIG.md#列挙enumの選択肢)の `roles`）。

`manage` 権限を持つ役割（同梱では manager）が変更できるプロジェクト設定の項目は、`name`、`languages`、`columns`、`validators`、`filters`、`validation`、`languageSets`、`grid`、`editor`、`localSettings` です。`storage`、`pluginDirs`、`tree`、`formats`、`syntaxes`、`sources`、`generators`、`actions`、`hooks`、`glossaries`、`review`、`roles`、`trust` は、サーバー管理者のみが変更できます。`roles` 以外は、サーバー上で実行されるコードや、ファイルと DB の場所を決める項目であるためです。`roles` は、`manage` 権限を持つ利用者が自分の役割の制限を外せないようにするためです。管理者以外の利用者がこれらを含む変更を送信すると、変更全体を拒否します（`forbidden`、`data.keys` に該当する項目）。設定に存在しない項目は `invalid` になります。

割り当てに言語の一覧を指定すると、その利用者が編集とレビューを行えるのは、その言語のセルのみになります。共通グループ（entry スコープ）の列は、言語の制限を受けません。

- 1 つのセルを対象とする操作（本文の編集、列の値の変更、レビューの投稿と転載）は、担当外の言語であれば `forbidden` になります。複数行の一括変更も、担当外の言語が含まれていれば全体を拒否します。
- 保存、すべて保存、未保存の変更の取り消しは、担当言語のドラフトのみを対象とし、他の言語のドラフトはそのまま残します（エラーにはなりません）。
- アクションが返したセルの変更も同じルールで検証し、許可されない変更は結果のエラーに含まれます（他の変更は反映されます）。生成は編集ではない（キャッシュである）ため、言語の制限を受けません。

権限はサービス層で検証します。画面上で非表示にしているだけではないため、API を直接呼び出しても同じ結果になります。

## 7. 画面

ログインすると、開けるプロジェクトの一覧が表示されます。各プロジェクトには、自分の役割と担当言語が表示されます。開けるプロジェクトが 1 つだけの場合は、そのプロジェクトを直接開きます。URL に `?project=<id>` を付けても、プロジェクトは開きません（開くのは一覧から選択したときのみです）。

上部のバーには、プロジェクト名、「プロジェクト一覧」、役割（担当言語付き）、利用者メニューが表示されます。利用者メニューには、表示名、ログイン名、「パスワードの変更」、「管理」（管理者のみ）、「ログアウト」があります。`proxy` モードでは「パスワードの変更」と「ログアウト」は表示されません。

役割で許可されていない操作のボタンや入力欄は無効になり、マウスカーソルを合わせると理由（「読み取り専用です」「この言語は担当外です」など）が表示されます。プロジェクト設定を変更できるのは manager のみで、一部の項目はサーバー管理者のみが変更できます（6 章）。設定画面では、manager は言語、列、検証を編集でき、「CSV / TSV 列マッピング」（`formats`）、保存先、プラグインフォルダはサーバー管理者にのみ表示されます。「一括アクション」（絞り込みに一致するすべての行にアクションを実行する）は、アクションを実行できる役割（`run`）で使用でき、役割で実行できないアクションは選択できず、役割で閲覧できないリソースの行は対象に含まれません。設定画面の適用範囲「個人設定」は、その利用者専用の設定です（サーバー DB に保存されます）。

管理画面には 2 つのタブがあります。

- 「利用者」: 利用者の追加（ログイン名、表示名、初期パスワード、管理者）、パスワードの再設定、有効・無効の切り替え、管理者の切り替え、削除を行います。自分の行の「無効にする」「管理者から外す」「削除」は使用できません。削除すると、アカウント、権限の割り当て、個人設定が削除されます。履歴やレビューに残った名前は削除されません。
- 「プロジェクト権限」: プロジェクトを選択すると、割り当ての一覧が表示されます。一覧で役割を変更し、「言語を選択」で担当言語を選び（選ばなければすべての言語）、「解除」で割り当てを解除します。下の欄で利用者と役割を選んで「割り当てる」を押すと、割り当てが追加されます。

同じセルを 2 人が編集した場合の扱いは 8 章を参照してください。

## 8. ローカルモードとの違い

ユーザー名には、アカウントのログイン名が使われます。設定では変更できません。履歴、レビュー、ドラフト、ジョブには、この名前が記録されます。

ローカル設定の代わりに、利用者ごとの設定をサーバー DB に保存します（テーマ、レビューの転載など）。プロジェクト設定の `localSettings.defaults` と `enforce` は同じように適用されます。`user.name` と `secrets.*` は利用者が変更できません。プラグインが読み取る秘密情報は、サーバーの環境変数 `LOC_STUDIO_SECRET_<名前>` で渡します。プロジェクトフォルダの `loc-studio.local.json`（[プロジェクトのローカル設定](CONFIG.md#プロジェクトのローカル設定)）は読み込みません。ファイルが存在する場合は、使用しない旨の警告を出します。設定画面の「適用範囲」は「個人設定」と「プロジェクト」の 2 つで、「このプロジェクトのみ」は表示されません。「秘密情報」には、サーバーの環境変数で設定する旨の案内のみが表示されます。

プラグインは、アプリフォルダ（`LOC_STUDIO_APP_DIR` の `plugins/` と `LOC_STUDIO_PLUGIN_DIRS`）とプロジェクトのプラグインフォルダにあるものだけを読み込みます。プロジェクトのプラグインフォルダ（`pluginDirs`）は、プロジェクトフォルダまたはアプリフォルダの配下にあるものだけが有効で、外部を指すものは警告を出して読み込みません。これらは管理者が配置したものであるため、プラグインもコード設定（`loc-studio.config.*`）も、信頼確認なしで読み込みます。利用者ごとのプラグインフォルダ（local 層）は使用しません。独自描画のモジュール（[plugins/renderer.md](plugins/renderer.md)）も、これらのプラグインのものだけが配信されます。

管理者以外の利用者に返す値では、サーバーのパスと接続先を伏せます。`info()` の `root` と `storage.path`、`settings()` の `localFile` と `projectFile` は空になり、`settings()` の `project` と `projectBase` からは、基盤項目（`storage`、`pluginDirs`、`tree`、`formats`、`syntaxes`、`sources`、`generators`、`actions`、`hooks`、`glossaries`、`review`）をすべて除外します。生成器の接続先もここに含まれます。画面の設定ダイアログでも、管理者以外の利用者には保存先とプラグインフォルダの欄を表示しません。その他の文字列（エラーメッセージを含む）に含まれる既知のパスは、`<project>`（プロジェクトフォルダ）、`<app>`（アプリフォルダ）、`<data>`（そのプロジェクトのワークスペースのデータ）、`<settings>`（ワークスペースの `settings.json`）、`<storage>`（共有 DB）、`<server>`（データフォルダとサーバー DB）に置き換えます。ジョブの失敗、セルと行のエラー、アクションのエラーのメッセージと、エラーメッセージに含まれる接続先（URL、IP アドレス、`ホスト:ポート`、`localhost:ポート` など）は、`<接続先>` に置き換えます。生成器の接続先は管理者だけが閲覧できる設定であり、失敗時のメッセージから漏れないようにするためです。ポートもパスも付いていない単なるホスト名は置き換えません（`localhost` は置き換えます）。サーバー内部の失敗（`failed`）では、「サーバーで問題が起きました（参照番号: …）」というメッセージだけを返し、詳細は同じ参照番号を付けてサーバーの標準エラー出力に書き出します。管理者には伏せずに返します。

未保存の本文（ドラフト）は、サーバー上の 1 つの作業コピーを全員で共有します。ドラフトには編集者が記録され、表と編集画面に「○○さんが編集中」と表示されます。画面は 4 秒ごとに変更を確認し、他の利用者による確定や値の変更があれば、表示中の行を再読み込みします。

同じセルを 2 人が編集した場合、画面は編集開始時の値をサーバーに渡します。その間に他の利用者がそのセルを確定していた場合、サーバーは上書きせず、画面に「他のユーザーが先にこのセルを変更しました」のダイアログが表示されます。両方の値を比較して、「相手の変更を使う」または「自分の変更で上書き」を選択します。ステータスなどの列の値は、ローカルモードと同じくバージョン番号で競合を検出し、「他のユーザーが先に変更しました」のダイアログが表示されます。

ジョブには開始した利用者が記録されます。他の利用者が開始したジョブを取り消せるのは、`manage` 権限を持つ役割（同梱では manager）のみです。

1 回のリクエストで扱える量には上限があります。これはローカルモードでも同じです。

| 対象 | 上限 |
| --- | --- |
| `rows` の `limit` | 2000（それより大きい値は 2000 に切り詰める） |
| `history` の `limit` | 1000（同上） |
| `rows` の `filters` | 50 個（超えると `invalid`） |
| `stats` の `resourceIds` | 500 個（超えると `invalid`） |
| 実行中・待機中のジョブ | 利用者ごとに 3 つ、プロジェクトごとに 20 個（超えると `throttled`） |

`languages` と `resourceIds` の重複は除去されます。レビューの手動転載（`forwardReview`）で使用できるのは、プロジェクト設定の `review.targets` に指定されたアクションのみです。

Web モードでは、デスクトップ版（Electron）は使用しません。環境変数 `LOC_STUDIO_PROJECT` も使用しません。

## 9. データの保護、できないこと、確かめていないこと

loc-studio にはバックアップと復元のコマンドはありません。保護の対象は、1 章の表にあるサーバー設定ファイル、サーバー DB、ワークスペースのデータ、プロジェクトフォルダ（共有 DB を含む）です。共有 DB やサーバー DB を Postgres に配置した場合は、そのデータベースも対象になります。`@loc-studio/store` の DB には `backup(toPath)` があります。SQLite ではファイルのコピーを作成し、Postgres では内容を JSON Lines に書き出します（Postgres の書き出しを読み戻す機能はありません）。どちらも CLI や画面からは呼び出せません（[packages/store/README.md](../packages/store/README.md)）。

CLI の `user` / `member` / `server check` は、サーバー DB を直接開きます。サーバー DB が SQLite の場合、サーバーの起動中にも実行できることを確認しました。

運用上の注意点は次のとおりです。

- サーバーのディスク上にあるプラグインとコード設定は、確認なしで読み込まれ、サーバープロセスの権限で任意の処理を実行できます。サーバー上のプロジェクトフォルダやアプリフォルダに書き込める人は、サーバーでコードを実行できる人です。書き込み権限は、これを前提に設定してください。
- 伏せる処理で置き換えるのは、既知のパス（1 章の場所と共有 DB）と、URL や `ホスト:ポート` 形式の接続先のみです。ポートもパスも付いていないホスト名（`localhost` を除く）や、プラグインが返したメッセージに含まれるそれ以外の場所のパスや情報は、そのまま利用者に表示されます。
- パスワード計算の同時実行数とジョブ数の上限は、サーバープロセス単位です。複数のプロセスを動かすと、上限もプロセス数の分だけ増えます。
- ログイン計算の枠は、1 つのアドレス（IPv6 は /64）が占有できる数を 2 つに制限していますが、多数の異なるアドレスから同時に試行が送られると全体の枠が埋まり、その間のログインは `throttled` になります。待機枠 32 個のうち 8 個は、過去 30 日間にログインに成功したことのあるアドレス用に確保してあり、枠が空いたときもそちらを優先して処理するため、普段から利用している人は締め出されにくくなっています。初めてのアドレスからのログインは、拒否されることがあります。公開環境に配置する場合は、前段のプロキシで接続元ごとのリクエスト数を制限してください。
- Web 層で発生した失敗のうち、サービス層のエラーとして整形されていないもの（サーバー DB を開けない、原因付きでプロジェクトを開けない、など）は、ログイン前のリクエストにも返されるため、利用者が管理者かどうかに関係なく、「サーバーで問題が起きました（参照番号 …）」と参照番号のみを返します。詳細（パスや DB のエラー）は、同じ参照番号を付けてサーバーの標準エラー出力に出力されます。サービス層のエラーのうち `failed` は、管理者以外の利用者に対してのみ同じように伏せます（8 章）。
- `allowedHosts`（または `LOC_STUDIO_ALLOWED_HOSTS`）を指定しないと、プロキシ経由のリクエストはすべて 421 で拒否されます。
- ページの CSP は `style-src 'unsafe-inline'` を許可しています（React の `style` 属性のため）。スクリプトとは別ですが、挿入されたスタイルは適用されます。

未確認の事項は次のとおりです。

- 実際のリバースプロキシ（nginx、社内 SSO など）の背後での動作。確認したのは、`curl` で `Host`、`X-Forwarded-Host`、`X-Forwarded-Proto`、`X-Forwarded-For`、`proxy` モードのヘッダーを付けたリクエストのみです。
- Windows と macOS のサーバーでの動作。
- サーバー DB とプロジェクトの共有 DB の Postgres は、PostgreSQL 16 でのみ確認しました。

## 10. API（実装者向け）

### 10.1 HTTP の口（`apps/web/app/api`）

| エンドポイント | 内容 |
| --- | --- |
| `GET /api/session` | `{ mode, defaultProject?, recentProjects, desktop }`。Web モードでは `{ mode: "web", recentProjects: [], desktop: false }` |
| `POST /api/auth/login` | `{ name, password }`。成功するとセッションクッキーと `{ result: { user, expiresAt } }` を返す。`proxy` モードとローカルモードでは使用できない |
| `POST /api/auth/logout` | セッションを無効にしてクッキーを削除する（`Max-Age=0`） |
| `GET /api/auth/me` | `{ result: { mode, user, admin, authMode, projects: [{ id, name, role, languages? }] } }`。未ログインの場合は 401（`data.authMode` 付き）。ローカルモードでは `{ result: { mode: "local" } }` |
| `POST /api/auth/password` | `{ oldPassword, newPassword }`。本人のパスワードを変更し、新しいセッションクッキーを返す |
| `POST /api/admin/<op>` | 管理操作。`op` は `projects`、`listUsers`、`createUser`、`updateUser`、`setPassword`、`deleteUser`、`listMemberships`、`setMembership`、`removeMembership`。管理者以外は 403 |
| `POST /api/rpc/<method>` | リクエストボディは `{ project?, params? }`。Web モードでは `project` にサーバー設定の `id` を渡す。未知のメソッドはボディを読まずに 404 |
| `GET /api/renderer/<id>?project=…&h=…` | 独自描画のモジュール。`kind=toolbar` を付けると、プラグインが登録したツールバーの部品のモジュール。このプロセスですでに開いているプロジェクトのものだけを返す。`h` が現在のハッシュと一致すれば `Cache-Control: private, max-age=31536000, immutable`、一致しなければ `no-store`。開く権限のない利用者、開いていないプロジェクト、未知の id は 404 |
| `POST /api/session/open` | ローカルモード専用。Web モードでは 403 |

GET でプロジェクトを開くエンドポイントはありません。ローカルモードでプロジェクトを開けるのは、`POST /api/session/open` と RPC（`project` にフォルダのパスを指定）のみです。

API へのリクエストに対して、サーバーはボディを読む前に次の順で検証します。ページと静的ファイルへのリクエストで検証するのは、1 と 2、およびローカルモードの起動トークンのみです。

1. 設定（モードと、Web モードのサーバー設定）。誤りがあれば 500。
2. ホスト名（`Host`、`trustedProxyHops` が 1 以上なら `X-Forwarded-Host`）。ループバックの名前、`allowedHosts`、`LOC_STUDIO_ALLOWED_HOSTS` のいずれにも該当しなければ 421。
3. 認証。ローカルモードでは起動トークンのクッキー（`loc_studio_local_<ポート>`）、Web モードではセッション（`/api/auth/login`、`/api/auth/logout`、`/api/session`、`/api/auth/me` を除く。`/api/auth/me` は未ログインの場合に 401 を返す）を検証します。認証情報がなければ API は 401 を返します（ローカルモードのページは「loc-studio を開くには」のページを 401 で返します）。
4. 同一オリジンからのリクエストかどうか。`Sec-Fetch-Site` がある場合は `same-origin` でなければ 403、`Origin` がある場合は 2 のホスト名と一致しなければ 403。どちらのヘッダーもないリクエスト（`curl` などブラウザ以外のツール）は、3 の認証を通過していれば受け付けます（ログインのエンドポイントは認証なしで受け付けます）。
5. ボディ。`Content-Type` が JSON でなければ 415、サイズが上限を超えれば 413、JSON として解析できないかオブジェクトでなければ 400。上限は、ログイン、パスワードの変更、`/api/session/open` が 16 KB、管理用のエンドポイントが 64 KB、RPC が 1 MB（`setText`、`setCells`、`updateProjectSettings` のみ 8 MB）です。

ローカルモードの RPC は、メソッドが失敗した場合も HTTP 200 で `{ error }` を返します（上の 1〜5 で拒否した場合と、未知のメソッドの 404 を除く）。Web モードの RPC は、失敗を 10.4 の表にある HTTP ステータスで返します。

`curl` で呼び出す例です（どちらもこの文書の作成時に実行しました）。ローカルモードでは、起動時に表示された起動トークンをクッキーとして送信します。

```sh
T=<起動時に表示された token の値>
curl -s -H "Cookie: loc_studio_local_3000=$T" -H 'Content-Type: application/json' \
  -d '{}' http://127.0.0.1:3000/api/rpc/info
```

Web モードでは、ログイン時に受け取ったセッションクッキーを使用します。

```sh
curl -s -c jar -H 'Content-Type: application/json' \
  -d '{"name":"alice","password":"…"}' http://127.0.0.1:3000/api/auth/login
curl -s -b jar -H 'Content-Type: application/json' \
  -d '{"project":"mygame"}' http://127.0.0.1:3000/api/rpc/info
```

レスポンスには次のヘッダーが付与されます。ページにはリクエストごとの nonce を使った CSP（`default-src 'self'; script-src 'self' 'nonce-…' 'strict-dynamic'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`）が、API と独自描画のモジュールには `default-src 'none'` で始まる CSP が付きます。すべてのレスポンスに `X-Frame-Options: DENY`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`Cross-Origin-Opener-Policy: same-origin`、`Cross-Origin-Resource-Policy: same-origin` が付きます。

### 10.2 ServerRuntime

```ts
openServerRuntime(opts: {
  mode: "local" | "web";
  dataDir: string;                       // ワークスペースのデータ（Web: <dataDir>/workspaces/<projectId>）と server.json の既定の場所
  env?: Record<string, string | undefined>;
  config?: ServerConfig;                 // 省略時（web）は serverConfigPath(env, dataDir) を loadServerConfig で読む
  appDir?: string; sdkPath?: string; extraBuiltins?: Plugin[]; now?: () => Date;
  workspaceOptions?: Partial<WorkspaceOptions>;
}): Promise<ServerRuntime>

interface ServerRuntime {
  readonly mode: "local" | "web";
  readonly config: ServerConfig | undefined;
  readonly auth: AuthService | undefined;            // web だけ
  projects(user?: AuthUser): Promise<{ id: string; name: string; role?: Role; languages?: string[] }[]>;   // web: user が開けるもの
  workspace(projectId: string): Promise<Workspace>;  // web: pluginTrust "always"、localPlugins false、userSettings は AuthService
  handle(req: { projectId: string; method: string; params?: unknown; user?: AuthUser }): Promise<RpcResponse>;
  rendererModule(req: { projectId: string; id: string; user?: AuthUser }): Promise<{ source: string; hash: string; contentType: "text/javascript" } | undefined>;
  readonly admin: AdminApi;
  close(): Promise<void>;
}
```

`handle` は、失敗した場合も `{ error: { code, message, data? } }` を返し、例外は投げません。Web モードでは、`user` がなければ `unauthorized`、未知のプロジェクトは `not-found`、権限がなければ `forbidden` になります。ローカルモードでは `user` を使用せず、`projectId` には設定のプロジェクトの id、またはプロジェクトフォルダの絶対パスを指定します。

`rendererModule` は、プロジェクトを開く権限のない利用者と未登録の id に対して `undefined` を返します（Web 層は 404 を返します）。

`mode: "web"` で `LOC_STUDIO_ADMIN_USER` と `LOC_STUDIO_ADMIN_PASSWORD` が `env` にあり、`auth.mode` が `password` の場合は、開く際に `bootstrapAdmin` を呼び出します。その後、この 2 つを `env` から削除します。`auth.proxySecretEnv` が指定されていて、その変数が `env` にない場合は、例外を投げます。Web モードのワークスペースは、`webMode`（`allowedEnv` = `projects[].env`、プラグインフォルダの基準 = プロジェクトフォルダとアプリフォルダ、伏せるパス）を指定して開きます。

```ts
interface AdminApi {      // どれも actor が（いまの DB で）有効な管理者でなければ forbidden。web モードだけ
  listUsers(actor: AuthUser): Promise<AuthUser[]>;
  createUser(actor, input: { name: string; password?: string; displayName?: string; admin?: boolean }): Promise<AuthUser>;
  updateUser(actor, name: string, patch: { displayName?: string; admin?: boolean; disabled?: boolean }): Promise<AuthUser>;  // 自分を外す・無効にするのは invalid
  setPassword(actor, name: string, password: string): Promise<void>;
  deleteUser(actor, name: string): Promise<void>;                                  // 自分は invalid
  listMemberships(actor, projectId?: string): Promise<Membership[]>;
  setMembership(actor, projectId: string, user: string, m: { role: Role; languages?: string[] }): Promise<Membership>;
  removeMembership(actor, projectId: string, user: string): Promise<void>;
}
```

### 10.3 AuthService（`runtime.auth`）

```ts
interface AuthUser { name: string; displayName: string; admin: boolean; disabled: boolean; hasPassword: boolean; createdAt: string; updatedAt: string }
interface Membership { projectId: string; user: string; role: Role; languages?: string[] }

login({ name, password, clientAddress }): Promise<{ token: string; user: AuthUser; expiresAt: string }>   // unauthorized / throttled。proxy モードでは invalid
authenticate(token): Promise<AuthUser | undefined>          // 期限切れ・無効な利用者は undefined。期限を延ばす（sessionMaxHours まで）
authenticateProxyUser(name, { secret? }): Promise<AuthUser | undefined>  // proxy モードだけ。合言葉があれば secret を照合。初めての名前は登録（admins にあれば管理者）。無効なら undefined
logout(token): Promise<void>;  logoutAll(name): Promise<void>
changePassword({ name, oldPassword, newPassword, clientAddress }): Promise<void>   // 本人用。ログインと同じ総当たり対策。いまのパスワードが違えば unauthorized。ほかのセッションも無効
purge(): Promise<{ sessions: number; throttle: number }>   // 期限の切れたセッションと古い失敗の記録を消す
createUser / listUsers / getUser / updateUser / setPassword / deleteUser / bootstrapAdmin({ name, password }): Promise<boolean>
setMembership / removeMembership / listMemberships({ projectId?, user? })
callContextFor(user, projectId): Promise<CallContext | undefined>    // 管理者はどこでも manager で、admin: true
getUserSettings(name) / setUserSettings(name, values) / userSettingsStore(): UserSettingsStore
openAuthService({ db: HostDb, config: AuthConfig, now? }): AuthService   // 単体でも使える
```

アカウントなどのデータは、`HostDb` の名前空間 `auth.*` に保存します。SQLite でも Postgres でも同じです。ログイン名を受け取るメソッドは、5 章の規則で正規化してから処理します。接続元アドレスは、`packages/server/src/server-config.ts` の `clientAddressFrom(req, trustedProxyHops)` で求めます（`@loc-studio/server` のエントリポイントから export しています）。

Web 層の処理の流れは次のとおりです。まず、クッキーのトークンを `auth.authenticate` に渡します（`proxy` モードでは、ヘッダーの利用者名を `auth.authenticateProxyUser` に渡します）。次に、得られた `AuthUser` を `runtime.handle({ projectId, method, params, user })` に渡します。

### 10.4 エラーの code と HTTP の状態

| code | 意味 | HTTP |
| --- | --- | --- |
| `unauthorized` | 未ログイン、ログインの失敗 | 401 |
| `forbidden` | 権限がない、他オリジンからのリクエスト | 403 |
| `not-found` | メソッド・プロジェクト・リソース・行がない | 404 |
| `throttled` | ログインの失敗が続いた、混雑している、ジョブが多すぎる（`data.retryAfterMs` があれば `Retry-After` ヘッダーも付く） | 429 |
| `conflict` | バージョンの競合、同じセルの同時編集（`data` に現在の値） | 409 |
| `blocked` | 本文の問題によるブロック、読み取り専用の言語 | 409 |
| `untrusted` | コード設定を信頼するまで使用できない | 409 |
| `invalid` | 引数の誤り | 400 |
| `locked` | DB のロック待ち、固定された設定 | 423 |
| `failed` | その他 | 500 |

このほか、Web 層が 413（ボディが大きすぎる）、415（JSON でない）、421（許可されていないホスト名）を返します。

`untrusted` を返すのは、ローカルモードの制限状態のワークスペースのみです（[SERVER-API.md](SERVER-API.md#制限された状態)）。ローカルモードの RPC はメソッドの失敗を HTTP 200 で返すため、409 になるのは Web モードだけですが、Web モードでは信頼確認を行わないため、実際には発生しません。

### 10.5 権限の表（`METHOD_CAPABILITIES`）

役割の列は、同梱の役割の場合を示しています。プロジェクト設定の `roles` で定義した役割では、その `can` に従います。

| 権限 | viewer | translator | reviewer | manager | メソッド |
| --- | --- | --- | --- | --- | --- |
| view | ○ | ○ | ○ | ○ | info, tree, stats, rows, rowDetail, history, reviews, textVersion, validateText, search, query, exportQuery, summary, exportSummary, tokens, settings, plugins, jobs, job, changes, uiState, validate, reloadResource |
| self | ○ | ○ | ○ | ○ | setLocalSetting（`user.name` と `secrets.*` は forbidden）、setUiState（自分の画面の状態） |
| edit | － | ○ | － | ○ | setText, discardDrafts, save, saveAll, setCell, setCells |
| review | － | － | ○ | ○ | postReview, forwardReview |
| run | － | ○ | ○ | ○ | runAction, generate, cancelJob（他の利用者のジョブは `manage` 権限を持つ役割のみ） |
| structure | － | － | － | ○ | editEntries, createResource |
| manage | － | － | － | ○ | updateProjectSettings（管理者専用の項目は 6 章）, setPluginSettings, reloadPlugins |
| local-only | － | － | － | － | trustPlugins, untrustPlugins, updateProjectLocal |

メソッドと権限の対応は `packages/server/src/permissions.ts` に、同梱の役割は `packages/core/src/roles.ts` に定義されています。`WorkspaceApi` にメソッドを追加して表に追加しなかった場合は、型チェックで失敗します。

メソッドを呼び出せるかどうかに加えて、書き込みの直前に、役割による制限（`editColumns`、`reviewColumns`、`actions`、`generators`）と言語の制限を検証します。役割の `resources` で閲覧できないリソースは、どのメソッドでも `not-found` になります。

### 10.6 サーバーの設定の API

```ts
loadServerConfig(file: string, env?): ServerConfig
parseServerConfig(raw: unknown, { baseDir, env, where? }): ServerConfig
serverConfigPath(env, dataDir): string   // LOC_STUDIO_SERVER_CONFIG → <LOC_STUDIO_USER_DATA_DIR か dataDir>/server.json
interface ServerConfig {
  projects: { id: string; name: string; root: string; env?: string[] }[];
  auth: {
    mode: "password" | "proxy"; sessionTtlHours: number; sessionMaxHours?: number; proxyHeader: string;
    proxySecretHeader?: string; proxySecretEnv?: string; admins: string[]; trustedProxyHops?: number;
  };
  serverDb: { driver: "sqlite"; path: string } | { driver: "postgres"; url: string; schema?: string };
}
```

### 10.7 そのほか

- 利用者ごとの設定は、`info().localSettings`、`settings()`、`setLocalSetting` で、呼び出した利用者のものが返されます（プロジェクトの `enforce` / `defaults` も適用されます）。`settings().localFile` は空文字です。
- 同じセルの同時編集: 画面は編集開始時の値を `setText` の `baseValue` に渡します。現在の値（ドラフトを含む）が `baseValue` とも新しい値とも異なる場合は `conflict`（`data: { value, by? }`）になります。
- サーバー DB への書き込みの記録者名は `"server"` です。プロジェクトの DB の記録には、呼び出した利用者の名前が使われます。
- 伏せる処理は `packages/server/src/redact.ts` の 1 か所にまとめてあり、`dispatch` と `ServerRuntime.handle` が、`call.admin` でない呼び出しに適用します。`Workspace.redaction()` が、伏せるパスとログの出力先を返します。
