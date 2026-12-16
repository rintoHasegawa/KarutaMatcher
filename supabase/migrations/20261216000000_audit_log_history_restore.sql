-- ============================================================
-- 変更履歴（監査ログ）の自動記録・閲覧・復元
-- ============================================================
-- 目的:
--   共同利用にあたり「だれが・いつ・何を変更したか」をかるた会の全メンバーが見られるようにし，
--   対戦記録の改ざんや誤操作に気づけるようにする．あわせて master / admin が過去の変更を
--   復元できるようにする（日時指定でまとめて戻す／操作を選んでその操作だけ戻す）．
--
-- 記録の方式:
--   アプリからの記録（旧 src/lib/audit.ts の createAuditLog）はどこからも呼ばれておらず，
--   経路ごとの呼び忘れも起こりうるため，DB の AFTER 行トリガーで記録する．
--   audit_logs への書き込みはトリガー（SECURITY DEFINER）だけが行い，anon / authenticated からの
--   INSERT / UPDATE / DELETE / TRUNCATE は権限ごと取り上げる
--   （20260805010000 で INSERT ポリシーを削除した経緯: 偽ログを service role の Undo に
--   食わせて他 org を改ざんできた．TRUNCATE は RLS の対象外のため GRANT 側で塞ぐ）．
--
-- 操作者（user_id）:
--   auth.uid()．ただし service role（RLS バイパスの API ルート）は JWT に利用者が載らないため，
--   auth.role() = 'service_role' のときに限りリクエストヘッダー x-audit-actor を信用する．
--   service role の鍵はサーバー専用であり，利用者がこのヘッダーで操作者を詐称することはできない
--   （authenticated のリクエストに付けても無視する）．マイグレーション・seed・pg_cron 等
--   ヘッダーの無い経路は NULL（画面では「システム」）．
--
-- 操作 ID（operation_id）:
--   1 回の API リクエストで行う複数の書き込みを 1 操作として表示するためのグルーピングキー．
--   優先順位: (1) GUC app.audit_operation（復元関数が設定） (2) ヘッダー x-audit-operation
--   （API ルートがリクエストごとに UUID を付ける） (3) トランザクション ID から作る決定的な UUID．
--   ヘッダーは利用者も付けられるため「ヒント」にすぎない．表示上のグルーピングは
--   (org_id, user_id, operation_id) とし，認可・復元対象の判定は必ず行ごとの org_id で行う．
--
-- 保存期間:
--   1 年．pg_cron で毎日それより古いログを削除する．
-- ============================================================

-- ------------------------------------------------------------
-- 1. audit_logs の拡張
-- ------------------------------------------------------------

-- 同一トランザクション内の行は created_at（= now()）が同時刻になるため，
-- 順序・競合判定・プレビューはすべて seq で行う
ALTER TABLE public.audit_logs
  ADD COLUMN seq bigint GENERATED ALWAYS AS IDENTITY,
  ADD COLUMN operation_id uuid,
  -- user_id は退会（auth ユーザーの削除）で NULL になるため，
  -- 「もともと操作者が分かっていたか」を別に残す（user: 利用者の操作 / system: 操作者なし）
  ADD COLUMN actor_type text NOT NULL DEFAULT 'system'
    CHECK (actor_type IN ('user', 'system')),
  -- 復元操作で書かれたログに，何を戻した復元かを残す（{"mode": "operation" | "since", ...}）
  ADD COLUMN restore_of jsonb;

-- 旧 Undo 時代のログ（通常は 0 件）も 1 件ずつ別操作として扱えるようにする
UPDATE public.audit_logs SET operation_id = id WHERE operation_id IS NULL;
UPDATE public.audit_logs SET actor_type = 'user' WHERE user_id IS NOT NULL;
ALTER TABLE public.audit_logs ALTER COLUMN operation_id SET NOT NULL;

ALTER TABLE public.audit_logs ADD CONSTRAINT audit_logs_seq_key UNIQUE (seq);

-- 退会したユーザーのログも残す（表示は「退会済みユーザー」）
ALTER TABLE public.audit_logs ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE public.audit_logs
  DROP CONSTRAINT audit_logs_user_id_fkey,
  ADD CONSTRAINT audit_logs_user_id_fkey
    FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;

