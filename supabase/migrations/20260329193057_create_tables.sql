-- grade_templates: 区分テンプレート定義
create table grade_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  org_id uuid
);

-- organizations: かるた会
create table organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  grade_template_id uuid references grade_templates(id)
);

-- grade_templates.org_id の外部キー（循環参照のため後から追加）
alter table grade_templates
  add constraint grade_templates_org_id_fkey
  foreign key (org_id) references organizations(id);

-- grade_options: テンプレートごとの区分選択肢
create table grade_options (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references grade_templates(id) on delete cascade,
  label text not null,
  sort_order integer not null default 0
);

-- players: 選手
create table players (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id),
  name text not null,
  grade_option_id uuid references grade_options(id) on delete set null,
  rank text not null default 'F',
  is_guest boolean not null default false,
  guest_org_name text,
  deleted_at timestamptz
);

-- matches: 対戦履歴
create table matches (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id),
  date date not null,
  match_no integer not null,
  player1_id uuid not null references players(id),
  player2_id uuid not null references players(id),
  winner_id uuid references players(id),
  card_diff integer,
  note text not null default ''
);

-- インデックス
create index idx_players_org_id on players(org_id);
create index idx_players_deleted_at on players(deleted_at);
create index idx_matches_org_id on matches(org_id);
create index idx_matches_date on matches(date);
