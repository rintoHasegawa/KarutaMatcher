-- ============================================================
-- 編集フォームの入力欄単位の共有（Issue #258．リアルタイム共同編集の段階 3）
-- ============================================================
-- 目的:
--   選手の編集・対戦履歴の編集・設定の入力途中の内容を，同じ画面を開いている人どうしで共有する．
--   あわせて，古い画面からの保存がほかの人の保存を上書きしないよう，保存時の衝突を検知する．
--
-- 方式:
--   - 入力途中の内容は DB に残さない（下書きのテーブルは作らない）．かるた会ごとの private チャンネル
--     （org:<かるた会 ID>．20261218000000）で，画面どうしが Broadcast で直接送り合う．
--     そのための送信の許可を，書き込みロール（admin / master / editor）に絞って足す
--   - 保存は「画面が編集を始めたときの保存済みの値」と今の値を，行をロックした中で比べてから書く．
--     選手・区分の名前は 1 行の更新なので，API が UPDATE の条件に元の値を付けて判定する（DB 関数は要らない）．
--     対戦の結果・組み合わせ・団体戦は複数の行にまたがるため，ここで DB 関数を作り，
--     1 か所でも衝突したら何も書かない
--
-- 送信の許可の範囲:
--   - viewer・会のメンバーでない人・AI クライアント（OAuth のトークン．20261218054913 の RESTRICTIVE
--     ポリシー）は送れない．受信は今までどおり会のメンバー全員
--   - Realtime は権限をチャンネルへの参加時（とトークンの更新時）に評価して保持するため，在席中に viewer へ
--     降格された人は，トークンが更新される（既定で 1 時間）か参加し直すまで送れる．送れるのは
--     ほかの人の画面の「入力途中の表示」だけで，保存は毎回 API と RLS が今の権限で判定する
--   - ポリシーではイベント名を絞れない（参加時の判定にイベント名は渡らない）．受け取る側は内容を信用せず，
--     形を検証する．DB 起点の db_change・draft_change を騙られても，起きるのは取り直しだけ
-- ============================================================

-- ------------------------------------------------------------
-- 1. クライアントからの Broadcast の送信（editor 以上）
-- ------------------------------------------------------------

CREATE POLICY org_channel_editor_broadcast ON realtime.messages
  FOR INSERT
  TO authenticated
  WITH CHECK (
    realtime.messages.extension = 'broadcast'
    AND public.current_user_role_in(public.realtime_topic_org_id((SELECT realtime.topic())))
      IN ('admin', 'master', 'editor')
  );

-- ------------------------------------------------------------
-- 2. 対戦の結果の保存（変えた欄だけ・衝突の検知つき）
-- ------------------------------------------------------------

/**
 * 対戦の結果（勝者・枚数差・備考）のうち，変えた欄だけを保存する（1 トランザクション）．
 *   p_changes: [{ id, player1_id, player2_id,
 *                 set: { winner_id?, card_diff?, note? }, expected: { 同じ欄の，編集を始めたときの値 } }]
 * 次のどれかがあれば何も書かずに { ok: false, conflicts: [{ id, field, current? }] } を返す．
 *   - field = 'match'  : 対戦が無い（削除された）
 *   - field = 'players': 組み合わせが変わった（左右の入れ替えだけなら変わっていないとみなす）
 *   - field = 欄の名前 : 今の値が expected と違い，保存しようとした値とも違う（current に今の値）
 * すべて書けたら { ok: true }．editor 未満・AI クライアントは match_save_forbidden（42501）．
 * 勝者がその対戦の選手か・枚数差の範囲は API が先に検証する（選手は player1_id・player2_id と一致することを
 * ここで確かめるため，検証の後に組み合わせが変わっても対戦者でない勝者は書かれない）
 */
