# 検証プロファイル (Verify Profile)

本ファイルは KarutaMatcher の検証プロファイルである．verifier エージェント（`.claude/agents/verifier.md`）はプロジェクト固有の知識を持たず，**このファイルだけ**を頼りに検証する（`/verify`・`/implement` の Phase 1b）．
雛形は `.claude/skills/verify/profile-template.md`．本ファイルはプロジェクト所有であり `/sync-template` で上書きされない．検証中に「ここに書いていなかったせいで verifier が間違えた」ことが起きたら，その場で追記する．

## 種別・検証手段 (Target & Method)

Web アプリケーション（Next.js App Router）．ヘッドレスブラウザ（Playwright ＋ Chromium）で対象環境を操作する．API の確認はブラウザのリクエスト機能（`page.request`．ログイン cookie が乗る）で行う．
ヘルパーとランナーは `scripts/browser-verify/`（`guard.mjs`・`verify-run.mjs`・`session.mjs`・`run.mjs`・`cleanup.mjs`・`smoke-helpers.mjs`）．
対象環境は環境変数 `VERIFY_ENV` で切り替える（`local`（既定）= ローカルの開発サーバー，`staging` = `main` の Netlify staging デプロイ）．

## 仕様の参照先 (Where to Find Expected Behavior)

期待される挙動は次の順で確認する（「実装がそうなっているから正しい」とはしない）．

- 機能仕様・画面構成・データ設計: `docs/04_SPEC/SPEC_01_アーキテクチャ設計.md`．認可（ロールごとに何ができるか）: `docs/04_SPEC/SPEC_02_セキュリティ・アクセス設計.md`
- 画面の文言・ラベル・ボタン名: 対象画面のコンポーネント（`src/app/(dashboard)/...`・`src/features/<機能>/components/`）．エラーメッセージは `src/constants/messages.ts`
- API の入力検証・ステータスコード: `src/app/api/<リソース>/route.ts`．入力の上限値（選手名 8 文字等）は `src/constants/` の定数で確認し，推測で境界値を書かない
- 認証・リダイレクト: Next.js のミドルウェアは `src/middleware.ts` ではなく **`src/proxy.ts`**．未ログインで保護ページを開くと `/login?redirectTo=<元のパス>` へ送られる

## 検証対象の環境 (Target Environments)

| 環境 | `VERIFY_ENV` | アプリ | Supabase | いつ使うか |
| --- | --- | --- | --- | --- |
| ローカル（既定） | `local` | `http://localhost:3000`（開発サーバー） | `http://127.0.0.1:54321`（ローカル Supabase） | L1．`/implement` の Phase 1b・引数なしの `/verify` |
| staging（許可） | `staging` | `https://staging--karuta-matcher.netlify.app`（`main` の Netlify staging デプロイ．アプリ側の Basic 認証つき） | `iyqxjjopmjjnbgpsuiby.supabase.co` | L3．`/verify staging`（`main` マージ後・リリースタグ前） |

- **staging を許可する根拠**: 本番とは別の Supabase プロジェクト（本番データに触れない）・アプリ側の Basic 認証つき（`src/proxy.ts`．検証は通り抜けのヘッダーで通る）・実ユーザーがいない・メール送信や課金等の外部副作用がない．検証データが残っても実害がないため，書き込み（選手・かるた会・対戦の作成）も許可する
- **接続を禁止する環境（拒否リスト）**: 本番（`karuta-matcher.netlify.app`・移行前の `karuta-matcher.vercel.app`・Supabase `fbgoamakfiijmcjhozzu`．MCP 経由を含む）．`VERIFY_ENV` に何を指定してもアクセスしない
- 手元から `netlify deploy` で作った下書きデプロイ（`<ID>--karuta-matcher.netlify.app`）も対象外（許可リストは `staging--karuta-matcher.netlify.app` のみ）

※ ガードは `scripts/browser-verify/guard.mjs` の `assertAllowed`．拒否リストを先に評価し，次に `VERIFY_ENV` ごとの許可リストで判定する．ランナー起動時とヘルパー読み込み時の両方で走るため，許可されていない接続先はシナリオが始まる前に終了コード 2 で止まる．

