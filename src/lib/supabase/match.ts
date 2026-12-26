import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

import { applyDateRange, compareMatchesNewestFirst, fetchAllRows } from '@/lib/supabase/query';
import type { Database } from '@/types/database';

/** 期間の絞り込み（YYYY-MM-DD．どちらも含む．null・省略は絞り込まない） */
type DateRangeOptions = { dateFrom?: string | null; dateTo?: string | null };

/**
 * かるた会の対戦を新しい順（日付・試合番号の降順，id の昇順）に全件取得する
 * （GET /api/matches と，MCP サーバーの組み合わせの計算で共通に使う）。
 * 続きを id の順に読むため，並べ替えは全件が揃ってから行う
 */
export async function fetchOrgMatches(
  supabase: SupabaseClient<Database>,
  orgId: string,
  { dateFrom = null, dateTo = null }: DateRangeOptions = {},
) {
  const { data, error } = await fetchAllRows(() =>
    applyDateRange(
      supabase.from('matches').select('*', { count: 'exact' }).eq('org_id', orgId),
      dateFrom,
      dateTo,
    ),
  );
  if (error) return { matches: null, error };
  return { matches: data.sort(compareMatchesNewestFirst), error: null };
}

/**
 * かるた会の休みを新しい順（日付・試合番号の降順）に全件取得する
 * （GET /api/match-rests と，MCP サーバーの組み合わせの計算で共通に使う）。
 * id は続きを読むためだけに取得し，結果には含めない
 */
export async function fetchOrgRests(
  supabase: SupabaseClient<Database>,
  orgId: string,
  { dateFrom = null, dateTo = null }: DateRangeOptions = {},
) {
  const { data, error } = await fetchAllRows(() =>
    applyDateRange(
      supabase
        .from('match_rests')
        .select('id, player_id, date, match_no', { count: 'exact' })
        .eq('org_id', orgId),
      dateFrom,
      dateTo,
    ),
  );
  if (error) return { rests: null, error };
  const rests = data
    .sort(compareMatchesNewestFirst)
    .map(({ player_id, date, match_no }) => ({ player_id, date, match_no }));
  return { rests, error: null };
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
