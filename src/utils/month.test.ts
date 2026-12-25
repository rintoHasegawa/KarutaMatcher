import { describe, expect, test } from 'vitest';

import { formatDateRange, formatMonth, monthOfDate, monthOfRange, monthRange, shiftMonth } from './month';

/** 仕様: 対戦履歴の期間を月単位（1 日〜末日）で選ぶ．うるう年・年またぎが正しいこと */
describe('monthOfDate・formatMonth', () => {
  test('日付から月を取り出し，「2026年12月」の形で表す（月はゼロ埋めしない）', () => {
    expect(monthOfDate('2026-12-31')).toBe('2026-12');
    expect(formatMonth('2026-12')).toBe('2026年12月');
    expect(formatMonth('2026-02')).toBe('2026年2月');
  });
});

describe('shiftMonth', () => {
  test.each([
    ['2026-05', 1, '2026-06'],
    ['2026-05', -1, '2026-04'],
    ['2026-12', 1, '2027-01'],
    ['2026-01', -1, '2025-12'],
    ['2026-11', 1, '2026-12'],
    ['2026-03', -15, '2024-12'],
    ['2026-03', 24, '2028-03'],
    ['2026-03', 0, '2026-03'],
  ])('%s を %i か月ずらすと %s', (month, n, expected) => {
    expect(shiftMonth(month, n)).toBe(expected);
  });
});

describe('monthRange', () => {
  test.each([
    ['2026-01', '2026-01-31'],
    ['2026-02', '2026-02-28'],
    ['2028-02', '2028-02-29'],
    ['2000-02', '2000-02-29'],
    ['2100-02', '2100-02-28'],
    ['2026-04', '2026-04-30'],
    ['2026-12', '2026-12-31'],
  ])('%s は 1 日から %s まで', (month, dateTo) => {
    expect(monthRange(month)).toEqual({ dateFrom: `${month}-01`, dateTo });
  });

  test('どの月の末日も暦と一致する', () => {
    for (let year = 2023; year <= 2028; year++) {
      for (let m = 1; m <= 12; m++) {
        const month = `${year}-${String(m).padStart(2, '0')}`;
        const lastDay = new Date(Date.UTC(year, m, 0)).toISOString().slice(0, 10);
        expect(monthRange(month).dateTo).toBe(lastDay);
      }
    }
  });
});

describe('monthOfRange', () => {
  test.each([
    ['2026-12-01', '2026-12-31', '2026-12'],
    ['2028-02-01', '2028-02-29', '2028-02'],
  ])('%s〜%s はちょうど 1 か月', (dateFrom, dateTo, month) => {
    expect(monthOfRange({ dateFrom, dateTo })).toBe(month);
  });

  test.each([
    ['全期間', '', ''],
    ['開始日だけ', '2026-12-01', ''],
    ['終了日だけ', '', '2026-12-31'],
    ['末日に足りない', '2026-12-01', '2026-12-30'],
    ['1 日から始まらない', '2026-12-02', '2026-12-31'],
    ['うるう年の 2 月 28 日まで', '2028-02-01', '2028-02-28'],
    ['2 か月', '2026-11-01', '2026-12-31'],
    ['別の年の同じ月', '2025-12-01', '2026-12-31'],
  ])('%s は 1 か月とみなさない', (_label, dateFrom, dateTo) => {
    expect(monthOfRange({ dateFrom, dateTo })).toBeNull();
  });
});

describe('formatDateRange', () => {
  test.each([
    ['2026-12-01', '2026-12-31', '2026年12月'],
    ['', '', '全期間'],
    ['2026-12-01', '2026-12-15', '2026-12-01〜2026-12-15'],
    ['2026-12-01', '', '2026-12-01以降'],
    ['', '2026-12-15', '2026-12-15以前'],
    ['2026-12-01', '2026-12-01', '2026-12-01'],
  ])('%s〜%s は「%s」', (dateFrom, dateTo, expected) => {
    expect(formatDateRange({ dateFrom, dateTo })).toBe(expected);
  });
});
