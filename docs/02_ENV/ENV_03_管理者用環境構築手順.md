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
  - Netlify アカウント（プロジェクト用 Gmail で作成したチーム）

## 環境分離 (Environments)

staging（検証）と production（本番）の 2 環境を運用する．git のブランチは `main` 1 本（trunk-based）で，`main` は常に staging 環境へ自動反映され，本番へは**リリースタグ**で反映する．
セットアップ後の日常運用・リリース・障害対応は [ENV_05_環境とリリース運用](ENV_05_環境とリリース運用.md) を参照．

| 項目 | staging | production |
| --- | --- | --- |
| git | `main` への push | リリースタグ `vX.Y.Z`（`gh release create`） |
| Netlify | 下書きデプロイ＋エイリアス `staging`（固定 URL: `https://staging--karuta-matcher.netlify.app`．`deploy-staging.yml` が Netlify CLI で実行．アプリ側の Basic 認証で保護） | 本番デプロイ（`https://karuta-matcher.netlify.app`．`release.yml` が Netlify CLI で実行） |
| Supabase プロジェクト | `iyqxjjopmjjnbgpsuiby` | `fbgoamakfiijmcjhozzu` |
| マイグレーション | `main` への push で自動適用（`supabase-migrate.yml`） | リリースタグで自動適用（`release.yml`） |
| Auth 設定 | `config.toml` の `[remotes.staging]` | `config.toml` の `[remotes.production]` |

- 開発フロー: 作業ブランチ → PR → `main`（staging 環境で動作確認）→ タグ `vX.Y.Z`（本番リリース）．規約は `.claude/rules/git-conventions.md`，リリース手順は本書「リリース」と [ENV_05](ENV_05_環境とリリース運用.md)「リリース手順」（通常は `/deploy-prod` で行う）を参照．
- Netlify の GitHub 連携は使わない．デプロイは GitHub Actions（`deploy-staging.yml` / `release.yml`）から Netlify CLI で行うため，`main` への push は本番に出ず，feature ブランチのプレビューも作られない（後述「リリース」）．

## GitHub リポジトリの作成 (GitHub Repository)

### リポジトリ作成

- GitHub でリポジトリを作成する:
  - 公開設定: Public（コミットした内容は誰でも見られる．シークレットや個人情報を含めない．`seed.sql` の注意は [ENV_02](ENV_02_環境構築手順.md)「シードデータの運用」を参照）
  - README: あり
  - `.gitignore`: Node テンプレートを選択
  - ライセンス: プロジェクトに応じて選択

### ブランチ保護ルール

- `main`（デフォルトブランチ）はルールセット `protect-main`（Settings > Rules > Rulesets）で保護する．現在の設定（solo モード）:
  - Restrict deletions: 有効（ブランチの削除を禁止）
  - Block force pushes: 有効
  - Require a pull request before merging: 有効．承認は 0 人（1 人で開発しているため．1 人以上にすると自分の PR をマージできない）
  - Require status checks to pass: 有効．必須チェックは CI（`.github/workflows/ci.yml`）の `test`（`lint`・`unit-test`・`hooks-test` の結果をまとめるジョブ．#330）と `db-test`（ブラウザのスモーク `smoke` は，安定を確かめてから判断するため入れていない．#319）．「ブランチを最新にしてから」（strict）は無効
  - 迂回できる人（bypass）: なし
- CI を必須にしているため，`/commit merge` は `gh pr checks --watch` で CI の完了を待ってからマージする（`.claude/skills/commit/push-merge.md`「マージの実行」）．`/deps-update` は CI 緑をゲートにしているため変更不要
- team モードに切り替えるときは，承認を 1 人以上にする
- 必須チェックのジョブ（`test`・`db-test`）の名前を変えたときは，必須チェックの名前も合わせて変える（古い名前のままだと，そのチェックが来ないため全ての PR がマージできなくなる）
- 作り直すときは以下を実行する（`gh api repos/{owner}/{repo}/rulesets` で一覧，既存のものは `-X PUT .../rulesets/<id>` で更新）:

  ```bash
  gh api -X POST repos/{owner}/{repo}/rulesets --input - <<'EOF'
  {"name":"protect-main","target":"branch","enforcement":"active",
   "conditions":{"ref_name":{"include":["~DEFAULT_BRANCH"],"exclude":[]}},
   "rules":[{"type":"deletion"},{"type":"non_fast_forward"},
    {"type":"pull_request","parameters":{"required_approving_review_count":0,
     "dismiss_stale_reviews_on_push":false,"require_code_owner_review":false,
     "require_last_push_approval":false,"required_review_thread_resolution":false}},
    {"type":"required_status_checks","parameters":{"strict_required_status_checks_policy":false,
     "required_status_checks":[{"context":"test","integration_id":15368},
                               {"context":"db-test","integration_id":15368}]}}]}
  EOF
  ```

  - `integration_id: 15368` は GitHub Actions（他のアプリが同じ名前のチェックを出しても通らないようにする）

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
  - `postCreateCommand`: `.devcontainer/post-create.sh` を実行する（`npm install`，Playwright Chromium・Supabase CLI・GitHub CLI・Google Cloud CLI・Claude Code の導入，Git フックの配置）．各ステップは独立して実行され，失敗したステップは最後に一覧表示される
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