-- かるた会の削除ではログも消す（会が無くなれば閲覧・復元の主体も無い）
ALTER TABLE public.audit_logs
  DROP CONSTRAINT audit_logs_org_id_fkey,
  ADD CONSTRAINT audit_logs_org_id_fkey
    FOREIGN KEY (org_id) REFERENCES public.organizations(id) ON DELETE CASCADE;

CREATE INDEX idx_audit_logs_org_seq ON public.audit_logs (org_id, seq DESC);
CREATE INDEX idx_audit_logs_org_operation ON public.audit_logs (org_id, operation_id, seq);
CREATE INDEX idx_audit_logs_org_record ON public.audit_logs (org_id, table_name, record_id, seq);
CREATE INDEX idx_audit_logs_created_at ON public.audit_logs (created_at);

-- 書き込みはトリガー（関数の所有者権限）だけが行う．
-- 20260701090000 の GRANT ALL（ALTER DEFAULT PRIVILEGES を含む）で付いた権限を取り上げる．
REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
  ON public.audit_logs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON SEQUENCE public.audit_logs_seq_seq FROM PUBLIC, anon, authenticated;
-- SELECT は従来どおり RLS（audit_logs_select: is_org_member(org_id)）で同じ会のメンバーに限る

-- ------------------------------------------------------------
-- 2. grade_options に org_id を非正規化する
-- ------------------------------------------------------------
-- grade_options は template_id 経由でしか会が分からない．テンプレート削除の CASCADE で
-- 区分が消えるとき，AFTER トリガーの時点では親テンプレートが既に無く会を引けないため，
-- 行自身に org_id を持たせる（共有テンプレートの区分は NULL）．
-- 値はトリガーで常に親から設定し，クライアントの指定は無視する．

ALTER TABLE public.grade_options
  ADD COLUMN org_id uuid REFERENCES public.organizations(id) ON DELETE CASCADE;

-- 監査トリガーを作る前にバックフィルする（このマイグレーションの更新はログに載せない）
UPDATE public.grade_options o
SET org_id = t.org_id
FROM public.grade_templates t
WHERE t.id = o.template_id;

CREATE INDEX idx_grade_options_org_id ON public.grade_options (org_id);

CREATE FUNCTION public.grade_options_set_org_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  SELECT t.org_id INTO NEW.org_id
  FROM public.grade_templates t
  WHERE t.id = NEW.template_id;
  RETURN NEW;
END;
$$;

CREATE TRIGGER grade_options_set_org_id
  BEFORE INSERT OR UPDATE OF template_id, org_id ON public.grade_options
  FOR EACH ROW EXECUTE FUNCTION public.grade_options_set_org_id();

-- seed.sql は session_replication_role = 'replica' で投入するため，通常のトリガーは発火しない．
-- org_id の設定は整合性のために常に必要なので ALWAYS にする．
ALTER TABLE public.grade_options ENABLE ALWAYS TRIGGER grade_options_set_org_id;

CREATE FUNCTION public.grade_templates_sync_option_org_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- 子の BEFORE トリガーが親から org_id を取り直す
  UPDATE public.grade_options SET org_id = NEW.org_id WHERE template_id = NEW.id;
  RETURN NULL;
END;
$$;

CREATE TRIGGER grade_templates_sync_option_org_id
  AFTER UPDATE OF org_id ON public.grade_templates
  FOR EACH ROW
  WHEN (OLD.org_id IS DISTINCT FROM NEW.org_id)
  EXECUTE FUNCTION public.grade_templates_sync_option_org_id();

-- ------------------------------------------------------------
-- 3. 記録用のヘルパーと監査トリガー
-- ------------------------------------------------------------

/** 変更履歴の保存期間（掃除と「日時を指定して戻す」の下限で共有する） */
CREATE FUNCTION public.audit_log_retention()
RETURNS interval
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$ SELECT interval '1 year' $$;

/** UUID の形の文字列なら uuid に変換し，そうでなければ NULL（キャスト例外で書き込みを落とさない） */
CREATE FUNCTION public.audit_try_uuid(p_value text)
RETURNS uuid
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
BEGIN
  IF p_value ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN p_value::uuid;
  END IF;
  RETURN NULL;
