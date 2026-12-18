# 環境とリリース運用 (Environments & Release Operations)

staging / production 2 環境の日常運用・リリース・障害対応の手順をまとめる．
初期セットアップ（プロジェクト作成・Secrets 登録・Netlify 設定）は [ENV_03_管理者用環境構築手順](ENV_03_管理者用環境構築手順.md) を参照．

## 環境の全体像 (Overview)

git のブランチは `main` 1 本（trunk-based）．`main` は常に staging 環境へ自動反映され，本番へはリリースタグでのみ反映される．

```text
作業ブランチ ──PR──▶ main ──自動──▶ staging 環境（動作確認）
                     │
                     └─タグ vX.Y.Z（gh release create）──▶ 本番環境
```

| 項目 | staging（検証） | production（本番） |
| --- | --- | --- |
| 反映トリガー | `main` への push | リリースタグ `vX.Y.Z` |
| アプリ URL | <https://staging--karuta-matcher.netlify.app> | <https://karuta-matcher.netlify.app> |
| Netlify デプロイ | 下書きデプロイ＋固定エイリアス `staging`（`deploy-staging.yml` が `netlify deploy --alias staging`） | 本番デプロイ（`release.yml` が `netlify deploy --prod`） |
| アクセス制限 | アプリ側の Basic 認証（`src/proxy.ts`．ENV_03「staging の保護」） | なし（公開） |
| Supabase プロジェクト | `iyqxjjopmjjnbgpsuiby` | `fbgoamakfiijmcjhozzu` |
| マイグレーション | `main` push で自動（`supabase-migrate.yml`） | タグで自動（`release.yml`） |
| Auth 設定 | config push（`[remotes.staging]`） | config push（`[remotes.production]`） |

- Netlify の GitHub 連携は使わない．デプロイは GitHub Actions から Netlify CLI で行うため，feature ブランチ・PR のプレビューは作られない（PR の確認はローカルで行い，`main` にマージしてから staging で確認する）．
- 本番には `release.yml` からしか出ない（Git 連携による本番デプロイが存在しない）．
- ⚠ `main` にマージしたものは staging に即時反映される．`main` は常にリリース可能な状態を保つ（作りかけは PR 内で完成させる）．

## 日常フロー (Daily Flow)

1. 作業ブランチで実装 → PR → レビュー → `main` へマージ（`/commit merge`）
2. staging 環境で動作確認する（Claude の自動検証 → 人間の確認の順）:
   - `/verify staging` を実行する（`/commit merge` の完了時にも案内される）．差分から「staging でしか確認できないこと」（本番ビルドの挙動・マイグレーションと RLS・Netlify ランタイム）に絞って verifier が確認し，「人間が確認すべき残り項目」を報告する．事前準備は [ENV_02](ENV_02_環境構築手順.md)「staging 検証用の環境変数」
   - 人間は verifier の「残り項目」だけを見る．目安は次の 4 つ．① Google ログインの実経路（`supabase/config.toml` の Auth 設定や Google Cloud の設定を変えたときだけ）② 実機での操作感・タップ・IME（画面に触る変更のときだけ）③ デザイン・文言・仕様判断（verifier が「気になった点」に挙げたもの）④ マイグレーションを含む場合の staging Supabase ダッシュボードでのスキーマ確認
3. 確認が済んだらリリース（次節）．リリースしない変更は `main` に溜めてよい（次のタグでまとめて本番に出る）

## リリース手順 (Release Procedure)

`main` にマージ済みで staging で動作確認が済んだ内容を本番へ反映する．通常は **`/deploy-prod` を起動して行う**（`.claude/skills/deploy-prod/SKILL.md`）．Claude はユーザーが `/deploy-prod` を起動し，最終確認に同意したときだけリリースを作成する（CLAUDE.md「手動確認が必要な作業」）．

