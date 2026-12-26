# 技術スタック (Tech Stack)

## システム概要 (System Overview)

### 目的

競技かるたの練習会において，対戦の組み合わせを自動で決定する Web アプリケーション．2 つのアプリで構成する．

- **かるた会アプリ（団体向け）**: 対戦決定・結果記録．無料で配布
- **個人アプリ（選手向け）**: 自分の対戦履歴・統計の閲覧（`apps/personal`．[SPEC_03](../04_SPEC/SPEC_03_個人アプリ.md)）．手動対戦記録は未実装．課金制は保留中（当面は無料の想定）

詳細は [PLAN_01_ビジネスモデル構想](../03_PLAN/PLAN_01_ビジネスモデル構想.md) を参照．

### 設計方針

- **Web ファースト**: ブラウザだけで動作し，インストール不要
- **PWA 対応（予定）**: PC・スマホ両方でアプリとしてインストールできるようにする（未実装．[PLAN_03](../03_PLAN/PLAN_03_開発ステップ.md)）
- **マルチテナント**: 複数のかるた会が同一システムを共有
  - 行レベル分離（`org_id`）で各かるた会のデータを安全に分離
- **オンライン前提**: 複数人が同時にアクセス可能
- **モノレポ構成**: かるた会アプリ（当面は直下の `src/`）と個人アプリ（`apps/personal`）を 1 リポジトリで管理
  - 共通コード（型定義，Supabase クライアント，UI コンポーネント）を直接共有
  - DB スキーマ・マイグレーションを一元管理

## フロントエンド + API (Frontend and API)

- **フレームワーク**: Next.js (App Router)
- **言語**: TypeScript
- **役割**: UI の描画と API エンドポイントの提供を 1 プロジェクトで担う
  - API Routes がサーバーレス関数として動作する
- **Markdown 描画**: react-markdown + remark-gfm（使い方ガイド `/help` の表示に使う．HTML を直接埋め込まず React の要素として描画する）
- **MCP サーバー**: mcp-handler（2.x）+ @modelcontextprotocol/server（2.x）+ zod（4.x．ツールの引数の定義）．AI クライアントから読み取り系・書き込み系のツールを呼べるリモート MCP サーバー `/api/mcp` を Route Handler として動かす（Streamable HTTP・ステートレス）．アクセストークンの署名の検証には jose（Supabase Auth の JWKS を取得してキャッシュする）を使う．環境変数 `MCP_ENABLED=true` のときだけ有効（既定は無効）．設計は [TECH_01](../05_TECH/TECH_01_MCPサーバー設計.md)

## データベース + 認証 (Database and Authentication)

- **サービス**: Supabase
- **DB**: PostgreSQL（Supabase が管理）
- **認証**: Supabase Auth（メール・Google 認証等）
- **RLS**: Row Level Security によるテナント間データ分離
- **Realtime**: Supabase Realtime（Broadcast・Presence）．他の人の保存の自動反映と在席表示に使う（private チャンネル．詳細は SPEC_01「リアルタイム同期」・SPEC_02「リアルタイム通信」）

## ホスティング (Hosting)

- **サービス**: Netlify（無料プラン．プロジェクト用 Gmail のアカウント）
  - ※ 当初は Vercel を使っていたが，外部サービスをプロジェクト用 Gmail に移す際に Vercel は電話番号 1 つにアカウント 1 つの制約があり，個人用と別のアカウントを作れなかったため移した
- **機能**: 静的配信，SSR，サーバーレス関数・Edge Functions を一括提供（Next.js は OpenNext ベースのアダプタで自動変換される）
- **デプロイ**: GitHub 連携は使わず，GitHub Actions から Netlify CLI（版は固定）で行う（`main` → staging，リリースタグ → 本番．[ENV_03](ENV_03_管理者用環境構築手順.md)「リリース」）
- **staging の保護**: アプリ側の Basic 認証（`src/proxy.ts`．無料プランに自動ツール向けの通り抜けが無く，パスワード保護は有料のため）
- **ドメイン**: `karuta-matcher.netlify.app`（無料．staging は `staging--karuta-matcher.netlify.app`）
  - 独自ドメインは必要に応じて別途取得（年 1,000〜2,000 円程度）

## 開発環境 (Development Environment)

- **コンテナ**: Dev Containers（VSCode 拡張）
  - 開発に必要なツール（Node.js, Supabase CLI 等）をコンテナに統一
- **エディタ**: VSCode + Dev Containers 拡張
- **ホスト OS**: Windows（Docker Desktop + WSL2）/ macOS / Linux
  - ※ ホスト側に Node.js 等のインストールは不要

## AI アシスタント (AI Assistant)

- **ツール**: Claude Code
  - CLI 版: コンテナ内にグローバルインストール（`postCreateCommand` で自動導入）
  - VSCode 拡張版: Dev Container に自動インストール
- **役割**: コード生成・レビュー・リファクタリング支援
- **プロジェクト規約**: `CLAUDE.md` をリポジトリルートに配置し，規約を自動で読み込ませる
- **MCP 連携**: Supabase の MCP サーバを `.mcp.json` で環境ごとに登録（staging は書き込み可，本番は読み取り専用．詳細は ENV_03「Supabase MCP による直接書き込みについて」）
  - Claude Code から DB スキーマ・RLS・ログ・advisors の確認等を直接実行できる
  - 有効にする機能（URL の `features`）は，staging が `database,debugging,development,docs`，本番が `database,debugging,docs`（`development` は staging だけで有効）．`read_only=true` を付けるのは本番だけで，staging は `read_only` を指定しない
  - 接続は HTTP 型．初回のみ OAuth 認証が必要（ENV_02 参照）
- **ブラウザ検証**: Playwright（ヘッドレス Chromium．`postCreateCommand` で自動導入）
  - verifier エージェントがローカルのアプリを操作し，エッジケース等を確認する（`/verify`・`/implement` の Phase 1b）．対象はローカル環境のみ．コマンドは [ENV_04_開発コマンド](ENV_04_開発コマンド.md)「ブラウザ検証」