### staging 固有の事情 (Staging Specifics)

- **資格情報**: `.env.verify.staging`（gitignore 済み．人間が用意する．雛形 `.env.verify.staging.example`）から読む．無ければ**検証不能**とし，作り方（`docs/02_ENV/ENV_02_環境構築手順.md`「staging 検証用の環境変数」）を人間に案内する
- **staging の保護**: staging はアプリ側の Basic 認証（`src/proxy.ts`）で守られている．ランナーの素の `fetch`（到達確認・デプロイ待ち）と Playwright（ヘルパー）は，`.env.verify.staging` の `STAGING_BYPASS_SECRET` をヘッダー `x-staging-bypass` に入れて全リクエストに付ける（`scripts/browser-verify/guard.mjs` の `bypassHeaders`）．シークレットが無い・誤っていると `/api/health` を含む全ルートが **401** になる．到達判定は `GET /api/health` が JSON を返すかで行う
- **接続失敗の切り分け**: ランナーが「対象 URL に接続できません」「staging への反映を N 分待ちましたが完了しませんでした」で止まったら，まず直前の `⚠` 行（`/api/health` の失敗理由）を読む．`/api/health が 401` なら通り抜けのシークレット不備（Netlify 側の `STAGING_BYPASS_SECRET` と違う），`ENOTFOUND` なら URL・ネットワーク．デプロイ側の問題かは `x-staging-bypass` を付けた素の `fetch` で `/api/health` の `commit` を直接見れば 1 分で判る．デプロイ自体は Actions「Deploy Staging」で確認する
- **固定データは無い**: staging にはシードも `dev_autojoin` トリガーも無いが，`TEST_ORG_ID` はローカルと同じく実行ごとに作る専用のかるた会なので，違いを意識しなくてよい
- **デプロイ待ち**: ランナーは `GET /api/health` の `commit` が `origin/main` と一致するまで（マイグレーションを含む場合は Actions「Supabase Migration」の success まで）最大 15 分待つ．待ちたくない場合のみ `--no-wait-deploy` を付ける．タイムアウトは終了コード 2（検証不能）．反映済みなら数秒で「反映を確認しました」になる．**未反映のコミットを実際に待つ経路と，マイグレーションを含むデプロイの Actions 待ちは 2026-09-19 時点で未観測**（初回実走時は `main` が反映済みだった）．次にその経路を通ったら所要時間をここに記録する
- **所要時間の目安**: スモークスイート全体で約 3 分半（01-auth 12 秒・02 30 秒・03 45〜50 秒・04 40 秒・05 90 秒．06-attendance・07-collab・08-team-match は staging 未計測（2026-12-21 にローカルで 01〜06 全体が約 60 秒））．実行用のかるた会の用意と後始末は staging では未計測
- **検証データ**: staging に残っても実害はないが，ランナーがその実行のデータを物理削除する（「テストデータの規約」の後始末）．削除できなかったものは報告の「後始末」に必ず書く（共有環境のため）．**ランナーを介さずシナリオを直接実行したときは，表示された `cleanup.mjs` のコマンドで必ず自分で消し**，`VERIFY_ENV=staging node scripts/browser-verify/cleanup.mjs` の一覧に自分の実行 ID が無いことを確認してから報告する
- **同時実行**: 実行ごとにかるた会と検証用ユーザーが分かれるため，複数の検証（別セッション等）を同時に走らせてもよい
- **0 件表示**: 実行用のかるた会には最初から選手が 6 名いるため，**選手 0 名の「0 件表示」の分岐は `TEST_ORG_ID` では通らない**（対戦は最初 0 件）．確かめるときは `createVerifyOrg()` で空のかるた会を作る
- **何を確認するか**: staging では「変更箇所 × staging でしか確認できないこと」に絞る（絞り込みルールは `.claude/skills/verify/SKILL.md` の「staging 検証（L3）」）．ブリーフに項目が列挙されていればそれだけを確認し，「スモークスイート全体」と指示された場合のみ `--all` で全件流す．`supabase/config.toml` の Auth 設定はどちらの環境でも検証できないので「人間が確認すべき残り項目」に回す

