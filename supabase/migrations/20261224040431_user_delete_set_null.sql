-- ============================================================
-- 退会（auth ユーザーの削除）が外部キー違反で失敗しないようにする
-- ============================================================
-- 目的（Issue #356）:
--   auth.users を参照する次の外部キーに ON DELETE の指定が無く，その利用者が更新した行や
--   送った招待が 1 件でも残っていると，auth ユーザーの削除が失敗していた．
--   ON DELETE SET NULL にして，行は残したまま利用者への参照だけを空にする
--   （audit_logs.user_id・match_drafts.updated_by と同じ扱い）．
--
-- 既存のトリガーへの影響:
--   SET NULL は対象の行の UPDATE として実行され，行トリガーも動く．ただし audit_log_row_change は
--   updated_by だけの更新を記録しないため，退会で変更履歴は増えず，それを受けた Realtime の通知も出ない．
-- ============================================================

-- ------------------------------------------------------------
-- 1. updated_by（最終編集者）
-- ------------------------------------------------------------

ALTER TABLE public.players
  DROP CONSTRAINT players_updated_by_fkey,
  ADD CONSTRAINT players_updated_by_fkey
    FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.matches
  DROP CONSTRAINT matches_updated_by_fkey,
  ADD CONSTRAINT matches_updated_by_fkey
    FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.match_rests
  DROP CONSTRAINT match_rests_updated_by_fkey,
  ADD CONSTRAINT match_rests_updated_by_fkey
    FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.team_matches
  DROP CONSTRAINT team_matches_updated_by_fkey,
  ADD CONSTRAINT team_matches_updated_by_fkey
    FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.attendance_sheets
  DROP CONSTRAINT attendance_sheets_updated_by_fkey,
  ADD CONSTRAINT attendance_sheets_updated_by_fkey
    FOREIGN KEY (updated_by) REFERENCES auth.users(id) ON DELETE SET NULL;

-- ------------------------------------------------------------
-- 2. invitations.invited_by（招待した人）
-- ------------------------------------------------------------

-- 招待した人が退会しても招待の記録は残し，招待した人だけを空にする
ALTER TABLE public.invitations ALTER COLUMN invited_by DROP NOT NULL;
ALTER TABLE public.invitations
  DROP CONSTRAINT invitations_invited_by_fkey,
  ADD CONSTRAINT invitations_invited_by_fkey
    FOREIGN KEY (invited_by) REFERENCES auth.users(id) ON DELETE SET NULL;
