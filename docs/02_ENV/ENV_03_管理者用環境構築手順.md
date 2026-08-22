# 管理者用環境構築手順 (Admin Setup Guide)

## 概要 (Overview)

### 目的

- 本手順はプロジェクト開始時に管理者が 1 回だけ実施する．
- 外部サービスの初期設定とリポジトリの準備を行う．

### 前提

- 管理者は ENV_02 の開発環境構築を完了していること．
- 以下のアカウントを所有していること:
  - GitHub アカウント（Organization の Owner 権限）
  - Supabase アカウント
  - Vercel アカウント

## 環境分離 (Environments)

staging（検証）と production（本番）の 2 環境を運用する．git のブランチは `main` 1 本（trunk-based）で，`main` は常に staging 環境へ自動反映され，本番へは**リリースタグ**で反映する．

| 項目 | staging | production |
| --- | --- | --- |
| git | `main` への push | リリースタグ `vX.Y.Z`（`gh release create`） |
| Vercel | Preview デプロイ（`main` の固定 URL: `https://karuta-matcher-git-main-rintohasegawas-projects.vercel.app`） | Production デプロイ（`https://karuta-matcher.vercel.app`．`release.yml` が Vercel CLI で実行） |
| Supabase プロジェクト | `iyqxjjopmjjnbgpsuiby` | `fbgoamakfiijmcjhozzu` |
| マイグレーション | `main` への push で自動適用（`supabase-migrate.yml`） | リリースタグで自動適用（`release.yml`） |
| Auth 設定 | `config.toml` の `[remotes.staging]` | `config.toml` の `[remotes.production]` |

- 開発フロー: 作業ブランチ → PR → `main`（staging 環境で動作確認）→ タグ `vX.Y.Z`（本番リリース）．規約は `.claude/rules/git-conventions.md`，リリース手順は本書「リリース」と `.claude/skills/commit/reference.md`「リリース」を参照．
- feature ブランチの Vercel Preview も staging の Supabase を向く（Preview スコープの環境変数を共有するため）．
- Vercel の Git 連携による本番デプロイは使わない（Production Branch を凍結ブランチ `production` に向けておく．後述「リリース」）．本番デプロイは `release.yml` だけが行うため，`main` への push は本番に出ない．

## GitHub リポジトリの作成 (GitHub Repository)

### リポジトリ作成

- GitHub でリポジトリを作成する:
  - 公開設定: Private
  - README: あり
  - `.gitignore`: Node テンプレートを選択
  - ライセンス: プロジェクトに応じて選択

### ブランチ保護ルール

- Settings > Branches で `main` ブランチに以下を設定する:
  - Require a pull request before merging: 有効
  - Require approvals: 1 以上（チーム規模に応じて調整）
  - Require status checks to pass before merging: 有効（CI 設定後）

### セキュリティ設定（Dependabot）

- Dependabot alerts（既知脆弱性の検出）と Dependabot security updates（脆弱性を直す PR の自動作成）はリポジトリごとに既定で OFF のため，リポジトリ作成後に `gh` CLI で有効化する（admin 権限が必要．冪等なので再実行してよい）:

  ```bash
  gh api -X PUT repos/{owner}/{repo}/vulnerability-alerts        # Dependabot alerts
  gh api -X PUT repos/{owner}/{repo}/automated-security-fixes    # Dependabot security updates
  ```

- 有効化を検証する:

  ```bash
  gh api repos/{owner}/{repo}/vulnerability-alerts               # 204 なら有効（404 なら無効）
  gh api repos/{owner}/{repo}/automated-security-fixes           # {"enabled":true,...} なら有効
  ```

- 詳細・トラブル対応は `.claude/skills/setup/reference.md`「GitHub リポジトリのセキュリティ設定」を参照する．
- 上記とは別に，依存パッケージの定期更新 PR は `.github/dependabot.yml`（npm / github-actions / devcontainers を週 1 で監視）で設定済み．定期更新 PR も security update PR も `main`（デフォルトブランチ）向けに作られる．`/deps-update` でゲートを満たすものを `main` に取り込む（staging 環境に出る）．本番へはリリースタグで反映する．