- `.mcp.json` には Supabase MCP を環境ごとに 2 つ登録している（ENV_01 参照）
  - `supabase-staging`（staging `iyqxjjopmjjnbgpsuiby`）: 書き込み可．`apply_migration` / `execute_sql` で直接書き込める．Claude が確認・単純作業に使う．破壊的な操作（データの削除・テーブルの削除・作り直し等）は Claude が自分では行わず，ユーザーに確認する（Supabase の MCP も，破壊的な SQL の実行前に確認を求める）
  - `supabase-prod`（本番 `fbgoamakfiijmcjhozzu`）: 読み取り専用（`read_only=true`．SQL は読み取り専用の Postgres ユーザーで実行される）．調査用の参照だけに使う
  - どちらも `features` で使うツールを `database`・`debugging`・`docs`（staging は `development` も）に絞り，ブランチ・Edge Functions・Storage 等のツールは出さない
  - 権限設定（`.claude/settings.json` の `permissions`）: staging の参照系と `execute_sql` は許可，`apply_migration` は毎回確認．本番の参照系は許可，`execute_sql` は毎回確認（個人情報を読むため），`apply_migration` は拒否
- ただし**リモートのスキーマ変更の正規手段は GitHub Actions マイグレーション**（`supabase/migrations/` の変更を `main` に push すると staging へ，リリースタグ `vX.Y.Z` で本番へ適用される．上記「テーブルの作成」）であり，MCP の直接書き込みは原則使わない
  - マイグレーションファイルを介さない直接変更は，履歴・レビュー・他環境への再現性が失われるため
- MCP の直接書き込みは，staging での調査・確認や，緊急時の対応に限定する．緊急対応で直接変更した場合は，後追いで対応するマイグレーションファイルを必ず作成する

### RLS ポリシーの設定

- 各テーブルに Row Level Security を有効化し，ポリシーを設定する:

```sql
-- 例: organizations テーブル
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;

CREATE POLICY "org_select" ON organizations
    FOR SELECT USING (public.is_org_member(id));

-- 例: players テーブル（会のデータを持つテーブルは org_id で所属を確かめる）
ALTER TABLE players ENABLE ROW LEVEL SECURITY;

CREATE POLICY "players_select" ON players
    FOR SELECT USING (public.is_org_member(org_id));
```

※ `public.is_org_member(<かるた会 ID>)` は，ログイン中のユーザーがそのかるた会に所属しているか（`memberships` に行があるか）を返すヘルパー関数．ロールで絞るときは `public.current_user_role_in(<かるた会 ID>)` を使う．

※ 詳細なポリシー定義は SPEC_01 を参照する．

### Auth の認証方法の設定 (Auth Settings)

本アプリはパスワード認証を廃止し，**Google OAuth のみ**で認証する（[SPEC_02](../04_SPEC/SPEC_02_セキュリティ・アクセス設計.md) 参照）．

- Authentication > Providers:
  - **Google**: 有効にする（**必須**）
    - Google Cloud Console で OAuth 2.0 クライアント ID を作成する
    - OAuth 同意画面を設定する（公開前はテストユーザーに自分のアカウントを追加する）
    - 承認済みリダイレクト URI に production・staging 両プロジェクトの `https://<project-ref>.supabase.co/auth/v1/callback` を登録する（1 つのクライアントを両環境で共用する）
    - 取得した Client ID / Client Secret を Supabase の Google プロバイダに設定する
  - **Email**: ログインには使わないが，メンバーの招待メールに必要なため有効のままにする（パスワードのログインはフックで拒否する．[SPEC_02](../04_SPEC/SPEC_02_セキュリティ・アクセス設計.md)「現在の方式」）
