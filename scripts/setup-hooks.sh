#!/bin/bash
# Git フックのセットアップ
# Dev Container 構築時に自動実行される．再実行すると既存の pre-push フックを最新の内容で置き換える

set -euo pipefail

# ワークツリーでは .git がファイルになるため，フックの置き場所は Git に尋ねる
# （--git-path hooks は共通の Git ディレクトリの hooks を返し，core.hooksPath の設定も反映する．
#   フックは全ワークツリーで共有される）
if ! HOOKS_DIR=$(git rev-parse --git-path hooks 2>/dev/null); then
  echo "[setup-hooks] Git リポジトリが見つかりません。スキップします。"
  exit 0
fi
mkdir -p "$HOOKS_DIR"

# pre-push フックを配置
# 前提: 次のすべてを満たすときだけ seed.sql を扱う（満たさなければ何もせず push を続ける．Issue #200）
#   - push の対象に今いるブランチ（の削除でない更新）が含まれる．ブランチの削除だけの push，
#     別ブランチの push，HEAD が detached のときは，関係のないブランチにコミットを足さない
#   - 手元 DB に当たっているマイグレーションと，HEAD の supabase/migrations/ の一覧が一致する．
#     手元 DB は全ワークツリーで共有しており，別ブランチのマイグレーションが当たった状態から
#     書き出すと，このブランチのスキーマと合わない seed.sql になる
# 流れ: 手元 DB を seed.sql に書き出す（verify- の検証データは除外）→ 差分を AI で判定 →
#   OK: seed.sql をコミットして push を続ける
#   NG: seed.sql を HEAD に戻し，push を中止する
#   判定できない（claude が無い・未認証・時間切れ等）: seed.sql を HEAD に戻し，push は続ける
# リポジトリは public のため，判定できないときも seed.sql は公開しない側に倒す（Issue #180）
cat > "$HOOKS_DIR/pre-push" << 'HOOK'
#!/bin/bash
# scripts/setup-hooks.sh が生成する（手で編集せず setup-hooks.sh を直して再実行する）
set -uo pipefail

# push しているワークツリーの seed.sql・スクリプトを使う
TOP=$(git rev-parse --show-toplevel) || exit 0
cd "$TOP" || exit 0

SEED="supabase/seed.sql"
DUMP="scripts/dump-seed.sh"
CHECK="scripts/check-seed-diff.mjs"

CONTAINER="supabase_db_KarutaMatcher"
ZERO_SHA="0000000000000000000000000000000000000000"

# 標準入力の各行「<local ref> <local sha> <remote ref> <remote sha>」から，
# 今いるブランチを送る行があるかを調べる（削除の行は local sha が 0 だけになる）
CURRENT_BRANCH=$(git symbolic-ref --quiet --short HEAD 2>/dev/null || true)
PUSHES_CURRENT=0
while read -r local_ref local_sha _remote_ref _remote_sha; do
  if [ -z "${local_sha:-}" ] || [ "$local_sha" = "$ZERO_SHA" ]; then continue; fi
  if [ -z "$CURRENT_BRANCH" ]; then continue; fi
  if [ "$local_ref" = "refs/heads/$CURRENT_BRANCH" ] || [ "$local_ref" = "HEAD" ]; then
    PUSHES_CURRENT=1
  fi
done

if [ "$PUSHES_CURRENT" -ne 1 ]; then
  if [ -z "$CURRENT_BRANCH" ]; then
    echo "[pre-push] HEAD がブランチを指していないため seed.sql の更新をスキップします"
  else
    echo "[pre-push] push の対象に今いるブランチ（$CURRENT_BRANCH）の更新が含まれないため，seed.sql の更新をスキップします"
  fi
  exit 0
fi

if [ ! -f "$DUMP" ]; then exit 0; fi
if ! docker ps --format '{{.Names}}' 2>/dev/null | grep -q "^${CONTAINER}\$"; then
  echo "[pre-push] Supabase DB が起動していないため seed.sql の更新をスキップします"
  exit 0
fi

# 手で編集中の seed.sql を書き出しで上書きしたり，HEAD に戻して消したりしない
if ! git diff --quiet HEAD -- "$SEED"; then
  echo "[pre-push] seed.sql に未コミットの変更があるため，seed.sql の更新をスキップします"
  exit 0
