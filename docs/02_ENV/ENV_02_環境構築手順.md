# 環境構築手順 (Development Environment Setup)

## 前提条件 (Prerequisites)

### 対象者

- 本手順は開発に参加する全メンバーが実施する．
- ホスト OS: Windows 10/11 / macOS / Linux

### 必要なアカウント

- GitHub アカウント（リポジトリへのアクセス権が付与済みであること）
- Supabase アカウント（招待済みであること）
  - ※ プロジェクトの作成は管理者が実施済み（ENV_03 参照）

## Docker Desktop のインストール (Install Docker Desktop)

### Windows の場合

1. Docker Desktop for Windows をインストールする
   - https://www.docker.com/products/docker-desktop/
2. インストール中に「Use WSL 2 instead of Hyper-V」を有効にする
3. インストール後，PC を再起動する
4. Docker Desktop を起動し，正常に動作することを確認する:

```bash
docker --version
```

※ WSL2 が未導入の場合は自動でインストールされる．

### macOS の場合

1. Docker Desktop for Mac をインストールする
   - https://www.docker.com/products/docker-desktop/
2. インストール後，Docker Desktop を起動する
3. 動作確認:

```bash
docker --version
```

### Linux の場合

1. Docker Engine をインストールする:

```bash
sudo apt install -y docker.io
sudo usermod -aG docker $USER
```

2. ターミナルを再起動して反映する:

```bash
docker --version
```

## VSCode と拡張機能のインストール (VSCode Setup)

### VSCode のインストール

- Visual Studio Code をインストールする:
  - https://code.visualstudio.com/

### 必須拡張機能

- Dev Containers（`ms-vscode-remote.remote-containers`）
  - ※ これだけで開始できる．ESLint / Prettier 等はコンテナ内に自動インストールされる．

## リポジトリのクローン (Clone Repository)

### SSH 鍵の設定（未設定の場合）

```bash
ssh-keygen -t ed25519 -C "your-email@example.com"
cat ~/.ssh/id_ed25519.pub
```

- 表示された公開鍵を GitHub > Settings > SSH and GPG keys に登録する．

### クローン

```bash
git clone git@github.com:<org>/<repo>.git
```

※ `<org>/<repo>` は実際のリポジトリパスに置き換える．

## Dev Container の起動 (Open in Dev Container)

### コンテナを開く

1. VSCode でクローンしたフォルダを開く
2. 左下の「><」アイコンをクリック，または `Ctrl+Shift+P` でコマンドパレットを開く
3. 「Dev Containers: Reopen in Container」を選択する

- 初回はイメージのダウンロードと構築に数分かかる．
- 完了後，ターミナルを開くとコンテナ内で作業できる状態になる．

### 自動的にセットアップされるもの

- Node.js 22（LTS．22.22.2 以上が必要．テスト環境の jsdom 31 の要件）
  - ※ Node のメジャーは devcontainer のイメージ（`typescript-node:22`）・`package.json` の `engines.node`・`.github/workflows/`（`ci.yml`・`deploy-staging.yml`・`release.yml`）の `node-version`・`@types/node` の 4 か所で揃え，ランタイムを上げるときは同時に上げる（`.github/dependabot.yml` で `@types/node` のメジャー更新は除外している）．Netlify へのデプロイは GitHub Actions のランナー（Node 22）でビルドする
- npm
- Supabase CLI
- GitHub CLI（`gh`）
- Google Cloud CLI（`gcloud`）
- Claude Code CLI
- VSCode 拡張機能: ESLint / Prettier / Claude Code for VSCode

※ ホスト側にこれらをインストールする必要はない．

### Claude Code の初回認証

- コンテナ内のターミナルで以下を実行し，Anthropic アカウントでログインする:

```bash
claude
```

- 初回起動時にブラウザが開き，認証を求められる．
- 認証完了後，`CLAUDE.md` のプロジェクト規約が自動で読み込まれる．

※ VSCode 拡張版も同様に初回認証が必要．

### MCP サーバの認証（Supabase）

`.mcp.json` に Supabase の MCP サーバが環境ごとに 2 つ（`supabase-staging`・`supabase-prod`）登録されている．Claude Code から各サービスを直接操作するには，初回のみサーバごとに OAuth 認証が必要（`/mcp` で各サーバを選ぶ．プロジェクト専用の Gmail でログインし，両プロジェクトを含む組織を許可する）．