1. 前回タグ以降の変更が多い場合や，しばらく全件検証していない場合は，先に `/verify staging full`（スモークスイート全体）を流し，staging で人が動作確認する
2. `/deploy-prod` を起動する（引数でバージョン・対象コミットを指定できる．省略時は `origin/main` の先頭を対象に，バージョンの案を出す）．次を順に行う
   - 前提チェック: 対象コミットが `main` 上にありタグが無い，`release.yml` の実行中が無い，対象コミットが staging に出ている（`deploy-staging.yml` の成功と staging の `/api/health`），前回タグ以降に本番に出る変更がある
   - 最終確認: 含む PR・バージョン・マイグレーションの有無と影響を示し，staging で動作確認したか（`/verify staging full` の結果も）を問う
   - リリースの作成: `gh release create vX.Y.Z --target <対象コミットの SHA> --title "vX.Y.Z" --notes "<要約>" --generate-notes`
   - `release.yml` の監視（① production マイグレーション → ② Netlify 本番デプロイ → ③ 本番の `/api/health` がタグのコミットを返すことの確認，の順．タグのコミットが `main` 上に無い場合はガードで失敗する）
   - 公開 URL での確認（本番の `/api/health` の版，主要ページが Basic 認証なしで `200`）
   - [ENV_06_デプロイ記録](ENV_06_デプロイ記録.md) への追記（`docs/` ブランチのワークツリーに追記し，コミットはしない．`/commit merge` で取り込む）
3. 本番 URL で動作確認する（Google ログイン〜主要画面．`/deploy-prod` の完了報告が今回の変更に即した確認項目を挙げる）．マイグレーションを含む場合は production の Supabase ダッシュボードも確認する．**本番の確認は人間が行う**（verifier は本番にアクセスしない）

- 版番号は semver（機能追加 = minor，修正のみ = patch，互換性を壊す変更 = major．`.claude/rules/git-conventions.md`「リリースタグ」）
- **前回タグ以降の `main` の変更は全部出る**．含めたくない変更が `main` にある場合はタグを切らない
- staging の出し直し（配信の失敗後・Netlify の環境変数を変えた後等）は Actions「Deploy Staging」の手動実行（`gh workflow run deploy-staging.yml --ref main`）で行う．`main` への push で自動配信されるため通常は不要．`/deploy-prod` の前提チェックで必要と分かった場合も，ユーザーの指示を得てから行う（`.claude/skills/deploy-prod/reference.md`「staging への出し直し」）

### 手動で行う場合 (Manual Release)

`/deploy-prod` が使えない場合は，上の前提チェックを自分で確かめたうえで次を実行する．

```bash
git fetch origin --tags
git log "$(git describe --tags --abbrev=0 --match 'v*' origin/main)..origin/main" --oneline   # 今回本番に出るもの
gh release create vX.Y.Z --target "$(git rev-parse origin/main)" --title "vX.Y.Z" --generate-notes
gh run watch "$(gh run list --workflow release.yml -L 1 --json databaseId --jq '.[0].databaseId')"
```

完了後は [ENV_06_デプロイ記録](ENV_06_デプロイ記録.md) に記録を追記する．

## 失敗時の対応 (Failure Recovery)

大原則: **タグは打ち直さない**．修正を `main` に入れて新しい patch タグで再リリースする（前方修正）．

| 失敗箇所 | 状態 | 対応 |
| --- | --- | --- |
| ① production マイグレーション失敗 | 本番は何も変わっていない（デプロイ前に停止） | マイグレーションを修正して `main` にマージ → staging で確認 → 新しい patch タグ |
| ② Netlify デプロイ失敗（マイグレーションは成功） | DB だけ先に進んだ状態．マイグレーションが追加的なら旧アプリはそのまま動く | Actions で失敗ジョブを Re-run（`supabase db push` は適用済みをスキップするので再実行して安全）．直らなければ修正して新しい patch タグ |
| ③ `NETLIFY_AUTH_TOKEN` 失効・権限不足 | ②と同じ | Netlify でトークン再発行（ENV_03「リリース」）→ `gh secret set NETLIFY_AUTH_TOKEN` → 失敗ジョブを Re-run |
| ③' 本番の確認ステップの失敗（`/api/health` がタグのコミットを返さない） | デプロイは済んでいる可能性がある | 401 なら production コンテキストに staging 保護用の変数が入っていないか確認して外し，Re-run．それ以外は Netlify の Deploys で本番デプロイの状態を確認する |
| ④ リリース後に本番で不具合発覚 | アプリ・DB とも新版 | 下記「ロールバックの判断」 |

### ロールバックの判断 (Rollback Policy)

