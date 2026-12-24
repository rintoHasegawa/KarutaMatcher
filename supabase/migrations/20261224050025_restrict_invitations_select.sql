-- ============================================================
-- invitations の閲覧を admin / master に限り，招待トークンは Data API から読ませない
-- ============================================================
-- 背景（Issue #370）:
--   invitations の SELECT のポリシーは，その会に所属しているかだけを見ていた．
--   そのため viewer・editor でも PostgREST を直接呼ぶと，招待先のメールアドレスと
--   招待トークン（token）を読めた．アプリにこの表を読む処理は無い．
--
-- 対処:
--   - SELECT のポリシー: その会の admin / master だけに許す
--   - token 列: アプリで使っていないため，admin / master を含む authenticated と anon の
--     誰にも読ませない．RLS は行しか絞れないので，列の権限で塞ぐ
--
-- 影響しないもの:
--   - INSERT（src/app/api/members/route.ts）: 追加した行を返させない（.select() を付けない）ため
--     SELECT の権限は要らない．返させるときは token 以外の列を指定する（`*` は権限エラーになる）
--   - 退会で invited_by を NULL にする処理（外部キーの ON DELETE SET NULL）: 表の所有者の権限で実行される
--   - service_role: 権限を変えない（token を含む全列を読める）
-- ============================================================

-- ALTER POLICY は指定した条件だけを差し替える（TO authenticated は変わらない）
ALTER POLICY "invitations_select" ON public.invitations
  USING (public.current_user_role_in(org_id) IN ('admin', 'master'));

-- 20260701090000 の GRANT ALL（と既定の権限）で，表全体の SELECT が付いている．
-- 表全体の SELECT があると列単位の REVOKE は効かないため，いったん外して読ませる列にだけ付け直す．
-- anon には当てはまるポリシーが無く，元から 1 行も読めないので付け直さない．
--
-- 注意: この表に列を足しても，authenticated には自動で見えない．読ませる列なら，
-- そのマイグレーションで GRANT SELECT (列名) も行う．表全体への GRANT SELECT / GRANT ALL
-- （ON ALL TABLES を含む）を後から実行すると，token がまた読めるようになるので行わない．
REVOKE SELECT ON public.invitations FROM anon, authenticated;
GRANT SELECT (id, org_id, email, role, invited_by, expires_at, accepted_at, created_at)
  ON public.invitations TO authenticated;
