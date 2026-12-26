import { describe, expect, test } from 'vitest';

import type { MatchResult } from '@personal/types/records';
import { formatCardDiff, formatDate, formatWinLoss, formatWinRate } from '@personal/utils/format';

describe('formatDate', () => {
  test.each([
    ['2026-12-25', '2026年12月25日（金）'],
    ['2027-01-01', '2027年1月1日（金）'],
    ['2028-02-29', '2028年2月29日（火）'],
    ['2026-03-01', '2026年3月1日（日）'],
  ])('%s は %s', (date, expected) => {
    expect(formatDate(date)).toBe(expected);
  });
});

describe('formatWinRate', () => {
  test.each([
    ['勝敗が 1 つも無ければ「-」', 0, 0, 0, '-'],
    ['全敗は「-」ではなく 0%', 0, 3, 0, '0%'],
    ['全勝', 3, 0, 100, '100%'],
    ['小数第 1 位まで', 2, 1, 66.7, '66.7%'],
  ])('%s', (_, wins, losses, winRate, expected) => {
    expect(formatWinRate({ wins, losses, winRate })).toBe(expected);
  });
});

describe('formatWinLoss', () => {
  test('未記録があるときだけ添える', () => {
    expect(formatWinLoss({ wins: 5, losses: 3, unrecorded: 0 })).toBe('5勝3敗');
    expect(formatWinLoss({ wins: 5, losses: 3, unrecorded: 1 })).toBe('5勝3敗・未記録1');
  });
});

describe('formatCardDiff', () => {
  test.each<[number, MatchResult, string]>([
    [5, 'win', '+5枚'],
    [5, 'loss', '-5枚'],
    [5, 'unrecorded', '5枚'],
    [0, 'win', '0枚'],
    [0, 'loss', '0枚'],
  ])('%i 枚・%s は %s', (cardDiff, result, expected) => {
    expect(formatCardDiff(cardDiff, result)).toBe(expected);
  });
});
