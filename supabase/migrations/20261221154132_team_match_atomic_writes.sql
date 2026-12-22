-- ============================================================
-- 団体戦の作成・変更を 1 トランザクションで行う DB 関数（Issue #227）
-- ============================================================
-- 目的:
--   PUT /api/team-matches/[id] は「チーム名の更新」「加えるペアに team_match_id を付ける」
--   「外すペアを NULL に戻す」を別々のリクエストで書いていたため，途中で失敗すると
--   一部だけ変わった状態（加えたペアは残り，外すはずのペアも残る等）のまま 500 を返していた．
--   POST /api/team-matches も「団体戦の作成」「ペアの付け替え」が別々で，失敗時は後から
--   団体戦を消す方式だった（消すのにも失敗すると中身の無い団体戦が残る）．
--   どちらも 1 回の RPC（= 1 トランザクション）にして，失敗したら何も変わらないようにする．
--
-- 権限・RLS:
--   SECURITY INVOKER（既定）で動かす．API は利用者のクライアント（authenticated）から呼ぶため，
--   team_matches・matches の RLS（editor 以上だけが書ける・所属する会の行だけが見える）が
--   これまでの直接の書き込みと同じように効く．加えて，すべての書き込みを p_org_id で絞り，
--   他の会の行には触れない（RLS は所属するどの会の行も通すため）．
--   ペアの検証（同じ日・同じ試合番号・他の団体戦に入っていない）と分かりやすいエラーは API が先に行う．
--   関数の中では，検証の後に他の操作でペアが変わった場合に気付けるよう，書き込んだ件数を確かめ，
--   食い違えば team_match_pairs_conflict を RAISE して全体を取り消す．
--   別の日のペアを指定した場合は (team_match_id, org_id, date) の複合外部キーで失敗し，全体が取り消される．
--   EXECUTE は authenticated・service_role だけに付ける（20260701090000 の既定の権限で anon にも付くため取り上げる）．
--
-- 変更履歴（監査ログ）:
--   行の記録は既存のトリガー（audit_log_row_change）が行う．1 回の RPC は 1 回のリクエストなので，
--   API がリクエストに付ける x-audit-operation の操作 ID で 1 操作にまとまる
--   （ヘッダーが無くてもトランザクション ID から作る操作 ID でまとまる）．
--   updated_by は auth.uid()（呼び出した利用者）にする．
-- ============================================================

-- ------------------------------------------------------------
-- 1. 団体戦の作成（ペアの付け替えを含む）
-- ------------------------------------------------------------

/**
 * 団体戦を作り，指定したペア（matches の ID）をその団体戦に入れる（1 トランザクション）．
 * 入れるペアは p_org_id の対戦で，どの団体戦にも入っていないこと（1 組でも入れられなければ
 * team_match_pairs_conflict を RAISE して団体戦も作らない）．p_match_ids が空なら team_match_no_pairs．
 * 戻り値: 作った団体戦 { id, date, team1_name, team2_name, created_at }
 */
