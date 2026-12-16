# 開発進捗ログ

<!--
本ファイルは追記型のフル進捗ログ．

- 最新エントリは下に追記する（時系列順．古いものが上，新しいものが下）
- CLAUDE.md の「開発進捗」セクションは最新 1 行のみ（上書き運用）
- 詳細・失敗パターン・設計判断はすべて本ファイルに残す
- 書式・運用ルールは .claude/rules/progress-log.md を参照
  （本ファイルの編集時に自動ロードされる）
-->

<!-- 以下は CLAUDE.md「開発進捗」から移行した完了済みステップの履歴（テンプレート同期 2026-06-16） -->

- [x] **ステップ 1: プロジェクト初期化**: Next.js + Tailwind CSS + Dev Container + Docker-in-Docker
- [x] **ステップ 2: ローカル DB 構築**: マイグレーション，シードデータ，型定義（`supabase start` 動作確認済み）
- [x] **ステップ 3: 選手管理機能**: 選手の一覧・登録・編集・削除画面
- [x] **ステップ 4: 対戦決定機能**: 2 画面構成（参加者選択→対戦決定），手動ペアリング（タップ・ドラッグ），ペア固定トグル，参照期間設定，休み選手（専用レーン・ロック・ドラッグ/クリック入替・奇数時自動選出），アルゴリズム（W1〜W3＋指導ペア結合＋対戦希望），選手入れ替え（クリック・ドラッグ），対戦希望（右クリックメニュー，バッジ/アンダーバー表示），確定保存
- [x] **ステップ 5: 対戦履歴・統計**: 履歴閲覧・フィルター，日ごと/試合ごと表示切替，試合単位の編集ページ（勝敗・枚差・備考の一括編集），試合ロック（保護）機能，未記録ありバッジ，統計表示（勝率・直接対決・級別）
- [x] **ステップ 5.5: 区分テンプレート管理・ソート改善・選手管理改善**: 設定画面，プリセットテンプレート，区分 CRUD・ドラッグ並べ替え，ソート順設定，カタカナ読み仮名，文字数制限共通化，アクティブ/非アクティブ状態管理
- [x] **ステップ 5.6: 対戦時の級スナップショット**: matches に player1_rank/player2_rank を追加し，履歴・統計・W3 スコアを対戦時の級で扱う．仕様書に個人アプリ構想を追記
  - 動機: 級は時間とともに変わるため，過去の対戦を現在の級で表示すると実態とずれる．対戦時点の級を記録して固定する
- [x] **ステップ 5.7: 休み選手の記録・自動選出**: match_rests テーブルを追加．休みスコアベースの自動選出，対戦希望に「休み」追加，対戦履歴に休み選手表示
- [x] **ステップ 6: 認証・マルチテナント**: Supabase Auth メール認証，ログイン/サインアップ画面，権限モデル（admin/master/editor/viewer），RLS ポリシー（org_id テナント分離），メンバー招待，audit_logs ＋ Undo，ロールベース UI，updated_by 追跡
- [x] **ステップ 7: デプロイ**: クラウド Supabase + Vercel，GitHub Actions でマイグレーション自動適用（本番動作確認済み）
- [x] **品質改善: テストカバレッジ拡充・共通モック土台**: API Routes に統合テストを整備（従来 0 本）し，CI 前提として `tsc --noEmit` で赤だったテストの型エラーを解消．併せて重複ロジックを共通ユーティリティへ集約（id→要素 Map・日数減衰の重み・選手一覧 API パス等）
  - 動機: ロジック層（対戦決定アルゴリズム等）は手厚い一方で API Routes の検証が皆無で，かつテストコードが型チェックで赤（CI 導入の障害）だった
  - 設計判断: Supabase クライアントを「チェーン可能かつ await で `{ data, error }` を返す thenable」としてモックし，テーブル別の結果キューと呼び出し引数の記録を持つ共通土台（`src/test-utils/supabase-mock.ts`）を新設．route ハンドラを直接 import して status/body と Supabase へ渡る引数を検証する方針とした
  - 失敗パターン: 初期のルートテストはモックに仕込んだ data の素通りを確認するだけ（トートロジー）でロジック未検証 → モックに呼び出し引数記録を足し，insert ペイロード・絞り込み条件・連番詰め・ロールバック等を実検証して解消
  - 後段: GET 系の補助分岐や一部 500 ハンドラは未到達（リスク低）．コンポーネント・大型 hook のテストは引き続き課題
- [x] **認証: Google OAuth + マジックリンクへ移行（パスワード廃止）**: メール + パスワードを廃止し，Google OAuth とマジックリンク（passwordless OTP）の 2 方式に移行．新規ユーザーは認証後にオンボーディング（`/signup`）でかるた会名を入力して org を作成する導線に統一
  - 動機: パスワード忘れによるログイン不能・リセットの手間を解消するため．ユーザー層（中高生〜社会人）を踏まえ，学校アカウント等で Google が使えない層もマジックリンク（メールのみ）で拾えるよう 2 方式を併設
  - 設計判断: 新規 org 作成を「認証後オンボーディング」方式にした．Google はアカウント作成が Google 側で起きるため，事前フォームで org を作る旧方式とは両立しない．認証済みだが `users` 行が無いユーザーを `/signup` へ誘導し，そこで org + master を作成する
  - 失敗パターン（ローカル動作確認で判明．いずれも環境／既存スキーマ側の問題で，認証コード自体は正常だった）: ① Supabase の `additional_redirect_urls` に開発用 callback が無く redirect が site_url ルートへフォールバック → ワイルドカードで両ホスト許可 / ② `proxy.ts` が `/signup` も認証済みユーザーを弾き `/matches`⇄`/signup` の無限ループ → 弾く対象を `/login` のみに / ③ Next 16 の dev クロスオリジン保護が `127.0.0.1` を別オリジン扱いして内部リソースを 403 にし hydration 失敗（送信ボタンが素の form 送信に）→ `next.config.ts` の `allowedDevOrigins` で解消 / ④ public スキーマにデフォルト権限が無く service_role が org/users を insert できず signup が 500 → GRANT マイグレーション追加で解消
  - 後段: Google OAuth の本番稼働には Google Cloud のクライアント発行 + Supabase Dashboard 設定，マジックリンクの本番配信にはカスタム SMTP が必須（[ENV_03](02_ENV/ENV_03_管理者用環境構築手順.md) 参照．人間が実施）
- [x] **認証設定のコード管理（config.toml + config push）**: 認証設定をダッシュボード手動から `config.toml` 一元管理へ寄せ、ローカルと本番の設定ドリフト＆「本番で初めて試す設定」を無くす基盤を整備
  - 動機: 認証で外部サービス（Google/SMTP）を使い始め、ローカル(`config.toml`)と本番(ダッシュボード)で認証設定が二重管理・ドリフトしていた。まずローカルで本番と同じ認証を試せるようにし（Google はローカル用 OAuth クライアントを `.env.local` に設定＝段階1）、次に設定自体をコード化した（段階2）
  - 設計判断: 環境差は Supabase ネイティブの `[remotes.production]` ブロックで吸収（`env()` は bool/配列に使えないため）。ベース=ローカル値、本番差分（site_url・redirect・Google skip_nonce_check=false・メールレート制限）だけ上書き。反映は手動トリガー（`workflow_dispatch`）の config push ワークフローに限定
  - 失敗回避メモ: `config push` は本番 Auth 設定を**丸ごと上書き（dry-run 無し）**。ローカル用値（例 `email_sent=2`）が本番を絞る/SMTP をリセットする恐れがあるため、初回は現設定を記録→push→目視差分確認する運用にした（ENV_03 に明記）
  - 後段: 本番反映は未実施。人間が GitHub Secrets（本番 Google クライアント）登録 + 初回 push の目視確認を行う必要がある
