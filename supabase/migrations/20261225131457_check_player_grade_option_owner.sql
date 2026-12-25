-- ============================================================
-- 選手に，ほかの会の区分を設定できないようにする（Issue #421）
-- ============================================================
-- 目的:
--   players.grade_option_id は，どの会の区分かを DB で確かめていなかった．画面の API は確かめているが，
--   PostgREST から直接書くと，ほかの会の区分の ID を設定できた（会の側の制限は Issue #411）．
--
-- DB で守ること:
--   - 設定できるのは NULL・共有のテンプレートの区分・自分の会のテンプレートの区分だけ
--     … players_check_grade_option トリガー
--   - 設定した後に区分のテンプレートを付け替えて，同じ状態を作れない
--     … grade_options_reject_template_change トリガー
--       （テンプレートの会の付け替えは grade_templates_reject_org_change が拒否する）
--   会が今使っているテンプレートの区分かまでは確かめない（API が確かめる．適用の途中や復元では，
--   会の参照と選手の区分が別々に変わるため）．
--
-- 既存の行:
--   既にほかの会の区分を指している選手は，ここでは直さない（区分も会も変えない更新は通すので，ほかの項目は
--   変えられる．AI 連携の応答では mcp_player_json が区分名を出さない）．次の SQL で見つけられる．
--     SELECT p.id, p.org_id, p.grade_option_id, t.org_id AS template_org_id
--     FROM public.players p
--     JOIN public.grade_options g ON g.id = p.grade_option_id
--     JOIN public.grade_templates t ON t.id = g.template_id
--     WHERE t.org_id <> p.org_id;
-- ============================================================

-- ------------------------------------------------------------
-- 1. 選手に設定できる区分を，共有のものと自分の会のものに限る
-- ------------------------------------------------------------
-- SECURITY DEFINER で所有者の権限を使い，操作した人の RLS に関係なく区分の会を確かめる
-- （service_role の書き込みでもトリガーは動く）．

CREATE FUNCTION public.players_check_grade_option()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.grade_option_id IS NULL
     OR (TG_OP = 'UPDATE'
         AND NEW.grade_option_id IS NOT DISTINCT FROM OLD.grade_option_id
         AND NEW.org_id IS NOT DISTINCT FROM OLD.org_id) THEN
    RETURN NEW;
  END IF;

  -- 存在しない ID とほかの会の ID は，同じエラーにする（存在を明かさない）．
  -- このトリガーは RLS の検査より先に動くため，会のメンバーでない人には区分によらず同じエラーを返す
  -- （応答の違いから，区分がその会のものかが分からないようにする）．
  -- 外部キー違反のコードにするのは，参照先が無いときの今までの応答・変更履歴の復元の理由と揃えるため
  IF (COALESCE(auth.role(), '') IN ('anon', 'authenticated') AND NOT public.is_org_member(NEW.org_id))
     OR NOT EXISTS (
       SELECT 1
       FROM public.grade_options g
       JOIN public.grade_templates t ON t.id = g.template_id
       WHERE g.id = NEW.grade_option_id AND (t.org_id IS NULL OR t.org_id = NEW.org_id)
     ) THEN
    RAISE EXCEPTION 'player_grade_option_not_selectable' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER players_check_grade_option
  BEFORE INSERT OR UPDATE OF grade_option_id, org_id ON public.players
  FOR EACH ROW EXECUTE FUNCTION public.players_check_grade_option();

-- ------------------------------------------------------------
-- 2. 区分のテンプレート（template_id）の付け替えを拒否する
-- ------------------------------------------------------------
-- 付け替えを使う機能は無い（適用は区分を作り直し，変更履歴の復元は元のテンプレートのまま戻す）．

CREATE FUNCTION public.grade_options_reject_template_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  RAISE EXCEPTION 'grade_option_template_immutable' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER grade_options_reject_template_change
  BEFORE UPDATE OF template_id ON public.grade_options
  FOR EACH ROW
  WHEN (OLD.template_id IS DISTINCT FROM NEW.template_id)
  EXECUTE FUNCTION public.grade_options_reject_template_change();

-- ------------------------------------------------------------
-- 3. 関数の実行権限
-- ------------------------------------------------------------
-- 20260701090000 の ALTER DEFAULT PRIVILEGES で付いた EXECUTE を取り上げる（トリガーからだけ使う）

REVOKE EXECUTE ON FUNCTION
  public.players_check_grade_option(),
  public.grade_options_reject_template_change()
FROM PUBLIC, anon, authenticated, service_role;
