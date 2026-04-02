#!/bin/bash
# DBの現在のデータを supabase/seed.sql に書き出す
# 循環参照（grade_templates ↔ organizations）を考慮した順序で出力

set -euo pipefail

CONTAINER="supabase_db_KarutaMatcher"
SEED_FILE="supabase/seed.sql"

# コンテナが起動しているか確認
if ! docker ps --format '{{.Names}}' | grep -q "^${CONTAINER}$"; then
  echo "エラー: Supabase DB コンテナが起動していません（supabase start を実行してください）" >&2
  exit 1
fi

# テーブル順序（循環参照対応: grade_templates → grade_options → organizations → UPDATE → players → matches）
TABLES=(grade_templates grade_options organizations players matches)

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
      | grep '^INSERT' || true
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

echo "seed.sql を更新しました"