- [x] **認証を Google OAuth のみに一本化（マジックリンク撤去）**: 管理単純化のためログインを Google だけにし、マジックリンク UI と（未コミットだった）本番 SMTP(Brevo) 対応を撤去。config.toml の本番上書きも site_url/redirect/skip_nonce_check のみに（SMTP・レート制限を除去）
  - 動機: メンバー招待を当面使わず、ログインも幹事・記録担当中心のため、メール配信(SMTP)の運用（到達性・ドメイン・レート制限）を丸ごと不要化できる。非 Google ユーザーの締め出しは対象層的に軽微
  - 判断: マジックリンクは実装済みのまま撤去し git 履歴に残す。将来 Google 非対応層や招待が必要になれば再導入する
- [x] **複数かるた会対応（1:1 → 多:多）**: 1 ユーザーが複数のかるた会に所属・アクセスできるよう、`users(org_id, role)` 固定をやめ `memberships`（user × org × role）へ移行。ログイン後の着地を「かるた会作成へ直行」から「かるた会一覧（`/organizations`）で選ぶ／作成する」ハブに変更
  - 動機: かるた会を作る人は少数派で、多くのユーザーは複数の会に参加者・記録担当として関わる。旧構造は `users.org_id` 単一 FK ＋「既に所属なら 409」で 1 ユーザー 1 会に固定され、複数会に入れなかった
  - 設計判断（アクティブ org の保持方式）: ①Cookie ②DB カラム（`users.active_org_id`）③URL パス を比較し **③URL パス（`/o/[orgId]`）** を採用。DB/セッションに可変状態を持たず、別タブで別会を同時に開ける・ブックマーク可能・RLS を「メンバーか」の判定に単純化できるため。②は切替ごとの DB 書込とタブ間競合、①は隠れ状態が難点
  - 設計判断（API の org 解決）: 画面は URL の `orgId`、API はクライアントが付与する `x-org-id` ヘッダ（共有 `apiFetch` が付与）から解決し、`getSession` が `memberships` で所属検証。これにより既存 API の `.eq('org_id', session.orgId)` はコード変更不要のまま多会対応にできた
  - RLS: ヘルパーを `current_user_org_id()/current_user_role()`（単一 org 前提）から `is_org_member(org)/current_user_role_in(org)` へ置換し全テーブルのポリシーを再定義
  - 挙動変更メモ: メンバー削除は「auth ユーザーごと削除」から「そのかるた会の membership のみ削除」に変更（多会所属のため他会・ログインを壊さない）
  - 後段（未対応）: `POST /api/members` は `users` upsert 失敗を検査せずロールバックが membership 失敗時のみで、`POST /api/organizations`（users upsert 失敗もロールバック）とハンドリング粒度が非対称。挙動が変わるため今回は見送り、別タスクで整理。マイグレーション本番適用・型再生成は人間が実施
- [x] **対戦履歴の編集で休み選手を編集・整合可能に**: 編集画面が `match_rests`（休み）を読み込み・表示・変更・解除でき、対戦編集と休みの不整合を解消した。書き込み用に `PUT`/`DELETE /api/match-rests` を追加（従来は `GET` のみ）
  - 動機: 編集フローが休みを一切扱っておらず、(A) 休みの人がペア追加候補に出て同一選手が対戦と休みに二重登録できる、(B) 休みのいた試合削除で `match_rests` がオーファン化し番号繰上げで別試合に誤紐づけ、という不整合が起きえた（auto-audit 巡回でユーザーが着目し発見）
  - 設計判断: 休みは `match_no` 単位で 1 名という既存の生成・表示前提に合わせ単一値で実装（複数休みは将来配列化）。整合Aは休み選手を `usedPlayerIds` に含めて候補から除外し、解除で即復帰。整合Bは「試合丸ごと削除」時のみカスケード削除（1 ペア削除では消さない）
  - 後段: `PUT /api/match-rests` の delete→insert は非トランザクションで、insert 失敗時に休みが消えたまま新規が入らない窓がある（auto-audit で既報の原子性トレードオフと同種。RPC 化は別タスク）。UI は機能優先で淡白なため見た目の調整は任意で後追い
- [x] **休み設定の原子化（単一 upsert 化）**: 直前ステップの後段だった `PUT /api/match-rests` の非原子性を解消。`match_rests` の UNIQUE を `(org_id, date, match_no, player_id)` → `(org_id, date, match_no)` に変更し「1 試合 1 休み」を DB で保証、休み設定を単一 upsert（`onConflict: org_id,date,match_no`）に置換した
  - 動機: 旧実装は「別選手への変更」を delete→insert の 2 操作で表現しており、delete 成功後の insert 失敗で休みが消えたまま残る中途半端状態が起きえた（失敗したのにデータが変わる＝原子性違反）
  - 設計判断: RPC/トランザクション化（案 B）ではなく、アプリ前提「1 試合 1 休み」を DB 制約へ昇格し単一 upsert で原子化する案 A を採用。トランザクション機構を足さずに delete→insert の小細工自体を消せるため。副次的に matches POST の休み記録も upsert 化（新制約下の途中挿入で二重登録エラーを避ける）
  - 後段: マイグレーション（`20260710000000_...`）の本番/リモート適用は未実施。人間が適用する。ローカルは `supabase db reset` で適用済み（reset で自作 org/membership は消えるため、ローカル検証時は再オンボーディングまたはテスト org への membership 再投入が必要）

- [x] **staging / production の 2 環境分離**: 正式リリースに備え，検証用の staging 環境を新設して「staging で動作確認 → main へリリース」の運用に変更．長期ブランチ `staging` を導入し，開発フローを feature → staging（自動デプロイ・自動マイグレーションで動作確認）→ main（本番リリース）とした
  - 構成: Supabase は無料プロジェクトを 1 つ追加して staging 専用に（現行プロジェクト `fbgoamakfiijmcjhozzu` が production）．Vercel は同一プロジェクトのまま環境変数をスコープ分離（Production=本番 Supabase / Preview=staging Supabase）．マイグレーションはブランチで適用先を振り分け，config push は environment 入力で反映先を選択（[remotes.staging] を追加）
  - 設計判断: ① Supabase Branching（Pro $25/月〜）ではなく無料プロジェクト 2 本方式を採用（追加費用ゼロで Auth・URL も完全分離できるため）．② 本番昇格は「staging → main の PR」に統一し，手動プロモート方式は不採用（全自動でフローが今までの PR 運用の延長になるため）．③ Google OAuth クライアントはリモート 2 環境で共用（リダイレクト URI を 2 つ登録．クライアント数を増やさないため）
  - 後段: staging プロジェクト作成・config.toml 等のプレースホルダ置換・Vercel 環境変数のスコープ分離・Google リダイレクト URI 追加・GitHub Secrets（`SUPABASE_DB_PASSWORD_STAGING`）登録・staging ブランチ作成は人間がダッシュボードで実施（ENV_03「環境分離」参照）