### メンバーの招待

- Settings > Collaborators でチームメンバーを招待する．
  - 権限: Write（通常メンバー）

## Dev Container の作成 (Dev Container Setup)

### .devcontainer の配置

- リポジトリルートに `.devcontainer/devcontainer.json` を作成する．
- 設定内容:
  - ベースイメージ: Node.js LTS（TypeScript 対応）
  - `postCreateCommand`: `npm install` および Supabase CLI のインストール
  - ポート転送: 3000（Next.js），54321（Supabase API），54323（Supabase Studio）
  - VSCode 拡張機能: ESLint，Prettier

※ 現在の設定は `.devcontainer/devcontainer.json` を参照．

### 動作確認

- 「Dev Containers: Reopen in Container」でコンテナが正常にビルドされることを確認する．
- コンテナ内で以下が使えることを確認する:

```bash
node -v
npm -v
supabase --version
```

### メンテナンス

- Node.js のバージョンアップや新しいツールの追加時に更新する．
- 変更後は「Dev Containers: Rebuild Container」で動作確認すること．

## Supabase プロジェクトの作成 (Supabase Project)

### プロジェクト作成

- Supabase Dashboard（https://supabase.com/dashboard）でプロジェクトを作成する（production 用と staging 用の 2 つ．無料プランは 2 プロジェクトまで）:
  - Name: プロジェクト名（staging 用は `-staging` 等を付けて区別する）
  - Database Password: 安全なパスワードを設定（保管すること）
  - Region: Northeast Asia (Tokyo)
  - Pricing Plan: Free

### API キーの取得

- Settings > API から以下を取得し，安全に保管する:
  - Project URL: `https://<project-ref>.supabase.co`
  - anon (public) key: フロントエンドから使用する公開キー
  - service_role key: サーバーサイドのみで使用する秘密キー
    - ※ service_role key は絶対にフロントエンドに公開しない

### テーブルの作成

- マイグレーションは GitHub Actions で自動適用される（`.github/workflows/supabase-migrate.yml`）
- `supabase/migrations/` の変更が `main` に push されると staging 環境へ自動適用される．production へはリリースタグで `release.yml` が適用する（後述「リリース」）
- 手動実行: GitHub Actions タブ → Supabase Migration → Run workflow（`environment` 入力で適用先を選択．production への適用は ref にリリースタグ `vX.Y.Z` を選んだ時のみ実行できる．通常は `release.yml` に任せ，再実行・復旧時に使う）
- GitHub Actions に必要な Secrets（Settings > Secrets and variables > Actions）:
  - `SUPABASE_ACCESS_TOKEN`: Supabase Dashboard > Account > Access Tokens で生成（全プロジェクト共通）
  - `SUPABASE_DB_PASSWORD`: production プロジェクトの DB パスワード
  - `SUPABASE_DB_PASSWORD_STAGING`: staging プロジェクトの DB パスワード

#### Dev Container からの直接接続について

- Dev Container から `supabase db push` を直接実行すると DNS 解決に失敗する場合がある
- これは Docker のネットワーク制限によるもので，GitHub Actions 経由であれば問題ない
- 緊急時は Supabase Dashboard の SQL Editor からマイグレーション SQL を直接実行する

#### Supabase MCP による直接書き込みについて

- `.mcp.json` の Supabase MCP は `read_only=false` で登録されており，`apply_migration` / `execute_sql` でリモート DB に直接書き込める（ENV_01 参照）
- ただし**リモートのスキーマ変更の正規手段は GitHub Actions マイグレーション**（`supabase/migrations/` を `staging`・`main` に push）であり，MCP の直接書き込みは原則使わない
  - マイグレーションファイルを介さない直接変更は，履歴・レビュー・他環境への再現性が失われるため