END;
$$;

/** PostgREST が設定するリクエストヘッダーを 1 つ読む（解析できなければ NULL） */
CREATE FUNCTION public.audit_request_header(p_name text)
RETURNS text
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
BEGIN
  RETURN (NULLIF(current_setting('request.headers', true), '')::jsonb) ->> p_name;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;
END;
$$;

CREATE FUNCTION public.audit_log_row_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
-- to_jsonb の時刻表記をセッションに依存させない（復元時の比較で同じ表記になるように）
SET "TimeZone" = 'UTC'
AS $$
DECLARE
  v_old jsonb;
  v_new jsonb;
  v_orgs uuid[];
  v_org uuid;
  v_actor uuid;
  v_operation uuid;
  v_restore_text text;
  v_restore_of jsonb;
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN
    v_old := to_jsonb(OLD);
  END IF;
  IF TG_OP IN ('UPDATE', 'INSERT') THEN
    v_new := to_jsonb(NEW);
  END IF;

  -- 値が変わらない更新（updated_by だけの更新を含む）は履歴に出さない
  IF TG_OP = 'UPDATE' AND (v_old - 'updated_by') = (v_new - 'updated_by') THEN
    RETURN NULL;
  END IF;

  IF TG_TABLE_NAME = 'organizations' THEN
    v_orgs := ARRAY[(v_new ->> 'id')::uuid];
  ELSE
    -- org_id を書き換える更新は移動元・移動先の両方の会に記録する
    v_orgs := ARRAY(
      SELECT DISTINCT x
      FROM unnest(ARRAY[(v_old ->> 'org_id')::uuid, (v_new ->> 'org_id')::uuid]) AS x
      WHERE x IS NOT NULL
    );
  END IF;

  -- 共有の区分テンプレート（org_id IS NULL）とその区分は記録しない
  IF cardinality(v_orgs) = 0 THEN
    RETURN NULL;
  END IF;

  -- current_user は SECURITY DEFINER では常に所有者になるため判定に使わない
  IF auth.role() = 'service_role' THEN
    v_actor := public.audit_try_uuid(public.audit_request_header('x-audit-actor'));
  ELSE
    v_actor := auth.uid();
  END IF;
  -- 存在しないユーザーを指すと FK 違反で本体の書き込みまで失敗するため NULL にする
  IF v_actor IS NOT NULL AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = v_actor) THEN
    v_actor := NULL;
  END IF;

  v_operation := COALESCE(
    public.audit_try_uuid(current_setting('app.audit_operation', true)),
    public.audit_try_uuid(public.audit_request_header('x-audit-operation')),
    md5('txid:' || pg_current_xact_id()::text)::uuid
  );

  v_restore_text := current_setting('app.audit_restore_of', true);
  IF v_restore_text IS NOT NULL AND v_restore_text <> '' THEN
    BEGIN
      v_restore_of := v_restore_text::jsonb;
    EXCEPTION WHEN OTHERS THEN
      v_restore_of := NULL;
    END;
  END IF;

  FOREACH v_org IN ARRAY v_orgs LOOP
    -- かるた会の削除に伴う CASCADE（memberships 等）では会が既に無い．
    -- 記録すると audit_logs.org_id の FK 違反で会の削除自体が失敗するため記録しない．
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM public.organizations o WHERE o.id = v_org);

    INSERT INTO public.audit_logs (
      org_id, user_id, actor_type, action, table_name, record_id,
      old_data, new_data, operation_id, restore_of
    ) VALUES (
      v_org,
      v_actor,
      CASE WHEN v_actor IS NULL THEN 'system' ELSE 'user' END,
      TG_OP,
      TG_TABLE_NAME,
      (COALESCE(v_new, v_old) ->> 'id')::uuid,
      v_old,
      v_new,
      v_operation,
      v_restore_of
    );
  END LOOP;

  RETURN NULL;
END;
$$;

CREATE TRIGGER audit_log_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.players
  FOR EACH ROW EXECUTE FUNCTION public.audit_log_row_change();
CREATE TRIGGER audit_log_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.matches
  FOR EACH ROW EXECUTE FUNCTION public.audit_log_row_change();