CREATE FUNCTION public.create_team_match(
  p_org_id uuid,
  p_date date,
  p_team1_name text,
  p_team2_name text,
  p_match_ids uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_team public.team_matches%ROWTYPE;
  v_expected integer;
  v_updated integer;
BEGIN
  SELECT count(DISTINCT x) INTO v_expected FROM unnest(p_match_ids) AS x;
  IF v_expected = 0 THEN
    RAISE EXCEPTION 'team_match_no_pairs';
  END IF;

  INSERT INTO public.team_matches (org_id, date, team1_name, team2_name, updated_by)
  VALUES (p_org_id, p_date, p_team1_name, p_team2_name, auth.uid())
  RETURNING * INTO v_team;

  UPDATE public.matches m
  SET team_match_id = v_team.id, updated_by = auth.uid()
  WHERE m.org_id = p_org_id
    AND m.id = ANY (p_match_ids)
    AND m.team_match_id IS NULL;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  -- API の検証の後に，ペアが削除された・別の団体戦に入れられた（RLS で見えない場合を含む）
  IF v_updated <> v_expected THEN
    RAISE EXCEPTION 'team_match_pairs_conflict';
  END IF;

  RETURN jsonb_build_object(
    'id', v_team.id,
    'date', v_team.date,
    'team1_name', v_team.team1_name,
    'team2_name', v_team.team2_name,
    'created_at', v_team.created_at
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_team_match(uuid, date, text, text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_team_match(uuid, date, text, text, uuid[]) TO authenticated, service_role;

-- ------------------------------------------------------------
-- 2. 団体戦の変更（チーム名・含めるペアの丸ごと置き換え）
-- ------------------------------------------------------------

/**
 * 団体戦のチーム名と含めるペアを変更する（1 トランザクション）．
 *   - p_team1_name・p_team2_name: NULL ならその名前は変えない
 *   - p_match_ids: NULL ならペアは変えない．渡すと団体戦に含めるペアをその一覧に置き換える
 *     （加えるペアはどの団体戦にも入っていないこと．外したペアは個人戦に戻る）．空なら team_match_no_pairs
 * 団体戦が p_org_id に無い（見えない・書けない）ときは何も変えずに NULL を返す．
 * 置き換えの結果が p_match_ids と食い違えば team_match_pairs_conflict を RAISE して全体を取り消す．
 * 戻り値: 変更後の団体戦 { id, date, team1_name, team2_name, created_at }
 */
CREATE FUNCTION public.update_team_match(
  p_org_id uuid,
  p_team_match_id uuid,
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
  v_expected integer;
  v_actual integer;
BEGIN
  IF p_match_ids IS NOT NULL THEN
    SELECT count(DISTINCT x) INTO v_expected FROM unnest(p_match_ids) AS x;
    IF v_expected = 0 THEN
      RAISE EXCEPTION 'team_match_no_pairs';
    END IF;
  END IF;

  -- 名前が変わらなくても行をロックし，同じ団体戦への同時の置き換えを順に並べる
  -- （updated_by だけの更新はトリガーが変更履歴に出さない）
  UPDATE public.team_matches t
  SET team1_name = COALESCE(p_team1_name, t.team1_name),
      team2_name = COALESCE(p_team2_name, t.team2_name),
      updated_by = auth.uid()
  WHERE t.id = p_team_match_id AND t.org_id = p_org_id
  RETURNING * INTO v_team;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF p_match_ids IS NOT NULL THEN
    -- 先に加えてから外す（どちらも同じトランザクションのため，順序は結果に影響しない）
    UPDATE public.matches m
    SET team_match_id = p_team_match_id, updated_by = auth.uid()
    WHERE m.org_id = p_org_id
      AND m.id = ANY (p_match_ids)
      AND m.team_match_id IS NULL;

    UPDATE public.matches m
    SET team_match_id = NULL, updated_by = auth.uid()
    WHERE m.org_id = p_org_id
      AND m.team_match_id = p_team_match_id
      AND NOT (m.id = ANY (p_match_ids));

    -- 指定したペアがちょうどこの団体戦に入っていること（別の団体戦に入っていた・削除された等で
    -- 加えられなかったペアがあれば，外した分も含めて取り消す）
    SELECT count(*) INTO v_actual
    FROM public.matches m
    WHERE m.org_id = p_org_id
      AND m.team_match_id = p_team_match_id
      AND m.id = ANY (p_match_ids);
    IF v_actual <> v_expected THEN
      RAISE EXCEPTION 'team_match_pairs_conflict';
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'id', v_team.id,
    'date', v_team.date,
    'team1_name', v_team.team1_name,
    'team2_name', v_team.team2_name,
    'created_at', v_team.created_at
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION public.update_team_match(uuid, uuid, text, text, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_team_match(uuid, uuid, text, text, uuid[]) TO authenticated, service_role;