- MCP の直接書き込みは，調査用の参照（`list_tables` 等）や，緊急時の対応に限定する．緊急対応で直接変更した場合は，後追いで対応するマイグレーションファイルを必ず作成する

### RLS ポリシーの設定

- 各テーブルに Row Level Security を有効化し，ポリシーを設定する:

```sql
-- 例: organizations テーブル
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view own org"
    ON organizations FOR SELECT
    USING (id = (SELECT org_id FROM users WHERE id = auth.uid()));
```

※ 詳細なポリシー定義は SPEC_01 を参照する．

本アプリはパスワード認証を廃止し，**Google OAuth のみ**で認証する（[SPEC_02](../04_SPEC/SPEC_02_セキュリティ・アクセス設計.md) 参照）．

- Authentication > Providers:
  - **Google**: 有効にする（**必須**）
    - Google Cloud Console で OAuth 2.0 クライアント ID を作成する
    - OAuth 同意画面を設定する（公開前はテストユーザーに自分のアカウントを追加する）
    - 承認済みリダイレクト URI に production・staging 両プロジェクトの `https://<project-ref>.supabase.co/auth/v1/callback` を登録する（1 つのクライアントを両環境で共用する）
    - 取得した Client ID / Client Secret を Supabase の Google プロバイダに設定する
  - **Email**: ログインには使わない．将来マジックリンクやメンバー招待を導入する場合のみ有効化する
- Authentication > URL Configuration:
  - Site URL: `https://<app-name>.vercel.app`（Vercel デプロイ後に必ず変更すること）
    - staging プロジェクトは `main` ブランチの Preview 固定 URL（`https://karuta-matcher-git-main-rintohasegawas-projects.vercel.app`）を設定する
  - Redirect URLs: 以下を追加する
    - `https://<app-name>.vercel.app/**`（本番用）
    - `http://localhost:3000/**` と `http://127.0.0.1:3000/**`（開発用）
  - ※ Site URL / Redirect URLs が正しくないと，OAuth のコールバック（`/auth/callback`）が失敗し，ログイン画面に戻される
  - ※ これらの URL 設定は config push（後述「認証設定のコード管理」）で `[remotes.staging]` / `[remotes.production]` から反映するのが正．ダッシュボード手動設定は初期セットアップ・緊急時のみとする

### メール送信について

現在はログインが **Google OAuth のみ**のため，**認証にメール送信は使わない**（本番の SMTP 設定も不要）．

- 将来マジックリンクやメンバー招待（メール招待）を導入する場合は，カスタム SMTP（Brevo 等）の設定が必要になる．
- ローカルでメールを伴う機能を検証する場合は，送信メールを Mailpit（`http://127.0.0.1:54324`）で確認できる（実送信はされない）．

### 認証設定のコード管理（config push）

上記の Auth 設定（プロバイダ・Site URL・Redirect URLs 等）は，ダッシュボードで手動設定する代わりに **`supabase/config.toml` を正として staging / production へ反映**できる．ローカルと各環境の設定ドリフトを防ぐための仕組み．

**構成**

- `supabase/config.toml` のベース値はローカル開発用．環境ごとに異なる項目だけを `[remotes.staging]` / `[remotes.production]` ブロックで上書きする（`site_url`・`additional_redirect_urls`・Google `skip_nonce_check`）．
- 反映は GitHub Actions の **「Supabase Config Push」ワークフロー**（`.github/workflows/supabase-config.yml`）を**手動実行**（Actions タブ → Run workflow）する．自動実行はしない．`environment` 入力（staging / production）で反映先を選ぶ．先に staging へ反映して動作確認してから production へ反映する．

**必要な GitHub Secrets**（Settings > Secrets and variables > Actions）

| Secret | 用途 |
| --- | --- |
| `SUPABASE_ACCESS_TOKEN` | CLI 認証（マイグレーションと共用・既存） |
| `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` | リモート用（staging / production 共用）Google OAuth クライアント ID |
| `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET` | リモート用（staging / production 共用）Google OAuth クライアント Secret |