1. Claude Code 内で各サーバの認証を実行すると認証 URL が表示される
2. ブラウザで URL を開き，対象アカウントで承認する
3. リダイレクト先（`localhost:<port>/callback`）は Dev Container がリモートのため接続エラー表示になるが正常．アドレスバーの URL を Claude Code に貼り戻すと認証が完了する

### 認証情報の永続化

以下のディレクトリは named volume にマウントされている（`devcontainer.json`）ため，「Rebuild Container」を実行しても認証が保持される．

- `/home/node/.claude` — Claude Code の認証情報・MCP 認証・設定
- `/home/node/.config/gh` — GitHub CLI（`gh`）の認証情報
- `/home/node/.config/gcloud` — Google Cloud CLI（`gcloud`）の認証情報・設定

※ GitHub CLI は初回のみ `gh auth login` が必要．認証後は上記 volume に保存され，再構築後の再認証は不要．

※ Google Cloud CLI は `.devcontainer/post-create.sh` で導入される（認証は自動では行わない）．`gcloud auth login` 等で認証した場合，認証情報は上記 volume に保存され，再構築後も保持される．

### ライブラリの追加・削除について

- パッケージの追加・削除は必ず Dev Container 内のターミナルで実行する:

```bash
npm install <package-name>
npm uninstall <package-name>
```

- ホスト OS 側で `npm install` を実行しないこと（他メンバーの環境で再現できなくなる）．

## 環境変数の設定 (Environment Variables)

### .env.local の作成

- プロジェクトルートに `.env.local` を作成する:

```bash
cp .env.example .env.local
```

- 以下の値を設定する（管理者から共有される）:

```text
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-key>
```

- `.env.example` にある `SUPABASE_SERVICE_ROLE_KEY` も使う．RLS を通さずに読み書きするサーバー側の処理（`src/lib/supabase/admin.ts`．メンバーの一覧・招待・権限変更，出欠表の取り込みと回答用ページ `/a/<トークン>` 等）に要り，未設定だとこれらが動かない．ローカルの Supabase を使う場合は，`supabase start` が「Secret」として表示する値（`supabase status -o env` の `SERVICE_ROLE_KEY` でもよい）を入れる．全データを読み書きできるキーのため，フロントエンドに公開しない（`NEXT_PUBLIC_` を付けない）

※ `.env.local` は `.gitignore` に含まれており，リポジトリにはコミットしない．

- MCP サーバー（AI 連携．`/api/mcp`・`/.well-known/oauth-protected-resource`・`/oauth/consent`）をローカルで試すときだけ，`.env.local` に次を足す（未設定・`true` 以外では各ルートが 404 を返す）:

```text
MCP_ENABLED=true
```

※ OAuth のトークンからの書き込みを拒否する RLS とパスワードのログインを拒否するフックがその環境に反映されるまで，staging・本番では `MCP_ENABLED` を設定しない（[TECH_01](../05_TECH/TECH_01_MCPサーバー設計.md)「読み取り専用の担保」）．

### staging 検証用の環境変数 (Environment Variables for Staging Verification)

Claude による staging 環境のブラウザ検証（`/verify staging`．`VERIFY_ENV=staging`）を使う場合だけ必要．ローカル検証（`/verify`）には不要．

```bash
cp .env.verify.staging.example .env.verify.staging
```

以下の値を埋める（`.env.verify.staging` は `.gitignore` 済み．**値はリポジトリに入れない**）．

| キー | 取得元 |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase（staging）ダッシュボード → Project Settings → Data API の Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | 同上 → API Keys の anon / publishable key |
| `SUPABASE_SERVICE_ROLE_KEY` | 同上 → API Keys の service_role / secret key（検証用ユーザーと検証用のかるた会の作成・削除，`npm run staging:seed` のデモデータ投入，`npm run org:create -- --env staging` に使う） |
| `VERIFY_BASE_URL` | staging アプリの URL（`https://staging--karuta-matcher.netlify.app`．[ENV_05](ENV_05_環境とリリース運用.md)） |
| `STAGING_BYPASS_SECRET` | Netlify の環境変数（Deploy Previews / Branch deploys）の `STAGING_BYPASS_SECRET` と同じ値（[ENV_03](ENV_03_管理者用環境構築手順.md)「staging の保護」．管理者から受け取る） |

