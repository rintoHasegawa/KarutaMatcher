# /deploy-prod 手順書 (Reference)

`/deploy-prod` の各ステップで使うコマンド・判定条件・失敗時の対処．ワークフローの挙動は `.github/workflows/release.yml`・`deploy-staging.yml`・`supabase-migrate.yml` と [ENV_05](../../../docs/02_ENV/ENV_05_環境とリリース運用.md) を正とする．ワークフローのステップ名を変えたら，本書の判定も合わせて直す．

各コマンドはリポジトリ（またはそのワークツリー）のルートで実行する．Bash の呼び出しをまたいで変数は残らないので，`target`・`prev` 等は使う呼び出しの中で毎回決め直す（値を本文に書き写してもよい）．

## 前提チェック (Pre-check)

### 作業ツリーと対象コミット

```bash
# 1. 作業ツリーがクリーン（出力が空）
git status --porcelain

# 2. 最新化し，対象コミットを決める（引数で指定されたらそのコミットを git rev-parse で完全な SHA にする）
git fetch origin --tags --prune
target=$(git rev-parse origin/main)
git merge-base --is-ancestor "$target" origin/main && echo "on main"
git log -1 --format='%h %s (%cd)' --date=iso "$target"

# 3. 対象コミットに v* タグが無い（出力が空）．release.yml の実行中が無い（0）
git tag --points-at "$target" --list 'v*'
gh run list --workflow release.yml --json status \
  --jq '[.[] | select(.status != "completed")] | length'
```

判定:

- 1 で変更が出た場合は，ファイルの一覧を示して止まる．本スキルは作業ディレクトリのファイルを使わない（出るのは `origin/main` のコミットだけ）が，未コミット・未マージの変更が今回のリリースに入ると誤解したまま進めるのを防ぐためである．ただし，変更が別のセッションの作業（ワークツリー運用で同じディレクトリを別の作業が使っている等）だとユーザーが明言した場合は，そのまま進めてよい（本スキルは作業ディレクトリに `git fetch` 以外の変更を加えない）
  - ワークツリー（`.claude/worktrees/` 配下）から起動された場合は，そのワークツリーの状態だけを見る．元の作業ディレクトリは見ない・触らない
- 2 は `on main` が出なければ止まる（`release.yml` の「Verify tag is on main」でも失敗する）
- 3 でタグが既にあれば止まる（そのコミットはリリース済み）．実行中があれば，完了を待ってから再度 `/deploy-prod` を案内して止まる（`release.yml` は `concurrency: release` で後から来たものを待たせるが，2 つのリリースを重ねない）

### staging に出ているか（今の staging の版）

`deploy-staging.yml` にはパスの絞り込みが無く，`main` への push のたびに必ず走る（手動実行 `workflow_dispatch` もある）．ジョブ `deploy` は `github.ref == 'refs/heads/main'` のときだけ動き，「Deploy to Netlify (staging)」→「Verify staging protection」（staging が認証なしで応答しないことの確認）の順に進む．`concurrency: deploy-staging`（`cancel-in-progress: false`）なので実行中のものは取り消されないが，待ちの実行は新しい実行が来ると取り消される（`cancelled`）．

```bash
target=$(git rev-parse origin/main)

# 4-1. 対象コミットの staging 配信（push と手動実行の両方が出る）
gh run list --workflow deploy-staging.yml --commit "$target" \
  --json databaseId,event,status,conclusion,createdAt,url
gh run view <databaseId> --json jobs \
  --jq '.jobs[] | "\(.name): \(.conclusion)", (.steps[] | "  \(.name): \(.conclusion)")'

# 4-2. 今の staging の版（/api/health の commit）．通り抜けシークレットは表示しない
env_file="$(git rev-parse --show-toplevel)/.env.verify.staging"
[ -f "$env_file" ] || env_file="$(git worktree list --porcelain | sed -n '1s/^worktree //p')/.env.verify.staging"
[ -f "$env_file" ] && echo "env file: found" || echo "env file: missing"
curl -sS --max-time 30 \
  -H "x-staging-bypass: $(sed -n 's/^STAGING_BYPASS_SECRET=//p' "$env_file" | head -1 | tr -d "\"'\r")" \
  https://staging--karuta-matcher.netlify.app/api/health
# => {"commit":"<SHA>","env":"staging"}

# 4-3. 今の staging の版までにマージされた PR（直近 5 件）
git log --merges --first-parent -5 --format='%h %s' <staging の commit>
```

