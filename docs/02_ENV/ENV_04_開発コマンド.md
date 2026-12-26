# 開発コマンド (Development Commands)

開発で使用するコマンドの一覧．コマンドが新しく確定・変更された時は本ファイルに反映する（CLAUDE.md「開発コマンド」参照）．
環境構築（初回セットアップ・環境変数）の手順は [ENV_02_環境構築手順](ENV_02_環境構築手順.md) を参照．

## アプリの起動 (Running the App)

| コマンド | 内容 |
| --- | --- |
| `npm run dev` | 開発サーバーを起動する（<http://localhost:3000>） |
| `npm run build` | 本番ビルドを作成する |
| `npm run start` | 本番ビルドをローカルで起動する（`npm run build` 後に実行） |
| `npm run dev -- -p <ポート>` | ポートを指定して開発サーバーを起動する（ワークツリー用．使ってよいのは 3001〜3005．下の「ワークツリーでの開発サーバー」） |

### 個人アプリ (Personal App)

| コマンド | 内容 |
| --- | --- |
| `npm run personal:dev -- -p <ポート>` | 個人アプリの開発サーバーを起動する（省略すると 3005．3001〜3005 の空きを使う） |
| `npm run personal:build` / `npm run personal:start` | 本番ビルドの作成と，ローカルでの起動 |
| `npm run personal:lint` / `npm run personal:typecheck` | lint・型チェック（直下の `lint`・`typecheck` は個人アプリを含まない） |
| `npm run personal:test` | 個人アプリのテスト（直下の `test` は個人アプリを含まない．DB 不要） |
| `npm run personal:format` | 整形 |

- 依存は直下の `npm ci` で入る．環境変数は `apps/personal/.env.local` に `NEXT_PUBLIC_SUPABASE_URL` と `NEXT_PUBLIC_SUPABASE_ANON_KEY` の 2 つだけを置く（見本は `apps/personal/.env.example`．service role キーは置かない）
- 成績を見るには，かるた会アプリの「メンバー」画面で自分に選手を設定しておく
- `src/` の共有部分を変えたときは，個人アプリの lint・型チェック・テストも実行する

## ワークツリーでの開発サーバー (Dev Server in Worktrees)

`.claude/worktrees/` のワークツリーで並行して作業するとき，2 つ目以降の開発サーバーは 3000 以外のポートで起動する（3000 は元の作業ディレクトリと取り合う）．ワークツリーの作り方は `.claude/rules/git-conventions.md`「ワークツリー」．

### 起動手順 (Steps)

ワークツリーのディレクトリ（例: `.claude/worktrees/player-jump`）で実行する．

```bash
# 1. 環境変数を元の作業ディレクトリからコピーする（.env.local は .gitignore の対象で，ワークツリーには無い）
cp ../../../.env.local .env.local

# 2. 依存をインストールする（node_modules もワークツリーには無い）
npm ci

# 3. 空いているポート（3001〜3005）を指定して起動する
npm run dev -- -p 3001
```

- ブラウザでは `http://localhost:3001`（または `http://127.0.0.1:3001`）を開き，Google ログインする．ログイン後は同じポートに戻ってくる
- ワークツリーで使うポートは 3001〜3005 とする（3000 は元の作業ディレクトリ用）．ログインできるのは 3000〜3005 だけである．ローカル Supabase の認証設定（`supabase/config.toml` の `[auth]` の `additional_redirect_urls`）が戻り先として許可しているのがこの範囲だけで，範囲外のポートでログインすると戻り先が拒否され，既定の `http://127.0.0.1:3000/?code=...` に送られる（3000 で何も動いていなければ ERR_EMPTY_RESPONSE になる）
- 使用中のポートを指定すると `npm run dev` が起動に失敗する．`ss -ltn | grep ':300'` で使用中のポートを確かめて別の番号にする
- Dev Container では，新しく起動したポートを VS Code が自動で転送する（「ポート」タブに出る）．転送先のホスト側のポート番号が別の番号に変わったときは，その番号が 3000〜3005 に入っていることを確かめる（ブラウザで開いた URL のポートが戻り先になるため）
- 止めるときは `Ctrl + C`．ローカル Supabase は他のワークツリーも使っているので `supabase stop` しない

### 人間の動作確認用の開発サーバー (Dev Server for Human Review)

`/implement` で人間に動作確認を依頼するとき，開発サーバーは **Claude が起動する**（人間にコマンドを頼まない．`.claude/skills/implement/SKILL.md`「動作確認用サーバーの起動」）．ワークツリーを片付けるとき（`/commit merge`）に，Claude が確認なしで止める．

1. 作業ディレクトリ（ワークツリーならその絶対パス）に `.env.local` と `node_modules` が無ければ用意する（上の「起動手順」の 1・2）
2. ポートを選ぶ: ワークツリーでは 3001〜3005 のうち空いている番号（`ss -ltn | grep ':300'` で確かめる），元の作業ディレクトリでは 3000
3. Bash のバックグラウンド実行で `npm run dev -- -p <ポート>` を起動する
4. `curl -s -o /dev/null -w '%{http_code}' --max-time 60 http://localhost:<ポート>/` が 200 を返すまで待つ（最初の表示はコンパイルで 10 秒前後かかる）
5. 人間に `http://localhost:<ポート>` と作業ディレクトリを伝える

※ ブラウザで開けないのにサーバーのログ（バックグラウンド実行の出力）にアクセスが 1 件も出ない場合は，VS Code のポート転送が古いまま残っている．同じポートで直そうとせず，空いている別のポートで起動し直して URL を伝え直す（2026-12-17，3001 の転送が「×」でも消せず，3004 で起動し直して開けた）．コンテナの負荷が高い（`uptime` の load average がコア数を大きく超える）ときは転送そのものが遅れるので，少し待ってから開き直してもらう

