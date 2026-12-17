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
| 2026-12-18 02:22 | [v1.1.0](https://github.com/rintoHasegawa/KarutaMatcher/releases/tag/v1.1.0) | `2d937e6` | 成功 | 2 分 | [50112820736](https://github.com/rintoHasegawa/KarutaMatcher/actions/runs/50112820736) |
| 2026-12-16 15:31 | [v1.0.0](https://github.com/rintoHasegawa/KarutaMatcher/releases/tag/v1.0.0) | `88e4441` | 成功 | 2 分 | [49735557843](https://github.com/rintoHasegawa/KarutaMatcher/actions/runs/49735557843) |

## 詳細 (Details)

### v1.1.0 (2026-12-18)

- タグメッセージ: [add] 変更履歴の閲覧と復元・ヘッダーとヘルプの改善・タブのアイコン
- 対象コミット: `2d937e6975b833ce9a7f9958e5ddc649e4cb83c8`（#229 のマージ）．`main` の先頭は #230（団体戦対応）まで進んでいたが，団体戦は staging で未確認のため含めず，その手前を対象にした
- リリース: <https://github.com/rintoHasegawa/KarutaMatcher/releases/tag/v1.1.0>
- 実行ログ: <https://github.com/rintoHasegawa/KarutaMatcher/actions/runs/50112820736>（全ステップ成功）
- 公開 URL での確認: 本番の `/api/health` が `2d937e6`・`env=production` を返し，`/`・`/login`・`/privacy` が `200`（Basic 認証なし）
- staging での確認: `2d937e6` の staging 配信と 2 件のマイグレーションの staging への適用は成功．`/verify staging full` は `35e5328`・`4e2a76f` で実行し，アプリの不具合なし（1 件はシナリオの待ち不足 #231）．その後の #219・#220・#229 はスモーク未実施（#220・#229 はアプリに影響なし）．リリース時点の staging は `df965bb`（団体戦入り）
- マイグレーション: `20261216000000_audit_log_history_restore.sql`（audit_logs の列・制約の追加と書き込み権限の取り上げ），`20261217000000_add_keepalive_function.sql`（`keepalive()` の追加）
- 含む PR:
  - [#229](https://github.com/rintoHasegawa/KarutaMatcher/pull/229) 本番リリースのスキル /deploy-prod を追加
  - [#219](https://github.com/rintoHasegawa/KarutaMatcher/pull/219) Bump vite from 8.3.5 to 8.4.4
  - [#212](https://github.com/rintoHasegawa/KarutaMatcher/pull/212) 「今日」の日付を日本時間（ブラウザのローカル時刻）で求める
  - [#217](https://github.com/rintoHasegawa/KarutaMatcher/pull/217) テンプレートを最新版に同期し進捗記録を廃止する
  - [#220](https://github.com/rintoHasegawa/KarutaMatcher/pull/220) pre-push フックのスキーマ照合を DB の構造そのものの比較にする
  - [#213](https://github.com/rintoHasegawa/KarutaMatcher/pull/213) Supabase の無料プランの一時停止を防ぐ定期アクセスを追加
  - [#210](https://github.com/rintoHasegawa/KarutaMatcher/pull/210) CI を変更箇所に応じて必要なジョブだけ実行し時間を短縮する
  - [#209](https://github.com/rintoHasegawa/KarutaMatcher/pull/209) pre-push フックを本体を呼ぶだけの入り口にする
  - [#203](https://github.com/rintoHasegawa/KarutaMatcher/pull/203) main のブランチ保護（CI 必須）に合わせてマージ手順と環境構築手順を更新
  - [#204](https://github.com/rintoHasegawa/KarutaMatcher/pull/204) pre-push フックが関係のないブランチに seed.sql のコミットを作らないようにする
  - [#201](https://github.com/rintoHasegawa/KarutaMatcher/pull/201) ヘッダーをアカウントメニューにまとめ，本文の幅とヘルプのページ構成を改善
  - [#202](https://github.com/rintoHasegawa/KarutaMatcher/pull/202) ブラウザのタブのアイコンを KarutaMatcher 独自のものにする
  - [#198](https://github.com/rintoHasegawa/KarutaMatcher/pull/198) 変更履歴の閲覧と復元機能を追加
  - [#199](https://github.com/rintoHasegawa/KarutaMatcher/pull/199) 初回リリース v1.0.0 と Netlify への切り替え完了を記録
- 備考: 本番に `keepalive()` が入ったので，定期アクセス（Supabase Keepalive）の本番側の 404 は解消する見込み

### v1.0.0 (2026-12-16)

- 概要: 初回リリース．ホスティングを Vercel から Netlify に切り替えるのと同時に行った（`/deploy-prod` の導入前．手で `gh release create` を実行した）
- 対象コミット: `88e444172a5831e1e3061f852b916af13ed84125`（Merge pull request #194）
- リリース: <https://github.com/rintoHasegawa/KarutaMatcher/releases/tag/v1.0.0>
- 実行ログ: <https://github.com/rintoHasegawa/KarutaMatcher/actions/runs/49735557843>（全ステップ成功．`Verify production deployment` で本番の `/api/health` がタグのコミットを返すことを確認）
- 公開 URL での確認: 2026-12-17 に本番の `/api/health` が `88e4441`・`env=production` を返し，`/`・`/login`・`/privacy` が `200`（Basic 認証なし）であることを確認した
- マイグレーション: 前回のタグが無いため，その時点の `supabase/migrations/` のうち本番 DB に未適用のものを適用した（`Push migrations (production)` 成功）
- 含む PR: #1〜#194（リリースノートを参照）
- 備考: 切り替えの外部サービスの操作は ENV_03「Vercel からの切り替え手順」に記録