## 実行コマンド (Run Command)

- 使い捨てシナリオの置き場所: `.browser-verify/<概要（kebab-case）>/scenario.mjs`（`.gitignore` 済み）．切り分け用の追加シナリオは同じディレクトリに `scenario-<用途>.mjs` として置いてよい
- コミット済みのスモークスイート: `scripts/browser-verify/smoke/`（`01-auth` 認証・リダイレクト / `02-organizations` かるた会ハブ（かるた会は作れないこと・所属 0 件の案内を含む） / `03-players` 選手管理 / `04-matches-history` 対戦決定・履歴 / `05-screens-roles` 各画面とロール / `06-attendance` 出欠 / `07-collab` 共同編集 / `08-team-match` 団体戦）．**編集・追加は `/implement` 経由で行い，検証中には書き換えない**
  - スモークは CI の `smoke` ジョブでも PR ごとに流れる（`docs/02_ENV/ENV_04_開発コマンド.md`「CI」）．verifier は今回の変更に固有の確認に集中し，再発しうる不具合を見つけたら「スモークに移す候補」として報告に書く（分担は `.claude/rules/testing.md`「確認の役割分担」）
  - 各シナリオは単独でも流せる．05 の対戦履歴のチェックは，対戦が 1 件も無ければ `verify-p`・`verify-q` の選手と今日の対戦を API で作ってから確かめる（実行用のかるた会には最初は対戦が無いため．後始末はランナーが行う）
  - ロールで出し分ける導線が「見えない」ことを確かめるチェックは，一覧の描画とロールの反映（`smoke-helpers.mjs` の `waitRoleApplied`．全ロールに出るナビ「対戦履歴」が見えるまで待つ）を待ってから数え，同じ手順で master には見えることも確かめる（描画前に数えると 0 件で確かめないまま通るため．Issue #248）．新しく否定のチェックを書くときも同じ形にする
- 実行コマンド:

  | やること | コマンド |
  | --- | --- |
  | ローカルでシナリオを 1 件 | `node scripts/browser-verify/run.mjs <シナリオのパス>` |
  | ローカルでスモークスイート全体 | `node scripts/browser-verify/run.mjs --all scripts/browser-verify/smoke` |
  | staging でスモークを 1 件 | `VERIFY_ENV=staging node scripts/browser-verify/run.mjs scripts/browser-verify/smoke/01-auth.mjs` |
  | staging でスモークスイート全体 | `VERIFY_ENV=staging node scripts/browser-verify/run.mjs --all scripts/browser-verify/smoke` |
  | 残っている検証データの一覧（何も消さない） | `[VERIFY_ENV=staging] node scripts/browser-verify/cleanup.mjs` |
  | 指定した実行のデータだけを消す | `[VERIFY_ENV=staging] node scripts/browser-verify/cleanup.mjs <実行 ID>` |
  | 接続せず設定だけ確認 | `[VERIFY_ENV=staging] node scripts/browser-verify/run.mjs --dry-run <パス>` |

