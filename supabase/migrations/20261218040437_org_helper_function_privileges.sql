-- ============================================================
-- 所属判定ヘルパー（is_org_member / current_user_role_in）の search_path 固定と実行権限の整理
-- ============================================================
-- 目的（Issue #267．Supabase advisors の警告への対応）:
--   - 2 関数は SECURITY DEFINER なのに search_path が固定されていなかった
--     （function_search_path_mutable）．呼び出し側の search_path に左右されないよう空に固定する．
--     本文は public.memberships・auth.uid() とスキーマ修飾済みのため，本文は変えない
--   - 20260701090000 の GRANT ALL ON ALL FUNCTIONS で anon（と PUBLIC）も実行できた．
--     auth.uid() を使うため anon では false / NULL を返すだけで実害は無いが，
--     SECURITY DEFINER 関数の作法として，ログイン済み（authenticated）にだけ付ける
--     （realtime_topic_org_id 等 20261218000000 と揃える）
--
-- RLS ポリシーの対象ロール:
--   2 関数を使う RLS ポリシーはすべて対象ロールが public（anon を含む）だった．
--   このまま anon の EXECUTE だけを外すと，未ログインのリクエストでポリシーの評価時に
--   関数を呼べず「権限エラー（42501）」になる．そこで 2 関数を使うポリシーの対象ロールを
--   authenticated に絞る（条件式は変えない）．anon に当てはまるポリシーが無くなるため，
--   未ログインのリクエストは今までどおり「データなし（0 行）」になる．
--   未ログインで 2 関数を使うポリシーを通す必要のある画面・API は無い
--   （招待の受諾・メンバー追加等は service role の API で行う）
--
-- 他の関数からの呼び出し:
--   get_audit_history / list_audit_operations 等・restore_audit_changes（SECURITY DEFINER）や
--   realtime.messages の RLS（TO authenticated）からも呼ばれる．SECURITY DEFINER 関数の中では
--   所有者（postgres）の権限で呼ぶため，anon からの EXECUTE を外しても影響しない．
--   service_role は 20260701090000 で付いた EXECUTE をそのまま残す（RLS は迂回するが，
--   直接呼ぶ処理を壊さないため）
-- ============================================================

-- ------------------------------------------------------------
-- 1. search_path を空に固定する
-- ------------------------------------------------------------

ALTER FUNCTION public.is_org_member(uuid) SET search_path = '';
ALTER FUNCTION public.current_user_role_in(uuid) SET search_path = '';

-- ------------------------------------------------------------
-- 2. 2 関数を使う RLS ポリシーの対象ロールを authenticated に絞る（条件式は変えない）
-- ------------------------------------------------------------

-- === organizations ===
ALTER POLICY "org_select" ON public.organizations TO authenticated;
ALTER POLICY "org_update" ON public.organizations TO authenticated;

-- === memberships ===
ALTER POLICY "memberships_select" ON public.memberships TO authenticated;
ALTER POLICY "memberships_update" ON public.memberships TO authenticated;
ALTER POLICY "memberships_delete" ON public.memberships TO authenticated;

-- === grade_templates ===
ALTER POLICY "grade_templates_select" ON public.grade_templates TO authenticated;
ALTER POLICY "grade_templates_insert" ON public.grade_templates TO authenticated;
ALTER POLICY "grade_templates_update" ON public.grade_templates TO authenticated;
ALTER POLICY "grade_templates_delete" ON public.grade_templates TO authenticated;

-- === grade_options ===
ALTER POLICY "grade_options_select" ON public.grade_options TO authenticated;
ALTER POLICY "grade_options_insert" ON public.grade_options TO authenticated;
ALTER POLICY "grade_options_update" ON public.grade_options TO authenticated;
ALTER POLICY "grade_options_delete" ON public.grade_options TO authenticated;

-- === players ===
ALTER POLICY "players_select" ON public.players TO authenticated;
ALTER POLICY "players_insert" ON public.players TO authenticated;
ALTER POLICY "players_update" ON public.players TO authenticated;
ALTER POLICY "players_delete" ON public.players TO authenticated;

-- === matches ===
ALTER POLICY "matches_select" ON public.matches TO authenticated;
ALTER POLICY "matches_insert" ON public.matches TO authenticated;
ALTER POLICY "matches_update" ON public.matches TO authenticated;
ALTER POLICY "matches_delete" ON public.matches TO authenticated;

-- === match_rests ===
ALTER POLICY "match_rests_select" ON public.match_rests TO authenticated;
ALTER POLICY "match_rests_insert" ON public.match_rests TO authenticated;
ALTER POLICY "match_rests_update" ON public.match_rests TO authenticated;
ALTER POLICY "match_rests_delete" ON public.match_rests TO authenticated;

-- === team_matches ===
ALTER POLICY "team_matches_select" ON public.team_matches TO authenticated;
ALTER POLICY "team_matches_insert" ON public.team_matches TO authenticated;
ALTER POLICY "team_matches_update" ON public.team_matches TO authenticated;
ALTER POLICY "team_matches_delete" ON public.team_matches TO authenticated;

-- === audit_logs ===
ALTER POLICY "audit_logs_select" ON public.audit_logs TO authenticated;

-- === invitations ===
ALTER POLICY "invitations_select" ON public.invitations TO authenticated;
ALTER POLICY "invitations_insert" ON public.invitations TO authenticated;
ALTER POLICY "invitations_update" ON public.invitations TO authenticated;

-- ------------------------------------------------------------
-- 3. 実行権限: PUBLIC と anon から外し，authenticated に付ける
-- ------------------------------------------------------------
-- 20260701090000 の GRANT ALL と関数作成時の既定（PUBLIC への EXECUTE）で付いた権限を外す．
-- service_role の EXECUTE は残す（上記「他の関数からの呼び出し」）

REVOKE EXECUTE ON FUNCTION public.is_org_member(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.current_user_role_in(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_org_member(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_role_in(uuid) TO authenticated;
