-- ============================================================
-- 団体戦（team_matches）
-- ============================================================
-- 目的:
--   同じ試合番号の複数のペア（matches の行）を「団体戦」としてまとめ，チーム名を付けて
--   チーム全体の勝敗を出せるようにする（PLAN_03 ステップ 8）．
--
-- 持ち方:
--   - 団体戦 1 件 = team_matches の 1 行（チーム A・チーム B の名前）．
--   - 団体戦に入れたペアは matches.team_match_id で団体戦を指す．ペアの player1 がチーム A，
--     player2 がチーム B の選手（ペアごとのチーム情報は持たない．左右の入れ替えで調整する）．
--   - 団体戦全体の勝敗はペアの勝敗から画面側で集計する（DB には持たない．手での上書きはしない）．
--   - 人数（3 対 3 等）は団体戦に含めたペアの数で決まるため列を持たない．
--   - 試合番号は持たない．試合番号の繰り下げ・詰め（POST /api/matches の途中挿入・
--     PUT /api/matches/shift）は matches だけを書き換えるため，ここに持つと食い違う．
--     団体戦の試合番号はペアの試合番号で決まる（同じ試合番号のペアだけをまとめるのは API で確かめる）．
--   - 日付は持つ．期間で絞り込んで取得するためと，複合外部キーで「同じかるた会・同じ日の
--     団体戦しか指せない」ことを DB で保証するため（対戦の日付は作成後に変わらない）．
--
-- 別のかるた会の団体戦を指させない:
--   外部キーの検査は RLS を通らないため，team_match_id だけの外部キーでは他の会の団体戦の
--   ID を指定できてしまう．(team_match_id, org_id, date) の複合外部キーにして，
--   同じ会・同じ日の団体戦しか指せないようにする．
--   団体戦を削除したときは，ペアを個人戦に戻す（team_match_id だけを NULL にする）．
-- ============================================================

-- ------------------------------------------------------------
-- 1. テーブル
-- ------------------------------------------------------------

CREATE TABLE public.team_matches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id),
  date date NOT NULL,
  team1_name text NOT NULL CHECK (char_length(btrim(team1_name)) BETWEEN 1 AND 50),
  team2_name text NOT NULL CHECK (char_length(btrim(team2_name)) BETWEEN 1 AND 50),
  updated_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- matches からの複合外部キーの参照先
  CONSTRAINT team_matches_id_org_date_key UNIQUE (id, org_id, date)
);

CREATE INDEX idx_team_matches_org_date ON public.team_matches (org_id, date);

ALTER TABLE public.matches ADD COLUMN team_match_id uuid;

ALTER TABLE public.matches
  ADD CONSTRAINT matches_team_match_fkey
  FOREIGN KEY (team_match_id, org_id, date)
  REFERENCES public.team_matches (id, org_id, date)
  ON DELETE SET NULL (team_match_id);

CREATE INDEX idx_matches_team_match_id ON public.matches (team_match_id);

-- ------------------------------------------------------------
-- 2. 権限と RLS（閲覧は全メンバー，作成・変更・削除は editor 以上．matches と同じ）
-- ------------------------------------------------------------

-- 20260701090000 の ALTER DEFAULT PRIVILEGES でも付くが，環境差で付かないことがあったため明示する
GRANT SELECT, INSERT, UPDATE, DELETE ON public.team_matches TO authenticated, service_role;

ALTER TABLE public.team_matches ENABLE ROW LEVEL SECURITY;

CREATE POLICY "team_matches_select" ON public.team_matches
  FOR SELECT USING (public.is_org_member(org_id));
CREATE POLICY "team_matches_insert" ON public.team_matches
  FOR INSERT WITH CHECK (
    public.current_user_role_in(org_id) IN ('admin', 'master', 'editor')
  );
CREATE POLICY "team_matches_update" ON public.team_matches
  FOR UPDATE USING (
    public.current_user_role_in(org_id) IN ('admin', 'master', 'editor')
  );
CREATE POLICY "team_matches_delete" ON public.team_matches
  FOR DELETE USING (
    public.current_user_role_in(org_id) IN ('admin', 'master', 'editor')
  );

