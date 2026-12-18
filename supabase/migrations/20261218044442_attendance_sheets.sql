-- ============================================================
-- 出欠表（調整さんの出欠表の取り込み）
-- ============================================================
-- 目的:
--   かるた会が「調整さん」（https://chouseisan.com）で集めている出欠を取り込み，
--   対戦決定の参加者選択に反映する（PLAN_03 ステップ 9．Issue #208）．
--   アプリ内での回答（回答用 URL・ログインしない回答）は別 Issue で扱う．
--
-- 持ち方:
--   - 出欠表 1 件 = attendance_sheets の 1 行（調整さんの出欠表 1 つ．月ごとに作られることが多い）．
--     調整さんの URL は持たず，ハッシュ（https://chouseisan.com/s?h=<32 桁の 16 進>）だけを持つ．
--     取得先の URL はアプリが常に固定のホストとハッシュから組み立てる（他のホストへ取得させない）．
--   - 候補（日付・時間帯）= attendance_choices．調整さんの並び順（position）で 1 行．
--     日付を読み取れなかった候補は date を NULL（日付不明）にする．
--   - 回答 = attendance_responses．調整さんの回答者 1 人で 1 行とし，候補ごとの回答（○△×未回答）を
--     候補の並び順に揃えた配列（answers）で持つ．候補ごとの行にすると，取り込みのたびに
--     （候補数 × 人数）行の書き込みと変更履歴が出るため（38 候補 × 26 人で約 1,000 行）．
--     値は 0 = 未回答，1 = ○，2 = △，3 = ×（調整さんの値と同じ）．
--   - 取り込み結果は DB に保存する（スナップショット）．再取り込みで置き換える
--     （apply_attendance_snapshot が差分だけを書き込む．変わらない行は書き換えず，変更履歴にも出さない）．
--   - 回答者の名前と選手の対応は，取り込み時にアプリが照合して player_id に入れる．
--     照合は削除されていない選手のフルネーム・読みとの（正規化した）完全一致だけで行い，対応を手で選んで
--     覚える仕組みは持たない（同じ名前の人が月によって同じ人とは限らず，覚えた対応を次の月に当てると
--     別の人を参加者にしうるため）．当たらない名前は，調整さん側の名前を直して取り込み直す．
--
-- 別のかるた会の行を指させない:
--   外部キーの検査は RLS を通らないため，候補・回答は (sheet_id, org_id) の複合外部キーで
--   同じかるた会の出欠表しか指せないようにする．選手（player_id）は players に複合の一意制約が
--   無いため単独の外部キーとし，apply_attendance_snapshot と API で対象かるた会の選手かを確かめる．
-- ============================================================

-- ------------------------------------------------------------
-- 1. テーブル
-- ------------------------------------------------------------

CREATE TABLE public.attendance_sheets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id),
  -- 調整さんの出欠表のハッシュ（URL の h パラメータ．小文字の 16 進 32 桁に揃える）
  source_hash text NOT NULL CHECK (source_hash ~ '^[0-9a-f]{32}$'),
  -- 調整さんのイベント名（取り込みのたびに追従する）
  title text NOT NULL DEFAULT '' CHECK (char_length(title) <= 200),
  -- 調整さん側の最終更新日時（回答・候補の編集で変わる）
  source_updated_at timestamptz,
  -- 最後に調整さんから取り込んだ日時（取得に失敗したときは変えない）
  fetched_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  -- 同じかるた会に同じ出欠表を二重に登録しない
  CONSTRAINT attendance_sheets_org_source_key UNIQUE (org_id, source_hash),
  -- 候補・回答からの複合外部キーの参照先
  CONSTRAINT attendance_sheets_id_org_key UNIQUE (id, org_id)
);