- Authentication > URL Configuration:
  - Site URL: `https://karuta-matcher.netlify.app`（本番）
    - staging プロジェクトは staging の固定 URL（`https://staging--karuta-matcher.netlify.app`）を設定する
  - Redirect URLs: 以下を追加する
    - `https://karuta-matcher.netlify.app/**`（本番用）
    - staging プロジェクトは `https://staging--karuta-matcher.netlify.app/**` と `https://*--karuta-matcher.netlify.app/**`（手元から作った下書きデプロイ用）
    - `http://localhost:3000/**` と `http://127.0.0.1:3000/**`（開発用）
  - ※ Site URL / Redirect URLs が正しくないと，OAuth のコールバック（`/auth/callback`）が失敗し，ログイン画面に戻される
  - ※ これらの URL 設定は config push（後述「認証設定のコード管理」）で `[remotes.staging]` / `[remotes.production]` から反映するのが正．ダッシュボード手動設定は初期セットアップ・緊急時のみとする

### メール送信について

ログインは **Google OAuth のみ**のため，**ログインにメール送信は使わない**．メールを送るのは**メンバーの招待**だけである．

- 招待メール（実装済み）: `POST /api/members` が，未登録の人・招待済みでまだログインしていない人に，Supabase Auth の `inviteUserByEmail` で送る（[SPEC_02](../04_SPEC/SPEC_02_セキュリティ・アクセス設計.md)「メンバーの招待」）．
- 本番・staging のカスタム SMTP の設定の要否は**未確認**（ダッシュボードの現在の設定も未確認）．`supabase/config.toml` の `[auth.email.smtp]` はコメントアウトしている．
- 将来マジックリンクを導入する場合は，カスタム SMTP（Brevo 等）の設定が必要になる．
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

### OAuth サーバーの有効化（AI 連携）

AI クライアント（MCP）の認可サーバーとして，Supabase Auth の OAuth 2.1 サーバーを staging・本番で有効にする手順（Issue #189．設計は [TECH_01](../05_TECH/TECH_01_MCPサーバー設計.md)）．`supabase/config.toml` の `[auth.oauth_server]`（`enabled = true`・`authorization_url_path = "/oauth/consent"`・`allow_dynamic_registration = true`）はベースの値なので，Config Push で staging・本番の両方に反映される．あわせて，パスワードのログインを拒否する Custom Access Token Hook（`[auth.hook.custom_access_token]`．関数は `public.reject_password_login_access_token`）も同じ Config Push で入る（TECH_01「パスワードのログインの拒否」）．

**前提**

- JWT の署名鍵が非対称鍵（ES256 等）に移行済みであること（staging・本番とも 2026-12-18 に済み）
- 書き込み拒否のマイグレーション（`20261218054913_oauth_client_read_only.sql`）が反映先に当たっていること．OAuth サーバーを先に有効にすると，その間に発行された OAuth のトークンで書き込めてしまう
  - staging: `main` へのマージで Actions「Supabase Migration」が当てる．成功を確かめてから進む
  - 本番: リリースタグで当たる．**本番の Config Push は，このマイグレーションを含むリリースの後に行う**
- パスワードのログインを拒否するフックのマイグレーション（`20261218060334_reject_password_login_hook.sql`）も反映先に当たっていること．**フックの関数が無いまま Config Push すると，Google を含む全てのログイン（トークンの発行）が失敗する**．当たり方は上と同じ（staging は `main` へのマージ，本番はリリースタグ）
  - この 2 つのマイグレーションを含む変更が `main` に入った後は，OAuth サーバーの有効化以外の目的で Config Push するときも，対象の環境に両方が当たっていることを先に確かめる（Config Push は `config.toml` の全体を反映するため）
  - 確かめ方: Supabase のダッシュボードの Database → Functions に `reject_password_login_access_token` がある（または Actions「Supabase Migration」の該当の実行が成功している）

**手順**