- **アプリだけの問題**: Netlify ダッシュボード → プロジェクト → Deploys → 直前の本番デプロイを開き「Publish deploy」で即時に戻せる．戻した上で，修正を `main` に入れて新しい patch タグで復帰する
- **DB（マイグレーション）が絡む問題**: `supabase db push` に自動ロールバックは無い．**逆方向のマイグレーションを書いて前方修正する**のが基本（データを壊す DROP 等は安易に書かない）．アプリのロールバックだけで凌げるか（新スキーマ + 旧アプリで動くか）をまず検討する
- このリスクを小さくするため，マイグレーションは**追加的（additive）**に書く: カラム削除・リネームは「新カラム追加 → アプリ移行 → 後日削除」の 2 段階に分ける

### マイグレーションだけ再適用したい場合

Actions の「Supabase Migration」を手動実行する（Run workflow で ref に**リリースタグ**を選び `environment=production`．タグ以外の ref からの production 適用はガードで失敗する）．

## 設定の反映 (Configuration Changes)

| 変更対象 | 反映方法 |
| --- | --- |
| Auth 設定（Site URL・Redirect URLs・プロバイダ） | `supabase/config.toml` を編集して `main` へマージ → Actions「Supabase Config Push」を**手動実行**（staging で確認してから production）．丸ごと上書きなので ENV_03「認証設定のコード管理」の目視確認手順に従う．OAuth サーバー（AI 連携）の有効化は，書き込み拒否のマイグレーションが反映先に当たってから行う（ENV_03「OAuth サーバーの有効化（AI 連携）」） |
| アプリの環境変数 | Netlify の Environment variables（Production = 本番 Supabase / Deploy Previews・Branch deploys = staging Supabase と staging 保護用の変数，のコンテキスト分けを崩さない．ENV_03 参照）．変更後は再デプロイで反映（staging は `main` に空コミットせず Actions「Deploy Staging」を手動実行する．本番は新しい patch タグ，または失敗した Release の Re-run） |
| GitHub Secrets | `gh secret set <NAME>`（一覧と用途は ENV_03「リリース」「テーブルの作成」）．値はプロンプトで貼り付け，コマンドラインに直接書かない |

## 依存更新 (Dependency Updates)

1. Dependabot が週次 + 脆弱性検出時に `main` 向け PR を作る（alert・security update はデフォルトブランチ固定のため，trunk-based にした本構成では追加設定なしで全て `main` に集まる）
2. ユーザーが `/deps-update` を起動 → ゲート（メジャーでない・競合なし・検証緑）を満たす PR は自動で `main` にマージされ **staging に出る**．メジャー更新等は分析付きで報告される
3. staging で確認後，次のリリースタグで本番へ反映する．alert はデフォルトブランチ（`main`）基準なので，`main` に修正が入った時点でクローズされる（本番反映前でも消える点に注意）

## 無料プランの一時停止 (Free Plan Pausing)

### 仕組み

- Supabase の無料プランは，利用の少ない状態が 7 日程度続くとプロジェクトを一時停止する．停止中は Data API・Auth が使えず，**アプリにログインできない**（2026-12-16 に本番・staging の両方が停止し，Restore した）
- 練習会の間が 1〜2 週間空くと止まりうるため，GitHub Actions の「Supabase Keepalive」（`.github/workflows/supabase-keepalive.yml`）が **3 日ごと**（毎月 1・4・7…日の 12:17 JST）に本番と staging の Data API（`POST /rest/v1/rpc/keepalive`）を publishable key で呼ぶ（Issue #211）．手動実行（Run workflow）もできる
  - `keepalive()` は何も読み書きせず DB の現在時刻を返すだけの関数で，anon ロールにだけ実行権限を付けている（`supabase/migrations/20261217000000_add_keepalive_function.sql`．SPEC_02「認証不要な公開エンドポイント」）
  - 成功は HTTP 200 で判定する．本番・staging の両方を毎回試し，どちらかが失敗するとワークフローが失敗する（GitHub から失敗の通知が届く）．各環境の結果は実行の Summary に表で残る
- ⚠ **定期アクセスは Supabase が公式に案内している方法ではない**（公式は停止させたくない場合 Pro プランを案内している）．規約上グレーであることを理解したうえで採用している．Supabase の判定基準が変わると防げなくなる可能性があるため，停止の通知メールが来たら本方式の見直し（Pro プランへの移行等）を検討する
- ⚠ GitHub は，公開リポジトリで **60 日間リポジトリに動き（コミット等）が無いと schedule のワークフローを自動で無効にする**（事前にメールで通知が来る）．通知が来たら Actions →「Supabase Keepalive」→「Enable workflow」で有効にし直す（または `gh workflow enable supabase-keepalive.yml`）
- GitHub の schedule は混雑時に遅れたり飛ばされたりすることがある．3 日ごとにしているのは，1〜2 回飛ばされても 7 日を超えないようにするため