- 出欠のスモーク `06-attendance`（Issue #276）は，調整さんから取り込み済みの状態のダミーの出欠表（`verify-出欠表`）を service role で DB に直接作り，取り込み日時（`fetched_at`）を未来にして対戦決定画面の自動の取り込みを止める．**調整さんの実ページにはアクセスしない**（「最新を取り込む」「調整さんで開く」は押さない）．回答者・選手は `verify-a`〜`verify-d`・`verify-n` のダミー名だけを使う．出欠表の一覧・詳細（○△× の表・警告 2 種類）・対戦決定の時間帯選択（○ だけを参加者に選び △ は印だけ．印は「一覧から選ぶ」のパネルで見る）・ペアが消える時間帯を選んだときの確認（キャンセルと変更）・「選手として登録」から戻ったときの照合を確かめる．`smoke/` のスイート全体（`--all`）に含まれる
- 共同編集のスモーク `07-collab`（Issue #320）は，master と editor のブラウザを同時に開き，参加者の選択・決めた組み合わせ・ペアの解除が相手の画面に反映されることと，在席表示が画面の移動・ブラウザを閉じる操作で消えることを確かめる．下書きは会ごとに 1 行で，`TEST_ORG_ID` の下書きには前のシナリオの内容が残っているため，`createVerifyOrg('共同編集')` で別のかるた会を毎回作って使う（後始末で下書きごと消える）．対戦決定の画面に依存する操作は，シナリオ内の関数と `smoke-helpers.mjs`（参加者の追加 `addParticipants`・`waitParticipants`．04・06 と共通）にまとめてある
- 団体戦のスモーク `08-team-match`（Issue #401）は，対戦決定で 3 組のうち 2 組を団体戦にまとめて保存し，対戦履歴の表示・編集画面でのチーム名の変更とペアの出し入れ（再読み込み後も残ること）・viewer に「編集」が出ないこと・解除すると 3 組とも個人の対戦として残ることを確かめる．組数と試合番号を固定するため，07 と同じく `createVerifyOrg('団体戦')` の専用のかるた会を使う．団体戦と個人戦のどちらに入っているかは，クラス名や表の構造ではなく，画面の文字の並び（チーム名 → 組 → 「個人戦」→ 組）から読み取る
- ディレクトリを指定すると配下の `*.mjs` を名前順に実行し，最後にファイルごとの PASS / FAIL / ERROR と合計を出す（`--all` はディレクトリ指定と同義で，付けなくても一括実行される）
- 集計の `ERROR` は**結果不明**（`result.json` が無い・判定に失敗が無いのに異常終了）を意味する．ログイン等の初期化で落ちた場合はここに出るので，PASS 0 / FAIL 0 を「成功」と読み替えない
- 出力先: 使い捨てシナリオ 1 件は `.browser-verify/<概要>/run-<日時>-<乱数>/`，スモークスイートは `.browser-verify/smoke/<シナリオ名>/run-<日時>-<乱数>/`（リポジトリ内には書かない）．ディレクトリを指定した一括実行では，使い捨てシナリオでも `.browser-verify/<概要>/<シナリオ名>/run-<日時>-<乱数>/` とシナリオごとに分かれる．実行ごとに別ディレクトリへ出力され，前回の証拠は上書きされない
- 出力されるもの: `result.json`（`env`・`baseUrl`・判定の一覧・`problems`）・`NN-pass.png` / `NN-fail.png`（チェックごとの全画面スクリーンショット）・`dev-server.log`（ランナーが dev サーバーを起動した場合のみ．`--all` では最初のシナリオの出力先に置かれる）
- ランナーの動き:
  - `local`: `.env.local` を読む → ローカル Supabase の稼働を確認 → dev サーバーが無ければ起動（自分で起動したものだけ終了時に停止）→ 実行用のかるた会を用意 → シナリオ実行
  - `staging`: `.env.verify.staging` を読む → `main` の反映を待つ（上記「デプロイ待ち」）→ 対象 URL の到達性を確認 → 実行用のかるた会を用意 → シナリオ実行
  - どちらも最初に実行 ID を表示し，最後に **成否に関わらずその実行のデータだけを物理削除**して削除件数を表示する．終了コードは FAIL があれば 1，前提不備は 2
  - Ctrl-C（SIGINT）・SIGTERM・SIGHUP で中断したときも，実行中のシナリオを止めて後始末をしてから終わる（終了コード 130・143・129．後始末中にもう一度 Ctrl-C すると後始末をあきらめる．準備中（dev サーバーの起動待ち・staging の反映待ち）なら，まだデータが無いので，起動した dev サーバーを止めてすぐに終わる）．強制終了（SIGKILL・コンテナの停止等）では残るので，`cleanup.mjs` で消す
  - **ランナーを介さずシナリオを直接実行した場合**（`node <シナリオ> <出力先>`．dev サーバーは起動しない）は，その場で新しい実行用のかるた会を作る．**後始末はしない**（他のデータも消さない）．残るのはその実行のかるた会と検証用ユーザーで，消すコマンドが最初に stderr に出る．`VERIFY_RUN_ID=<表示された実行 ID>` を付けて再実行すると同じかるた会を使い回せる．通常はランナーを使う

