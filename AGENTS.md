# AGENTS.md

このリポジトリで作業する AI エージェント（と人）向けの決まりです。設計の要約は [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)、プラグインの書き方は [docs/PLUGINS.md](docs/PLUGINS.md)、同梱のプラグインの説明は [docs/bundled-plugins/](docs/bundled-plugins/README.md) にあります（[プラグインを書く・直すときに読む文書](#プラグインを書く直すときに読む文書)）。ここには、変更のたびに守ることだけを書きます。

## コマンド

| 目的 | コマンド |
| --- | --- |
| ビルド | `npm run build` |
| 型の確認（本体、テスト、画面） | `npm run typecheck` |
| テスト | `npm test`（1 ファイルだけなら `npx vitest run <パス>`） |
| 時間の予算を見るテスト | `npm run test:perf` |
| 画面を本物のブラウザで操作して確かめる | `npm run build:web` のあと `npm run check:browser`（Chrome / Edge が要る） |
| 画面の本番ビルドのサーバーを API で確かめる | `npm run build:web` のあと `npm run smoke:web` |
| デスクトップ版の配布物を作って、リポジトリの外に写して起動して確かめる | `npm run build:web` のあと `npm run dist:desktop`、`npm run check:desktop`（画面を表示できる環境が要る） |
| テストが退行を見つけるかの確認 | `npm run test:mutation -- scripts/mutations/<名前>.mjs`（[scripts/mutation-check.mjs](scripts/mutation-check.mjs)） |

Postgres を使うテストは、環境変数 `LOC_STUDIO_TEST_PG_URL` に接続先を入れると走ります（なければ飛ばします）。Docker があれば、`docker run -d --rm -e POSTGRES_PASSWORD=<パスワード> -p 127.0.0.1::5432 postgres:16-alpine` で使い捨てのサーバーを用意できます。自分で起動したコンテナは、終わったら自分で止めます。

変更を終える前に、`npm run typecheck` と `npm test` の両方を通します。画面を変えたら、`npm run check:browser` も通します。デスクトップ版（`apps/desktop`）や、サーバーに入るパッケージの構成を変えたら、配布物を作り直して `npm run check:desktop` も通します。テストのファイルも型を確かめる対象です（`tsconfig.test.json`）。以前はテストが型の確認から外れていて、引数の足りない呼び出しが残ったまま通っていました。

## プラグインを書く・直すときに読む文書

プラグインの書き方と、同梱のプラグインの中身には、文書があります。コードを読み始める前に、当てはまる文書を読みます。型の定義（`packages/sdk/src/types.ts`）が正で、文書と食い違うときは型に従います。

| すること | 読む文書 |
| --- | --- |
| プラグインを新しく書く（種類の選び方、置いてから確かめるまでの手順、守る決まり、うまく動かないときの直し方） | [docs/PLUGINS.md](docs/PLUGINS.md) |
| プラグインを LLM に書かせる。npm パッケージを使うプラグインをバンドルする | [docs/plugins/llm-authoring.md](docs/plugins/llm-authoring.md)（書き出し方、import、バンドルの決まりと、確かめ方。LLM にそのまま読ませる） |
| 種類ごとの interface と、動かして確かめた例を見る | `docs/plugins/` の、種類ごとのページ（[validator](docs/plugins/validator.md)、[syntax](docs/plugins/syntax.md)、[format](docs/plugins/format.md)、[tree](docs/plugins/tree.md)、[column](docs/plugins/column.md)、[source](docs/plugins/source.md)、[generator](docs/plugins/generator.md)、[action](docs/plugins/action.md)、[hook](docs/plugins/hook.md)、[renderer](docs/plugins/renderer.md)、[glossary](docs/plugins/glossary.md)、[progress](docs/plugins/progress.md)、[filter](docs/plugins/filter.md)、[toolbar](docs/plugins/toolbar.md)） |
| プラグインから DB、秘密情報、`fetch` を使う。設定の項目を宣言する。読み込みと信頼の決まりを確かめる | [host.md](docs/plugins/host.md)、[settings.md](docs/plugins/settings.md)、[loading.md](docs/plugins/loading.md)、[trust.md](docs/plugins/trust.md) |
| 同梱のプラグインの動きと設定を知る。同じ種類の実装の例を読む | [docs/bundled-plugins/](docs/bundled-plugins/README.md)（プラグインごとに、ユーザーガイド、設定項目、設計、実装） |
| 同梱のプラグイン（`packages/builtin`、`packages/plugin-llm`）を直す | そのプラグインの `implementation.md` の「変えるときに揃えるもの」と、`design.md` |
| プラグインを設定で選ぶ（`use` と `options`、設定のキー） | [docs/CONFIG.md](docs/CONFIG.md) |
| そのまま動くプラグインの例を見る | `examples/sample-project/loc-studio-plugins/`、`examples/remote-project/` |

- プラグインを書くときは、PLUGINS.md と、作る種類のページを先に読みます。似た実装が同梱にあるとき（フォーマット、列ソース、生成器など）は、同梱のプラグインの設計と実装の文書も読みます。
- 同梱のプラグインを変えたら、同じ変更で、そのプラグインの 4 つの文書（`guide.md`、`settings.md`、`design.md`、`implementation.md`）のうち当てはまるものを直します。
- 同梱のプラグインを足したら、`docs/bundled-plugins/<名前>/` に同じ 4 つの文書を足し、[docs/bundled-plugins/README.md](docs/bundled-plugins/README.md) の表に足します。

## スタジオごとに違うものを、アプリのコードに決め打ちしない

このアプリは、スタジオごとに違う部分を設定とプラグインで差し替える作りです。機能を足す・直すときは、先に次の問いに答えます。

1. その値や振る舞いは、スタジオによって違うか。
2. 将来、スタジオのワークフロー（誰が、どの順で、何を確かめるか）に合わせて変えたくなるか。

どちらかが「はい」なら、アプリのコード（`packages/core`、`packages/server`、`apps/*`）に書かず、下の表の置き場所に出します。どちらも「いいえ」なら、決め打ちのままで構いません（無理に設定を増やさない）。

| 違うもの | 置き場所 |
| --- | --- |
| 言語の一覧、列の並び、ステータスや判定の選択肢と名前 | プロジェクト設定（`languages`、`columns`、列の `type.enum`） |
| 誰が何をできるか（役割、触れる列、見えるリソース、実行できるアクション） | プロジェクト設定の `roles` |
| どの状態からどの状態に変えられるか、その値を誰が選べるか | 選択肢の `from` / `roles` |
| 書き込みの前後にすること（チェックアウト、状態を戻す、通知、書き込みを止める） | フック（`hooks`、`WorkflowHook`） |
| 検証の規則 | バリデータ（セルごとの `validate`、リソース全体の `validateResource`） |
| ファイル形式、本文の記法、リソースの置き場、列の値の置き場 | `Format`、`TextSyntax`、`TreeProvider`、`ColumnSource` |
| 編集画面で参照する言語と列、長さの数え方、ツリーに出す進捗の列 | プロジェクト設定の `editor`、`grid.progressColumn` |
| 訳すときに見比べる「基の値」（どの言語の、どの列か） | 言語の `basedOn` と `basedOnColumn` |
| 進捗率の数え方（何をもって済みとするか、重み、数えない行） | 進捗の計算（`ProgressCalculator`、設定の `grid.progress`） |
| LLM などに送るときの、プロンプト、モデル、推論の強さ | 生成器の `options`（設定の `generators`）と、プラグインの設定。実行のたびに変える値は、生成器の `params` |
| 列の値の比較では書けない、行の絞り込みの条件（訳文はあるが逆翻訳がまだ、など） | 絞り込み（`RowFilterDef`、設定の `filters`） |
| まとめての生成で、どのセルを対象にするか（ステータスなど） | 生成器（入力の `bulk`）と、そのプラグインの設定 |
| セルをダブルクリックしたときの動き | 列の `open`（編集画面、見比べる画面、値だけの画面、行を広げる、アクション、独自描画の画面、同じ行のセルをカードにして並べた画面） |
| セルの見せ方（本文の列を含む） | 列の `display`、独自描画（`CellRenderer`） |
| プラグインが画面から調整させたい値（しきい値、切り替え） | プラグインの設定（`Plugin.settings` の宣言と、`loc-studio-plugin-settings/<名前>.json`） |
| セルの右クリックのメニューに足す操作 | アクション（`target` が `cell` / `row` / `selection`。設定の `actions`） |
| そのプロジェクトのワークフローで使わない画面の部品（ツリーの進捗、上下のバーの表示など。ツールバーのほかの部品） | プロジェクト設定の `ui.hide`（部品の ID は `packages/core/src/ui-config.ts` の `UI_PARTS`） |
| チームで使う絞り込みと集計のショートカット | プロジェクト設定の `favorites`（条件式と、集計の定義） |
| ツールバーに足す部品と消す部品、スタジオごとの部品（選択欄、ボタン） | ツールバーの部品（`ToolbarItem`、設定の `toolbar` の `show` と `hide`。標準の部品も、同梱のプラグインが登録した部品） |

アプリのコードに書いてはいけない具体例は次のとおりです。

- 言語 ID（`"ja"` など）、ステータスや判定の値（`"done"`、`"ok"`）、役割の名前（`"manager"`）での分岐。役割は名前ではなく権限（`can`）で判断します。
- 列の ID を前提にした処理。列は `kind`、`scope`、`type` で扱います。
- リソースを `fs` で直接読むこと。コアとサービス層は `Project`（`TreeProvider` と `Format`）経由でしか読み書きしません。プラグインがほかの行やリソースを読むときは `host.project` を使います。

同梱の機能（CSV、フォルダのツリー、ステータス列、レビュー列、同梱の役割）も、同じ拡張ポイントと設定の実装として書きます。同梱だからといって、コアに特別な分岐を足しません。

いまも決め打ちのままにしているものは [docs/ARCHITECTURE.md の 8 章](docs/ARCHITECTURE.md#8-決め打ちにしているもの)に並べています。そこに書かれていない決め打ちを足すときは、その表にも足します。

## 拡張ポイントや設定のキーを足す・変えるとき

SDK（`packages/sdk/src/types.ts`）は、プラグインとアプリの契約です。次を 1 つの変更の中で揃えます。

- **型だけを置かない。** SDK に項目を足したら、それを呼ぶ側（コア、サービス層、画面）も同じ変更で実装し、テストで呼ばれることを確かめます。以前は `Change` の `add` / `remove` / `rename`、`TreeProvider.watch`、`ColumnSource.subscribe` などが、型だけあって呼ばれない状態でした。まだ呼ばない項目は足しません。
- **拡張ポイントの種類を足すとき**は、`ExtensionKind`（`packages/core/src/types.ts`）、`EXTENSION_FIELDS`（`registry.ts`）、形の確認（`plugin-loader.ts` の `validatePluginShape`）、設定から名前で選ぶ処理と「登録されていない」ときの警告、画面のプラグイン一覧の表示名、`docs/plugins/` のページを揃えます。
- **設定のキーを足すとき**は、Web モードで誰が変えられるかを決めます（`packages/server/src/settings-api.ts` の `MANAGER_CONFIG_KEYS` か `ADMIN_CONFIG_KEYS`。どちらにも入れないと型の確認で失敗します）。コードを動かす、外部につなぐ、ファイルや DB の場所を決めるキーは、信頼の確認の対象（`packages/core/src/settings-trust.ts` の `INFRA_CONFIG_KEYS` と要約）にも足します。
- **サービス層のメソッドを足すとき**は、`WORKSPACE_METHODS` と `METHOD_CAPABILITIES` に足し（足さないと型の確認で失敗します）、役割ごとに断られるメソッドを書き下したテスト（`permissions.test.ts`）にも足します。リソースを受け取るメソッドは、必ず `ctx.docs.resource()` / `ctx.docs.get()` を通します（役割の `resources` で見えないリソースを「ない」と答えるため）。
- **書き込みを足すとき**は、権限の確認（`assertCan` など）、フックの呼び出し（`runBefore` / `runAfter`）、変更履歴を揃えます。リソースを書くときは `writeResource` を使います（`resource.write` のフックが呼ばれます）。あとのフックは、リソースのロックを離してから呼びます。
- **同梱のプラグインが設定を使うとき**は、プラグインを `Plugin` を返す関数にして、`openProject` の `builtins`（サービス層では `extraBuiltins`）に渡します。関数は、プロジェクトを開く（読み直す）たびに呼ばれ、`setup.settings` で設定ファイルの値を読みます（`packages/plugin-llm` が例です）。外部の接続先やコードの場所は、プラグインの設定に置きません（Web モードで `manage` の役割が変えられるため）。プロジェクト設定の基盤の項目（`generators` の `options` など）に置きます。
- **プラグインの設定の項目の種類を足すとき**は、SDK の `PluginSettingDef`、宣言と値の確認（`packages/core/src/plugin-settings.ts` の `validateSettingDefs` と `settingValueProblem`）、設定の画面の入力欄（`apps/web/components/PluginSettings.tsx`）、`docs/plugins/settings.md` を揃えます。設定ファイルの中身は、プロジェクトの設定ファイルの確認のハッシュに入ります（`settingsCandidate`）。プラグインの値の置き場所を足すときは、確認の対象から外れないようにします。
- **誤った設定で権限を広げない。** 書き方の誤った定義は、無視して既定に戻すのではなく、何もできない側に倒して警告にします（役割の定義がその例です）。
- 利用者に見せる文言（エラー、警告）には、何が、どこで、どう直せるかを書きます。プラグインの失敗は、プラグインの ID を添えて伝えます。

プラグインの例を文書に書くときは、実在の API だけを使い、実際に動かして確かめた範囲を書きます。

## 新しいプロジェクトの作成と、配布物に入る依存を変えるとき

- **プロジェクトを作る処理は、1 か所に置く。** 画面の「新しいプロジェクトを作る」、デスクトップ版のメニュー、コマンドラインの `init` は、どれもサービス層の `createProject`（`packages/server/src/new-project.ts`）を呼びます。作る設定の中身を変えるときは、ここだけを変え、期待する設定を書き下したテスト（`new-project.test.ts`）を直します。雛形に入れるのは、利用者が選んだ値と、同梱の実装の選択だけです（スタジオごとに違う値を足しません。足すときは [docs/ARCHITECTURE.md の 8 章](docs/ARCHITECTURE.md#8-決め打ちにしているもの)に書きます）。
- **作る処理は、すでにあるものを書き換えない。** すでに設定ファイルのあるフォルダには作らず、すでにあるリソースには触りません。最初のリソースは、開いたワークスペースの `createResource` で作ります（フォーマットとフックを通すため）。
- **確認済みの記録を広げない。** `createProject` が確認済みとして記録するのは、いま自分が書いた設定ファイルの中身のハッシュだけです。雛形に基盤の項目（`INFRA_CONFIG_KEYS`）を足すときは、その値が、利用者がその場で選んだものか、同梱の実装の選択だけであることを確かめます（外部につなぐ値や、コードを動かす値を、確認なしで通る道にしません）。
- **サービス層のパッケージに依存を足したら、配布物に入ることを確かめる。** Next の standalone は、画面のコードが import するものしか集めません。サービス層（`@loc-studio/*`）は実行時に Node が読み込むので、その依存は `npm run build:web` の最後（`apps/web/scripts/copy-static.mjs`）で standalone に足しています（`scripts/standalone-deps.cjs`）。配布物を作るとき（`after-pack.cjs`）と `npm run smoke:web` は、standalone の中だけで依存を解決できるかを確かめ、足りなければ失敗します。以前は `acorn` と `pg` が配布物に入っておらず、リポジトリの外に置いた配布物では、プロジェクトを 1 つも開けませんでした。
- **配布物は、リポジトリの外に写して確かめる。** リポジトリの中（`apps/desktop/release/win-unpacked` など）で動かすと、足りない依存が上の階層の `node_modules` で解決されてしまい、利用者の PC でだけ起きる失敗を見逃します。`npm run check:desktop` は、配布物を一時フォルダに写して起動します。配布物を公開する前に、必ずこれを通します。
- **配布物には、コマンドラインも入れる。** デスクトップ版の配布物は、`loc-studio-cli`（Windows は `loc-studio-cli.cmd`）で、コマンドラインを起動できます（`apps/desktop/scripts/stage-server.mjs` が `apps/cli/dist` を写し、`after-pack.cjs` が入っていることを確かめます）。コマンドラインのパッケージに依存を足したら、配布物の `resources/server/node_modules` で解決できることを、`npm run check:desktop` の「コマンドライン」で確かめます。
- **デスクトップ版のメニューからの操作は、ページを読み直さずに画面へ伝える。** 殻は `webContents.send`（`loc-studio:command`）で伝え、画面は `window.locStudio.onCommand` で受けます。ページを読み直すと、画面は起動時のプロジェクトを開き直すので、選んだプロジェクトが開きません。メニューの項目を足したら、`check-package.mjs` で、配布物のメニューを実際に押して確かめます。

## 設定の画面で、プロジェクト設定を編集できるようにするとき

- **設定する場所ごとに、読む値と書く先を揃える。** 設定の画面は、上の「設定する場所」で、この PC（`settings.json`）、プロジェクト（`loc-studio.project.json` と `loc-studio-plugin-settings/`）、このプロジェクトだけ（`loc-studio.local.json`）を切り替えます。欄を足すときは、場所ごとに、その場所の値（`settings()` の `localScopes`、`projectBase`、`projectLocal`、`pluginSettings()` の `storedValue` と `localValue`）を出し、その場所の保存先（`setLocalSetting`、`updateProjectSettings` と `setPluginSettings`、`updateProjectLocal`）に書きます。ある場所の値を、別の場所のファイルに書かないでください（上書きの値がチームの設定ファイルに入ると、ほかの人の設定が変わります）。保存の送り先は、テストに書き下します（`SettingsDialog.test.tsx`）。
- **秘密情報の値を、画面とサービス層の戻り値に出さない。** 秘密情報は、置いてある場所と出どころだけを返し（`settings().secrets`）、入力欄は保存したら空に戻します。プラグインが読む秘密情報を画面に出すには、プラグインの `secrets` に宣言します（名前を、画面のコードに並べません）。
- **設定の項目は、まるごと読んで、まるごと書く。** 設定の画面の編集（`apps/web/components/ProjectConfigEditors.tsx`）は、`settings().projectBase`（「このプロジェクトだけ」では、上書きを重ねた `settings().project`）の項目（`languages`、`columns` など）を手元で書き換え、`updateProjectSettings` でそのキーをまるごと置き換えます。画面に欄のない項目（プラグイン向けのオプション、選択肢の定義など）を消さないよう、書き換えるのは欄のある項目だけにし、ほかは受け取った形のまま残します。項目の並びも変えません（設定ファイルの差分を小さくするため）。保存する設定の形は、テストに書き下します（`settings-editors.test.tsx`、`config-edit.test.ts`）。
- **選択肢は、登録されているものから作る。** 足せる列と検証は、`settings().available`（レジストリに登録された列と検証）から出します。同梱のものの ID を、画面のコードに並べません（プラグインが足した列と検証も、同じように選べるようにするため）。画面に欄のない設定は、「詳細」の JSON で書けるようにします。
- **正しさを決めるのはサーバー。** 画面は、保存する前に分かる誤り（ID の重複など）を知らせるだけです。`updateProjectSettings` は、読み直せない設定を書かずに元に戻します。画面の確認を、サーバーの確認の代わりにしません。
- **同梱の実装だけの欄は、そうと分かるようにする。** 「CSV / TSV の列の対応」は、同梱の CSV / TSV のオプションだけを編集します。ほかのフォーマットや、まとめて編集できない書き方では、欄を出さずに、設定ファイルで編集するよう案内します（黙って別の意味の値を書きません）。こうした欄を足したら、[docs/ARCHITECTURE.md の 8 章](docs/ARCHITECTURE.md#8-決め打ちにしているもの)に書きます。
- **誰が変えられるかは、設定のキーで決まる。** 欄を足す前に、そのキーが `MANAGER_CONFIG_KEYS` と `ADMIN_CONFIG_KEYS` のどちらにあるかを確かめます。管理者だけのキー（基盤の項目）の欄は、`infrastructure` が true のときだけ出します（管理者でない人には、サービス層がその値を返しません）。コードの設定にあるキー（`projectFromCode`）と、権限のない人には、編集の操作を出しません。

## 絞り込みと、画面の状態を足す・変えるとき

- **絞り込みの条件は、表だけに作らない。** 行の条件は `RowFilter`（`packages/server/src/api-types.ts`）に足し、`prepareFilter` と `matchEntries`（`packages/server/src/rows.ts`）に実装します。`rows` とリソースをまたぐ `query` が同じ処理を通るので、表、ツリーの件数、検索ビュー、コマンドラインの `query` に同じ条件が効きます。画面は `toRowFilter`（`apps/web/lib/client/filters.ts`）で条件を組み立てます。表にだけ効く絞り込みを足すと、ツリーの件数や書き出しと数が合わなくなります。
- **列の値での絞り込みは、値を持つすべての列に出す。** ツールバーの「列で絞り込む」は、選択式の列をボタンで、ほかの列（キー、本文、文字や数値や日付の列、生成列、レビュー列）を「ほかの列」から選べるようにします。列の種類ごとに、絞り込めない列を作りません（アクション列だけは、値を持たないので出しません）。
- **スタジオごとの絞り込みの条件は、絞り込み（`RowFilterDef`）で足す。** 「訳文はあるが逆翻訳がまだ」のように、列の値の比較だけでは書けない条件や、スタジオのワークフローで決まる条件は、プラグインが絞り込みとして登録し、設定の `filters` で選びます（[docs/plugins/filter.md](docs/plugins/filter.md)）。アプリのコードに、特定の列やステータスを前提にしたボタンを足しません。選んだ絞り込みは、条件式の欄として解決するので（`packages/server/src/query.ts`）、ボタン（`RowFilter.named`）、条件式、コマンドラインの `--where` で同じ結果になります。
- **行を選んで何かをする操作は、同じ条件（`RowFilter`）で行を選ぶ。** 「条件に合う行すべてに実行する」操作を足すときは、行を画面やコマンドラインの側で集めて名指しするのではなく、サービス層のメソッドが `RowFilter` を受け取り、`prepareFilter` と `matchEntries` で行を選びます（`runAction` の `filter` がその例です。画面の「一括アクション」とコマンドラインの `run --where` が使います）。画面に見えている行数と、実際に対象になる行がずれないよう、対象の言語（`languages`）も一緒に渡します。リソースをまたぐ操作は、`query` の結果のリソースを順に回し、リソースごとの権限の確認（`ctx.docs.get`）を通します。
- **生成列の生成も、同じ条件（`RowFilter`）で行を選ぶ。** `generate` の `filter` は、`runAction` の `filter` と同じく、サービス層が `prepareFilter` と `matchEntries` で行を選びます（画面の「一括アクション」の「生成」と、コマンドラインの `generate --where` が使います）。画面の「一括アクション」は、アクションと生成を同じ窓（対象の範囲、まとめて送る行数、結果の数）で扱います。片方にだけ範囲や条件を足さないでください。
- **外部に送る操作は、1 回にまとめる数（バッチサイズ）を、実行する人が選べるようにする。** 生成は `generate` の `batchSize`（既定は生成器の `batchSize`）、アクションは `runAction` の `batchSize`（既定は 1 行ずつ。2 以上は `runBatch` を実装したアクションだけ）です。形の確認は `packages/server/src/batch-size.ts` の 1 か所で行います。生成器やアクションの中に、まとめる数を決め打ちしないでください（既定を持つだけにします）。同梱の LLM の生成器の既定は、1 件ずつです。
- **生成を実行する人が、その実行だけ変えられる値は、生成器が宣言する。** プロンプト、モデル、推論の強さのように、実行のたびに変えたい値は、生成器の `params` で宣言し、生成を確かめる画面は、その宣言から入力欄を作ります（項目を、画面のコードに並べません）。変えた値は、`generate` の `overrides` で渡り、サービス層が、宣言にないキーと種類の合わない値を断ります。接続先のように、実行する人に変えさせてはいけない値は、宣言しません（モデルは、設定に並べた候補だけを選べるようにします）。コマンドラインは、同じ値を `generate --param` で受けます。
- **生成し直しと、対象外の数は、どの入口でも同じにする。** キャッシュ済みのセルを生成し直すかどうか（`generate` の `force`）と、対象にならなかったセルの数（結果の `skipped`）は、サービス層が決めます。画面（生成を確かめる画面）とコマンドライン（`--force`、件数の出力）は、それを出すだけにします。まとめての生成で対象にしないセルは、生成器が入力の `bulk: false` で知らせます（アプリのコードに、ステータスの値などでの分岐を書きません）。
- **まとめて実行する操作は、確かめてから実行し、結果を数で返す。** 画面は、対象の行数を見せて確かめてから実行し、終わったら、合った行、反映した変更、エラーの数と内容を出します（`MatchActions.tsx`）。コマンドラインは、同じ数を出力と `--json` に入れます。ジョブになる操作を続けて始めるときは、1 つ終わるのを待ってから次を始めます（ジョブの数の上限に当たるため）。
- **画面に部品を足すときは、設定で隠せるようにする。** ツリー、上下のバーに部品を足したら、SDK の `UiPartId` と `packages/core/src/ui-config.ts` の `UI_PARTS` に ID を足し、画面は `uiHidden`（`apps/web/lib/client/ui-parts.ts`）で出し分けます。[docs/CONFIG.md の ui](docs/CONFIG.md#ui) の表にも足します。ツールバーの部品は、`UI_PARTS` に入れず、次の項目のとおりに足します（設定の `toolbar` の `hide` で消せます）。隠すのは見た目だけで、権限の確認の代わりにしません。
- **ツールバーに部品を足すときは、同梱のプラグインの部品として登録する。** ツールバー（`apps/web/components/Toolbar.tsx`）は、`info().toolbarItems` の部品を、まとまりごとに並べるだけです。部品を足すときは、JSX を直接足さずに、SDK の `ToolbarComponentId` に名前を足し、コアの `TOOLBAR_COMPONENTS`、画面の中身（`Toolbar.tsx` の `components`）、同梱のプラグインの登録（`packages/builtin/src/toolbar.ts`。ID は `builtin.toolbar.` に部品の名前を付けたもの）を揃えます（[同梱のプラグインの実装の文書](docs/bundled-plugins/builtin/implementation.md#変えるときに揃えるもの)）。登録した部品は、設定に何も書かなくても標準の並びに入り、設定の `toolbar` の `hide` で消せます（部品ごとに、隠すための ID や分岐を足しません）。切り替えの部品（見え方を選ぶもの）を足すときは、ツールバーに並んでいないときに見え方を既定に戻します（`toolbarHas`。消したのに、前に選んだ見え方が残って戻せない、という状態にしません）。部品にしないのは、消せない「保存」と「絞り込みを解除」だけです。
- **集計の条件も、同じ条件（`RowFilter`）と条件式で書く。** 集計（`summary`）は、`query` と同じく `prepareFilter` と `matchEntries` で行を選び、数える条件は条件式（`compileQuery`）で書きます。画面の集計、お気に入りの集計、コマンドラインの `query --count` が同じ処理を通ります。画面の側で行を数えません。
- **集計の計算列も、サービス層が計算する。** 計算列（`SummaryDef` の `calcs`）の式の解釈、計算、桁をそろえた文字は、コア（`packages/core/src/summary-calc.ts`）とサービス層（`summary-api.ts`）が決めます。画面は、サービス層が返した文字（`labels`）を出すだけにし、画面の側で率を計算したり桁をそろえたりしません（画面、書き出した CSV、コマンドラインの `query --calc` / `--percent` で値がずれるため）。式に書けるもの（関数、演算子）や表示形式を足すときは、解釈と確認（`parseCalc`、`parseSummaryCalcs`）、画面の入力候補と「率や差を選んで追加」の形（`apps/web/lib/client/calc-text.ts`）、コマンドライン、文書（[docs/QUERY.md の計算列](docs/QUERY.md#計算列)、[docs/CONFIG.md の favorites](docs/CONFIG.md#favorites)）を揃えます。式に、列の ID、言語 ID、選択肢の値を決め打ちしません（式に書ける名前は、行数と原文の量、その定義の数える条件と計算列の見出しだけです）。
- **式を書かせる入力欄には、入力候補と、選んで作る方法の両方を付ける。** 条件式や計算式を入力させる欄は、書き方を覚えていない人が使えるように、入力候補の出る欄（`SuggestInput`。`apps/web/components/ConditionEditor.tsx`）にし、欄や列を選んで式を作る方法（条件式は `ConditionBuilder`、計算式は「率や差を選んで追加」）も添えます。選んで作った結果は式として欄に入れ、選んで作る方法でしか書けない条件を作りません（お気に入り、設定の `favorites`、コマンドラインで同じ式を使えるようにするため）。式がひと区切り付いた位置の候補は、選んでいない状態で出します（`SuggestResult` の `passive`。Enter で式を確定できるようにするため）。
- **お気に入りの形を足すときは、個人のお気に入り（`GridPrefs` の `Favorite`）と、プロジェクトのお気に入り（設定の `favorites`、`ProjectFavorite`）の両方で扱う。** 画面は、2 つを `favoriteItems`（`apps/web/lib/client/ui-parts.ts`）で 1 つの並びにして、メニュー、パネル、ツールバーのボタンに出します。片方にだけ項目を足さないでください。
- **条件式（`where`）の欄や比べ方を足すとき**は、解釈（`packages/server/src/query.ts`）、画面の組み立てと補完（`apps/web/lib/client/query-text.ts` の `queryFields`、`opsFor`、`suggest`）、文書（[docs/QUERY.md](docs/QUERY.md)）を揃えます。条件式に、列の ID、言語 ID、選択肢の値を決め打ちしません（欄は設定の列から作ります）。
- **画面の状態は、サーバー側に保存する。** 開いているリソース、絞り込み、並べ替え、列の表示、お気に入りなど、開き直したときに戻すものは `GridPrefs`（`apps/web/lib/client/prefs.ts`）に足します。`uiState` / `setUiState` で、その PC の DB に保存されます。ブラウザの localStorage だけに置かないでください。デスクトップ版は起動のたびに内部サーバーのポートが変わり、ポートごとに分かれる localStorage は、次の起動で読めません（列の幅や表示する言語は、以前は localStorage だけに置いていました）。
- **設定の画面に項目を足すときは、ページに入れる。** 設定の画面は、左の一覧の種類の下にページを並べ、開いたページの項目だけを出します（プロジェクト設定は `SettingsDialog.tsx` の `PROJECT_SECTIONS`、プラグインの設定はプラグインごと）。1 つのページに、役目の違う項目を並べて、スクロールで探させる作りにしません。ページを移ると欄が作り直されるので、保存していない変更は、移る前に確かめます（`guard`）。
- **すぐに読ませたい説明は、`Tip` で出す。** 検証の指摘や失敗の理由のように、カーソルを合わせたら待たずに読ませたい説明は、ブラウザの `title`（出るまでに時間がかかる）ではなく、`Tip`（`apps/web/components/Tip.tsx`）で出します。ボタンの役目の説明のように、待って読めば足りるものは、`title` のままで構いません。
- **ダイアログを足すときは、`Dialog` に `sizeKey` を付ける。** ダイアログの大きさは、利用者が端をドラッグして変えられ、種類（`sizeKey`）ごとに画面の状態に覚えます。大きさをスタイルシートで決めるときは、`min(○px, 100%)` の形にして、窓より大きくならないようにします（利用者が変えた大きさも、同じ形で付きます）。中身は、ダイアログが小さくなってもスクロールして見られるようにします。
- **保存してあった状態は、形が古くても読めるようにする。** 項目を足したら、その項目のない状態と、設定が変わって合わなくなった状態（なくなった列やリソース）で画面が壊れないことを確かめます。合わない絞り込みは、外して知らせます（`Studio.tsx` の `onRowsError`）。

## テストの決まり

テストを足す・直すときは、次の 2 つを確かめます。

1. **そのテストは、退行を見つけるか。** 実装を壊しても通るテストは、ないのと同じです。
2. **退行を防ぐテストが足りているか。** 変えた振る舞いのうち、壊れたら困るものにテストがあるか。

### 退行を見つけるテストにする

- **実装を一時的に壊して、テストが落ちることを確かめます。** 新しい振る舞いのテストを書いたら、その振る舞いを決めている条件を 1 つずつ外して（`if (...)` を `if (false)` にする、行を消す、など）テストを走らせます。まとめて行うには `scripts/mutation-check.mjs` を使います。壊し方の一覧は `scripts/mutations/` にあるので、振る舞いを足したら、その振る舞いを決めている条件の壊し方も足します。実装を直して一覧の `from` の文字列が合わなくなったら（`SKIP` と出ます）、一覧のほうを直します。通ってしまった（生き残った）ら、その振る舞いを確かめるテストを足します。壊しても外から見た結果が変わらない変更は、生き残って当然なので、壊し方を見直します。
- **期待値は、テストに書き下します。** 実装の表や定数から期待値を作ると、表を誤って変えてもテストが一緒に変わり、気づけません。役割ごとの権限、既定の列、同梱の選択肢などは、テストに値をそのまま書きます。
- **結果を確かめます。** 「例外にならない」「何かが返る」だけの確認（`rejects.toBeDefined()`、`toBeTruthy()`）は使いません。エラーなら `code` と、理由が分かる文言の一部を確かめます。書き込みなら、ファイルや DB の中身がどうなったか、変わってはいけないものが変わっていないかを確かめます。
- **断る処理は、断ったあとの状態まで確かめます。** 権限や検証で断ったら、リソース、値、履歴が変わっていないことを確かめます。
- **時間で確かめません。** 「何ミリ秒以内」「何ミリ秒待つ」という確認は、テストを並べて走らせたときの混み具合で、通ったり落ちたりします。速さは、仕事の量を数えて確かめます（バリデータや `parse` を呼んだ回数。`scale.test.ts`）。待つ必要があるときは、条件が成り立つまで待ちます（`lock.test.ts` の `waitUntil`）。「まだ古くない」ことを確かめるときは、期限をテストの所要時間よりずっと長くし、古い状態は時刻を書き換えて作ります。時間の予算そのものを見るテストは `*.perf.test.ts` に置き、`npm run test:perf` で単独に走らせます。
- **前の操作が終わるのを待ってから、次の操作をします。** 画面は、操作の途中のボタンを無効にします。無効のボタンを押しても何も起きないので、テストが「API を呼んだ」ことだけを待って次のボタンを押すと、応答が遅いときにだけ落ちます（管理の画面のテストで、全体を走らせたときにだけ落ちる失敗になっていました）。ボタンが有効になるのを待ってから押します（`web.test.tsx` の `press`）。画面のテストの `fetch` のモックは、応答をあとのタスクで返します。
- **飛ばすときは、飛ばしたと分かるようにします。** 環境によってできない確認（シンボリックリンク、Postgres）は `it.skipIf(...)` で飛ばします。テストの中で黙って `return` すると、何も確かめていないのに通ったように見えます。環境に左右される部分は、ほかの確認と別のテストに分けます。
- **Windows でだけ落ちるテストを、環境のせいと決めつけません。** 以前「ファイルを消せない（`EBUSY`）」で落ちていたテストは、失敗したときに DB を閉じない実装の不具合でした。原因を調べてから扱いを決めます。

### モックを使いすぎない

- **Node 側のテストは、本物を使います。** 一時フォルダに写したサンプルのプロジェクト、SQLite、CSV に、本物のプラグイン（`Plugin` のオブジェクト）を登録して動かします（`packages/server/src/testing.ts` の `makeTestProject`）。`vi.mock` でモジュールを差し替えません。確かめたい処理そのものをモックに置き換えると、テストはモックを確かめるだけになります。
- **プラグインの振る舞いを確かめたいときは、テスト用のプラグインを書きます。** 呼ばれた回数や受け取った値は、そのプラグインが記録します（`workflow.test.ts`、`watch.test.ts` が例です）。
- **モックにしてよいのは、プロセスの外との境目だけです。** 外部の HTTP（`host.fetch` に渡す関数）、時計、画面のテストでの API クライアントが当たります。
- **画面とサーバーをつないだ動きは、モックでは分かりません。** コンポーネントのテスト（jsdom と API のモック）に加えて、`apps/web/scripts/browser-check.mjs` が、本番ビルドのサーバーに本物のブラウザでつないで操作します。画面に操作を足したら、ここにも確認を足します。
- **画面のテストの API のモック（`apps/web/test/fixtures.ts` の `mockApi`）は、サービス層の型に合わせます。** `satisfies` で `WorkspaceApi` と比べているので、メソッドを足したらモックにも足します。モックの戻り値を、サーバーが返さない形にしません。
- **呼び出しの確認だけで終わらせません。** 「API をこの引数で呼んだ」に加えて、利用者に見える結果（表示、無効になったボタンと理由、通知）を確かめます。

### テストの書き方

- テストの名前は、確かめている決まりを日本語の文で書きます（「〜は〜する」）。落ちたときに、名前だけで何が壊れたか分かるようにします。
- 1 つのテストに、環境に左右される確認と、どこでも動く確認を混ぜません。
- 前のテストの結果に頼るテスト（`scale.test.ts` のように、覚えた結果を前提にするもの）は、その旨をコメントに書きます。
- テスト用の補助は `testing.ts` や `src/testing/` に置き、`index.ts` からは書き出しません。

## 文書

- 振る舞いを変えたら、同じ変更で文書を直します。使い始めの手順（新しいプロジェクトの作り方を含む）は [docs/GETTING-STARTED.md](docs/GETTING-STARTED.md)、設定は [docs/CONFIG.md](docs/CONFIG.md)、プラグインは [docs/PLUGINS.md](docs/PLUGINS.md) と `docs/plugins/`、同梱のプラグインは `docs/bundled-plugins/`、サービス層は [docs/SERVER-API.md](docs/SERVER-API.md)、権限は [docs/WEB-MODE.md](docs/WEB-MODE.md)、絞り込みと条件式と検索ビューと一括アクションは [docs/QUERY.md](docs/QUERY.md)、用語集は [docs/GLOSSARY.md](docs/GLOSSARY.md) です。
- 同梱のプラグイン（`packages/builtin`、`packages/plugin-llm`）の振る舞い、設定、既定を変えたら、[docs/bundled-plugins/](docs/bundled-plugins/README.md) の、そのプラグインの文書も直します。
- プロジェクト設定のキーを足す・変えるときは、[docs/CONFIG.md](docs/CONFIG.md) の 3 か所を揃えます。キーの表（型と意味）、キーごとの扱いの表（省略したとき、基盤の項目か、Web モードで誰が変えられるか、設定の画面の欄）、「すべてのキーを書いた例」です。例は、書き換えたら、実際に読み込んで、警告が出ないことを確かめます（CLI の `plugins` と、サービス層の `info().warnings`）。
- 文書には、確かめたことと確かめていないことを分けて書きます。動かしていない手順を、動かしたように書きません。
- 文章は、利用者が何をすればよいか、何が起きるかを普通の文で書きます。矢印の連なり、全角ダッシュでの言い換え、決め文句は使いません。

## 作業の進め方

- 原因や仕様を、コードと実行結果で確かめてから直します。「たぶんこうだろう」で直しません。
- 変更を始める前に `git status` で作業ツリーの状態を確かめ、自分の変更とそれ以外を区別できるようにします。
- 一時ファイルは `tmp/` に置き、終わったら消します。リポジトリの外には書きません。