1. 変更を `main` へマージし，staging の「Supabase Migration」の成功を確かめる
2. 上の「⚠ 初回・変更時の手順」に従い，Actions「Supabase Config Push」を `environment=staging` で手動実行する
3. staging で次を確かめる: Google ログインが通る（フックが効いた状態でのログインの確認を兼ねる）．ダッシュボードの Authentication → Hooks（Auth Hooks）で Customize Access Token (JWT) Claims が `public.reject_password_login_access_token` で有効．`https://<staging の project-ref>.supabase.co/auth/v1/.well-known/oauth-authorization-server` が JSON（`registration_endpoint` を含む）を返す．ダッシュボードの Authentication → OAuth Server が有効で，Authorization Path が `/oauth/consent`，Dynamic client registration が有効
4. 本番のリリース（マイグレーションの反映）の後，Actions「Supabase Config Push」を `environment=production` で手動実行し，3 と同じことを本番で確かめる

- OAuth サーバーを有効にしても，アプリの環境変数 `MCP_ENABLED` が `true` でなければ同意画面・MCP サーバーは 404 のため，認可は完了しない．`MCP_ENABLED` を Netlify に設定するのは，上の 2 つのマイグレーションと Config Push（フックを含む）が対象の環境に反映された後

### メンバーの招待

- Settings > Organization > Members でチームメンバーを招待する．

## Netlify プロジェクトの作成 (Netlify Project)

### プロジェクトの作成

- プロジェクト用 Gmail で作成した Netlify のチームに，プロジェクト `karuta-matcher` を作成する（本番 URL: `https://karuta-matcher.netlify.app`）．
- **GitHub 連携はしない**（Import from Git を使わない）．デプロイは GitHub Actions から Netlify CLI で行う（後述「リリース」）．Git 連携を付けると `main` への push が本番に出てしまうため，付けないこと．
- Next.js は Netlify が自動認識し，OpenNext ベースのアダプタでサーバー関数・Edge Functions に変換される（`netlify.toml` は置いていない）．
- Project configuration > Access & security > **Visitor access** は **Public** にする．staging の保護はアプリ側で行う（後述「staging の保護」．Netlify の無料プランには自動ツール向けの通り抜けが無く，パスワード保護は有料のため）．

### 環境変数の設定

- Project configuration > Environment variables（2026-12 時点の新しい画面では Manage →「Keys and secrets」．コンテキストは Live app = Production，Previews = Deploy Previews，Branches = Branch deploys と表示される）に以下を**デプロイコンテキストを分けて**設定する（Scopes は Builds と Functions の両方を含める）:

```text
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-key>
SUPABASE_SERVICE_ROLE_KEY=<service-role-key>
```

- コンテキストの割り当て:
  - **Production**: production プロジェクト（`fbgoamakfiijmcjhozzu`）の値
  - **Deploy Previews** と **Branch deploys**: staging プロジェクト（`iyqxjjopmjjnbgpsuiby`）の値（staging のデプロイは `--context deploy-preview` でビルドする）
  - **Local development**: 設定しない（ローカルは `.env.local` を使用）
- staging 保護用の変数（`STAGING_BASIC_AUTH_PASSWORD` / `STAGING_BYPASS_SECRET`）は Deploy Previews と Branch deploys にだけ置く（後述「staging の保護」）．**Production には絶対に置かない**．
- MCP サーバー（AI 連携）を有効にする `MCP_ENABLED`（`true` のときだけ有効．既定は無効）は，対象の環境に書き込み拒否とパスワードのログインを拒否するフックのマイグレーションが当たり，Config Push（フックを含む）が済むまで置かない（[TECH_01](../05_TECH/TECH_01_MCPサーバー設計.md)「読み取り専用の担保」，本書「OAuth サーバーの有効化（AI 連携）」）．staging で試すときは **Deploy Previews と Branch deploys** を `true` にし，**Production（Netlify の新しい画面では Live app）・Agent runs・Local development は `false`** にする（新しい画面「Keys and secrets」ではコンテキストの値を空にしにくいため．アプリは値がちょうど `true` のときだけ MCP を有効にするので `false` は無効と同じ）．本番は Config Push の後に Live app を `true` に変えて再デプロイする．staging で `MCP_ENABLED=true` にすると，`/api/mcp` と `/.well-known/oauth-protected-resource` だけが staging の Basic 認証から外れる（AI クライアントが資格情報を送れないため．下記「staging の保護」）．

