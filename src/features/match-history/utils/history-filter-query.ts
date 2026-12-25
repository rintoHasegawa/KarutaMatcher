import { DATE_RANGE_QUERY_KEYS, mergeSearch, normalizeDateRange, type FilterQuery } from './filter-query';
import type { HistoryFilter } from './types';

/** 絞り込みなし（全期間・全選手） */
export const EMPTY_HISTORY_FILTER: HistoryFilter = { dateFrom: '', dateTo: '', playerName: '' };

/** 絞り込みの条件を残す URL のクエリの名前 */
const QUERY_KEYS: Record<keyof HistoryFilter, string> = {
  ...DATE_RANGE_QUERY_KEYS,
  playerName: 'player',
};

/** 実在しない日付を「指定なし」にする */
export function normalizeHistoryFilter(filter: HistoryFilter): HistoryFilter {
  return {
    ...normalizeDateRange(filter),
    playerName: filter.playerName,
  };
}

/** URL のクエリから絞り込みの条件を読む（不正な日付は無視する） */
export function parseHistoryFilter(params: Pick<URLSearchParams, 'get'>): HistoryFilter {
  return normalizeHistoryFilter({
    dateFrom: params.get(QUERY_KEYS.dateFrom) ?? '',
    dateTo: params.get(QUERY_KEYS.dateTo) ?? '',
    playerName: params.get(QUERY_KEYS.playerName) ?? '',
  });
}

/**
 * 絞り込みの条件を反映したクエリ（「?」を含む．条件が無ければ空文字）を作る
 * @param search - 今のクエリ（絞り込み以外の項目を残すため）
 */
export function toHistorySearch(filter: HistoryFilter, search = ''): string {
  return mergeSearch(search, {
    [QUERY_KEYS.dateFrom]: filter.dateFrom,
    [QUERY_KEYS.dateTo]: filter.dateTo,
    [QUERY_KEYS.playerName]: filter.playerName,
  });
}

/** 2 つの条件の中身が同じか */
export function isSameHistoryFilter(a: HistoryFilter, b: HistoryFilter): boolean {
  return a.dateFrom === b.dateFrom && a.dateTo === b.dateTo && a.playerName === b.playerName;
}

/** 対戦履歴の条件と URL の対応 */
export const HISTORY_FILTER_QUERY: FilterQuery<HistoryFilter> = {
  normalize: normalizeHistoryFilter,
  parse: parseHistoryFilter,
  toSearch: toHistorySearch,
  isSame: isSameHistoryFilter,
};
