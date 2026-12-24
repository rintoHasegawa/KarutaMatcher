-- ============================================================
-- AI 連携（MCP）の書き込み: 対戦の組み合わせの下書き
-- ============================================================
-- 目的（Issue #189 段階 3 の 2 回目．docs/05_TECH/TECH_01_MCPサーバー設計.md「組み合わせの下書き」）:
--   書き込みを許可された AI クライアントが，対戦の組み合わせを「対戦決定」の共有の下書き（match_drafts）に
--   入れられるようにする．確定・保存は人が画面で行い，AI には提供しない．
--
-- 方式（20261224052204_mcp_write_tools.sql と同じ）:
--   - match_drafts の RLS と，画面用の save_match_draft・commit_match_draft（AI を拒否する）は変えない．
--     AI 専用の SECURITY DEFINER 関数 mcp_save_match_draft だけを許し，認可も検証も関数の中で行う
--   - 下書きの中身（state）を jsonb のまま受け取らない．形の崩れた state が入ると全員の画面で下書きが
--     使えなくなるため，選手 ID 等の決まった引数を確かめて，関数の中で state を組み立てる
--   - 下書きは変更履歴に残らず，上書きすると元に戻せない．決めかけのペアか休みがある下書きは，利用者に見せた
--     時点の version（p_replace_version）が今の version と同じときだけ置き換える
-- ============================================================

/**
 * AI クライアントが，そのかるた会に書き込んでよいかを返す: { status: 'ok' | mcp_authorize_write の理由 }．
 * 組み合わせの計算（数秒）と利用者への確認の前に断るために使う（書く関数は，書くときにもう一度確かめる）
 */
CREATE FUNCTION public.mcp_check_write(p_org_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object('status', COALESCE(public.mcp_authorize_write(p_org_id), 'ok'))
$$;

/**
 * 下書きに，決めかけのペアか休みがあるか（内部用）．
 * 画面に出る内容で判定する: normalizeDraft（src/features/match-decision/utils/draft-state.ts）と同じく，
 * 今いない選手・参加者でない選手のペアと，参加者が偶数のときの休みは無いものとして扱う．
 * state の形が崩れていてもエラーにしない
 */
CREATE FUNCTION public.mcp_match_draft_in_progress(p_org_id uuid, p_state jsonb)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  WITH live AS (
    SELECT DISTINCT p.id
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(p_state -> 'participantIds') = 'array' THEN p_state -> 'participantIds' ELSE '[]'::jsonb END
    ) AS e
    JOIN public.players p ON p.id = public.audit_try_uuid(e #>> '{}')
    WHERE p.org_id = p_org_id AND p.deleted_at IS NULL
  )
  SELECT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(
      CASE WHEN jsonb_typeof(p_state -> 'pairs') = 'array' THEN p_state -> 'pairs' ELSE '[]'::jsonb END
    ) AS e
    JOIN live a ON a.id = public.audit_try_uuid(e ->> 'p1')
    JOIN live b ON b.id = public.audit_try_uuid(e ->> 'p2')
    WHERE a.id <> b.id
  ) OR (
    (SELECT count(*) FROM live) % 2 = 1
    AND EXISTS (SELECT 1 FROM live WHERE live.id = public.audit_try_uuid(p_state ->> 'restPlayerId'))
  )
$$;

