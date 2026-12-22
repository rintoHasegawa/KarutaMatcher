-- ============================================================
-- 出欠の 3 テーブルのポリシーの対象ロールを authenticated に絞る（Issue #285）
-- ============================================================
-- 目的:
--   #267（20261218040437_org_helper_function_privileges.sql）で，所属判定ヘルパー
--   is_org_member・current_user_role_in から anon の EXECUTE を取り上げ，2 関数を使う
--   RLS ポリシーを TO authenticated に絞った（SPEC_02「マルチテナント」）．
--   その後に入った 20261218044442_attendance_sheets.sql の 12 件は TO が無く，
--   対象ロールが public（anon を含む）のままだったため，規則にそろえる（条件式は変えない）．
--
-- 実害が無かった理由と，それでも直す理由:
--   3 テーブルのテーブル権限は authenticated・service_role にだけ付いており，anon は
--   ポリシーの評価より前にテーブル権限で拒否される．ただし将来 anon にテーブル権限を付けると，
--   「0 行」ではなく関数の権限エラー（42501）になるため，他のテーブルと同じ形にしておく．
--
-- 検査: supabase/tests/org_helper_functions.test.ts が public スキーマの 2 関数を使う
--   ポリシーをすべて対象ロール {authenticated} か確かめる（テーブルを列挙しない）．
-- ============================================================

-- === attendance_sheets ===
ALTER POLICY "attendance_sheets_select" ON public.attendance_sheets TO authenticated;
ALTER POLICY "attendance_sheets_insert" ON public.attendance_sheets TO authenticated;
ALTER POLICY "attendance_sheets_update" ON public.attendance_sheets TO authenticated;
ALTER POLICY "attendance_sheets_delete" ON public.attendance_sheets TO authenticated;

-- === attendance_choices ===
ALTER POLICY "attendance_choices_select" ON public.attendance_choices TO authenticated;
ALTER POLICY "attendance_choices_insert" ON public.attendance_choices TO authenticated;
ALTER POLICY "attendance_choices_update" ON public.attendance_choices TO authenticated;
ALTER POLICY "attendance_choices_delete" ON public.attendance_choices TO authenticated;

-- === attendance_responses ===
ALTER POLICY "attendance_responses_select" ON public.attendance_responses TO authenticated;
ALTER POLICY "attendance_responses_insert" ON public.attendance_responses TO authenticated;
ALTER POLICY "attendance_responses_update" ON public.attendance_responses TO authenticated;
ALTER POLICY "attendance_responses_delete" ON public.attendance_responses TO authenticated;