### ローカル Supabase は全ワークツリーで共有 (Shared Local Supabase)

ローカル Supabase（DB・認証）は 1 つだけ起動し，全ワークツリーで共有する（`config.toml` の `project_id` が同じなので，どのワークツリーで `supabase` コマンドを実行しても同じコンテナを操作する）．

- マイグレーションを当てる（`supabase db reset`・`supabase migration up` 等）と，他のワークツリーの開発サーバーにも影響する．`db reset` はログイン済みユーザー（`auth.users`）とローカルのデータも消す
- 別のブランチのマイグレーションが当たった DB のまま push すると，以前は pre-push フックが書き出す `seed.sql` に新しい列が入った（Issue #214）．今はフックが手元 DB の構造を今のブランチと比べ，一致しなければ書き出さない（[ENV_02](ENV_02_環境構築手順.md)「シードデータの運用」）．そのブランチの `seed.sql` を更新したいときは，そのブランチで `supabase db reset` してから push し直す
- マイグレーションを含むブランチの DB テストには `npm run test:db:isolated` を使う．専用の Supabase を一時的に起動するので，共有の DB を作り直さずに済む（下の「独立した DB での DB テスト」）
- マイグレーションを含む作業が終わったら，元の作業ディレクトリのブランチで `supabase db reset` して DB を戻す

### ログイン状態 (Login State)

ログイン状態の Cookie はホスト名ごとに保存され，ポートでは分かれない．どのポートの開発サーバーも同じローカル Supabase を使うので，`localhost:3000` でログインしていれば `localhost:3001` でもログイン済みになり，片方でログアウトすると両方ログアウトする．

- 別のユーザーで同時に確かめたいときは，ホスト名を `localhost` と `127.0.0.1` で使い分ける（ホスト名が違えば Cookie が別になる）か，片方をシークレットウィンドウで開く
- 同じホスト名の 2 つのポートで同時にログインを始めない（ログインの途中で使う Cookie を上書きし合い，後から戻った方が失敗する）．失敗したらログインし直す
- ログインは始めたのと同じホスト名・ポートに戻る（戻り先はブラウザで開いている URL から作る）．`localhost` で開いたら `localhost` のままログインする

### 認証設定を変えたとき (After Changing Auth Settings)

`supabase/config.toml` の `[auth]`（許可するポートの範囲等）を変えたら，ローカル Supabase を再起動して反映する．許可するポートの範囲を変えるときは，回帰テスト `supabase/config.test.ts` の `DEV_PORTS` と本節の記述も合わせて直す．

```bash
supabase stop
supabase start
```

- `supabase start` は実行したディレクトリの `supabase/config.toml` を読む．変更が入ったブランチ（マージ後なら元の作業ディレクトリの `main`）で実行する
- `supabase stop` は既定で DB のデータを残す（`--no-backup` を付けたときだけ消える）．再起動の間は全ワークツリーの開発サーバーが DB・認証に接続できなくなるので，他の作業の区切りで行う
- staging・本番の許可 URL は `[remotes.staging.auth]`・`[remotes.production.auth]` で別に定義しており，`[auth]` を変えても影響しない

## テスト (Testing)

| コマンド | 内容 |
| --- | --- |
| `npm run test` | 全テストを 1 回実行する（Vitest．`supabase/tests/` の RLS テストを含むため，ローカル Supabase の起動が必要）．最後に `npm run test:tz` も実行する |
| `npm run test:unit` | `supabase/tests/`・`scripts/setup-hooks/`・`.claude/` を除いたテストを実行する（DB 不要．CI の `unit-test` ジョブの 2 台分と同じ）．`npm run test:unit:main` → `npm run test:tz` の順に実行する |
| `npm run test:unit:main` | `test:unit` のうち `test:tz` を除いた部分だけを実行する．`-- --shard=1/2` のように渡すと一部だけを実行できる（CI で 2 台に分けるために使う．#330） |
| `npm run test:hooks` | pre-push フックのテスト（`scripts/setup-hooks/`）だけを実行する（DB 不要）．Git のリポジトリを何度も作るため時間がかかり，`test:unit` から分けている（#315）．`scripts/` 配下を変えたときは `test:unit` とあわせて実行する |
| `npm run test:tz` | 日本時間（`TZ=Asia/Tokyo`）に固定して動かすテスト（`*.tokyo.test.ts(x)`）だけを実行する（`vitest.tz-tokyo.config.ts`）．通常の `vitest run` からは除外されている |
| `npm run test:db` | `supabase/tests/` の RLS テストだけを実行する（ローカル Supabase の起動が必要．CI の `db-test` ジョブと同じ）．変更履歴のテストの一部（TRUNCATE・関数の権限・purge・pg_cron）は `docker exec <DB コンテナ> psql` で検証し，docker が使えないときはその分だけスキップする．コンテナ名の既定は `supabase_db_KarutaMatcher`（環境変数 `SUPABASE_TEST_DB_CONTAINER` で変更可）．パスワードのログインはフックで拒否されるため，テスト用ユーザーはマジックリンクでログインさせる（`supabase/tests/audit-test-helpers.ts` の `signInWithMagicLink`） |
| `npm run test:db:isolated` | 専用の Supabase を一時的に起動し，`supabase/tests/` のテストを実行して片付ける．共有のローカル DB には触れない．**マイグレーションを含むブランチの DB テストではこちらを使う**（下の「独立した DB での DB テスト」．#371） |
| `npm run test:watch` | テストをウォッチモードで実行する |
| `npx vitest run <パス>` | 特定のファイル・ディレクトリのみテストする（`*.tokyo.test.ts(x)` は `npx vitest run -c vitest.tz-tokyo.config.ts <パス>`）．`npm run test:unit -- <パス>` は引数が最後の `test:tz` にしか渡らないので使わない |
| `npm run mutation` | ミューテーションテストを実行する（Stryker．設定は `stryker.conf.json`） |

