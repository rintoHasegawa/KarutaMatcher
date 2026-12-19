-- ============================================================
-- アプリ内での出欠回答（回答用 URL・ログインしない回答）
-- ============================================================
-- 目的:
--   調整さんを使わないかるた会向けに，アプリの中で出欠表を作り，回答用 URL で回答を集める（Issue #274）．
--   データの形は調整さんの取り込み（20261218044442_attendance_sheets.sql）と同じにする
--   （出欠表＝月ごと，候補＝日付＋時間帯，回答＝候補の並び順ごとの ○△× とコメント）．
--   出欠表の画面と対戦決定画面への反映（時間帯の選択）はそのまま使う．
--
-- 持ち方:
--   - attendance_sheets.source で取り込み元（chouseisan = 調整さん / app = アプリ）を分ける．
--     アプリの出欠表は source_hash を持たず，調整さんからの取り込み直しの対象にしない．
--   - 候補の position は「回答の配列（answers）の添字」として一度付けたら変えない（並べ替えない）．
--     並び替えると全員の回答の配列を書き換えることになり，変更履歴が回答者の数だけ出るため．
--     表示の順番は日付・時間帯で決める（アプリが並べる）．候補を消したときは，その添字の回答を
--     未回答（0）に戻してから消す（後から同じ添字に足した候補に古い回答が出ないように）．
--   - 回答は 1 人 1 行（調整さんの取り込みと同じ）．同じ出欠表の中で名前（正規化した name_key）が同じなら
--     同じ人の回答として上書きする（調整さんと同じく，URL を知っている人は誰の回答でも直せる）．
--     source_member_id は 'app:' + 乱数（調整さんの回答者 ID と区別でき，変更履歴の表示で「回答」と書き分ける）．
--   - 回答用 URL のトークンは attendance_answer_links に出欠表ごとに 1 つ持つ．
--     閲覧は editor 以上（URL を共有する人）．照合はトークンの SHA-256（token_hash）で引く
--     （DB の探索時間からトークンを推測させないため）．作り直すと古いトークンは使えなくなる．
--
-- ログインしない回答の経路:
--   anon 向けの RLS ポリシーは足さない．API Route（/api/attendance-answer/[token]）がトークンを確かめてから
--   service role で DB 関数 save_attendance_response を呼ぶ（SPEC_02「認証不要な公開エンドポイント」）．
-- ============================================================

-- ------------------------------------------------------------
-- 1. 出欠表の取り込み元
-- ------------------------------------------------------------

ALTER TABLE public.attendance_sheets
  ADD COLUMN source text NOT NULL DEFAULT 'chouseisan' CHECK (source IN ('chouseisan', 'app'));

ALTER TABLE public.attendance_sheets ALTER COLUMN source_hash DROP NOT NULL;

-- 調整さんの出欠表はハッシュを必ず持ち，アプリの出欠表は持たない
ALTER TABLE public.attendance_sheets
  ADD CONSTRAINT attendance_sheets_source_hash_presence
  CHECK ((source = 'chouseisan') = (source_hash IS NOT NULL));

-- ------------------------------------------------------------
-- 2. 回答用 URL のトークン
-- ------------------------------------------------------------

