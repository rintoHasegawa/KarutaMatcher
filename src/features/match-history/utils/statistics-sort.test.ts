import { describe, expect, test } from 'vitest';

import { createPlayerStatistics } from '@/test-utils/fixtures/statistics';
import type { PlayerStatistics } from '@/types/statistics';

import { nextStatisticsSort, sortStatistics, type StatisticsSort, type StatisticsSortColumn } from './statistics-sort';

function player(playerId: string, overrides: Partial<PlayerStatistics> = {}): PlayerStatistics {
  return createPlayerStatistics({ playerId, playerNameKana: playerId, ...overrides });
}

function sortedIds(statistics: PlayerStatistics[], column: StatisticsSortColumn, direction: StatisticsSort['direction']) {
  return sortStatistics(statistics, { column, direction }).map((s) => s.playerId);
}

/** 仕様: 数値の同順位は読みの順．区分の無い選手・勝率の無い選手は，どちらの向きでも最後 */
describe('sortStatistics', () => {
  test.each(['matchesPlayed', 'wins', 'losses', 'unrecorded', 'attendanceDays', 'rests'] as const)(
    '%s は数の大小で並べ，同順位はどちらの向きでも読みの順',
    (column) => {
      const stats = [
        player('う', { [column]: 9 }),
        player('え', { [column]: 10 }),
        player('い', { [column]: 9 }),
        player('あ', { [column]: 0 }),
      ];
      expect(sortedIds(stats, column, 'desc')).toEqual(['え', 'い', 'う', 'あ']);
      expect(sortedIds(stats, column, 'asc')).toEqual(['あ', 'い', 'う', 'え']);
    },
  );

  test('勝率: 記録済みの対戦が無い選手は全敗の選手より後ろで，どちらの向きでも最後．同順位は読みの順', () => {
    const stats = [
      player('お', { unrecorded: 2 }),
      player('え', { wins: 1, losses: 1, winRate: 50 }),
      player('あ', { unrecorded: 1 }),
      player('う', { losses: 3 }),
      player('い', { wins: 2, losses: 2, winRate: 50 }),
    ];
    expect(sortedIds(stats, 'winRate', 'desc')).toEqual(['い', 'え', 'う', 'あ', 'お']);
    expect(sortedIds(stats, 'winRate', 'asc')).toEqual(['う', 'い', 'え', 'あ', 'お']);
  });

  test('区分: 区分の並び順（0 を含む）で並べ，区分の無い選手はどちらの向きでも最後', () => {
    const stats = [
      player('無'),
      player('二', { gradeSortOrder: 2 }),
      player('零', { gradeSortOrder: 0 }),
      player('一', { gradeSortOrder: 1 }),
    ];
    expect(sortedIds(stats, 'grade', 'asc')).toEqual(['零', '一', '二', '無']);
    expect(sortedIds(stats, 'grade', 'desc')).toEqual(['二', '一', '零', '無']);
  });

  test('級は A が先の昇順，選手名は読みの順', () => {
    const stats = [player('い', { rank: 'F' }), player('う', { rank: 'A' }), player('あ', { rank: 'B' })];
    expect(sortedIds(stats, 'rank', 'asc')).toEqual(['う', 'あ', 'い']);
    expect(sortedIds(stats, 'rank', 'desc')).toEqual(['い', 'あ', 'う']);
    expect(sortedIds(stats, 'name', 'asc')).toEqual(['あ', 'い', 'う']);
    expect(sortedIds(stats, 'name', 'desc')).toEqual(['う', 'い', 'あ']);
  });

  test('受け取った配列は変えない', () => {
    const stats = [player('い'), player('あ')];
    sortStatistics(stats, { column: 'name', direction: 'asc' });
    expect(stats.map((s) => s.playerId)).toEqual(['い', 'あ']);
  });
});

describe('nextStatisticsSort', () => {
  test.each([
    ['name', 'asc'],
    ['rank', 'asc'],
    ['grade', 'asc'],
    ['matchesPlayed', 'desc'],
    ['wins', 'desc'],
    ['losses', 'desc'],
    ['unrecorded', 'desc'],
    ['winRate', 'desc'],
    ['attendanceDays', 'desc'],
    ['rests', 'desc'],
  ] as const)('%s に移ると，前の列の向きによらず %s から始まり，続けて押すと反転する', (column, first) => {
    const other = column === 'wins' ? 'losses' : 'wins';
    for (const direction of ['asc', 'desc'] as const) {
      expect(nextStatisticsSort({ column: other, direction }, column)).toEqual({ column, direction: first });
    }
    const second = first === 'asc' ? 'desc' : 'asc';
    expect(nextStatisticsSort({ column, direction: first }, column)).toEqual({ column, direction: second });
    expect(nextStatisticsSort({ column, direction: second }, column)).toEqual({ column, direction: first });
  });
});
