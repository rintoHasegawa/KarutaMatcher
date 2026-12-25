import { describe, expect, test } from 'vitest';

import {
  EMPTY_HISTORY_FILTER,
  isSameHistoryFilter,
  normalizeHistoryFilter,
  parseHistoryFilter,
  toHistorySearch,
} from './history-filter-query';

const FULL = { dateFrom: '2026-12-01', dateTo: '2026-12-31', playerName: '山田' };

/** 仕様: 条件は URL の date_from・date_to・player に残る．実在しない日付は無視し，絞り込み以外のクエリは残す */
describe('parseHistoryFilter', () => {
  test('date_from・date_to・player を読む', () => {
    const params = new URLSearchParams({ date_from: '2026-12-01', date_to: '2026-12-31', player: '山田' });
    expect(parseHistoryFilter(params)).toEqual(FULL);
  });

  test('クエリが無ければ絞り込みなし', () => {
    expect(parseHistoryFilter(new URLSearchParams())).toEqual(EMPTY_HISTORY_FILTER);
  });

  test.each(['2026-02-29', '2026-13-01', '2026-4-1', 'abc', '2026-12-01T00:00'])(
    '実在しない日付 %s だけを無視し，ほかの条件は使う',
    (date) => {
      const from = new URLSearchParams({ date_from: date, date_to: '2026-12-31', player: '山田' });
      expect(parseHistoryFilter(from)).toEqual({ ...FULL, dateFrom: '' });
      const to = new URLSearchParams({ date_from: '2026-12-01', date_to: date, player: '山田' });
      expect(parseHistoryFilter(to)).toEqual({ ...FULL, dateTo: '' });
    },
  );

  test('うるう日は実在する日付として使う', () => {
    expect(parseHistoryFilter(new URLSearchParams('date_to=2028-02-29')).dateTo).toBe('2028-02-29');
  });
});

describe('normalizeHistoryFilter', () => {
  test('実在しない日付を指定なしにし，選手名はそのまま残す', () => {
    expect(normalizeHistoryFilter({ dateFrom: '2026-02-30', dateTo: '2026-03-01', playerName: ' 山' })).toEqual({
      dateFrom: '',
      dateTo: '2026-03-01',
      playerName: ' 山',
    });
  });
});

describe('toHistorySearch', () => {
  test.each(['山田', 'a&b=c', '100%', 'x + y', '#1'])('選手名 %s を含む条件を，読み戻すと同じになる', (playerName) => {
    const filter = { ...FULL, playerName };
    const search = toHistorySearch(filter);
    expect(search.startsWith('?')).toBe(true);
    expect(parseHistoryFilter(new URLSearchParams(search))).toEqual(filter);
  });

  test('指定の無い条件はクエリに出さない', () => {
    expect(toHistorySearch({ ...EMPTY_HISTORY_FILTER, dateFrom: '2026-12-01' })).toBe('?date_from=2026-12-01');
    expect(toHistorySearch(EMPTY_HISTORY_FILTER)).toBe('');
  });

  test('絞り込み以外のクエリは残し，前の条件は置き換える', () => {
    const params = new URLSearchParams(
      toHistorySearch({ ...EMPTY_HISTORY_FILTER, dateTo: '2026-01-31' }, '?tab=x&date_from=2025-01-01&player=a&date_to=2025-01-31'),
    );
    expect(Object.fromEntries(params)).toEqual({ tab: 'x', date_to: '2026-01-31' });
  });

  test('条件をすべて外しても，絞り込み以外のクエリは残す', () => {
    expect(toHistorySearch(EMPTY_HISTORY_FILTER, '?player=a&tab=x')).toBe('?tab=x');
  });
});

describe('isSameHistoryFilter', () => {
  test('中身が同じなら true，どれか 1 つでも違えば false', () => {
    expect(isSameHistoryFilter(FULL, { ...FULL })).toBe(true);
    expect(isSameHistoryFilter(FULL, { ...FULL, dateFrom: '' })).toBe(false);
    expect(isSameHistoryFilter(FULL, { ...FULL, dateTo: '' })).toBe(false);
    expect(isSameHistoryFilter(FULL, { ...FULL, playerName: '' })).toBe(false);
  });
});
