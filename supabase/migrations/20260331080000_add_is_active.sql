-- players にアクティブ/非アクティブ状態を追加
alter table players add column is_active boolean not null default true;
