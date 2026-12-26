-- ============================================================
-- Data API（PostgREST）から直接呼ばれても，画面・API と同じ範囲しか読み書きできないようにする
-- ============================================================
-- 背景:
--   ブラウザに配る publishable key と自分のログインのトークンがあれば，画面を通さず Supabase を直接呼べる．
--   20260701090000 の GRANT ALL と ALTER DEFAULT PRIVILEGES で，anon・authenticated が全テーブルの全操作の権限を
--   持っていたため，アプリの API では止めている次の操作が DB では通った．
--     - editor が区分テンプレートを追加・変更・削除する（仕様では master 以上）
--     - editor が選手を物理削除する（アプリは論理削除だけ）
--     - ほかの会の選手を指す対戦・休み・出欠の回答を作る
--     - viewer・editor がほかのメンバーの権限を読む（GET /api/members は master 以上）
--     - AI クライアント（OAuth）のトークンで，回答用 URL のトークン・招待先のメールアドレスを読む
--       （回答用 URL はログインせずに書き込めるので，読み取り専用の制限の抜け道になる）
--   また，既定の権限のため，後から足したテーブル・関数は書き忘れると公開された．
--
-- 方針:
--   - 既定は「権限なし」．アプリが使う操作だけを表ごとに GRANT する（足し忘れは公開ではなくエラーになる）
--   - anon にはテーブルの権限を一切付けない
--   - GRANT（どの操作ができるか）と RLS（どの行に対してか）の両方で絞る
--   - 期待する権限の一覧は supabase/tests/access-matrix.ts．DB と 1 つでも違えばテストが失敗する
-- ============================================================

-- ------------------------------------------------------------
-- 1. 既定の権限: 今後作るテーブル・関数は，明示して GRANT するまで anon・authenticated に使わせない
-- ------------------------------------------------------------
-- service_role（サーバーだけが持つ鍵）への既定の権限は変えない

ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;
-- 関数の EXECUTE は PostgreSQL の組み込みの既定で PUBLIC に付く．
-- これはスキーマを指定した REVOKE では外せないため，スキーマを指定せずに外す
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

-- ------------------------------------------------------------
-- 2. 今あるテーブルの権限を，アプリが使う操作だけにする
-- ------------------------------------------------------------
-- TRUNCATE は RLS の対象外，REFERENCES・TRIGGER・MAINTAIN はアプリで使わないので，どの表にも付けない

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;

GRANT SELECT, INSERT, UPDATE         ON public.attendance_answer_links TO authenticated;
GRANT SELECT                         ON public.attendance_choices      TO authenticated;
GRANT SELECT, DELETE                 ON public.attendance_responses    TO authenticated;
GRANT SELECT, INSERT, DELETE         ON public.attendance_sheets       TO authenticated;
GRANT SELECT                         ON public.audit_logs              TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.grade_options           TO authenticated;
GRANT SELECT, INSERT, DELETE         ON public.grade_templates         TO authenticated;
GRANT SELECT, INSERT, UPDATE         ON public.match_drafts            TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.match_rests             TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.matches                 TO authenticated;
GRANT SELECT                         ON public.memberships             TO authenticated;
GRANT SELECT, UPDATE                 ON public.organizations           TO authenticated;
GRANT SELECT, INSERT, UPDATE         ON public.players                 TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.team_matches            TO authenticated;

-- invitations は招待トークン（token）を誰にも読ませないため，SELECT は列ごとに付ける（Issue #370）
GRANT INSERT ON public.invitations TO authenticated;
GRANT SELECT (id, org_id, email, role, invited_by, expires_at, accepted_at, created_at)
  ON public.invitations TO authenticated;

-- mcp_call_counts・mcp_write_permissions・users は利用者のトークンでは読み書きしない（権限を付けない）

-- ------------------------------------------------------------
-- 3. 使わなくなったポリシーを消し，残すポリシーを仕様のロールに揃える
-- ------------------------------------------------------------
-- 権限が無ければポリシーは効かないが，残すと「許している」ように読めるため消す

DROP POLICY "users_select" ON public.users;
DROP POLICY "users_insert" ON public.users;
DROP POLICY "players_delete" ON public.players;
DROP POLICY "grade_templates_update" ON public.grade_templates;
DROP POLICY "attendance_sheets_update" ON public.attendance_sheets;
DROP POLICY "attendance_choices_insert" ON public.attendance_choices;
DROP POLICY "attendance_choices_update" ON public.attendance_choices;
DROP POLICY "attendance_choices_delete" ON public.attendance_choices;
DROP POLICY "attendance_responses_insert" ON public.attendance_responses;
DROP POLICY "attendance_responses_update" ON public.attendance_responses;
DROP POLICY "attendance_answer_links_delete" ON public.attendance_answer_links;

-- 区分テンプレートの選択・変更・削除は master 以上（SPEC_02「権限ごとの操作範囲」）．区分（grade_options）は editor のまま
ALTER POLICY "grade_templates_insert" ON public.grade_templates
  WITH CHECK (public.current_user_role_in(org_id) IN ('admin', 'master'));
ALTER POLICY "grade_templates_delete" ON public.grade_templates
  USING (public.current_user_role_in(org_id) IN ('admin', 'master'));

-- メンバーの権限の一覧は master 以上（GET /api/members と同じ）．ほかの人は自分の所属だけを読める．
-- メンバー全員に見せてよい名前は，下の list_member_player_names で返す
ALTER POLICY "memberships_select" ON public.memberships
  USING (user_id = auth.uid() OR public.current_user_role_in(org_id) IN ('admin', 'master'));