### 独立した DB での DB テスト (DB Tests on an Isolated DB)

`npm run test:db` は全ワークツリーで共有しているローカル DB を使うので，今のブランチのマイグレーションが当たっていないと正しく確かめられない．`npm run test:db:isolated`（`scripts/test-db-isolated.mjs`）は，今のワークツリーの `supabase/`（未コミットの変更を含むマイグレーションと seed）から専用の Supabase を起動し，テストの後に片付ける．

```bash
npm run test:db:isolated                          # 全件
npm run test:db:isolated -- keepalive             # ファイル名で絞り込む（-- の後は vitest にそのまま渡る）
```

- `node_modules` が要る（ワークツリーでは先に `npm ci`）．共有のローカル Supabase は起動していなくてもよい
- 起動と片付けだけで 1 分半ほどかかる（マシンの負荷が高いと 3 分を超えることがある）．Claude が実行するときは，途中で打ち切られないようバックグラウンドで実行する
- 複数のワークツリーで同時に実行してよい．ポートは 25400〜25599 の空いているところを，`project_id` は `KarutaDbTest_<ポート>_<乱数>` を使う
- 終了コードはテストの結果と同じ（起動の失敗は 1，前提の不備は 2，中断は 129・130・143）．テストの失敗・起動の失敗・中断（`Ctrl + C`，SIGTERM）のときも片付ける
- 片付けに失敗すると，片付けるコマンドが表示される．強制終了（SIGKILL）したときは片付けられないので，`docker ps -a --format '{{.Names}}' | grep KarutaDbTest` で残っている名前を調べ（他のワークツリーで実行中のものでないことを確かめる），`supabase stop --no-backup --project-id <supabase_db_ の後ろの部分>` で片付ける．`--all` は共有のローカル Supabase も止めるので使わない
- `supabase/config.toml` に知らないポートの設定が増える等，想定した形でなくなると，何も起動せずに止まる．`scripts/test-db-isolated.mjs` の `PORT_OFFSETS` を見直す

## ブラウザ検証 (Browser Verification)

Claude（verifier エージェント）がヘッドレス Chromium でアプリを操作し，エッジケース等を確認するための仕組み．通常は `/verify` 経由で使う．対象はローカル環境と staging 環境のみ（本番はガードが拒否する）．

| コマンド | 内容 |
| --- | --- |
| `/verify <観点>` | 現在の差分を対象に verifier エージェントがローカルで動作確認し，人間が確認すべき残り項目を報告する（L1） |
| `/verify staging` | `main` にマージ済みの変更を対象に，staging でしか確認できない項目だけを確認する（L3．`main` マージ後・リリースタグ前） |
| `/verify staging full` | staging でスモークスイート全体を流す（リリースタグ前・定期実行用） |
| `node scripts/browser-verify/run.mjs <シナリオ.mjs>` | 検証シナリオを 1 件実行する．dev サーバーが無ければ起動し，終了時に停止する（ローカル Supabase は事前に `supabase start` が必要） |
| `node scripts/browser-verify/run.mjs --all scripts/browser-verify/smoke` | スモークスイート（`scripts/browser-verify/smoke/*.mjs`）を順に実行し，ファイルごとの PASS / FAIL と合計を出す |
| `node scripts/browser-verify/run.mjs --all scripts/browser-verify/smoke --shard=1/2` | スモークスイートを 2 台に分けたうちの 1 台目の分だけを実行する（CI の `smoke` 用．#330）．名前順の一覧を 1 → 2 → 2 → 1 と折り返して配るので，シナリオを足しても必ずどれか 1 台に入る．不正な指定・当たるシナリオが 0 件・ファイル 1 つの指定との組み合わせは失敗する |
| `VERIFY_ENV=staging node scripts/browser-verify/run.mjs --all scripts/browser-verify/smoke` | staging 環境に対して実行する（`.env.verify.staging` が必要．`main` の反映を最大 15 分待ってから流す） |
| `node scripts/browser-verify/cleanup.mjs` | 残っている検証データ（異常終了・直接実行の残り）を実行 ID ごとに一覧する（何も消さない．他のセッションが実行中のものも出る）．staging は `VERIFY_ENV=staging` を付ける |
| `node scripts/browser-verify/cleanup.mjs <実行 ID>` | 指定した実行のデータだけを消す．実行 ID の無い `verify-` のかるた会は，かるた会の id を渡して消す |
| `node scripts/browser-verify/run.mjs --dry-run <パス>` | 接続せず，読み取った接続先・シナリオ一覧・出力先だけを表示する（設定の確認用） |
| `npx playwright install --with-deps chromium` | 検証用 Chromium を導入する（devcontainer 作成時に自動実行される．手動で入れ直す場合のみ） |
| `bash .devcontainer/post-create.sh` | devcontainer の初期セットアップ（npm install・各 CLI の導入・Git フック）を再実行する．コンテナ作成時の失敗から復旧するとき用（冪等） |

