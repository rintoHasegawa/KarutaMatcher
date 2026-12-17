-- =============================================================
-- ローカル開発専用シード: db reset 後の再ログインを自動でテスト会に所属させる
-- =============================================================
-- 目的: `supabase db reset` は auth.users を含めてローカル DB を初期化するため，
--   次回 Google ログインで作られる新規ユーザーはどのかるた会にも所属せず，RLS により
--   何も見えなくなる．これを避けるため，新規 auth ユーザー作成時に自動で
--   public.users 行とテストかるた会への membership(master) を作成する．
--
-- 安全性:
--   - このファイルは config.toml の [db.seed].sql_paths 経由でローカルの
--     `db reset` 時のみ実行される．本番/リモートのマイグレーションには含まれない．
--   - トリガー本体は例外を握りつぶすため，万一失敗してもログイン自体は妨げない．
--   - seed.sql（scripts/dump-seed.sh の自動生成）とは別ファイルなので，seed 再生成で消えない．
--
-- どのかるた会にも所属していない新規ユーザーの画面(かるた会一覧 /organizations)を
-- ローカルで確認したいときは，このファイルを
-- config.toml の sql_paths から外すか，下の CREATE TRIGGER を消して db reset する．

create or replace function public.dev_autojoin_test_org()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  -- seed.sql のテストかるた会
  test_org_id constant uuid := 'c0000000-0000-0000-0000-000000000001';
begin
  if exists (select 1 from public.organizations where id = test_org_id) then
    insert into public.users (id) values (new.id)
      on conflict (id) do nothing;
    insert into public.memberships (user_id, org_id, role)
      values (new.id, test_org_id, 'master')
      on conflict (user_id, org_id) do nothing;
  end if;
  return new;
exception
  when others then
    -- ローカル便宜のためのベストエフォート．認証を絶対に妨げない
    return new;
end;
$$;

drop trigger if exists dev_autojoin_test_org on auth.users;
create trigger dev_autojoin_test_org
  after insert on auth.users
  for each row
  execute function public.dev_autojoin_test_org();