/** 下書きの参照期間を，決まった項目だけにして返す（内部用）．形が崩れていれば既定値（すべて）にする */
CREATE FUNCTION public.mcp_match_draft_reference_period(p_state jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  -- JavaScript の数値として読める範囲に収める（画面で選べる値より十分に大きい）
  c_max_value constant numeric := 1000000;
  v_period jsonb := p_state -> 'referencePeriod';
  v_result jsonb;
  v_key text;
BEGIN
  IF COALESCE(v_period ->> 'type', '') NOT IN ('all', 'recent_days', 'recent_matches') THEN
    RETURN jsonb_build_object('type', 'all');
  END IF;
  v_result := jsonb_build_object('type', v_period ->> 'type');
  FOREACH v_key IN ARRAY ARRAY['days', 'matches'] LOOP
    CONTINUE WHEN NOT v_period ? v_key;
    IF jsonb_typeof(v_period -> v_key) <> 'number' THEN
      RETURN jsonb_build_object('type', 'all');
    END IF;
    IF abs((v_period ->> v_key)::numeric) > c_max_value THEN
      RETURN jsonb_build_object('type', 'all');
    END IF;
    v_result := v_result || jsonb_build_object(v_key, v_period -> v_key);
  END LOOP;
  RETURN v_result;
END;
$$;

/**
 * 対戦の組み合わせを，かるた会の「対戦決定」の下書きに入れる（下書きは会ごとに 1 つ．確定・保存はしない）．
 *
 *   - p_expected_version: 組み合わせを決めるときに読んだ下書きの version（まだ無ければ 0）．
 *     行をロックした中で比べ，今の version と違えば何も書かない
 *   - p_participant_ids: 参加者（2〜500 人．この会の削除されていない選手．重複は不可）
 *   - p_pairs: [{ player1_id, player2_id, locked?, consecutive? }]（locked は画面の「固定」，
 *     consecutive は連続対戦の印を備考に付けるか．どちらも省略時は false）
 *   - p_rest_player_id・p_rest_locked: 休みの選手と，その固定
 *   - p_preferences: 対戦希望 { 選手 ID: 希望 }（参加者のものだけ）．ここに無い選手の希望は消える
 *   - p_replace_version: 決めかけのペアか休みがある下書きを置き換えてよいと利用者が確かめたときの，見せた version
 * 参加者は全員，ペアか休みのどちらか 1 つに入っていること（奇数なら休みが 1 人，偶数なら休みは無し）．
 * 出欠の時間帯・参照期間は今の下書きのものを残し，団体戦は解除する．対象の日は日本時間の今日
 *
 * 戻り値:
 *   { status: 'ok', version, date, state, updated_at }  … 書いた後の下書き
 *   { status: 'needs_confirmation' }          … 決めかけのペアか休みがあり，p_replace_version が無い
 *   { status: 'changed_since_confirmation' }  … p_replace_version が今の version と違う
 *   { status: 'changed' }                     … p_expected_version が今の version と違う
 *   { status: 'unsupported_format' }          … この関数が知らない新しい形式の下書き（上書きしない）
 *   { status: 'invalid_input', reason, player_ids }
 *     reason: too_few_participants | too_many_participants | duplicate_participant | participant_not_found |
 *             pair_invalid | pair_same_player | pair_not_participant | pair_duplicate_player |
 *             rest_not_participant | rest_in_pair | rest_with_even_participants | unmatched_players |
 *             preference_invalid | preference_not_participant
 *   { status: <mcp_authorize_write の理由> }
 */
CREATE FUNCTION public.mcp_save_match_draft(
  p_org_id uuid,
  p_expected_version bigint,
  p_participant_ids uuid[],
  p_pairs jsonb,
  p_rest_player_id uuid DEFAULT NULL,
  p_rest_locked boolean DEFAULT false,
  p_preferences jsonb DEFAULT '{}'::jsonb,
  p_replace_version bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  -- src/constants/match-draft.ts の MATCH_DRAFT_FORMAT_VERSION・MATCH_DRAFT_MAX_PARTICIPANTS・MATCH_DRAFT_CARRY_OVER_MS，
  -- src/constants/match.ts の MIN_PARTICIPANTS・CONSECUTIVE_MATCH_NOTE・MATCH_PREFERENCE_LABELS と同じ値
  c_format_version constant integer := 1;
  c_max_participants constant integer := 500;
  c_carry_over constant interval := interval '3 hours';
  c_min_participants constant integer := 2;
  c_consecutive_note constant text := '連続対戦（止むを得ず）';
  c_preferences constant text[] := ARRAY['coached', 'stronger', 'even', 'weaker', 'coach', 'rest'];
  v_denied text;
  v_count integer := COALESCE(cardinality(p_participant_ids), 0);
  v_preferences jsonb := COALESCE(NULLIF(p_preferences, 'null'::jsonb), '{}'::jsonb);
  v_reason text;
  v_ids uuid[];
  v_paired uuid[];
  v_row public.match_drafts%ROWTYPE;
  v_version bigint;
  v_today date := (now() AT TIME ZONE 'Asia/Tokyo')::date;
  v_is_current boolean;
  v_state jsonb;
BEGIN
  v_denied := public.mcp_authorize_write(p_org_id);
  IF v_denied IS NOT NULL THEN
    RETURN jsonb_build_object('status', v_denied);
  END IF;

  -- 1. 入力を確かめる．件数を先に確かめ，大きすぎる入力で重い処理をしない
  IF v_count < c_min_participants THEN
    RETURN jsonb_build_object('status', 'invalid_input', 'reason', 'too_few_participants', 'player_ids', '[]'::jsonb);
  END IF;
  IF v_count > c_max_participants THEN
    RETURN jsonb_build_object('status', 'invalid_input', 'reason', 'too_many_participants', 'player_ids', '[]'::jsonb);
  END IF;
  IF p_pairs IS NULL OR jsonb_typeof(p_pairs) <> 'array' THEN
    RETURN jsonb_build_object('status', 'invalid_input', 'reason', 'pair_invalid', 'player_ids', '[]'::jsonb);
  END IF;
  IF jsonb_array_length(p_pairs) > c_max_participants / 2 OR EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_pairs) AS e
    WHERE jsonb_typeof(e) <> 'object'
       OR public.audit_try_uuid(e ->> 'player1_id') IS NULL
       OR public.audit_try_uuid(e ->> 'player2_id') IS NULL
       OR COALESCE(jsonb_typeof(e -> 'locked'), 'boolean') <> 'boolean'
       OR COALESCE(jsonb_typeof(e -> 'consecutive'), 'boolean') <> 'boolean'
  ) THEN
    RETURN jsonb_build_object('status', 'invalid_input', 'reason', 'pair_invalid', 'player_ids', '[]'::jsonb);
  END IF;
  IF jsonb_typeof(v_preferences) <> 'object' THEN
    RETURN jsonb_build_object('status', 'invalid_input', 'reason', 'preference_invalid', 'player_ids', '[]'::jsonb);
  END IF;

  v_paired := ARRAY(
    SELECT public.audit_try_uuid(v.id)
    FROM jsonb_array_elements(p_pairs) AS e
    CROSS JOIN LATERAL (VALUES (e ->> 'player1_id'), (e ->> 'player2_id')) AS v(id)
  );

  -- 理由ごとに当てはまる選手を集め，上から順に最初に見つかったものを返す
  SELECT c.reason, c.ids INTO v_reason, v_ids
  FROM (
    SELECT 1, 'duplicate_participant', ARRAY(
      SELECT x FROM unnest(p_participant_ids) AS x WHERE x IS NOT NULL GROUP BY x HAVING count(*) > 1
    )
    UNION ALL
    SELECT 2, 'participant_not_found', ARRAY(
      SELECT x FROM unnest(p_participant_ids) AS x
      WHERE NOT EXISTS (
        SELECT 1 FROM public.players p WHERE p.id = x AND p.org_id = p_org_id AND p.deleted_at IS NULL
      )
    )
    UNION ALL
    SELECT 3, 'pair_same_player', ARRAY(
      SELECT public.audit_try_uuid(e ->> 'player1_id')
      FROM jsonb_array_elements(p_pairs) AS e
      WHERE public.audit_try_uuid(e ->> 'player1_id') = public.audit_try_uuid(e ->> 'player2_id')
    )
    UNION ALL
    SELECT 4, 'pair_not_participant', ARRAY(SELECT x FROM unnest(v_paired) AS x WHERE x <> ALL (p_participant_ids))
    UNION ALL
    SELECT 5, 'pair_duplicate_player', ARRAY(SELECT x FROM unnest(v_paired) AS x GROUP BY x HAVING count(*) > 1)
    UNION ALL
    SELECT 6, 'rest_not_participant', ARRAY(SELECT p_rest_player_id WHERE p_rest_player_id <> ALL (p_participant_ids))
    UNION ALL
    SELECT 7, 'rest_in_pair', ARRAY(SELECT p_rest_player_id WHERE p_rest_player_id = ANY (v_paired))
    UNION ALL
    SELECT 8, 'rest_with_even_participants', ARRAY(
      SELECT p_rest_player_id WHERE p_rest_player_id IS NOT NULL AND v_count % 2 = 0
    )
    UNION ALL
    -- 組にも休みにも入っていない参加者を残さない（1 人も組まずに参加者だけを変える使い方もここで断る）
    SELECT 9, 'unmatched_players', ARRAY(
      SELECT x FROM unnest(p_participant_ids) AS x
      WHERE x <> ALL (v_paired) AND x IS DISTINCT FROM p_rest_player_id
    )
    UNION ALL
    SELECT 10, 'preference_not_participant', ARRAY(
      SELECT public.audit_try_uuid(k) FROM jsonb_object_keys(v_preferences) AS k
      WHERE public.audit_try_uuid(k) IS NULL OR public.audit_try_uuid(k) <> ALL (p_participant_ids)
    )
    UNION ALL
    SELECT 11, 'preference_invalid', ARRAY(
      SELECT public.audit_try_uuid(p.key) FROM jsonb_each(v_preferences) AS p
      WHERE jsonb_typeof(p.value) <> 'string' OR p.value #>> '{}' <> ALL (c_preferences)
    )
  ) AS c(n, reason, ids)
  WHERE cardinality(c.ids) > 0
  ORDER BY c.n
  LIMIT 1;
  IF v_reason IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'invalid_input', 'reason', v_reason, 'player_ids', to_jsonb(v_ids));
  END IF;

  -- 2. 今の下書きをロックし，置き換えてよいかを確かめる（ここから書き終わるまで，画面からの保存・確定は待つ）
  SELECT * INTO v_row FROM public.match_drafts d WHERE d.org_id = p_org_id FOR UPDATE;
  v_version := COALESCE(v_row.version, 0);

  -- 新しい画面が書いた，この関数の知らない形式の下書きは上書きしない
  IF jsonb_typeof(v_row.state -> 'v') = 'number' AND v_row.state -> 'v' > to_jsonb(c_format_version) THEN
    RETURN jsonb_build_object('status', 'unsupported_format');
  END IF;
  IF p_replace_version IS NOT NULL AND p_replace_version <> v_version THEN
    RETURN jsonb_build_object('status', 'changed_since_confirmation');
  END IF;
  IF p_expected_version IS DISTINCT FROM v_version THEN
    RETURN jsonb_build_object('status', 'changed');
  END IF;

  -- 前の日の下書きは，最後の操作から間もないとき（日付をまたいだ練習）を除いて空として扱う（currentDraft と同じ）
  v_is_current := v_version > 0 AND (v_row.date >= v_today OR now() - v_row.updated_at < c_carry_over);
  IF v_is_current AND p_replace_version IS NULL
     AND public.mcp_match_draft_in_progress(p_org_id, v_row.state) THEN
    RETURN jsonb_build_object('status', 'needs_confirmation');
  END IF;

  -- 3. 組み立てて書く（形は draft-state.ts の DraftState．変えたら両方を直す）
  v_state := jsonb_build_object(
    'v', c_format_version,
    -- to_jsonb だと，入れ子の配列を渡されたときに入れ子のまま入る
    'participantIds', (SELECT jsonb_agg(x ORDER BY n) FROM unnest(p_participant_ids) WITH ORDINALITY AS u(x, n)),
    'attendanceChoiceId', CASE WHEN v_is_current THEN public.audit_try_uuid(v_row.state ->> 'attendanceChoiceId') END,
    'pairs', (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'p1', public.audit_try_uuid(e ->> 'player1_id'),
        'p2', public.audit_try_uuid(e ->> 'player2_id'),
        'note', CASE WHEN COALESCE((e ->> 'consecutive')::boolean, false) THEN c_consecutive_note ELSE '' END,
        'locked', COALESCE((e ->> 'locked')::boolean, false)
      ) ORDER BY n), '[]'::jsonb)
      FROM jsonb_array_elements(p_pairs) WITH ORDINALITY AS x(e, n)
    ),
    'restPlayerId', p_rest_player_id,
    'restLocked', p_rest_player_id IS NOT NULL AND COALESCE(p_rest_locked, false),
    'preferences', (
      SELECT COALESCE(jsonb_object_agg(public.audit_try_uuid(p.key), p.value), '{}'::jsonb)
      FROM jsonb_each(v_preferences) AS p
    ),
    'teamGroups', '[]'::jsonb,
    'referencePeriod', public.mcp_match_draft_reference_period(CASE WHEN v_is_current THEN v_row.state END),
    -- 画面で「対戦を決める」を押したときに，同じ組み合わせをもう一度出さないため（固定したペアは組み直しの対象でない）
    'previousPairing', (
      SELECT jsonb_agg(jsonb_build_object(
        'p1', public.audit_try_uuid(e ->> 'player1_id'), 'p2', public.audit_try_uuid(e ->> 'player2_id')
      ) ORDER BY n)
      FROM jsonb_array_elements(p_pairs) WITH ORDINALITY AS x(e, n)
      WHERE NOT COALESCE((e ->> 'locked')::boolean, false)
    )
  );

  IF v_version = 0 THEN
    -- 行が無いとロックできないため，画面が同時に最初の下書きを作ることがある．そのときは画面のほうを残す
    INSERT INTO public.match_drafts (org_id, version, date, state, updated_by)
    VALUES (p_org_id, 1, v_today, v_state, auth.uid())
    ON CONFLICT (org_id) DO NOTHING
    RETURNING * INTO v_row;
    IF NOT FOUND THEN
      RETURN jsonb_build_object('status', 'changed');
    END IF;
  ELSE
    UPDATE public.match_drafts d
    SET version = d.version + 1,
        -- 先の日付の下書き（時計の進んだ端末が書いたもの）は戻さない（画面の latestDate と同じ）
        date = GREATEST(d.date, v_today),
        state = v_state,
        updated_by = auth.uid(),
        updated_at = now()
    WHERE d.org_id = p_org_id
    RETURNING * INTO v_row;
  END IF;

  RETURN jsonb_build_object(
    'status', 'ok',
    'version', v_row.version,
    'date', v_row.date,
    'state', v_row.state,
    'updated_at', v_row.updated_at
  );
END;
$$;

COMMENT ON FUNCTION public.mcp_check_write(uuid) IS
  'AI 連携（MCP）から，そのかるた会に書き込んでよいか（書き込みはしない）';
COMMENT ON FUNCTION public.mcp_save_match_draft(uuid, bigint, uuid[], jsonb, uuid, boolean, jsonb, bigint) IS
  'AI 連携（MCP）からの対戦の組み合わせの下書き（書き込みを許可された OAuth のトークンだけ．確定はしない）';

-- ------------------------------------------------------------
-- 権限
-- ------------------------------------------------------------
-- 20260701090000 の ALTER DEFAULT PRIVILEGES で付いた EXECUTE を取り上げる．内部用の関数は誰にも付けない

REVOKE EXECUTE ON FUNCTION
  public.mcp_check_write(uuid),
  public.mcp_match_draft_in_progress(uuid, jsonb),
  public.mcp_match_draft_reference_period(jsonb),
  public.mcp_save_match_draft(uuid, bigint, uuid[], jsonb, uuid, boolean, jsonb, bigint)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.mcp_check_write(uuid),
  public.mcp_save_match_draft(uuid, bigint, uuid[], jsonb, uuid, boolean, jsonb, bigint)
TO authenticated;
