'use client';

import { useCallback, useMemo } from 'react';

import type { ActiveFilter } from '@/constants/player';

import { STATISTICS_FILTER_QUERY } from '../utils/statistics-filter-query';
import type { StatisticsCondition, StatisticsFilter } from '../utils/types';
import { useFilterUrl } from './use-filter-url';

type UseStatisticsFilterUrlParams = {
  filter: StatisticsFilter;
  activeFilter: ActiveFilter;
  /** 参照が変わらないもの */
  setFilter: (filter: StatisticsFilter) => void;
  /** 参照が変わらないもの */
  setActiveFilter: (filter: ActiveFilter) => void;
};

/**
 * 統計の期間と選手の状態を URL のクエリに残す（詳しい動作は `useFilterUrl`）
 * @returns 期間・状態を変えて URL にも反映する関数
 */
export function useStatisticsFilterUrl({
  filter,
  activeFilter,
  setFilter,
  setActiveFilter,
}: UseStatisticsFilterUrlParams) {
  const condition = useMemo<StatisticsCondition>(() => ({ ...filter, activeFilter }), [filter, activeFilter]);
  const setCondition = useCallback(
    ({ dateFrom, dateTo, activeFilter: nextActive }: StatisticsCondition) => {
      setFilter({ dateFrom, dateTo });
      setActiveFilter(nextActive);
    },
    [setFilter, setActiveFilter],
  );
  const applyCondition = useFilterUrl(STATISTICS_FILTER_QUERY, condition, setCondition);

  return {
    applyFilter: (next: StatisticsFilter) => applyCondition({ ...next, activeFilter }),
    applyActiveFilter: (next: ActiveFilter) => applyCondition({ ...filter, activeFilter: next }),
  };
}