fi

# 手元 DB に当たっているマイグレーションと，HEAD のマイグレーションファイルの version を比べる
# （version はファイル名の最初の "_" より前．Supabase CLI と同じ）
if ! DB_VERSIONS=$(docker exec "$CONTAINER" psql -U postgres -d postgres -X -q -At -v ON_ERROR_STOP=1 \
    -c "SELECT version FROM supabase_migrations.schema_migrations ORDER BY version" 2>/dev/null); then
  echo "[pre-push] 警告: 手元 DB のマイグレーションを確認できないため，seed.sql は更新しません（push は続行します）"
  exit 0
fi
DB_VERSIONS=$(printf '%s\n' "$DB_VERSIONS" | sed '/^$/d' | sort)
FILE_VERSIONS=$(git ls-tree --name-only HEAD -- supabase/migrations/ \
  | sed -n 's|^supabase/migrations/\([^_/]*\)_[^/]*\.sql$|\1|p' | sort)
if [ "$DB_VERSIONS" != "$FILE_VERSIONS" ]; then
  echo "[pre-push] 警告: 手元 DB のマイグレーションがこのブランチ（$CURRENT_BRANCH）と一致しないため，seed.sql は更新しません（push は続行します）"
  ONLY_DB=$(comm -23 <(printf '%s\n' "$DB_VERSIONS") <(printf '%s\n' "$FILE_VERSIONS") | sed '/^$/d' | tr '\n' ' ')
  ONLY_FILES=$(comm -13 <(printf '%s\n' "$DB_VERSIONS") <(printf '%s\n' "$FILE_VERSIONS") | sed '/^$/d' | tr '\n' ' ')
  if [ -n "$ONLY_DB" ]; then echo "[pre-push]   DB にだけ当たっている: $ONLY_DB"; fi
  if [ -n "$ONLY_FILES" ]; then echo "[pre-push]   DB に当たっていない: $ONLY_FILES"; fi
  echo "[pre-push]   このブランチで supabase db reset を実行すると一致します"
  exit 0
fi

restore_seed() {
  git checkout HEAD -- "$SEED"
}

# seed.sql を HEAD に戻し，警告を出して push は続ける（公開しない側に倒す）
restore_and_continue() {
  restore_seed
  echo "[pre-push] 警告: $1（push は続行します）"
  exit 0
}

echo "[pre-push] seed.sql を更新しています..."
if ! bash "$DUMP"; then
  restore_and_continue "seed.sql の書き出しに失敗したため，seed.sql は更新しません"
fi

if git diff --quiet -- "$SEED"; then
  echo "[pre-push] seed.sql に変更はありません"
  exit 0
fi

if [ ! -f "$CHECK" ] || ! command -v node > /dev/null 2>&1; then
  restore_and_continue "seed.sql の差分を判定できないため，seed.sql はコミットしません"
fi

echo "[pre-push] seed.sql の差分を判定しています..."
git diff -- "$SEED" | node "$CHECK"
STATUS=$?

case "$STATUS" in
  0)
    echo "[pre-push] seed.sql に変更がありました。コミットに追加します..."
    # seed.sql だけをコミットする（他にステージ済みの変更があっても巻き込まない）
    if ! git commit -q -m "[update] seed.sql を最新のDBデータで更新" -- "$SEED"; then
      restore_and_continue "seed.sql のコミットに失敗したため，seed.sql を元に戻しました"
    fi
    echo "[pre-push] seed.sql のコミットを追加しました"
    exit 0
    ;;
  1)
    restore_seed
    echo "[pre-push] seed.sql の差分に公開すべきでない内容がある可能性があるため，push を中止しました"
    echo "[pre-push] seed.sql は HEAD の状態に戻しました。手元 DB の該当データを見直してから再度 push してください"
    exit 1
    ;;
  *)
    restore_and_continue "seed.sql の差分を判定できないため，seed.sql はコミットしません"
    ;;
esac
HOOK
chmod +x "$HOOKS_DIR/pre-push"

echo "[setup-hooks] Git フックをセットアップしました（$HOOKS_DIR/pre-push）"