- staging の Supabase プロジェクトは `iyqxjjopmjjnbgpsuiby`（本番 `fbgoamakfiijmcjhozzu` と混同しないこと．本番の値を入れてもガードが接続を拒否する）
- staging はアプリ側の Basic 認証で保護されているため，シークレットが無いとヘッドレスブラウザも `/api/health` も 401 になる．ランナーとヘルパーはシークレットをヘッダー `x-staging-bypass` に入れて通り抜ける
- 設定できたかの確認: `VERIFY_ENV=staging node scripts/browser-verify/run.mjs --dry-run --all scripts/browser-verify/smoke`（接続はせず，読み取った接続先と `protectionBypass: true` を表示する）．実際に接続するには `--dry-run` を外して 1 件流す（`… run.mjs scripts/browser-verify/smoke/01-auth.mjs`．約 20 秒）
- 「対象 URL に接続できません」で止まったときは，直前に出る `⚠ /api/health を取得できません: …` の理由を見る．`⚠ /api/health が 401 を返しました` なら staging の保護を通れていない（`STAGING_BYPASS_SECRET` の値が Netlify 側と違うか，Netlify 側で変更・削除されている）．Supabase の鍵は Legacy（`eyJ…`）と新形式（`sb_publishable_…` / `sb_secret_…`）のどちらでも動く
- マイグレーション適用の確認に GitHub Actions を参照するため `gh auth status` が通っていること

### 運営用スクリプトの本番の環境変数 (Environment Variables for Production Operations)

本番でかるた会を作る（`npm run org:create -- --env production`．[ENV_04](ENV_04_開発コマンド.md)「かるた会の作成」）運営だけが用意する．開発には不要．

```bash
cp .env.ops.production.example .env.ops.production.local
```

| キー | 取得元 |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase（本番 `fbgoamakfiijmcjhozzu`）ダッシュボード → Project Settings → Data API の Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | 同上 → API Keys の service_role / secret key |

- `.env.ops.production.local` は `.gitignore` の `.env.*.local` の対象．**値はリポジトリに入れない**．本番の全データを読み書きできるキーのため，使い終わったらファイルを消してよい
- `.env.production.local` という名前にはしない（Next.js が `next build`・`next start` で自動で読み込み，手元のアプリが本番の DB につながるため）

## ローカル開発環境の起動 (Start Local Environment)

### Supabase ローカル環境の起動

```bash
supabase start
```

- 初回は Docker イメージのダウンロードに時間がかかる．
- 起動後，ローカルの接続情報が表示される:

```text
API URL: http://localhost:54321
anon key: eyJ...
Studio URL: http://localhost:54323
```

### ローカル用環境変数の上書き（任意）

- ローカル Supabase を使う場合は `.env.local` を以下に変更する:

```text
NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321
NEXT_PUBLIC_SUPABASE_ANON_KEY=<supabase start で表示された anon key>
```

### 開発サーバーの起動

```bash
npm run dev
```

- ブラウザで http://localhost:3000 にアクセスして動作を確認する．
  - ※ ポートは Dev Container が自動転送するため，ホスト側ブラウザからアクセスできる．

### 停止

- 開発サーバー: `Ctrl + C`
- Supabase ローカル環境:

```bash
supabase stop
```

### シードデータの運用

ローカル DB の初期データは `supabase/seed.sql` で管理する．`supabase db reset` を実行するとマイグレーション適用後にシードデータが投入される．

#### DB をシードデータで初期化する

```bash
supabase db reset
```

- マイグレーション → シードの順に実行され，全データがリセットされる．
- 別の Dev Container 環境でも同じコマンドで同一のデータを再現できる．
- 普段は次の `npm run db:sync` を使う（消えるデータと他のワークツリーへの影響を確かめてから作り直せる）．

#### ローカル DB を今のブランチの状態に作り直す

ローカルの Supabase は全ワークツリーで 1 つを共有している．あるワークツリーでマイグレーションを当てると他のワークツリーの DB も変わり，版を改名したマイグレーション等は `supabase migration up` では直せない．手元 DB を今のワークツリーのマイグレーションと `seed.sql` から作り直すには，次を実行する（Issue #233）:

```bash
npm run db:sync
```