## 前提条件と確認方法 (Preconditions)

| 前提条件 | 確認方法 | 満たされない場合 |
| --- | --- | --- |
| 依存がインストール済み | `ls node_modules/playwright` | 検証不能（`npm install` を人間に案内） |
| 検証用 Chromium が導入済み | `ls ~/.cache/ms-playwright` に `chromium_headless_shell-*` がある | 検証不能（`npx playwright install --with-deps chromium` を人間に案内） |
| ローカル Supabase が起動している（`local` のみ） | `supabase status`（`Stopped services: [supabase_imgproxy_* supabase_pooler_*]` は常時出る正常な表示．API・DB が起動していればよい） | `supabase start` を実行してよい（起動に 1 分前後かかる） |
| `.env.local` がある（`local` のみ） | `ls .env.local` | 検証不能（値は人間しか知らない．`docs/02_ENV/ENV_02_環境構築手順.md`） |
| `.env.verify.staging` がある（`staging` のみ） | `ls .env.verify.staging` | 検証不能（値は人間しか知らない．`docs/02_ENV/ENV_02_環境構築手順.md`「staging 検証用の環境変数」を案内する） |
| `gh` が認証済み（`staging` のみ） | `gh auth status` | マイグレーション適用の確認ができない．`--no-wait-deploy` で進めるか，人間に Actions の確認を依頼する |
| マイグレーションがローカル DB に適用済み | 今回の変更に `supabase/migrations/` の追加・変更が無ければ満たされているとみなしてよい．ある場合は，ブリーフに「適用済み」と書かれていない限り未適用とみなす | 検証不能（適用は人間に依頼する．手元 DB を今のワークツリーの状態に作り直す `npm run db:sync` を案内する．`supabase db reset`・`npm run db:sync` は禁止操作） |

※ 開発サーバーの起動・停止はランナーが行う．verifier は手作業で起動しない．ランナーが「ローカル Supabase が起動していません」と言った場合のみ `supabase start` を実行して再実行する．
※ 例外: ワークツリー（`.claude/worktrees/` 配下）で検証するときは，ランナーが起動する 3000 番を元の作業ディレクトリと取り合うため，verifier がワークツリーで空いているポート（3001〜3005．`docs/02_ENV/ENV_04_開発コマンド.md`「ワークツリーでの開発サーバー」）の開発サーバーを先に起動し，`VERIFY_BASE_URL=http://localhost:<ポート>` を付けてランナーを実行する．起動した開発サーバーは検証後に verifier が止める．

## 認証方法・ロール (Auth & Roles)

- 認証は Google OAuth のみで，ヘッドレスブラウザでは通せない．ヘルパー `launchLoggedIn({ role, viewport })` が，対象環境の Supabase の Admin API でこの実行の検証用ユーザー（`browser-verify-<role>@run-<実行 ID>.example.test`）を作り，magiclink の OTP を検証して得たセッションを cookie に注入したブラウザを返す（本番コードは無変更）
- `role`: `'master'`（既定）/ `'editor'` / `'viewer'` / `null`（未ログイン）．`TEST_ORG_ID` のかるた会に指定ロールで所属する．ロールごとに別ユーザーなので，権限の確認はロールごとにセッションを分ける（`admin` ロールは用意していない）
- 検証用ユーザーは実行ごとに分かれ，後始末で消える（共有すると，同時に走る実行どうしでログイン用のトークンを無効にし合い，相手のかるた会が所属の一覧に混ざるため）．画面に出る名前（メールアドレスの @ より前）は `browser-verify-<role>` で変わらない
- `TEST_ORG_ID` は**この実行専用のかるた会**（`verify-run-<実行 ID>`）で，ローカルでも staging でも実行ごとに変わる．最初から入っているのは区分テンプレート（社会人〜小学生）と選手 6 名（`verify-あ`〜`verify-か`．A〜F 級）だけで，対戦・下書き・出欠表は無い．**値をシナリオに直接書かず必ず `TEST_ORG_ID` を使う**
- `viewport`: `VIEWPORTS.desktop`（1280x800，既定）/ `VIEWPORTS.mobile`（390x844）
- 認証情報の扱い: 検証用ユーザーは `local` ではローカル Supabase，`staging` では staging Supabase にのみ作られる（どちらも実ユーザーとは別）．本番の資格情報は使わない．Google ログインを通る実経路は検証できないため「人間が確認すべき残り項目」に回す
- サーバー生成の magiclink で `/auth/callback` を通すことはできない（implicit フローで `#access_token` が返り，`exchangeCodeForSession` が待つ `?code=` が付かない）．コールバックは「code 無し・無効な code で `/login?error=auth` に戻る」ことだけ確認できる（`smoke/01-auth.mjs`）