※ `--all` はディレクトリ指定と同義（ディレクトリを渡せば付けなくても配下の `*.mjs` を一括実行する）．ディレクトリ指定では配下の本数に関わらず出力先が `<出力ベース>/<シナリオ名>/run-<日時>-<乱数>/` とシナリオごとに分かれ，シナリオごとに `PASS` / `FAIL` / `ERROR`（結果不明: `result.json` が無い・異常終了）を表示する（1 件だけの実行でも状態行を 1 行出す）．
※ verifier が読むプロジェクト固有の情報（環境・ロール・テストデータの規約・待ち方・既知のノイズ・禁止操作・シナリオ例）は検証プロファイル `.claude/verify-profile.md` にまとめている．
※ 実行ごとに専用のかるた会（`verify-run-<実行 ID>`）と検証用ユーザーを作り，終わったら成否・中断に関わらずその実行のものだけを消す（`scripts/browser-verify/verify-run.mjs`．Issue #333・#334）．シードのテストかるた会は使わないので，画面を使いながらでも，複数の実行を同時にでも流せる．ただし，この方式より前のブランチのランナーは `verify-` のデータを全部消すため，同時に流さない．
※ ログインは Google OAuth を通らず，`scripts/browser-verify/session.mjs` が対象環境の Supabase の Admin API でテストユーザー（`browser-verify-<role>@run-<実行 ID>.example.test`）を作成してセッション cookie を注入する．シナリオ・スクリーンショットは `.browser-verify/`（gitignore 済み）に出力される．
※ staging 実行には `.env.verify.staging`（staging の保護を通り抜けるシークレット `STAGING_BYPASS_SECRET` と staging Supabase のキー）が必要．作り方は [ENV_02](ENV_02_環境構築手順.md)「staging 検証用の環境変数」．接続先は staging（`https://staging--karuta-matcher.netlify.app`）と staging Supabase のみ許可され，本番は `VERIFY_ENV` に何を指定しても拒否される（`scripts/browser-verify/guard.mjs`）．
※ staging のデプロイ反映は `GET /api/health`（`{ commit, env }` を返すログイン不要のエンドポイント．staging では通り抜けのヘッダーで到達する）で判定する．マイグレーションを含む場合は Actions「Supabase Migration」の成功も待つため `gh` の認証が必要．

## リント・フォーマット (Lint & Format)

| コマンド | 内容 |
| --- | --- |
| `npm run lint` | ESLint によるチェック |
| `npm run typecheck` | 型チェック（`next typegen` で `next-env.d.ts` とルートの型を生成してから `tsc --noEmit`） |
| `npm run format` | Prettier で `src/**/*.{ts,tsx}` を整形する |

## アプリのアイコン (App Icons)

| コマンド | 内容 |
| --- | --- |
| `node scripts/app-icon/generate.mjs` | 素材の `src/app/icon.svg`・`scripts/app-icon/favicon-16.svg` から `src/app/favicon.ico`（16/32/48px）と `src/app/apple-icon.png`（180px）を作り直す |

※ `favicon.ico` と `apple-icon.png` は生成物なので手で編集しない．素材を直したら必ず作り直す（作り直し忘れは `scripts/app-icon/generate.test.mjs` で検出される）．

## CI (Continuous Integration)

PR と `main` への push で `.github/workflows/ci.yml`（GitHub Actions の「CI」）が次のジョブを実行する．Dependabot の PR も対象．手元で同じ確認をするときは上記のコマンドを同じ順に実行する．
まず `changes` が PR の変更ファイルを調べ，`lint`・`unit-test`・`hooks-test`・`db-test`・`smoke` のうち必要なものだけを並列に実行する（Issue #205・#319・#330）．最後に `test` が `lint`・`unit-test`・`hooks-test` の結果をまとめる．

| ジョブ | 内容 |
| --- | --- |
| `changes` | PR の変更ファイル（`refs/pull/N/merge` の第 1 親との `git diff`．日本語のファイル名が引用・8 進エスケープされないよう `core.quotePath=false` を付ける．Issue #216）を `scripts/ci-changes.mjs` に渡し，どのジョブを実行するかを決める（`npm ci` はしない）．続けてマイグレーションの版を確かめる（下記） |
| `lint` | マイグレーションの版の確認 → `npm ci` → `npm run lint` と `npm run typecheck`（同時に実行．下記） |
| `unit-test`（2 台） | `npm ci` → `npm run test:unit:main -- --shard=1/2`（2 台目は `2/2`）．2 台目は続けて `npm run test:tz` も実行する |
| `hooks-test` | `npm ci` → `npm run test:hooks`（関係する変更のときだけ．下記） |
| `test` | `lint`・`unit-test`・`hooks-test` の結果をまとめる**必須チェック**．自分ではテストを実行しない（下記） |
| `db-test` | マイグレーションの版の確認 → Supabase CLI の導入 → イメージの先読みを開始（下記）→ `npm ci` → `supabase start`（DB・Auth・REST・Kong のみ．マイグレーションと seed も適用される）→ `npm run test:db` |
| `smoke`（2 台） | Supabase CLI の導入 → イメージの先読みを開始（下記）→ `npm ci` → `supabase start`（`db-test` と同じサービス）と Chromium の導入（同時に実行．下記）→ `supabase status` の値で `.env.local` を作成 → `npm run build` → `npm run start` → スモークスイートの半分（「ブラウザ検証」の `run.mjs --all` に `--shard=1/2`・`2/2` を付ける．DB は台ごとに別）．**必須チェックではない**（下記） |

※ 実行するかの決め方（判定の本体は `scripts/ci-changes.mjs`）:

