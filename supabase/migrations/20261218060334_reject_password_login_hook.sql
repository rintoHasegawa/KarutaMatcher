-- ============================================================
-- パスワードのログインによるトークンの発行を拒否する（Custom Access Token Hook）
-- ============================================================
-- 目的（Issue #189．docs/05_TECH/TECH_01_MCPサーバー設計.md「パスワードのログインの拒否」）:
--   AI クライアント（OAuth のトークン）は Supabase Auth の PUT /auth/v1/user でパスワードを設定でき，
--   そのパスワードでログイン（grant_type=password）すると client_id の無い通常のトークンが得られる．
--   このトークンには書き込み拒否（20261218054913_oauth_client_read_only.sql）が効かないため，
--   「読み取り専用」を外れて書き込める．アプリはパスワードのログインを使っていない（SPEC_02「認証方式」）が，
--   招待メール・マジックリンクのためにメールのプロバイダは無効にできない．そこで，アクセストークンを
--   発行する直前に呼ばれる Custom Access Token Hook で，パスワードのログインに由来する発行を拒否する．
--
-- 拒否する条件（どちらか）:
--   1. authentication_method が 'password'（パスワードのログイン．メールアドレス・電話番号とも）
--   2. claims.amr にパスワード（method = 'password'）がある
--      リフレッシュでは authentication_method が 'token_refresh' になり，元の認証方式は amr に残る．
--      フックを有効にする前に作られたパスワードのセッションをリフレッシュで延命させないため
--
-- それ以外（Google・マジックリンク・招待・OAuth サーバーのトークン交換とリフレッシュ等）は，
-- event の claims を変えずに返す（OAuth のトークンの client_id 等をそのまま残す）．
--
-- 有効化は supabase/config.toml の [auth.hook.custom_access_token]．フックの関数が無い状態で
-- 有効にするとトークンを発行できなくなる（ログインできなくなる）ため，このマイグレーションを
-- 当ててから設定を反映する（staging・本番は Config Push の前．docs/02_ENV/ENV_03）．
-- ============================================================

/**
 * Custom Access Token Hook．パスワードのログインに由来するトークンなら 403 のエラーを返して発行を拒否し，
 * それ以外は event をそのまま返す（クレームは変えない）．
 * 呼ぶのは Supabase Auth（supabase_auth_admin）だけ．
 */
CREATE FUNCTION public.reject_password_login_access_token(event jsonb)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN event ->> 'authentication_method' = 'password'
      OR COALESCE(event -> 'claims' -> 'amr', '[]'::jsonb) @> '[{"method": "password"}]'::jsonb
    THEN jsonb_build_object(
      'error', jsonb_build_object(
        'http_code', 403,
        'message', 'Password sign-in is disabled. Use Google or the email link to sign in.'
      )
    )
    ELSE event
  END
$$;

COMMENT ON FUNCTION public.reject_password_login_access_token(jsonb) IS
  'Custom Access Token Hook: パスワードのログインに由来するトークンの発行を拒否する（OAuth のトークンでパスワードを設定して書き込み権限を得る抜け道を塞ぐ）';

-- 20260701090000 の ALTER DEFAULT PRIVILEGES で付いた EXECUTE を外し，Supabase Auth だけが呼べるようにする
-- （public スキーマの関数は PostgREST の RPC で見えるため，利用者からは呼べないようにする）
REVOKE EXECUTE ON FUNCTION public.reject_password_login_access_token(jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA public TO supabase_auth_admin;
GRANT EXECUTE ON FUNCTION public.reject_password_login_access_token(jsonb) TO supabase_auth_admin;
