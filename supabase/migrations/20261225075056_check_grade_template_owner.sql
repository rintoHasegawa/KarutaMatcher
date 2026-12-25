-- ============================================================
-- かるた会に，ほかの会の区分テンプレートを設定できないようにする（Issue #411）
-- ============================================================
-- 目的:
--   organizations.grade_template_id は，どの会のテンプレートかを確かめていなかった．master / admin が
--   PostgREST から直接，ほかの会のテンプレートの ID を設定でき，AI 連携の選手の登録でほかの会の
--   区分名が返る・参照された会がテンプレートを消せない，という問題があった．
--
-- DB で守ること:
--   - 設定できるのは NULL・共有のテンプレート（org_id が NULL）・自分の会のテンプレートだけ
--     … organizations_check_grade_template トリガー
--   - 設定した後にテンプレートの会を付け替えて，同じ状態を作れない
--     … grade_templates_reject_org_change トリガー
--   - 既にほかの会を参照している行があっても，ほかの会の区分名を返さない … mcp_validate_player・mcp_player_json
--
-- 既存の行:
--   既にほかの会を参照している行は，ここでは直さない（値が変わらない更新は通すので，名前・ソート順は
--   変えられる）．次の SQL で見つけられる．
--     SELECT o.id, o.name, o.grade_template_id, t.org_id AS template_org_id
--     FROM public.organizations o
--     JOIN public.grade_templates t ON t.id = o.grade_template_id
--     WHERE t.org_id <> o.id;
-- ============================================================

-- ------------------------------------------------------------
-- 1. 設定できるテンプレートを，共有のものと自分の会のものに限る
-- ------------------------------------------------------------
-- SECURITY DEFINER で所有者の権限を使い，操作した人の RLS に関係なくテンプレートの会を確かめる
-- （service_role の書き込みでもトリガーは動く）．

CREATE FUNCTION public.organizations_check_grade_template()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  -- 自分の会．作成のときは NULL のままにする（会より先にその会のテンプレートは作れないので，
  -- 設定できるのは共有のものだけ）．NEW.id と比べると，会を作れない人でも，既存の会の ID を付けた
  -- INSERT（このトリガーは RLS の検査より先に動く）の応答から，テンプレートがその会のものかが分かってしまう
  v_org_id uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.grade_template_id IS NOT DISTINCT FROM OLD.grade_template_id THEN
      RETURN NEW;
    END IF;
    v_org_id := OLD.id;
  END IF;

  -- 存在しない ID とほかの会の ID は，同じエラーにする（存在を明かさない）．
  -- 外部キー違反のコードにするのは，参照先が無いときの今までの応答・変更履歴の復元の理由と揃えるため
  IF NEW.grade_template_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.grade_templates t
    WHERE t.id = NEW.grade_template_id AND (t.org_id IS NULL OR t.org_id = v_org_id)
  ) THEN
    RAISE EXCEPTION 'organization_grade_template_not_selectable' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER organizations_check_grade_template
  BEFORE INSERT OR UPDATE OF grade_template_id ON public.organizations
  FOR EACH ROW EXECUTE FUNCTION public.organizations_check_grade_template();

-- ------------------------------------------------------------
-- 2. テンプレートの会（org_id）の付け替えを拒否する
-- ------------------------------------------------------------
-- 付け替えを使う機能は無い（適用はコピーを作り，変更履歴の復元は同じ会の行だけを戻す）．
-- 会の削除は，テンプレートが残っていれば外部キーが拒否するだけで，org_id を書き換えない．
-- seed.sql の org_id の紐付けは session_replication_role = 'replica' のため，このトリガーは動かない．

CREATE FUNCTION public.grade_templates_reject_org_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'grade_template_org_immutable' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER grade_templates_reject_org_change
  BEFORE UPDATE OF org_id ON public.grade_templates
  FOR EACH ROW
  WHEN (OLD.org_id IS DISTINCT FROM NEW.org_id)
  EXECUTE FUNCTION public.grade_templates_reject_org_change();

-- ------------------------------------------------------------
-- 3. 選手の入力の検証（AI 連携）で，ほかの会の区分を使わない
-- ------------------------------------------------------------
-- 20261224052204 の定義から，区分のテンプレートの引き方だけを変える．
-- 権限（誰にも EXECUTE を付けない）は CREATE OR REPLACE で変わらない．

/**
 * 選手の入力を検証し，保存する値に直す（内部用．登録・編集で共通．規則は /api/players と同じ）．
 * p_input のキー: name・name_kana・rank・grade（区分の名前．null・空は未設定）・is_guest・guest_org_name・is_active．
 * 渡されたキーだけを確かめる（p_require_all なら name・name_kana・rank を必須にする）．
 * 戻り値: { values: 保存する値（grade は grade_option_id にする）, problems: [{ field, reason, available_grades? }] }
 */
CREATE OR REPLACE FUNCTION public.mcp_validate_player(p_org_id uuid, p_input jsonb, p_require_all boolean)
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
      -- 区分は，この会が今使っているテンプレートの選択肢に限る（テンプレートが未設定なら選べる区分は無い）．
      -- 参照先が自分の会のものでも共有のものでもなければ，未設定と同じに扱う（ほかの会の区分名を返さない）
      SELECT t.id INTO v_template_id
      FROM public.organizations o
      JOIN public.grade_templates t ON t.id = o.grade_template_id
      WHERE o.id = p_org_id AND (t.org_id IS NULL OR t.org_id = o.id);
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

-- ------------------------------------------------------------
-- 4. 関数の実行権限
-- ------------------------------------------------------------
-- 20260701090000 の ALTER DEFAULT PRIVILEGES で付いた EXECUTE を取り上げる（トリガーからだけ使う）

REVOKE EXECUTE ON FUNCTION
  public.organizations_check_grade_template(),
  public.grade_templates_reject_org_change()
FROM PUBLIC, anon, authenticated, service_role;

-- ------------------------------------------------------------
-- 4. 選手の応答（AI 連携）で，ほかの会の区分名を返さない
-- ------------------------------------------------------------
-- 選手の区分（players.grade_option_id）は，どの会のものかを DB で確かめていない．SECURITY DEFINER の
-- 関数の中から呼ばれて RLS が効かないため，ここで会を確かめる．20261224052204 の定義から grade だけを変える．

/**
 * 選手を AI に返す形にする（内部用．登録・編集の応答と，同じ名前の選手の提示で共通）．
 * 区分が自分の会のものでも共有のものでもなければ，未設定と同じ null にする．
 */
CREATE OR REPLACE FUNCTION public.mcp_player_json(p_player public.players)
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
    'grade', (
      SELECT g.label
      FROM public.grade_options g
      JOIN public.grade_templates t ON t.id = g.template_id
      WHERE g.id = p_player.grade_option_id AND (t.org_id IS NULL OR t.org_id = p_player.org_id)
    ),
    'is_guest', p_player.is_guest,
    'guest_org_name', p_player.guest_org_name,
    'is_active', p_player.is_active
  )
$$;