※ `SUPABASE_SERVICE_ROLE_KEY` は，RLS を通さずに読み書きするサーバー側の処理（`src/lib/supabase/admin.ts`）で必要．メンバーの一覧・招待・権限変更・削除，出欠表の登録・取り込み・回答用ページ，選手の登録・編集・削除に伴う出欠の回答の照合，選手と結びついていないメンバーの表示名の取得に使う．絶対にフロントエンドに公開しない．

### staging の保護

staging はアプリ側の Basic 認証（`src/proxy.ts` → `src/lib/auth/staging-protection.ts`）で守る．以下の環境変数が設定されているときだけ有効になり，本番（Production コンテキスト）には置かないので本番では動かない．

| 変数 | 用途 |
| --- | --- |
| `STAGING_BASIC_AUTH_PASSWORD` | ブラウザで staging を開くときの Basic 認証のパスワード（ユーザー名は任意） |
| `STAGING_BYPASS_SECRET` | 自動検証（`scripts/browser-verify/`）がヘッダー `x-staging-bypass` に入れて認証を通り抜けるためのシークレット．`.env.verify.staging` にも同じ値を入れる（[ENV_02](ENV_02_環境構築手順.md)「staging 検証用の環境変数」） |

- 値は十分に長いランダム文字列にする（例: `openssl rand -base64 32`）．Netlify では「Contains secret values」を有効にしてよい．
- 対象は `/api` を含む全ルート（静的アセット `/_next/...` と画像・フォントを除く）．Google ログインの戻り（`/auth/callback`）は，ブラウザが入力済みの Basic 認証の資格情報を自動で付けるため通れる．
- 例外: `MCP_ENABLED=true` のときだけ，`/api/mcp` と `/.well-known/oauth-protected-resource`（配下を含む）は保護しない（AI クライアントが Basic 認証の資格情報を送れないため．どちらも OAuth のトークンが無ければデータを返さない．[SPEC_02](../04_SPEC/SPEC_02_セキュリティ・アクセス設計.md)「staging 環境のアクセス制限」）．
- どちらか一方だけが設定されていても保護は有効のまま（設定されている側の手段でしか通れなくなる）．両方が無いと保護が外れるため，`deploy-staging.yml` はデプロイ後に staging が認証なしで 401（realm `KarutaMatcher staging`）を返すことを確認し，返さなければ失敗する．
- 値を変えたら staging を再デプロイする（Actions「Deploy Staging」を手動実行）．

### デプロイの確認

- `main` ブランチへの push で staging（固定 URL `https://staging--karuta-matcher.netlify.app`）にデプロイされ，**本番には出ない**ことを確認する（Actions「Deploy Staging」）．
- 本番デプロイはリリースタグで行う（後述「リリース」）．本番 URL（`https://karuta-matcher.netlify.app`）にアクセスして動作確認する．

### ドメイン設定（任意）

- 独自ドメインを使用する場合:
  - Domain management でドメインを追加する
  - DNS レコードを設定する（Netlify の指示に従う）
  - Supabase の Site URL / Redirect URLs（`supabase/config.toml` の `[remotes.*]`）と Google の OAuth 同意画面の承認済みドメインも合わせて変える

## リリース (Release)

本番への反映はリリースタグで行う．`main` にマージ済みで staging 環境で動作確認が済んだ内容を対象にする．
本節はセットアップ（Secrets・Netlify 設定）が主眼．リリース手順・失敗時の復旧・ロールバック判断は [ENV_05_環境とリリース運用](ENV_05_環境とリリース運用.md) を参照．

### 必要な GitHub Secrets

| Secret | 用途 |
| --- | --- |
| `SUPABASE_ACCESS_TOKEN` | CLI 認証（マイグレーション・config push と共用，既存） |
| `SUPABASE_DB_PASSWORD` | production プロジェクトの DB パスワード（既存） |
| `NETLIFY_AUTH_TOKEN` | Netlify CLI の認証トークン（staging・本番のデプロイで共用）．プロジェクト用 Gmail の Netlify アカウントの User settings > Applications > **Personal access tokens** で作成する（Expiration は運用に応じて設定し，失効したら再発行して差し替える） |
| `NETLIFY_SITE_ID` | デプロイ先のプロジェクト ID．Project configuration > General に表示される **Project ID** |

