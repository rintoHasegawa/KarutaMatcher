# 技術スタック (Tech Stack)

## システム概要 (System Overview)

### 目的

競技かるたの練習会において，対戦の組み合わせを自動で決定する Web アプリケーション．各かるた会の主催者が，ブラウザからアクセスして利用する．

### 設計方針

- **Web ファースト**: ブラウザだけで動作し，インストール不要
- **PWA 対応**: PC・スマホ両方でアプリとしてインストール可能
- **マルチテナント**: 複数のかるた会が同一システムを共有
  - 行レベル分離（`organization_id`）で各かるた会のデータを安全に分離
- **オンライン前提**: 複数人が同時にアクセス可能

## フロントエンド + API

- **フレームワーク**: Next.js (App Router)
- **言語**: TypeScript
- **役割**: UI の描画と API エンドポイントの提供を 1 プロジェクトで担う
  - API Routes がサーバーレス関数として動作する

## データベース + 認証

- **サービス**: Supabase
- **DB**: PostgreSQL（Supabase が管理）
- **認証**: Supabase Auth（メール・Google 認証等）
- **RLS**: Row Level Security によるテナント間データ分離

## ホスティング

- **サービス**: Vercel（無料枠）
- **機能**: 静的配信，SSR，サーバーレス関数を一括提供
- **ドメイン**: `xxxxx.vercel.app`（無料）
  - 独自ドメインは必要に応じて別途取得（年 1,000〜2,000 円程度）

## 開発環境

- **コンテナ**: Dev Containers（VSCode 拡張）
  - 開発に必要なツール（Node.js, Supabase CLI 等）をコンテナに統一
- **エディタ**: VSCode + Dev Containers 拡張
- **ホスト OS**: Windows（Docker Desktop + WSL2）/ macOS / Linux
  - ※ ホスト側に Node.js 等のインストールは不要

## AI アシスタント

- **ツール**: Claude Code
  - CLI 版: コンテナ内にグローバルインストール（`postCreateCommand` で自動導入）
  - VSCode 拡張版: Dev Container に自動インストール
- **役割**: コード生成・レビュー・リファクタリング支援
- **プロジェクト規約**: `CLAUDE.md` をリポジトリルートに配置し，規約を自動で読み込ませる
