-- ============================================================
-- AI 連携（MCP）の書き込み: 許可の仕組み・結果の記録・選手の登録と編集
-- ============================================================
-- 目的（Issue #189 段階 3．docs/05_TECH/TECH_01_MCPサーバー設計.md「書き込みの許可」「書き込みツール」）:
--   利用者が「AI 連携」画面で連携ごとに許可したときだけ，AI クライアント（OAuth のトークン）から
--   対戦結果の記録・選手の登録・選手の編集をできるようにする．
--
-- 方式:
--   - テーブルの RLS（OAuth のトークンからの書き込みの全拒否．20261218054913）は緩めない．
--     テーブルを開けると，REST API から検証を通らない値を書けてしまうため．
--   - 代わりに，AI 専用の SECURITY DEFINER 関数 3 つ（mcp_record_match_results・mcp_create_player・
--     mcp_update_player）だけを許す．REST API（/rpc）から直接呼ばれても安全なように，認可も入力の検証も
--     すべて関数の中で行う．利用者・連携（client_id）・セッションは引数ではなく JWT から取る．
--   - 認可（mcp_authorize_write）: OAuth のトークンである・セッションが残っている（連携の解除後のトークンを
--     止める）・その連携で書き込みが許可されている・そのかるた会の admin / master / editor である
--
-- 変更履歴:
--   既存のトリガーが本人（auth.uid()）の操作として記録する．1 回の呼び出しは 1 トランザクションなので，
--   1 つの操作にまとまる．
-- ============================================================

-- ------------------------------------------------------------
-- 1. 書き込みの許可（利用者 × 連携）
-- ------------------------------------------------------------
-- 行があるだけでは有効にしない．許可した時点の同意（auth.oauth_consents.granted_at）を控え，今の有効な同意と
-- 一致するときだけ有効とみなす．Supabase Auth は，解除（revoked_at が入る）の後の再同意で同じ行の granted_at を
-- 更新し，トークンの更新では変えない（2026-12-24 にローカルで確認）．これにより，どの経路で解除しても，
-- つなぎ直した後は OFF に戻る．
-- client_id に外部キーを付けないのは，Supabase Auth が管理する表の変更を妨げないため
-- （クライアントが消えれば同意も消え，残った行は効かない）

CREATE TABLE public.mcp_write_permissions (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  client_id uuid NOT NULL,
  consent_granted_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, client_id)
);

COMMENT ON TABLE public.mcp_write_permissions IS
  'AI 連携（MCP）の書き込みの許可（利用者 × OAuth クライアント．set_mcp_write_permission だけが書く．変更履歴の対象外）';

-- 直接の読み書きはさせない（読むのは list_mcp_write_permissions，変えるのは set_mcp_write_permission）．
-- 行があっても同意が古ければ無効なので，行をそのまま読ませると誤解を招くため
REVOKE ALL ON public.mcp_write_permissions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.mcp_write_permissions TO service_role;

ALTER TABLE public.mcp_write_permissions ENABLE ROW LEVEL SECURITY;

-- AI クライアントからの書き込みを拒否する（20261218054913 と同じ 3 つ．全テーブル一律）
CREATE POLICY oauth_client_no_insert ON public.mcp_write_permissions AS RESTRICTIVE FOR INSERT TO public
  WITH CHECK (NOT (SELECT public.is_oauth_client_request()));
CREATE POLICY oauth_client_no_update ON public.mcp_write_permissions AS RESTRICTIVE FOR UPDATE TO public
  USING (NOT (SELECT public.is_oauth_client_request()))
  WITH CHECK (NOT (SELECT public.is_oauth_client_request()));
CREATE POLICY oauth_client_no_delete ON public.mcp_write_permissions AS RESTRICTIVE FOR DELETE TO public
  USING (NOT (SELECT public.is_oauth_client_request()));

/** 利用者がその連携に書き込みを許可していて，許可した時点の同意が今も有効か（内部用） */
CREATE FUNCTION public.mcp_write_permission_active(p_user_id uuid, p_client_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.mcp_write_permissions w
    JOIN auth.oauth_consents c ON c.user_id = w.user_id AND c.client_id = w.client_id
    WHERE w.user_id = p_user_id
      AND w.client_id = p_client_id
      AND c.revoked_at IS NULL
      AND c.granted_at = w.consent_granted_at
  )
$$;

/**
 * 自分の連携の書き込みの許可を ON・OFF する（「AI 連携」画面から，通常のログインで呼ぶ）．
 * AI クライアント（OAuth のトークン）からは呼べない（AI が自分で許可を ON にできないように）．
 * 有効な同意の無い連携を ON にしようとしたら mcp_write_permission_no_consent を RAISE する．
 * OFF は同意が無くてもできる（解除の後始末に使うため）
 */