### 必要な Variables / Secrets

Settings > Secrets and variables > Actions に登録する．値は Supabase ダッシュボードの Project Settings > API Keys（publishable key）と Data API（Project URL）で確認する．

| 種類 | 名前 | 値 |
| --- | --- | --- |
| Variable | `SUPABASE_URL` | 本番の Project URL（`https://fbgoamakfiijmcjhozzu.supabase.co`） |
| Variable | `SUPABASE_URL_STAGING` | staging の Project URL（`https://iyqxjjopmjjnbgpsuiby.supabase.co`） |
| Secret | `SUPABASE_PUBLISHABLE_KEY` | 本番の publishable key（`sb_publishable_...`．無ければ legacy の anon key） |
| Secret | `SUPABASE_PUBLISHABLE_KEY_STAGING` | staging の publishable key |

- 登録は `gh variable set SUPABASE_URL` / `gh variable set SUPABASE_URL_STAGING` / `gh secret set SUPABASE_PUBLISHABLE_KEY` / `gh secret set SUPABASE_PUBLISHABLE_KEY_STAGING`（値はプロンプトで貼り付け，コマンドラインに直接書かない）
- publishable key はブラウザにも配る公開してよい値だが，ログに出さないため Secret に置く（Secret はログでマスクされる）．鍵は `apikey` ヘッダーだけで送る（publishable key は JWT ではないため `Authorization` に入れると拒否される）
- 未登録の場合はワークフローが「Variables / Secrets が未登録です」で失敗する

### 導入時の注意（本番はリリース後に成功する）

`keepalive()` を追加するマイグレーションは，`main` へのマージで staging に，リリースタグで本番に適用される．**リリースまでは本番の呼び出しが 404（関数が無い）になり，ワークフローが毎回失敗する**（Summary に「keepalive 関数が無い」と出る）．staging の呼び出しは成功するので，失敗の原因が本番の 404 だけであることを確認し，早めにリリースする（追加だけのマイグレーションで既存のアプリに影響しない）．

- 404 を成功扱いにしないのは，リリース後に関数が消えた・URL を誤った等の異常も同じ 404 になり，見逃すため
- なお，404 の応答でも本番の Data API へのアクセス自体は発生している

### 一時停止したときの対応（Restore）

1. ワークフローの失敗通知・Supabase からの停止通知メール・アプリでログインできない，のいずれかで気づく（Summary の HTTP が 200 以外で，Supabase ダッシュボードに「Project is paused」と出ていれば停止）
2. Supabase ダッシュボード（プロジェクト用 Gmail でログイン）で対象プロジェクト（本番 `fbgoamakfiijmcjhozzu` / staging `iyqxjjopmjjnbgpsuiby`）を開き，「Restore project」を押す．復帰まで数分かかる
3. 復帰後，Actions の「Supabase Keepalive」を手動実行（Run workflow）して両方成功することを確かめる．本番はアプリにログインできることも確かめる

無料プランでは停止から一定期間（90 日程度）を過ぎるとダッシュボードから Restore できなくなるため，停止の通知には早めに対応する

## よく見る場所 (Quick Links)

| 対象 | URL |
| --- | --- |
| 本番アプリ | <https://karuta-matcher.netlify.app> |
| staging アプリ | <https://staging--karuta-matcher.netlify.app>（Basic 認証つき） |
| GitHub Actions（Release / Deploy Staging / Migration / Config Push / Keepalive） | <https://github.com/rintoHasegawa/KarutaMatcher/actions> |
| リリース一覧 | <https://github.com/rintoHasegawa/KarutaMatcher/releases> |
| Dependabot alerts | <https://github.com/rintoHasegawa/KarutaMatcher/security/dependabot> |
| Netlify プロジェクト | <https://app.netlify.com/projects/karuta-matcher> |
| Supabase（production） | <https://supabase.com/dashboard/project/fbgoamakfiijmcjhozzu> |
| Supabase（staging） | <https://supabase.com/dashboard/project/iyqxjjopmjjnbgpsuiby> |