| 変更の中身 | `lint`・`unit-test` | `db-test` | `smoke` |
| --- | --- | --- | --- |
| ドキュメントだけ（`docs/**`・ルートの `*.md`・`.claude/**/*.md`・`LICENSE`） | スキップ | スキップ | スキップ |
| 上記以外（`src/` 配下の `.md` も含む） | 実行 | 変更が下の行に当たるときだけ | 変更が下の行に当たるときだけ |
| `supabase/**`・`src/test-utils/**`・`package.json`・`package-lock.json`・`vitest.config.ts`・`tsconfig.json`・`ci.yml`・`scripts/ci-changes.mjs`・`scripts/check-migrations.mjs`・`scripts/ci-prefetch-images.mjs`・`.devcontainer/post-create.sh` | 実行 | 実行 | 次の行に当たるときだけ |
| `src/**`・`public/**`・`supabase/**`・`scripts/browser-verify/**`・`package.json`・`package-lock.json`・`next.config.ts`・`postcss.config.mjs`・`tsconfig.json`・`ci.yml`・`scripts/ci-changes.mjs`・`scripts/ci-prefetch-images.mjs`・`.devcontainer/post-create.sh`（テストだけに使う `*.test.*`・`src/test-utils/**`・`supabase/tests/**` は除く） | 実行 | 上の行に当たるときだけ | 実行 |
| `main` への push・差分が取れない・`changes` が失敗した | 実行 | 実行 | 実行 |

※ フックのテスト（`npm run test:hooks`．#315）は，`scripts/**`・`src/test-utils/**`・`package.json`・`package-lock.json`・`vitest.config.ts`・`tsconfig.json`・`ci.yml` のどれかが変わったときと，全ジョブを実行するとき（上の表の最後の行）だけ動く．失敗すると必須チェックの `test` も失敗する．フックのテストが `scripts/` の外のファイルを読むようになったら，`scripts/ci-changes.mjs` の一覧にも足す．
※ マイグレーションの版の確認（`node scripts/check-migrations.mjs --head HEAD --base HEAD^1 --github`．Issue #234）: `supabase/migrations/` の版（ファイル名の先頭の数字）が重なっていないこと，PR で足したマイグレーション（PR 先のブランチに無いファイル）の版が PR 先のブランチの最新の版より新しいことを確かめ，問題があれば理由と改名のコマンドを出して失敗する．PR では `refs/pull/N/merge` を第 1 親（PR 先のブランチの先頭）と，`main` への push では直前の `main` と比べる（マージ後に見つかっても止められないが，リリース前に気付ける）．`changes` で変更箇所の判定に関係なく実行して早く失敗を見せ，必須チェックに効く `lint`（`test` がまとめる）と `db-test` でも先頭（`npm ci` の前）で同じ確認をする（`changes` が失敗すると `lint`・`db-test` は必ず実行されるため，そこで失敗させないとマージを止められない）．第 1 親が取れないときは重なりだけを確かめる
※ `test`・`db-test` はルールセット `protect-main` の必須チェックである．ワークフローの `on.*.paths` で絞るとチェックが「待ち」のままになりマージできなくなるため，ジョブ単位の `if:` でスキップしている（スキップされたジョブは成功扱い）．ジョブ名を変えない．`db-test` の結果に影響する設定ファイルを新しく足したときは，`scripts/ci-changes.mjs` の一覧にも足す．
※ `test` は，`lint`・`unit-test`・`hooks-test` をまとめるジョブである（Issue #330）．`unit-test` のように複数の台に分けたジョブは名前が `unit-test (1)` のようになり，必須チェックの名前と一致しないため，同じ名前 `test` のジョブを残している．
  - 保証すること: `changes` の判定と実際の結果を突き合わせ，動くはずのジョブが成功し，動かないはずのジョブがスキップされたときだけ成功する．1 台でも失敗・取り消し・時間切れになったとき，動くはずのジョブがスキップされたときは失敗する．スキップされた必須チェックは成功扱いになるため，`test` 自身は `if: always()` で必ず動かす（ドキュメントだけの変更でも動き，成功する）
  - `changes` が失敗したときは全ジョブが動くので，すべての成功を求める．`changes` の失敗だけでは `test` は失敗しない（版の確認の失敗は `lint`・`db-test` の同じ確認で検出する）
  - **必須にしたいジョブを足すときは，`test` の `needs` と，判定のステップ（`env` と `check` の行）の両方に足す**．足さないと，そのジョブが失敗してもマージできる
