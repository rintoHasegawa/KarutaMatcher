-- 対戦時の級（rank）をスナップショットとして保存するカラムを追加
-- 級変更後も、過去の対戦履歴は対戦時点の級で表示される

ALTER TABLE matches
  ADD COLUMN player1_rank text,
  ADD COLUMN player2_rank text;

-- 既存データを現在の級でバックフィル（過去の正確な級は復元不可のため、ベストエフォート）
UPDATE matches
SET player1_rank = p1.rank
FROM players p1
WHERE matches.player1_id = p1.id
  AND matches.player1_rank IS NULL;

UPDATE matches
SET player2_rank = p2.rank
FROM players p2
WHERE matches.player2_id = p2.id
  AND matches.player2_rank IS NULL;

-- バックフィル後に NOT NULL 制約を設定
ALTER TABLE matches
  ALTER COLUMN player1_rank SET NOT NULL,
  ALTER COLUMN player1_rank SET DEFAULT 'F';

ALTER TABLE matches
  ALTER COLUMN player2_rank SET NOT NULL,
  ALTER COLUMN player2_rank SET DEFAULT 'F';
