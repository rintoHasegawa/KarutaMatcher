import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

import { ATTENDANCE_MAX_RESPONDENTS, ATTENDANCE_SOURCE, type AttendanceAnswer } from '@/constants/attendance';
import { hashAnswerToken } from '@/lib/attendance/answer-token';
import { loadAttendanceNameMatcher } from '@/lib/supabase/attendance';
import type { PublicAttendanceSheet } from '@/types/attendance';
import type { Database, Json } from '@/types/database';
import {
  formatAttendanceChoiceLabel,
  sortAppAttendanceChoices,
  type AnswerInput,
  type AppChoiceInput,
  type AppSheetSnapshot,
} from '@/utils/attendance-choice';

type Client = SupabaseClient<Database>;

/**
 * アプリの出欠表の名前・候補を保存する（DB 関数 save_app_attendance_choices）．
 * 新しい候補は日付・時間帯の順に position を付ける（既存の候補の position は変えない）．
 * ロールと出欠表のかるた会は呼び出し側で確かめ済みであること
 * @param admin - service role のクライアント（変更履歴の操作者を付けたもの）
 * @param orgId - 対象かるた会
 * @param sheetId - アプリの出欠表 ID
 * @param title - 出欠表の名前
 * @param choices - 候補（検証済み．parseAppSheetInput）
 * @param expected - 編集を始めたときの内容．今の内容と違えば何も書かずに attendance_sheet_changed になる（省略すると比べない）
 */
export async function saveAppAttendanceChoices(
  admin: Client,
  orgId: string,
  sheetId: string,
  title: string,
  choices: AppChoiceInput[],
  expected?: AppSheetSnapshot,
): Promise<PostgrestError | null> {
  const ordered = sortAppAttendanceChoices(choices.map((c, i) => ({ ...c, position: i })));
  const payload = ordered.map((c) => ({
    id: c.id,
    label: formatAttendanceChoiceLabel(c.date, c.timeLabel),
    date: c.date,
    time_label: c.timeLabel,
  }));
  const { error } = await admin.rpc('save_app_attendance_choices', {
    p_org_id: orgId,
    p_sheet_id: sheetId,
    p_title: title,
    p_choices: payload as unknown as Json,
    ...(expected && {
      p_expected: {
        title: expected.title,
        choices: expected.choices.map((c) => ({ id: c.id, date: c.date, time_label: c.timeLabel })),
      },
    }),
  });
  return error;
}

/**
 * アプリの出欠表に 1 人分の回答を保存する（DB 関数 save_attendance_response）．
 * 名前は今の選手と照合して player_id を決める（調整さんの取り込みと同じ完全一致の照合）
 * @param admin - service role のクライアント（回答用 URL からは操作者なし，master の修正は操作者付き）
 * @param orgId - 対象かるた会
 * @param sheetId - アプリの出欠表 ID
 * @param responseId - 書き換える回答（master の修正と，回答用ページで表の名前を押して直した回答）．null なら同じ名前の回答を上書きし，無ければ足す
 * @param input - 回答（検証済み．parseAnswerInput）
 * @returns 保存した回答の ID．失敗したときは error（DB 関数の RAISE は attendanceRpcErrorResponse で応答にする）
 */
export async function saveAttendanceAnswer(
  admin: Client,
  orgId: string,
  sheetId: string,
  responseId: string | null,
  input: AnswerInput,
): Promise<{ id: string | null; error: PostgrestError | null }> {
  const { match, error: matchError } = await loadAttendanceNameMatcher(admin, orgId);
  if (matchError) return { id: null, error: matchError };
  const { nameKey, playerId } = match(input.name);

  const { data, error } = await admin.rpc('save_attendance_response', {
    p_org_id: orgId,
    p_sheet_id: sheetId,
    p_response_id: responseId,
    p_name: input.name,
    p_name_key: nameKey,
    p_comment: input.comment,
    p_answers: input.answers as unknown as Json,
    p_player_id: playerId,
    p_max_respondents: ATTENDANCE_MAX_RESPONDENTS,
  });
  return { id: data ?? null, error };
}