CREATE TABLE public.attendance_choices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  sheet_id uuid NOT NULL,
  -- 調整さんでの並び順（0 始まり）．attendance_responses.answers の添字と対応する
  position integer NOT NULL CHECK (position >= 0),
  -- 調整さんの候補の文字列そのまま（例: 「12/2(水) 18:00-19:30」）
  label text NOT NULL CHECK (char_length(label) <= 200),
  -- 候補の日付（読み取れなかったときは NULL ＝ 日付不明）
  date date,
  -- 時間帯（例: 「18:00-19:30」．書かれていないときは NULL）
  time_label text CHECK (time_label IS NULL OR char_length(time_label) <= 100),
  CONSTRAINT attendance_choices_sheet_fkey
    FOREIGN KEY (sheet_id, org_id) REFERENCES public.attendance_sheets (id, org_id) ON DELETE CASCADE,
  CONSTRAINT attendance_choices_sheet_position_key UNIQUE (sheet_id, position)
);

-- 対戦決定画面で「その日の候補」を引くため
CREATE INDEX idx_attendance_choices_org_date ON public.attendance_choices (org_id, date);

CREATE TABLE public.attendance_responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  sheet_id uuid NOT NULL,
  -- 調整さんの回答者 ID（名前を変えても同じ人として追える）
  source_member_id text NOT NULL CHECK (char_length(source_member_id) BETWEEN 1 AND 50),
  -- 調整さんでの並び順（0 始まり．表示順に使う）
  position integer NOT NULL CHECK (position >= 0),
  -- 調整さんに入力された名前そのまま
  name text NOT NULL CHECK (char_length(name) <= 100),
  -- 名前を照合用に正規化したもの（選手を登録した直後に，同じ名前の回答だけを照合し直すために引く）
  name_key text NOT NULL CHECK (char_length(name_key) <= 100),
  comment text CHECK (comment IS NULL OR char_length(comment) <= 1000),
  -- 候補の並び順ごとの回答（0 = 未回答，1 = ○，2 = △，3 = ×）
  answers smallint[] NOT NULL CHECK (answers <@ ARRAY[0, 1, 2, 3]::smallint[]),
  -- 対応する選手（照合できなければ NULL）
  player_id uuid REFERENCES public.players(id) ON DELETE SET NULL,
  CONSTRAINT attendance_responses_sheet_fkey
    FOREIGN KEY (sheet_id, org_id) REFERENCES public.attendance_sheets (id, org_id) ON DELETE CASCADE,
  CONSTRAINT attendance_responses_sheet_member_key UNIQUE (sheet_id, source_member_id)
);

CREATE INDEX idx_attendance_responses_sheet ON public.attendance_responses (sheet_id);
CREATE INDEX idx_attendance_responses_org_name_key ON public.attendance_responses (org_id, name_key);

-- ------------------------------------------------------------
-- 2. 権限と RLS（閲覧は全メンバー，登録・取り込み・削除は master 以上）
-- ------------------------------------------------------------
-- 取り込み（再取得）は対戦決定画面を開いた editor からも行うため，API がロールを確かめたうえで
-- service role から apply_attendance_snapshot を呼ぶ（RLS は master 以上のまま）．
-- 「選手として登録」（editor 以上）の直後の照合し直しも，同じく API が service role で回答の player_id だけを書き換える．

-- 20260701090000 の ALTER DEFAULT PRIVILEGES でも付くが，環境差で付かないことがあったため明示する
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public.attendance_sheets,
  public.attendance_choices,
  public.attendance_responses
TO authenticated, service_role;

ALTER TABLE public.attendance_sheets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_choices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_responses ENABLE ROW LEVEL SECURITY;

CREATE POLICY "attendance_sheets_select" ON public.attendance_sheets
  FOR SELECT USING (public.is_org_member(org_id));
CREATE POLICY "attendance_sheets_insert" ON public.attendance_sheets
  FOR INSERT WITH CHECK (public.current_user_role_in(org_id) IN ('admin', 'master'));
CREATE POLICY "attendance_sheets_update" ON public.attendance_sheets
  FOR UPDATE USING (public.current_user_role_in(org_id) IN ('admin', 'master'));
CREATE POLICY "attendance_sheets_delete" ON public.attendance_sheets
  FOR DELETE USING (public.current_user_role_in(org_id) IN ('admin', 'master'));

CREATE POLICY "attendance_choices_select" ON public.attendance_choices
  FOR SELECT USING (public.is_org_member(org_id));
