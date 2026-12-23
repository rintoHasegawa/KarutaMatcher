-- ============================================================
-- メンバーの権限を変える DB 関数（マスターを複数人にできるようにする）
-- ============================================================
-- 目的:
--   マスターの役割を複数人で分担できるよう，アプリからマスターへの昇格・マスターの降格を行えるようにする．
--   一方で，マスターが 0 人になった会は誰もメンバーを管理できず，アプリの中で元に戻せない．
--   「ほかのマスターの数を数えてから更新する」を API から別々に行うと，2 人のマスターが同時に
--   降格し合った（または同時に降りた）ときに両方が通って 0 人になるため，確認と更新を
--   1 トランザクションにまとめ，会ごとに順番に処理する．
--
-- 直列化:
--   organizations の会の行を FOR NO KEY UPDATE でロックする．後から来た変更は先の変更の確定を待ち，
--   確定後の値で確かめ直す（READ COMMITTED では関数の中の文ごとに最新の値を読む）．
--   FOR UPDATE にしないのは，選手・対戦等の追加（外部キーの検査が会の行に FOR KEY SHARE を取る）を
--   待たせないため．
--   待っている間に操作した人自身が降格されることもあるので，操作者の権限もロックの後で確かめ直す
--   （マスターが 3 人以上いるときに，2 人が降格し合って両方が降格されるのも防ぐ）．
--
-- 0 人の防止をトリガーにしない理由:
--   かるた会・ユーザーの削除に伴う memberships の連鎖削除を妨げないため．
--   アプリの削除（DELETE /api/members/[id]）は editor / viewer の行しか消さないので，
--   マスターが減るアプリの経路はこの関数だけになる．
--
-- 権限:
--   SECURITY INVOKER で，EXECUTE は service_role だけに付ける．操作者（p_actor_id）は引数で受け取るため，
--   authenticated に呼ばせると他人を名乗れてしまう．ログインと所属を確かめた API
--   （PATCH /api/members/[id]）だけが呼ぶ．memberships に authenticated 向けの書き込みポリシーが
--   無いこと（20260805000000・20261221085534）は変わらない．
--
-- 変更履歴（監査ログ）:
--   memberships の既存のトリガーが記録する．操作者・操作 ID は API が RPC に付けるヘッダーから取る．
-- ============================================================

/**
 * メンバーの権限を変える．p_set_player が true なら，結びつける選手も同じ更新で p_player_id に変える
 * （NULL で未設定に戻す）．
 *
 * 次のときは何も変えずに RAISE する（API がメッセージを見て応答に変える）:
 *   member_role_invalid          … master / editor / viewer 以外への変更（admin は付けられない）
 *   member_role_actor_forbidden  … 操作者がこの会の master / admin でない（処理を待つ間に降格された場合を含む）
 *   member_role_target_not_found … 相手がこの会のメンバーでない
 *   member_role_admin_protected  … 相手が admin（自分自身を含む）
 *   member_role_player_protected … ほかの master の選手を変えようとした（本人だけが設定できる）
 *   member_role_last_master      … マスターが 0 人になる（admin は数えない）
 */
CREATE FUNCTION public.change_member_role(
  p_org_id uuid,
  p_actor_id uuid,
  p_user_id uuid,
  p_role text,
  p_set_player boolean DEFAULT false,
  p_player_id uuid DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
  v_target_role text;
BEGIN
  IF p_role IS NULL OR p_role NOT IN ('master', 'editor', 'viewer') THEN
    RAISE EXCEPTION 'member_role_invalid';
  END IF;

  -- 同じ会の権限の変更を 1 つずつ処理する（以降の確認は，先に行われた変更の結果を見る）
  PERFORM 1 FROM public.organizations o WHERE o.id = p_org_id FOR NO KEY UPDATE;

  IF NOT EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.org_id = p_org_id AND m.user_id = p_actor_id AND m.role IN ('admin', 'master')
  ) THEN
    RAISE EXCEPTION 'member_role_actor_forbidden';
  END IF;

  SELECT m.role INTO v_target_role
  FROM public.memberships m
  WHERE m.org_id = p_org_id AND m.user_id = p_user_id
  FOR NO KEY UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'member_role_target_not_found';
  END IF;
  IF v_target_role = 'admin' THEN
    RAISE EXCEPTION 'member_role_admin_protected';
  END IF;
  IF p_set_player AND v_target_role = 'master' AND p_user_id <> p_actor_id THEN
    RAISE EXCEPTION 'member_role_player_protected';
  END IF;
  IF v_target_role = 'master' AND p_role <> 'master' AND NOT EXISTS (
    SELECT 1 FROM public.memberships m
    WHERE m.org_id = p_org_id AND m.role = 'master' AND m.user_id <> p_user_id
  ) THEN
    RAISE EXCEPTION 'member_role_last_master';
  END IF;

  UPDATE public.memberships m
  SET role = p_role,
      player_id = CASE WHEN p_set_player THEN p_player_id ELSE m.player_id END
  WHERE m.org_id = p_org_id AND m.user_id = p_user_id;
END;
$$;

-- 20260701090000 の ALTER DEFAULT PRIVILEGES で付いた EXECUTE を取り上げ，service_role にだけ付ける
REVOKE EXECUTE ON FUNCTION
  public.change_member_role(uuid, uuid, uuid, text, boolean, uuid)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.change_member_role(uuid, uuid, uuid, text, boolean, uuid)
TO service_role;