CREATE FUNCTION public.save_match_results(p_org_id uuid, p_changes jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_change jsonb;
  v_row public.matches%ROWTYPE;
  v_current jsonb;
  v_field text;
  v_conflicts jsonb := '[]'::jsonb;
BEGIN
  IF public.is_oauth_client_request()
     OR COALESCE(public.current_user_role_in(p_org_id), '') NOT IN ('admin', 'master', 'editor') THEN
    RAISE EXCEPTION 'match_save_forbidden' USING ERRCODE = '42501';
  END IF;

  -- 同時に保存した 2 人が互いのロックを待ち合わないよう，ロックする順を ID の順に揃える
  FOR v_change IN
    SELECT c FROM jsonb_array_elements(p_changes) AS c ORDER BY c->>'id'
  LOOP
    SELECT * INTO v_row
    FROM public.matches m
    WHERE m.id = (v_change->>'id')::uuid AND m.org_id = p_org_id
    FOR UPDATE;

    IF NOT FOUND THEN
      v_conflicts := v_conflicts || jsonb_build_object('id', v_change->>'id', 'field', 'match');
      CONTINUE;
    END IF;

    IF NOT (
      (v_row.player1_id = (v_change->>'player1_id')::uuid AND v_row.player2_id = (v_change->>'player2_id')::uuid)
      OR (v_row.player1_id = (v_change->>'player2_id')::uuid AND v_row.player2_id = (v_change->>'player1_id')::uuid)
    ) THEN
      v_conflicts := v_conflicts || jsonb_build_object('id', v_change->>'id', 'field', 'players');
      CONTINUE;
    END IF;

    v_current := jsonb_build_object(
      'winner_id', v_row.winner_id, 'card_diff', v_row.card_diff, 'note', v_row.note
    );
    FOR v_field IN SELECT jsonb_object_keys(v_change->'set')
    LOOP
      IF v_current->v_field IS DISTINCT FROM v_change->'expected'->v_field
         AND v_current->v_field IS DISTINCT FROM v_change->'set'->v_field THEN
        v_conflicts := v_conflicts || jsonb_build_object(
          'id', v_change->>'id', 'field', v_field, 'current', v_current->v_field
        );
      END IF;
    END LOOP;
  END LOOP;

  IF jsonb_array_length(v_conflicts) > 0 THEN
    RETURN jsonb_build_object('ok', false, 'conflicts', v_conflicts);
  END IF;

  UPDATE public.matches m
  SET winner_id = CASE WHEN c->'set' ? 'winner_id' THEN (c->'set'->>'winner_id')::uuid ELSE m.winner_id END,
      card_diff = CASE WHEN c->'set' ? 'card_diff' THEN (c->'set'->>'card_diff')::integer ELSE m.card_diff END,
      note = CASE WHEN c->'set' ? 'note' THEN c->'set'->>'note' ELSE m.note END,
      updated_by = auth.uid()
  FROM jsonb_array_elements(p_changes) AS c
  WHERE m.id = (c->>'id')::uuid AND m.org_id = p_org_id;

  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.save_match_results(uuid, jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_match_results(uuid, jsonb) TO authenticated;

-- ------------------------------------------------------------
-- 3. 試合の組み合わせの保存（全体を 1 つの欄とみなす・衝突の検知つき）
-- ------------------------------------------------------------

/**
 * 1 試合の組み合わせ（選手の入れ替え・ペアの削除と追加・休み）を保存する（1 トランザクション）．
 *   p_expected: { pairs: { <対戦 ID>: [player1_id, player2_id] }, rest: 選手 ID | null }（編集を始めたときの全体）
 *   p_changes:  { deletes: [対戦 ID], updates: [{ id, player1_id, player2_id, player1_rank, player2_rank }],
 *                 inserts: [{ player1_id, player2_id, player1_rank, player2_rank }], rest: 選手 ID | null }
 * 今の組み合わせ・休みが p_expected と少しでも違えば，何も書かずに { ok: false, pairs, rest }（今の全体）を返す．
 * 書けたら { ok: true, remaining: 残ったペアの数 }．
 *   - 選手が変わったペアは結果（勝者・枚数差・備考）を消す．左右の入れ替えだけなら残す
 *   - ペアを消して空になった団体戦は消す
 *   - ペアが 1 組も残らなければ休みも消す（試合番号を詰めるのは呼び出し側）
 * editor 未満・AI クライアントは match_save_forbidden（42501）．選手がこの会の選手かは API が先に検証する
 */
CREATE FUNCTION public.save_match_pairings(
  p_org_id uuid,
  p_date date,
  p_match_no integer,
  p_expected jsonb,
  p_changes jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_pairs jsonb;
  v_rest uuid;
  v_new_rest uuid := (p_changes->>'rest')::uuid;
  v_team_ids uuid[];
  v_remaining integer;
BEGIN
  IF public.is_oauth_client_request()
     OR COALESCE(public.current_user_role_in(p_org_id), '') NOT IN ('admin', 'master', 'editor') THEN
    RAISE EXCEPTION 'match_save_forbidden' USING ERRCODE = '42501';
  END IF;

  -- 行のロックだけでは，同時に保存した人が足したペア・休みに気付けない（まだ無い行はロックできない）ため，
  -- 同じ試合への保存を順番に並べる
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_org_id::text || '/' || p_date::text || '/' || p_match_no::text, 0)
  );
  PERFORM 1 FROM public.matches m
  WHERE m.org_id = p_org_id AND m.date = p_date AND m.match_no = p_match_no
  ORDER BY m.id
  FOR UPDATE;

  SELECT COALESCE(jsonb_object_agg(m.id::text, jsonb_build_array(m.player1_id, m.player2_id)), '{}'::jsonb)
  INTO v_pairs
  FROM public.matches m
  WHERE m.org_id = p_org_id AND m.date = p_date AND m.match_no = p_match_no;

  SELECT r.player_id INTO v_rest
  FROM public.match_rests r
  WHERE r.org_id = p_org_id AND r.date = p_date AND r.match_no = p_match_no
  FOR UPDATE;

  IF v_pairs IS DISTINCT FROM p_expected->'pairs' OR v_rest IS DISTINCT FROM (p_expected->>'rest')::uuid THEN
    RETURN jsonb_build_object('ok', false, 'pairs', v_pairs, 'rest', v_rest);
  END IF;

  WITH deleted AS (
    DELETE FROM public.matches m
    WHERE m.org_id = p_org_id AND m.date = p_date AND m.match_no = p_match_no
      AND m.id IN (SELECT d::uuid FROM jsonb_array_elements_text(p_changes->'deletes') AS d)
    RETURNING m.team_match_id
  )
  SELECT array_agg(DISTINCT d.team_match_id) INTO v_team_ids
  FROM deleted d
  WHERE d.team_match_id IS NOT NULL;

  DELETE FROM public.team_matches t
  WHERE t.org_id = p_org_id
    AND t.id = ANY (v_team_ids)
    AND NOT EXISTS (SELECT 1 FROM public.matches m WHERE m.team_match_id = t.id);

  UPDATE public.matches m
  SET player1_id = u.player1_id,
      player2_id = u.player2_id,
      player1_rank = u.player1_rank,
      player2_rank = u.player2_rank,
      winner_id = CASE WHEN m.player1_id = u.player2_id AND m.player2_id = u.player1_id THEN m.winner_id END,
      card_diff = CASE WHEN m.player1_id = u.player2_id AND m.player2_id = u.player1_id THEN m.card_diff END,
      note = CASE WHEN m.player1_id = u.player2_id AND m.player2_id = u.player1_id THEN m.note ELSE '' END,
      updated_by = auth.uid()
  FROM jsonb_to_recordset(p_changes->'updates')
    AS u(id uuid, player1_id uuid, player2_id uuid, player1_rank text, player2_rank text)
  WHERE m.id = u.id AND m.org_id = p_org_id AND m.date = p_date AND m.match_no = p_match_no;

  INSERT INTO public.matches (
    org_id, date, match_no, player1_id, player2_id, player1_rank, player2_rank, note, updated_by
  )
  SELECT p_org_id, p_date, p_match_no, i.player1_id, i.player2_id, i.player1_rank, i.player2_rank, '', auth.uid()
  FROM jsonb_to_recordset(p_changes->'inserts')
    AS i(player1_id uuid, player2_id uuid, player1_rank text, player2_rank text);

  SELECT count(*) INTO v_remaining
  FROM public.matches m
  WHERE m.org_id = p_org_id AND m.date = p_date AND m.match_no = p_match_no;

  IF v_remaining = 0 OR v_new_rest IS NULL THEN
    DELETE FROM public.match_rests r
    WHERE r.org_id = p_org_id AND r.date = p_date AND r.match_no = p_match_no;
  ELSIF v_new_rest IS DISTINCT FROM v_rest THEN
    INSERT INTO public.match_rests (org_id, date, match_no, player_id, updated_by)
    VALUES (p_org_id, p_date, p_match_no, v_new_rest, auth.uid())
    ON CONFLICT (org_id, date, match_no)
    DO UPDATE SET player_id = EXCLUDED.player_id, updated_by = EXCLUDED.updated_by;
  END IF;

  RETURN jsonb_build_object('ok', true, 'remaining', v_remaining);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.save_match_pairings(uuid, date, integer, jsonb, jsonb)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_match_pairings(uuid, date, integer, jsonb, jsonb) TO authenticated;

-- ------------------------------------------------------------
-- 4. 団体戦の変更（画面で見ていた内容のままのときだけ）
-- ------------------------------------------------------------

/**
 * 団体戦のチーム名と含めるペアが，画面で見ていた内容（p_expected_*）のままのときだけ update_team_match で変更する．
 * 含めるペアは丸ごと置き換えるため，古い画面から保存すると，ほかの人が加えたペアを外してしまう．
 * 変わっていれば team_match_changed を RAISE して何も変えない．戻り値は update_team_match と同じ
 * （団体戦が無ければ NULL）
 */
CREATE FUNCTION public.update_team_match_if_unchanged(
  p_org_id uuid,
  p_team_match_id uuid,
  p_expected_team1_name text,
  p_expected_team2_name text,
  p_expected_match_ids uuid[],
  p_team1_name text DEFAULT NULL,
  p_team2_name text DEFAULT NULL,
  p_match_ids uuid[] DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_team public.team_matches%ROWTYPE;
  v_match_ids uuid[];
BEGIN
  SELECT * INTO v_team
  FROM public.team_matches t
  WHERE t.id = p_team_match_id AND t.org_id = p_org_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT COALESCE(array_agg(m.id ORDER BY m.id), '{}') INTO v_match_ids
  FROM public.matches m
  WHERE m.org_id = p_org_id AND m.team_match_id = p_team_match_id;

  IF v_team.team1_name <> p_expected_team1_name
     OR v_team.team2_name <> p_expected_team2_name
     OR v_match_ids <> ARRAY(SELECT DISTINCT x FROM unnest(p_expected_match_ids) AS x ORDER BY x) THEN
    RAISE EXCEPTION 'team_match_changed';
  END IF;

  RETURN public.update_team_match(p_org_id, p_team_match_id, p_team1_name, p_team2_name, p_match_ids);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.update_team_match_if_unchanged(uuid, uuid, text, text, uuid[], text, text, uuid[])
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_team_match_if_unchanged(uuid, uuid, text, text, uuid[], text, text, uuid[])
TO authenticated;
