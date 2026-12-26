import { describe, expect, test } from 'vitest';

import { fiscalYearOf, isInRange, periodRange, type PeriodKey } from '@personal/utils/period';

const NO_RANGE = { from: null, to: null };

describe('fiscalYearOf', () => {
  test.each([
    ['2026-03-31', 2025],
    ['2026-04-01', 2026],
    ['2026-12-31', 2026],
    ['2027-01-01', 2026],
  ])('%s は %i 年度（4 月始まり）', (date, year) => {
    expect(fiscalYearOf(date)).toBe(year);
  });
});

describe('periodRange', () => {
  test.each<[PeriodKey, string, string, string]>([
    ['this-month', '2026-04-30', '2026-04-01', '2026-04-30'],
    ['this-month', '2026-12-31', '2026-12-01', '2026-12-31'],
    ['this-month', '2026-02-10', '2026-02-01', '2026-02-28'],
    ['this-month', '2028-02-29', '2028-02-01', '2028-02-29'],
    // 31 日から 1 か月戻しても，先月（短い月）を飛ばさない
    ['last-month', '2026-03-31', '2026-02-01', '2026-02-28'],
    ['last-month', '2028-03-31', '2028-02-01', '2028-02-29'],
    ['last-month', '2027-01-01', '2026-12-01', '2026-12-31'],
    ['this-fiscal-year', '2026-03-31', '2025-04-01', '2026-03-31'],
    ['this-fiscal-year', '2026-04-01', '2026-04-01', '2027-03-31'],
    ['this-fiscal-year', '2027-01-01', '2026-04-01', '2027-03-31'],
    ['last-fiscal-year', '2026-03-31', '2024-04-01', '2025-03-31'],
    ['last-fiscal-year', '2026-04-01', '2025-04-01', '2026-03-31'],
  ])('%s（今日が %s）は %s〜%s', (period, today, from, to) => {
    expect(periodRange(period, today, NO_RANGE)).toEqual({ from, to });
  });

  test('全期間は，期間の指定が残っていても制限しない', () => {
    const custom = { from: '2026-01-01', to: '2026-01-31' };
    expect(periodRange('all', '2026-04-01', custom)).toEqual(NO_RANGE);
  });

  test.each([
    ['両方を指定', '2026-01-10', '2026-02-20', '2026-01-10', '2026-02-20'],
    ['前後が逆なら入れ替える', '2026-02-20', '2026-01-10', '2026-01-10', '2026-02-20'],
    ['同じ日', '2026-01-10', '2026-01-10', '2026-01-10', '2026-01-10'],
    ['開始だけ', '2026-01-10', null, '2026-01-10', null],
    ['終了だけ', null, '2026-01-10', null, '2026-01-10'],
    ['両方とも空欄', null, null, null, null],
  ])('期間を指定: %s', (_, from, to, expectedFrom, expectedTo) => {
    expect(periodRange('custom', '2026-04-01', { from, to })).toEqual({
      from: expectedFrom,
      to: expectedTo,
    });
  });
});

describe('isInRange', () => {
  const range = { from: '2026-04-01', to: '2026-04-30' };

  test.each([
    ['2026-03-31', false],
    ['2026-04-01', true],
    ['2026-04-30', true],
    ['2026-05-01', false],
  ])('%s（両端を含む）', (date, expected) => {
    expect(isInRange(date, range)).toBe(expected);
  });

  test('null の側は制限しない', () => {
    expect(isInRange('1999-01-01', { ...range, from: null })).toBe(true);
    expect(isInRange('2099-01-01', { ...range, to: null })).toBe(true);
    expect(isInRange('2026-05-01', { ...range, from: null })).toBe(false);
  });
});
