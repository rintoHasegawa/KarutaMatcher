import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/types/database';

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
