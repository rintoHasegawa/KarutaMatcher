#!/bin/bash
# 共有のローカル DB を，今のワークツリーのマイグレーションと seed から作り直す（npm run db:sync．Issue #233）．
# ローカルの Supabase は全ワークツリーで 1 つを共有しているため，別のブランチのマイグレーションを当てると
# 他のワークツリーの DB も変わり，supabase migration up では戻せないことがある（版の改名等）．
# このコマンドは中身としては supabase db reset を実行するが，その前に次を表示して確認を取る．
#   1. 作り直しに使うもの（ブランチ・コミット・supabase/ の未コミットの変更）
#   2. 手元 DB に当たっているマイグレーションと，このワークツリーのマイグレーションの食い違い
#   3. 消えるデータ: seed.sql に書き出していない行（seed.sql の対象テーブル）と，全テーブル・ログインユーザーの件数
#      （seed.sql の形で書き出した今の DB を一時ファイルに残し，その場所を表示する）
#   4. 他のワークツリー: それぞれのマイグレーションとの食い違い（作り直すと，そちらから見て DB が食い違う）
# 使い方: npm run db:sync [-- --yes]
#   --yes（-y）: 確認を飛ばして作り直す．付けないときは標準入力から y を読む（読めなければ中止する）
# 終了コード: 0 = 作り直した，1 = 中止した・失敗した
set -uo pipefail

CONTAINER="supabase_db_KarutaMatcher"
MIGRATIONS_DIR="supabase/migrations"
SEED="supabase/seed.sql"
DUMP="scripts/dump-seed.sh"
P="[db:sync]"

ASSUME_YES=0
for arg in "$@"; do
  case "$arg" in
    -y|--yes) ASSUME_YES=1 ;;
    -h|--help)
      sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "$P 知らない引数です: $arg（使えるのは --yes だけです）" >&2
      exit 1
      ;;
  esac
done

TOP=$(git rev-parse --show-toplevel) || { echo "$P Git のリポジトリの中で実行してください" >&2; exit 1; }
cd "$TOP" || exit 1

if ! command -v supabase > /dev/null 2>&1; then
  echo "$P supabase CLI が見つかりません" >&2
  exit 1
fi
if ! docker ps --format '{{.Names}}' 2>/dev/null | grep -q "^${CONTAINER}\$"; then
  echo "$P ローカルの Supabase DB が起動していません．supabase start で起動してから実行してください" >&2
  exit 1
fi

# ディレクトリ直下のマイグレーションのファイル名から版（最初の "_" より前）を取り出す（1 行 1 版．昇順）
versions_in_dir() {
  local dir="$1"
  local f
  [ -d "$dir" ] || return 0
  for f in "$dir"/*.sql; do
    [ -f "$f" ] && printf '%s\n' "${f##*/}"
  done | sed -n 's|^\([0-9][0-9]*\)_.*\.sql$|\1|p' | sort
}

# 2 つの版の一覧の片方にだけあるものを空白区切りで出す（$3: left = 1 つ目にだけ，right = 2 つ目にだけ）
only_in() {
  local flag
  if [ "$3" = left ]; then flag=-23; else flag=-13; fi
  comm "$flag" <(printf '%s\n' "$1" | sed '/^$/d') <(printf '%s\n' "$2" | sed '/^$/d') | tr '\n' ' ' | sed 's/ $//'
}

psql_at() {
  docker exec -i "$CONTAINER" psql -U postgres -d postgres -X -q -At -F "$(printf '\t')" -v ON_ERROR_STOP=1 "$@"
}

BRANCH=$(git symbolic-ref --quiet --short HEAD 2>/dev/null || echo "（ブランチ無し: $(git rev-parse --short HEAD 2>/dev/null)）")
HEAD_SHORT=$(git rev-parse --short HEAD 2>/dev/null || echo "?")
FILE_VERSIONS=$(versions_in_dir "$MIGRATIONS_DIR")
FILE_COUNT=$(printf '%s\n' "$FILE_VERSIONS" | sed '/^$/d' | wc -l | tr -d ' ')

echo "$P 共有のローカル DB を，このワークツリーの supabase/ から作り直します（中身は supabase db reset）"
echo "$P   ワークツリー: $TOP"
echo "$P   ブランチ: $BRANCH（$HEAD_SHORT）．マイグレーション $FILE_COUNT 件 → seed（config.toml の [db.seed]）の順に当てます"
UNCOMMITTED=$(git status --porcelain --untracked-files=all -- supabase/ 2>/dev/null)
if [ -n "$UNCOMMITTED" ]; then
  echo "$P   注意: supabase/ に未コミットの変更があり，それも含めて作り直します（コミット済みの状態だけで作り直したいときは先に片付けてください）:"
  printf '%s\n' "$UNCOMMITTED" | head -n 10 | sed "s/^/$P     /"