CREATE TRIGGER audit_log_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.match_rests
  FOR EACH ROW EXECUTE FUNCTION public.audit_log_row_change();
CREATE TRIGGER audit_log_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.grade_templates
  FOR EACH ROW EXECUTE FUNCTION public.audit_log_row_change();
CREATE TRIGGER audit_log_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.grade_options
  FOR EACH ROW EXECUTE FUNCTION public.audit_log_row_change();
CREATE TRIGGER audit_log_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.memberships
  FOR EACH ROW EXECUTE FUNCTION public.audit_log_row_change();
-- organizations は設定の変更（UPDATE）だけを記録する．作成・削除は記録しない
-- （作成失敗時のロールバック削除: src/app/api/organizations/route.ts を妨げないため）．
CREATE TRIGGER audit_log_changes
  AFTER UPDATE ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.audit_log_row_change();

-- ------------------------------------------------------------
-- 4. 保存期間（1 年）を過ぎたログの削除
-- ------------------------------------------------------------

CREATE FUNCTION public.purge_expired_audit_logs()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_count integer;
BEGIN
  DELETE FROM public.audit_logs
  WHERE created_at < now() - public.audit_log_retention();
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog;

-- 同名ジョブがあれば上書きされる（再適用しても重複しない）
SELECT cron.schedule(
  'purge-expired-audit-logs',
  '30 18 * * *', -- 毎日 03:30 JST（UTC 18:30）
  'SELECT public.purge_expired_audit_logs()'
);

-- ------------------------------------------------------------
-- 5. 変更履歴の一覧（操作単位）
-- ------------------------------------------------------------

/**
 * 変更履歴を操作単位（org_id, user_id, operation_id）にまとめて新しい順に返す．
 * 呼び出し元がそのかるた会のメンバーであることを確かめる（RLS と同じ範囲）．
 * changes は操作内の先頭 p_change_limit 件（行ごとの詳細表示用）．
 */
CREATE FUNCTION public.list_audit_operations(
  p_org_id uuid,
  p_limit integer DEFAULT 20,
  p_before_seq bigint DEFAULT NULL,
  p_from timestamptz DEFAULT NULL,
  p_to timestamptz DEFAULT NULL,
  p_user_id uuid DEFAULT NULL,
  p_table text DEFAULT NULL,
  p_change_limit integer DEFAULT 200
)
RETURNS TABLE (
  operation_id uuid,
  user_id uuid,
  actor_type text,
  first_seq bigint,
  last_seq bigint,
  started_at timestamptz,
  change_count bigint,
  tables text[],
  restore_of jsonb,
  changes jsonb
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
SET "TimeZone" = 'UTC'
AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_org_member(p_org_id) THEN
    RAISE EXCEPTION 'audit_forbidden' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH groups AS (
    SELECT
      l.operation_id,
      l.user_id,
      max(l.actor_type) AS actor_type,
      min(l.seq) AS first_seq,
      max(l.seq) AS last_seq,
      min(l.created_at) AS started_at,
      count(*) AS change_count,
      array_agg(DISTINCT l.table_name) AS tables,
      (array_agg(l.restore_of ORDER BY l.seq) FILTER (WHERE l.restore_of IS NOT NULL))[1] AS restore_of
    FROM public.audit_logs l
    WHERE l.org_id = p_org_id
      AND (p_from IS NULL OR l.created_at >= p_from)
      AND (p_to IS NULL OR l.created_at < p_to)
      AND (p_user_id IS NULL OR l.user_id = p_user_id)
    GROUP BY l.operation_id, l.user_id
    HAVING (p_before_seq IS NULL OR max(l.seq) < p_before_seq)
      AND (p_table IS NULL OR bool_or(l.table_name = p_table))
    ORDER BY max(l.seq) DESC
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100)
  )
  SELECT
    g.operation_id,
    g.user_id,
    g.actor_type,
    g.first_seq,
    g.last_seq,
    g.started_at,
    g.change_count,
    g.tables,
    g.restore_of,
    (
      SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'seq', c.seq,
        'action', c.action,
        'table_name', c.table_name,
        'record_id', c.record_id,
        'old_data', c.old_data,
        'new_data', c.new_data,
        'created_at', c.created_at
      ) ORDER BY c.seq), '[]'::jsonb)
      FROM (
        SELECT l2.*
        FROM public.audit_logs l2
        WHERE l2.org_id = p_org_id
          AND l2.operation_id = g.operation_id
          AND l2.user_id IS NOT DISTINCT FROM g.user_id
        ORDER BY l2.seq
        LIMIT LEAST(GREATEST(COALESCE(p_change_limit, 200), 1), 1000)
      ) c
    )
  FROM groups g
  ORDER BY g.last_seq DESC;