CREATE FUNCTION public.set_mcp_write_permission(p_client_id uuid, p_allowed boolean)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_granted_at timestamptz;
BEGIN
  IF public.is_oauth_client_request() THEN
    RAISE EXCEPTION 'oauth_client_read_only' USING ERRCODE = '42501';
  END IF;

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'mcp_write_permission_forbidden' USING ERRCODE = '42501';
  END IF;

  IF p_allowed IS NOT TRUE THEN
    DELETE FROM public.mcp_write_permissions w WHERE w.user_id = v_user_id AND w.client_id = p_client_id;
    RETURN;
  END IF;

  SELECT c.granted_at INTO v_granted_at
  FROM auth.oauth_consents c
  WHERE c.user_id = v_user_id AND c.client_id = p_client_id AND c.revoked_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'mcp_write_permission_no_consent';
  END IF;

  INSERT INTO public.mcp_write_permissions AS w (user_id, client_id, consent_granted_at)
  VALUES (v_user_id, p_client_id, v_granted_at)
  ON CONFLICT (user_id, client_id) DO UPDATE
  SET consent_granted_at = EXCLUDED.consent_granted_at, created_at = now();
END;
$$;

/** 自分の連携のうち，書き込みの許可が有効なものの client_id（「AI 連携」画面の表示用．AI クライアントからは呼べない） */
CREATE FUNCTION public.list_mcp_write_permissions()
RETURNS uuid[]
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF public.is_oauth_client_request() THEN
    RAISE EXCEPTION 'oauth_client_read_only' USING ERRCODE = '42501';
  END IF;

  RETURN ARRAY(
    SELECT w.client_id
    FROM public.mcp_write_permissions w
    WHERE w.user_id = auth.uid()
      AND public.mcp_write_permission_active(w.user_id, w.client_id)
    ORDER BY w.client_id
  );
END;
$$;

-- ------------------------------------------------------------
-- 2. 書き込みの認可（3 つの関数で共通）
-- ------------------------------------------------------------

/**
 * AI クライアントが，そのかるた会に書き込んでよいかを確かめる（内部用）．
 * 戻り値: よければ NULL，だめなら理由
 *   'session_revoked'   … トークンのセッションが無い（連携の解除等）．REST API から直接呼ばれた場合もここで止める
 *   'write_not_allowed' … この連携で書き込みが許可されていない
 *   'org_not_found'     … そのかるた会に所属していない・存在しない（区別しない）
 *   'role_forbidden'    … 所属しているが編集の権限が無い（viewer）
 * AI クライアント以外（通常のログイン等）は mcp_write_forbidden（42501）を RAISE する
 */
CREATE FUNCTION public.mcp_authorize_write(p_org_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_role text;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_oauth_client_request() THEN
    RAISE EXCEPTION 'mcp_write_forbidden' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM auth.sessions s
    WHERE s.id = public.audit_try_uuid(auth.jwt() ->> 'session_id') AND s.user_id = v_user_id
  ) THEN
    RETURN 'session_revoked';
  END IF;

  IF NOT public.mcp_write_permission_active(v_user_id, public.audit_try_uuid(auth.jwt() ->> 'client_id')) THEN
    RETURN 'write_not_allowed';
  END IF;

  v_role := public.current_user_role_in(p_org_id);
  IF v_role IS NULL THEN
    RETURN 'org_not_found';
  END IF;
  IF v_role NOT IN ('admin', 'master', 'editor') THEN
    RETURN 'role_forbidden';
  END IF;
  RETURN NULL;
END;
$$;

-- ------------------------------------------------------------
-- 3. 文字列の扱い（アプリの規則と同じ結果にする．内部用）
-- ------------------------------------------------------------