- [x] **trunk-based 運用へ移行（`main` 1 本 + リリースタグ）**: 長期ブランチを `main` だけにし，`main` push → staging 環境（Vercel Preview・staging Supabase），タグ `vX.Y.Z` → 本番（`release.yml` が production マイグレーション → `vercel deploy --prod`）に変更．`staging` ブランチは廃止
  - 動機: Dependabot の alerts / security update PR はデフォルトブランチ（`main`）固定のため，2 ブランチ運用では security PR の base 付け替えや「staging で直しても alert が消えない」等の二重管理が常に残った．また git-conventions / commit / deps-update のテンプレート改変 5 件が全て staging 対応で，テンプレート追従コストも大きかった
  - 設計判断: ① develop/main 型（デフォルトブランチを staging に変更）やホットフィックス型（security PR を main に入れて逆マージ）も検討したが，長期ブランチを 1 本にすれば根本解消かつテンプレートとほぼ一致するため trunk-based を採用．② 本番の起動は「タグ起動の Actions から Vercel CLI `--prod` を叩く」方式を採用し，「機械管理の昇格ブランチを Vercel Production Branch にする」案は不採用（人が触らないブランチが残るため）．③ Vercel の Git 連携による本番デプロイは Production Branch を凍結ブランチ `production`（ルールセットで push 禁止）に向けて無効化する（存在しないブランチ名は Vercel が受け付けず保存できなかった）
  - 代償: `main` は常にリリース可能でなければならず，ホットフィックスだけを先に出すことはできない（タグを切ると `main` の未リリース分が全て出る）．小さくこまめにリリースする前提
  - 追記（2026-08-24）: 外部サービス側の切替（Vercel Production Branch = 凍結 `production`・`VERCEL_TOKEN` 登録・config push・`staging` ブランチ削除）まで完了し，運用手順を [ENV_05](02_ENV/ENV_05_環境とリリース運用.md) に集約した．初回リリースタグ `v1.0.0` は人間の判断待ち
  - 後段（人間が実施）: Vercel Production Branch の変更（凍結ブランチ `production` とルールセットは作成済み）・`VERCEL_TOKEN` 発行と Secrets 登録・`staging` → `main` の最終リリース PR マージ後に `staging` ブランチ削除とブランチ保護の整理・config push（staging）で site_url を `git-main` URL へ反映（ENV_03「リリース」「環境分離」参照）．切替後に `main` push が本番に出ないことを必ず確認する
- [x] **テンプレート同期（補助エージェント導入・skill の司令塔化）**: programming-template を `dc07e3d` → `550fdd2` に同期．軽量モデルの補助エージェント 3 体（`ops-runner`＝haiku・`deps-analyst`＝opus・`advisor`＝fable）が追加され，`/commit`・`/deps-update`・`/task-*` が「メインループは司令塔に徹し，機械的な git・gh 操作は委譲する」方式に再構成された．価値判断を最上位モデルに相談する `/consult` も新設
  - 設計判断（テンプレート側の意図）: サブエージェントは新規の小さいコンテキストで起動されるため，メインループのプロンプトキャッシュを壊さずにモデルを上下できる．メイン自体のモデル切替はキャッシュ全損になるため行わない．この方針に合わせ `/implement`・`/setup`・`/auto-refactor`・`/auto-audit` の `model` も `opus` 固定から `inherit` に変更された
  - 改変の保持: 台帳（`.claude/template-overrides.md`）に `merge` で登録済みの `.claude/skills/commit/reference.md` は 3-way マージで処理し，本プロジェクト固有の「リリース（タグ → 本番）」節を保持したままテンプレート側の新規節（コミット実行手順）を取り込んだ．台帳未登録の改変は検出されず，削除候補・台帳の不整合もなし
  - 追記（2026-08-24）: `c4d0e17` に追従し委譲方式を微修正．価値判断（docs 更新の要否・ブランチ名・依存更新のマージ条件）を司令塔側に寄せ，ops-runner は事実収集と実行に限定した．併せてマージ手順を `main` 切替 → `gh pr merge` → `pull` の順に固定（PR ブランチ上で `--delete-branch` すると gh が暗黙に行う pull がブランチ削除より先に走り，post-merge hook 等が削除前の状態を見てしまうため）
  - 後段: `/consult` は CLAUDE.md 未記載（テンプレート側の CLAUDE.md も未変更のため同期では触っていない）．必要になった時点で追記する
- [x] **依存更新の一括処理と Node 22 への整合（2026-09-15）**: `/deps-update` で security patch 5 件（next の critical RCE 修正を含む）・minor/patch グループ・メジャー 2 件（jest-dom 7・jsdom 30）・devcontainer の docker-in-docker 4.1.0 を取り込み，`@types/node` を実行環境に合わせて `^22` に揃え `engines.node: "22.x"` を追加した
  - 設計判断（`/consult` で advisor に委任）: eslint 10 は eslint-config-next 同梱プラグインが非対応で lint がクラッシュするため `@dependabot ignore this major version` で見送り（再開条件は Issue #84）．`@types/node` 26 は型が実行環境より先行するため見送り，dependabot.yml で `@types/node` のメジャー更新を除外して Node のメジャーを 4 か所で揃える運用にした（ENV_02）．qs の alert 3 件は Stryker 経由の推移的依存で `qs.parse` を使わず実害がないため not_used で dismiss（Stryker が typed-rest-client 3.1.1+ を採用すれば解消）
  - 失敗パターン: PR チェックは Vercel ビルドのみでテスト・lint が走らないため「CI 緑」をテスト緑とみなせない．① RLS 結合テストの失敗（ローカル Supabase 未起動）を環境起因として扱ってマージする逸脱が起きた（事後に全件緑を確認）/ ② ローカル検証はローカル Supabase を起動して全件を流すことをマージ条件にして解決
  - 後段: docker-in-docker 4.1.0 は検証不能のまま取り込んだため，次回 devcontainer 再ビルドで Docker・`supabase start` が動かなければマージコミット `db2eb2d` を revert する．eslint-plugin-react-hooks 7.1.x で `set-state-in-effect` が 7 件出る件は Issue #85 で対応する（次の eslint-config-next 更新で lint が赤になるため早めに）
- [x] **テンプレート同期（フック基盤の Python 起動ラッパー・スマホ通知）（2026-09-17）**: programming-template を `133eb64` → `55e2ecf` に同期．フックの起動が `bash .claude/hooks/run_python.sh` 経由（`python3` → `python` → `py` の順にフォールバック）に変わり，ntfy でスマホに通知する `notify.py`（作業完了・許可待ち・質問待ち）とフックのテスト（`.claude/hooks/tests/test_hooks.py`）が追加された．併せて `permissions.allow` に `Bash(gh pr merge:*)` が入り，`gh pr merge --admin` での迂回禁止・分類器ブロックはそのまま報告する運用が各 skill に明記された
  - 失敗パターン: `settings.json` の更新は Claude 自身では適用できない（auto mode のセキュリティ分類器が `[Self-Modification]` で拒否する）．① Write で直接編集 → ブロック / ② 適用内容をファイルに用意してユーザーが `cp` → セッション再起動，で解決した．`permissions` の変更は再起動後にしか反映されないため，どのみち人間の操作が要る
  - 改変の保持: 台帳登録済みの `.claude/skills/commit/reference.md` を 3-way マージし，固有の「リリース（タグ → 本番）」節を保ったままテンプレート側の追記を取り込んだ．台帳未登録の改変・削除候補・台帳の不整合はいずれもなし
  - 通知の運用: 送信先は `.claude/settings.local.json`（gitignore 済み）の `env.NTFY_TOPIC`．トピック名はパスワード相当のためリポジトリに書かない．外部サービスを経由するので本文はプロジェクト名と定型文のみ（コード・会話は送らない）
  - 後段: 同梱テストのうち `TestCheckSync` 2 件は solo では常に落ちる（`check_sync.sh` が team 層のため存在しないのにスキップ判定が無い）．テンプレート側の不備なので本プロジェクトでは追わない