- `.env.verify.staging` は gitignore の対象なのでワークツリーには無い．上のコマンドは見つからなければ元の作業ディレクトリ（`git worktree list` の先頭）のものを読む（読むだけ）
- シークレットは `curl` の引数の中で展開し，`echo`・`cat`・`set -x` で表示しない．出力に含めない

判定:

- 4-1 で，対象コミットの実行（`push`・`workflow_dispatch` のどちらでもよい）のうち，`completed` / `success` でジョブ `deploy` と「Deploy to Netlify (staging)」「Verify staging protection」がすべて `success` のものが 1 つでもあれば可
  - ジョブ `deploy` が `skipped` の実行（`main` 以外の ref からの手動実行）は数えない
  - `cancelled` だけの場合は，待ちの間に次のマージが来て取り消された（そのコミット単体は staging に出ていない）．`origin/main` の先頭を対象にしていれば先頭の実行を見る．古いコミットを指定されていたら「staging に出ていない版」であることを伝えて止まる
  - 実行が見つからない・失敗・実行中なら止まる．実行中なら完了を待ってから再度 `/deploy-prod` を案内する．失敗なら原因（`gh run view <id> --log-failed | tail -60`）を示し，必要なら「staging への出し直し」を提案する（実行はユーザーの指示を得てから）
- 4-2 の `commit` が対象コミットと一致すれば，今の staging はその版である
  - 対象コミットより後のコミットが出ている（引数で古いコミットを指定した）場合は，最終確認で「今の staging は別の版．確かめたのはどの版か」を明示して問う
  - 対象コミットより前のコミット・`null` なら止まる（出し直しの後に Netlify 上で古い版が残っている等．「staging への出し直し」を提案する）
  - `401` が返る・`.env.verify.staging` が無い場合は 4-1 の結果だけで判定し，「staging の版を `/api/health` で確かめられなかった」ことを最終確認で伝える（作り方は ENV_02「staging 検証用の環境変数」）
- マイグレーションを含む場合（後述「マイグレーションを含む場合」）は，staging の DB に適用済みであることも確かめる

```bash
# 前回タグから対象コミットまでで，最後にマイグレーションを変えた main 上のコミット
prev=$(git describe --tags --abbrev=0 --match 'v*' "$target")
mig=$(git log --first-parent -1 --format='%H' "$prev..$target" -- supabase/migrations)
[ -n "$mig" ] && gh run list --workflow supabase-migrate.yml --commit "$mig" \
  --json databaseId,event,status,conclusion,url
```

- `supabase-migrate.yml` は `main` への push のうち `supabase/migrations/**` が変わったときだけ走り，staging に適用する．`success` の実行が無ければ止まる（staging の DB で確かめていない変更が本番に出るため）

### 本番に出る変更があるか

```bash
target=$(git rev-parse origin/main)
prev=$(git describe --tags --abbrev=0 --match 'v*' "$target")
git -c core.quotepath=off diff --name-only --no-renames "$prev" "$target"

# ドキュメントだけの変更か（ci.yml と同じ判定．test=false ならドキュメントだけ）
git -c core.quotepath=off diff --name-only --no-renames "$prev" "$target" \
  | node scripts/ci-changes.mjs 2>/dev/null | sed -n 's/^test=//p'
```

判定:

- `test=false`（差分がすべて `docs/`・ルート直下の `*.md`・`.claude/` 配下の `*.md`・`LICENSE`．`scripts/ci-changes.mjs` の `isDocOnly`）なら「本番に出る変更なし」として止まる．判定は `ci.yml` の変更判定と同じ関数を使い，独自の一覧を持たない（`deploy-staging.yml` にはパスの絞り込みが無いため，そちらとの差は無い）
- `test=true` でも，差分が `.claude/`・`.github/`・`.devcontainer/`・`scripts/`（`scripts/hooks/` 等の開発用）・テスト（`*.test.*`・`supabase/tests/`）・`supabase/seed.sql` だけなら，利用者には届かない．その旨を示し，リリースする意味があるかをユーザーに確認する
- 本番に届くのは主に `src/`・`public/`・`supabase/migrations/`・`supabase/config.toml`（ただし Auth 設定の反映は別の手動実行）・`package.json`・`package-lock.json`・`next.config.*`・`netlify.toml` 等の変更である

## リリース内容の収集 (Release Notes)

```bash
target=$(git rev-parse origin/main)
prev=$(git describe --tags --abbrev=0 --match 'v*' "$target")

# 前回タグから対象コミットまでにマージされた PR 番号
#   マージコミットの件名は「Merge pull request #N from ...」と「<PR タイトル> (#N)」の 2 通りがある
git log --merges --first-parent --format='%s' "$prev..$target" | sed -nE 's/.*#([0-9]+).*/\1/p'

# 各 PR のタイトル
gh pr view <番号> --json number,title,url --jq '"#\(.number) \(.title) \(.url)"'

# マイグレーションの有無
git -c core.quotepath=off diff --name-only "$prev" "$target" -- supabase/migrations
```