/** 前後の空白を除く（JavaScript の trim と同じ文字を空白とみなす．全角空白を含む） */
CREATE FUNCTION public.mcp_trim(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT regexp_replace(
    p_value,
    '^[\t\n\v\f\r \u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+'
      '|[\t\n\v\f\r \u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]+$',
    '',
    'g'
  )
$$;

/**
 * 文字数を JavaScript の length と同じ数え方（UTF-16．「𠮷」等は 2）で返す．
 * 文字数の上限を画面・既存の API とそろえるため（ここだけ緩いと，AI が登録した選手を画面で編集できなくなる）
 */
CREATE FUNCTION public.mcp_text_length(p_value text)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT char_length(p_value)
    + char_length(regexp_replace(p_value, '[\u0001-\uFFFF]', '', 'g'))
$$;

/** カタカナをひらがなに直す（src/utils/kana.ts の toHiragana と同じ） */
CREATE FUNCTION public.mcp_to_hiragana(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT translate(
    p_value,
    'ァアィイゥウェエォオカガキギクグケゲコゴサザシジスズセゼソゾタダチヂッツヅテデトドナニヌネノハバパヒビピフブプヘベペホボポマミムメモャヤュユョヨラリルレロヮワヰヱヲンヴヵヶヽヾ',
    'ぁあぃいぅうぇえぉおかがきぎくぐけげこごさざしじすずせぜそぞただちぢっつづてでとどなにぬねのはばぱひびぴふぶぷへべぺほぼぽまみむめもゃやゅゆょよらりるれろゎわゐゑをんゔゕゖゝゞ'
  )
$$;

/**
 * 名前を照合用に正規化する（src/utils/attendance-name.ts の normalizeAttendanceName と同じ．
 * 全角半角・空白や中黒の有無・カタカナとひらがな・大文字小文字の違いを吸収する）．
 * 結果は attendance_responses.name_key と比べるため，片方の規則を変えたらもう片方も変えること
 */
CREATE FUNCTION public.mcp_normalize_name(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT left(
    lower(public.mcp_to_hiragana(regexp_replace(
      normalize(p_value, NFKC),
      '[\t\n\v\f\r \u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF・･.,，、_‐－―-]',
      '',
      'g'
    ))),
    100
  )
$$;

-- ------------------------------------------------------------
-- 4. 対戦結果の記録
-- ------------------------------------------------------------

/** 対戦 1 件を，結果に返す形にする（内部用） */
CREATE FUNCTION public.mcp_match_json(p_match public.matches)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'match_id', p_match.id,
    'date', p_match.date,
    'match_no', p_match.match_no,
    'player1', (SELECT jsonb_build_object('id', p.id, 'name', p.name) FROM public.players p WHERE p.id = p_match.player1_id),
    'player2', (SELECT jsonb_build_object('id', p.id, 'name', p.name) FROM public.players p WHERE p.id = p_match.player2_id),
    'winner_id', p_match.winner_id,
    'card_diff', p_match.card_diff,
    'note', p_match.note,
    'is_locked', p_match.is_locked
  )
$$;

/**
 * 対戦結果（勝者・枚数差・備考）をまとめて記録する．1 件でも書けないものがあれば，1 件も書かない．
 *
 * p_results: 1〜50 件の配列．要素は
 *   { match_id, winner_id, card_diff?, note?, overwrite_from?: { winner_id, card_diff, note } }
 *   - winner_id は必須で，その対戦の 2 人のどちらか
 *   - card_diff（0〜50 の整数か null）・note（200 文字まで）は，キーが無ければ今の値を変えない
 *   - 既に結果（勝者か枚数差）がある対戦の値を変える・空でない備考を別の内容にするには，overwrite_from に
 *     利用者に見せた今の値を渡す．無ければ needs_confirmation で止め，今の値と違えば（確認した後に人が
 *     書き換えた）changed_since_confirmation で止める．行をロックした中で比べるので，黙って上書きすることはない
 *
 * 戻り値:
 *   { status: 'ok', results: [{ ...対戦, changed, previous: { winner_id, card_diff, note } }] }
 *   { status: 'rejected', problems: [{ match_id, reason, current? }] }
 *     reason: not_found | duplicate | locked | winner_not_in_match | card_diff_invalid | note_invalid |
 *             needs_confirmation | changed_since_confirmation
 *   { status: 'invalid_input' }  … p_results の形・件数が不正
 *   { status: <mcp_authorize_write の理由> }
 */
CREATE FUNCTION public.mcp_record_match_results(p_org_id uuid, p_results jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  -- src/constants/mcp.ts の MCP_MAX_RESULTS_PER_CALL・MCP_NOTE_MAX_LENGTH，src/constants/match.ts の MAX_CARD_DIFF と同じ値
  c_max_results constant integer := 50;
  c_max_note_length constant integer := 200;
  c_max_card_diff constant integer := 50;
  v_denied text;
  v_item jsonb;
  v_id uuid;
  v_seen uuid[] := ARRAY[]::uuid[];
  v_row public.matches%ROWTYPE;
  v_new public.matches%ROWTYPE;
  v_from jsonb;
  v_reason text;
  v_problems jsonb := '[]'::jsonb;
  v_plan jsonb := '{}'::jsonb;
  v_results jsonb := '[]'::jsonb;
  v_changed boolean;
BEGIN
  v_denied := public.mcp_authorize_write(p_org_id);
  IF v_denied IS NOT NULL THEN
    RETURN jsonb_build_object('status', v_denied);
  END IF;

  IF p_results IS NULL OR jsonb_typeof(p_results) <> 'array' THEN
    RETURN jsonb_build_object('status', 'invalid_input');
  END IF;
  IF jsonb_array_length(p_results) NOT BETWEEN 1 AND c_max_results
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_results) AS e WHERE jsonb_typeof(e) <> 'object') THEN
    RETURN jsonb_build_object('status', 'invalid_input');
  END IF;

  -- 確かめる．ロックする順を ID の順に揃え，同時の書き込みどうしが互いのロックを待ち合わないようにする
  FOR v_item IN
    SELECT e FROM jsonb_array_elements(p_results) AS e ORDER BY public.audit_try_uuid(e ->> 'match_id')
  LOOP
    v_id := public.audit_try_uuid(v_item ->> 'match_id');
    SELECT * INTO v_row FROM public.matches m WHERE m.id = v_id AND m.org_id = p_org_id FOR UPDATE;
    IF NOT FOUND THEN
      -- 別の会の対戦も，存在を明かさず同じ扱いにする
      v_problems := v_problems || jsonb_build_object('match_id', v_id, 'reason', 'not_found');
      CONTINUE;
    END IF;

    v_reason := NULL;
    v_new := v_row;
    v_from := NULLIF(v_item -> 'overwrite_from', 'null'::jsonb);

    IF v_id = ANY (v_seen) THEN
      v_reason := 'duplicate';
    ELSIF v_row.is_locked THEN
      v_reason := 'locked';
    ELSIF COALESCE(lower(v_item ->> 'winner_id'), '') NOT IN (v_row.player1_id::text, v_row.player2_id::text) THEN
      v_reason := 'winner_not_in_match';
    ELSIF v_item ? 'card_diff' AND NOT (
      v_item -> 'card_diff' = 'null'::jsonb
      OR (
        jsonb_typeof(v_item -> 'card_diff') = 'number'
        AND CASE WHEN v_item ->> 'card_diff' ~ '^[0-9]{1,2}$'
                 THEN (v_item ->> 'card_diff')::integer <= c_max_card_diff ELSE false END
      )
    ) THEN
      v_reason := 'card_diff_invalid';
    ELSIF v_item ? 'note' AND NOT (
      jsonb_typeof(v_item -> 'note') = 'string'
      AND public.mcp_text_length(v_item ->> 'note') <= c_max_note_length
    ) THEN
      v_reason := 'note_invalid';
    ELSE
      v_new.winner_id := (v_item ->> 'winner_id')::uuid;
      IF v_item ? 'card_diff' THEN v_new.card_diff := (v_item ->> 'card_diff')::integer; END IF;
      IF v_item ? 'note' THEN v_new.note := v_item ->> 'note'; END IF;

      -- 値が変わらないときは確認を求めない（同じ内容の送り直しで止めないため）
      IF v_new IS DISTINCT FROM v_row THEN
        IF v_from IS NOT NULL THEN
          IF NOT COALESCE(
            jsonb_typeof(v_from) = 'object'
            AND v_from ?& ARRAY['winner_id', 'card_diff', 'note']
            AND COALESCE(lower(v_from ->> 'winner_id'), '') = COALESCE(v_row.winner_id::text, '')
            AND v_from -> 'card_diff' = COALESCE(to_jsonb(v_row.card_diff), 'null'::jsonb)
            AND v_from ->> 'note' = v_row.note,
            false
          ) THEN
            v_reason := 'changed_since_confirmation';
          END IF;
        ELSIF v_row.winner_id IS NOT NULL
           OR v_row.card_diff IS NOT NULL
           OR (v_row.note <> '' AND v_new.note <> v_row.note) THEN
          v_reason := 'needs_confirmation';
        END IF;
      END IF;
    END IF;

    v_seen := v_seen || v_id;
    IF v_reason IS NOT NULL THEN
      v_problems := v_problems || jsonb_build_object(
        'match_id', v_id, 'reason', v_reason, 'current', public.mcp_match_json(v_row)
      );
    ELSE
      v_plan := v_plan || jsonb_build_object(
        v_id::text, jsonb_build_object('winner_id', v_new.winner_id, 'card_diff', v_new.card_diff, 'note', v_new.note)
      );
    END IF;
  END LOOP;

  IF jsonb_array_length(v_problems) > 0 THEN
    RETURN jsonb_build_object('status', 'rejected', 'problems', v_problems);
  END IF;

  -- 書く．行はロック済みなので，確かめた値から変わっていない．結果は渡された順に返す
  FOR v_id IN
    SELECT public.audit_try_uuid(e ->> 'match_id') FROM jsonb_array_elements(p_results) WITH ORDINALITY AS x(e, n) ORDER BY n
  LOOP
    SELECT * INTO STRICT v_row FROM public.matches m WHERE m.id = v_id;
    v_new := v_row;
    v_new.winner_id := (v_plan -> v_id::text ->> 'winner_id')::uuid;
    v_new.card_diff := (v_plan -> v_id::text ->> 'card_diff')::integer;
    v_new.note := v_plan -> v_id::text ->> 'note';
    v_changed := v_new IS DISTINCT FROM v_row;
    IF v_changed THEN
      UPDATE public.matches m
      SET winner_id = v_new.winner_id, card_diff = v_new.card_diff, note = v_new.note, updated_by = auth.uid()
      WHERE m.id = v_id AND m.org_id = p_org_id
      RETURNING * INTO v_new;
    END IF;
    v_results := v_results || (public.mcp_match_json(v_new) || jsonb_build_object(
      'changed', v_changed,
      'previous', jsonb_build_object('winner_id', v_row.winner_id, 'card_diff', v_row.card_diff, 'note', v_row.note)
    ));
  END LOOP;

  RETURN jsonb_build_object('status', 'ok', 'results', v_results);
END;
$$;

-- ------------------------------------------------------------
-- 5. 選手の登録・編集
-- ------------------------------------------------------------

/** 選手 1 人を，結果に返す形（list_players と同じ項目）にする（内部用） */
CREATE FUNCTION public.mcp_player_json(p_player public.players)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'id', p_player.id,
    'name', p_player.name,
    'name_kana', p_player.name_kana,
    'rank', p_player.rank,
    'grade', (SELECT g.label FROM public.grade_options g WHERE g.id = p_player.grade_option_id),
    'is_guest', p_player.is_guest,
    'guest_org_name', p_player.guest_org_name,
    'is_active', p_player.is_active
  )
