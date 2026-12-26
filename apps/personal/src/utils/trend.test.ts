import { describe, expect, test } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';
import type { MatchRecord } from '@personal/types/records';
import { toMatchRecord } from '@personal/utils/convert';
import { fiscalYearTrend, monthlyTrend } from '@personal/utils/trend';

/** 自分（player-1）の対戦の記録を作る（初期値は 2026-03-15 の未記録の個人戦） */
const record = (overrides: Partial<MatchRecord> = {}): MatchRecord => ({
  ...toMatchRecord(createMatch(), 'player-1', new Map()),
  ...overrides,
});

describe('monthlyTrend', () => {
  test('対戦が無ければ空', () => {
    expect(monthlyTrend([])).toEqual([]);
  });

  test('年をまたいで新しい順に並べ，間の対戦の無い月も 0 件で入れる', () => {
    const trend = monthlyTrend([
      record({ date: '2027-02-01', result: 'win' }),
      record({ date: '2026-11-30', result: 'loss' }),
      record({ date: '2026-11-01', result: 'unrecorded' }),
    ]);
    expect(trend.map(({ key, summary }) => [key, summary.matches])).toEqual([
      ['2027-02', 1],
      ['2027-01', 0],
      ['2026-12', 0],
      ['2026-11', 2],
    ]);
    expect(trend[3].summary).toMatchObject({ losses: 1, unrecorded: 1 });
  });
});

describe('fiscalYearTrend', () => {
  test('3 月 31 日と 4 月 1 日で分け，新しい順に並べる（対戦の無い年度は出さない）', () => {
    const trend = fiscalYearTrend([
      record({ date: '2027-03-31', result: 'win' }),
      record({ date: '2026-04-01', result: 'loss' }),
      record({ date: '2026-03-31', result: 'win' }),
      record({ date: '2023-04-01', result: 'win' }),
    ]);
    expect(trend.map(({ key, summary }) => [key, summary.wins, summary.losses])).toEqual([
      [2026, 1, 1],
      [2025, 1, 0],
      [2023, 1, 0],
    ]);
  });
});