fi

# --- 手元 DB に当たっているマイグレーションとの食い違い ---
echo ""
echo "$P [1/3] 手元 DB のマイグレーション"
if DB_VERSIONS=$(psql_at -c "SELECT version FROM supabase_migrations.schema_migrations ORDER BY version" 2>/dev/null < /dev/null); then
  DB_VERSIONS=$(printf '%s\n' "$DB_VERSIONS" | sed '/^$/d' | sort)
  if [ "$DB_VERSIONS" = "$FILE_VERSIONS" ]; then
    echo "$P   このワークツリーと一致しています（データを seed の状態に戻すだけになります）"
  else
    ONLY_DB=$(only_in "$DB_VERSIONS" "$FILE_VERSIONS" left)
    ONLY_FILES=$(only_in "$DB_VERSIONS" "$FILE_VERSIONS" right)
    echo "$P   このワークツリーと食い違っています"
    if [ -n "$ONLY_DB" ]; then echo "$P   DB にだけ当たっている（作り直すと無くなる）: $ONLY_DB"; fi
    if [ -n "$ONLY_FILES" ]; then echo "$P   DB に当たっていない（作り直すと当たる）: $ONLY_FILES"; fi
  fi
else
  echo "$P   確認できませんでした（schema_migrations を読めません）"
fi

# --- 消えるデータ ---
echo ""
echo "$P [2/3] 作り直すと消えるデータ（DB の中身はすべて消え，seed.sql の内容に置き換わります）"
SNAPSHOT=""
if [ -f "$DUMP" ] && [ -f "$SEED" ]; then
  SNAPSHOT=$(mktemp "${TMPDIR:-/tmp}/db-sync-snapshot.XXXXXX") || SNAPSHOT=""
fi
if [ -n "$SNAPSHOT" ] && bash "$DUMP" "$SNAPSHOT" > /dev/null 2> "$SNAPSHOT.err"; then
  rm -f "$SNAPSHOT.err"
  # seed.sql に無い INSERT 行（＝作り直すと消える，または seed.sql の内容に戻る行）をテーブルごとに数える
  LOST=$(comm -13 <(grep '^INSERT' "$SEED" | sort) <(grep '^INSERT' "$SNAPSHOT" | sort) \
    | sed -n 's/^INSERT INTO public\.\([A-Za-z0-9_]*\) .*/\1/p' | sort | uniq -c \
    | awk '{ printf "%s %s 行，", $2, $1 }' | sed 's/，$//')
  if [ -z "$LOST" ]; then
    echo "$P   seed.sql の対象テーブル（dump-seed.sh が書き出すもの）は，seed.sql と同じです"
    rm -f "$SNAPSHOT"
    SNAPSHOT=""
  else
    echo "$P   seed.sql に書き出していない行（追加・変更．作り直すと消える／seed.sql の内容に戻る）: $LOST"
    echo "$P   今の DB を seed.sql の形で書き出したもの: $SNAPSHOT"
    echo "$P   （残したいときは中止し，bash scripts/dump-seed.sh で seed.sql に書き出してから実行してください．"
    echo "$P    名前が verify- で始まる検証データは書き出されません．DB の構造がこのブランチと違うと，列の違いで全行が差分に出ることがあります）"
  fi
else
  if [ -n "$SNAPSHOT" ]; then
    echo "$P   seed.sql との比較はできませんでした（dump-seed.sh の失敗）:"
    sed '/^$/d' "$SNAPSHOT.err" 2>/dev/null | tail -n 3 | sed "s/^/$P     /"
    rm -f "$SNAPSHOT" "$SNAPSHOT.err"
    SNAPSHOT=""
  else
    echo "$P   seed.sql との比較はできませんでした（$DUMP または $SEED がありません）"
  fi
