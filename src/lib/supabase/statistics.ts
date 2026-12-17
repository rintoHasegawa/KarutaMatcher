import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

import { calculateStatistics } from '@/features/match-history/utils/statistics-calculator';
import type { PlayerStatistics } from '@/features/match-history/utils/types';
import { applyDateRange, orderMatchesNewestFirst } from '@/lib/supabase/query';
import type { Database } from '@/types/database';

/** {@link fetchOrgStatistics} の絞り込み */
export type OrgStatisticsOptions = {
  /** 期間の開始日（YYYY-MM-DD．含む） */
  dateFrom?: string | null;
  /** 期間の終了日（YYYY-MM-DD．含む） */
  dateTo?: string | null;
  /** 'active' | 'inactive' | それ以外（すべて） */
  activeFilter?: string;
};

/**
 * かるた会の選手ごとの統計を、統計 API（GET /api/statistics）と同じ方法で計算する。
 * MCP サーバーの get_statistics も同じ結果になるよう、ここで共通化している。
 *
 * @returns statistics は対戦数の降順の統計（取得に失敗したときは null）。error は取得時のエラー（無ければ null）。
 */
export async function fetchOrgStatistics(
  supabase: SupabaseClient<Database>,
  orgId: string,
  options: OrgStatisticsOptions = {},
): Promise<{ statistics: PlayerStatistics[] | null; error: PostgrestError | null }> {
  const activeFilter = options.activeFilter ?? 'all';

  // 対戦データを取得．直接対決等で対戦数が同じ相手の並びが読み込むたびに変わらないよう，順序を固定する（Issue #165）
  const matchQuery = applyDateRange(
    orderMatchesNewestFirst(supabase.from('matches').select('*').eq('org_id', orgId)),
    options.dateFrom ?? null,
    options.dateTo ?? null,
  );

  const { data: matches, error: matchError } = await matchQuery;

  if (matchError) {
    return { statistics: null, error: matchError };
  }

  // 選手データを取得（削除済みも含む、区分の sort_order も取得）
  let playerQuery = supabase
    .from('players')
    .select('*, grade_options(label, sort_order)')
    .eq('org_id', orgId);

  if (activeFilter === 'active') {
    playerQuery = playerQuery.eq('is_active', true);
  } else if (activeFilter === 'inactive') {
    playerQuery = playerQuery.eq('is_active', false);
  }

  const { data: players, error: playerError } = await playerQuery;

  if (playerError) {
    return { statistics: null, error: playerError };
  }

  return { statistics: calculateStatistics(matches ?? [], players ?? []), error: null };
}