※ `unit-test`・`smoke` の台数を変えるときは，`ci.yml` の `matrix` の `shard` の一覧だけを変える（`--shard` の分母は台数から決まる）．
※ `smoke`（Issue #319）は必須チェックに入れていない（失敗してもルールセットはマージを止めない．CI での安定を確かめてから別途判断する）．ただし `/commit merge` は `gh pr checks --watch` で全チェックを待つため，`smoke` の完了も待ち，失敗すれば止まって報告する．
※ `smoke` が失敗したときは，その実行のページの Artifacts「browser-smoke-1」「browser-smoke-2」（失敗した台の分だけ．7 日で消える）に，スクリーンショット・`result.json`・アプリのログ（`app.log`）・イメージの先読みのログ（`supabase-images.log`）が残る．手元では `node scripts/browser-verify/run.mjs --all scripts/browser-verify/smoke` で同じシナリオを流せる．`next dev` ではなく本番ビルドで動かすのは，画面ごとの初回コンパイルの待ちと，StrictMode の二重実行による 401（#96）で不安定になるのを避けるため．アプリの動きに影響する設定ファイルを新しく足したときは，`scripts/ci-changes.mjs` の一覧にも足す．
※ リポジトリが public のため，フォークからの PR でもシークレットが渡らない構成にしている（`pull_request_target` を使わない・`secrets.*` を参照しない・`permissions` は `contents: read` のみ）．この前提は `.github/workflows/ci.test.ts` が検査しているので，崩す変更を入れるとテストが落ちる．
※ ユニットテストは外部サービスをモックしている．RLS テストとスモークはランナー上のローカル Supabase と，CLI が発行するローカル専用の鍵を使う．どちらもリモートの DB・シークレットを必要としない．実 DB を使うテストは `supabase/tests/` に置く（それ以外の場所に置くと `unit-test` ジョブで接続できずに落ちる）．
※ `lint` の lint と型チェック（Issue #327），`smoke` の `supabase start` と Chromium の導入（Issue #330）は，それぞれ同時に実行する．後者（型チェック・Chromium の導入）の出力は，前者の出力の後にまとめて出る．片方が失敗しても両方の結果を出してから，ジョブを失敗させる．Chromium の導入（apt）は配布サーバーが遅いことがあり，その間は `supabase start` が終わっていても次へ進まない．
※ `db-test`・`smoke` のポート（Issue #429）: `supabase/config.toml` のポート（54320〜54329）は，外への通信の送信元ポートに OS が自動で使う範囲（Linux の既定で 32768〜60999）に入っている．ほかの通信が先に使うと `supabase start` が `address already in use` で失敗するため，ジョブの最初に `net.ipv4.ip_local_reserved_ports` で自動の割り当てから外す．
※ `db-test`・`smoke` のイメージの先読み（`scripts/ci-prefetch-images.mjs`．Issue #327）: `supabase start` が使うイメージの取得を，`npm ci` 等と並行してバックグラウンドで進める．版は `supabase services -o json` から取るため，CLI の版を上げても書き換えは要らない（版が出ない Kong は先読みしない）．失敗してもジョブは止まらず，足りない分は `supabase start` が取得する．効いているかは「Show image prefetch log」のステップで分かる．`supabase start` の `-x` を変えて使うサービスを増減したときは，スクリプトの一覧も合わせる．
※ GitHub Actions の Supabase CLI の版（`ci.yml`・`supabase-migrate.yml`・`supabase-config.yml`・`release.yml` の `setup-cli` の `version`）は `.devcontainer/post-create.sh` の `SUPABASE_VERSION` と揃えている（`ci.test.ts` が一致を検査する）．`latest` にしない（CLI の更新で `config.toml` の書き方が使えなくなり，マイグレーションとリリースが止まったことがある）．devcontainer の版を上げるときは，これらのワークフローの `version`（`ci.yml` は `db-test` と `smoke` の 2 箇所）も同時に上げる．
※ テストの既定の環境は jsdom で，ファイルごとの起動に時間がかかる．DOM を使わないテスト（API Routes・`src/lib/`・`src/utils/` 等）は，ファイルの先頭に `// @vitest-environment node` を書く（#315）．`isolate: false` はテスト間でモックや状態が混ざるおそれがあるため使わない．CI で `vitest --changed` も使わない（import をたどって選ぶため，`ci.yml` や SQL をファイルとして読むテストが漏れる）．
※ 日付・時刻の境界（日本時間 0:00〜8:59 等）を確かめるテストは，ファイル名を `*.tokyo.test.ts(x)` にする．vitest のワーカーの中で `process.env.TZ` を変えても反映されないため，`vitest.tz-tokyo.config.ts` が子プロセス（`pool: 'forks'`）に `TZ=Asia/Tokyo` を渡して動かす．時刻は `vi.useFakeTimers()` と `vi.setSystemTime()` で固定する（#196）．
※ 並行作業のワークツリー（`.claude/worktrees/`）のテストは，どのコマンドでも拾わない（`vitest.config.ts` の `COMMON_EXCLUDE`．#403）．ワークツリーのテストは，そのワークツリーの中で実行する．

## 依存関係の更新 (Dependency Updates)

Dependabot の PR は `/deps-update` で処理する．以下は依存を手で更新するとき（`/implement` で追従する場合等）のコマンド．

| コマンド | 内容 |
| --- | --- |
| `npm ci` | ロックファイルどおりに依存をインストールする（ロックファイルを書き換えない）．検証の前にはこちらを使う |
| `npx -y npm@11 install --package-lock-only` | `package.json` を編集した後，ロックファイルだけを再生成する |
| `npm audit` | 既知の脆弱性を一覧表示する（更新の前後で比べて，対象の指摘が消えたことを確認する） |

※ ロックファイルは npm 11 で書かれている．devcontainer 同梱の npm 10 系で `npm install` すると，プラットフォーム別パッケージの `libc` 指定（34 箇所・約 100 行）が削られて差分が出る．ロックファイルの再生成は必ず npm 11 で行う．devcontainer の作成時（`post-create.sh` の `npm install`）にも同じ差分が出るので，その場合は `git checkout -- package-lock.json` で破棄する．
※ `--legacy-peer-deps` は使わない．完走はするが，peer 由来のパッケージ（`@testing-library/dom` 等）がロックファイルから消える．
※ `vitest` と `@vitest/coverage-v8` は peer で互いを同じ版に厳密固定している．必ず同時に同じ版へ上げる（片方だけ上げると `npm ci` が ERESOLVE で失敗する）．Dependabot も `.github/dependabot.yml` の `vitest` グループで 1 つの PR にまとめる設定にしているが，メジャー更新では 2 本の PR に分かれて届き，どちらも単独では CI が赤になった（#131・#135）．その場合は 2 本をまとめて手で更新する（`npx -y npm@11 install vitest@<版> @vitest/coverage-v8@<版>`）．
※ `package.json` の `overrides` は，上流が修正版に追従していない開発依存の脆弱性を塞ぐための一時的な措置である．`typed-rest-client` 配下の `qs`（`@stryker-mutator/core` → `typed-rest-client` の経路），`@stryker-mutator/core` 配下の `minimatch`，`@typescript-eslint/typescript-estree` 配下の `minimatch` を上書きしている．上流が修正版を取り込んだら該当行を外し，ロックファイルを再生成して `npm audit` に指摘が戻らないことを確認する（外し忘れると，上流の版指定と食い違ったまま固定され続ける）．

## リリース (Release)