fi
# seed.sql の対象外のテーブル（所属・休み・変更履歴等）とログインユーザーも消える．件数を表示する
COUNT_SQL=$(cat <<'SQL'
SELECT n.nspname || '.' || c.relname,
       (xpath('/row/c/text()', query_to_xml(format('SELECT count(*) AS c FROM %I.%I', n.nspname, c.relname), false, true, '')))[1]::text
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE c.relkind IN ('r', 'p')
  AND (n.nspname = 'public' OR (n.nspname = 'auth' AND c.relname = 'users'))
ORDER BY 1;
SQL
)
if COUNTS=$(printf '%s\n' "$COUNT_SQL" | psql_at 2>/dev/null); then
  COUNTS_LINE=$(printf '%s\n' "$COUNTS" | awk -F '\t' '$2 != "" && $2 != "0" { printf "%s %s，", $1, $2 }' | sed 's/，$//')
  if [ -n "$COUNTS_LINE" ]; then
    echo "$P   今の DB の件数（作り直すと seed の分だけになる）: $COUNTS_LINE"
  fi
  echo "$P   auth.users（ログインしたユーザー）も消えるため，作り直した後はログインし直してください"
else
  echo "$P   テーブルごとの件数は確認できませんでした"
fi

# --- 他のワークツリー ---
echo ""
echo "$P [3/3] 他のワークツリーへの影響（ローカル DB は全ワークツリーで共有しています）"
OTHERS=0
CUR_PATH=""
CUR_BRANCH=""
report_worktree() {
  local path="$1" branch="$2" versions only_here only_there
  [ -n "$path" ] || return 0
  [ "$path" = "$TOP" ] && return 0
  [ -d "$path" ] || return 0
  OTHERS=$((OTHERS + 1))
  versions=$(versions_in_dir "$path/$MIGRATIONS_DIR")
  if [ "$versions" = "$FILE_VERSIONS" ]; then
    echo "$P   $path（$branch）: マイグレーションは同じです（データは作り直しの影響を受けます）"
    return 0
  fi
  only_here=$(only_in "$FILE_VERSIONS" "$versions" left)
  only_there=$(only_in "$FILE_VERSIONS" "$versions" right)
  echo "$P   $path（$branch）: マイグレーションが食い違います．作り直した後は，そちらから見て DB が食い違います"
  if [ -n "$only_here" ]; then echo "$P     こちらにだけある: $only_here"; fi
  if [ -n "$only_there" ]; then echo "$P     そちらにだけある: $only_there"; fi
}
while IFS= read -r line; do
  case "$line" in
    "worktree "*) report_worktree "$CUR_PATH" "$CUR_BRANCH"; CUR_PATH=${line#worktree }; CUR_BRANCH="ブランチ無し" ;;
    "branch refs/heads/"*) CUR_BRANCH=${line#branch refs/heads/} ;;
  esac
done < <(git worktree list --porcelain 2>/dev/null)
report_worktree "$CUR_PATH" "$CUR_BRANCH"
if [ "$OTHERS" -eq 0 ]; then
  echo "$P   他のワークツリーはありません"
else
  echo "$P   そちらで作業を再開するときは，そちらで npm run db:sync を実行すると，そちらの状態に作り直せます"
fi

# --- 確認 ---
echo ""
if [ "$ASSUME_YES" -ne 1 ]; then
  printf '%s 共有のローカル DB を作り直します．元には戻せません．続けますか？ [y/N] ' "$P"
  ANSWER=""
  read -r ANSWER || ANSWER=""
  case "$ANSWER" in
    y|Y|yes|YES) ;;
    *)
      echo ""
      echo "$P 中止しました（DB は変更していません）"
      exit 1
      ;;
  esac
fi

echo "$P supabase db reset を実行しています..."
if ! supabase db reset < /dev/null; then
  echo "$P supabase db reset が失敗しました．出力を確かめてください（DB が途中の状態の可能性があります）" >&2
  exit 1
fi

# 作り直した後のマイグレーションを確かめる
if AFTER=$(psql_at -c "SELECT version FROM supabase_migrations.schema_migrations ORDER BY version" 2>/dev/null < /dev/null); then
  AFTER=$(printf '%s\n' "$AFTER" | sed '/^$/d' | sort)
  if [ "$AFTER" = "$FILE_VERSIONS" ]; then
    echo "$P 作り直しました．手元 DB のマイグレーションはこのワークツリー（$BRANCH）と一致しています"
  else
    echo "$P 警告: 作り直しましたが，手元 DB のマイグレーションがこのワークツリーと一致しません．出力を確かめてください"
  fi
else
  echo "$P 作り直しました（マイグレーションの一致は確認できませんでした）"
fi
if [ -n "$SNAPSHOT" ]; then
  echo "$P 作り直す前の DB を seed.sql の形で書き出したもの: $SNAPSHOT"
fi
exit 0
