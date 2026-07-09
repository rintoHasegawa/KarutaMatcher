# 開発コマンド (Development Commands)

開発で使用するコマンドの一覧．コマンドが新しく確定・変更された時は本ファイルに反映する（CLAUDE.md「開発コマンド」参照）．
環境構築（初回セットアップ・環境変数）の手順は [ENV_02_環境構築手順](ENV_02_環境構築手順.md) を参照．

## アプリの起動 (Running the App)

| コマンド | 内容 |
| --- | --- |
| `npm run dev` | 開発サーバーを起動する（<http://localhost:3000>） |
| `npm run build` | 本番ビルドを作成する |
| `npm run start` | 本番ビルドをローカルで起動する（`npm run build` 後に実行） |

## テスト (Testing)

| コマンド | 内容 |
| --- | --- |
| `npm run test` | 全テストを 1 回実行する（Vitest） |
| `npm run test:watch` | テストをウォッチモードで実行する |
| `npx vitest run <パス>` | 特定のファイル・ディレクトリのみテストする |
| `npm run mutation` | ミューテーションテストを実行する（Stryker．設定は `stryker.conf.json`） |

## リント・フォーマット (Lint & Format)

| コマンド | 内容 |
| --- | --- |
| `npm run lint` | ESLint によるチェック |
| `npm run format` | Prettier で `src/**/*.{ts,tsx}` を整形する |

## ローカル Supabase (Local Supabase)

詳細な手順・トラブルシューティングは [ENV_02_環境構築手順](ENV_02_環境構築手順.md) を参照．

| コマンド | 内容 |
| --- | --- |
| `supabase start` | ローカル Supabase スタックを起動する |
| `supabase stop` | ローカル Supabase スタックを停止する |
| `supabase db reset` | マイグレーションを適用し直し，`supabase/seed.sql` のシードデータを投入する |
