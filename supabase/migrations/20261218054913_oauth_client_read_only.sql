-- ============================================================
-- AI クライアント（OAuth のトークン）からの書き込みを拒否する（読み取り専用の担保）
-- ============================================================
-- 目的（Issue #189．docs/05_TECH/TECH_01_MCPサーバー設計.md「読み取り専用の担保」）:
--   Supabase Auth の OAuth 2.1 サーバーが AI クライアントに発行するアクセストークンは，
--   通常のログインと同じく「そのユーザーとして」Supabase の API を直接呼べる．
--   MCP サーバーのツールを読み取り系だけにしても，トークンを持つクライアントが
--   REST API（PostgREST）を直接呼べば書き込めてしまうため，DB 側で拒否する．
--
-- OAuth のトークンの見分け方:
--   OAuth で発行されたトークンには client_id クレーム（OAuth クライアントの ID）が入り，
--   通常のログインのトークン・anon キー・service role キーには無い．判定は
--   public.is_oauth_client_request() 1 か所にまとめる．
--
-- 拒否する経路:
--   1. public スキーマの全テーブルの INSERT・UPDATE・DELETE
--      RESTRICTIVE ポリシー（既存の PERMISSIVE ポリシーと AND で効く）を全テーブルに足す．
--      SELECT には足さない（読み取りは今までどおり RLS の範囲で通す）．
--      ※ 今後 public にテーブルを足すときは，同じ 3 つのポリシーを足すこと
--        （下の DO ブロックの CREATE POLICY と同じ形．足し忘れは
--         supabase/tests/oauth_client_read_only.test.ts が検出する）
--   2. realtime.messages の INSERT（Presence の送信）
--   3. 書き込む SECURITY DEFINER 関数（RLS を通らない）: restore_audit_changes の先頭で拒否する．
--      authenticated・anon が実行できる SECURITY DEFINER 関数のうち，書き込みうる（VOLATILE の）
--      ものはこれだけ（is_org_member・current_user_role_in・list_audit_operations は STABLE で
--      書き込めない．トリガー関数は RPC で呼べず，書き込み自体が 1 で拒否されれば動かない）．
--      今後 VOLATILE の SECURITY DEFINER 関数を authenticated に開けるときは，先頭で
--      is_oauth_client_request() を確かめること（足し忘れはテストが検出する）
--
-- 対象外（TECH_01「既知の制約」）:
--   Supabase Auth の API（/auth/v1/user の更新等）・Storage は DB のポリシーでは塞げない
--   （Storage はバケットもポリシーも無く，今は書き込めない）
--
-- 段階 3（書き込み系のツール）では，許可するテーブル・操作のポリシーだけを外す（または条件を緩める）．
-- ============================================================

-- ------------------------------------------------------------
-- 1. 判定のヘルパー
-- ------------------------------------------------------------

/**
 * 今のリクエストが OAuth のアクセストークン（AI クライアント）によるものか．
 * JWT の client_id クレームがあれば true．JWT が無い（postgres 等の直接接続）・
 * 通常のログイン・anon・service role では false．
 */
CREATE FUNCTION public.is_oauth_client_request()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = ''
AS $$
  SELECT COALESCE(auth.jwt() ->> 'client_id', '') <> ''
$$;

COMMENT ON FUNCTION public.is_oauth_client_request() IS
  'OAuth のアクセストークン（JWT に client_id がある＝AI クライアント）によるリクエストか（書き込み拒否の RLS 用）';

-- 20260701090000 の ALTER DEFAULT PRIVILEGES で付いた EXECUTE を整理し，明示する．
-- RESTRICTIVE ポリシーは対象ロールが public（anon を含む）のため，ポリシーの評価で呼べるよう
-- anon・authenticated に付ける（JWT のクレームを見るだけで情報は返さない）．
-- service_role は RLS を迂回するが，関数の中から呼ぶ処理を壊さないため付ける
REVOKE EXECUTE ON FUNCTION public.is_oauth_client_request() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_oauth_client_request() TO anon, authenticated, service_role;

-- ------------------------------------------------------------
-- 2. public の全テーブルに RESTRICTIVE ポリシーを足す
-- ------------------------------------------------------------
-- (SELECT ...) で包むのは，行ごとではなく 1 文に 1 回だけ評価させるため（initPlan）

DO $$
DECLARE
  v_table text;
BEGIN
  FOR v_table IN
    SELECT c.relname
    FROM pg_catalog.pg_class c
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
    ORDER BY c.relname
  LOOP
    EXECUTE format(
      'CREATE POLICY oauth_client_no_insert ON public.%I AS RESTRICTIVE FOR INSERT TO public '
      'WITH CHECK (NOT (SELECT public.is_oauth_client_request()))',
      v_table
    );
    EXECUTE format(
      'CREATE POLICY oauth_client_no_update ON public.%I AS RESTRICTIVE FOR UPDATE TO public '
      'USING (NOT (SELECT public.is_oauth_client_request())) '
      'WITH CHECK (NOT (SELECT public.is_oauth_client_request()))',
      v_table
    );
    EXECUTE format(
      'CREATE POLICY oauth_client_no_delete ON public.%I AS RESTRICTIVE FOR DELETE TO public '
      'USING (NOT (SELECT public.is_oauth_client_request()))',
      v_table
    );
  END LOOP;
END;
$$;

-- ------------------------------------------------------------
-- 3. realtime.messages の INSERT（Presence の送信）を拒否する
-- ------------------------------------------------------------
-- 受信（SELECT）は 20261218000000 のポリシーのまま．Broadcast の送信は元から許していない

CREATE POLICY oauth_client_no_insert ON realtime.messages
  AS RESTRICTIVE
  FOR INSERT
  TO public
  WITH CHECK (NOT (SELECT public.is_oauth_client_request()));

-- ------------------------------------------------------------
-- 4. restore_audit_changes（SECURITY DEFINER．RLS を通らない）の先頭で拒否する
-- ------------------------------------------------------------
-- 本文は 20261217010000_team_matches.sql の定義に「OAuth のトークンなら拒否」を先頭に足しただけ．
-- プレビュー（p_dry_run = true）も含めて拒否する（AI 連携で変更履歴からの復元は提供しない）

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
  -- AI クライアント（OAuth のトークン）からは呼べない（読み取り専用の担保．プレビューも含む）
  IF public.is_oauth_client_request() THEN
    RAISE EXCEPTION 'oauth_client_read_only' USING ERRCODE = '42501';
  END IF;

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

-- 権限（authenticated だけが実行できる）は CREATE OR REPLACE で変わらない（20261217010000 のまま）