- [x] **react-hooks 7.1 の `set-state-in-effect` 違反を解消（Issue #85）（2026-09-17）**: `eslint-plugin-react-hooks` を直接 devDependency（`^7.1.1`）に昇格させた上で，対戦決定・参加者選択・試合履歴の追加／編集・統計の 7 箇所を「effect 内で同期的に setState しない」形へ直した
  - 動機: 現状は eslint-config-next 経由の 7.0.1 で lint は緑だが，次に config-next が上がるグループ PR で 7.1.x へ動くと lint が赤になり，`/deps-update` の自動マージ（マイナー更新は lint 緑が条件）が滞留する．赤くなってから慌てないよう先に潰した．推移的依存のままでは修正が効いているか検証できないため直接依存にしている
  - 設計判断: 解消手段を 3 パターンに整理して SPEC_01「effect 内の同期 setState を避ける」に明文化した（① 派生値にして state を持たない ② effect 専用の取得関数は effect 内ローカル関数へ移す ③ `refetch` と共有する場合のみマイクロタスク退避）．③ は既存 `useAsyncResource` と同じ手法だが冗長に見えて消されやすいため，戻すと再発する旨をコメントと SPEC の両方に残した．`useAsyncResource` へ寄せる案は，エラーメッセージの粒度（API のエラー本文 → 固定文言）が変わるため見送り
  - 併せて: 参照ゼロだった `match-decision` の履歴フックを削除し，対戦決定と参加者選択に重複していた選手マッピングを共通化した
  - 後段: 仕様の解像度不足を 2 点検出（いずれも今回の変更前から同じ挙動なので現行挙動を特性化テストで固定した）．① 手動で試合番号を変えた後に日付を切り替えても，その日の次の番号が同値なら自動採番が効かない（SPEC_01 は「日付選択時に自動採番」としか書いておらず，手動変更後の扱いが未定義）② 日付変更後に番号取得が失敗すると前の日付の番号と入力上限が残る．また `sessionStorage` の壊れた値に対する防御（対戦決定・参加者選択の 2 箇所）は未対応
  - Issue #84（ESLint 10 追従）は保留継続．2026-09-17 時点で上流 vercel/next.js#89764 は Open のままで，eslint-config-next 同梱プラグイン（react / import / jsx-a11y）の peer は最新版でも eslint `^9` 止まり．本件は ESLint 9 のままでも再現するため #84 とは独立に対応できた

- [x] **Claude によるブラウザ動作確認の導入（verifier・`/verify`・`/implement` Phase 1b）（2026-09-17）**: ヘッドレス Chromium（Playwright）でローカルのアプリを操作する verifier エージェントを追加し，単体起動の `/verify` と，`/implement` の Phase 1 直後に走る Phase 1b として組み込んだ．エッジケース（入力の境界・二重送信・権限・モバイル幅の崩れ）を先に潰し，人間には「確認済み項目＋残り項目」を提示して確認範囲を絞る．人間の確認自体は無くさない（verifier の OK は人間の OK の代わりにならない）
  - 設計判断: ① 認証が Google OAuth のみでヘッドレスブラウザでは突破できないため，ローカル Supabase の Admin API でユーザー作成 → magiclink の OTP 検証 → `@supabase/ssr` 形式の cookie を注入する方式にした（本番コードは無変更．ヘルパーは localhost 以外を拒否する）．② Playwright MCP ではなく「エージェントがシナリオを書いてランナーで実行」方式にした（トークン消費が少なく再現でき，証拠が `.browser-verify/` に残る）．③ サーバー起動・ログイン・結果集計など決定的な部分は `scripts/browser-verify/` に寄せ，エージェントには確認項目の判断だけをさせる．④ `supabase db reset` は人間のローカルデータを消すため verifier には禁止し，マイグレーション未適用時は検証を見送って人間に適用を依頼する
  - 失敗パターン: ① クライアント遷移（`router.push`）を `networkidle` で待つ → 遷移前に抜ける．`waitForURL`・要素の `waitFor` で待つ / ② スクリーンショットの既定 caret 非表示がスタイルを注入し hydration mismatch を誤検知 → `caret: 'initial'` / ③ dev サーバーを `pkill -f` のパターンで止めようとして自シェルごと落とし，さらに Supabase Studio（コンテナ内の Next.js）を自分のサーバーと誤認した → ランナーが自分で起動したプロセスグループだけを止める方式にした
  - 追記（同日）: 導入直後の push で，pre-push フック（`scripts/dump-seed.sh`）が検証で作られたソフトデリート済みの `verify-*` 選手 6 行を `supabase/seed.sql` に書き出し，`main` に混入した（ローカル専用シードかつ削除済み行のため実害なし）．検証データの後始末を verifier の画面操作（＝ソフトデリート）に任せていたのが原因．ランナーがシナリオ終了後に `verify-` で始まるデータを Admin API で物理削除する方式に改め，seed.sql を混入前に戻した
  - 既知のノイズ: dev では StrictMode のエフェクト二重実行により，初回表示時に `x-org-id` 無しの API 呼び出しが 1 回 401 になる（`OrgProvider` のクリーンアップが ID を一瞬 `null` に戻すため．本番ビルドでは起きない見込み）
  - テンプレート改変: `implement/SKILL.md` と GUIDE_02 を台帳に `merge` で登録した．仕組み自体は汎用だが，ログイン回避がこのプロジェクトの Supabase 構成に依存するためプロジェクト側に置いている
  - 後段: 試走で見つかった既存不具合は未修正・未起票．① 選手登録ボタンの連打で二重登録される（`setSubmitting(false)` が `router.push` より前）② モバイル幅でヘッダーがはみ出す（`Header.tsx` がレスポンシブ未対応）③ 登録時の「アクティブ」チェックが API に送られていない（コード読みのみ・未検証）④ 選手登録・編集で API エラー時に画面が無反応 ⑤ `src/lib/auth/session.ts` のコメントに文字化け 1 箇所．また `verifier` エージェントと Phase 1b の実地運用（実タスクでの `/implement`）はまだ行っていない

- [x] **選手の登録・編集の二重送信を修正（verifier 付き `/implement` の初運用）（2026-09-17）**: 登録ボタンの連打で同じ選手が 2 件作成される不具合を，送信中フラグを ref でも持つ同期ガードと「成功して遷移する経路では送信中を解除しない」方針で修正した．方針は SPEC_01「フォーム送信の二重送信防止」に明文化した
  - 原因: POST 成功後に送信中 state を戻してから `router.push` していたため，クライアント遷移が終わるまでボタンが再び押せた．加えて state は再レンダリングまで `disabled` に反映されず，同一ティックの連打は素通りしていた．「必ず finally で解除」に整えると再発するため，コードコメント・SPEC・回帰テストの 3 箇所で固定している
  - Phase 1b の運用結果: verifier は 15 項目（連打の間隔違い・Enter 連打・`requestSubmit()` の重複・500 / 通信エラーからの復帰・戻る操作・モバイル幅・editor ロール）を約 9 分で確認し OK．差し戻しは発生せず．`disabled` は false のまま submit が 2 回発火して POST は 1 回，という観測で「効いているのは ref ガード」と裏取りできたのが有用だった．tester は修正前コードにテストを当てて 14 件が落ちることを確認している
  - 設計判断: サーバー側の重複排除・DB 一意制約は入れていない（同名選手の可否が仕様未定義のため）．別タブ・別端末からの同時登録は防げない
  - 後段: 同じパターンが対戦履歴の追加・編集とかるた会作成に残る（Issue #95．3 箇所以上になるので共通フック化を検討）．検証の副産物として，編集ページを URL 直打ちで開くと `x-org-id` 無しの 401 により「選手が見つかりません」で固まる問題を発見（Issue #96．これまで「dev の既知ノイズ」としていた 401 が実害になるケース．本番ビルドでの再現は未確認）．モバイル幅のヘッダー崩れは Issue #97，登録時の `isActive` 未送信と API エラー時の無表示は Issue #98

