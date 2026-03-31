-- players にひらがな読み仮名カラムを追加（ソート用）
alter table players add column name_kana text not null default '';
