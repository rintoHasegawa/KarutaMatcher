-- ============================================================
-- リアルタイム共同編集の土台: かるた会ごとの Realtime チャンネル
-- ============================================================
-- 目的:
--   複数の人が同時に使っても画面が古いまま残らないよう，誰かが保存したら同じかるた会の
--   各画面に「変わった」ことを知らせ，自動で取り直させる．あわせて各画面を誰が開いているか
--   （Presence）を同じかるた会のメンバーに見せる．
--
-- 方式:
--   - かるた会ごとに 1 つの private チャンネル（トピック 'org:<かるた会 ID>'）を使う．
--     変更の通知（Broadcast）と在席（Presence）を同じチャンネルに載せる．
--     段階 2（下書きの共有）・段階 3（入力欄単位の共有）もこのチャンネルを使う想定
--   - 変更の通知は audit_logs への記録（20261216000000 の監査トリガー）を起点に DB から送る
--     （Broadcast from Database: realtime.send）．監査トリガーは選手・対戦・休み・団体戦・区分・
--     区分テンプレート・メンバー・かるた会の設定の全経路（service role の API・復元関数を含む）で
--     記録されるため，アプリ側で通知の呼び忘れが起きない
--   - postgres_changes（テーブルを publication に加える方式）は使わない．購読者ごとに RLS を
--     評価するため重く，行の中身まで配るため．通知には「どのテーブルが変わったか」だけを載せ，
--     中身はクライアントが既存の API（RLS・所属の検証あり）で取り直す
--   - realtime.send は realtime.messages に書き，コミット後に配信される（ロールバックした変更は届かない）．
--     送信に失敗しても realtime.send 内で警告にとどまり，本体の書き込みは失敗しない
--
-- 団体をまたいだ情報漏れの防止:
--   private チャンネルへの参加・受信・在席の送信は realtime.messages の RLS で判定される．
--   トピックの会 ID に対して is_org_member（所属の確認）が真のときだけ通す．
--   - SELECT（受信: Broadcast・Presence）: その会のメンバーのみ
--   - INSERT（送信）: Presence（在席）のみ，その会のメンバーのみ．クライアントからの Broadcast の
--     送信は今は許可しない（段階 2 で必要になったときに，書き込みロールに絞って追加する）
-- ============================================================

-- ------------------------------------------------------------
-- 1. トピックから会 ID を取り出す
-- ------------------------------------------------------------

/** Realtime のトピック 'org:<UUID>' から会 ID を取り出す（形が違えば NULL） */
CREATE FUNCTION public.realtime_topic_org_id(p_topic text)
RETURNS uuid
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_topic ~* '^org:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN pg_catalog.substr(p_topic, 5)::uuid
  END
$$;

COMMENT ON FUNCTION public.realtime_topic_org_id(text) IS
  'Realtime のトピック org:<かるた会 ID> から会 ID を取り出す（realtime.messages の RLS 用）';

-- 20260701090000 の ALTER DEFAULT PRIVILEGES で付いた EXECUTE を取り上げ，
-- RLS の評価で使う authenticated にだけ付ける（会 ID を取り出すだけで情報は返さない）
REVOKE EXECUTE ON FUNCTION public.realtime_topic_org_id(text)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.realtime_topic_org_id(text) TO authenticated;

-- ------------------------------------------------------------
-- 2. realtime.messages の RLS（private チャンネルの認可）
-- ------------------------------------------------------------

CREATE POLICY org_channel_member_receive ON realtime.messages
  FOR SELECT
  TO authenticated
  USING (
    realtime.messages.extension IN ('broadcast', 'presence')
    AND public.is_org_member(public.realtime_topic_org_id((SELECT realtime.topic())))
  );

CREATE POLICY org_channel_member_presence ON realtime.messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    realtime.messages.extension = 'presence'
    AND public.is_org_member(public.realtime_topic_org_id((SELECT realtime.topic())))
  );

-- ------------------------------------------------------------
-- 3. 変更の通知（audit_logs への記録を起点に送る）
-- ------------------------------------------------------------

/**
 * audit_logs に 1 行記録されるたびに呼ばれ，その会のチャンネルへ「どのテーブルが変わったか」を送る．
 * 対戦の一括保存・復元のように 1 トランザクションで多数の行が変わるときに通知が行の数だけ
 * 飛ばないよう，同じトランザクション内では（会・テーブル）ごとに 1 回だけ送る．
 */
CREATE FUNCTION public.realtime_notify_audit_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_key text := NEW.org_id::text || ':' || NEW.table_name;
  v_sent text := COALESCE(current_setting('app.realtime_notified', true), '');
BEGIN
  IF pg_catalog.strpos(v_sent, ',' || v_key || ',') > 0 THEN
    RETURN NULL;
  END IF;
  PERFORM pg_catalog.set_config(
    'app.realtime_notified',
    CASE WHEN v_sent = '' THEN ',' ELSE v_sent END || v_key || ',',
    true
  );

  -- 行の中身・操作者は載せない（受け取った画面は API で取り直す）
  PERFORM realtime.send(
    pg_catalog.jsonb_build_object('table', NEW.table_name),
    'db_change',
    'org:' || NEW.org_id::text,
    true
  );
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.realtime_notify_audit_change()
FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER realtime_notify_audit_change
  AFTER INSERT ON public.audit_logs
  FOR EACH ROW EXECUTE FUNCTION public.realtime_notify_audit_change();