| コマンド | 内容 |
| --- | --- |
| `/deploy-prod [vX.Y.Z] [対象コミット]` | 本番リリースを行う（前提チェック → 最終確認 → `gh release create` → `release.yml` の監視 → 本番の確認 → [ENV_06](ENV_06_デプロイ記録.md) への記録）．ユーザーが起動した時だけ動く．手順は `.claude/skills/deploy-prod/` |
| `gh release create vX.Y.Z --target <SHA> --title "vX.Y.Z" --generate-notes` | リリースタグを打ち，本番マイグレーション → Netlify 本番デプロイ（`.github/workflows/release.yml`）を起動する（`/deploy-prod` が使えない場合の手動の手順．[ENV_05](ENV_05_環境とリリース運用.md)「リリース手順」） |
| `gh workflow run deploy-staging.yml --ref main` | `main` の先頭を staging に出し直す（配信の失敗後・Netlify の環境変数を変えた後等．通常は `main` への push で自動配信される） |
| `gh run watch` | 直近のワークフロー実行（リリース等）の完了を待つ |

## かるた会の作成 (Creating an Organization)

かるた会はアプリからは作れず，運営がこのコマンドで作る（理由は [SPEC_02](../04_SPEC/SPEC_02_セキュリティ・アクセス設計.md)「かるた会の作成」）．

| コマンド | 内容 |
| --- | --- |
| `npm run org:create -- --env <環境> --name "<かるた会の名前>" --master <メールアドレス>` | 作る内容を確認する（読み取りだけで，何も書き込まない） |
| 上に `--apply` を付ける | かるた会を作り，指定した人をマスターにする．途中で失敗したら作った会を消す |

1. マスターになる人に，対象の環境のアプリに一度 Google ログインしてもらう
2. `--apply` を付けずに実行し，環境・名前・マスターを確かめる
3. `--apply` を付けて実行する．マスターがかるた会一覧を開き直すと，作ったかるた会が表示される

※ `--env` は必須で，`local`・`staging`・`production` のいずれか．接続先はそれぞれ `.env.local`・`.env.verify.staging`・`.env.ops.production.local`（[ENV_02](ENV_02_環境構築手順.md)「環境変数の設定」）だけから読み，シェルの環境変数は見ない．URL が指定した環境のものでなければ接続せずに止まる．
※ 次のときは何も書き込まずに止まる: マスターになる人がまだ Google ログインしていない，同じ名前のかるた会が既にある，名前が空・50 文字を超える・`verify-` で始まる（ブラウザ検証の後始末で消されるため）．
※ 終了コードは 0 = 成功・1 = 失敗・2 = 前提不備（引数・環境変数ファイル・接続先）．

## staging のデモデータ (Staging Demo Data)

staging の DB には seed も `dev_autojoin` トリガーも無く，Google ログインしてもどのかるた会にも所属しない．手作業でデータを作らずに staging の画面を確かめるためのコマンド．

| コマンド | 内容 |
| --- | --- |
| `npm run staging:seed -- <メールアドレス>` | `supabase/seed.sql` の「テストかるた会」（区分・選手・対戦）を staging に入れ，指定したユーザーを master として所属させる．何度実行しても重複しない（無い行だけ入れ，既にある行は書き換えない） |
| `npm run staging:seed -- <メールアドレス> --reset` | テストかるた会のデータ（区分・選手・対戦・休み・団体戦・操作履歴）を消してから入れ直す（staging で触って変わった行を seed の状態に戻す．かるた会の行と他のメンバーの所属は残す） |
| `npm run staging:seed -- --dry-run` | seed.sql から取り出す件数を表示するだけ（staging に接続しない） |

※ リポジトリ直下の `.env.verify.staging`（[ENV_02](ENV_02_環境構築手順.md)「staging 検証用の環境変数」）の `NEXT_PUBLIC_SUPABASE_URL` と `SUPABASE_SERVICE_ROLE_KEY` だけを使う．URL が staging（`iyqxjjopmjjnbgpsuiby.supabase.co`）でなければ書き込まずに止まる（本番・ローカルは対象外）．ワークツリーで実行するときは元の作業ディレクトリから `.env.verify.staging` をコピーする．
※ 指定したメールアドレスのユーザーが staging にいなければ何も書き込まずに止まる（ユーザーは作らない）．先にそのアカウントで staging（`https://staging--karuta-matcher.netlify.app`）に Google ログインしてから実行する．
※ データは実行時に seed.sql をパースして取り出す．マイグレーションで `players`・`matches` 等の列を足したら，`scripts/staging-seed.mjs` の `TABLE_COLUMNS` にも足す（列の数が合わないと書き込む前に止まる）．
※ かるた会の名前は `verify-` で始まらないため，ブラウザ検証の後始末・残りの掃除（`cleanup.mjs`）では消えない．

## ローカル Supabase (Local Supabase)

詳細な手順・トラブルシューティングは [ENV_02_環境構築手順](ENV_02_環境構築手順.md) を参照．

