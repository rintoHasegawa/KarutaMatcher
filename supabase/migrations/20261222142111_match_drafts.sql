-- ============================================================
-- 対戦決定の下書き（参加者の選択・決めかけのペア）の共有（Issue #257．リアルタイム共同編集の段階 2）
-- ============================================================
-- 目的:
--   参加者の選択と対戦を決める画面の途中の状態は，これまでブラウザの sessionStorage にだけあり，
--   2 人で同時に決められず，端末を替える・タブを閉じると消えていた．かるた会ごとに 1 つの下書きを
--   DB に持ち，誰かの操作が同じ会の全員の画面に反映されるようにする．
--
-- 方式:
--   - 下書きは会ごとに 1 行．中身（state）は 1 つの jsonb で，version による楽観ロックで書き換える．
--     古い version で書こうとした端末には最新の行を返し，端末が自分の操作を最新の状態に
--     適用し直して再送する（save_match_draft）．後から書いた人が先の人の操作を消さない
--   - 行は消さない．version は単調に増えることを前提に，画面が「新しい version だけを受け入れる」ため
--     （消して作り直すと 1 に戻り，古い内容を新しいと誤る）
--   - 確定（commit_match_draft）は，version の確認・試合番号の採番・対戦と団体戦と休みの作成・
--     下書きの片付けを 1 トランザクションで行う．2 人が同時に確定しても対戦は 1 組分だけ作られる
--   - SQL は state の中身を解釈しない（組み立てと検証は API が行う）．API が読んだ下書きと同じものを
--     確定することは version の一致で保証する
--
-- 変更履歴（監査ログ）:
--   下書きは記録しない（1 操作ごとに書き換わる一時的な状態で，変更履歴を埋めるため）．
--   確定で作られた対戦・団体戦・休みは，今までどおり各テーブルの監査トリガーが記録する．
-- ============================================================

-- ------------------------------------------------------------
-- 1. テーブル
-- ------------------------------------------------------------

