import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';
import type { Database } from '@/types/database';
import { isUuid } from '@/utils/uuid';

/** 団体戦に入れるペアの検証結果 */
export type TeamPairsCheck =
  | { ok: true; matchIds: string[]; date: string; matchNo: number }
  | { ok: false; message: string }
  | { ok: false; error: PostgrestError };

/**
 * 団体戦に入れるペア（matches の ID）を検証する。
 * - 1 組以上・UUID の形・重複なし
 * - すべてこのかるた会の対戦である（RLS は所属するどの会の対戦も通すため org_id で絞る）
 * - すべて同じ日・同じ試合番号である（expected を渡したときはその日・試合番号とも一致する）
 * - allowTeamMatchId 以外の団体戦に入っていない（別の団体戦からの移し替えはしない）
 * @returns ok のときは重複を除いた ID と，ペアの日付・試合番号
 */
export async function checkTeamPairs(
  supabase: SupabaseClient<Database>,
  orgId: string,
  matchIds: unknown,
  options: { expected?: { date: string; matchNo?: number }; allowTeamMatchId?: string } = {},
): Promise<TeamPairsCheck> {
  if (!Array.isArray(matchIds) || matchIds.length === 0) {
    return { ok: false, message: TEAM_MATCH_MESSAGES.noPairs };
  }
  if (!matchIds.every(isUuid)) {
    return { ok: false, message: TEAM_MATCH_MESSAGES.invalidPairs };
  }
  const ids = [...new Set(matchIds)];

  const { data, error } = await supabase
    .from('matches')
    .select('id, date, match_no, team_match_id')
    .eq('org_id', orgId)
    .in('id', ids);

  if (error) return { ok: false, error };
  // 別の会の対戦・存在しない ID が混ざっている
  if (!data || data.length !== ids.length) {
    return { ok: false, message: TEAM_MATCH_MESSAGES.invalidPairs };
  }

  const { date, match_no: matchNo } = data[0];
  const { expected } = options;
  const sameSlot = data.every((m) => m.date === date && m.match_no === matchNo);
  const matchesExpected =
    !expected || (expected.date === date && (expected.matchNo === undefined || expected.matchNo === matchNo));
  if (!sameSlot || !matchesExpected) {
    return { ok: false, message: TEAM_MATCH_MESSAGES.pairsNotInSameMatch };
  }

  if (data.some((m) => m.team_match_id !== null && m.team_match_id !== options.allowTeamMatchId)) {
    return { ok: false, message: TEAM_MATCH_MESSAGES.pairsInOtherTeam };
  }

  return { ok: true, matchIds: ids, date, matchNo };
}

/**
 * ペアが 1 組も残っていない団体戦を削除する。
 * 対戦の削除で団体戦が空になったとき，中身の無い団体戦が残らないようにする
 */
export async function deleteTeamMatchIfEmpty(
  supabase: SupabaseClient<Database>,
  orgId: string,
  teamMatchId: string,
): Promise<PostgrestError | null> {
  const { count, error } = await supabase
    .from('matches')
    .select('id', { count: 'exact', head: true })
    .eq('org_id', orgId)
    .eq('team_match_id', teamMatchId);
  if (error) return error;
  if ((count ?? 0) > 0) return null;

  const { error: deleteError } = await supabase
    .from('team_matches')
    .delete()
    .eq('id', teamMatchId)
    .eq('org_id', orgId);
  return deleteError;
}