## テストデータの規約 (Test Data Rules)

- 命名: 検証で作るデータ（選手・かるた会等）の名前は必ず `verify-` で始める（選手名は 8 文字以内なので `verify-1` のように収める）
- 選手・対戦・出欠表は `TEST_ORG_ID` のかるた会に作る．後始末は名前ではなく**会**で見分けるため，シードのテストかるた会等，ほかの会に作ったものは消えない
- かるた会は画面・API からは作れない（作成は運営だけ．`POST /api/organizations` は常に 403）．別のかるた会が要るときは，ヘルパーの `createVerifyOrg('<ラベル>')` で作る（`verify-run-<実行 ID>-<ラベル>` という名前の空の会ができ，その id が返る）．**`adminClient()` で `organizations` に直接入れない**（実行 ID が名前に入らず，ランナーの後始末で消えない．作ってしまったら `cleanup.mjs <かるた会の id>` で消す）
- 後始末: ランナーがシナリオ終了後に，**その実行のかるた会**（`TEST_ORG_ID` と `createVerifyOrg` で作った会）を従属レコード（選手・対戦・団体戦・休み・下書き・出欠表・区分テンプレート・変更履歴等）ごと，**その実行の検証用ユーザー**とあわせて，**成否に関わらず物理削除**する．画面からの削除はソフトデリートで行が残るため，シナリオ内で削除して済ませない
- 残りの確認と削除: `node scripts/browser-verify/cleanup.mjs` が残っている検証データを実行 ID・開始からの時間とともに一覧する（消さない）．**一覧には他のセッションが実行中のものも出る**ので，自分の実行 ID だけを引数に渡して消す．なお，残っていても `scripts/dump-seed.sh` は `verify-` のデータを `supabase/seed.sql` に書き出さない（Issue #180）
- **同時実行**: 同じ DB に対して複数の検証を同時に流してよい．テストかるた会の画面を誰かが使っていてもよい（どのシナリオもテストかるた会を使わない）
  - 例外: この方式（Issue #333・#334）より前のブランチのランナーは，後始末で `verify-` のデータを**他の実行のものも含めてすべて消す**．そのブランチのワークツリーでは，`main` を取り込むまで，他の検証と同時にランナーを流さない（`pgrep -af browser-verify` で確かめる）
- 触ってはいけないデータ: シードデータ（テストかるた会の既存選手・対戦・下書き・区分テンプレート）・他の実行のかるた会（`verify-run-<自分以外の実行 ID>`）は編集・削除しない
- 削除できなかったデータ（ランナーが `⚠` を出した場合）は，報告の「後始末」に明記する
- 以前の方式の検証用ユーザー `browser-verify-<role>@example.test`（実行 ID の付かないもの）がローカル DB に残っていることがある（今は使わない．`cleanup.mjs` の一覧には出ない．後始末漏れとして報告しなくてよい）

## 待ち方・操作の癖 (Waiting & Selectors)