- 件名から番号が取れないマージコミットがあれば，`gh pr list --state merged --search "<SHA>" --json number,title` で確かめる（`gh api .../commits/<SHA>/pulls` はそのコミットを含む別の PR を返すことがあるため使わない）

### マイグレーションを含む場合

最終確認と完了報告に，ファイル名と次の影響を添える．

- `release.yml` は「Push migrations (production)」（本番 DB への適用）→「Deploy to Netlify (production)」の順に進む．デプロイが失敗すると，**DB だけ新しい状態**（新しいスキーマ＋旧アプリ）になりうる
- 追加的な変更（テーブル・列・関数の追加）なら旧アプリはそのまま動く．列の削除・名前の変更・制約の追加等を含む場合は，旧アプリが失敗しうるので内容を読んで明記する
- `supabase db push` に自動のロールバックは無い（戻すには逆向きのマイグレーションを書いて前方修正する．ENV_05「ロールバックの判断」）

## バージョンの上げ方 (Versioning)

書式は `vX.Y.Z`（semver．`.claude/rules/git-conventions.md`「リリースタグ」）．

| 桁 | 上げる変更 |
| --- | --- |
| patch | 不具合の修正・文言の変更・依存の更新など，修正のみ |
| minor | 機能の追加（画面・API・項目の追加等） |
| major | 互換性を壊す変更（データ移行・URL の変更等）．本スキルからは案を出さず，ユーザーに判断を求める |

- 前回のタグは `git describe --tags --abbrev=0 --match 'v*' <対象コミット>`（または `gh release list --limit 1`）で確かめる
- 含む PR のうち `[add]` の PR（機能の追加）が 1 つでもあれば minor，`[fix]`・`[update]`（依存更新等）だけなら patch を案にする．迷う場合は理由を添えて両方を示す
- 本番に出た内容は巻き戻らない．出た後に不具合が見つかったら，修正を `main` に入れて新しい patch のタグを打つ

## リリースの作成 (Create Release)

既存の運用（`v1.0.0`）と同じく `gh release create` で作る．GitHub 上でタグが作られ，その push で `release.yml` が起動する．

```bash
gh release create "<vX.Y.Z>" \
  --target "<対象コミットの完全な SHA>" \
  --title "<vX.Y.Z>" \
  --notes "<タグメッセージ（[タグ] 内容）>" \
  --generate-notes
git fetch origin --tags
git rev-parse "<vX.Y.Z>^{commit}"   # 対象コミットと一致すること
```

- `--target` にはブランチ名（`main`）ではなく**完全な SHA** を渡す（確認の後に `main` が進んでも，確認した版だけが出る）．`release.yml` の「Verify tag is on main」はタグのコミットが `origin/main` の祖先であることを確かめるので，`main` 上のコミットであれば通る
- `--generate-notes` は前回のリリースから PR タイトルでノートを作る（git-conventions「リリースタグ」）．`--notes` の内容はその先頭に付く（タグメッセージの代わり．`gh release create` が作るタグは注釈なし（lightweight）のため）
- 作成は 1 回だけ行う．失敗した場合（権限・ネットワーク・分類器による遮断等）は原因を報告して止まる．部分的に作られていないか（`gh release view <vX.Y.Z>`・`git ls-remote --tags origin <vX.Y.Z>`）を確かめて報告に含める

## release.yml の監視 (Watch)

タグの作成直後は実行の登録が数秒遅れるため，見つかるまで待ってから監視する．`Bash` の `run_in_background` で実行し，完了通知を待つ（実行時間は 2〜3 分程度．`v1.0.0` は約 2 分）．

```bash
for i in $(seq 1 20); do
  id=$(gh run list --workflow release.yml -L 5 --json databaseId,headBranch \
    --jq '.[] | select(.headBranch=="<vX.Y.Z>") | .databaseId' | head -1)
  [ -n "$id" ] && break
  sleep 6
done
echo "run=$id"
gh run watch "$id" --interval 20 --exit-status > /dev/null
gh run view "$id" --json status,conclusion,createdAt,updatedAt,url,jobs \
  --jq '{status, conclusion, createdAt, updatedAt, url,
         steps: [.jobs[].steps[] | select(.name | test("Verify|Link|Push migrations|Deploy|Summary")) | "\(.name): \(.conclusion)"]}'
```

