#!/bin/bash
# Git フックのセットアップ
# Dev Container 構築時に自動実行される

set -euo pipefail

HOOKS_DIR=".git/hooks"

# .git がない場合はスキップ
if [ ! -d "$HOOKS_DIR" ]; then
  echo "[setup-hooks] .git/hooks が見つかりません。スキップします。"
  exit 0
fi

# pre-push フックを配置
cat > "$HOOKS_DIR/pre-push" << 'HOOK'
#!/bin/bash
set -euo pipefail
SCRIPT="scripts/dump-seed.sh"
if [ ! -f "$SCRIPT" ]; then exit 0; fi
if ! docker ps --format '{{.Names}}' | grep -q '^supabase_db_KarutaMatcher$'; then
  echo "[pre-push] Supabase DB が起動していないため seed.sql の更新をスキップします"
  exit 0
fi
echo "[pre-push] seed.sql を更新しています..."
bash "$SCRIPT"
if ! git diff --quiet supabase/seed.sql; then
  echo "[pre-push] seed.sql に変更がありました。コミットに追加します..."
  git add supabase/seed.sql
  git commit -m "[update] seed.sql を最新のDBデータで更新"
  echo "[pre-push] seed.sql のコミットを追加しました"
else
  echo "[pre-push] seed.sql に変更はありません"
fi
exit 0
HOOK
chmod +x "$HOOKS_DIR/pre-push"

echo "[setup-hooks] Git フックをセットアップしました"
