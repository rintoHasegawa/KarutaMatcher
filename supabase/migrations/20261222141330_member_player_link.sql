-- ============================================================
-- ログインユーザーを団体（かるた会）ごとに選手と結びつける（Issue #253）
-- ============================================================
-- 目的:
--   在席表示・変更履歴の名前を，Google の氏名やメールアドレスではなく選手名にする．
--   そのため memberships に選手（player_id）を持たせる．NULL は「未設定」を表す
--   （既存のメンバー・かるた会の作成者は，マスターが設定するまで未設定）．
--
-- 書き込みの経路:
--   memberships には authenticated 向けの INSERT・UPDATE・DELETE ポリシーが無い
--   （20260805000000・20261221085534 で削除した．対象行・更新後の値を制限できず，会の乗っ取りが
--   できたため）．player_id のためにポリシーを復活させず，ロールを確かめた service role の API
--   （src/app/api/members）だけが設定する．したがって，本人・editor・viewer は自分の結びつきも
--   PostgREST から変えられない．
--
-- DB で守ること（API の検証をすり抜ける経路・同時操作に備える）:
--   - 1 人の選手に結びつくアカウントは 1 つだけ     … UNIQUE (player_id)
--   - 選手は同じかるた会のものに限る               … (player_id, org_id) の複合外部キー
--   - ゲスト・削除済みの選手とは結びつけられない    … memberships_check_player トリガー
--   - 結びついた選手が削除・ゲスト化されたら未設定に戻す … players_unlink_member トリガー
--   - 選手の行が物理削除されても所属は残し，未設定に戻す … ON DELETE SET NULL (player_id)
--     （変更履歴の復元で，追加された選手の行を消すことがある）
-- ============================================================

-- ------------------------------------------------------------
-- 1. 列と制約
-- ------------------------------------------------------------

-- 複合外部キーの参照先（id だけで一意なので，行の条件は変わらない）
ALTER TABLE public.players
  ADD CONSTRAINT players_id_org_key UNIQUE (id, org_id);

ALTER TABLE public.memberships
  ADD COLUMN player_id uuid,
  -- 選手は 1 つのかるた会にだけ属するため，player_id だけの一意制約で「会の中で 1 つ」になる
  -- （NULL は重複とみなされないので，未設定のメンバーは何人いてもよい）
  ADD CONSTRAINT memberships_player_id_key UNIQUE (player_id),
  -- 列を指定しない SET NULL は NOT NULL の org_id も NULL にしようとして選手の削除が失敗する
  ADD CONSTRAINT memberships_player_fkey
    FOREIGN KEY (player_id, org_id) REFERENCES public.players (id, org_id)
    ON DELETE SET NULL (player_id);

COMMENT ON COLUMN public.memberships.player_id IS
  'このかるた会でメンバー本人にあたる選手（NULL は未設定）．在席表示・変更履歴の名前に使う';

-- ------------------------------------------------------------
-- 2. ゲスト・削除済みの選手と結びつけさせない
-- ------------------------------------------------------------

CREATE FUNCTION public.memberships_check_player()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_player record;
BEGIN
  IF NEW.player_id IS NULL
     OR (TG_OP = 'UPDATE' AND NEW.player_id IS NOT DISTINCT FROM OLD.player_id) THEN
    RETURN NEW;
  END IF;

  -- 選手の行をロックし，同時に行われる削除・ゲスト化と順番に処理する．先に削除されていれば
  -- 最新の値を見て拒否し，こちらが先なら後の削除が players_unlink_member で未設定に戻す
  SELECT p.deleted_at, p.is_guest INTO v_player
  FROM public.players p
  WHERE p.id = NEW.player_id AND p.org_id = NEW.org_id
  FOR SHARE;

  -- 見つからない（存在しない・別のかるた会の選手）ときは外部キーが拒否する
  IF FOUND AND (v_player.deleted_at IS NOT NULL OR v_player.is_guest) THEN
    RAISE EXCEPTION 'membership_player_not_selectable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER memberships_check_player
  BEFORE INSERT OR UPDATE OF player_id ON public.memberships
  FOR EACH ROW EXECUTE FUNCTION public.memberships_check_player();

-- ------------------------------------------------------------
-- 3. 選手が削除（ソフトデリート）・ゲスト化されたら未設定に戻す
-- ------------------------------------------------------------
-- 選手の削除・編集は editor が自分の JWT で行い，memberships を書き換える権限は無いため，
-- SECURITY DEFINER で所有者の権限を使う．対象はその選手に結びついた行の player_id だけ．
-- 未設定に戻したことも監査トリガーが同じ操作として変更履歴に残す．
-- 削除を取り消しても結びつきは自動では戻らない（memberships は復元の対象外．マスターが設定し直す）．

CREATE FUNCTION public.players_unlink_member()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.memberships SET player_id = NULL WHERE player_id = NEW.id;
  RETURN NULL;
END;
$$;

CREATE TRIGGER players_unlink_member
  AFTER UPDATE OF deleted_at, is_guest ON public.players
  FOR EACH ROW
  WHEN (NEW.deleted_at IS NOT NULL OR NEW.is_guest)
  EXECUTE FUNCTION public.players_unlink_member();

-- ------------------------------------------------------------
-- 4. 関数の実行権限
-- ------------------------------------------------------------
-- 20260701090000 の ALTER DEFAULT PRIVILEGES で付いた EXECUTE を取り上げる（トリガーからだけ使う）

REVOKE EXECUTE ON FUNCTION
  public.memberships_check_player(),
  public.players_unlink_member()
FROM PUBLIC, anon, authenticated, service_role;