ジョブ `release` の主なステップ（順に）:

1. `Verify tag is on main`（タグのコミットが `main` 上にあることの確認）
2. `Link Supabase project (production)` → `Push migrations (production)`（本番 DB へのマイグレーション）
3. `Install dependencies` → `Deploy to Netlify (production)`（ランナー上でビルドして `netlify deploy --prod --context production`）
4. `Verify production deployment`（本番の `/api/health` がタグのコミットを返すことの確認．10 秒おきに 6 回）
5. `Summary`

- 2 分たっても実行が見つからなければ，`gh run list --workflow release.yml -L 5` の結果を添えて報告する（タグが作られていない・ワークフローが起動していない）
- 失敗したら `gh run view "$id" --log-failed | tail -80` で原因の要点を確かめ，次節に従う

## 公開 URL での確認 (Verify Live)

認証の要らない公開 URL を読むだけで，Netlify・Supabase の API は使わない．

```bash
# 1. 本番の版（対象コミットと env=production）
curl -sS --max-time 30 https://karuta-matcher.netlify.app/api/health

# 2. 主要なページが 200 で，Basic 認証がかかっていない（no-auth と出る）
for p in / /login /privacy; do
  curl -sS -o /dev/null -D - --max-time 30 "https://karuta-matcher.netlify.app$p" \
    | awk -v p="$p" 'NR==1{s=$2} tolower($1)=="www-authenticate:"{w=1} END{print p, s, (w?"auth":"no-auth")}'
done
```

- 1 の `commit` が対象コミットと違う場合は，30 秒ほどおいて 3 回まで確かめ直す（`sleep` はバックグラウンドの実行の中で行う）．それでも違えば，「`release.yml` は成功したが本番では別の版が見えている」として報告する（Netlify の Deploys の確認は人間に依頼する）
- 2 で `401`・`auth` が出たら，staging の保護用の変数（`STAGING_BASIC_AUTH_PASSWORD`・`STAGING_BYPASS_SECRET`）が Netlify の production コンテキストに入っている可能性がある．直ちに報告し，人間に Netlify の環境変数の確認を依頼する（ENV_03「staging の保護」）

## 失敗時の対処 (On Failure)

失敗箇所ごとに本番の状態が異なる．どの対処も**ユーザーの指示を得てから**行う．タグの打ち直し・削除・force push はしない（git-conventions「リリースタグ」）．

| 失敗箇所 | 本番の状態 | 主な原因 | 対処 |
| --- | --- | --- | --- |
| `gh release create` | 変わっていない | 権限・ネットワーク・分類器による遮断 | 原因を報告する．タグが作られていれば `release.yml` が動いているので監視に進む |
| `Verify tag is on main` | 変わっていない | `main` 上に無いコミットにタグを作った | 前提チェックの漏れ．タグは消さずに報告し，`main` 上のコミットで新しい patch のタグを作るかを問う |
| `Link Supabase project`・`Push migrations (production)` | 変わっていない（デプロイ前に止まる．マイグレーションが途中まで適用された可能性は失敗ログで確かめる） | `SUPABASE_ACCESS_TOKEN`・`SUPABASE_DB_PASSWORD` の失効，マイグレーションの誤り，本番プロジェクトの一時停止 | 認証情報・一時停止なら人間が直してから `gh run rerun <id> --failed`（`supabase db push` は適用済みを飛ばす）．マイグレーションの誤りなら修正を PR で `main` に入れ，staging で確認後に新しい patch のタグ |
| `Install dependencies`・`Deploy to Netlify (production)` | **DB だけ新しい**（マイグレーションを含む場合．アプリは旧版のまま） | `NETLIFY_AUTH_TOKEN` の失効・権限不足，ビルドの失敗 | トークンなら人間が再発行して `gh secret set NETLIFY_AUTH_TOKEN` の後に `gh run rerun <id> --failed`．ビルドの失敗なら修正を `main` に入れて新しい patch のタグ．旧アプリが新しいスキーマで動くか（マイグレーションが追加的か）も報告する |
| `Verify production deployment` | デプロイ済みの可能性が高い | 本番が `401`（production コンテキストに staging 保護用の変数がある），反映の遅れ | 「公開 URL での確認」を行って今の本番の版を確かめ，報告する．`401` なら人間が Netlify の環境変数を直してから `gh run rerun <id> --failed` |
| 公開 URL での確認（成功後） | 新版 | キャッシュ・Netlify 上の取り違え | 報告し，人間に Netlify の Deploys の確認を依頼する．アプリを戻す場合は ENV_05「ロールバックの判断」 |

