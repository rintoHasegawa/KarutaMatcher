-- ============================================================
-- 「出欠表を編集」の保存時の衝突の検知（Issue #415）
-- ============================================================
-- 目的:
--   編集を開いている間にほかの master が候補を足して回答が集まっても，保存すると「載っていない候補は削除」に
--   なり，その候補と全員の回答が知らせなく消えていた．編集を始めたときの内容（p_expected）と今の内容を，
--   出欠表の行をロックした後に比べ，違えば何も書かずに止める．
--
-- 方式:
--   引数を足した CREATE OR REPLACE は別の関数（多重定義）になり，PostgREST がどちらを呼ぶか決められなくなるため，
--   DROP してから作り直し，権限を付け直す．p_expected は省略できる（マイグレーションはアプリの配信より先に
--   当たるため，その間の古いアプリの 4 引数の呼び出しを壊さない）．
--   関数の中身は，p_expected の比較のほかは 20261218075833 と同じ．
-- ============================================================

DROP FUNCTION public.save_app_attendance_choices(uuid, uuid, text, jsonb);

/**
 * アプリの出欠表の名前と候補を保存する（作成直後の候補の登録と，master 以上による編集．1 トランザクション）．
 *
 * p_choices: [{ id (uuid | null), label, date (YYYY-MM-DD), time_label (text | null) }]
 *   - id のある候補は内容を更新する（position は変えない）．id が無い候補は新しい position で足す
 *   - p_choices に無い候補は消す．消す前に，その position の回答を未回答（0）に戻す
 *   - 内容の変わらない行は書き換えない（変更履歴に出さない）
 * p_expected: { title, choices: [{ id, date, time_label }] }（編集を始めたときの内容）
 *   - 今の名前・候補（増減・日付・時間帯）と 1 つでも違えば，何も書かずに attendance_sheet_changed を RAISE する．
 *     回答は比べない（消すつもりの候補に回答が増えただけでは止めない）
 *   - NULL なら比べない（作成直後の候補の登録と，この引数を知らない古いアプリの呼び出し）
 * 出欠表がアプリのものでなければ attendance_sheet_not_app，id が別の出欠表の候補なら
 * attendance_choice_not_found を RAISE する．
 * service role だけが呼べる（API がロールと入力を確かめてから呼ぶ）．
 */
CREATE FUNCTION public.save_app_attendance_choices(
  p_org_id uuid,
  p_sheet_id uuid,
  p_title text,
  p_choices jsonb,
  p_expected jsonb DEFAULT NULL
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

  -- 出欠表の行をロックした後に比べる（比較と書き込みの間に，ほかの保存が挟まらない）
  IF p_expected IS NOT NULL AND (
    EXISTS (
      SELECT 1 FROM public.attendance_sheets s
      WHERE s.id = p_sheet_id
        AND s.org_id = p_org_id
        AND s.title IS DISTINCT FROM p_expected ->> 'title'
    )
    OR EXISTS (
      SELECT 1
      FROM jsonb_to_recordset(p_expected -> 'choices') AS e(id uuid, date date, time_label text)
      FULL JOIN (
        SELECT c.id, c.date, c.time_label
        FROM public.attendance_choices c
        WHERE c.sheet_id = p_sheet_id AND c.org_id = p_org_id
      ) AS t ON t.id = e.id
      WHERE (t.id, t.date, t.time_label) IS DISTINCT FROM (e.id, e.date, e.time_label)
    )
  ) THEN
    RAISE EXCEPTION 'attendance_sheet_changed';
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

REVOKE EXECUTE ON FUNCTION public.save_app_attendance_choices(uuid, uuid, text, jsonb, jsonb)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_app_attendance_choices(uuid, uuid, text, jsonb, jsonb) TO service_role;