- 中身は `supabase db reset` だが，その前に，手元 DB とのマイグレーションの食い違い・消えるデータ（`seed.sql` に書き出していない行の数，テーブルごとの件数，ログインユーザー）・他のワークツリーとのマイグレーションの食い違いを表示し，`y` を入力したときだけ作り直す．今の DB は `seed.sql` の形で一時ファイルに書き出され，その場所が表示される
- 次のときに実行する: ブランチのマイグレーションを当てて動作確認した後（別のワークツリーに戻ったら，戻った側で），ワークツリーを片付けた後，`main` を取り込んだ後，pre-push フックが「手元 DB がこのブランチと一致しない」と警告したとき
- 残したいデータがあるときは，先に `bash scripts/dump-seed.sh` で `seed.sql` に書き出す（書き出した `seed.sql` はそのブランチのものになる）
- 表示の詳細と使いどころは [ENV_04_開発コマンド](ENV_04_開発コマンド.md)「ワークツリーでの開発」

#### シードデータの更新

ブラウザでデバッグ中にデータを変更した場合，以下のスクリプトで `seed.sql` を最新の DB データに更新できる:

```bash
bash scripts/dump-seed.sh
```

- 循環参照（`grade_templates` ↔ `organizations`）を考慮した順序で出力される．
- Supabase ローカル環境が起動している必要がある．
- 名前が `verify-` で始まる検証データ（かるた会・区分テンプレート・区分の選択肢・選手）と，それに従属・参照する行（除外したかるた会の選手，除外した選手を含む対戦など）は書き出さない．残す行が除外する行を参照している場合は，エラーで終了し `seed.sql` を書き換えない．
- `auth` スキーマ（`auth.users` 等）を参照する列（`players.updated_by`・`matches.updated_by` 等）は `NULL` にして書き出す．`seed.sql` には `auth.users` の行が無いため，手元 DB のユーザーの ID を書き出すと，別の環境では参照先の無い seed になる（Issue #247）．対象の列は書き出しのたびに DB のカタログ（外部キーの定義）から引くので，テーブル・列が増えても追従する．`NOT NULL` の列が対象に入った場合や，`INSERT` 行の列の並びがカタログと合わない場合は，エラーで終了し書き出し先を書き換えない．
- `seed.sql` を手で直したときは，同じ内容をローカル DB にも反映しておく（反映しないと，次の書き出しで元に戻る）．

#### pre-push フックについて

リポジトリは public のため，`seed.sql` に入ったデータは push した時点で誰でも見られる．pre-push フックは，今いるブランチを push するたびに `seed.sql` を書き出し，差分を AI に確認させてから自動でコミットする．Dev Container 構築時に `scripts/setup-hooks.sh` が自動実行されるため，手動セットアップは不要．

フックは最初に，push するブランチ（タグ・削除は除く）のマイグレーションの版を，手元の `origin/main`（最後に `git fetch` した時点）と比べる（Issue #234）．版が重なる，または `origin/main` の最新の版以前の版を足していると，理由と改名のコマンド（`git mv`）を表示する．**警告だけで push は続ける**（CI の同じ確認が失敗し，マージはできない．[ENV_04](ENV_04_開発コマンド.md)「CI」）．`origin/main` が無いときは重なりだけを確かめる．

続けて `seed.sql` について次の順に確認し，上の行に当てはまったらそこで止まる（下の行は確認しない）．

| 状況 | `seed.sql` | push |
| --- | --- | --- |
| push の対象に今いるブランチの更新が含まれない（ブランチの削除だけの push・別ブランチの push・HEAD が detached・送るコミットが無い） | 書き出さない | 続行 |
| Supabase DB が未起動 | 書き出さない | 続行 |
| `seed.sql` に未コミットの手編集がある | 書き出さない（編集を残す） | 続行 |
| `supabase/migrations/` に未コミットの変更（未追跡のファイルを含む）がある | 書き出さない（警告を表示する） | 続行 |
| 手元 DB に当たっているマイグレーションが，今のブランチ（HEAD）の `supabase/migrations/` と一致しない，または確認できない | 書き出さない（警告と，食い違う version を表示する） | 続行 |
| 手元 DB の構造が，今のブランチ（HEAD）のマイグレーションを当てた DB の構造と一致しない，または比べられない（`supabase` CLI が無い・失敗・時間切れ） | 書き出さない（警告と，差分の SQL の先頭を表示する） | 続行 |
| 差分なし | そのまま | 続行 |
| 判定が OK | `seed.sql` だけをコミットする（ステージ済みの他の変更は巻き込まない） | 続行 |
| 判定が NG（検証データ・個人情報・不自然な大量変更など） | HEAD の状態に戻し，理由を表示する | 中止 |
| 判定できない（`claude` が無い・未ログイン・時間切れ・応答が解釈できない），書き出しの失敗 | HEAD の状態に戻し，警告を表示する（コミットしない） | 続行 |

