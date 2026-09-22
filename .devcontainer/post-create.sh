#!/bin/bash
# Dev Container 作成時の初期セットアップ（devcontainer.json の postCreateCommand から実行される）
# 各ステップは独立して実行し，1 つ失敗しても残りを続行する．最後に失敗したステップを一覧表示して非ゼロで終了する
# 再実行しても安全（冪等）なので，失敗したときはコンテナ内で `bash .devcontainer/post-create.sh` を再実行すればよい

set -uo pipefail
export DEBIAN_FRONTEND=noninteractive

# Supabase CLI は GitHub API（未認証は 60 回/時の制限あり）に依存しないよう版を固定する．上げるときはここを書き換える
SUPABASE_VERSION="2.117.0"

cd "$(dirname "$0")/.."

FAILED=()

step() {
  local name="$1"
  shift
  echo "==> [post-create] ${name}"
  if "$@"; then
    echo "<== [post-create] ${name}: OK"
  else
    echo "<== [post-create] ${name}: FAILED" >&2
    FAILED+=("${name}")
  fi
}

# apt リポジトリを追加してパッケージを入れる．失敗時はリストを消し，後続ステップの apt-get update を巻き込まない
install_from_apt_repo() {
  local list="$1" source_line="$2" package="$3"
  echo "${source_line}" | sudo tee "/etc/apt/sources.list.d/${list}" > /dev/null \
    && sudo apt-get update -qq \
    && sudo apt-get install -y -qq "${package}" \
    || { sudo rm -f "/etc/apt/sources.list.d/${list}"; return 1; }
}

fix_volume_owner() {
  sudo chown -R node:node /home/node/.claude /home/node/.config/gh /home/node/.config/gcloud
}

install_npm_packages() {
  [ -f package.json ] || return 0
  npm install
}

install_playwright_chromium() {
  [ -f package.json ] || return 0
  npx playwright install --with-deps chromium
}

install_supabase_cli() {
  curl -fsSL "https://github.com/supabase/cli/releases/download/v${SUPABASE_VERSION}/supabase_linux_amd64.tar.gz" \
    | sudo tar xz -C /usr/local/bin
}

install_gh() {
  local keyring=/usr/share/keyrings/githubcli-archive-keyring.gpg
  curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg | sudo dd of="${keyring}" 2>/dev/null \
    && sudo chmod go+r "${keyring}" \
    && install_from_apt_repo github-cli.list \
      "deb [arch=$(dpkg --print-architecture) signed-by=${keyring}] https://cli.github.com/packages stable main" gh
}

install_gcloud() {
  local keyring=/usr/share/keyrings/cloud.google.gpg
  curl -fsSL https://packages.cloud.google.com/apt/doc/apt-key.gpg | sudo gpg --dearmor --yes -o "${keyring}" \
    && install_from_apt_repo google-cloud-sdk.list \
      "deb [signed-by=${keyring}] https://packages.cloud.google.com/apt cloud-sdk main" google-cloud-cli
}

install_claude_code() {
  npm install -g @anthropic-ai/claude-code
}

setup_git_hooks() {
  bash scripts/setup-hooks.sh
}

step "named volume の所有者修正" fix_volume_owner
step "npm install" install_npm_packages
step "Playwright Chromium" install_playwright_chromium
step "Supabase CLI ${SUPABASE_VERSION}" install_supabase_cli
step "GitHub CLI" install_gh
step "Google Cloud CLI" install_gcloud
step "Claude Code" install_claude_code
step "Git フック" setup_git_hooks

if [ "${#FAILED[@]}" -gt 0 ]; then
  echo "" >&2
  echo "[post-create] 失敗したステップ: ${FAILED[*]}" >&2
  echo "[post-create] 上のログで原因を確認し，bash .devcontainer/post-create.sh を再実行してください" >&2
  exit 1
fi
echo "[post-create] すべてのステップが完了しました"
