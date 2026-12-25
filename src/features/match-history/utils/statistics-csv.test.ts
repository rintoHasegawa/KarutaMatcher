import { describe, expect, test } from 'vitest';

import { createPlayerStatistics } from '@/test-utils/fixtures/statistics';
import type { PlayerStatistics } from '@/types/statistics';

import { buildStatisticsCsv, statisticsCsvFileName } from './statistics-csv';

/** BOM と見出しを確かめ，データの行を返す */
function dataLines(statistics: PlayerStatistics[]): string[] {
  const lines = buildStatisticsCsv(statistics).split('\r\n');
  expect(lines[0]).toBe('\uFEFF選手名,級,区分,対戦数,勝,負,未記録,勝率(%)');
  expect(lines.at(-1)).toBe('');
  return lines.slice(1, -1);
}

describe('buildStatisticsCsv', () => {
  test('決まった列の順に，受け取った順のまま出す', () => {
    const b = createPlayerStatistics({
      playerName: 'イト', rank: 'B', gradeLabel: '一年', matchesPlayed: 5, wins: 2, losses: 1, unrecorded: 2, winRate: 66.7,
    });
    const a = createPlayerStatistics({
      playerName: 'アカ', rank: 'A', gradeLabel: '二年', matchesPlayed: 1, wins: 1, losses: 0, unrecorded: 0, winRate: 100,
    });
    expect(dataLines([b, a])).toEqual(['イト,B,一年,5,2,1,2,66.7', 'アカ,A,二年,1,1,0,0,100']);
  });

  test('勝率の無い選手の勝率と，区分の無い選手の区分は空欄．全敗の勝率は 0', () => {
    const noRecord = createPlayerStatistics({ playerName: 'アカ', matchesPlayed: 2, unrecorded: 2 });
    const allLost = createPlayerStatistics({ playerName: 'イト', matchesPlayed: 2, losses: 2 });
    expect(dataLines([noRecord, allLost])).toEqual(['アカ,C,,2,0,0,2,', 'イト,C,,2,0,2,0,0']);
  });

  test('削除済みの選手は画面と同じ「(削除済み)」を付ける', () => {
    expect(dataLines([createPlayerStatistics({ playerName: 'アカ', isDeleted: true })])[0]).toMatch(/^アカ\(削除済み\),/);
  });

  test('選手名・区分の数式と区切り文字を無害化する', () => {
    const stat = createPlayerStatistics({ playerName: '=1+1', gradeLabel: '-一,二"' });
    expect(dataLines([stat])).toEqual([`'=1+1,C,"'-一,二""",0,0,0,0,`]);
  });
});

describe('statisticsCsvFileName', () => {
  test.each([
    ['2026-12-01', '2026-12-31', '統計_2026年12月.csv'],
    ['', '', '統計_全期間.csv'],
    ['2026-12-01', '2026-12-15', '統計_2026-12-01〜2026-12-15.csv'],
    ['2026-12-01', '', '統計_2026-12-01以降.csv'],
  ])('「%s」〜「%s」は %s', (dateFrom, dateTo, expected) => {
    expect(statisticsCsvFileName({ dateFrom, dateTo })).toBe(expected);
  });
});
