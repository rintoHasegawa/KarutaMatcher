#!/bin/bash
# DBの現在のデータを supabase/seed.sql に書き出す
# 循環参照（grade_templates ↔ organizations）を考慮した順序で出力
# 検証データ（名前が verify- で始まるかるた会・選手等とその従属行）は書き出さない．
# リポジトリは public で，seed.sql は pre-push フックで自動コミットされるため，
# ブラウザ検証の後始末漏れがそのまま公開されるのを防ぐ（Issue #180）．
# 使い方: bash scripts/dump-seed.sh [書き出し先]
#   書き出し先を省略すると supabase/seed.sql に書き出す．npm run db:sync（scripts/db-sync.sh）は，
#   作り直す前に seed.sql と比べるため一時ファイルに書き出す（Issue #233）
# auth スキーマ（auth.users 等）を参照する列（players.updated_by 等）は NULL にして書き出す．
# seed.sql には auth.users の行が無く，手元 DB のユーザーの ID を書き出すと，別の環境では参照先の無い
# seed になるため（Issue #247）．対象の列は固定のリストではなく，書き出し時に DB のカタログ（pg_constraint）
# から「書き出すテーブルで auth スキーマを参照する外部キー列」を引く．NOT NULL の列は NULL にできないため
# 書き出しを中止する．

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

# 書き出すテーブルで auth スキーマを参照する外部キー列を
# 「authref<TAB>テーブル<TAB>列の位置<TAB>列名<TAB>NOT NULL か(t/f)<TAB>列の数」で列挙する（Issue #247）．
# 列の位置・列の数は pg_dump の INSERT ... VALUES (...) の並び（削除済み・生成列を除く attnum 順）で数える．
TABLE_ARRAY=$(printf "'public.%s'," "${TABLES[@]}")
AUTH_REF_SQL=$(cat <<SQL
WITH cols AS (
  SELECT a.attrelid, a.attnum, a.attname, a.attnotnull,
         row_number() OVER (PARTITION BY a.attrelid ORDER BY a.attnum) AS pos,
         count(*) OVER (PARTITION BY a.attrelid) AS ncols
  FROM pg_attribute a
  WHERE a.attrelid = ANY (ARRAY[${TABLE_ARRAY%,}]::regclass[])
    AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
)
SELECT DISTINCT 'authref', c.relname, cols.pos, cols.attname, cols.attnotnull, cols.ncols
FROM pg_constraint con
JOIN cols ON cols.attrelid = con.conrelid AND cols.attnum = ANY (con.conkey)
JOIN pg_class c ON c.oid = con.conrelid
JOIN pg_class rc ON rc.oid = con.confrelid
JOIN pg_namespace rn ON rn.oid = rc.relnamespace
WHERE con.contype = 'f' AND rn.nspname = 'auth'
ORDER BY 2, 3;
SQL
)

# 除外対象と auth 参照列を 1 回の psql でまとめて引く（行の先頭の種別で見分ける）
EXCLUDED=$(printf '%s\n%s\n' "$EXCLUDE_SQL" "$AUTH_REF_SQL" \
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

NOT_NULL_AUTH_REFS=$(printf '%s\n' "$EXCLUDED" | awk -F '\t' '$1 == "authref" && $5 == "t" { print "  " $2 "." $4 }')
if [ -n "$NOT_NULL_AUTH_REFS" ]; then
  {
    echo "エラー: 書き出すテーブルに，auth スキーマ（auth.users 等）を参照する NOT NULL の列があります．"
    echo "seed.sql には auth.users の行が無く，NULL にもできないため書き出せません（seed.sql は更新していません）:"
    echo "$NOT_NULL_AUTH_REFS"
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

# pg_dump の INSERT 行の，auth スキーマを参照する列の値を NULL に置き換える（Issue #247）．
# VALUES (...) の中を，引用符（'...'．中の '' は引用符の外に出てすぐ戻るとみなせる）の外のカンマで区切る．
# 想定と違う行（列の並びを書いた INSERT・列の数が合わない・引用符が閉じていない）は，
# ID を書き出してしまわないよう中止する．
null_auth_refs() {
  local table="$1"
  local spec
  spec=$(printf '%s\n' "$EXCLUDED" | awk -F '\t' -v table="$table" '$1 == "authref" && $2 == table { print $3 "\t" $6 }')
  awk -v table="$table" -v spec="$spec" '
    function fail(msg) {
      print "エラー: " table " の auth 参照列を NULL にできません（" msg "）: " substr($0, 1, 80) > "/dev/stderr"
      exit 1
    }
    BEGIN {
      cnt = 0
      n = split(spec, lines, "\n")
      for (i = 1; i <= n; i++) {
        if (lines[i] == "") continue
        split(lines[i], f, "\t")
        nullpos[f[1] + 0] = 1
        ncols = f[2] + 0
        cnt++
      }
      prefix = "INSERT INTO public." table " VALUES ("
    }
    cnt == 0 || index($0, "INSERT") != 1 { print; next }
    {
      if (index($0, prefix) != 1) fail("想定外の INSERT の形")
      body = substr($0, length(prefix) + 1)
      if (substr(body, length(body) - 1) != ");") fail("行末が ); でない")
      body = substr(body, 1, length(body) - 2)
      nf = 0; start = 1; inq = 0; len = length(body)
      for (i = 1; i <= len; i++) {
        ch = substr(body, i, 1)
        if (ch == "\047") inq = !inq
        else if (ch == "," && !inq) { fields[++nf] = substr(body, start, i - start); start = i + 1 }
      }
      if (inq) fail("引用符が閉じていない")
      fields[++nf] = substr(body, start)
      if (nf != ncols) fail("列の数が " nf " で，カタログの " ncols " と合わない")
      out = ""
      for (k = 1; k <= nf; k++) {
        v = fields[k]
        if (k in nullpos) v = (k == 1 ? "NULL" : " NULL")
        out = out (k > 1 ? "," : "") v
      }
      print prefix out ");"
    }
  '
}

# 途中で失敗したときに書き出し先を中途半端な内容で上書きしないよう，一時ファイルに書いてから移す
TMP_SEED=$(mktemp)
trap 'rm -f "$TMP_SEED"' EXIT

{
  cat <<'HEADER'
-- =============================================================
-- シードデータ（自動生成: scripts/dump-seed.sh）
-- =============================================================

SET session_replication_role = 'replica';

HEADER

  for table in "${TABLES[@]}"; do
    echo "-- ${table}"
    { docker exec "$CONTAINER" pg_dump -U postgres -d postgres \
        --data-only --inserts --no-comments --rows-per-insert=1 \
        -t "public.${table}" 2>/dev/null \
        | grep '^INSERT' || true; } \
      | filter_excluded "$table" \
      | null_auth_refs "$table"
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

} > "$TMP_SEED"

# 既存のファイルの権限を保つため，移すのではなく中身を書き込む
cat "$TMP_SEED" > "$SEED_FILE"

# 「更新しました」とは言わない．中身が前と同じこともあり，pre-push が直後に出す「変更はありません」と食い違うため（Issue #250）
if [ $# -eq 0 ]; then
  echo "seed.sql に書き出しました"
else
  echo "${SEED_FILE} に書き出しました"
fi
