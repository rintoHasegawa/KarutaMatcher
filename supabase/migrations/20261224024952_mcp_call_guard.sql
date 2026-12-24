-- ============================================================
-- AI 連携（MCP）の呼び出し回数の制限と，連携解除後のトークンの即時停止
-- ============================================================
-- 目的（Issue #297．docs/05_TECH/TECH_01_MCPサーバー設計.md「呼び出しごとの確認」）:
--   - AI クライアントが短時間に大量に呼び出しても，アプリの関数と DB の負荷が膨らまないようにする．
--   - 連携を解除しても，発行済みのアクセストークンは署名と期限だけで検証されるため，期限（最大 1 時間）
--     まで /api/mcp を使えていた．解除するとその連携のセッション（auth.sessions の行）が消えることを
--     利用し，呼び出しのたびにセッションが残っているかを確かめて，すぐに止める．
--
-- 方式:
--   /api/mcp がリクエストごとに 1 回，利用者本人のトークンで register_mcp_call() を呼ぶ．
--   1 往復で両方を確かめるため，1 つの関数にまとめる．
--
-- 読み取り専用の担保（20261218054913）との関係:
--   AI クライアントのトークンでの書き込みは，今までどおりテーブルの RLS で全て拒否する．
--   回数の記録だけは，RLS を通らない SECURITY DEFINER のこの関数が行う．関数は引数を取らず，
--   書けるのは「自分の行の回数を規則どおりに増やす」ことだけで，利用者のデータには触れない．
-- ============================================================

-- ------------------------------------------------------------
-- 1. 回数のテーブル
-- ------------------------------------------------------------
-- 利用者ごとに 1 行を使い回す（時間帯ごとに行を足さないので，古い行の掃除が要らない）

CREATE TABLE public.mcp_call_counts (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  -- 数えている 1 分間の始まりと，その間の回数
  minute_start timestamptz NOT NULL,
  minute_count integer NOT NULL CHECK (minute_count >= 1),
  -- 数えている日（日本時間）と，その日の回数
  day date NOT NULL,
  day_count integer NOT NULL CHECK (day_count >= 1)
);

COMMENT ON TABLE public.mcp_call_counts IS
  'AI 連携（MCP）の呼び出し回数（利用者ごとに 1 行．register_mcp_call だけが書く．変更履歴の対象外）';

-- 20260701090000 の既定の権限で付いたものを取り上げる（利用者からは読み書きさせない）．
-- service_role はテスト・運用での確認に使うため明示して残す
REVOKE ALL ON public.mcp_call_counts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mcp_call_counts TO service_role;

-- 許可（PERMISSIVE）のポリシーを作らないので，anon・authenticated は 1 行も読み書きできない
ALTER TABLE public.mcp_call_counts ENABLE ROW LEVEL SECURITY;

-- AI クライアント（OAuth のトークン）からの書き込みを拒否する（20261218054913 と同じ 3 つ．全テーブル一律）
CREATE POLICY oauth_client_no_insert ON public.mcp_call_counts AS RESTRICTIVE FOR INSERT TO public
  WITH CHECK (NOT (SELECT public.is_oauth_client_request()));
CREATE POLICY oauth_client_no_update ON public.mcp_call_counts AS RESTRICTIVE FOR UPDATE TO public
  USING (NOT (SELECT public.is_oauth_client_request()))
  WITH CHECK (NOT (SELECT public.is_oauth_client_request()));
CREATE POLICY oauth_client_no_delete ON public.mcp_call_counts AS RESTRICTIVE FOR DELETE TO public
  USING (NOT (SELECT public.is_oauth_client_request()));

-- ------------------------------------------------------------
-- 2. 上限
-- ------------------------------------------------------------

/**
 * 利用者 1 人あたりの呼び出し回数の上限．値を変えるときは，この関数だけを CREATE OR REPLACE する．
 * register_mcp_call の引数にしないのは，利用者のトークンで REST API から直接呼んで緩められるため．
 */
CREATE FUNCTION public.mcp_call_limits(OUT per_minute integer, OUT per_day integer)
LANGUAGE sql
IMMUTABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT 60, 1000
$$;

REVOKE EXECUTE ON FUNCTION public.mcp_call_limits() FROM PUBLIC, anon, authenticated, service_role;

-- ------------------------------------------------------------
-- 3. 呼び出しの確認と記録
-- ------------------------------------------------------------

