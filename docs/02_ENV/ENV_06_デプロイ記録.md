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
| 2026-12-25 00:04 | [v1.3.0](https://github.com/rintoHasegawa/KarutaMatcher/releases/tag/v1.3.0) | `cfa3244` | 成功 | 2 分 | [51610787117](https://github.com/rintoHasegawa/KarutaMatcher/actions/runs/51610787117) |
| 2026-12-18 20:09 | [v1.2.0](https://github.com/rintoHasegawa/KarutaMatcher/releases/tag/v1.2.0) | `d7b7dd0` | 成功 | 2 分 | [50282772056](https://github.com/rintoHasegawa/KarutaMatcher/actions/runs/50282772056) |
| 2026-12-18 02:22 | [v1.1.0](https://github.com/rintoHasegawa/KarutaMatcher/releases/tag/v1.1.0) | `2d937e6` | 成功 | 2 分 | [50112820736](https://github.com/rintoHasegawa/KarutaMatcher/actions/runs/50112820736) |
| 2026-12-16 15:31 | [v1.0.0](https://github.com/rintoHasegawa/KarutaMatcher/releases/tag/v1.0.0) | `88e4441` | 成功 | 2 分 | [49735557843](https://github.com/rintoHasegawa/KarutaMatcher/actions/runs/49735557843) |

## 詳細 (Details)

### v1.3.0 (2026-12-25)

- タグメッセージ: [add] AI からの結果の記録・選手の登録・対戦の下書き，対戦決定の共同編集，ログイン不要の出欠回答を追加し，配色を新しくする
- 対象コミット: `cfa3244dee5f687de71e13dfa91af502f293a043`（#395 のマージ）．`main` の先頭は #397 まで進んでいたが，#396（編集フォームの入力途中の共有と衝突の通知）は staging で専用の確認をしておらず，続きの作業も残っていたため含めず，その手前を対象にした
- リリース: <https://github.com/rintoHasegawa/KarutaMatcher/releases/tag/v1.3.0>
- 実行ログ: <https://github.com/rintoHasegawa/KarutaMatcher/actions/runs/51610787117>（全ステップ成功）
- 公開 URL での確認: 本番の `/api/health` が `cfa3244`・`env=production` を返し，`/`・`/login`・`/privacy` が `200`（Basic 認証なし）
- staging での確認: `cfa3244` の staging 配信と 13 件のマイグレーションの staging への適用は成功．リリースの実行前に，人が staging を確認済みと回答した．AI 連携の読み取り・書き込み・下書き・解除は claude.ai から接続して確かめた．`/verify staging` でスモーク全体（65 件）・権限（13 件）・画面（18 件）を実行し，不具合なし．ただし実行時の staging は #396 入り（途中から #397 も入った版）で，`cfa3244` そのものではない．団体戦の編集（#313）は自動検証に含めていない
- マイグレーション: `20261218075833_in_app_attendance.sql`，`20261221085534_drop_memberships_update_delete_policies.sql`，`20261221153429_attendance_policies_to_authenticated.sql`，`20261221154132_team_match_atomic_writes.sql`，`20261222141330_member_player_link.sql`，`20261222142111_match_drafts.sql`，`20261223020000_change_member_role.sql`，`20261224024952_mcp_call_guard.sql`，`20261224040431_user_delete_set_null.sql`，`20261224043158_restrict_invitations_writes.sql`，`20261224050025_restrict_invitations_select.sql`，`20261224052204_mcp_write_tools.sql`，`20261224062740_mcp_match_draft.sql`（表・列・関数の追加が中心．`memberships` の直接の更新・削除と `invitations` の直接の読み書きの権限を狭め，退会した利用者を参照する列を NULL にするよう外部キーを付け替える）
- 含む PR:
  - [#395](https://github.com/rintoHasegawa/KarutaMatcher/pull/395) 「対戦決定」の「探索時間」の設定をなくす
  - [#389](https://github.com/rintoHasegawa/KarutaMatcher/pull/389) 「ページが見つかりません」の画面を日本語で用意する
  - [#388](https://github.com/rintoHasegawa/KarutaMatcher/pull/388) 読む必要がある薄い灰色の文字を読みやすくする
  - [#385](https://github.com/rintoHasegawa/KarutaMatcher/pull/385) AI 連携（MCP）から対戦の組み合わせを「対戦決定」の下書きに入れられるようにし，16 人以上でも組み合わせを計算できるようにする
  - [#384](https://github.com/rintoHasegawa/KarutaMatcher/pull/384) メンバー一覧の取得に失敗したとき，エラーを表示する
  - [#383](https://github.com/rintoHasegawa/KarutaMatcher/pull/383) 赤い文字を一段濃くし，生成りの背景でも読みやすくする
  - [#382](https://github.com/rintoHasegawa/KarutaMatcher/pull/382) 共有の DB に触れずに DB テストを実行するコマンドを追加する
  - [#381](https://github.com/rintoHasegawa/KarutaMatcher/pull/381) マシンの負荷が高いときに，正しい実装でもテストが時間切れで落ちないようにする
  - [#379](https://github.com/rintoHasegawa/KarutaMatcher/pull/379) サイトの配色を，かるたの札に合わせた緑・生成り・藍にする
  - [#378](https://github.com/rintoHasegawa/KarutaMatcher/pull/378) メンバー画面で，一覧の取得が終わる前に空の表が出ないようにする
  - [#377](https://github.com/rintoHasegawa/KarutaMatcher/pull/377) AI 連携（MCP）から，許可した AI だけが対戦結果の記録と選手の登録・編集をできるようにする
  - [#376](https://github.com/rintoHasegawa/KarutaMatcher/pull/376) 画面を続けて移ってもリアルタイム接続が切れないようにし，切れても自動でつなぎ直す
  - [#373](https://github.com/rintoHasegawa/KarutaMatcher/pull/373) 招待先のメールアドレスを viewer・editor に読ませず，招待の記録の失敗をログに残す
  - [#368](https://github.com/rintoHasegawa/KarutaMatcher/pull/368) 招待の記録を，招待した本人だけが追加でき，後から書き換えられないようにする
  - [#366](https://github.com/rintoHasegawa/KarutaMatcher/pull/366) 確認ダイアログを閉じた直後に開き直しても，勝手に閉じないようにする
  - [#365](https://github.com/rintoHasegawa/KarutaMatcher/pull/365) 選手や対戦を更新した人・招待を送った人も退会できるようにする
  - [#363](https://github.com/rintoHasegawa/KarutaMatcher/pull/363) 接続が切れている間に他の人が保存しても，保存の確認に正しい試合番号を出す
  - [#362](https://github.com/rintoHasegawa/KarutaMatcher/pull/362) AI 連携のトークンで実行できる書き込み関数を，許可した一覧だけに固定する検査を足す
  - [#359](https://github.com/rintoHasegawa/KarutaMatcher/pull/359) 統計の詳細を選手名を押して開けるようにする
  - [#358](https://github.com/rintoHasegawa/KarutaMatcher/pull/358) AI 連携（MCP）に呼び出し回数の制限を入れ，連携を解除したらすぐ使えなくする
  - [#357](https://github.com/rintoHasegawa/KarutaMatcher/pull/357) 接続が切れている間に他の人が保存しても，「対戦を決める」で直前の試合と同じ組ができないようにする
  - [#355](https://github.com/rintoHasegawa/KarutaMatcher/pull/355) 変更履歴で，変更が無いのに「新しい変更があります」と出るのを直す
  - [#353](https://github.com/rintoHasegawa/KarutaMatcher/pull/353) viewer が対戦決定の画面を開いたときに出欠の取得を要求しないようにする
  - [#351](https://github.com/rintoHasegawa/KarutaMatcher/pull/351) 画面を開いた直後・再接続の直後に，ほかの人が保存した変更を取りこぼすのを直す
  - [#350](https://github.com/rintoHasegawa/KarutaMatcher/pull/350) ダイアログの開閉処理を共通のフックにまとめる
  - [#349](https://github.com/rintoHasegawa/KarutaMatcher/pull/349) 保存した直後の「対戦を決める」で直前の試合と同じ組ができないようにする
  - [#347](https://github.com/rintoHasegawa/KarutaMatcher/pull/347) リアルタイム通知の DB テストが時々失敗するのを直す
  - [#345](https://github.com/rintoHasegawa/KarutaMatcher/pull/345) ブラウザ検証を途中で止めても開発サーバーが残らないようにし，verify-fixture の特別扱いを外す
  - [#346](https://github.com/rintoHasegawa/KarutaMatcher/pull/346) メンバー画面の確認ダイアログの表示とフォーカス，招待が拒否された後の一覧を直す
  - [#342](https://github.com/rintoHasegawa/KarutaMatcher/pull/342) ブラウザ検証を実行ごとの専用のかるた会で動かし，他の検証データを消さないようにする
  - [#338](https://github.com/rintoHasegawa/KarutaMatcher/pull/338) 参加者選択の画面を廃止し，対戦を決める画面で参加者を追加・削除できるようにする
  - [#335](https://github.com/rintoHasegawa/KarutaMatcher/pull/335) かるた会のマスターを複数人にできるようにする
  - [#332](https://github.com/rintoHasegawa/KarutaMatcher/pull/332) 共同編集（下書きの共有・在席表示）のスモークを追加する
  - [#331](https://github.com/rintoHasegawa/KarutaMatcher/pull/331) CI の test・smoke を複数のジョブに分けて待ち時間を短縮する
  - [#317](https://github.com/rintoHasegawa/KarutaMatcher/pull/317) Bump the minor-and-patch group across 1 directory with 9 updates
  - [#329](https://github.com/rintoHasegawa/KarutaMatcher/pull/329) CI のテストの待ち時間を短縮する（DOM 不要なテストの node 化，イメージ取得と lint・型チェックの並列化）
  - [#328](https://github.com/rintoHasegawa/KarutaMatcher/pull/328) 選手一覧の並べ替えプルダウンを無くし，表の見出しで並べ替え・絞り込みをできるようにする
  - [#325](https://github.com/rintoHasegawa/KarutaMatcher/pull/325) ブラウザのスモークスイートを CI で自動実行する
  - [#324](https://github.com/rintoHasegawa/KarutaMatcher/pull/324) かるた会の作成を運営のみに限定し，登録済みの人もメンバーに追加できるようにする
  - [#323](https://github.com/rintoHasegawa/KarutaMatcher/pull/323) 選手一覧の選手名から編集画面へ移れるようにし，行ごとの「編集」を外す
  - [#321](https://github.com/rintoHasegawa/KarutaMatcher/pull/321) 選手登録・選手編集のフォームを画面の中央に表示する
  - [#316](https://github.com/rintoHasegawa/KarutaMatcher/pull/316) フックのテストを分離・分割し，DOM 不要なテストを node 環境で動かしてテストの時間を短縮する
  - [#314](https://github.com/rintoHasegawa/KarutaMatcher/pull/314) 参加者選択と対戦決定の途中の状態を，かるた会ごとに 1 つの下書きとして共有する
  - [#312](https://github.com/rintoHasegawa/KarutaMatcher/pull/312) ログインユーザーをかるた会ごとに選手と結びつけ，在席表示と変更履歴の名前を選手名にする
  - [#311](https://github.com/rintoHasegawa/KarutaMatcher/pull/311) アプリの出欠表に合わせて対戦決定の出欠欄・変更履歴の文言・回答修正の名前候補を整える
  - [#313](https://github.com/rintoHasegawa/KarutaMatcher/pull/313) 試合の編集画面で団体戦のペアを枠の中だけに出し，ドラッグで団体戦に出し入れできるようにする
  - [#310](https://github.com/rintoHasegawa/KarutaMatcher/pull/310) 壊れた JSON と実在しない日付・小数の試合番号を各 API で 400 にする
  - [#309](https://github.com/rintoHasegawa/KarutaMatcher/pull/309) テンプレートの最新を取り込む（複数ブランチの並行マージの指針・アクセス制限フックの修正）
  - [#306](https://github.com/rintoHasegawa/KarutaMatcher/pull/306) 団体戦の欄のペア選択・ペア操作のボタン・個人戦の絞り込み・日付と試合番号の検証・ペアのドラッグのガードを共通化する
  - [#305](https://github.com/rintoHasegawa/KarutaMatcher/pull/305) 対戦・選手の行の型（Match・Player）を src/types/tables.ts の 1 か所にまとめる
  - [#303](https://github.com/rintoHasegawa/KarutaMatcher/pull/303) 出欠の取り込みをスモーク（06-attendance）に加え，後始末で出欠表を削除する
  - [#304](https://github.com/rintoHasegawa/KarutaMatcher/pull/304) スモークの viewer の権限チェックを描画・ロールの反映を待ってから判定し，05 を単独で流せるようにする
  - [#298](https://github.com/rintoHasegawa/KarutaMatcher/pull/298) 団体戦の作成とペアの変更を 1 回の書き込みにして途中失敗で一部だけ変わらないようにする
  - [#296](https://github.com/rintoHasegawa/KarutaMatcher/pull/296) 出欠のテーブルのポリシーにも TO authenticated を付け，所属判定ヘルパーの規則にそろえる
  - [#295](https://github.com/rintoHasegawa/KarutaMatcher/pull/295) 対戦決定画面でペア削除・決定後に古い選択が残らないようにし，固定した休みを維持する
  - [#294](https://github.com/rintoHasegawa/KarutaMatcher/pull/294) 変更履歴・統計・復元プレビューで古い応答が新しい表示を上書きしないようにする
  - [#293](https://github.com/rintoHasegawa/KarutaMatcher/pull/293) 壊れた JSON・不正な日付・不正なゲスト指定を各 API で 400 にする
  - [#292](https://github.com/rintoHasegawa/KarutaMatcher/pull/292) 最新を取り込む連打で調整さんへの取得が増えないよう最短間隔を設け，出欠フォームのタイマー後始末を直す
  - [#291](https://github.com/rintoHasegawa/KarutaMatcher/pull/291) master による他の master・admin の変更・削除と memberships の直叩きによる昇格を防ぐ
  - [#290](https://github.com/rintoHasegawa/KarutaMatcher/pull/290) 対戦追加を 1 回の POST で勝者・枚数差まで保存し，不正な入力を書き込み前に拒否する
  - [#289](https://github.com/rintoHasegawa/KarutaMatcher/pull/289) 自動監査で見つけた不具合 4 件を修正する
  - [#288](https://github.com/rintoHasegawa/KarutaMatcher/pull/288) ドキュメントと実装の矛盾 2 件をドキュメント側で修正する
  - [#287](https://github.com/rintoHasegawa/KarutaMatcher/pull/287) 自動リファクタ: 日付判定・エラー整形の共通化，summarizeOperation の分割，未使用コード削除，ドキュメント追記・整形
  - [#286](https://github.com/rintoHasegawa/KarutaMatcher/pull/286) v1.2.0 の本番リリースと AI 連携の本番での有効化を記録する
  - [#284](https://github.com/rintoHasegawa/KarutaMatcher/pull/284) アプリで出欠表を作り，回答用 URL でログインせずに回答できるようにする
- 備考: 環境変数・Auth 設定の変更はなし．本番の `players.rank` に A〜F 以外の値が無いか（#290．あるとその選手を含む対戦決定を保存できない）は，リリースの時点では未確認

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