CREATE TABLE public.attendance_answer_links (
  sheet_id uuid PRIMARY KEY,
  org_id uuid NOT NULL,
  -- 回答用 URL に入れるトークン（暗号論的乱数 32 バイトの base64url．editor 以上が URL を表示・コピーするため持つ）
  token text NOT NULL CHECK (token ~ '^[A-Za-z0-9_-]{43}$'),
  -- token の SHA-256（16 進 64 桁）．公開の API はこちらで引く
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT attendance_answer_links_sheet_fkey
    FOREIGN KEY (sheet_id, org_id) REFERENCES public.attendance_sheets (id, org_id) ON DELETE CASCADE
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.attendance_answer_links TO authenticated, service_role;
-- 既定の権限（20260701090000）で anon にも付くが，トークンを持つ表のため anon からは取り上げておく（RLS でも 0 行）
REVOKE ALL ON public.attendance_answer_links FROM anon;

ALTER TABLE public.attendance_answer_links ENABLE ROW LEVEL SECURITY;

-- URL を共有するのは editor 以上．viewer・未ログインには見せない（知っていれば誰でも回答できるため）
CREATE POLICY "attendance_answer_links_select" ON public.attendance_answer_links
  FOR SELECT TO authenticated
  USING (public.current_user_role_in(org_id) IN ('admin', 'master', 'editor'));
CREATE POLICY "attendance_answer_links_insert" ON public.attendance_answer_links
  FOR INSERT TO authenticated
  WITH CHECK (public.current_user_role_in(org_id) IN ('admin', 'master'));
CREATE POLICY "attendance_answer_links_update" ON public.attendance_answer_links
  FOR UPDATE TO authenticated
  USING (public.current_user_role_in(org_id) IN ('admin', 'master'));
CREATE POLICY "attendance_answer_links_delete" ON public.attendance_answer_links
  FOR DELETE TO authenticated
  USING (public.current_user_role_in(org_id) IN ('admin', 'master'));

-- AI クライアント（OAuth のトークン）からの書き込みを拒否する（20261218054913_oauth_client_read_only.sql と同じ 3 つ．
-- public にテーブルを足すときは必ず足す．足し忘れは supabase/tests/oauth_client_read_only.test.ts が検出する）
CREATE POLICY oauth_client_no_insert ON public.attendance_answer_links AS RESTRICTIVE FOR INSERT TO public
  WITH CHECK (NOT (SELECT public.is_oauth_client_request()));
CREATE POLICY oauth_client_no_update ON public.attendance_answer_links AS RESTRICTIVE FOR UPDATE TO public
  USING (NOT (SELECT public.is_oauth_client_request()))
  WITH CHECK (NOT (SELECT public.is_oauth_client_request()));
CREATE POLICY oauth_client_no_delete ON public.attendance_answer_links AS RESTRICTIVE FOR DELETE TO public
  USING (NOT (SELECT public.is_oauth_client_request()));

-- 変更履歴（audit_logs）には記録しない．audit_logs はかるた会の全メンバー（viewer を含む）が読めるため，
-- 記録するとトークン（回答用 URL）が viewer に見えてしまう（invitations と同じ扱い）．

-- ------------------------------------------------------------
-- 3. 調整さんの取り込みはアプリの出欠表に当てない
-- ------------------------------------------------------------
-- 20261218044442 の apply_attendance_snapshot に，出欠表が調整さんのものかの確認を足す（それ以外は同じ）．

CREATE OR REPLACE FUNCTION public.apply_attendance_snapshot(
  p_org_id uuid,
  p_sheet_id uuid,
  p_title text,
  p_source_updated_at timestamptz,
  p_choices jsonb,
  p_responses jsonb
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_source text;
BEGIN
  SELECT s.source INTO v_source
  FROM public.attendance_sheets s
  WHERE s.id = p_sheet_id AND s.org_id = p_org_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'attendance_sheet_not_found';
  END IF;
  IF v_source <> 'chouseisan' THEN
    RAISE EXCEPTION 'attendance_sheet_not_chouseisan';
  END IF;

  -- 取得日時の更新は変更履歴に出さない（監査トリガーは title・source_hash の更新だけを見る）
  UPDATE public.attendance_sheets s
  SET fetched_at = now(), source_updated_at = p_source_updated_at
  WHERE s.id = p_sheet_id AND s.org_id = p_org_id;

  UPDATE public.attendance_sheets s
  SET title = p_title
  WHERE s.id = p_sheet_id AND s.org_id = p_org_id AND s.title IS DISTINCT FROM p_title;

  -- 候補
  INSERT INTO public.attendance_choices AS t (org_id, sheet_id, position, label, date, time_label)
  SELECT p_org_id, p_sheet_id, c.position, c.label, c.date, c.time_label
  FROM jsonb_to_recordset(p_choices) AS c(position integer, label text, date date, time_label text)
  ON CONFLICT (sheet_id, position) DO UPDATE
  SET label = EXCLUDED.label, date = EXCLUDED.date, time_label = EXCLUDED.time_label
  WHERE (t.label, t.date, t.time_label) IS DISTINCT FROM (EXCLUDED.label, EXCLUDED.date, EXCLUDED.time_label);

  DELETE FROM public.attendance_choices t
  WHERE t.sheet_id = p_sheet_id
    AND t.org_id = p_org_id
    AND t.position NOT IN (
      SELECT c.position FROM jsonb_to_recordset(p_choices) AS c(position integer)
    );

  -- 回答
  INSERT INTO public.attendance_responses AS t (
    org_id, sheet_id, source_member_id, position, name, name_key, comment, answers, player_id
  )
  SELECT
    p_org_id,
    p_sheet_id,
    r.source_member_id,
    r.position,
    r.name,
    r.name_key,
    r.comment,
    r.answers,
    (
      SELECT p.id FROM public.players p
      WHERE p.id = r.player_id AND p.org_id = p_org_id
    )
  FROM jsonb_to_recordset(p_responses) AS r(
    source_member_id text,
    position integer,
    name text,
    name_key text,
    comment text,
    answers smallint[],
    player_id uuid
  )
  ON CONFLICT (sheet_id, source_member_id) DO UPDATE
  SET
    position = EXCLUDED.position,
    name = EXCLUDED.name,
    name_key = EXCLUDED.name_key,
    comment = EXCLUDED.comment,
    answers = EXCLUDED.answers,
    player_id = EXCLUDED.player_id
  WHERE (t.position, t.name, t.name_key, t.comment, t.answers, t.player_id)
    IS DISTINCT FROM
    (EXCLUDED.position, EXCLUDED.name, EXCLUDED.name_key, EXCLUDED.comment, EXCLUDED.answers, EXCLUDED.player_id);

  DELETE FROM public.attendance_responses t
  WHERE t.sheet_id = p_sheet_id
    AND t.org_id = p_org_id
    AND t.source_member_id NOT IN (
      SELECT r.source_member_id FROM jsonb_to_recordset(p_responses) AS r(source_member_id text)
    );
END;
$$;

-- CREATE OR REPLACE は権限を保つが，念のため 20261218044442 と同じに揃える
REVOKE EXECUTE ON FUNCTION
  public.apply_attendance_snapshot(uuid, uuid, text, timestamptz, jsonb, jsonb)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.apply_attendance_snapshot(uuid, uuid, text, timestamptz, jsonb, jsonb)
TO service_role;

-- ------------------------------------------------------------
-- 4. アプリの出欠表の名前・候補の保存
-- ------------------------------------------------------------

/**
 * アプリの出欠表の名前と候補を保存する（作成直後の候補の登録と，master 以上による編集．1 トランザクション）．
 *
 * p_choices: [{ id (uuid | null), label, date (YYYY-MM-DD), time_label (text | null) }]
 *   - id のある候補は内容を更新する（position は変えない）．id が無い候補は新しい position で足す
 *   - p_choices に無い候補は消す．消す前に，その position の回答を未回答（0）に戻す
 *   - 内容の変わらない行は書き換えない（変更履歴に出さない）
 * 出欠表がアプリのものでなければ attendance_sheet_not_app，id が別の出欠表の候補なら
 * attendance_choice_not_found を RAISE する．
 * service role だけが呼べる（API がロールと入力を確かめてから呼ぶ）．
 */
CREATE FUNCTION public.save_app_attendance_choices(
  p_org_id uuid,
  p_sheet_id uuid,
  p_title text,
  p_choices jsonb
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_source text;
  v_removed integer;
BEGIN
  SELECT s.source INTO v_source
  FROM public.attendance_sheets s
  WHERE s.id = p_sheet_id AND s.org_id = p_org_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'attendance_sheet_not_found';
  END IF;
  IF v_source <> 'app' THEN
    RAISE EXCEPTION 'attendance_sheet_not_app';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_to_recordset(p_choices) AS c(id uuid)
    WHERE c.id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM public.attendance_choices t
        WHERE t.id = c.id AND t.sheet_id = p_sheet_id AND t.org_id = p_org_id
      )
  ) THEN
    RAISE EXCEPTION 'attendance_choice_not_found';
  END IF;

  UPDATE public.attendance_sheets s
  SET title = p_title
  WHERE s.id = p_sheet_id AND s.org_id = p_org_id AND s.title IS DISTINCT FROM p_title;

  -- 消す候補の回答を未回答に戻す（配列は 1 始まりのため position + 1）
  FOR v_removed IN
    SELECT t.position
    FROM public.attendance_choices t
    WHERE t.sheet_id = p_sheet_id
      AND t.org_id = p_org_id
      AND t.id NOT IN (
        SELECT c.id FROM jsonb_to_recordset(p_choices) AS c(id uuid) WHERE c.id IS NOT NULL
      )
  LOOP
    UPDATE public.attendance_responses r
    SET answers[v_removed + 1] = 0
    WHERE r.sheet_id = p_sheet_id
      AND r.org_id = p_org_id
      AND cardinality(r.answers) > v_removed
      AND r.answers[v_removed + 1] <> 0;
  END LOOP;

  DELETE FROM public.attendance_choices t
  WHERE t.sheet_id = p_sheet_id
    AND t.org_id = p_org_id
    AND t.id NOT IN (
      SELECT c.id FROM jsonb_to_recordset(p_choices) AS c(id uuid) WHERE c.id IS NOT NULL
    );

  UPDATE public.attendance_choices t
  SET label = c.label, date = c.date, time_label = c.time_label
  FROM jsonb_to_recordset(p_choices) AS c(id uuid, label text, date date, time_label text)
  WHERE t.id = c.id
    AND t.sheet_id = p_sheet_id
    AND t.org_id = p_org_id
    AND (t.label, t.date, t.time_label) IS DISTINCT FROM (c.label, c.date, c.time_label);

  -- 新しい候補は今ある最後の position の後ろに，渡された順で足す
  INSERT INTO public.attendance_choices (org_id, sheet_id, position, label, date, time_label)
  SELECT
    p_org_id,
    p_sheet_id,
    (
      SELECT COALESCE(max(t.position), -1)
      FROM public.attendance_choices t
      WHERE t.sheet_id = p_sheet_id AND t.org_id = p_org_id
    ) + row_number() OVER (ORDER BY e.ord),
    e.v ->> 'label',
    (e.v ->> 'date')::date,
    e.v ->> 'time_label'
  FROM jsonb_array_elements(p_choices) WITH ORDINALITY AS e(v, ord)
  WHERE e.v ->> 'id' IS NULL;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.save_app_attendance_choices(uuid, uuid, text, jsonb)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_app_attendance_choices(uuid, uuid, text, jsonb) TO service_role;

-- ------------------------------------------------------------
-- 5. アプリの出欠表への回答の保存
-- ------------------------------------------------------------

/**
 * アプリの出欠表に 1 人分の回答を保存する（回答用 URL からの回答と，master 以上による回答の修正）．
 *
 * p_response_id: NULL なら名前（p_name_key）が同じ回答を上書きし，無ければ足す（回答用 URL）．
 *                指定したときはその回答を書き換える（master の修正．名前を別の回答と同じにはできない）
 * p_answers:     { "<候補 ID>": 0〜3 }．書かれていない候補は未回答（0）にする．
 *                出欠表の候補でない ID があれば attendance_choices_changed を RAISE する
 *                （回答の画面を開いた後に候補が変わった．画面を読み込み直してもらう）
 * p_player_id:   名前から照合した選手（対象かるた会の選手でなければ NULL にする）
 * p_max_respondents: 1 つの出欠表の回答者の上限（足すときだけ確かめる）
 *
 * 同じ出欠表への保存は出欠表の行のロックで直列化する（同じ名前の同時の回答で 2 行にしない・position を重ねない）．
 * 内容の変わらない回答は書き換えない（変更履歴に出さない）．
 * 戻り値は保存した回答の ID．service role だけが呼べる（API がトークンまたはロールを確かめてから呼ぶ）．
 */
CREATE FUNCTION public.save_attendance_response(
  p_org_id uuid,
  p_sheet_id uuid,
  p_response_id uuid,
  p_name text,
  p_name_key text,
  p_comment text,
  p_answers jsonb,
  p_player_id uuid,
  p_max_respondents integer
)
RETURNS uuid
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_source text;
  v_answers smallint[];
  v_player uuid;
  v_id uuid;
BEGIN
  SELECT s.source INTO v_source
  FROM public.attendance_sheets s
  WHERE s.id = p_sheet_id AND s.org_id = p_org_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'attendance_sheet_not_found';
  END IF;
  IF v_source <> 'app' THEN
    RAISE EXCEPTION 'attendance_sheet_not_app';
  END IF;

  IF jsonb_typeof(p_answers) <> 'object' OR EXISTS (
    SELECT 1
    FROM jsonb_object_keys(p_answers) AS k
    WHERE NOT EXISTS (
      SELECT 1 FROM public.attendance_choices c
      WHERE c.sheet_id = p_sheet_id AND c.org_id = p_org_id AND c.id::text = k
    )
  ) THEN
    RAISE EXCEPTION 'attendance_choices_changed';
  END IF;

  -- 候補の position を添字にした配列にする（候補の無い添字は 0）
  v_answers := ARRAY(
    SELECT COALESCE((p_answers ->> c.id::text)::smallint, 0::smallint)
    FROM generate_series(
      0,
      (
        SELECT COALESCE(max(t.position), -1)
        FROM public.attendance_choices t
        WHERE t.sheet_id = p_sheet_id AND t.org_id = p_org_id
      )
    ) AS g(pos)
    LEFT JOIN public.attendance_choices c
      ON c.sheet_id = p_sheet_id AND c.org_id = p_org_id AND c.position = g.pos
    ORDER BY g.pos
  );

  SELECT p.id INTO v_player
  FROM public.players p
  WHERE p.id = p_player_id AND p.org_id = p_org_id;

  IF p_response_id IS NULL THEN
    SELECT r.id INTO v_id
    FROM public.attendance_responses r
    WHERE r.sheet_id = p_sheet_id AND r.org_id = p_org_id AND r.name_key = p_name_key
    ORDER BY r.position
    LIMIT 1;
  ELSE
    SELECT r.id INTO v_id
    FROM public.attendance_responses r
    WHERE r.id = p_response_id AND r.sheet_id = p_sheet_id AND r.org_id = p_org_id;
    IF v_id IS NULL THEN
      RAISE EXCEPTION 'attendance_response_not_found';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.attendance_responses r
      WHERE r.sheet_id = p_sheet_id AND r.org_id = p_org_id AND r.name_key = p_name_key AND r.id <> v_id
    ) THEN
      RAISE EXCEPTION 'attendance_name_taken';
    END IF;
  END IF;

  IF v_id IS NULL THEN
    IF (
      SELECT count(*) FROM public.attendance_responses r
      WHERE r.sheet_id = p_sheet_id AND r.org_id = p_org_id
    ) >= p_max_respondents THEN
      RAISE EXCEPTION 'attendance_too_many_responses';
    END IF;

    INSERT INTO public.attendance_responses (
      org_id, sheet_id, source_member_id, position, name, name_key, comment, answers, player_id
    )
    VALUES (
      p_org_id,
      p_sheet_id,
      'app:' || gen_random_uuid()::text,
      (
        SELECT COALESCE(max(r.position), -1) + 1
        FROM public.attendance_responses r
        WHERE r.sheet_id = p_sheet_id AND r.org_id = p_org_id
      ),
      p_name,
      p_name_key,
      p_comment,
      v_answers,
      v_player
    )
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.attendance_responses r
    SET name = p_name, name_key = p_name_key, comment = p_comment, answers = v_answers, player_id = v_player
    WHERE r.id = v_id
      AND (r.name, r.name_key, r.comment, r.answers, r.player_id)
        IS DISTINCT FROM (p_name, p_name_key, p_comment, v_answers, v_player);
  END IF;

  RETURN v_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION
  public.save_attendance_response(uuid, uuid, uuid, text, text, text, jsonb, uuid, integer)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.save_attendance_response(uuid, uuid, uuid, text, text, text, jsonb, uuid, integer)
TO service_role;