```bash
# 失敗したステップのログ
gh run view <id> --log-failed | tail -80
```

## staging への出し直し (Redeploy Staging)

`main` への push で `deploy-staging.yml` が自動で staging に出すので，**通常は不要**．前提チェックで staging の配信の失敗が見つかった後や，Netlify の環境変数（deploy-preview コンテキスト）・GitHub Secrets を変えた後など，同じ `main` の先頭を出し直したい時だけ使う．

- Claude が自発的に出し直さない．前提チェックで必要と分かった場合も，理由を示して**ユーザーに頼まれた時だけ**行う（staging で誰かが確かめている版が置き換わるため）
- 出るのは常に `origin/main` の先頭（`deploy-staging.yml` は `main` 以外の ref ではジョブを動かさない）．作業ブランチの内容は出せない
- `deploy-staging.yml` に実行中・待ちの実行があれば，出し直さずにその完了を待つ（同じ版を 2 回出すことになる．また待ちの実行は新しい実行に取り消される）
- マイグレーション（`supabase-migrate.yml`）は出し直されない．staging の DB に適用し直したい場合は ENV_05・ENV_03 の手順で別に行う

```bash
target=$(git rev-parse origin/main)

# 実行中・待ちが無いこと（0）
gh run list --workflow deploy-staging.yml -L 5 --json status \
  --jq '[.[] | select(.status != "completed")] | length'

# 手動実行し，その実行を見つけて完了まで待つ（Bash の run_in_background で実行する）
since=$(date -u +%Y-%m-%dT%H:%M:%SZ)
gh workflow run deploy-staging.yml --ref main
for i in $(seq 1 20); do
  id=$(gh run list --workflow deploy-staging.yml --event workflow_dispatch -L 5 \
    --json databaseId,createdAt \
    --jq ".[] | select(.createdAt >= \"$since\") | .databaseId" | head -1)
  [ -n "$id" ] && break
  sleep 6
done
echo "run=$id"
gh run watch "$id" --interval 15 --exit-status > /dev/null
gh run view "$id" --json conclusion,headSha,createdAt,updatedAt,url,jobs \
  --jq '{conclusion, headSha, createdAt, updatedAt, url,
         steps: [.jobs[].steps[] | select(.name | test("Deploy|Verify")) | "\(.name): \(.conclusion)"]}'
```

- 完了後，前提チェックの 4-2 のコマンドで staging の `/api/health` を読み，`commit` が `headSha`（= `target`）であることを確かめる
- 失敗したら `gh run view "$id" --log-failed | tail -60` の要点を報告して止まる．「Verify staging protection」の失敗は staging が認証なしで公開されていることを表すので，直ちに報告し，人間に Netlify の deploy-preview コンテキストの変数の確認を依頼する（ENV_03「staging の保護」）
- 出し直した後は，staging で動作確認し直してから `/deploy-prod` をやり直すよう案内する

## デプロイ記録の追記 (Record)

作業ディレクトリは変えず，`origin/main` から `docs/` ブランチのワークツリーを作って追記する（git-conventions「ワークツリー」）．

```bash
git fetch origin
git worktree add --no-track .claude/worktrees/deploy-record-<vX-Y-Z> -b docs/deploy-record-<vX-Y-Z> origin/main
# 例: .claude/worktrees/deploy-record-v1-1-0 / docs/deploy-record-v1-1-0

# 記録に使う値
gh release view "<vX.Y.Z>" --json publishedAt,url
gh run view <id> --json conclusion,createdAt,updatedAt,url
```

- 追記先はワークツリーの中の `docs/02_ENV/ENV_06_デプロイ記録.md`．「一覧」表の先頭行と「詳細」節の先頭に追記する（新しいものを上）
- 日時は JST（`TZ=Asia/Tokyo date -d '<ISO 8601>' '+%Y-%m-%d %H:%M'`．リリースの `publishedAt`）．所要は `release.yml` の `createdAt` から `updatedAt` まで（分単位で丸める）
- 結果は `成功` / `失敗（<失敗したステップ>）`．失敗した場合は，詳細に本番の状態・原因・対処を書く
- 詳細には，タグメッセージ・対象コミット・リリースと実行ログの URL・公開 URL での確認結果・staging の確認（`/verify staging full` の結果を含む）・マイグレーション・含む PR（全件．PR へのリンク付き）・備考を書く
- コミットはしない．ワークツリーのパスとブランチ名を添えて，ユーザーに `/commit merge` を案内する（マージ後のワークツリーの片付けは `.claude/skills/commit/push-merge.md`「ワークツリーで作業した場合」）