- 画面遷移は `router.push`（クライアント遷移）のため `networkidle` では待てない．遷移は `page.waitForURL(...)`，描画は目的の要素の `waitFor()`，一覧は「読み込み中...」が消えるのを待つ（`page.getByText('読み込み中').waitFor({ state: 'hidden' })`）．`waitForTimeout` の固定待ちは最後の手段
- セレクタは `getByRole` / `getByLabel` / `getByText` で指定する．推測で書かず，対象コンポーネントのソースでラベル・文言を確認してから書く
- 入力エラーをメッセージではなく**送信ボタンの `disabled`** で表現している画面がある（選手の登録・編集）．対象画面の実装を見て検証方法を選ぶ（`await button.isDisabled()` を assert する）
- API を直接叩くときは `x-org-id` ヘッダ（`TEST_ORG_ID`）を自分で付ける．無いと 401 になる
- 未ログインのリダイレクト先は `/login?redirectTo=<元のパス>`（クエリ付き）．`waitForURL(/\/login$/)` は一致しないので `waitForURL('**/login**')` か `new URL(page.url()).pathname === '/login'` で判定する
- 初回アクセス時は dev サーバーのコンパイルで数秒かかる．タイムアウトは 15〜30 秒を目安にする（スモークスイートは `smoke-helpers.mjs` の `TIMEOUT` = 30 秒で統一している）．**staging では 30 秒側を採る**: 初回の `page.goto('/login')` は 5〜6 秒（Vercel 時代の実測．コールドスタートを含む．Netlify 移行後は未計測），ログイン済みの画面遷移も 5〜6 秒かかるものがあり，15 秒では足りない場面がある

## 既知のノイズ (Known Noise)

- 意図したエラー応答（バリデーションの 400，権限の 403 等）は `problems` に載るが正常
- Next.js のロゴ（画面左下の「N」ボタン）は dev ツールであり，スクリーンショットに写っていても崩れではない
- `staging` では上の dev ツールは表示されない（本番ビルドのため．2026-09-18 の初回実走で確認済み）．（Netlify へ移行後の初回実走（2026-12-16）では，スモークスイート全体が約 3 分（184 秒）．01-auth 約 8 秒・02 約 21 秒・03 約 31 秒・04 約 16 秒・05 約 70 秒．反映済みのため待ち時間なし）
- `staging` のランナー起動時に stderr へ `fatal: No names found, cannot describe anything.` が出るのは，リリースタグ未作成で `git describe --tags` が失敗しているだけ（マイグレーション判定はデプロイ済みコミットとの差分で行われるため動作に影響なし）．2026-12-16 に `v1.0.0` を作成したので以後は出ない
- `staging` の `problems` に載る意図したエラーは，スモークには無い（02-organizations の `POST /api/organizations` の 403 は `page.request` で確かめるため `problems` に載らない）．4xx/5xx が出たら不具合として扱う

## 禁止操作 (Prohibited Operations)

- `supabase db reset`・`npm run db:sync`（人間のローカルデータ・ログイン状態が消える．ローカル DB は全ワークツリーで共有のため，他の作業にも影響する）
- マイグレーションの適用（`supabase db push` / `supabase migration up` 等．適用は人間に依頼する）
- Supabase MCP 経由のリモート操作（`execute_sql`・`apply_migration` 等）・Netlify CLI によるデプロイ等のリモート操作
- `supabase/seed.sql`・`supabase/seeds/` の編集
- 自分が起動していないプロセスの停止（人間が起動済みの dev サーバーには触らない．`pkill` 等のパターン指定の停止は禁止）
- `.browser-verify/` 以外へのファイル書き込み（`scripts/browser-verify/` のヘルパー・スモークスイートも検証中は書き換えない．修正が必要なら報告し `/implement` に回す）
- 本番環境（`karuta-matcher.netlify.app`・Supabase `fbgoamakfiijmcjhozzu`）への接続（`VERIFY_ENV` に何を指定しても禁止）
- `.env.verify.staging` の内容を報告・ログに書き出すこと（staging の通り抜けシークレット・service role key が含まれる）

## シナリオのテンプレート (Scenario Template)