-- ------------------------------------------------------------
-- 3. 変更履歴（監査ログ）の記録
-- ------------------------------------------------------------
-- 20261216000000 の audit_log_row_change をそのまま使う（org_id 列を持つテーブルはそのまま記録できる）

CREATE TRIGGER audit_log_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.team_matches
  FOR EACH ROW EXECUTE FUNCTION public.audit_log_row_change();

-- ------------------------------------------------------------
-- 4. 復元の対象に団体戦を加える
-- ------------------------------------------------------------
-- 20261216000000 の 2 つの関数を，team_matches を扱えるように置き換える（変更点は次の 3 つだけ）．
--   - audit_restore_apply_row: 書き込めるテーブルに team_matches を加える
--   - restore_audit_changes: c_restorable に team_matches を加える
--   - restore_audit_changes: 適用順の depth で team_matches を players と同じ 4（matches より親）にする．
--     作成・更新は対戦（5）より先に団体戦を作り直し，削除は対戦の付け替え（team_match_id を戻す）の後に行う
-- CREATE OR REPLACE は所有者・実行権限を引き継ぐが，念のため末尾で 20261216000000 と同じ権限に揃え直す．

/**
 * 1 行を目標状態にする（p_target が NULL なら削除，行が無ければ INSERT，あれば UPDATE）．
 * restore_audit_changes からだけ呼ぶ（呼び出し元で対象 org・テーブルを検証済みであること）．
 * 多層防御として，ここでも org_id で絞り込み，書き込み後の org_id を確かめる．
 * organizations は使用する区分テンプレート（grade_template_id）の付け替えだけを行う．
 */
CREATE OR REPLACE FUNCTION public.audit_restore_apply_row(
  p_table text,
  p_id uuid,
  p_org_id uuid,
  p_target jsonb,
  p_cols text[]
)
RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_exists boolean;
  v_list text;
  v_org uuid;
BEGIN
  IF p_table = 'organizations' THEN
    -- 会そのものの作成・削除や他の設定列（名前・ソート順）は戻さない
    IF p_target IS NULL OR p_id IS DISTINCT FROM p_org_id THEN
      RAISE EXCEPTION 'restore_invalid_table';
    END IF;
    UPDATE public.organizations
    SET grade_template_id = (p_target ->> 'grade_template_id')::uuid
    WHERE id = p_org_id;
    -- 他の会のテンプレートを指させない（共有テンプレートは可）
    IF EXISTS (
      SELECT 1
      FROM public.organizations o
      JOIN public.grade_templates t ON t.id = o.grade_template_id
      WHERE o.id = p_org_id AND t.org_id IS NOT NULL AND t.org_id <> p_org_id
    ) THEN
      RAISE EXCEPTION 'restore_cross_org';
    END IF;
    RETURN;
  END IF;

  IF p_table NOT IN ('players', 'team_matches', 'matches', 'match_rests', 'grade_templates', 'grade_options') THEN
    RAISE EXCEPTION 'restore_invalid_table';
  END IF;

  IF p_target IS NULL THEN
    EXECUTE format('DELETE FROM public.%I WHERE id = $1 AND org_id = $2', p_table)
      USING p_id, p_org_id;
    RETURN;
  END IF;

  SELECT string_agg(format('%I', c), ', ') INTO v_list FROM unnest(p_cols) AS c;

  EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I WHERE id = $1)', p_table)
    INTO v_exists USING p_id;

  IF v_exists THEN
    EXECUTE format(
      'UPDATE public.%1$I t SET (%2$s) = (SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I, $1)) '
      'WHERE t.id = $2 AND t.org_id = $3',
      p_table, v_list
    ) USING p_target, p_id, p_org_id;
  ELSE
    EXECUTE format(
      'INSERT INTO public.%1$I (%2$s) SELECT %2$s FROM jsonb_populate_record(NULL::public.%1$I, $1)',
      p_table, v_list
    ) USING p_target;
  END IF;

  EXECUTE format('SELECT org_id FROM public.%I WHERE id = $1', p_table) INTO v_org USING p_id;
  IF v_org IS DISTINCT FROM p_org_id THEN
    RAISE EXCEPTION 'restore_cross_org';
  END IF;
