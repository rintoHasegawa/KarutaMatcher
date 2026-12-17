#!/bin/bash
# DBの現在のデータを supabase/seed.sql に書き出す
# 循環参照（grade_templates ↔ organizations）を考慮した順序で出力
# 検証データ（名前が verify- で始まるかるた会・選手等とその従属行）は書き出さない．
# リポジトリは public で，seed.sql は pre-push フックで自動コミットされるため，
# ブラウザ検証の後始末漏れがそのまま公開されるのを防ぐ（Issue #180）．
# 使い方: bash scripts/dump-seed.sh [書き出し先]
#   書き出し先を省略すると supabase/seed.sql に書き出す．npm run db:sync（scripts/db-sync.sh）は，
#   作り直す前に seed.sql と比べるため一時ファイルに書き出す（Issue #233）

set -euo pipefail

CONTAINER="supabase_db_KarutaMatcher"
SEED_FILE="${1:-supabase/seed.sql}"

# コンテナが起動しているか確認
if ! docker ps --format '{{.Names}}' | grep -q "^${CONTAINER}$"; then
  echo "エラー: Supabase DB コンテナが起動していません（supabase start を実行してください）" >&2
  exit 1
fi

# テーブル順序（循環参照対応: grade_templates → grade_options → organizations → UPDATE → players → matches）
TABLES=(grade_templates grade_options organizations players matches)

# 除外する行（検証データと，それに従属する行）を「exclude<TAB>テーブル<TAB>id」で列挙する．
# 除外しない行が除外する行を参照している場合は「conflict<TAB>テーブル<TAB>id」を返す．
# その行を残すと参照先の無い seed になり，消すと検証データでない行まで失うため，書き出しを中止する．
EXCLUDE_SQL=$(cat <<'SQL'
WITH ex_org AS (
  SELECT id FROM public.organizations WHERE name LIKE 'verify-%'
), ex_gt AS (
  SELECT id FROM public.grade_templates
  WHERE name LIKE 'verify-%' OR org_id IN (SELECT id FROM ex_org)
), ex_go AS (
  SELECT id FROM public.grade_options
  WHERE label LIKE 'verify-%' OR template_id IN (SELECT id FROM ex_gt)
), ex_pl AS (
  SELECT id FROM public.players
  WHERE name LIKE 'verify-%' OR org_id IN (SELECT id FROM ex_org)
), ex_ma AS (
  SELECT id FROM public.matches
  WHERE org_id IN (SELECT id FROM ex_org)
     OR player1_id IN (SELECT id FROM ex_pl)
     OR player2_id IN (SELECT id FROM ex_pl)
     OR winner_id IN (SELECT id FROM ex_pl)
)
SELECT 'exclude', 'organizations', id FROM ex_org
UNION ALL SELECT 'exclude', 'grade_templates', id FROM ex_gt
UNION ALL SELECT 'exclude', 'grade_options', id FROM ex_go
UNION ALL SELECT 'exclude', 'players', id FROM ex_pl
UNION ALL SELECT 'exclude', 'matches', id FROM ex_ma
UNION ALL SELECT 'conflict', 'organizations', id FROM public.organizations
  WHERE id NOT IN (SELECT id FROM ex_org)
    AND grade_template_id IN (SELECT id FROM ex_gt)
UNION ALL SELECT 'conflict', 'players', id FROM public.players
  WHERE id NOT IN (SELECT id FROM ex_pl)
    AND grade_option_id IN (SELECT id FROM ex_go);
SQL
)

EXCLUDED=$(printf '%s\n' "$EXCLUDE_SQL" \
  | docker exec -i "$CONTAINER" psql -U postgres -d postgres -X -q -At -F "$(printf '\t')" -v ON_ERROR_STOP=1)

CONFLICTS=$(printf '%s\n' "$EXCLUDED" | awk -F '\t' '$1 == "conflict" { print "  " $2 " " $3 }')
if [ -n "$CONFLICTS" ]; then
  {
    echo "エラー: 検証データ（verify-）を参照している，検証データでない行があります．"
    echo "参照を外すか検証データを削除してから再実行してください（seed.sql は更新していません）:"
    echo "$CONFLICTS"
  } >&2
  exit 1
fi

# pg_dump の INSERT 行から，除外対象の id を先頭列に持つ行を取り除く．
# --rows-per-insert=1 なので 1 行 = 1 レコードで，対象テーブルはすべて id が先頭列．
filter_excluded() {
  local table="$1"
  local ids
  ids=$(printf '%s\n' "$EXCLUDED" | awk -F '\t' -v table="$table" '$1 == "exclude" && $2 == table { print $3 }')
  awk -v table="$table" -v ids="$ids" '
    BEGIN {
      n = split(ids, list, "\n")
      for (i = 1; i <= n; i++) if (list[i] != "") excluded[list[i]] = 1
      prefix = "INSERT INTO public." table " VALUES (\047"
    }
    index($0, prefix) == 1 {
      rest = substr($0, length(prefix) + 1)
      id = substr(rest, 1, index(rest, "\047") - 1)
      if (id in excluded) next
    }
    { print }
  '
}

{
  cat <<'HEADER'
-- =============================================================
-- シードデータ（自動生成: scripts/dump-seed.sh）
-- =============================================================

SET session_replication_role = 'replica';

HEADER

  for table in "${TABLES[@]}"; do
    echo "-- ${table}"
    docker exec "$CONTAINER" pg_dump -U postgres -d postgres \
      --data-only --inserts --no-comments --rows-per-insert=1 \
      -t "public.${table}" 2>/dev/null \
      | grep '^INSERT' \
      | filter_excluded "$table" || true
    echo ""
  done

  cat <<'FOOTER'
-- grade_templates に org_id を紐付け（循環参照解消）
UPDATE grade_templates SET org_id = organizations.id
  FROM organizations
  WHERE organizations.grade_template_id = grade_templates.id
    AND grade_templates.org_id IS NULL;

SET session_replication_role = 'origin';
FOOTER

} > "$SEED_FILE"

if [ $# -eq 0 ]; then
  echo "seed.sql を更新しました"
else
  echo "${SEED_FILE} に書き出しました"
fi
