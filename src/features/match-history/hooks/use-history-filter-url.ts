'use client';

import { HISTORY_FILTER_QUERY } from '../utils/history-filter-query';
import type { HistoryFilter } from '../utils/types';
import { useFilterUrl } from './use-filter-url';

/**
 * 対戦履歴の絞り込みの条件を URL のクエリに残す（詳しい動作は `useFilterUrl`）
 * @param filter - 今の条件
 * @param setFilter - 条件を変える関数（参照が変わらないもの）
 * @returns 条件を変えて URL にも反映する関数
 */
export function useHistoryFilterUrl(
  filter: HistoryFilter,
  setFilter: (filter: HistoryFilter) => void,
): (filter: HistoryFilter) => void {
  return useFilterUrl(HISTORY_FILTER_QUERY, filter, setFilter);
}