END;
$$;

/**
 * 変更履歴から復元する．プレビュー（p_dry_run = true）と実行を同じ判定で行う．
 *
 * p_mode:
 *   'operation' … p_operation_id と p_operation_user_id（NULL はシステム）の操作だけを戻す．
 *                 戻す行の現在の値がその操作の直後の値（new_data）と違えば「競合」とし，
 *                 p_force でなければスキップする．
 *   'since'     … p_since 以降の変更をまとめて戻す．p_since 以降に触られた各行を，
 *                 p_since 以降で最初のログの変更前（INSERT なら「存在しない」）の状態にする
 *                 （逐次の逆再生ではなく状態ベース）．
 *
 * memberships は記録・閲覧のみで復元しない（status = 'excluded'）．organizations は使用する区分テンプレート
 * （grade_template_id）だけを戻す（テンプレートの適用を戻すと参照も戻るように）．名前・ソート順は戻さない．
 * 実行時は p_expected_max_seq（プレビュー時の max_seq）を渡す．プレビュー後に対象へ新しい変更が
 * あれば 'restore_stale' で中止する（再プレビューを促す）．いずれかの行が制約違反等で戻せない場合は
 * 'restore_failed' で全体をロールバックする．
 *
 * 戻り値: { max_seq, applied, applied_count, operation_id, items: [{ table_name, record_id, kind,
 *          status: ok | conflict | noop | forbidden | excluded | error, reason, current, target }] }
 */
