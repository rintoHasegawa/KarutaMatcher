import { isDateString } from '@/lib/api/request-body';

import type { HistoryFilter } from './types';

/** 絞り込みなし（全期間・全選手） */
export const EMPTY_HISTORY_FILTER: HistoryFilter = { dateFrom: '', dateTo: '', playerName: '' };

/** 絞り込みの条件を残す URL のクエリの名前 */
const QUERY_KEYS: Record<keyof HistoryFilter, string> = {
  dateFrom: 'date_from',
  dateTo: 'date_to',
  playerName: 'player',
};

/** 実在しない日付を「指定なし」にする（そのまま問い合わせると API が 400 を返し，一覧が出なくなるため） */
export function normalizeHistoryFilter(filter: HistoryFilter): HistoryFilter {
  return {
    dateFrom: isDateString(filter.dateFrom) ? filter.dateFrom : '',
    dateTo: isDateString(filter.dateTo) ? filter.dateTo : '',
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
  const params = new URLSearchParams(search);
  for (const field of Object.keys(QUERY_KEYS) as (keyof HistoryFilter)[]) {
    if (filter[field]) params.set(QUERY_KEYS[field], filter[field]);
    else params.delete(QUERY_KEYS[field]);
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}

/** 2 つの条件の中身が同じか */
export function isSameHistoryFilter(a: HistoryFilter, b: HistoryFilter): boolean {
  return a.dateFrom === b.dateFrom && a.dateTo === b.dateTo && a.playerName === b.playerName;
}