- 「今いるブランチの更新」は，push の対象の ref（`git push` がフックに渡す local ref）が `HEAD` か今いるブランチ（`refs/heads/<ブランチ名>`）で，削除でないものを指す．複数のブランチをまとめて push したときは，その中に今いるブランチがあれば書き出す．関係のないブランチに `seed.sql` のコミットを足さないための確認（Issue #200）
- マイグレーションの照合は，手元 DB の `supabase_migrations.schema_migrations` の version 一覧と，HEAD にコミットされている `supabase/migrations/*.sql` のファイル名の先頭（最初の `_` より前）の一覧を比べる．手元 DB は全ワークツリーで共有しているため，別のブランチで `supabase db reset` やマイグレーションの適用をすると一致しなくなる．このブランチの `seed.sql` を更新したいときは，このブランチで `npm run db:sync`（または `supabase db reset`）を実行してから push し直す（警告にも `npm run db:sync` の案内が出る．照合は HEAD を基準にするため，未コミットのマイグレーションがあるときは書き出さない．先にコミットする）
- 記録が一致していても，記録に残らない形で構造が変わっていることがある（別のワークツリーの作業で `matches` に列が足されていた等．Issue #214）．そのため記録の照合の後に，`supabase db diff` で手元 DB の構造そのものを比べる．比べる相手は，HEAD の `supabase/` を一時ディレクトリに取り出し（`--workdir`），HEAD のマイグレーションの後ろに `supabase/seeds/*.sql`（関数・トリガーを作る `dev_autojoin.sql`）を足して，CLI が一時的に作る shadow DB に当てたもの（`supabase db reset` 直後の構造と同じになる．`config.toml` の `sql_paths` は読まないため，`dev_autojoin.sql` を `sql_paths` から外して `db reset` した DB では一致せず，書き出さない）．比べるのは `public` スキーマ（アプリのテーブル・関数・ポリシーはすべてここにある）．手元 DB は読むだけで変更しない
  - 所要時間: 構造の比較の分だけ push が遅くなる．計測では，2 回目以降は 1 回あたり約 8〜11 秒，初回（Docker のイメージやキャッシュが温まっていないとき）は約 1 分かかった（2026-12-16，CLI 2.117.0，Dev Container 上）．構造が一致せずに書き出さないときも同じだけかかる
  - 時間切れの上限は環境変数 `SEED_SCHEMA_CHECK_TIMEOUT_SEC`（秒．既定 120）で変えられる．時間切れのときは比較を止め（shadow DB のコンテナはこの回のものだけを消す），書き出さずに push を続ける
  - 差分の SQL は「このブランチの構造から手元 DB の構造にするための SQL」である．`create table`・`add column` 等が出ていれば，手元 DB に別のブランチの変更が当たっている
  - `supabase` CLI の版が違うと出力が変わりうる（Dev Container の版は `.devcontainer/post-create.sh` の `SUPABASE_VERSION` で固定している．版を上げたら，一致している DB で構造の差分が出ないことを確かめる）
- 判定は `scripts/check-seed-diff.mjs` が行う．追加行に `verify-` やメールアドレスがある・差分が大きすぎる場合は，AI を呼ばずに NG にする．それ以外は差分だけを `claude -p`（既定は haiku．ツール・プロジェクト設定・フックは無効）に渡して判定させる
- フックが作った `seed.sql` のコミットは，その回の push には含まれず，次の push で送られる（git が push 対象をフックの実行前に決めるため）
- 書き出した `seed.sql` が空の DB に読み込めるか（`supabase db reset` が通るか）は，フックでは確かめない．手元 DB は全ワークツリーで共有しており，`db reset` で作り直すと他の作業の DB まで消えるため．`seed.sql` を変えた PR では，CI の `db-test` が `supabase start` でマイグレーションと `seed.sql` を当てるので，そこで読み込めないことが分かる（[ENV_04](ENV_04_開発コマンド.md)「CI」）．ただし `seed.sql` は `session_replication_role = 'replica'` で読み込むため外部キーは検査されず，参照先の無い ID が入っていても `db-test` は失敗しない．`auth.users` を参照する ID は上の書き出しの時点で `NULL` にして防ぐ
- NG が出たら，ローカル DB の該当データを直してから push し直す．誤判定のときは `seed.sql` を手で直してコミットするか，`git push --no-verify` でフックを飛ばす
- 判定の挙動は環境変数で変えられる: `SEED_CHECK_CLAUDE_BIN`（`claude` の実行ファイル），`SEED_CHECK_TIMEOUT_MS`（待ち時間の上限．既定 120000），`SEED_CHECK_MODEL`（既定 `haiku`），`SEED_CHECK_MAX_DIFF_BYTES`（これを超える差分は NG．既定 100000）

