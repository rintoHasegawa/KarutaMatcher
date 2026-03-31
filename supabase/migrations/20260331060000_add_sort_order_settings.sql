-- organizations にソート順設定を追加
-- JSON配列で保存（例: ["grade","name","rank"]）
alter table organizations add column match_sort_order jsonb not null default '["name","rank","grade"]';
alter table organizations add column statistics_sort_order jsonb not null default '["name","rank","grade"]';