| コマンド | 内容 |
| --- | --- |
| `supabase start` | ローカル Supabase スタックを起動する |
| `supabase stop` | ローカル Supabase スタックを停止する |
| `npm run db:sync` | 共有のローカル DB を，今のワークツリーのマイグレーションと seed から作り直す（中身は `supabase db reset`）．実行前に，手元 DB とのマイグレーションの食い違い・消えるデータ（`seed.sql` に書き出していない行，テーブルごとの件数）・他のワークツリーとの食い違いを表示し，`y` で確認してから作り直す．確認を飛ばすときは `npm run db:sync -- --yes`．使いどころは下記「ワークツリーでの開発」（Issue #233） |
| `supabase db reset` | マイグレーションを適用し直し，シードデータ（`config.toml` の `[db.seed].sql_paths`）を投入する（確認なしで作り直す．普段は `npm run db:sync` を使う） |
| `supabase migration new <名前>` | `supabase/migrations/<版>_<名前>.sql` を作る．版は作った時刻（UTC の `YYYYMMDDHHMMSS`．秒まで）．**マイグレーションは必ずこれで作り，手で切りのよい時刻（`…000000` 等）を付けない**（別のブランチの版と重なる．Issue #234）．対話でない環境（Claude 等）では標準入力を待って終わらないことがあるので，`supabase migration new <名前> </dev/null` のように付ける |
| `node scripts/check-migrations.mjs [--head <rev>] [--base <rev>]` | マイグレーションの版の重なり（と，`--base` を付けたときは `<rev>` の最新の版以前の版を足していないか）を確かめる．引数なしは作業ツリーの重なりだけ．例: `node scripts/check-migrations.mjs --head HEAD --base origin/main`．終了コードは 0 = 問題なし・1 = 問題あり・2 = 確かめられない（CI と pre-push フックが使う．Issue #234） |

※ `db reset` はローカル DB を丸ごと初期化するため，`auth.users`（＝ログイン済みユーザー）も消える．そのままだと再ログイン時に作られる新規ユーザーはどのかるた会にも所属せず，RLS により何も表示されない．これを避けるため，ローカル専用シード `supabase/seeds/dev_autojoin.sql` が「新規ログインを自動でシードの『テストかるた会』に master として所属させる」トリガーを仕込む．したがって **`db reset` 後は Google ログインするだけでテストかるた会（選手・対戦入り）にアクセスできる**．
※ このトリガーはローカル限定（seed は本番 `db reset` で走らず，本番マイグレーションにも含まれない）．どのかるた会にも所属していない新規ユーザーの画面（かるた会一覧 `/organizations` の招待・運営への連絡の案内）をローカルで確認したいときは，`config.toml` の `sql_paths` から `./seeds/dev_autojoin.sql` を外すか同ファイルの `CREATE TRIGGER` を消して `db reset` する．
※ `supabase/migrations/` に足したマイグレーションの版が `main` の最新以前のまま push すると，pre-push フックが警告する（push は続く）．CI では失敗してマージできない．表示される `git mv` で新しい版に改名する（手元 DB に改名前の版で当てていたら `npm run db:sync` で作り直す）

## ワークツリーでの開発 (Development in Worktrees)

複数の Claude Code セッションで並行して作業するときは，`.claude/worktrees/` にワークツリーを作る（作り方・片付けは `.claude/rules/git-conventions.md`「ワークツリー」）．ワークツリーでアプリを動かすときは次の点に注意する．

- `.env.local`・`node_modules/` はワークツリーに含まれない．`.env.local` は元のディレクトリからコピーし，`npm ci` を実行する
- 開発サーバーのポート: ワークツリーでは 3001〜3005 を使う（3000 は元の作業ディレクトリ用）．起動手順は上記「ワークツリーでの開発サーバー」
- **ローカル Supabase（DB・認証）は全ワークツリーで 1 つを共有している**．あるワークツリーでマイグレーションを当てる・`db reset` すると，他のワークツリーから見た DB も変わる（`supabase migration up` では戻せないことがある）．pre-push フックは，手元 DB が push するブランチと食い違うと `seed.sql` を書き出さない（[ENV_02](ENV_02_環境構築手順.md)「pre-push フックについて」）

マイグレーションを含むブランチの DB テストには，共有の DB に触れない `npm run test:db:isolated` を使う（上記「独立した DB での DB テスト」）．

DB を今のワークツリーのブランチの状態に戻すには `npm run db:sync` を使う．次のときに実行する．

| とき | 理由 |
| --- | --- |
| ブランチのマイグレーションを当てて動作確認した後に，別のワークツリーの作業に戻るとき（戻った側で実行する） | 手元 DB に，戻った側のブランチに無い構造が残っている |
| ワークツリーを片付けた（マージ・削除した）後 | 片付けたブランチのマイグレーションが手元 DB に残っている |
| `main` を取り込んだ（`git pull`・`git merge origin/main`）後に，マイグレーションや `seed.sql` が変わったとき | 取り込んだマイグレーションが手元 DB に当たっていない．版が改名されていると `migration up` では直らない |
| pre-push フックが「手元 DB のマイグレーション（構造）がこのブランチと一致しない」と警告したとき | 一致しないままでは `seed.sql` を書き出さない |

- 実行すると，作り直す前に次を表示して `y` の確認を待つ（`y` 以外・入力なしで中止し，DB は変えない）
  1. 作り直しに使うワークツリー・ブランチ・マイグレーションの件数と，`supabase/` の未コミットの変更（未コミットのマイグレーションも含めて作り直す）
  2. 手元 DB に当たっているマイグレーションとの食い違い（DB にだけ当たっている版・DB に当たっていない版）
  3. 消えるデータ: `seed.sql` に書き出していない行の数（`seed.sql` の対象テーブルごと），全テーブルとログインユーザー（`auth.users`）の件数．今の DB を `seed.sql` の形で一時ファイルに書き出し，その場所を表示する（残したいデータがあれば中止して `bash scripts/dump-seed.sh` で `seed.sql` に書き出してから実行する）
  4. 他のワークツリーごとの，マイグレーションの食い違い（作り直すと，食い違うワークツリーから見て DB が合わなくなる．そちらに戻ったら，そちらで `npm run db:sync` する）
- 作り直した後は，`auth.users` も消えるのでログインし直す（ログインするとテストかるた会に自動で所属する．上記「ローカル Supabase」）
- Claude（verifier を含む）は，人間に頼まれない限り実行しない．必要なときは人間に実行を依頼する（共有の DB とログイン状態を消すため）
