-- 休み選手の記録テーブル
-- 奇数人数時に休みになった選手を記録し、休み回数の偏りを防ぐ

CREATE TABLE match_rests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id),
  date date NOT NULL,
  match_no integer NOT NULL,
  player_id uuid NOT NULL REFERENCES players(id),
  UNIQUE(org_id, date, match_no, player_id)
);
