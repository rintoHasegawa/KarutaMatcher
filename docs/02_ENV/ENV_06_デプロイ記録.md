# デプロイ記録 (Deploy Log)

本番（<https://karuta-matcher.netlify.app>）へのリリースの記録．`/deploy-prod` がリリースのたびに 1 件追記する（手順は `.claude/skills/deploy-prod/reference.md`「デプロイ記録の追記」）．
リリースの仕組み・失敗時の対応は [ENV_05_環境とリリース運用](ENV_05_環境とリリース運用.md) を参照．staging への配信は `main` への push のたびに自動で行われるため，ここには記録しない．

## 記録ルール (How to Record)

- 1 リリース = 「一覧」表の 1 行と「詳細」節の 1 項目．新しいものを上に追記する
- 失敗したリリースも記録する（結果に失敗したステップを書く）．同じタグを打ち直さないので，出し直しは新しいバージョンの行になる
- 日時はリリースの公開時刻（JST）．所要は `release.yml` の実行時間（分単位）
- 結果は `成功` / `失敗（<失敗したステップ>）`
- 詳細には次を書く
  - タグメッセージ（リリースノートの先頭の 1 行）と対象コミット
  - リリースと `release.yml` の実行ログの URL
  - 公開 URL での確認結果（`/api/health` の版，主要ページの応答）
  - staging での確認（人の確認・`/verify staging full` の結果）
  - マイグレーション（含む場合はファイル名）
  - 含む PR（全件．多い場合は範囲とリリースへのリンク）
  - 備考（失敗時の本番の状態・原因・対処，既知の問題等）
- 記録の追記は `docs/` ブランチで行い，`/commit merge` で取り込む（`docs/` だけの変更なので新しいタグは不要）

## 一覧 (Summary)

| 日時（JST） | バージョン | コミット | 結果 | 所要 | 実行ログ |
| --- | --- | --- | --- | --- | --- |
| 2026-12-16 15:31 | [v1.0.0](https://github.com/rintoHasegawa/KarutaMatcher/releases/tag/v1.0.0) | `88e4441` | 成功 | 2 分 | [49735557843](https://github.com/rintoHasegawa/KarutaMatcher/actions/runs/49735557843) |

## 詳細 (Details)

### v1.0.0 (2026-12-16)

- 概要: 初回リリース．ホスティングを Vercel から Netlify に切り替えるのと同時に行った（`/deploy-prod` の導入前．手で `gh release create` を実行した）
- 対象コミット: `88e444172a5831e1e3061f852b916af13ed84125`（Merge pull request #194）
- リリース: <https://github.com/rintoHasegawa/KarutaMatcher/releases/tag/v1.0.0>
- 実行ログ: <https://github.com/rintoHasegawa/KarutaMatcher/actions/runs/49735557843>（全ステップ成功．`Verify production deployment` で本番の `/api/health` がタグのコミットを返すことを確認）
- 公開 URL での確認: 2026-12-17 に本番の `/api/health` が `88e4441`・`env=production` を返し，`/`・`/login`・`/privacy` が `200`（Basic 認証なし）であることを確認した
- マイグレーション: 前回のタグが無いため，その時点の `supabase/migrations/` のうち本番 DB に未適用のものを適用した（`Push migrations (production)` 成功）
- 含む PR: #1〜#194（リリースノートを参照）
- 備考: 切り替えの外部サービスの操作は ENV_03「Vercel からの切り替え手順」に記録