/** 回答用 URL のトークンが指すアプリの出欠表 */
export type AnswerLinkTarget = { orgId: string; sheetId: string };

/**
 * 回答用 URL のトークンから出欠表を引く（トークンは SHA-256 で引く）．
 * 作り直した後の古いトークン・調整さんの出欠表を指すトークンは見つからない扱い（null）にする
 * @param admin - service role のクライアント（未ログインでも引くため）
 * @param token - 形を確かめ済みのトークン（isAnswerToken）
 */
export async function findAnswerLinkTarget(
  admin: Client,
  token: string,
): Promise<{ target: AnswerLinkTarget | null; error: PostgrestError | null }> {
  const { data: link, error } = await admin
    .from('attendance_answer_links')
    .select('sheet_id, org_id')
    .eq('token_hash', hashAnswerToken(token))
    .maybeSingle();
  if (error) return { target: null, error };
  if (!link) return { target: null, error: null };

  const { data: sheet, error: sheetError } = await admin
    .from('attendance_sheets')
    .select('id')
    .eq('id', link.sheet_id)
    .eq('org_id', link.org_id)
    .eq('source', ATTENDANCE_SOURCE.APP)
    .maybeSingle();
  if (sheetError) return { target: null, error: sheetError };
  if (!sheet) return { target: null, error: null };
  return { target: { orgId: link.org_id, sheetId: link.sheet_id }, error: null };
}

/**
 * 回答用ページに出す出欠表を読む（かるた会名・出欠表の名前・候補・全員の回答・選手の名前だけ）．
 * かるた会のほかのデータ（選手の読み・区分・対戦等）は返さない
 * @param admin - service role のクライアント
 * @param target - findAnswerLinkTarget で引いた出欠表
 */
export async function loadPublicAttendanceSheet(
  admin: Client,
  target: AnswerLinkTarget,
): Promise<{ sheet: PublicAttendanceSheet | null; error: PostgrestError | null }> {
  const { orgId, sheetId } = target;
  const [orgRes, sheetRes, choicesRes, responsesRes, playersRes] = await Promise.all([
    admin.from('organizations').select('name').eq('id', orgId).maybeSingle(),
    admin.from('attendance_sheets').select('title').eq('id', sheetId).eq('org_id', orgId).maybeSingle(),
    admin
      .from('attendance_choices')
      .select('id, position, label, date, time_label')
      .eq('org_id', orgId)
      .eq('sheet_id', sheetId),
    admin
      .from('attendance_responses')
      .select('id, name, comment, answers')
      .eq('org_id', orgId)
      .eq('sheet_id', sheetId)
      .order('position', { ascending: true }),
    admin
      .from('players')
      .select('name, name_kana')
      .eq('org_id', orgId)
      .is('deleted_at', null)
      .order('name_kana', { ascending: true }),
  ]);
  const error = orgRes.error ?? sheetRes.error ?? choicesRes.error ?? responsesRes.error ?? playersRes.error;
  if (error) return { sheet: null, error };
  if (!orgRes.data || !sheetRes.data) return { sheet: null, error: null };

  const choices = sortAppAttendanceChoices(
    (choicesRes.data ?? []).map((c) => ({ id: c.id, position: c.position, label: c.label, date: c.date, timeLabel: c.time_label })),
  ).map(({ id, position, label }) => ({ id, position, label }));

  return {
    sheet: {
      orgName: orgRes.data.name,
      title: sheetRes.data.title,
      choices,
      responses: (responsesRes.data ?? []).map((r) => ({
        id: r.id,
        name: r.name,
        comment: r.comment,
        answers: r.answers as AttendanceAnswer[],
      })),
      playerNames: [...new Set((playersRes.data ?? []).map((p) => p.name))],
    },
    error: null,
  };
}