CREATE OR REPLACE FUNCTION public.restore_audit_changes(
  p_org_id uuid,
  p_mode text,
  p_operation_id uuid DEFAULT NULL,
  p_operation_user_id uuid DEFAULT NULL,
  p_since timestamptz DEFAULT NULL,
  p_dry_run boolean DEFAULT true,
  p_expected_max_seq bigint DEFAULT NULL,
  p_force boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
SET "TimeZone" = 'UTC'
AS $$
DECLARE
  c_restorable constant text[] := ARRAY[
    'grade_templates', 'organizations', 'grade_options', 'players', 'team_matches', 'matches', 'match_rests'
  ];
  -- organizations で戻す列（比較もこの列だけで行う）
  c_org_restore_cols constant text[] := ARRAY['id', 'grade_template_id'];
  c_max_rows constant integer := 2000;
  v_role text;
  v_max_seq bigint;
  v_plan jsonb;
  v_items jsonb := '[]'::jsonb;
  v_item jsonb;
  v_table text;
  v_id uuid;
  v_target jsonb;
  v_expected jsonb;
  v_current jsonb;
  v_cols text[];
  v_keys text[];
  v_kind text;
  v_status text;
  v_reason text;
  v_has_error boolean := false;
  v_applied integer := 0;
  v_new_operation uuid := gen_random_uuid();
  v_apply_target jsonb;
  v_apply_cols text[];
  v_org_key text;
  v_other_keys text[];
BEGIN
  -- 権限: そのかるた会の master / admin（ORG_SETTINGS_ROLES と同じ範囲）
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'restore_forbidden' USING ERRCODE = '42501';
  END IF;
  v_role := public.current_user_role_in(p_org_id);
  IF v_role IS NULL OR v_role NOT IN ('admin', 'master') THEN
    RAISE EXCEPTION 'restore_forbidden' USING ERRCODE = '42501';
  END IF;

  IF p_mode = 'operation' THEN
    IF p_operation_id IS NULL THEN
      RAISE EXCEPTION 'restore_invalid_argument';
    END IF;
  ELSIF p_mode = 'since' THEN
    IF p_since IS NULL THEN
      RAISE EXCEPTION 'restore_invalid_argument';
    END IF;
    -- 保存期間より前は，削除済みのログがあり得るため正しく戻せない
    IF p_since < now() - public.audit_log_retention() THEN
      RAISE EXCEPTION 'restore_too_old';
    END IF;
  ELSE
    RAISE EXCEPTION 'restore_invalid_argument';
  END IF;

  IF NOT p_dry_run AND p_expected_max_seq IS NULL THEN
    RAISE EXCEPTION 'restore_invalid_argument';
  END IF;

  -- 同じ会の復元を直列化する（プレビュー・実行とも）
  PERFORM pg_advisory_xact_lock(hashtextextended('audit_restore:' || p_org_id::text, 0));

  SELECT COALESCE(max(l.seq), 0) INTO v_max_seq FROM public.audit_logs l WHERE l.org_id = p_org_id;

  -- 行ごとの目標状態．適用順は
  --   1. 子テーブル（matches / match_rests）の削除
  --   2. 作成・更新（親 → 子．テンプレート → かるた会のテンプレート参照 → 区分 → 選手・団体戦 → 対戦・休み）
  --   3. 親テーブルの削除（子 → 親）
  -- （1 を先にするのは，休みの UNIQUE(org_id, date, match_no) の枠を空けてから戻すため．
  --  3 を後にするのは，対戦を元の選手・団体戦に戻してから後で追加された選手・団体戦を消すため．
  --  かるた会の参照を 2 で戻すのは，元のテンプレートを作り直した後に付け替え，
  --  付け替えた後で適用時に作られたテンプレートを 3 で消すため）
  WITH scope AS (
    SELECT l.*
    FROM public.audit_logs l
    WHERE l.org_id = p_org_id
      AND (
        (p_mode = 'since' AND l.created_at >= p_since)
        OR (p_mode = 'operation'
            AND l.operation_id = p_operation_id
            AND l.user_id IS NOT DISTINCT FROM p_operation_user_id)
      )
  ), firsts AS (
    SELECT DISTINCT ON (s.table_name, s.record_id) s.table_name, s.record_id, s.action, s.old_data, s.seq
    FROM scope s
    ORDER BY s.table_name, s.record_id, s.seq ASC
  ), lasts AS (
    SELECT DISTINCT ON (s.table_name, s.record_id) s.table_name, s.record_id, s.action, s.new_data
    FROM scope s
    ORDER BY s.table_name, s.record_id, s.seq DESC
  ), plan AS (
    SELECT
      f.table_name,
      f.record_id,
      f.seq,
      CASE WHEN f.action = 'INSERT' THEN NULL ELSE f.old_data END AS target,
      CASE WHEN la.action = 'DELETE' THEN NULL ELSE la.new_data END AS expected,
      CASE f.table_name
        WHEN 'grade_templates' THEN 1
        WHEN 'organizations' THEN 2
        WHEN 'grade_options' THEN 3
        WHEN 'players' THEN 4
        WHEN 'team_matches' THEN 4
        ELSE 5
      END AS depth
    FROM firsts f
    JOIN lasts la USING (table_name, record_id)
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'table_name', p.table_name,
    'record_id', p.record_id,
    'target', p.target,
    'expected', p.expected
  ) ORDER BY
    CASE
      WHEN NOT (p.table_name = ANY (c_restorable)) THEN 0
      WHEN p.target IS NULL AND p.depth = 5 THEN 1
      WHEN p.target IS NOT NULL THEN 2
      ELSE 3
    END,
    CASE WHEN p.target IS NULL THEN -p.depth ELSE p.depth END,
    p.seq
  ), '[]'::jsonb)
  INTO v_plan
  FROM plan p;

  IF jsonb_array_length(v_plan) > c_max_rows THEN
    RAISE EXCEPTION 'restore_too_large';
  END IF;

  IF NOT p_dry_run THEN
    -- 対象行を先にロックしてから，プレビュー後の変更が無いかを確かめる（TOCTOU 防止）．
    -- READ COMMITTED では各文が新しいスナップショットを取るため，ロック後の確認で
    -- ロック取得までにコミットされた変更のログが見える．
    FOR v_item IN SELECT value FROM jsonb_array_elements(v_plan) LOOP
      v_table := v_item ->> 'table_name';
      CONTINUE WHEN NOT (v_table = ANY (c_restorable));
      EXECUTE format('SELECT 1 FROM public.%I WHERE id = $1 FOR UPDATE', v_table)
        USING (v_item ->> 'record_id')::uuid;
    END LOOP;

    IF p_mode = 'since' THEN
      IF EXISTS (
        SELECT 1 FROM public.audit_logs l
        WHERE l.org_id = p_org_id AND l.seq > p_expected_max_seq
      ) THEN
        RAISE EXCEPTION 'restore_stale';
      END IF;
    ELSIF EXISTS (
      SELECT 1
      FROM public.audit_logs l
      JOIN jsonb_array_elements(v_plan) e
        ON l.table_name = e.value ->> 'table_name'
       AND l.record_id = (e.value ->> 'record_id')::uuid
      WHERE l.org_id = p_org_id AND l.seq > p_expected_max_seq
    ) THEN
      RAISE EXCEPTION 'restore_stale';
    END IF;

    PERFORM set_config('app.audit_operation', v_new_operation::text, true);
    PERFORM set_config(
      'app.audit_restore_of',
      jsonb_strip_nulls(jsonb_build_object(
        'mode', p_mode,
        'operation_id', p_operation_id,
        'user_id', p_operation_user_id,
        'since', p_since
      ))::text,
      true
    );
  END IF;

  -- プレビューでも実際に適用してみて制約違反等を行ごとに検出し，最後にまとめて巻き戻す
  BEGIN
    FOR v_item IN SELECT value FROM jsonb_array_elements(v_plan) LOOP
      v_table := v_item ->> 'table_name';
      v_id := (v_item ->> 'record_id')::uuid;
      v_target := NULLIF(v_item -> 'target', 'null'::jsonb);
      v_expected := NULLIF(v_item -> 'expected', 'null'::jsonb);
      v_current := NULL;
      v_kind := NULL;
      v_status := 'ok';
      v_reason := NULL;

      IF NOT (v_table = ANY (c_restorable)) THEN
        v_status := 'excluded';
        v_reason := 'not_restorable_table';
      ELSE
        EXECUTE format('SELECT to_jsonb(x) FROM public.%I x WHERE x.id = $1', v_table)
          INTO v_current USING v_id;
        IF v_table = 'organizations' THEN
          v_cols := c_org_restore_cols;
          -- organizations は行そのものがかるた会（所属は id で判定する）
          v_org_key := 'id';
        ELSE
          v_cols := public.audit_table_columns(v_table);
          v_org_key := 'org_id';
        END IF;

        v_kind := CASE
          WHEN v_current IS NULL AND v_target IS NOT NULL THEN 'insert'
          WHEN v_current IS NOT NULL AND v_target IS NULL THEN 'delete'
          WHEN v_current IS NOT NULL AND v_target IS NOT NULL THEN 'update'
          ELSE 'none'
        END;

        -- 他の会の行には決して触れない（現在の行・戻す先の値の両方で確かめる）
        IF (v_current IS NOT NULL AND v_current ->> v_org_key IS DISTINCT FROM p_org_id::text)
           OR (v_target IS NOT NULL AND v_target ->> v_org_key IS DISTINCT FROM p_org_id::text) THEN
          v_status := 'forbidden';
          v_reason := 'other_org';
        ELSIF v_table = 'organizations' AND (v_current IS NULL OR v_target IS NULL) THEN
          -- かるた会の作成・削除は記録していないが，念のため戻す対象にしない
          v_status := 'excluded';
          v_reason := 'not_restorable_table';
        ELSE
          -- 既に目標の状態なら何もしない（updated_by は比較しない）
          IF v_target IS NULL THEN
            IF v_current IS NULL THEN
              v_status := 'noop';
            END IF;
          ELSIF v_current IS NOT NULL THEN
            SELECT array_agg(k) INTO v_keys
            FROM unnest(v_cols) AS k
            WHERE v_target ? k AND k <> 'updated_by';
            IF public.audit_project(v_current, v_keys) = public.audit_project(v_target, v_keys) THEN
              v_status := 'noop';
            END IF;
          END IF;

          -- 操作を選んで戻す場合: その操作の後に別の変更があれば競合
          IF v_status = 'ok' AND p_mode = 'operation' THEN
            IF v_expected IS NULL OR v_current IS NULL THEN
              IF (v_expected IS NULL) <> (v_current IS NULL) THEN
                v_status := 'conflict';
                v_reason := 'changed_after_operation';
              END IF;
            ELSE
              SELECT array_agg(k) INTO v_keys
              FROM unnest(v_cols) AS k
              WHERE v_expected ? k AND k <> 'updated_by';
              IF public.audit_project(v_current, v_keys) <> public.audit_project(v_expected, v_keys) THEN
                v_status := 'conflict';
                v_reason := 'changed_after_operation';
              END IF;
            END IF;
          END IF;

          IF v_table = 'organizations' THEN
            -- 名前・ソート順の違いは戻さない．テンプレート参照に差が無ければ「戻せない変更」として見せる
            SELECT array_agg(k) INTO v_other_keys
            FROM unnest(public.audit_table_columns('organizations')) AS k
            WHERE v_target ? k AND NOT (k = ANY (c_org_restore_cols));
            IF public.audit_project(v_current, v_other_keys) <> public.audit_project(v_target, v_other_keys) THEN
              IF v_status = 'noop' THEN
                v_status := 'excluded';
                v_reason := 'org_settings_not_restorable';
              ELSIF v_reason IS NULL THEN
                v_reason := 'org_other_settings_kept';
              END IF;
            END IF;
          END IF;

          IF v_status = 'ok' OR (v_status = 'conflict' AND p_force) THEN
            v_apply_target := v_target;
            IF v_apply_target IS NOT NULL THEN
              -- 最終更新者は復元した人にする
              IF 'updated_by' = ANY (v_cols) THEN
                v_apply_target := v_apply_target || jsonb_build_object('updated_by', auth.uid());
              END IF;
              SELECT array_agg(k) INTO v_apply_cols
              FROM unnest(v_cols) AS k
              WHERE v_apply_target ? k;
            END IF;

            BEGIN
              PERFORM public.audit_restore_apply_row(v_table, v_id, p_org_id, v_apply_target, v_apply_cols);
              v_applied := v_applied + 1;
            EXCEPTION WHEN OTHERS THEN
              v_has_error := true;
              v_status := 'error';
              v_reason := CASE SQLSTATE
                WHEN '23505' THEN 'unique_violation'
                WHEN '23503' THEN 'foreign_key_violation'
                WHEN '23502' THEN 'not_null_violation'
                WHEN '23514' THEN 'check_violation'
                ELSE 'failed'
              END;
            END;
          END IF;
        END IF;
      END IF;

      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'table_name', v_table,
        'record_id', v_id,
        'kind', v_kind,
        'status', v_status,
        'reason', v_reason,
        'current', v_current,
        'target', v_target
      ));
    END LOOP;

    IF NOT p_dry_run AND v_has_error THEN
      RAISE EXCEPTION 'restore_failed' USING DETAIL = v_items::text;
    END IF;

    IF p_dry_run THEN
      -- 試しに適用した内容（とそのログ）をすべて巻き戻す
      RAISE EXCEPTION 'restore_preview_rollback' USING ERRCODE = 'KM001';
    END IF;
  EXCEPTION WHEN SQLSTATE 'KM001' THEN
    NULL;
  END;

  IF NOT p_dry_run THEN
    -- 同じトランザクションで後に続く書き込みを復元操作として記録しない
    PERFORM set_config('app.audit_operation', '', true);
    PERFORM set_config('app.audit_restore_of', '', true);
  END IF;

  RETURN jsonb_build_object(
    'max_seq', v_max_seq,
    'applied', NOT p_dry_run,
    'applied_count', CASE WHEN p_dry_run THEN 0 ELSE v_applied END,
    'operation_id', CASE WHEN p_dry_run THEN NULL ELSE v_new_operation END,
    'items', v_items
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION
  public.audit_restore_apply_row(text, uuid, uuid, jsonb, text[]),
  public.restore_audit_changes(uuid, text, uuid, uuid, timestamptz, boolean, bigint, boolean)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.restore_audit_changes(uuid, text, uuid, uuid, timestamptz, boolean, bigint, boolean)
TO authenticated;