※ **AI の判定には限界がある**．本物の人名と架空の名前は見分けられない（既存の選手名も本物らしい架空の名前のため，それ自体は NG にしない）．電話番号などの検出も AI 任せで確実ではない．ローカル DB に実在のかるた会・選手のデータを入れないこと．
※ 判定のたびに `seed.sql` の差分が Anthropic に送られ，少額の利用料がかかる（haiku で 1 回あたり 0.001 USD 未満）．

フックの本体は `scripts/hooks/pre-push`（Git で管理する）．`.git/hooks/pre-push` には，push しているワークツリーの本体を `bash` で実行するだけの入り口が置かれる（Issue #206）．本体を直したときは，マージ・`git pull` で取り込めば次の push から新しい本体が動く（`scripts/setup-hooks.sh` の再実行は要らない）．ワークツリーから push したときは，そのワークツリーの本体が動く．本体が無いブランチ（入り口に替わる前のブランチ等）では何もせず push を続ける．

手動でセットアップし直す場合（ワークツリーから実行しても，全ワークツリー共通の `.git/hooks/` に置かれる）:

```bash
bash scripts/setup-hooks.sh
```

- `.git/hooks/` は Git 管理対象外のため，Dev Container の再構築時に自動で再設定される．
- 入り口に替わる前に作った環境（`.git/hooks/pre-push` に本体そのものが書かれている環境）では，この変更を取り込んだ後に**一度だけ**上のコマンドを実行し，入り口に置き換える．以後は本体の更新のために再実行する必要はない．置き換わったかは `.git/hooks/pre-push` が数行の入り口（`scripts/hooks/pre-push` を呼ぶだけ）になっているかで確かめられる．

#### pull 後のシードデータ反映

`git pull` で `supabase/seed.sql` やマイグレーションが更新された場合，ローカル DB には自動反映されない．以下を実行してデータを最新にする:

```bash
npm run db:sync
```

- 全データがリセットされ，最新のマイグレーションとシードデータが適用される（中身は `supabase db reset`．実行前に消えるデータ等を表示して確認を取る）．
- ローカルでデータを変更していた場合は先に `bash scripts/dump-seed.sh` で退避すること．

## 動作確認 (Verification)

- 以下を確認できれば環境構築は完了:
  - http://localhost:3000 でアプリが表示される
  - http://localhost:54323 で Supabase Studio が表示される
  - `npm run build` がエラーなく完了する

## トラブルシューティング (Troubleshooting)

### Dev Container のビルドが失敗する

- Docker Desktop が起動しているか確認する．
- コマンドパレットから「Dev Containers: Rebuild Container」を試す．

### supabase start が失敗する

- コンテナ内で Docker が動作しているか確認する:

```bash
docker ps
```

- ポートが競合していないか確認する．

### ポート転送が動作しない

- VSCode の「ポート」タブ（下部パネル）で転送状態を確認する．
- ポートが表示されていない場合は手動で追加する．

### コンテナを最新にしたい

- `devcontainer.json` が更新された場合:
  - コマンドパレットから「Dev Containers: Rebuild Container」を実行する．
  - ※ Claude / MCP の認証は named volume に保持されるため再認証は不要．

### コンテナ作成時の初期セットアップが失敗した

- `postCreateCommand`（`.devcontainer/post-create.sh`）は 1 ステップが失敗しても残りを続行し，最後に `[post-create] 失敗したステップ: ...` を表示する．コンテナ自体は使える．
- 「Dev Containers: Show Container Log」で該当ステップのログを確認し，原因（ネットワーク等）を解消したらコンテナ内で `bash .devcontainer/post-create.sh` を再実行する（再実行しても安全）．
