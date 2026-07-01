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

- Supabase Dashboard（https://supabase.com/dashboard）でプロジェクトを作成する:
  - Name: プロジェクト名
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
- `main` ブランチに `supabase/migrations/` の変更が push されると自動実行
- 手動実行: GitHub Actions タブ → Supabase Migration → Run workflow
- GitHub Actions に必要な Secrets（Settings > Secrets and variables > Actions）:
  - `SUPABASE_ACCESS_TOKEN`: Supabase Dashboard > Account > Access Tokens で生成
  - `SUPABASE_DB_PASSWORD`: プロジェクト作成時の DB パスワード

#### Dev Container からの直接接続について

- Dev Container から `supabase db push` を直接実行すると DNS 解決に失敗する場合がある
- これは Docker のネットワーク制限によるもので，GitHub Actions 経由であれば問題ない
- 緊急時は Supabase Dashboard の SQL Editor からマイグレーション SQL を直接実行する

#### Supabase MCP による直接書き込みについて

- `.mcp.json` の Supabase MCP は `read_only=false` で登録されており，`apply_migration` / `execute_sql` でリモート DB に直接書き込める（ENV_01 参照）
- ただし**リモートのスキーマ変更の正規手段は GitHub Actions マイグレーション**（`supabase/migrations/` を `main` に push）であり，MCP の直接書き込みは原則使わない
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

本アプリはパスワード認証を廃止し，**Google OAuth** と **マジックリンク（メール OTP）** のみで認証する（[SPEC_02](../04_SPEC/SPEC_02_セキュリティ・アクセス設計.md) 参照）．

- Authentication > Providers で以下を有効化する:
  - **Email**: 有効にする（マジックリンク／OTP に使用する．パスワードサインインは使わない）
  - **Google**: 有効にする（**必須**）
    - Google Cloud Console で OAuth 2.0 クライアント ID を作成する
    - OAuth 同意画面を設定する（公開前はテストユーザーに自分のアカウントを追加する）
    - 承認済みリダイレクト URI に `https://<project-ref>.supabase.co/auth/v1/callback` を登録する
    - 取得した Client ID / Client Secret を Supabase の Google プロバイダに設定する
- Authentication > URL Configuration:
  - Site URL: `https://<app-name>.vercel.app`（Vercel デプロイ後に必ず変更すること）
  - Redirect URLs: 以下を追加する
    - `https://<app-name>.vercel.app/**`（本番用）
    - `http://localhost:3000/**` と `http://127.0.0.1:3000/**`（開発用）
  - ※ Site URL / Redirect URLs が正しくないと，OAuth・マジックリンクのコールバック（`/auth/callback`）が失敗し，ログイン画面に戻される

### メール確認に関する注意事項

- Supabase Free プランではメール送信にレート制限がある（1 時間に数通）
- 確認メールが届かない場合の対処法:
  - 迷惑メールフォルダを確認する
  - SQL Editor で手動でメール確認済みにする: `UPDATE auth.users SET email_confirmed_at = now() WHERE email = '<email>';`
  - Authentication > Providers > Email で「Confirm email」をオフにする（開発中のみ推奨）
- 本番運用ではマジックリンクが主要なログイン手段のため，カスタム SMTP（SendGrid / Resend 等）の設定を**必須**とする（Supabase 内蔵メールのレート制限では実運用に耐えない）

### 認証設定のコード管理（config push）

上記の Auth 設定（プロバイダ・Site URL・Redirect URLs 等）は，ダッシュボードで手動設定する代わりに **`supabase/config.toml` を正として本番へ反映**できる．ローカルと本番の設定ドリフトを防ぐための仕組み．

**構成**

- `supabase/config.toml` のベース値はローカル開発用．本番と異なる項目だけを `[remotes.production]` ブロックで上書きする（`site_url`・`additional_redirect_urls`・Google `skip_nonce_check`・メールレート制限）．
- 反映は GitHub Actions の **「Supabase Config Push」ワークフロー**（`.github/workflows/supabase-config.yml`）を**手動実行**（Actions タブ → Run workflow）する．自動実行はしない．

**必要な GitHub Secrets**（Settings > Secrets and variables > Actions）

| Secret | 用途 |
| --- | --- |
| `SUPABASE_ACCESS_TOKEN` | CLI 認証（マイグレーションと共用・既存） |
| `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` | **本番用** Google OAuth クライアント ID |
| `SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET` | **本番用** Google OAuth クライアント Secret |

- 本番用 Google クライアントは**ローカル用とは別に作成**する（承認済みリダイレクト URI は `https://<project-ref>.supabase.co/auth/v1/callback`）．

**⚠ 初回・変更時の手順（dry-run が無いため目視確認必須）**

`config push` は本番の Auth 設定を**丸ごと上書き**する．次の順で行う:

1. 実行前に，本番ダッシュボードの現 Auth 設定（Providers / URL Configuration / Rate Limits / SMTP）をスクリーンショット等で**記録**する．
2. GitHub Actions で「Supabase Config Push」を手動実行する．
3. 実行後，ダッシュボードで `config.toml` の意図どおりに反映されたか（Site URL・Redirect URLs・Google 有効・レート制限）を**差分確認**する．
4. 本番で **Google ログインとマジックリンク**が実際に通ることを確認する．

**⚠ SMTP に関する注意**

`config push` は SMTP 設定も上書き対象になりうる．`config.toml` で SMTP を管理していない状態で push すると，**ダッシュボードで設定した本番 SMTP がリセットされる恐れ**がある．そのため次のいずれかを取る:

- SMTP も `[remotes.production.auth.email.smtp]`（値は env 参照＝GitHub Secrets）で `config.toml` に含めて一元管理する，または
- 当面 SMTP はダッシュボード管理とし，**config push のたびに SMTP 設定を再確認**する．

### メンバーの招待

- Settings > Organization > Members でチームメンバーを招待する．

## Vercel プロジェクトの作成 (Vercel Project)

### プロジェクトのインポート

- Vercel Dashboard（https://vercel.com/dashboard）で「Import Project」を選択する．
- GitHub リポジトリを連携してインポートする:
  - Framework Preset: Next.js（自動検出）
  - Root Directory: `./`（デフォルト）

### 環境変数の設定

- Settings > Environment Variables に以下の 3 つを設定する:

```text
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-key>
SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
```

※ `SUPABASE_SERVICE_ROLE_KEY` はサインアップ・メンバー招待で必要．絶対にフロントエンドに公開しない．

### デプロイの確認

- `main` ブランチへの push で自動デプロイされることを確認する．
- デプロイ後の URL（`https://<app-name>.vercel.app`）にアクセスして動作確認する．

### ドメイン設定（任意）

- 独自ドメインを使用する場合:
  - Settings > Domains でドメインを追加する
  - DNS レコードを設定する（Vercel の指示に従う）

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
  - [ ] `.devcontainer` が作成され，コンテナのビルドが確認されている
  - [ ] Supabase プロジェクトが作成されている
  - [ ] テーブルと RLS ポリシーが設定されている
  - [ ] Auth の認証方法が設定されている
  - [ ] Vercel プロジェクトが作成され，自動デプロイが動作する
  - [ ] 環境変数がチームメンバーに共有されている
  - [ ] `.env.example` がリポジトリにコミットされている