CREATE POLICY "attendance_choices_insert" ON public.attendance_choices
  FOR INSERT WITH CHECK (public.current_user_role_in(org_id) IN ('admin', 'master'));
CREATE POLICY "attendance_choices_update" ON public.attendance_choices
  FOR UPDATE USING (public.current_user_role_in(org_id) IN ('admin', 'master'));
CREATE POLICY "attendance_choices_delete" ON public.attendance_choices
  FOR DELETE USING (public.current_user_role_in(org_id) IN ('admin', 'master'));

CREATE POLICY "attendance_responses_select" ON public.attendance_responses
  FOR SELECT USING (public.is_org_member(org_id));
CREATE POLICY "attendance_responses_insert" ON public.attendance_responses
  FOR INSERT WITH CHECK (public.current_user_role_in(org_id) IN ('admin', 'master'));
CREATE POLICY "attendance_responses_update" ON public.attendance_responses
  FOR UPDATE USING (public.current_user_role_in(org_id) IN ('admin', 'master'));
CREATE POLICY "attendance_responses_delete" ON public.attendance_responses
  FOR DELETE USING (public.current_user_role_in(org_id) IN ('admin', 'master'));

-- ------------------------------------------------------------
-- 3. 変更履歴（監査ログ）の記録
-- ------------------------------------------------------------
-- 20261216000000 の audit_log_row_change をそのまま使う（org_id 列を持つテーブルはそのまま記録できる）．
-- 出欠表の行は，取り込みのたびに変わる取得日時（fetched_at・source_updated_at）だけの更新を記録しない
-- （対戦決定画面を開くたびに履歴が増えるため）．登録・削除とイベント名の変更だけを記録する．
-- 変更履歴からの復元（restore_audit_changes）の対象には加えない（出欠の正本は調整さんにあり，
-- 取り込み直せば戻るため）．

CREATE TRIGGER audit_log_changes
  AFTER INSERT OR DELETE OR UPDATE OF title, source_hash ON public.attendance_sheets
  FOR EACH ROW EXECUTE FUNCTION public.audit_log_row_change();
CREATE TRIGGER audit_log_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.attendance_choices
  FOR EACH ROW EXECUTE FUNCTION public.audit_log_row_change();
CREATE TRIGGER audit_log_changes
  AFTER INSERT OR UPDATE OR DELETE ON public.attendance_responses
  FOR EACH ROW EXECUTE FUNCTION public.audit_log_row_change();

-- ------------------------------------------------------------
-- 4. 取り込み結果の保存（スナップショットの置き換え）
-- ------------------------------------------------------------

/**
 * 調整さんから読み取った出欠表の内容で，出欠表の候補・回答を置き換える（1 トランザクション）．
 * 変わらない行は書き換えない（変更履歴に出さない）．調整さんから消えた候補・回答者は削除する．
 *
 * p_choices:   [{ position, label, date (YYYY-MM-DD | null), time_label (text | null) }]
 * p_responses: [{ source_member_id, position, name, name_key, comment, answers: number[], player_id }]
 *
 * player_id は対象かるた会の選手でなければ NULL にする（多層防御．API でも照合済みの値を渡す）．
 * 同じ出欠表の取り込みが同時に走ったときは，出欠表の行のロックで直列化する．
 * service role だけが呼べる（API がロールを確かめてから呼ぶ）．
 */
CREATE FUNCTION public.apply_attendance_snapshot(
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
BEGIN
  PERFORM 1
  FROM public.attendance_sheets s
  WHERE s.id = p_sheet_id AND s.org_id = p_org_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'attendance_sheet_not_found';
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

-- public に作った関数は既定で anon / authenticated からも呼べるため取り上げる（SPEC_02「認証不要な公開エンドポイント」）
REVOKE EXECUTE ON FUNCTION
  public.apply_attendance_snapshot(uuid, uuid, text, timestamptz, jsonb, jsonb)
FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.apply_attendance_snapshot(uuid, uuid, text, timestamptz, jsonb, jsonb)
TO service_role;