`.browser-verify/<概要>/scenario.mjs` に置く（コミット済みのスモークスイートは `scripts/browser-verify/smoke/` にあり，共通の下ごしらえ（`createSuite`・`open`・`openViaNav`・`orgUrl`・`apiHeaders`・`TIMEOUT`．対戦決定の参加者は `addParticipants`・`waitParticipants`）を `scripts/browser-verify/smoke-helpers.mjs` から import している．書き方の実例として読むとよい）．そのまま動く例:

```js
import {
  BASE_URL, TEST_ORG_ID, VIEWPORTS, assert, createReporter, launchLoggedIn,
} from '../../scripts/browser-verify/session.mjs';

const { check, finish } = createReporter(process.argv[2]);
const allProblems = [];

// ロール・画面幅ごとにブラウザを分ける．途中で落ちてもブラウザを残さないよう try/finally で閉じる
async function withBrowser(options, fn) {
  const session = await launchLoggedIn(options);
  try {
    await fn(session.page);
  } finally {
    allProblems.push(...session.problems);
    await session.browser.close();
  }
}

await withBrowser({ role: 'master' }, async (page) => {
  await check('かるた会一覧の「入る」でかるた会の画面へ入れる', page, async () => {
    await page.goto(`${BASE_URL}/organizations`);
    await page.getByRole('button', { name: '入る' }).first().click();
    await page.waitForURL(/\/o\/[0-9a-f-]{36}\/matches$/, { timeout: 30_000 });
  });
});

await withBrowser({ role: 'viewer', viewport: VIEWPORTS.mobile }, async (page) => {
  await check('viewer は API で選手を登録できない（403）', null, async () => {
    const res = await page.request.post(`${BASE_URL}/api/players`, {
      headers: { 'x-org-id': TEST_ORG_ID },
      data: { name: 'verify-x', nameKana: 'ベリファイ' },
    });
    assert(res.status() === 403, `status=${res.status()}`);
  });
  await check('モバイル幅で横方向にはみ出さない', page, async () => {
    await page.goto(`${BASE_URL}/o/${TEST_ORG_ID}/players`);
    await page.getByText('読み込み中').waitFor({ state: 'hidden' });
    const { scrollWidth, clientWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    assert(scrollWidth <= clientWidth, `scrollWidth=${scrollWidth} > clientWidth=${clientWidth}`);
  });
});

await finish(allProblems);
```

ヘルパー（`scripts/browser-verify/session.mjs`）:

- `launchLoggedIn({ role, viewport, orgId })` → `{ browser, context, page, problems }`．`orgId` は所属させるかるた会（既定は `TEST_ORG_ID`．シナリオ専用の会を `createVerifyOrg()` で作ったときに渡す）．`problems` にはコンソールエラー・ページ例外・HTTP 4xx/5xx が随時積まれる（FAIL とは同一視せず，原因を読んで判定する）
- `createReporter(outDir)` → `{ check, screenshot, finish }`
  - `check(名前, page, fn)`: `fn` が例外を投げたら FAIL．成否どちらでもスクリーンショットを残し，次のチェックへ進む．名前は「何がどうなるべきか」を書く．画面を伴わないチェック（API のみ）は `page` に `null` を渡す（スクリーンショットを省略）
  - `finish(problems)`: `result.json` を書き，FAIL があれば終了コード 1
- `assert(条件, メッセージ)`: 偽なら例外．依存は `playwright` 本体のみで `@playwright/test` の `expect` は**使えない**
- `createVerifyOrg(ラベル)` → `TEST_ORG_ID` とは別の空のかるた会を作り，その id を返す．名前だけが要るときは `verifyOrgName(ラベル)`
- `adminClient()` → service role のクライアント（画面・API から作れないデータの用意に使う）
- 定数: `BASE_URL`，`TEST_ORG_ID`，`RUN_ID`（実行 ID），`VIEWPORTS.desktop` / `VIEWPORTS.mobile`
- 後始末（この実行のデータの削除・起動したサーバーの停止）はランナーが行うため，シナリオには書かない
- 診断用に意図的に例外を投げて観測値を出す場合，結果 JSON では FAIL になる．報告でその旨を明記する
