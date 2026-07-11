-- ============================================================
-- 休みは 1 試合（= 1 つの org_id + date + match_no）あたり高々 1 名という
-- アプリの前提を DB 制約に昇格させる。
--
-- 従来の UNIQUE(org_id, date, match_no, player_id) は player_id まで含むため、
-- 「別選手への休み変更」を単純 upsert で表現できず、API 側で
-- delete → insert の 2 操作（非トランザクション）に頼っていた。
-- これを UNIQUE(org_id, date, match_no) に置き換えることで、
-- PUT /api/match-rests を単一 upsert（onConflict: org_id,date,match_no）で
-- 原子的に処理できるようにする。
-- ============================================================

-- 1. 新制約に違反する既存データの重複排除
--    同一 (org_id, date, match_no) に複数行がある場合、id 最小の 1 行だけ残す。
DELETE FROM match_rests a
USING match_rests b
WHERE a.org_id = b.org_id
  AND a.date = b.date
  AND a.match_no = b.match_no
  AND a.id > b.id;

-- 2. 旧 UNIQUE 制約を削除（インライン UNIQUE のため自動命名）
ALTER TABLE match_rests
  DROP CONSTRAINT IF EXISTS match_rests_org_id_date_match_no_player_id_key;

-- 3. 1 試合 1 休みを DB で保証する新 UNIQUE 制約を追加
ALTER TABLE match_rests
  ADD CONSTRAINT match_rests_org_id_date_match_no_key
  UNIQUE (org_id, date, match_no);
