import { describe, expect, test } from 'vitest';

import { STATISTICS_FILTER_QUERY as QUERY } from './statistics-filter-query';
import type { StatisticsCondition } from './types';

const DEFAULT: StatisticsCondition = { dateFrom: '', dateTo: '', activeFilter: 'active' };
const FULL: StatisticsCondition = { dateFrom: '2026-12-01', dateTo: '2026-12-31', activeFilter: 'all' };

const parse = (search: string) => QUERY.parse(new URLSearchParams(search));

/** 仕様: 期間と状態は URL の date_from・date_to・active に残る．「アクティブ」は書かない．不正な値は既定に戻す */
describe('STATISTICS_FILTER_QUERY', () => {
  test('クエリが無ければ，全期間・アクティブ', () => {
    expect(parse('')).toEqual(DEFAULT);
  });

  test.each(['active', 'inactive', 'all'] as const)('active=%s を読む', (activeFilter) => {
    expect(parse(`date_from=2026-12-01&date_to=2026-12-31&active=${activeFilter}`)).toEqual({ ...FULL, activeFilter });
  });

  test.each(['', 'ALL', 'true', 'toString'])('active=%s は「アクティブ」に戻し，期間は使う', (value) => {
    expect(parse(`date_from=2026-12-01&date_to=2026-12-31&active=${value}`)).toEqual({ ...FULL, activeFilter: 'active' });
  });

  test.each(['2026-02-29', '2026-13-01', '2026-4-1', 'abc'])('実在しない日付 %s だけを無視する', (date) => {
    expect(parse(`date_from=${date}&date_to=2026-12-31&active=all`)).toEqual({ ...FULL, dateFrom: '' });
    expect(parse(`date_from=2026-12-01&date_to=${date}&active=all`)).toEqual({ ...FULL, dateTo: '' });
    expect(QUERY.normalize({ ...FULL, dateFrom: date })).toEqual({ ...FULL, dateFrom: '' });
  });

  test('「アクティブ」と指定なしの期間は書かない．ほかのクエリは残し，前の条件は消す', () => {
    expect(QUERY.toSearch(DEFAULT)).toBe('');
    expect(QUERY.toSearch(DEFAULT, '?tab=x&date_from=2026-01-01&date_to=2026-01-31&active=all')).toBe('?tab=x');
  });

  test.each([FULL, { ...DEFAULT, activeFilter: 'inactive' as const }, { ...FULL, activeFilter: 'active' as const }])(
    '書いた条件を読み戻すと同じになる: %o',
    (condition) => {
      expect(parse(QUERY.toSearch(condition))).toEqual(condition);
    },
  );

  test('isSame は，どれか 1 つでも違えば false', () => {
    expect(QUERY.isSame(FULL, { ...FULL })).toBe(true);
    expect(QUERY.isSame(FULL, { ...FULL, dateFrom: '' })).toBe(false);
    expect(QUERY.isSame(FULL, { ...FULL, dateTo: '' })).toBe(false);
    expect(QUERY.isSame(FULL, { ...FULL, activeFilter: 'active' })).toBe(false);
  });
});
