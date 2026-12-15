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

if [ ! -f "$DUMP" ]; then exit 0; fi
if ! docker ps --format '{{.Names}}' 2>/dev/null | grep -q '^supabase_db_KarutaMatcher$'; then
  echo "[pre-push] Supabase DB が起動していないため seed.sql の更新をスキップします"
  exit 0
fi

# 手で編集中の seed.sql を書き出しで上書きしたり，HEAD に戻して消したりしない
if ! git diff --quiet HEAD -- "$SEED"; then
  echo "[pre-push] seed.sql に未コミットの変更があるため，seed.sql の更新をスキップします"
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
