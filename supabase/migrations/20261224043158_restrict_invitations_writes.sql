-- ============================================================
-- invitations の書き込みを制限し，招待した人（invited_by）の記録を信頼できるようにする
-- ============================================================
-- 背景（Issue #367）:
--   invitations の INSERT・UPDATE のポリシーは，その会の admin / master かどうかだけを見て，
--   invited_by を検査していなかった．そのため admin / master が PostgREST を直接呼ぶと，
--   他人の ID や NULL（退会した人を表す値）を入れたり，後から書き換えたりできた．
--
-- 対処:
--   - INSERT: invited_by が本人の ID のときだけ許す．アプリの唯一の書き込み経路
--     （src/app/api/members/route.ts．利用者の JWT で実行）は常に本人の ID を入れる
--   - UPDATE: ポリシーごと消す．アプリに更新する処理は無い．許可するポリシーが無い UPDATE は
--     RLS により常に拒否される（20261221085534_drop_memberships_update_delete_policies.sql と同じ考え方）
--
-- 退会で invited_by を NULL にする処理（外部キーの ON DELETE SET NULL）には影響しない．
-- 外部キーによる更新は表の所有者の権限で実行され，RLS の対象にならない．
-- ============================================================

-- ALTER POLICY は指定した条件だけを差し替える（TO authenticated は変わらない）
ALTER POLICY "invitations_insert" ON public.invitations
  WITH CHECK (
    public.current_user_role_in(org_id) IN ('admin', 'master')
    AND invited_by = auth.uid()
  );

DROP POLICY IF EXISTS "invitations_update" ON public.invitations;