- リモート用 Google クライアントは**ローカル用とは別に作成**し，staging / production で**共用**する（承認済みリダイレクト URI に両プロジェクトの `https://<project-ref>.supabase.co/auth/v1/callback` を登録する）．

**⚠ 初回・変更時の手順（dry-run が無いため目視確認必須）**

`config push` は対象環境の Auth 設定を**丸ごと上書き**する．次の順で行う:

1. 実行前に，対象環境のダッシュボードの現 Auth 設定（Providers / URL Configuration / Rate Limits / SMTP）をスクリーンショット等で**記録**する．
2. GitHub Actions で「Supabase Config Push」を手動実行する（`environment` で反映先を選択）．
3. 実行後，ダッシュボードで `config.toml` の意図どおりに反映されたか（Site URL・Redirect URLs・Google 有効）を**差分確認**する．
4. 対象環境で **Google ログイン**が実際に通ることを確認する．

### メンバーの招待

- Settings > Organization > Members でチームメンバーを招待する．

## Vercel プロジェクトの作成 (Vercel Project)

### プロジェクトのインポート

- Vercel Dashboard（https://vercel.com/dashboard）で「Import Project」を選択する．
- GitHub リポジトリを連携してインポートする:
  - Framework Preset: Next.js（自動検出）
  - Root Directory: `./`（デフォルト）
- インポート後，Settings > Environments > Production > Branch Tracking で **Production Branch を凍結ブランチ `production` に変更する**（後述「リリース」．既定の `main` のままだと `main` への push が本番に出てしまう）．

### 環境変数の設定

- Settings > Environment Variables に以下の 3 つを**環境スコープを分けて**設定する:

```text
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-key>
SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
```

- スコープの割り当て:
  - **Production**: production プロジェクト（`fbgoamakfiijmcjhozzu`）の値
  - **Preview**: staging プロジェクトの値（`main` と feature ブランチの Preview が staging DB を向く）
  - **Development**: 設定しない（ローカルは `.env.local` を使用）
- 既存の変数が全スコープ共通になっている場合は，Production のみに付け直してから Preview 用を追加する．

※ `SUPABASE_SERVICE_ROLE_KEY` はサインアップ・メンバー招待で必要．絶対にフロントエンドに公開しない．

### デプロイの確認

- `main` ブランチへの push で staging（Preview，固定 URL `https://karuta-matcher-git-main-rintohasegawas-projects.vercel.app`）に自動デプロイされ，**本番（Production）には出ない**ことを確認する．
- 本番デプロイはリリースタグで行う（後述「リリース」）．本番 URL（`https://<app-name>.vercel.app`）にアクセスして動作確認する．

### ドメイン設定（任意）

- 独自ドメインを使用する場合:
  - Settings > Domains でドメインを追加する
  - DNS レコードを設定する（Vercel の指示に従う）

## リリース (Release)

本番への反映はリリースタグで行う．`main` にマージ済みで staging 環境で動作確認が済んだ内容を対象にする．

### 手順

```bash
git checkout main && git pull origin main
gh release create vX.Y.Z --target main --title "vX.Y.Z" --generate-notes
```

- タグ push で「Release」ワークフロー（`.github/workflows/release.yml`）が起動し，① production Supabase へ `supabase db push` → ② `vercel deploy --prod` の順に実行する（タグのコミットが `main` 上に無い場合は失敗する）．
- Actions タブ（または `gh run watch`）で完了を確認し，本番 URL で動作確認する．
- 失敗時は修正を `main` に入れて新しい patch タグで再リリースする（タグの付け直しはしない）．マイグレーションだけ再適用したい場合は「Supabase Migration」ワークフローを ref にリリースタグを選んで手動実行する（production はタグ ref からのみ許可）．

### 必要な GitHub Secrets

