import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

import { applyDateRange, orderMatchesNewestFirst } from '@/lib/supabase/query';
import type { Database } from '@/types/database';

/** 期間の絞り込み（YYYY-MM-DD．どちらも含む．null・省略は絞り込まない） */
type DateRangeOptions = { dateFrom?: string | null; dateTo?: string | null };

/**
 * かるた会の対戦を新しい順に取得する（GET /api/matches と，MCP サーバーの組み合わせの計算で共通に使う）。
 * PostgREST の 1 回の行数の上限（max_rows．1,000 行）を超える分は，古いほうから切り捨てられる
 */
export async function fetchOrgMatches(
  supabase: SupabaseClient<Database>,
  orgId: string,
  { dateFrom = null, dateTo = null }: DateRangeOptions = {},
) {
  const { data, error } = await applyDateRange(
    orderMatchesNewestFirst(supabase.from('matches').select('*').eq('org_id', orgId)),
    dateFrom,
    dateTo,
  );
  return { matches: data, error };
}

/** かるた会の休みを新しい順に取得する（GET /api/match-rests と，MCP サーバーの組み合わせの計算で共通に使う）。行数の上限は対戦と同じ */
export async function fetchOrgRests(
  supabase: SupabaseClient<Database>,
  orgId: string,
  { dateFrom = null }: Pick<DateRangeOptions, 'dateFrom'> = {},
) {
  const { data, error } = await applyDateRange(
    supabase
      .from('match_rests')
      .select('player_id, date, match_no')
      .eq('org_id', orgId)
      .order('date', { ascending: false })
      .order('match_no', { ascending: false }),
    dateFrom,
  );
  return { rests: data, error };
}

/**
 * 指定日の次の試合番号（その日の最大の試合番号 + 1．対戦が無ければ 1）を求める。
 * 試合番号 API（GET /api/matches/next-match-no）と MCP サーバーの get_next_match_number で共通に使う。
 *
 * @returns matchNo は次の試合番号（取得に失敗したときは null）。error は取得時のエラー（無ければ null）。
 */
export async function fetchNextMatchNo(
  supabase: SupabaseClient<Database>,
  orgId: string,
  date: string,
): Promise<{ matchNo: number | null; error: PostgrestError | null }> {
  const { data, error } = await supabase
    .from('matches')
    .select('match_no')
    .eq('org_id', orgId)
    .eq('date', date)
    .order('match_no', { ascending: false })
    .limit(1);

  if (error) {
    return { matchNo: null, error };
  }

  return { matchNo: data.length > 0 ? data[0].match_no + 1 : 1, error: null };
}
