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
| 2026-12-18 20:09 | [v1.2.0](https://github.com/rintoHasegawa/KarutaMatcher/releases/tag/v1.2.0) | `d7b7dd0` | 成功 | 2 分 | [50282772056](https://github.com/rintoHasegawa/KarutaMatcher/actions/runs/50282772056) |
| 2026-12-18 02:22 | [v1.1.0](https://github.com/rintoHasegawa/KarutaMatcher/releases/tag/v1.1.0) | `2d937e6` | 成功 | 2 分 | [50112820736](https://github.com/rintoHasegawa/KarutaMatcher/actions/runs/50112820736) |
| 2026-12-16 15:31 | [v1.0.0](https://github.com/rintoHasegawa/KarutaMatcher/releases/tag/v1.0.0) | `88e4441` | 成功 | 2 分 | [49735557843](https://github.com/rintoHasegawa/KarutaMatcher/actions/runs/49735557843) |

## 詳細 (Details)

### v1.2.0 (2026-12-18)

- タグメッセージ: [add] AI 連携（MCP）・調整さんの出欠表の取り込み・画面の自動更新を追加し，ログイン後の戻り先などの安全性を高める
- 対象コミット: `d7b7dd0259b42157e7e78be8b9f6dc6fa5425755`（#282）
- リリース: <https://github.com/rintoHasegawa/KarutaMatcher/releases/tag/v1.2.0>
- 実行ログ: <https://github.com/rintoHasegawa/KarutaMatcher/actions/runs/50282772056>（全ステップ成功）
- 公開 URL での確認: 本番の `/api/health` が `d7b7dd0`・`env=production` を返し，`/`・`/login`・`/privacy` が `200`（Basic 認証なし）．`/api/mcp` は Bearer の 401，保護リソースのメタデータは 200（本番は `MCP_ENABLED=true` でデプロイした）
- staging での確認: `d7b7dd0` の staging 配信とマイグレーションの staging への適用は成功．staging で claude.ai から MCP に接続し 5 つのツールが動くことを人が確認した．`/verify staging full` は未実施
- マイグレーション: `20261217010000_team_matches.sql`，`20261217184325_name_kana_to_hiragana.sql`（既存のよみをひらがなに書き換える UPDATE），`20261218000000_realtime_org_channel.sql`，`20261218040437_org_helper_function_privileges.sql`，`20261218044442_attendance_sheets.sql`，`20261218054913_oauth_client_read_only.sql`，`20261218060334_reject_password_login_hook.sql`（いずれも追加的．列の削除・改名なし）
- 含む PR:
  - [#282](https://github.com/rintoHasegawa/KarutaMatcher/pull/282) offline_access スコープに日本語の説明を付け，staging での AI 連携の確認結果をドキュメントに反映する
  - [#281](https://github.com/rintoHasegawa/KarutaMatcher/pull/281) MCP が有効なとき staging の Basic 認証から /api/mcp と保護リソースのメタデータだけを外す
  - [#280](https://github.com/rintoHasegawa/KarutaMatcher/pull/280) ヘッダーと本文の最大幅をなくし，画面幅に合わせて端まで広げる
  - [#279](https://github.com/rintoHasegawa/KarutaMatcher/pull/279) 許可した AI を確認・解除できる「AI 連携」画面を追加し，プライバシーポリシーに AI 連携の節を足す
  - [#278](https://github.com/rintoHasegawa/KarutaMatcher/pull/278) AI クライアント（OAuth トークン）からの書き込みを DB 側で拒否し，パスワードのログインをフックで止める
  - [#271](https://github.com/rintoHasegawa/KarutaMatcher/pull/271) 統計の計算処理と型を features から src/utils・src/types へ移す
  - [#270](https://github.com/rintoHasegawa/KarutaMatcher/pull/270) ログイン後の戻り先（redirectTo）をアプリ内のパスに限りオープンリダイレクトを防ぐ
  - [#272](https://github.com/rintoHasegawa/KarutaMatcher/pull/272) 調整さんの出欠表を取り込み，対戦を決める画面の参加者に反映する
  - [#269](https://github.com/rintoHasegawa/KarutaMatcher/pull/269) 所属判定の DB 関数の search_path を固定し，未ログインからの実行権限を外す
  - [#268](https://github.com/rintoHasegawa/KarutaMatcher/pull/268) staging にテストかるた会のデモデータを入れる npm run staging:seed を追加
  - [#264](https://github.com/rintoHasegawa/KarutaMatcher/pull/264) AI 連携用の MCP サーバー（読み取り系・既定で無効）を追加
  - [#263](https://github.com/rintoHasegawa/KarutaMatcher/pull/263) Supabase の MCP を staging（書き込み可）と本番（読み取り専用）に分けて登録する
  - [#261](https://github.com/rintoHasegawa/KarutaMatcher/pull/261) リアルタイム同期の土台として閲覧画面の自動更新と在席表示を追加
  - [#262](https://github.com/rintoHasegawa/KarutaMatcher/pull/262) テンプレートの最新版を取り込む（人間の確認ゲート・/personal-settings・フック対象の拡大）
  - [#260](https://github.com/rintoHasegawa/KarutaMatcher/pull/260) 動作確認用の開発サーバーを Claude が起動し，ワークツリーの片付けで止めるようにする
  - [#259](https://github.com/rintoHasegawa/KarutaMatcher/pull/259) CI の変更ファイル判定で日本語のファイル名を正しく扱い，ドキュメントだけの PR で test をスキップする
  - [#256](https://github.com/rintoHasegawa/KarutaMatcher/pull/256) MCP サーバーの設計（AI 連携 段階 2）を追加
  - [#255](https://github.com/rintoHasegawa/KarutaMatcher/pull/255) 選手一覧で検索・絞り込みの結果が 0 件のとき「条件に一致する選手がいません」と表示する
  - [#254](https://github.com/rintoHasegawa/KarutaMatcher/pull/254) pre-push フックまわりのテストの揺れと seed の表示の食い違いを直す
  - [#252](https://github.com/rintoHasegawa/KarutaMatcher/pull/252) seed.sql の書き出しで auth.users を参照する列を NULL にする
  - [#249](https://github.com/rintoHasegawa/KarutaMatcher/pull/249) 選手のよみをひらがなにし，検索欄を半角ローマ字でも検索できるようにする
  - [#246](https://github.com/rintoHasegawa/KarutaMatcher/pull/246) トップページの「新規登録」ボタンを削除する
  - [#245](https://github.com/rintoHasegawa/KarutaMatcher/pull/245) 共有のローカル DB を作り直す db:sync とマイグレーションの版の確認を追加する
  - [#244](https://github.com/rintoHasegawa/KarutaMatcher/pull/244) スモークの対戦履歴の絞り込みでデータの取り直しを待ってから表を調べる
  - [#243](https://github.com/rintoHasegawa/KarutaMatcher/pull/243) 対戦を決める画面のペアの行のはみ出しを直し，確認ダイアログに保存先の日付・試合番号を出す
  - [#241](https://github.com/rintoHasegawa/KarutaMatcher/pull/241) git-conventions のワークツリーの節から開発サーバーの起動手順へ案内する
  - [#239](https://github.com/rintoHasegawa/KarutaMatcher/pull/239) ワークツリーで別のポートで起動した開発サーバーからもログインできるようにする
  - [#236](https://github.com/rintoHasegawa/KarutaMatcher/pull/236) v1.1.0 の本番リリースをデプロイ記録に追記
  - [#232](https://github.com/rintoHasegawa/KarutaMatcher/pull/232) 日をまたいだときの日付の表示・保存とサーバー描画のずれを直し，直近 N 日を N 日分にする
  - [#235](https://github.com/rintoHasegawa/KarutaMatcher/pull/235) テンプレートを同期し deps-update で見送り中の更新を着手条件を満たすまで判断待ちに出さないようにする
  - [#230](https://github.com/rintoHasegawa/KarutaMatcher/pull/230) 団体戦対応（複数ペアを団体戦にまとめ，チームの勝敗を表示する）
- 備考: 本番の Netlify は `MCP_ENABLED=true`（Live app）でデプロイした．リリース後に本番の Supabase Config Push（OAuth サーバー・動的クライアント登録・パスワードのログインを拒否するフック）を手動で行い（2026-12-19．ENV_03「OAuth サーバーの有効化（AI 連携）」），Google ログイン・Auth Hooks・OAuth Server の設定と，claude.ai からの接続を人が確かめた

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