- [x] **テンプレート同期（ブラウザ検証のテンプレート化に追従）（2026-09-18）**: programming-template を `55e2ecf` → `d15e7cc` に同期．本プロジェクトで先行導入した verifier・`/verify`・`/implement` Phase 1b が，テンプレート側（Issue #40 → PR #41）で「汎用の指示書＋プロジェクト所有の検証プロファイル（`.claude/verify-profile.md`）」に再構成されたため，`verifier.md`・`verify/SKILL.md`・`implement/SKILL.md`・GUIDE_02 をテンプレート版で置き換え，固有情報（実行コマンド・ロール・`verify-` 規約・待ち方・既知のノイズ・禁止操作・シナリオ例）をプロファイルへ移した．台帳から `implement/SKILL.md` と GUIDE_02 の 2 行を削除
  - テンプレート版の追加点: 検証対象の環境をプロファイルの許可リスト（根拠つき）で staging 等に広げられる（本プロジェクトは「ローカルのみ」で記入．本番は例外なく禁止）．プロファイルが無いプロジェクトでは Phase 1b がスキップされる
  - 失敗パターン: 旧版の手順で `.claude/tests/` をコピーしてしまった（新版では同期対象外）．同期手順自体が更新される場合は，コピー前に新版の SKIP_FILES を確認する
  - 実行基盤（`scripts/browser-verify/`）は変更なし．ランナー・ヘルパーはプロジェクト側に残る

- [x] **staging 環境でのブラウザ検証（L3）とスモークスイートを追加（2026-09-18）**: ローカル限定だった verifier の検証を `VERIFY_ENV=staging` で staging（`main` の Vercel Preview ＋ staging Supabase）にも広げ，主要導線を固定したスモークスイート（`scripts/browser-verify/smoke/`，42 チェック）をコミットした．staging へのデプロイ反映を待つ目印として認証不要の `GET /api/health` を新設（SPEC_02「認証不要な公開エンドポイント」）
  - 設計判断: ① 検証を L1（ローカル・変更固有のエッジケース）と L3（staging・**変更箇所 × staging でしか確認できないこと**）に分け，PR プレビュー層（L2）は作らない．L3 の絞り込みルールは `/verify` skill に表として置き，L1 の verifier 報告末尾の「staging で再確認すべき項目」を L3 の入力にする．全件検証は `/verify staging full` で別入口（リリースタグ前・定期）② staging には `dev_autojoin` もシードも無いため，ランナーが常設フィクスチャ `verify-fixture`（かるた会＋区分＋選手 6 名）を冪等に作り，後始末から除外する．staging は非公開のため検証データの残存は許容しつつ `verify-` の物理削除は行う ③ 本番ホストは環境設定に関わらず拒否リストで先に弾く（`guard.mjs`．テストで固定）④ Vercel の Deployment Protection は Protection Bypass for Automation のヘッダで通す（値は `.env.verify.staging`．gitignore）
  - Google ログインの自動化は不可（Google 側の bot 検知・追加の本人確認．資格情報の扱いは副次的理由）．`/auth/callback` を magiclink で通す案は，サーバー生成リンクが implicit フロー（`#access_token`）で戻り PKCE の `code` が無いため断念．人間の確認は「Auth 設定を変えたときだけ」に限定した（ENV_05）
  - 失敗パターン（Phase 1b で verifier が検出，2 回差し戻し）: ① 一括実行の集計が `result.json` 前にクラッシュしたシナリオを PASS と表示 → `ERROR`（結果不明）を区別 / ② 一括実行の出力先が 1 つに重なり上書き・二重計上 → シナリオごとに分離 / ③ クライアント遷移後の「読み込み中」待ちが旧ページで即解決し，追加したエラーバナー判定が読み込み前に走る → URL 待ち＋画面ごとの描画完了の目印（`READY_MARKERS`）を待つ．いずれも検証コード側の問題で，アプリ側の不具合は無し
  - 後段: **staging での実走は未実施**（資格情報が無いため）．人間が `.env.verify.staging` を用意して `/verify staging full` を初回起動し，bypass ヘッダ・`/api/health` のキャッシュ・デプロイ待ち・フィクスチャ生成・RLS 越しの 403/401・Issue #96 の 401 が本番ビルドで消えるかを確認する．verifier が新たに見つけた既存の導線不整合（viewer の設定画面に「編集」「削除」リンクが見える）は未起票

- [x] **staging 検証（L3）の初回実走とランナーの接続不具合修正（Issue #103）（2026-09-19）**: 人間が `.env.verify.staging` を用意し，`/verify staging full` を staging で初めて流した．アプリ側はスモーク 42 チェック全 PASS（bypass 通過・`/api/health` 非キャッシュ・フィクスチャの冪等生成と後始末・RLS 越しの 401/403・Issue #96 の 401 が本番ビルドで消えることを確認）．一方でランナー `run.mjs` が staging に接続できずシナリオを 1 本も起動できない不具合が見つかり，同ブランチで修正した．Google ログインの実経路は人間が確認済み
  - 原因: ランナーの素の `fetch` に Playwright と同じ `x-vercel-set-bypass-cookie` を付けていた．Vercel は cookie 発行のため同一 URL へ 307 を返すが，cookie を保持しない `fetch` は同じヘッダで再送し続けて `redirect count exceeded` になる．例外を握りつぶしていたため「デプロイ未反映」「シークレット不備」と誤診断され，15 分待ってタイムアウトしていた．Playwright は cookie を保持するので同じヘッダで通る（局所的にしか再現しないため，ローカルの verifier では検出できなかった）
  - 設計判断: ① 素の `fetch` は `x-vercel-protection-bypass` のみ，Playwright は両方，と用途で分け，**共通化しない**旨を両ファイルのコメントに残した ② Vercel の SSO 画面は HTTP 200 で返るため，到達判定を「ページが引けるか」から「`/api/health` が JSON を返すか」に変えた ③ 握りつぶす失敗は理由を `⚠` 行で必ず出す（同一理由は 1 回）．「シークレットを確認してください」のような断定的な案内は誤誘導になるので，原因候補の列挙＋実際の理由の参照に改めた
  - テストは `run.mjs` を子プロセスで起動し `fetch`・`session.mjs`・`git`/`gh` を差し替える方式（実ネットワークに触れない）．verifier の切り分け手順（`x-vercel-protection-bypass` だけの素の `fetch` で `/api/health` を直接叩く）はプロファイルに残した
  - 後段: 未反映コミットを実際に待つ経路とマイグレーションを含むデプロイの Actions 待ちは未観測（次に `main` へマージした直後の `/verify staging` で見る）．`/api/health` に明示的な `Cache-Control: no-store` が無い（実測は非キャッシュだが Vercel 既定への依存）．デスクトップ幅でもヘッダーのナビが折り返す（Issue #97 の範囲拡大の要否は人間の判断）．`/api/health` が `{ commit: null }` を返す到達可能デプロイでは `⚠` 行なしで「接続できません」になる（Vercel の git デプロイでは起きない）
- [x] **devcontainer の初期セットアップを失敗に強くする（2026-09-22）**: `postCreateCommand` の 1 行 `&&` 連結を `.devcontainer/post-create.sh` に切り出し，ステップごとに独立実行・失敗の一覧表示・冪等化（再実行で復旧可）・Supabase CLI の版固定を行った．rebuild で全ステップ成功と Docker（docker-in-docker 4.1.0）の起動を確認
  - 原因: 9/20 作成のコンテナは `npm install` 以降（Playwright・Supabase CLI・gh・gcloud）が未導入のまま．連結の途中 1 か所の失敗で後続がすべて飛ぶ構造だった（失敗ステップ自体はログが無く特定できず，単体では全ステップ成功）
  - 後段: `supabase start` は rebuild 後に未確認（9/15 の docker-in-docker 4.1.0 の revert 判断はこれで確定する）