-- AI クライアントのトークンでは，本人のロールに関わらず読ませない
CREATE POLICY "oauth_client_no_select" ON public.attendance_answer_links
  AS RESTRICTIVE FOR SELECT USING (NOT public.is_oauth_client_request());
CREATE POLICY "oauth_client_no_select" ON public.invitations
  AS RESTRICTIVE FOR SELECT USING (NOT public.is_oauth_client_request());

/**
 * かるた会のメンバーの利用者 ID と，結びついた選手の名前（未設定なら NULL）を返す．
 * 在席表示・変更履歴の名前に使う．権限（role）は返さない．会のメンバーでなければ 0 行
 */
CREATE FUNCTION public.list_member_player_names(p_org_id uuid)
RETURNS TABLE (user_id uuid, player_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT m.user_id, p.name
  FROM public.memberships m
  LEFT JOIN public.players p ON p.id = m.player_id
  WHERE m.org_id = p_org_id
    AND public.is_org_member(p_org_id);
$$;

REVOKE EXECUTE ON FUNCTION public.list_member_player_names(uuid) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.list_member_player_names(uuid) TO authenticated;

-- ------------------------------------------------------------
-- 4. 行のかるた会（org_id）の付け替えを拒否する
-- ------------------------------------------------------------
-- 2 つの会の editor は，どちらの会の RLS も満たすため，行を別の会へ移せた．付け替えを使う機能は無い．
-- grade_templates は grade_templates_reject_org_change（20261225075056）が既に拒否している．
-- grade_options の org_id はトリガーがテンプレートから決める．audit_logs は利用者が書き換えられない

CREATE FUNCTION public.reject_org_id_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'org_id_immutable' USING ERRCODE = '23514';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.reject_org_id_change() FROM PUBLIC, anon, authenticated, service_role;

DO $$
DECLARE
  v_table text;
BEGIN
  FOREACH v_table IN ARRAY ARRAY[
    'attendance_answer_links', 'attendance_choices', 'attendance_responses', 'attendance_sheets',
    'invitations', 'match_drafts', 'match_rests', 'matches', 'memberships', 'players', 'team_matches'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER reject_org_id_change BEFORE UPDATE OF org_id ON public.%I '
      'FOR EACH ROW WHEN (OLD.org_id IS DISTINCT FROM NEW.org_id) '
      'EXECUTE FUNCTION public.reject_org_id_change()', v_table);
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- 5. ほかの会の選手を指せないようにする
-- ------------------------------------------------------------
-- 選手だけの外部キーを，会も含む外部キーに置き換える（外部キーの検査は RLS を通らないため，会を含めないと
-- ほかの会の選手も指せる）．制約の名前は変えない．
-- 既にほかの会の選手を指している行があってもマイグレーションを止めないよう，NOT VALID で足す（今後の書き込みには
-- すぐ効く）．違反が無ければその場で検証済みにする．残っている行は次の SQL で見つけられる．
--   SELECT m.id FROM public.matches m JOIN public.players p ON p.id IN (m.player1_id, m.player2_id, m.winner_id)
--   WHERE p.org_id <> m.org_id;
--   SELECT r.id FROM public.match_rests r JOIN public.players p ON p.id = r.player_id WHERE p.org_id <> r.org_id;
--   SELECT r.id FROM public.attendance_responses r JOIN public.players p ON p.id = r.player_id WHERE p.org_id <> r.org_id;

ALTER TABLE public.matches
  DROP CONSTRAINT matches_player1_id_fkey,
  DROP CONSTRAINT matches_player2_id_fkey,
  DROP CONSTRAINT matches_winner_id_fkey,
  ADD CONSTRAINT matches_player1_id_fkey
    FOREIGN KEY (player1_id, org_id) REFERENCES public.players (id, org_id) NOT VALID,
  ADD CONSTRAINT matches_player2_id_fkey
    FOREIGN KEY (player2_id, org_id) REFERENCES public.players (id, org_id) NOT VALID,
  ADD CONSTRAINT matches_winner_id_fkey
    FOREIGN KEY (winner_id, org_id) REFERENCES public.players (id, org_id) NOT VALID;

ALTER TABLE public.match_rests
  DROP CONSTRAINT match_rests_player_id_fkey,
  ADD CONSTRAINT match_rests_player_id_fkey
    FOREIGN KEY (player_id, org_id) REFERENCES public.players (id, org_id) NOT VALID;

ALTER TABLE public.attendance_responses
  DROP CONSTRAINT attendance_responses_player_id_fkey,
  ADD CONSTRAINT attendance_responses_player_id_fkey
    FOREIGN KEY (player_id, org_id) REFERENCES public.players (id, org_id)
    ON DELETE SET NULL (player_id) NOT VALID;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.conrelid::regclass AS tbl, c.conname
    FROM pg_constraint c
    WHERE c.connamespace = 'public'::regnamespace AND c.contype = 'f' AND NOT c.convalidated
  LOOP
    BEGIN
      EXECUTE format('ALTER TABLE %s VALIDATE CONSTRAINT %I', r.tbl, r.conname);
    EXCEPTION WHEN foreign_key_violation THEN
      RAISE WARNING '% の % に，ほかの会の選手を指す行が残っています', r.tbl, r.conname;
    END;
  END LOOP;
END;
$$;