- 登録は `gh secret set NETLIFY_AUTH_TOKEN` / `gh secret set NETLIFY_SITE_ID`（値はプロンプトで貼り付け，コマンドラインに直接書かない）．
- フォークからの PR にシークレットを渡さないため，デプロイのワークフローは `main` への push・手動実行（`deploy-staging.yml`）とタグの push（`release.yml`）でしか起動しない（`pull_request_target` は使わない）．

### デプロイの仕組み

- **staging**（`.github/workflows/deploy-staging.yml`）: `main` への push で，ランナー上で `netlify deploy --build --context deploy-preview --alias staging` を実行する．下書きデプロイにエイリアス `staging` を付けるため，URL は常に `https://staging--karuta-matcher.netlify.app` になる．
- **本番**（`.github/workflows/release.yml`）: リリースタグで，本番 Supabase へのマイグレーションの後に `netlify deploy --build --prod --context production` を実行し，本番の `/api/health` がタグのコミットを返すことを確認する．
  - `--context production` は省略しない（省略すると Netlify CLI は dev コンテキストの環境変数でビルドする）．
- 両方とも `--env APP_COMMIT_SHA=<コミット> --env APP_ENV=<staging|production>` を渡し，`/api/health` がデプロイの版を返す（Netlify の実行時の環境変数はジョブの env ではないため，デプロイごとに渡す）．
- Netlify CLI の版はワークフローに固定で書く（`npx --yes netlify-cli@<版>`．latest にしない）．上げるときは `deploy-staging.yml` と `release.yml` の両方を同じ版にする．

### Vercel からの切り替え手順 (Migration from Vercel)

ホスティングを Vercel から Netlify へ移したときの外部サービスの操作の順番（管理者が行う）．※ 2026-12-16 に 1〜9 をすべて実施済み．利用者がいない前提で，本番 URL は `karuta-matcher.vercel.app` から `karuta-matcher.netlify.app` に変わる．

1. Netlify の環境変数を設定する（「環境変数の設定」）．
   - Production に本番 Supabase の 3 つ
   - Deploy Previews・Branch deploys に staging 保護用の `STAGING_BASIC_AUTH_PASSWORD` / `STAGING_BYPASS_SECRET`（staging Supabase の 3 つは設定済み）
2. Netlify の Visitor access を **Public** にする．
3. GitHub Secrets に `NETLIFY_AUTH_TOKEN` / `NETLIFY_SITE_ID` を登録する．
4. 切り替えの PR を `main` にマージする．
5. Actions「Deploy Staging」が成功し（保護の確認ステップを含む），`https://staging--karuta-matcher.netlify.app` がブラウザで Basic 認証を求めることを確認する．`.env.verify.staging` の `VERIFY_BASE_URL` / `STAGING_BYPASS_SECRET` を書き換えて `/verify staging` を流す．
6. Supabase（staging → production の順）の Site URL / Redirect URLs を Netlify の URL にする（`supabase/config.toml` の `[remotes.*]` は更新済み．Actions「Supabase Config Push」を「認証設定のコード管理」の手順で実行する）．staging で Google ログインが通ることを確認する．
7. Google Cloud の OAuth 同意画面（ブランディング）のアプリのホームページ・プライバシーポリシーの URL を `https://karuta-matcher.netlify.app/...` に，承認済みドメインを `karuta-matcher.netlify.app` にする（承認済みリダイレクト URI は Supabase の URL のため変更不要）．
8. リリースタグで本番にデプロイする（[ENV_05](ENV_05_環境とリリース運用.md)「リリース手順」）．本番で Google ログイン〜主要画面を確認する．
9. Vercel のプロジェクトを削除し，GitHub Secrets の `VERCEL_TOKEN` を削除する（`gh secret delete VERCEL_TOKEN`）．Vercel 用に作った凍結ブランチ `production` とルールセット `lock-production-branch` も不要になる．

## 環境変数テンプレートの作成 (Environment Template)

### .env.example の作成

- リポジトリルートに `.env.example` を作成し，コミットする．内容は実ファイル [.env.example](../../.env.example) を正とし，本書には転載しない（変数を足したときは `.env.example` と下の表を更新する）．

| 変数 | 用途 |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | 接続先の Supabase プロジェクトの URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | フロントエンドから使う公開キー |
| `SUPABASE_SERVICE_ROLE_KEY` | サーバー側だけで使う秘密キー（用途は上記「環境変数の設定」） |
| `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID`・`SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET` | ローカルの `supabase start` で Google ログインを使うための OAuth クライアント．staging・本番では Supabase の Google プロバイダに設定するため，アプリの環境変数には不要（上記「認証設定のコード管理（config push）」） |
| `MCP_ENABLED` | MCP サーバー（AI 連携）を有効にする．`true` のときだけ有効．staging・本番で設定する条件は上記「環境変数の設定」 |

