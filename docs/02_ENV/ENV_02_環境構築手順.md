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

- Node.js 22（LTS．22.22.2 以上が必要．テスト環境の jsdom 30 の要件）
  - ※ Node のメジャーは devcontainer のイメージ（`typescript-node:22`）・`package.json` の `engines.node`・`.github/workflows/release.yml` の `node-version`・`@types/node` の 4 か所で揃え，ランタイムを上げるときは同時に上げる（`.github/dependabot.yml` で `@types/node` のメジャー更新は除外している）．Vercel のビルド・実行も `engines.node` により 22.x に固定される
- npm
- Supabase CLI
- GitHub CLI（`gh`）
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

### MCP サーバの認証（Supabase / Vercel）

`.mcp.json` に Supabase / Vercel の MCP サーバが登録されている．Claude Code から各サービスを直接操作するには，初回のみ OAuth 認証が必要．

1. Claude Code 内で各サーバの認証を実行すると認証 URL が表示される
2. ブラウザで URL を開き，対象アカウントで承認する
3. リダイレクト先（`localhost:<port>/callback`）は Dev Container がリモートのため接続エラー表示になるが正常．アドレスバーの URL を Claude Code に貼り戻すと認証が完了する

### 認証情報の永続化

以下のディレクトリは named volume にマウントされている（`devcontainer.json`）ため，「Rebuild Container」を実行しても認証が保持される．

- `/home/node/.claude` — Claude Code の認証情報・MCP 認証・設定
- `/home/node/.config/gh` — GitHub CLI（`gh`）の認証情報

※ GitHub CLI は初回のみ `gh auth login` が必要．認証後は上記 volume に保存され，再構築後の再認証は不要．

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

※ `.env.local` は `.gitignore` に含まれており，リポジトリにはコミットしない．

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
| `SUPABASE_SERVICE_ROLE_KEY` | 同上 → API Keys の service_role / secret key（検証用ユーザーとフィクスチャの作成に使う） |
| `VERIFY_BASE_URL` | staging アプリの URL（`https://karuta-matcher-git-main-rintohasegawas-projects.vercel.app`．[ENV_05](ENV_05_環境とリリース運用.md)） |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | Vercel → プロジェクト → Settings → Deployment Protection → **Protection Bypass for Automation** でシークレットを生成してコピーする |

- staging の Supabase プロジェクトは `iyqxjjopmjjnbgpsuiby`（本番 `fbgoamakfiijmcjhozzu` と混同しないこと．本番の値を入れてもガードが接続を拒否する）
- Deployment Protection（SSO）が有効なため，Bypass シークレットが無いとヘッドレスブラウザは SSO 画面しか開けない
- 設定できたかの確認: `VERIFY_ENV=staging node scripts/browser-verify/run.mjs --dry-run --all scripts/browser-verify/smoke`（接続はせず，読み取った接続先と `protectionBypass: true` を表示する）．実際に接続するには `--dry-run` を外して 1 件流す（`… run.mjs scripts/browser-verify/smoke/01-auth.mjs`．約 20 秒）
- 「対象 URL に接続できません」で止まったときは，直前に出る `⚠ /api/health を取得できません: …` の理由を見る．`Unexpected token '<'` なら Vercel の SSO 画面が返っている（Bypass シークレットの値が誤っているか，Vercel 側で削除されている）．Supabase の鍵は Legacy（`eyJ…`）と新形式（`sb_publishable_…` / `sb_secret_…`）のどちらでも動く
- マイグレーション適用の確認に GitHub Actions を参照するため `gh auth status` が通っていること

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

#### シードデータの更新

ブラウザでデバッグ中にデータを変更した場合，以下のスクリプトで `seed.sql` を最新の DB データに更新できる:

```bash
bash scripts/dump-seed.sh
```

- 循環参照（`grade_templates` ↔ `organizations`）を考慮した順序で出力される．
- Supabase ローカル環境が起動している必要がある．

#### pre-push フックについて

`git push` 時に `seed.sql` を自動更新する pre-push フックが設定されている．Dev Container 構築時に `scripts/setup-hooks.sh` が自動実行されるため，手動セットアップは不要．

手動でセットアップし直す場合:

```bash
bash scripts/setup-hooks.sh
```

- `.git/hooks/` は Git 管理対象外のため，Dev Container の再構築時に自動で再設定される．
- Supabase DB が未起動の場合は自動でスキップされる（push は中断しない）．

#### pull 後のシードデータ反映

`git pull` で `supabase/seed.sql` やマイグレーションが更新された場合，ローカル DB には自動反映されない．以下を実行してデータを最新にする:

```bash
supabase db reset
```

- 全データがリセットされ，最新のマイグレーションとシードデータが適用される．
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
