#!/bin/bash
# Git フックのセットアップ
# Dev Container 構築時に自動実行される．再実行すると既存の pre-push フックを入り口で置き換える

set -euo pipefail

# ワークツリーでは .git がファイルになるため，フックの置き場所は Git に尋ねる
# （--git-path hooks は共通の Git ディレクトリの hooks を返し，core.hooksPath の設定も反映する．
#   フックは全ワークツリーで共有される）
if ! HOOKS_DIR=$(git rev-parse --git-path hooks 2>/dev/null); then
  echo "[setup-hooks] Git リポジトリが見つかりません。スキップします。"
  exit 0
fi
mkdir -p "$HOOKS_DIR"

# pre-push フックの入り口を配置
# 本体は git で管理する scripts/hooks/pre-push（挙動の説明もそちら）．.git/hooks は git の管理外のため，
# 本体をここに写すと，本体を直してマージしても各環境で再実行するまで古いフックが動き続ける．
# 入り口は push しているワークツリーの本体を bash で実行するだけにし，本体の更新がマージ・pull で
# 反映されるようにする（Issue #206）．本体が無いブランチ（この変更より前のブランチ等）では何もせず push を通す
cat > "$HOOKS_DIR/pre-push" << 'HOOK'
#!/bin/bash
# scripts/setup-hooks.sh が生成する入り口（手で編集しない）．本体は scripts/hooks/pre-push
TOP=$(git rev-parse --show-toplevel 2>/dev/null) || { cat > /dev/null; exit 0; }
BODY="$TOP/scripts/hooks/pre-push"
if [ ! -f "$BODY" ]; then
  # 標準入力（push する ref の一覧）を読み捨ててから push を通す
  cat > /dev/null
  exit 0
fi
# 標準入力・引数はそのまま本体に渡す（実行権限に頼らず bash で呼ぶ）
exec bash "$BODY" "$@"
HOOK
chmod +x "$HOOKS_DIR/pre-push"

echo "[setup-hooks] Git フックをセットアップしました（$HOOKS_DIR/pre-push → scripts/hooks/pre-push）"
