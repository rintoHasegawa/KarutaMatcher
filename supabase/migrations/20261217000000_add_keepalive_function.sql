-- ============================================================
-- 無料プランの一時停止を防ぐ定期アクセス用の関数（Issue #211）
-- ============================================================
-- 目的:
--   Supabase の無料プランは利用の少ない状態が 7 日程度続くとプロジェクトを一時停止する．
--   GitHub Actions（.github/workflows/supabase-keepalive.yml）が 3 日ごとに
--   Data API（POST /rest/v1/rpc/keepalive）を publishable key（anon ロール）で呼び，
--   DB へのアクセスを発生させる．
--
-- 方針:
--   - テーブルには触れない（何も読み書きしない）．DB の現在時刻を返すだけ
--   - SECURITY INVOKER（既定）で動かす．呼び出し元（anon）の権限で足りるため DEFINER にしない
--   - search_path を空に固定する（Security Advisor の function_search_path_mutable 対策．
--     関数内の名前は pg_catalog で修飾する）
--   - 20260701090000 の ALTER DEFAULT PRIVILEGES で anon / authenticated / service_role に
--     EXECUTE が付くため，いったんすべて取り上げ，定期アクセスで使う anon にだけ付ける
-- ============================================================

CREATE FUNCTION public.keepalive()
RETURNS timestamptz
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$ SELECT pg_catalog.now() $$;

COMMENT ON FUNCTION public.keepalive() IS
  '無料プランの一時停止を防ぐ定期アクセス用（Issue #211）．何も読み書きせず DB の現在時刻を返す';

REVOKE EXECUTE ON FUNCTION public.keepalive()
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public.keepalive() TO anon;