$$;

/**
 * 選手の入力を検証し，保存する値に直す（内部用．登録・編集で共通．規則は /api/players と同じ）．
 * p_input のキー: name・name_kana・rank・grade（区分の名前．null・空は未設定）・is_guest・guest_org_name・is_active．
 * 渡されたキーだけを確かめる（p_require_all なら name・name_kana・rank を必須にする）．
 * 戻り値: { values: 保存する値（grade は grade_option_id にする）, problems: [{ field, reason, available_grades? }] }
 */
CREATE FUNCTION public.mcp_validate_player(p_org_id uuid, p_input jsonb, p_require_all boolean)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  -- src/constants/player.ts の上限と同じ値
  c_name_max constant integer := 8;
  c_name_kana_max constant integer := 20;
  c_guest_org_name_max constant integer := 6;
  v_values jsonb := '{}'::jsonb;
  v_problems jsonb := '[]'::jsonb;
  v_text text;
  v_field text;
  v_template_id uuid;
  v_grade_id uuid;
BEGIN
  IF p_require_all OR p_input ? 'name' THEN
    v_text := CASE WHEN jsonb_typeof(p_input -> 'name') = 'string' THEN public.mcp_trim(p_input ->> 'name') END;
    IF COALESCE(v_text, '') = '' THEN
      v_problems := v_problems || jsonb_build_object('field', 'name', 'reason', 'required');
    ELSIF public.mcp_text_length(v_text) > c_name_max THEN
      v_problems := v_problems || jsonb_build_object('field', 'name', 'reason', 'too_long');
    ELSE
      v_values := v_values || jsonb_build_object('name', v_text);
    END IF;
  END IF;

  IF p_require_all OR p_input ? 'name_kana' THEN
    v_text := CASE WHEN jsonb_typeof(p_input -> 'name_kana') = 'string'
                   THEN public.mcp_to_hiragana(public.mcp_trim(p_input ->> 'name_kana')) END;
    IF COALESCE(v_text, '') = '' THEN
      v_problems := v_problems || jsonb_build_object('field', 'name_kana', 'reason', 'required');
    ELSIF public.mcp_text_length(v_text) > c_name_kana_max THEN
      v_problems := v_problems || jsonb_build_object('field', 'name_kana', 'reason', 'too_long');
    ELSIF v_text !~ '^[\u3041-\u3096\u309D\u309E\u30FC]+$' THEN
      v_problems := v_problems || jsonb_build_object('field', 'name_kana', 'reason', 'not_hiragana');
    ELSE
      v_values := v_values || jsonb_build_object('name_kana', v_text);
    END IF;
  END IF;

  IF p_require_all OR p_input ? 'rank' THEN
    IF COALESCE(p_input ->> 'rank', '') NOT IN ('A', 'B', 'C', 'D', 'E', 'F') THEN
      v_problems := v_problems || jsonb_build_object('field', 'rank', 'reason', 'invalid');
    ELSE
      v_values := v_values || jsonb_build_object('rank', p_input ->> 'rank');
    END IF;
  END IF;

  FOREACH v_field IN ARRAY ARRAY['is_guest', 'is_active'] LOOP
    IF p_input ? v_field THEN
      IF jsonb_typeof(p_input -> v_field) <> 'boolean' THEN
        v_problems := v_problems || jsonb_build_object('field', v_field, 'reason', 'invalid');
      ELSE
        v_values := v_values || jsonb_build_object(v_field, p_input -> v_field);
      END IF;
    END IF;
  END LOOP;

  IF p_input ? 'guest_org_name' THEN
    v_text := NULLIF(public.mcp_trim(p_input ->> 'guest_org_name'), '');
    IF jsonb_typeof(p_input -> 'guest_org_name') NOT IN ('string', 'null') THEN
      v_problems := v_problems || jsonb_build_object('field', 'guest_org_name', 'reason', 'invalid');
    ELSIF public.mcp_text_length(v_text) > c_guest_org_name_max THEN
      v_problems := v_problems || jsonb_build_object('field', 'guest_org_name', 'reason', 'too_long');
    ELSE
      v_values := v_values || jsonb_build_object('guest_org_name', v_text);
    END IF;
  END IF;

  IF p_input ? 'grade' THEN
    v_text := NULLIF(public.mcp_trim(p_input ->> 'grade'), '');
    IF v_text IS NULL THEN
      v_values := v_values || jsonb_build_object('grade_option_id', NULL);
    ELSE
      -- 区分は，この会が今使っているテンプレートの選択肢に限る（テンプレートが未設定なら選べる区分は無い）
      SELECT o.grade_template_id INTO v_template_id FROM public.organizations o WHERE o.id = p_org_id;
      SELECT g.id INTO v_grade_id
      FROM public.grade_options g
      WHERE g.template_id = v_template_id AND public.mcp_trim(g.label) = v_text
      ORDER BY g.sort_order, g.id
      LIMIT 1;
      IF v_grade_id IS NULL THEN
        v_problems := v_problems || jsonb_build_object(
          'field', 'grade',
          'reason', 'not_found',
          'available_grades', (
            SELECT COALESCE(jsonb_agg(g.label ORDER BY g.sort_order, g.id), '[]'::jsonb)
            FROM public.grade_options g
            WHERE g.template_id = v_template_id
          )
        );
      ELSE
        v_values := v_values || jsonb_build_object('grade_option_id', v_grade_id);
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object('values', v_values, 'problems', v_problems);
END;
$$;