| Secret | 用途 |
| --- | --- |
| `SUPABASE_ACCESS_TOKEN` | CLI 認証（マイグレーション・config push と共用，既存） |
| `SUPABASE_DB_PASSWORD` | production プロジェクトの DB パスワード（既存） |
| `VERCEL_TOKEN` | Vercel CLI の認証トークン．Vercel Dashboard > Account Settings > Tokens で作成する（Scope: チーム `rintohasegawas-projects`．Expiration は運用に応じて設定し，失効したら再発行して差し替える） |

- Vercel のチーム ID / プロジェクト ID は秘密情報ではないため，ワークフロー内の `env`（`VERCEL_ORG_ID` / `VERCEL_PROJECT_ID`）に直書きしている．`.vercel/project.json`（`vercel link` で生成される）の値と一致させる．

### Vercel 側の設定

- **凍結ブランチ `production`** を用意し，Settings > Environments > Production > Branch Tracking の Production Branch をそれにする（Vercel は存在しないブランチ名を受け付けない）．これにより `main` への push は Preview デプロイ（staging 環境）になり，本番は `release.yml` の CLI デプロイだけになる．
  - `production` ブランチは `main` の任意のコミットを指すだけのダミーで，**誰も push しない**．GitHub のルールセット `lock-production-branch`（update / deletion / non_fast_forward を禁止，bypass なし）でロックしてある．作り直す場合: `git push origin origin/main:refs/heads/production` → ルールセットを再作成．
  - ⚠ このブランチに push すると Vercel が本番デプロイを作る．ルールセットを外して push しないこと．
- 本番ドメイン（`karuta-matcher.vercel.app`）は `--prod` デプロイに自動で割り当てられる．
- CLI デプロイは Production スコープの環境変数でビルドされる（「環境変数の設定」のスコープ分けが前提）．

## 環境変数テンプレートの作成 (Environment Template)

### .env.example の作成

- リポジトリルートに `.env.example` を作成し，コミットする:

```text
# Supabase
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

# Google OAuth（ローカルの `supabase start` で Google ログインを試す場合のみ．
# 本番は Supabase Dashboard の Google プロバイダに設定するため不要）
SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID=
SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET=
```

- 実際の値は `.env.local` に記載し，`.gitignore` で除外する．
- ローカルの Google ログイン検証には Google Cloud の OAuth クライアントが必要で，承認済みリダイレクト URI に `http://127.0.0.1:54321/auth/v1/callback` を登録する．マジックリンクのみの検証なら Google の設定は不要（メールは Mailpit `http://127.0.0.1:54324` で確認できる）．

### 環境変数の共有

- チームメンバーには以下を安全な方法（DM 等）で共有する:
  - `NEXT_PUBLIC_SUPABASE_URL`
  - `NEXT_PUBLIC_SUPABASE_ANON_KEY`

## 初期データの投入（任意） (Seed Data)

### テスト用データ

- 開発・動作確認用のシードデータを投入する:

```bash
supabase db seed
```

※ シードファイルは `supabase/seed.sql` に定義する．

## 完了チェックリスト (Checklist)

- 以下がすべて完了していることを確認する:
  - [ ] GitHub リポジトリが作成され，メンバーが招待されている
  - [ ] ブランチ保護ルールが設定されている
  - [ ] Dependabot alerts / security updates が有効化されている
  - [ ] `.devcontainer` が作成され，コンテナのビルドが確認されている
  - [ ] Supabase プロジェクト（production / staging）が作成されている
  - [ ] テーブルと RLS ポリシーが設定されている
  - [ ] Auth の認証方法が設定されている
  - [ ] Vercel プロジェクトが作成され，Production Branch が凍結ブランチ `production`（ルールセットでロック済み）に変更され，`main` push で staging（Preview）に自動デプロイされる
  - [ ] Vercel の環境変数が Production（本番 Supabase）/ Preview（staging Supabase）に分かれている
  - [ ] `VERCEL_TOKEN` が GitHub Secrets に登録され，リリースタグで本番（マイグレーション・デプロイ）が動作する
  - [ ] 環境変数がチームメンバーに共有されている
  - [ ] `.env.example` がリポジトリにコミットされている
