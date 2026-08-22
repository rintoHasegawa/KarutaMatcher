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

## リリース (Release)

| コマンド | 内容 |
| --- | --- |
| `gh release create vX.Y.Z --target main --title "vX.Y.Z" --generate-notes` | リリースタグを打ち，本番マイグレーション → Vercel 本番デプロイ（`.github/workflows/release.yml`）を起動する．手順は `.claude/skills/commit/reference.md`「リリース」 |
| `gh run watch` | 直近のワークフロー実行（リリース等）の完了を待つ |

## ローカル Supabase (Local Supabase)

詳細な手順・トラブルシューティングは [ENV_02_環境構築手順](ENV_02_環境構築手順.md) を参照．

| コマンド | 内容 |
| --- | --- |
| `supabase start` | ローカル Supabase スタックを起動する |
| `supabase stop` | ローカル Supabase スタックを停止する |
| `supabase db reset` | マイグレーションを適用し直し，シードデータ（`config.toml` の `[db.seed].sql_paths`）を投入する |

※ `db reset` はローカル DB を丸ごと初期化するため，`auth.users`（＝ログイン済みユーザー）も消える．そのままだと再ログイン時に作られる新規ユーザーはどのかるた会にも所属せず，RLS により何も表示されない．これを避けるため，ローカル専用シード `supabase/seeds/dev_autojoin.sql` が「新規ログインを自動でシードの『テストかるた会』に master として所属させる」トリガーを仕込む．したがって **`db reset` 後は Google ログインするだけでテストかるた会（選手・対戦入り）にアクセスできる**．
※ このトリガーはローカル限定（seed は本番 `db reset` で走らず，本番マイグレーションにも含まれない）．オンボーディング（`/signup`）画面をローカルで確認したいときは，`config.toml` の `sql_paths` から `./seeds/dev_autojoin.sql` を外すか同ファイルの `CREATE TRIGGER` を消して `db reset` する．