CREATE TABLE public.match_drafts (
  org_id uuid PRIMARY KEY REFERENCES public.organizations(id) ON DELETE CASCADE,
  -- 書き換えるたびに 1 増える（楽観ロック・新旧の判定に使う）
  version bigint NOT NULL CHECK (version >= 1),
  -- 下書きが対象とする日（前の日の下書きを画面が空として扱うために使う）
  date date NOT NULL,
  -- 形は src/features/match-decision/utils/draft-state.ts の DraftState（API が検証する）
  state jsonb NOT NULL
    CONSTRAINT match_drafts_state_object CHECK (jsonb_typeof(state) = 'object')
    CONSTRAINT match_drafts_state_size CHECK (octet_length(state::text) <= 200000),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.match_drafts IS
  '対戦決定の下書き（会ごとに 1 行．確定前の参加者・ペア・休み等．変更履歴の対象外）';

-- 20260701090000 の既定の権限で全ロールに付いたものを整理する．
-- 行は消さないため DELETE は付けない（会の削除の CASCADE は権限に関わらず動く）．
-- service_role はテスト・検証の後始末で使うため既定のまま残す
REVOKE ALL ON public.match_drafts FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.match_drafts TO authenticated;

ALTER TABLE public.match_drafts ENABLE ROW LEVEL SECURITY;

-- viewer も下書きを読める（書けるのは editor 以上）
CREATE POLICY match_drafts_select ON public.match_drafts
  FOR SELECT TO authenticated
  USING (public.is_org_member(org_id));

CREATE POLICY match_drafts_insert ON public.match_drafts
  FOR INSERT TO authenticated
  WITH CHECK (public.current_user_role_in(org_id) IN ('admin', 'master', 'editor'));

CREATE POLICY match_drafts_update ON public.match_drafts
  FOR UPDATE TO authenticated
  USING (public.current_user_role_in(org_id) IN ('admin', 'master', 'editor'))
  WITH CHECK (public.current_user_role_in(org_id) IN ('admin', 'master', 'editor'));

-- AI クライアント（OAuth のトークン）からの書き込みを拒否する（20261218054913 と同じ 3 つ）
CREATE POLICY oauth_client_no_insert ON public.match_drafts AS RESTRICTIVE FOR INSERT TO public
  WITH CHECK (NOT (SELECT public.is_oauth_client_request()));
CREATE POLICY oauth_client_no_update ON public.match_drafts AS RESTRICTIVE FOR UPDATE TO public
  USING (NOT (SELECT public.is_oauth_client_request()))
  WITH CHECK (NOT (SELECT public.is_oauth_client_request()));
CREATE POLICY oauth_client_no_delete ON public.match_drafts AS RESTRICTIVE FOR DELETE TO public
  USING (NOT (SELECT public.is_oauth_client_request()));

-- ------------------------------------------------------------
-- 2. 下書きの保存（楽観ロック）
-- ------------------------------------------------------------

/**
 * 下書きを書き換える．p_expected_version は端末が最後に見た version（下書きがまだ無ければ 0）．
 *   - 一致すれば書き換えて { ok: true, version, updated_at } を返す
 *   - 一致しなければ（他の人が先に書いた）何も変えず，最新の行を
 *     { ok: false, version, date, state, updated_at } で返す（端末が 1 往復で最新を得て再送できる）
 * editor 未満・AI クライアント（OAuth のトークン）は match_draft_forbidden（42501）を RAISE する．
 * RLS だけに任せると UPDATE が 0 行になって「他の人が先に書いた」と区別できず，端末が再送を続けてしまう．
 */
CREATE FUNCTION public.save_match_draft(
  p_org_id uuid,
  p_expected_version bigint,
  p_date date,
  p_state jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_row public.match_drafts%ROWTYPE;
BEGIN
  IF public.is_oauth_client_request()
     OR COALESCE(public.current_user_role_in(p_org_id), '') NOT IN ('admin', 'master', 'editor') THEN
    RAISE EXCEPTION 'match_draft_forbidden' USING ERRCODE = '42501';
  END IF;

  IF p_expected_version = 0 THEN
    -- 2 人が同時に最初の下書きを作っても，片方だけが成功する
    INSERT INTO public.match_drafts (org_id, version, date, state, updated_by)
    VALUES (p_org_id, 1, p_date, p_state, auth.uid())
    ON CONFLICT (org_id) DO NOTHING
    RETURNING * INTO v_row;
  ELSE
    UPDATE public.match_drafts d
    SET version = d.version + 1,
        date = p_date,
        state = p_state,
        updated_by = auth.uid(),
        updated_at = now()
    WHERE d.org_id = p_org_id AND d.version = p_expected_version
    RETURNING * INTO v_row;
  END IF;

  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'version', v_row.version, 'updated_at', v_row.updated_at);
  END IF;

  SELECT * INTO v_row FROM public.match_drafts d WHERE d.org_id = p_org_id;
  -- 下書きが無いのに 0 以外の version を指定した（会を作り直した等）ときは，version 0 として返す
  RETURN jsonb_build_object(
    'ok', false,
    'version', COALESCE(v_row.version, 0),
    'date', v_row.date,
    'state', v_row.state,
    'updated_at', v_row.updated_at
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.save_match_draft(uuid, bigint, date, jsonb)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_match_draft(uuid, bigint, date, jsonb) TO authenticated;

-- ------------------------------------------------------------
-- 3. 確定（対戦の作成と下書きの片付け）
-- ------------------------------------------------------------

/**
 * 下書きを確定する（1 トランザクション）．下書きの行をロックして version を確かめ，その日の次の試合番号で
 * 団体戦・対戦・休みを作り，下書きを p_next_state に置き換えて version を 1 進める．
 *   - p_pairs: [{ player1_id, player2_id, player1_rank, player2_rank, note, team_match_id | null }]
 *   - p_teams: [{ id, team1_name, team2_name }]（id は API が決め，p_pairs の team_match_id から指す）
 *   - p_rest_player_id: 休みの選手（いなければ NULL）
 * version が違えば（他の人が先に変更・確定した）match_draft_conflict を RAISE して何も作らない．
 * 同時に 2 回呼ばれても，後の 1 回はロックの解放後に新しい version を見て必ず conflict になる．
 * 権限が無ければ match_draft_forbidden（42501）．どの失敗でも全体が取り消される．
 * 書き込みはすべて利用者の権限で行うため，各テーブルの RLS がそのまま効く．
 * 戻り値: { match_no, version, updated_at }
 */
CREATE FUNCTION public.commit_match_draft(
  p_org_id uuid,
  p_expected_version bigint,
  p_date date,
  p_pairs jsonb,
  p_teams jsonb,
  p_rest_player_id uuid,
  p_next_state jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_version bigint;
  v_match_no integer;
  v_updated_at timestamptz;
BEGIN
  IF public.is_oauth_client_request()
     OR COALESCE(public.current_user_role_in(p_org_id), '') NOT IN ('admin', 'master', 'editor') THEN
    RAISE EXCEPTION 'match_draft_forbidden' USING ERRCODE = '42501';
  END IF;

  IF jsonb_array_length(p_pairs) = 0 THEN
    RAISE EXCEPTION 'match_draft_no_pairs';
  END IF;

  SELECT d.version INTO v_version
  FROM public.match_drafts d
  WHERE d.org_id = p_org_id
  FOR UPDATE;
  IF v_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'match_draft_conflict';
  END IF;

  -- fetchNextMatchNo（src/lib/supabase/match.ts）と同じ定義．下書きの行のロックの内側で採番する
  SELECT COALESCE(max(m.match_no), 0) + 1 INTO v_match_no
  FROM public.matches m
  WHERE m.org_id = p_org_id AND m.date = p_date;

  INSERT INTO public.team_matches (id, org_id, date, team1_name, team2_name, updated_by)
  SELECT t.id, p_org_id, p_date, t.team1_name, t.team2_name, auth.uid()
  FROM jsonb_to_recordset(p_teams) AS t(id uuid, team1_name text, team2_name text);

  INSERT INTO public.matches (
    org_id, date, match_no, player1_id, player2_id, player1_rank, player2_rank, note, team_match_id, updated_by
  )
  SELECT p_org_id, p_date, v_match_no, p.player1_id, p.player2_id, p.player1_rank, p.player2_rank,
         COALESCE(p.note, ''), p.team_match_id, auth.uid()
  FROM jsonb_to_recordset(p_pairs) AS p(
    player1_id uuid, player2_id uuid, player1_rank text, player2_rank text, note text, team_match_id uuid
  );

  IF p_rest_player_id IS NOT NULL THEN
    -- 対戦だけが消えて休みが残っている番号に当たることがあるため，あれば置き換える
    INSERT INTO public.match_rests (org_id, date, match_no, player_id, updated_by)
    VALUES (p_org_id, p_date, v_match_no, p_rest_player_id, auth.uid())
    ON CONFLICT (org_id, date, match_no)
    DO UPDATE SET player_id = EXCLUDED.player_id, updated_by = EXCLUDED.updated_by;
  END IF;

  UPDATE public.match_drafts d
  SET version = d.version + 1,
      date = p_date,
      state = p_next_state,
      updated_by = auth.uid(),
      updated_at = now()
  WHERE d.org_id = p_org_id
  RETURNING d.version, d.updated_at INTO v_version, v_updated_at;

  RETURN jsonb_build_object('match_no', v_match_no, 'version', v_version, 'updated_at', v_updated_at);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.commit_match_draft(uuid, bigint, date, jsonb, jsonb, uuid, jsonb)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.commit_match_draft(uuid, bigint, date, jsonb, jsonb, uuid, jsonb)
TO authenticated;

-- ------------------------------------------------------------
-- 4. 変更の通知
-- ------------------------------------------------------------

/**
 * 下書きが変わったことを，その会のチャンネル（org:<会 ID>）へ version だけで知らせる．
 * 中身は載せない（受け取った画面が API で取り直す．外されたメンバーが受信を続けても中身は読めない）
 */
CREATE FUNCTION public.realtime_notify_match_draft_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM realtime.send(
    pg_catalog.jsonb_build_object('version', NEW.version),
    'draft_change',
    'org:' || NEW.org_id::text,
    true
  );
  RETURN NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.realtime_notify_match_draft_change()
FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER realtime_notify_match_draft_change
  AFTER INSERT OR UPDATE ON public.match_drafts
  FOR EACH ROW EXECUTE FUNCTION public.realtime_notify_match_draft_change();