- [x] **依存更新の一括取り込みと vitest 4.1.12 への更新（2026-11-19）**: `/deps-update` で Dependabot の PR 9 件（security 7 件・version 2 件．next の Critical な RCE 3 件を含む）を `main` に取り込み，staging で人間が動作確認した．続いて，Dependabot が修正 PR を作れなかった `@vitest/mocker` の alert 2 件を，`vitest` と `@vitest/coverage-v8` を 4.1.12 に揃えて解消した
  - 原因: `vitest` と `@vitest/coverage-v8` は peer で互いを同じ版に厳密固定している．そのため推移的依存の `@vitest/mocker` だけを上げる経路が無く，security update が `security_update_not_possible` になっていた．vitest 5 の PR（#108 / #107）が CI 赤のまま放置されていたのも同じ理由で，Dependabot が 2 つを別々の PR に分けたため片方だけ上がったロックファイルの `npm ci` が ERESOLVE で落ちていた
  - 失敗パターン: ① devcontainer の npm 10 系でロックファイルを作ると，npm 11 が書いた `libc` 指定が削られて差分ノイズになる（rebuild 直後の `main` がこれで汚れていた）→ 再生成は `npx -y npm@11 install --package-lock-only` に統一した（ENV_04）．npm 10.9.8 では再解決そのものがクラッシュしていたが，10.9.9 では再現しない ② `--legacy-peer-deps` は完走するが peer 由来のパッケージがロックファイルから消えるので使えない
  - docker-in-docker 4.1.3 への更新後，rebuild と `supabase start`（全サービス稼働・REST 応答）を確認した．9/22 の後段で未確認だった件はこれで解消
  - 判断: typescript 7（#89）は typescript-eslint が未対応で `npm run lint` がクラッシュするため，見送りを推奨した（`@dependabot ignore` を投稿するかは人間の判断待ち）．vitest 5 への移行は #108 / #107 を 1 本に統合し，別タスクとして行う
  - 後段: `qs` / `minimatch` の alert は未対応（Stryker が版を固定している．`overrides` で解消でき，検証済み）．テストを走らせる CI ワークフローが無く，Vercel のチェックはビルドのみのため，Dependabot PR の「CI 緑」はテスト結果を保証しない．`post-create.sh` の `npm install` を `npm ci` に変えれば，rebuild 時の `libc` 差分は出なくなる
- [x] **開発依存の脆弱性を overrides で解消し，vitest 系の Dependabot PR をまとめる（2026-11-19）**: Stryker と typescript-eslint が版を固定していて Dependabot が直せなかった `qs`・`minimatch` の alert を，`package.json` のスコープ付き `overrides` で解消した（`npm audit` は 0 件）．あわせて `dependabot.yml` に `vitest` と `@vitest/*` をまとめるグループを追加し，vitest 5 の PR が 2 本に分かれて CI が赤になった問題の再発を防いだ
  - 設計判断: `overrides` は経路を指定するスコープ付きにした．トップレベルの `minimatch` 3 系は eslint 系が使っていて脆弱範囲外なので，全体を上書きすると巻き込んでしまう．上流（Stryker・typescript-eslint）の対応待ちは長期化しそうなので，待たずに塞ぐことにした
  - 後段: 上流が修正版を取り込んだら `overrides` を外す（外し方は ENV_04）．Stryker の typed-rest-client 更新は stryker-js#6177 で進行中
- [x] **テンプレート同期（リポジトリ外アクセス制限フックの強化・帰属行の委譲）（2026-11-19）**: programming-template を `3db9db5` → `7874ae3` に同期．リポジトリ外アクセス制限フックが検出漏れの修正・想定外入力の拒否・PowerShell／NotebookEdit 対応・`allow_write` 設定に対応し，フックの起動パスが `$CLAUDE_PROJECT_DIR` 起点になった．ops-runner に呼び出し元の帰属行を渡す方式，`/task-start` からの `/implement` 自動移行，Project ボードの任意化も入った．台帳の `commit/SKILL.md`・`commit/reference.md` は 3-way マージで競合なし
- [x] **テンプレート同期（ワークツリー運用・/implement の軽量化・auto 系 skill の分割）（2026-12-14）**: programming-template を `7874ae3` → `2503e9c` に同期．別作業と並行するときのワークツリー運用ルール，`/implement` の軽い経路と tester の並列起動（リファクタリングは既定で実行しない方針に変更），`/auto-audit`・`/auto-refactor` の 3 ファイル分割，`/commit` の push／マージ手順の `push-merge.md` への分離，サブエージェントの既定モデル（`CLAUDE_CODE_SUBAGENT_MODEL=opus`）が入った
  - 設計判断: 台帳の `commit/reference.md` は，テンプレートが開発フロー以降を `push-merge.md` へ移したため競合した．プロジェクト独自の「リリース（タグ → 本番）」節は `reference.md` に残し（既存の参照 `reference.md`「リリース」を保つため），`push-merge.md` は無改変とした．`git-conventions.md`・`commit/SKILL.md` は双方の追記節を併置して解消
- [x] **収益化をいったん保留（2026-12-14）**: 個人アプリの課金（料金プラン・決済連携・初期費用）を保留とし，PLAN_01 を中心に関連ドキュメントへ保留中である旨を記した．課金の記述は再開時の構想として残し，個人アプリの開発計画は維持する
  - 動機: 決済サービス連携・課金状態の整合・特定商取引法の表記など，課金の仕組みの整備が難しいため
- [x] **既存不具合 5 件と ESLint 10 追従をワークツリーで並行対応（Issue #84・#92・#95〜#98）（2026-12-14）**: 6 件を Issue ごとのワークツリー・ブランチで同時に進めた．#96（StrictMode の 401 で選手編集ページが固まる）・#98（登録時のアクティブ設定・送信失敗の表示）・#97（ヘッダーのハンバーガーメニュー化と 390px の横はみ出し）・#95（二重送信ガードを共通フック化）・#92（試合番号の自動採番の仕様を確定）・#84（eslint 10・next 16.5.1）
  - 原因（#96）: `OrgProvider` の effect クリーンアップで `activeOrgId` を null に戻しており，StrictMode の「実行→クリーンアップ→子の再実行」の窓で `x-org-id` 無しの API が飛んでいた．「自分が設定した値のときだけ戻す」案はクリーンアップ時点で値が自分のままなので効かず，null に戻す処理自体を削除した（サーバー側が毎回所属を検証するため残っても権限は広がらない）
  - 仕様判断（#92）: 日付を変えたら手動入力を捨てて自動採番へ戻す（A-1）．番号の取得中・失敗時は未取得扱いでエラー表示し，入力・保存を止める（B-2）．以前は失敗を握りつぶして前の日付の番号で繰り下げ挿入されうる状態だった．SPEC_01 に明文化
  - 判断（#84）: eslint-plugin-react / import / jsx-a11y は最新版でも peer が eslint `^9` までで `npm install` に ERESOLVE 警告が出るが，vercel/next.js#89764 が Next 16.4.0 で修正済みで lint のクラッシュは再現せず，各ルールの検出も確認できたため取り込んだ（`--legacy-peer-deps`・`@eslint/compat` は不要）．`next dev` が生成する `AGENTS.md` は `.gitignore` に入れた
  - 失敗パターン: ワークツリーを並行させると，同じファイルを触る組（#96 と #98 の選手編集ページ，#92 と #95 の `use-match-add.ts`，#95 と #98 の `use-player-form.ts`）でマージ時に競合する．着手前に変更ファイルの重なりを見て，重なる組は直列にするか後発で解消する
  - 後段: 選手 API の GET / PATCH が URL のかるた会で絞り込まず RLS に頼っている件，対戦履歴の編集画面で二重に走った読み込みが入力を初期化する件（dev のみ），390px で対戦履歴の追加画面の表（列幅固定）がはみ出す件と統計画面の表の見せ方，viewer にも設定画面の区分の編集・削除ボタンが見える件，`npm audit` の cross-spawn（critical）・minimatch（low）は別 Issue で扱う．リファクタリング候補（通信エラー文言の共通化，`readApiErrorMessage` への統一，`useNextMatchNo` と `useAsyncResource` の共通化）はマージ後にまとめて整理する