/**
 * MCP の呼び出し 1 回を確かめて数える．誰の・どの連携の呼び出しかは，引数ではなく JWT から取る．
 *
 * 戻り値（jsonb）:
 *   { status: 'ok' }                … 通してよい（回数を 1 増やした）
 *   { status: 'session_revoked' }   … トークンのセッションが無い（連携の解除等）．数えない
 *   { status: 'rate_limited', scope: 'minute' | 'day', limit, retry_after }
 *                                   … 上限に達している．retry_after は次に通るまでの秒数
 *
 * - 上限で断った呼び出しは数えない（1 分の上限に当たって再試行を続けた AI が，1 日の枠まで使い切らないように）
 * - 1 分は時計の分（毎分 0 秒），1 日は日本時間の 0 時で区切る
 * - AI クライアント（OAuth のトークン）以外は mcp_call_forbidden（42501）を RAISE する
 */
CREATE FUNCTION public.register_mcp_call()
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  c_time_zone constant text := 'Asia/Tokyo';
  v_user_id uuid := auth.uid();
  v_session_id uuid := NULLIF(auth.jwt() ->> 'session_id', '')::uuid;
  v_now timestamptz := clock_timestamp();
  v_minute timestamptz := date_trunc('minute', v_now);
  v_day date := (v_now AT TIME ZONE c_time_zone)::date;
  v_limits record;
  v_row public.mcp_call_counts%ROWTYPE;
  v_scope text;
  v_resets_at timestamptz;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_oauth_client_request() THEN
    RAISE EXCEPTION 'mcp_call_forbidden' USING ERRCODE = '42501';
  END IF;

  -- session_id が無いトークンも，解除を確かめられないため通さない
  IF NOT EXISTS (
    SELECT 1 FROM auth.sessions s WHERE s.id = v_session_id AND s.user_id = v_user_id
  ) THEN
    RETURN jsonb_build_object('status', 'session_revoked');
  END IF;

  SELECT * INTO v_limits FROM public.mcp_call_limits();

  -- 上限の判定と加算を 1 文で行う（同時に呼ばれても行のロックで順番に処理され，数え漏れも超過も起きない）．
  -- 新旧を = でなく > で比べるのは，ロック待ちの間に分・日が変わり，後の時刻の呼び出しが先に
  -- 記録されたとき，前の時間帯に戻して回数を消さないため
  INSERT INTO public.mcp_call_counts AS c (user_id, minute_start, minute_count, day, day_count)
  VALUES (v_user_id, v_minute, 1, v_day, 1)
  ON CONFLICT (user_id) DO UPDATE
  SET minute_start = GREATEST(c.minute_start, EXCLUDED.minute_start),
      minute_count = CASE WHEN EXCLUDED.minute_start > c.minute_start THEN 1 ELSE c.minute_count + 1 END,
      day = GREATEST(c.day, EXCLUDED.day),
      day_count = CASE WHEN EXCLUDED.day > c.day THEN 1 ELSE c.day_count + 1 END
  WHERE (EXCLUDED.minute_start > c.minute_start OR c.minute_count < v_limits.per_minute)
    AND (EXCLUDED.day > c.day OR c.day_count < v_limits.per_day);

  IF FOUND THEN
    RETURN jsonb_build_object('status', 'ok');
  END IF;

  -- 断った理由を調べる．両方に達しているときは，待つ時間の長い 1 日の方を伝える
  SELECT * INTO STRICT v_row FROM public.mcp_call_counts c WHERE c.user_id = v_user_id;
  IF v_row.day >= v_day AND v_row.day_count >= v_limits.per_day THEN
    v_scope := 'day';
    v_resets_at := (v_row.day + 1)::timestamp AT TIME ZONE c_time_zone;
  ELSE
    v_scope := 'minute';
    v_resets_at := v_row.minute_start + interval '1 minute';
  END IF;

  RETURN jsonb_build_object(
    'status', 'rate_limited',
    'scope', v_scope,
    'limit', CASE v_scope WHEN 'day' THEN v_limits.per_day ELSE v_limits.per_minute END,
    'retry_after', GREATEST(1, ceil(extract(epoch FROM v_resets_at - clock_timestamp()))::integer)
  );
END;
$$;

COMMENT ON FUNCTION public.register_mcp_call() IS
  'AI 連携（MCP）の呼び出しごとに，連携が解除されていないか・回数の上限内かを確かめて 1 回数える';

-- 20260701090000 の ALTER DEFAULT PRIVILEGES で付いた EXECUTE を取り上げ，authenticated にだけ付ける
REVOKE EXECUTE ON FUNCTION public.register_mcp_call() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.register_mcp_call() TO authenticated;
