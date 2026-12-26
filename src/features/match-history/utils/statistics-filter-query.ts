import { ACTIVE_FILTER_OPTIONS, type ActiveFilter } from '@/constants/player';

import { DATE_RANGE_QUERY_KEYS, mergeSearch, normalizeDateRange, type FilterQuery } from './filter-query';
import type { StatisticsCondition } from './types';

/** 何も指定しないときの条件（全期間・アクティブな選手） */
export const DEFAULT_STATISTICS_CONDITION: StatisticsCondition = {
  dateFrom: '',
  dateTo: '',
  activeFilter: 'active',
};

const ACTIVE_QUERY_KEY = 'active';

function parseActiveFilter(value: string | null): ActiveFilter {
  const option = ACTIVE_FILTER_OPTIONS.find((o) => o.value === value);
  return option?.value ?? DEFAULT_STATISTICS_CONDITION.activeFilter;
}

/** 統計の条件と URL の対応（既定の状態「アクティブ」は URL に書かない） */
export const STATISTICS_FILTER_QUERY: FilterQuery<StatisticsCondition> = {
  normalize: (condition) => ({ ...normalizeDateRange(condition), activeFilter: condition.activeFilter }),
  parse: (params) => ({
    ...normalizeDateRange({
      dateFrom: params.get(DATE_RANGE_QUERY_KEYS.dateFrom) ?? '',
      dateTo: params.get(DATE_RANGE_QUERY_KEYS.dateTo) ?? '',
    }),
    activeFilter: parseActiveFilter(params.get(ACTIVE_QUERY_KEY)),
  }),
  toSearch: ({ dateFrom, dateTo, activeFilter }, search = '') =>
    mergeSearch(search, {
      [DATE_RANGE_QUERY_KEYS.dateFrom]: dateFrom,
      [DATE_RANGE_QUERY_KEYS.dateTo]: dateTo,
      [ACTIVE_QUERY_KEY]: activeFilter === DEFAULT_STATISTICS_CONDITION.activeFilter ? '' : activeFilter,
    }),
  isSame: (a, b) =>
    a.dateFrom === b.dateFrom && a.dateTo === b.dateTo && a.activeFilter === b.activeFilter,
};