- [x] **前回の並行対応で見つかった別件 6 件をワークツリーで並行対応（Issue #150〜#155）（2026-12-14）**: #150（ID 指定の API が URL のかるた会で絞り込まず RLS だけに頼っていた．players・grade-options・級の解決を修正し SPEC_02 に方針を追記）・#151（対戦履歴の編集画面で破棄された取得の応答が入力を初期化していた．一覧の「編集」を `Link` に）・#153（viewer の設定画面で変更操作を非表示）・#154（390px で追加画面と編集画面の結果タブのペアをカード表示）・#155（統計の表の選手名列を固定し表内で横スクロール．期間ボタンの折り返し）
  - #152 は着手時点で Dependabot PR #138（minimatch）・#139（cross-spawn）のマージにより解消済みだった（`npm audit` 0 件，Dependabot alerts open 0 件．どちらも開発依存のみ）．前回のエントリの「未対応」は起票時の古い観測による
  - 設計判断（#150）: 別の会のリソースは 403 ではなく 404 で返す（存在を知らせない）．`grade_options` は `org_id` を持たないため，その会のテンプレート id で絞り込む．reorder は更新前に全 ID の所有を確かめ，一部だけ並び替わる状態を防ぐ
  - 後段: editor がソート順・テンプレートを変更しても `organizations` の RLS（admin / master のみ）で反映されない件（SPEC_02 どおり master 以上に絞る），選手の `gradeOptionId`・対戦の選手 ID が自分の会のものかを確かめていない件，390px で対戦履歴の一覧を展開すると表がはみ出す件（320px では展開しなくても 9px）は別 Issue で扱う
- [x] **依存更新の取り込みと vitest 5 への移行（2026-12-14）**: `/deps-update` で cross-spawn（critical）・minimatch（low）の security update（#138・#139）を手元検証のうえマージし，`npm audit` は 0 件になった．vitest と @vitest/coverage-v8 を 5.1.2 に同時更新した（コード修正なし，テスト件数は 4 系と同じ）
  - 原因: Dependabot の vitest メジャー更新は `vitest` グループを設定していても 2 本の PR（#131・#135）に分かれ，互いの版を完全一致で要求する peer のせいで単独ではどちらも `npm ci` が ERESOLVE になる．手で 1 本にまとめるしかない
  - 既存の問題: vitest と stryker は `.claude/worktrees/` 配下の他セッションのワークツリーまで拾うため，ワークツリーがあると `npm run test` が main でも失敗する（今回は `--exclude '.claude/**'` で比較した）．`vitest.config.ts` の `test.exclude` と `stryker.conf.json` の `ignorePatterns` に `.claude/**` を加える対応は未実施
  - 後段: typescript 7（#89）は見送り推奨のまま．#140（next 16.5.1 ほかのグループ）は rebase 待ち
- [x] **リポジトリの公開と MIT ライセンスの追加（2026-12-14）**: 収益化の保留を受けて GitHub リポジトリを public にし（人間が実施），`LICENSE`（MIT）を追加した．公開前に履歴の秘密情報を確認し，実鍵は無し（Supabase のローカル用デモ鍵のみ）．過去コミットの作者メールアドレスは履歴に残る前提で受け入れた
  - 後段: Vercel Hobby は非商用条件のため，収益化を再開する場合は Pro への移行が必要
- [x] **前回の並行対応で見つかった別件 3 件をワークツリーで並行対応（Issue #163〜#165）（2026-12-14）**: #163（editor のソート順・区分テンプレートの変更が organizations の RLS（admin / master のみ）で黙って 0 行になっていた．SPEC_02 どおり API・画面とも master 以上に絞り，editor には案内文を出す．organizations の 0 行更新は 500 に）・#164（対戦の選手 ID・選手の区分 ID が x-org-id の会のものかを書き込み前に検証し 400．UUID の形でない ID は 400 / パスでは 404．別の会の対戦への PUT・DELETE が 500 / success だったのを 404 に）・#165（対戦履歴の一覧の展開時と絞り込み時を 640px 未満でカード表示．320px の見出し行の折り返し，保護中の「編集」と鍵ボタンのキー操作，黒く出ていた線，同じ試合内のペアの並び順（id 昇順）を修正）
  - 設計判断（#163）: `serverError` は詳細をサーバーログに出し，クライアントには定型文「予期しないエラーが発生しました」だけを返す（DB の制約名等が画面に出ていた）．全 API に影響する
  - 設計判断（#164）: 既存の対戦の更新（PUT）では同じ会の削除済み選手を許す．結果の再保存・入れ替えで毎回選手 ID が送られるため，弾くと削除された選手を含む過去の対戦が直せなくなる．新規作成・休みでは弾く
  - 後段: 削除済みの選手が対戦履歴の一覧・編集画面で「不明」と表示される件，members/[id] の PATCH・DELETE が 0 件でも success を返す件，grade-options/reorder が UUID の形でない ID で 500 になりうる件，match-history 以外の画面（選手一覧・ヘッダー・メンバー・かるた会一覧）で色の指定が無い線が黒く出る件は別 Issue で扱う．同じ試合内のペアの並びは id 順で固定したが作成順ではない（matches に created_at が無い）
- [x] **テスト用 CI の追加（2026-12-14）**: PR と `main` への push で lint・型チェック・ユニットテストを実行する `test` ジョブと，ランナー上でローカル Supabase を起動して RLS テストを実行する `db-test` ジョブを GitHub Actions（`ci.yml`）に追加した．`npm run typecheck`・`test:unit`・`test:db` を新設．これで Dependabot PR の「CI 緑」がテスト結果も保証するようになる
  - 失敗パターン: 初版は「テストは全てモックで DB 不要」として 1 ジョブにしたが，`supabase/tests/` の RLS テストが実 DB に接続しており CI で `ECONNREFUSED` になった → RLS はマルチテナントの防御線なので CI から外さず，ローカル Supabase を起動する別ジョブにした（Supabase CLI は devcontainer と同じ版に固定）
  - 設計判断: public リポジトリのため，`pull_request`（`pull_request_target` ではなく）・シークレット参照なし・読み取り権限のみとし，この前提を `ci.test.ts` で回帰検査する．ロックファイルが npm 11 製なので CI でも npm 11 を入れてから `npm ci` する．`next-env.d.ts` は gitignore 対象なので `next typegen` で生成してから `tsc`
  - 後段: GitHub 上での初回実行の確認．必須チェック（ブランチ保護）への登録は人間の判断．手元の `npm run test` が `.claude/worktrees/` 配下のテストを拾う問題は `test:unit` / `test:db` で回避した（`npm run test` 自体は未対応）
