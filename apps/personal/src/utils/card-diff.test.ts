import { describe, expect, test } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';
import type { MatchRecord } from '@personal/types/records';
import { calculateCardDiffStats } from '@personal/utils/card-diff';
import { toMatchRecord } from '@personal/utils/convert';

/** 自分（player-1）の対戦の記録を作る（初期値は 2026-03-15 の未記録の個人戦） */
const record = (overrides: Partial<MatchRecord> = {}): MatchRecord => ({
  ...toMatchRecord(createMatch(), 'player-1', new Map()),
  ...overrides,
});

describe('calculateCardDiffStats', () => {
  test('勝ち・負けを分けて平均（小数第 1 位）と最大を出す', () => {
    const stats = calculateCardDiffStats([
      record({ result: 'win', cardDiff: 10 }),
      record({ result: 'win', cardDiff: 7 }),
      record({ result: 'win', cardDiff: 3 }),
      record({ result: 'loss', cardDiff: 20 }),
      record({ result: 'loss', cardDiff: 1 }),
    ]);
    expect(stats).toMatchObject({ count: 5, averageWin: 6.7, averageLoss: 10.5, biggestWin: 10 });
  });

  test('接戦は 5 枚差まで（6 枚差は含まない）', () => {
    const stats = calculateCardDiffStats([
      record({ result: 'win', cardDiff: 5 }),
      record({ result: 'loss', cardDiff: 5 }),
      record({ result: 'win', cardDiff: 1 }),
      record({ result: 'win', cardDiff: 6 }),
      record({ result: 'loss', cardDiff: 6 }),
    ]);
    expect(stats.close).toEqual({ matches: 3, wins: 2, losses: 1, unrecorded: 0, winRate: 66.7 });
  });

  test('勝敗か枚数差が未記録の対戦は数えない', () => {
    const stats = calculateCardDiffStats([
      record({ result: 'unrecorded', cardDiff: 3 }),
      record({ result: 'win', cardDiff: null }),
      record({ result: 'loss', cardDiff: 4 }),
    ]);
    expect(stats).toMatchObject({ count: 1, averageWin: null, averageLoss: 4, biggestWin: null });
    expect(stats.close.matches).toBe(1);
  });

  test('0 枚差も記録として数える（未記録と区別する）', () => {
    const stats = calculateCardDiffStats([record({ result: 'win', cardDiff: 0 })]);
    expect(stats).toMatchObject({ count: 1, averageWin: 0, biggestWin: 0 });
    expect(stats.close.matches).toBe(1);
  });

  test('対象が無ければ平均・最大は null', () => {
    expect(calculateCardDiffStats([])).toMatchObject({
      count: 0,
      averageWin: null,
      averageLoss: null,
      biggestWin: null,
      close: { matches: 0 },
    });
  });
});
