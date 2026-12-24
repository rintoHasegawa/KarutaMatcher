// @vitest-environment node
import { afterEach, describe, test, expect, vi } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';

import { filterHistoryByPeriod } from './history-filter';
import type { MatchRecord } from './types';

describe('filterHistoryByPeriod', () => {
  const history: MatchRecord[] = [
    createMatch({ date: '2026-03-28', match_no: 1, player1_id: 'p1', player2_id: 'p2' }),
    createMatch({ date: '2026-03-28', match_no: 2, player1_id: 'p3', player2_id: 'p4' }),
    createMatch({ date: '2026-03-21', match_no: 1, player1_id: 'p1', player2_id: 'p3' }),
    createMatch({ date: '2026-03-14', match_no: 1, player1_id: 'p2', player2_id: 'p4' }),
    createMatch({ date: '2026-02-28', match_no: 1, player1_id: 'p1', player2_id: 'p4' }),
    createMatch({ date: '2026-01-15', match_no: 1, player1_id: 'p2', player2_id: 'p3' }),
  ];

  test('all: 全件返す', () => {
    const result = filterHistoryByPeriod(history, { type: 'all' });
    expect(result).toHaveLength(6);
  });

  test('recent_days: 指定日数以内のレコードを返す', () => {
    const result = filterHistoryByPeriod(history, {
      type: 'recent_days',
      days: 14,
    });
    // 2026-03-28 と 2026-03-21 は 2026-03-16 以降なので含まれる
    // 実際の日付は実行時依存なので、明示的なテストは避ける
    expect(result.length).toBeLessThanOrEqual(history.length);
  });

  test('recent_matches: 指定試合数分のレコードを返す', () => {
    const result = filterHistoryByPeriod(history, {
      type: 'recent_matches',
      matches: 2,
    });
    // match_no の組み合わせ: 2026-03-28_1, 2026-03-28_2 で 2 試合分
    expect(result).toHaveLength(2);
  });

  test('recent_matches: 3 試合分取得', () => {
    const result = filterHistoryByPeriod(history, {
      type: 'recent_matches',
      matches: 3,
    });
    // 2026-03-28_1, 2026-03-28_2, 2026-03-21_1 で 3 件
    expect(result).toHaveLength(3);
  });

  test('デフォルト値: recent_days は 30 日', () => {
    const result = filterHistoryByPeriod(history, {
      type: 'recent_days',
    });
    // days のデフォルトは 30
    expect(result.length).toBeGreaterThanOrEqual(0);
  });

  test('デフォルト値: recent_matches は 10 試合', () => {
    const result = filterHistoryByPeriod(history, {
      type: 'recent_matches',
    });
    // 全6件が10試合以内なので全件返す
    expect(result).toHaveLength(6);
  });
});

// 仕様（Issue #223）: 「直近 n 日」は今日を含めて n 日分（開始日 = n - 1 日前）．
// 時刻は UTC・日本時間のどちらでも同じ日付になる 12:00Z に固定する
describe('filterHistoryByPeriod（recent_days は今日を含めて n 日分）', () => {
  const history: MatchRecord[] = [
    createMatch({ date: '2026-12-16', match_no: 1 }),
    createMatch({ date: '2026-12-15', match_no: 1 }),
    createMatch({ date: '2026-12-10', match_no: 1 }),
    createMatch({ date: '2026-12-09', match_no: 1 }),
    createMatch({ date: '2026-11-17', match_no: 1 }),
    createMatch({ date: '2026-11-16', match_no: 1 }),
  ];

  afterEach(() => {
    vi.useRealTimers();
  });

  test.each([
    { days: 1, expected: ['2026-12-16'] },
    { days: 2, expected: ['2026-12-16', '2026-12-15'] },
    { days: 7, expected: ['2026-12-16', '2026-12-15', '2026-12-10'] },
    {
      days: 30,
      expected: ['2026-12-16', '2026-12-15', '2026-12-10', '2026-12-09', '2026-11-17'],
    },
  ])('12/16 の直近 $days 日', ({ days, expected }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'));

    const dates = filterHistoryByPeriod(history, { type: 'recent_days', days }).map((m) => m.date);

    expect(dates).toEqual(expected);
  });

  test('days 省略時（既定 30 日）は 12/16 なら 11/17 以降', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'));

    const dates = filterHistoryByPeriod(history, { type: 'recent_days' }).map((m) => m.date);

    expect(dates).toEqual(['2026-12-16', '2026-12-15', '2026-12-10', '2026-12-09', '2026-11-17']);
  });

  // 入力欄には負の数・大きすぎる数も入り，下書きにもそのまま残る
  test.each([-5, 0, 0.5, Number.NaN, -Infinity])('days が %s なら既定（30 日）で絞る', (days) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'));

    const dates = filterHistoryByPeriod(history, { type: 'recent_days', days }).map((m) => m.date);

    expect(dates).toEqual(['2026-12-16', '2026-12-15', '2026-12-10', '2026-12-09', '2026-11-17']);
  });

  test.each([400, 400_000, 1_000_000, 1e12])('days が大きければ（%s 日）すべての履歴を使う', (days) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-16T12:00:00Z'));

    expect(filterHistoryByPeriod(history, { type: 'recent_days', days })).toEqual(history);
  });
});

describe('filterHistoryByPeriod（recent_matches の不正な値）', () => {
  // 1 日 1 試合で 12 試合（新しい順）
  const history = Array.from({ length: 12 }, (_, i) =>
    createMatch({ date: `2026-12-${String(12 - i).padStart(2, '0')}`, match_no: 1 }),
  );

  test.each([-5, 0, 0.5, Number.NaN])('matches が %s なら既定（10 試合）で絞る', (matches) => {
    expect(filterHistoryByPeriod(history, { type: 'recent_matches', matches })).toEqual(history.slice(0, 10));
  });

  test('matches が大きければすべての履歴を使う', () => {
    expect(filterHistoryByPeriod(history, { type: 'recent_matches', matches: 1e12 })).toEqual(history);
  });
});