- 実際の値は `.env.local` に記載し，`.gitignore` で除外する．
- ローカルの Google ログイン検証には Google Cloud の OAuth クライアントが必要で，承認済みリダイレクト URI に `http://127.0.0.1:54321/auth/v1/callback` を登録する．ローカルで送られる招待メールは Mailpit（`http://127.0.0.1:54324`）で確認できる．

### 環境変数の共有

- チームメンバーには以下を安全な方法（DM 等）で共有する:
  - `NEXT_PUBLIC_SUPABASE_URL`
  - `NEXT_PUBLIC_SUPABASE_ANON_KEY`

## 初期データの投入（任意） (Seed Data)

### テスト用データ

- ローカル DB に開発・動作確認用のシードデータを投入する（DB を作り直し，マイグレーションの適用後にシードが入る．ローカルのデータとログイン済みユーザーは消える）:

```bash
npm run db:sync
```

※ 中身は `supabase db reset` で，実行前に消えるデータを表示して確認する（[ENV_04](ENV_04_開発コマンド.md)「ローカル Supabase」）．
※ 投入するシードファイルは `supabase/config.toml` の `[db.seed]` の `sql_paths` で指定する（`supabase/seed.sql` と，ローカル専用の `supabase/seeds/dev_autojoin.sql`）．
※ staging へのデモデータの投入は `npm run staging:seed` を使う（[ENV_04](ENV_04_開発コマンド.md)「staging のデモデータ」）．

## 完了チェックリスト (Checklist)

- 以下がすべて完了していることを確認する:
  - [ ] GitHub リポジトリが作成され，メンバーが招待されている
  - [ ] ブランチ保護ルールが設定されている
  - [ ] Dependabot alerts / security updates が有効化されている
  - [ ] `.devcontainer` が作成され，コンテナのビルドが確認されている
  - [ ] Supabase プロジェクト（production / staging）が作成されている
  - [ ] テーブルと RLS ポリシーが設定されている
  - [ ] Auth の認証方法が設定されている
  - [ ] Netlify プロジェクトが作成され（GitHub 連携なし・Visitor access は Public），`main` push で staging（`https://staging--karuta-matcher.netlify.app`）にデプロイされる
  - [ ] Netlify の環境変数が Production（本番 Supabase）/ Deploy Previews・Branch deploys（staging Supabase と staging 保護用の変数）に分かれている
  - [ ] staging が認証なしで 401 を返し，Basic 認証で開ける
  - [ ] `NETLIFY_AUTH_TOKEN` / `NETLIFY_SITE_ID` が GitHub Secrets に登録され，リリースタグで本番（マイグレーション・デプロイ）が動作する
  - [ ] 環境変数がチームメンバーに共有されている
  - [ ] `.env.example` がリポジトリにコミットされている

## 個人アプリの公開（未実施） (Publishing the Personal App)

個人アプリ（[SPEC_03](../04_SPEC/SPEC_03_個人アプリ.md)）はまだどの環境にも公開していない．`main` へのマージとリリースタグでは，かるた会アプリだけがデプロイされる．公開するときに行うこと:

1. Netlify に個人アプリ用のサイトを別に作り，`NEXT_PUBLIC_SUPABASE_URL` と `NEXT_PUBLIC_SUPABASE_ANON_KEY` を設定する（service role キーは置かない）．staging には `STAGING_BASIC_AUTH_PASSWORD`・`STAGING_BYPASS_SECRET` も設定する
2. `supabase/config.toml` の `[remotes.staging.auth]`・`[remotes.production.auth]` の許可する戻り先に，`https://<個人アプリのホスト>/auth/callback` を足す
3. デプロイのワークフローに個人アプリを足す．直下の `src/` と `node_modules` を参照するので，リポジトリ全体を取得してビルドする
4. プライバシーポリシーに，個人アプリと `localStorage`（絞り込みの保存）の記述が要るかを確かめる
5. staging で，Google ログインの往復，自分の対戦だけが返ること，応答が CDN にキャッシュされないことを確かめる．iPhone・Android の実機でも確かめる