END;
$$;

-- ------------------------------------------------------------
-- 6. 復元
-- ------------------------------------------------------------

/** 指定したキーだけを残した jsonb を返す（比較対象の列をそろえる） */
CREATE FUNCTION public.audit_project(p_data jsonb, p_keys text[])
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT COALESCE(jsonb_object_agg(k, p_data -> k), '{}'::jsonb)
  FROM unnest(p_keys) AS k
  WHERE p_data ? k
$$;

/** テーブルの現在の列名（削除済み・生成列を除く） */
CREATE FUNCTION public.audit_table_columns(p_table text)
RETURNS text[]
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT COALESCE(array_agg(a.attname::text ORDER BY a.attnum), ARRAY[]::text[])
  FROM pg_catalog.pg_attribute a
  WHERE a.attrelid = pg_catalog.to_regclass('public.' || quote_ident(p_table))
    AND a.attnum > 0
    AND NOT a.attisdropped
    AND a.attgenerated = ''
$$;

/**
 * 1 行を目標状態にする（p_target が NULL なら削除，行が無ければ INSERT，あれば UPDATE）．
 * restore_audit_changes からだけ呼ぶ（呼び出し元で対象 org・テーブルを検証済みであること）．
 * 多層防御として，ここでも org_id で絞り込み，書き込み後の org_id を確かめる．
 * organizations は使用する区分テンプレート（grade_template_id）の付け替えだけを行う．
 */
CREATE FUNCTION public.audit_restore_apply_row(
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

  IF p_table NOT IN ('players', 'matches', 'match_rests', 'grade_templates', 'grade_options') THEN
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
CREATE FUNCTION public.restore_audit_changes(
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
    'grade_templates', 'organizations', 'grade_options', 'players', 'matches', 'match_rests'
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
  --   2. 作成・更新（親 → 子．テンプレート → かるた会のテンプレート参照 → 区分 → 選手 → 対戦・休み）
  --   3. 親テーブルの削除（子 → 親）
  -- （1 を先にするのは，休みの UNIQUE(org_id, date, match_no) の枠を空けてから戻すため．
  --  3 を後にするのは，対戦を元の選手に戻してから後で追加された選手を消すため．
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

-- ------------------------------------------------------------
-- 7. 関数の実行権限
-- ------------------------------------------------------------
-- 20260701090000 の ALTER DEFAULT PRIVILEGES により，public に作った関数は
-- anon / authenticated にも EXECUTE が付き /rest/v1/rpc から呼べてしまう．
-- 内部用の関数はすべて取り上げ，画面から使う 2 つだけ authenticated に付ける．

REVOKE EXECUTE ON FUNCTION
  public.grade_options_set_org_id(),
  public.grade_templates_sync_option_org_id(),
  public.audit_log_retention(),
  public.audit_try_uuid(text),
  public.audit_request_header(text),
  public.audit_log_row_change(),
  public.purge_expired_audit_logs(),
  public.audit_project(jsonb, text[]),
  public.audit_table_columns(text),
  public.audit_restore_apply_row(text, uuid, uuid, jsonb, text[]),
  public.list_audit_operations(uuid, integer, bigint, timestamptz, timestamptz, uuid, text, integer),
  public.restore_audit_changes(uuid, text, uuid, uuid, timestamptz, boolean, bigint, boolean)
FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public.list_audit_operations(uuid, integer, bigint, timestamptz, timestamptz, uuid, text, integer),
  public.restore_audit_changes(uuid, text, uuid, uuid, timestamptz, boolean, bigint, boolean)
TO authenticated;