- [x] **seed.sql の自動書き出しで検証データ・実データが公開されないようにする（Issue #180）（2026-12-15）**: pre-push フックの `seed.sql` 自動コミットに，`verify-` データの書き出し除外と AI（`claude -p`・haiku）による差分判定を加えた．判定 NG なら push を止め，判定できないときはコミットせずに push だけ通す．混入していた検証データ 2 行を除き，所有者本人の名前に見える選手名を架空の名前に差し替えた（手元 DB も同様に変更）
  - 動機: リポジトリを public にしたため，手元 DB の内容が push でそのまま公開される．検証データの混入は 2 回目で，後始末の漏れで再発する構造だった
  - 設計判断: フックの廃止や警告だけにする案もあったが，ユーザーの希望で AI 判定にした．AI は実名と架空の名前を見分けられないため，確実に止めたい `verify-`・メールアドレス・巨大差分は AI の前に機械的に弾く（差分に紛れ込んだ指示文で判定を覆されないため）．サブスクリプションの認証で動くよう `--bare` ではなく `--safe-mode`＋`--tools ""` で起動し，一時ディレクトリから呼んでプロジェクトのフック・CLAUDE.md を読ませない
  - 後段: 既存環境は `bash scripts/setup-hooks.sh` の再実行でフックを更新する（マージ後に人間が実施）．`dump-seed.sh` の除外 SQL は本物の DB で未検証（テストは偽 docker）．過去の seed.sql の内容は git の履歴に残る
- [x] **前回の並行対応で見つかった別件 4 件をワークツリーで並行対応（Issue #173〜#176）（2026-12-15）**: #173（削除済みの選手が対戦履歴で「不明」になっていた．`GET /api/players` に `include_deleted=1` を足し履歴系の画面だけで使う．「(削除済み)」を半角に統一し統計にも表示，「N人参加」に休みを含める）・#174（`/api/members/[id]` の PATCH・DELETE が 0 件でも success だったのを 404 に．画面の失敗表示と 390px の「削除」の折り返し）・#175（区分の並べ替え API で UUID の形でない ID を 400 に）・#176（Tailwind v4 で色の指定が無い線が currentColor で黒くなっていた．`globals.css` の base レイヤーで既定を gray-200 に）
  - 設計判断（#176）: 画面ごとに `border-gray-200` を足すのではなく，移行ガイドの互換の書き方で既定色を戻した．明示色のユーティリティは utilities レイヤーなので優先される
  - 失敗パターン: Playwright が 1.66.0 に上がった後ブラウザを入れ直していなかったため verifier がブラウザを起動できなかった（chromium-1259 が無い）．`npx playwright install --with-deps chromium` で解消．Chromium は計算後の色を `lab()` で返すので，色の判定は canvas で sRGB に変換する
  - 後段: 統計の `StatPlayerName` と一覧の `PlayerName` の削除済み表示の共通化，404 応答の共通ヘルパー化（members・players・matches・grade-options に同じ形が重複）は整理の候補
- [x] **プライバシーポリシーを追加（`/privacy` と `PRIVACY.md`）（2026-12-15）**: 外部サービスをプロジェクト用 Gmail へ移す作業で，Google の OAuth 同意画面（ブランディング）の保存にプライバシーポリシーのリンクが必須だったため追加した．`/privacy` は未ログインで開ける公開ページ（完全一致）で，ログイン画面からリンクする．
  - 設計判断: 本番はリリースタグでしか更新されず初回リリース `v1.0.0` が保留中のため，Google にはリポジトリの `PRIVACY.md`（GitHub の URL，承認済みドメインに `github.com`）を先に登録した（PR #186）．リリース後に `/privacy` へ差し替え，`github.com` を外す．
  - 記載は実装に合わせた: 選手の削除はソフトデリートで名前が残る旨，招待相手のメール・ゲストの所属会名・休みの記録・変更ログの前後内容も取得情報に含める．Cookie はログイン維持のみ，アクセス解析・広告なし．
  - 後段: 外部サービス（Google Cloud・Supabase・Vercel）のプロジェクト用 Gmail への移行と，個人アカウント側の切り離し．SPEC_01 の `audit_logs`「24 時間で削除する想定」は自動削除が未実装で実装と食い違う（保存期間はポリシーに書いていない）．
- [x] **GitHub Actions の Supabase CLI の版を固定（2026-12-15）**: マイグレーション・Supabase の設定・本番リリースの 3 ワークフローが `setup-cli` の `version: latest` で，CLI の更新により `config.toml` の `[inbucket]` が受け付けられなくなり `supabase db push` が失敗していた（Supabase のアクセストークンをプロジェクト用 Gmail のものに差し替えた後の staging 手動実行で発覚．トークン自体は `supabase link` が通り問題なし）．開発環境・CI と同じ 2.117.0 に固定し，`ci.test.ts` で全ワークフローの版の一致を検査する．
  - 設計判断: `config.toml` を新しい CLI の書き方（`local_smtp`）に直す案もあったが，開発環境の CLI（2.117.0）と食い違うため，版をそろえる方を選んだ．CLI を上げるときは devcontainer と 4 ワークフローを同時に上げる．
  - 補足: 外部サービスの移行で，Google Cloud（同意画面の連絡先）と Supabase（本番・staging を新しい Organization へ移し，アクセストークンを差し替え）は済んだ．作業中に本番・staging の Supabase が無料プランの一時停止で止まっていたため Restore した．
- [x] **ホスティングを Vercel から Netlify に移す（コード・ワークフロー・ドキュメント側）（2026-12-16）**: デプロイを GitHub Actions + Netlify CLI（版は固定）に置き換えた．`main` への push で staging（`staging--karuta-matcher.netlify.app`），リリースタグで本番（`karuta-matcher.netlify.app`）．staging の保護はアプリ側の Basic 認証（`proxy.ts`）と自動検証用の通り抜けヘッダー `x-staging-bypass` で行う．`/api/health` は `APP_COMMIT_SHA`/`APP_ENV` を返す．外部サービスの切り替えは ENV_03「Vercel からの切り替え手順」に従って人間が行う（未実施）．
  - 動機: 外部サービスをプロジェクト用 Gmail に移す中で，Vercel は電話番号 1 つにアカウント 1 つで，個人用 Vercel を残したまま KarutaMatcher 用アカウントを作れなかった（途中まで作ったアカウントも削除できず，サポート窓口は registration@vercel.com）．利用者がまだいないので本番 URL の変更も許容できた．Netlify は無料プランでも商用利用可．
  - 設計判断: Netlify の Visitor access（チームログイン）には自動ツール向けの通り抜けが無く，合言葉保護は有料のため，staging の保護をアプリ側で自作した．保護は 2 変数のどちらか一方でも設定されていれば有効（片方が消えても外れない）で，本番には変数を置かないことで無効にする（`APP_ENV` で切り替えると staging を本番扱いしたとき保護が外れるため不採用）．デプロイは GitHub 連携を使わず Actions から行い，Netlify アカウントを個人の GitHub と結び付けない．
  - 失敗パターン: Netlify CLI の `--prod` だけではビルドに dev コンテキストの環境変数が使われる（`--context production` が必須）．Netlify CLI のログイン情報は Dev Container のキーチェーン（メモリ上）にあり，セッションの再起動で消える．
  - 後段: 切り替え手順の実施（Netlify の本番環境変数・Visitor access を Public・GitHub シークレット・Supabase と Google の URL・`supabase-config` の実行・リリースタグ・Vercel の削除）．PR ごとのビルド確認が無くなったので CI に `next build` を足すか検討．`release.yml` 等の checkout に `persist-credentials: false` を揃えるか検討．`vitest.config.ts` の除外に `.claude/**` を足すか検討．

**次にやること**:

- かるた会に導入・フィードバック収集
- フェーズ 2（ステップ 8〜9）: 団体戦対応・出欠管理
- フェーズ 3（ステップ 10〜12）: モノレポ移行 → 個人アプリ基盤・機能
- 詳細は docs/03_PLAN/PLAN_03_開発ステップ.md を参照