/**
 * 指定した名前の出欠の回答を，今の選手で照合し直す（内部用．src/lib/supabase/attendance.ts の
 * rematchAttendanceResponses と同じ規則: 選手の名前・読みとの完全一致で，当たる選手が 1 人のときだけ当てる）．
 * 回答は master 以上しか書き換えられない（RLS）が，選手の登録・編集に伴う照合は editor でも行う（既存の API と同じ）
 */
CREATE FUNCTION public.mcp_rematch_attendance(p_org_id uuid, p_names text[], p_player_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  WITH player_keys AS (
    SELECT DISTINCT k.name_key, p.id
    FROM public.players p
    CROSS JOIN LATERAL (
      VALUES (public.mcp_normalize_name(p.name)), (public.mcp_normalize_name(p.name_kana))
    ) AS k(name_key)
    WHERE p.org_id = p_org_id AND p.deleted_at IS NULL AND k.name_key <> ''
  ), unique_keys AS (
    SELECT k.name_key, (array_agg(k.id))[1] AS player_id
    FROM player_keys k
    GROUP BY k.name_key
    HAVING count(*) = 1
  ), targets AS (
    SELECT r.id, u.player_id
    FROM public.attendance_responses r
    LEFT JOIN unique_keys u ON u.name_key = r.name_key
    WHERE r.org_id = p_org_id
      AND (
        r.player_id = p_player_id
        OR r.name_key IN (SELECT public.mcp_normalize_name(n) FROM unnest(p_names) AS n)
      )
  )
  UPDATE public.attendance_responses r
  SET player_id = t.player_id
  FROM targets t
  WHERE r.id = t.id AND r.player_id IS DISTINCT FROM t.player_id;
EXCEPTION WHEN OTHERS THEN
  -- 照合し直せなくても，選手の登録・編集は失敗にしない（次の取り込みで照合し直される．既存の API と同じ）
  RAISE WARNING 'mcp_rematch_attendance failed: %', SQLERRM;
END;
$$;

/**
 * 選手を登録する．p_player のキーは mcp_validate_player と同じ（name・name_kana・rank は必須．
 * 省略時は 区分: 未設定，ゲスト: false，アクティブ: true）．
 * 同じ名前（空白・全角半角等の違いは無視．削除済みを除く）の選手がいれば，p_allow_same_name でない限り登録しない．
 *
 * 戻り値:
 *   { status: 'ok', player }
 *   { status: 'same_name_exists', players }  … 同じ名前の選手（最大 20 人）
 *   { status: 'invalid_input', problems }
 *   { status: <mcp_authorize_write の理由> }
 */
CREATE FUNCTION public.mcp_create_player(p_org_id uuid, p_player jsonb, p_allow_same_name boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  c_max_same_name constant integer := 20;
  v_denied text;
  v_checked jsonb;
  v_values jsonb;
  v_problems jsonb;
  v_same jsonb;
  v_row public.players%ROWTYPE;
BEGIN
  v_denied := public.mcp_authorize_write(p_org_id);
  IF v_denied IS NOT NULL THEN
    RETURN jsonb_build_object('status', v_denied);
  END IF;
  IF p_player IS NULL OR jsonb_typeof(p_player) <> 'object' THEN
    RETURN jsonb_build_object('status', 'invalid_input', 'problems', '[]'::jsonb);
  END IF;

  v_checked := public.mcp_validate_player(p_org_id, p_player, true);
  v_values := v_checked -> 'values';
  v_problems := v_checked -> 'problems';
  IF v_values ->> 'guest_org_name' IS NOT NULL AND NOT COALESCE((v_values ->> 'is_guest')::boolean, false) THEN
    v_problems := v_problems || jsonb_build_object('field', 'guest_org_name', 'reason', 'requires_guest');
  END IF;
  IF jsonb_array_length(v_problems) > 0 THEN
    RETURN jsonb_build_object('status', 'invalid_input', 'problems', v_problems);
  END IF;

  -- AI が同じ登録を同時に 2 回送っても二重に登録しないよう，会ごとに順番に処理する
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('mcp_create_player:' || p_org_id::text, 0)
  );

  IF p_allow_same_name IS NOT TRUE THEN
    SELECT jsonb_agg(s.player) INTO v_same
    FROM (
      SELECT public.mcp_player_json(p) AS player
      FROM public.players p
      WHERE p.org_id = p_org_id
        AND p.deleted_at IS NULL
        AND public.mcp_normalize_name(p.name) = public.mcp_normalize_name(v_values ->> 'name')
      ORDER BY p.id
      LIMIT c_max_same_name
    ) AS s;
    IF v_same IS NOT NULL THEN
      RETURN jsonb_build_object('status', 'same_name_exists', 'players', v_same);
    END IF;
  END IF;

  INSERT INTO public.players (
    org_id, name, name_kana, rank, grade_option_id, is_guest, guest_org_name, is_active, updated_by
  ) VALUES (
    p_org_id,
    v_values ->> 'name',
    v_values ->> 'name_kana',
    v_values ->> 'rank',
    (v_values ->> 'grade_option_id')::uuid,
    COALESCE((v_values ->> 'is_guest')::boolean, false),
    v_values ->> 'guest_org_name',
    COALESCE((v_values ->> 'is_active')::boolean, true),
    auth.uid()
  )
  RETURNING * INTO v_row;

  PERFORM public.mcp_rematch_attendance(p_org_id, ARRAY[v_row.name, v_row.name_kana], v_row.id);

  RETURN jsonb_build_object('status', 'ok', 'player', public.mcp_player_json(v_row));
END;
$$;

/**
 * 選手を編集する．p_changes にあるキーだけを変える（キーは mcp_validate_player と同じ）．
 * ゲストでなくすと所属かるた会名も消える．ゲストでない選手に所属かるた会名は付けられない．
 * 削除済みの選手・別の会の選手は player_not_found．
 *
 * 戻り値:
 *   { status: 'ok', changed, previous, player }  … previous・player は変更前・変更後の選手
 *   { status: 'player_not_found' }
 *   { status: 'invalid_input', problems }        … 変える項目が無いときは problems が空
 *   { status: <mcp_authorize_write の理由> }
 */
CREATE FUNCTION public.mcp_update_player(p_org_id uuid, p_player_id uuid, p_changes jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_denied text;
  v_checked jsonb;
  v_values jsonb;
  v_problems jsonb;
  v_previous jsonb;
  v_row public.players%ROWTYPE;
  v_new public.players%ROWTYPE;
  v_changed boolean;
BEGIN
  v_denied := public.mcp_authorize_write(p_org_id);
  IF v_denied IS NOT NULL THEN
    RETURN jsonb_build_object('status', v_denied);
  END IF;
  IF p_changes IS NULL OR jsonb_typeof(p_changes) <> 'object' THEN
    RETURN jsonb_build_object('status', 'invalid_input', 'problems', '[]'::jsonb);
  END IF;

  SELECT * INTO v_row
  FROM public.players p
  WHERE p.id = p_player_id AND p.org_id = p_org_id AND p.deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'player_not_found');
  END IF;

  v_checked := public.mcp_validate_player(p_org_id, p_changes, false);
  v_values := v_checked -> 'values';
  v_problems := v_checked -> 'problems';
  IF v_values ->> 'guest_org_name' IS NOT NULL
     AND NOT COALESCE((v_values ->> 'is_guest')::boolean, v_row.is_guest) THEN
    v_problems := v_problems || jsonb_build_object('field', 'guest_org_name', 'reason', 'requires_guest');
  END IF;
  IF jsonb_array_length(v_problems) > 0 OR v_values = '{}'::jsonb THEN
    RETURN jsonb_build_object('status', 'invalid_input', 'problems', v_problems);
  END IF;

  v_previous := public.mcp_player_json(v_row);
  v_new := v_row;
  IF v_values ? 'name' THEN v_new.name := v_values ->> 'name'; END IF;
  IF v_values ? 'name_kana' THEN v_new.name_kana := v_values ->> 'name_kana'; END IF;
  IF v_values ? 'rank' THEN v_new.rank := v_values ->> 'rank'; END IF;
  IF v_values ? 'grade_option_id' THEN v_new.grade_option_id := (v_values ->> 'grade_option_id')::uuid; END IF;
  IF v_values ? 'is_active' THEN v_new.is_active := (v_values ->> 'is_active')::boolean; END IF;
  IF v_values ? 'guest_org_name' THEN v_new.guest_org_name := v_values ->> 'guest_org_name'; END IF;
  IF v_values ? 'is_guest' THEN
    v_new.is_guest := (v_values ->> 'is_guest')::boolean;
    IF NOT v_new.is_guest THEN v_new.guest_org_name := NULL; END IF;
  END IF;

  v_changed := v_new IS DISTINCT FROM v_row;
  IF v_changed THEN
    UPDATE public.players p
    SET name = v_new.name,
        name_kana = v_new.name_kana,
        rank = v_new.rank,
        grade_option_id = v_new.grade_option_id,
        is_active = v_new.is_active,
        is_guest = v_new.is_guest,
        guest_org_name = v_new.guest_org_name,
        updated_by = auth.uid()
    WHERE p.id = p_player_id AND p.org_id = p_org_id
    RETURNING * INTO v_new;

    IF v_new.name <> v_row.name OR v_new.name_kana <> v_row.name_kana THEN
      PERFORM public.mcp_rematch_attendance(
        p_org_id, ARRAY[v_new.name, v_new.name_kana, v_row.name, v_row.name_kana], p_player_id
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'status', 'ok', 'changed', v_changed, 'previous', v_previous, 'player', public.mcp_player_json(v_new)
  );
END;
$$;

COMMENT ON FUNCTION public.set_mcp_write_permission(uuid, boolean) IS
  '自分の AI 連携の書き込みの許可を ON・OFF する（通常のログインだけ）';
COMMENT ON FUNCTION public.list_mcp_write_permissions() IS
  '自分の AI 連携のうち，書き込みの許可が有効なものの client_id';
COMMENT ON FUNCTION public.mcp_record_match_results(uuid, jsonb) IS
  'AI 連携（MCP）からの対戦結果の記録（書き込みを許可された OAuth のトークンだけ）';
COMMENT ON FUNCTION public.mcp_create_player(uuid, jsonb, boolean) IS
  'AI 連携（MCP）からの選手の登録（書き込みを許可された OAuth のトークンだけ）';
COMMENT ON FUNCTION public.mcp_update_player(uuid, uuid, jsonb) IS
  'AI 連携（MCP）からの選手の編集（書き込みを許可された OAuth のトークンだけ）';

-- ------------------------------------------------------------
-- 6. 権限
-- ------------------------------------------------------------
-- 20260701090000 の ALTER DEFAULT PRIVILEGES で付いた EXECUTE を取り上げる．
-- 内部用の関数は誰にも付けない（上の SECURITY DEFINER 関数の中で，所有者として呼ぶ）

REVOKE EXECUTE ON FUNCTION
  public.mcp_write_permission_active(uuid, uuid),
  public.mcp_authorize_write(uuid),
  public.mcp_trim(text),
  public.mcp_text_length(text),
  public.mcp_to_hiragana(text),
  public.mcp_normalize_name(text),
  public.mcp_match_json(public.matches),
  public.mcp_player_json(public.players),
  public.mcp_validate_player(uuid, jsonb, boolean),
  public.mcp_rematch_attendance(uuid, text[], uuid),
  public.set_mcp_write_permission(uuid, boolean),
  public.list_mcp_write_permissions(),
  public.mcp_record_match_results(uuid, jsonb),
  public.mcp_create_player(uuid, jsonb, boolean),
  public.mcp_update_player(uuid, uuid, jsonb)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.set_mcp_write_permission(uuid, boolean),
  public.list_mcp_write_permissions(),
  public.mcp_record_match_results(uuid, jsonb),
  public.mcp_create_player(uuid, jsonb, boolean),
  public.mcp_update_player(uuid, uuid, jsonb)
TO authenticated;
