import { describe, expect, test } from 'vitest';

import { createPlayerStatistics } from '@/test-utils/fixtures/statistics';
import type { PlayerStatistics } from '@/types/statistics';

import {
  buildCrossTableCsv,
  buildStatisticsCsv,
  crossTableCsvFileName,
  statisticsCsvFileName,
} from './statistics-csv';

/** BOM と見出しを確かめ，データの行を返す */
function dataLines(statistics: PlayerStatistics[]): string[] {
  const lines = buildStatisticsCsv(statistics).split('\r\n');
  expect(lines[0]).toBe('\uFEFF選手名,級,区分,対戦数,勝,負,未記録,勝率(%),参加日数,休み');
  expect(lines.at(-1)).toBe('');
  return lines.slice(1, -1);
}

describe('buildStatisticsCsv', () => {
  test('決まった列の順に，受け取った順のまま出す', () => {
    const b = createPlayerStatistics({
      playerName: 'イト', rank: 'B', gradeLabel: '一年', matchesPlayed: 5, wins: 2, losses: 1, unrecorded: 2, winRate: 66.7, attendanceDays: 3, rests: 4,
    });
    const a = createPlayerStatistics({
      playerName: 'アカ', rank: 'A', gradeLabel: '二年', matchesPlayed: 1, wins: 1, losses: 0, unrecorded: 0, winRate: 100, attendanceDays: 1, rests: 0,
    });
    expect(dataLines([b, a])).toEqual(['イト,B,一年,5,2,1,2,66.7,3,4', 'アカ,A,二年,1,1,0,0,100,1,0']);
  });

  test('勝率の無い選手の勝率と，区分の無い選手の区分は空欄．全敗の勝率は 0', () => {
    const noRecord = createPlayerStatistics({ playerName: 'アカ', matchesPlayed: 2, unrecorded: 2, attendanceDays: 1 });
    const allLost = createPlayerStatistics({ playerName: 'イト', matchesPlayed: 2, losses: 2, attendanceDays: 2 });
    expect(dataLines([noRecord, allLost])).toEqual(['アカ,C,,2,0,0,2,,1,0', 'イト,C,,2,0,2,0,0,2,0']);
  });

  test('休みだけの選手は，対戦数 0・勝率は空欄で，参加日数と休みを出す', () => {
    const restOnly = createPlayerStatistics({ playerName: 'アカ', attendanceDays: 2, rests: 3 });
    expect(dataLines([restOnly])).toEqual(['アカ,C,,0,0,0,0,,2,3']);
  });

  test('削除済みの選手は画面と同じ「(削除済み)」を付ける', () => {
    expect(dataLines([createPlayerStatistics({ playerName: 'アカ', isDeleted: true })])[0]).toMatch(/^アカ\(削除済み\),/);
  });

  test('選手名・区分の数式と区切り文字を無害化する', () => {
    const stat = createPlayerStatistics({ playerName: '=1+1', gradeLabel: '-一,二"' });
    expect(dataLines([stat])).toEqual([`'=1+1,C,"'-一,二""",0,0,0,0,,0,0`]);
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

/** 仕様: 1 列目が選手名，以降の列が相手．当たっていない組は空欄，自分自身は「―」 */
describe('buildCrossTableCsv', () => {
  const versus = (opponentId: string, wins: number, losses: number) => ({
    opponentId, opponentName: opponentId, opponentDeleted: false, matches: wins + losses, wins, losses,
  });

  test('受け取った順のまま，行の選手から見た勝敗を出す', () => {
    const csv = buildCrossTableCsv([
      createPlayerStatistics({
        playerId: 'i', playerName: 'イト', headToHead: [versus('a', 1, 2)], unrecordedOpponents: [{ opponentId: 'a', matches: 1 }],
      }),
      createPlayerStatistics({
        playerId: 'a', playerName: 'アカ', headToHead: [versus('i', 2, 1), versus('u', 2, 1)],
        unrecordedOpponents: [{ opponentId: 'i', matches: 1 }],
      }),
      createPlayerStatistics({ playerId: 'u', playerName: 'ウエ', isDeleted: true, headToHead: [versus('a', 1, 2)] }),
    ]);
    expect(csv).toBe(
      [
        '\uFEFF選手名,イト,アカ,ウエ(削除済み)',
        'イト,―,1勝2敗(未記録1),',
        'アカ,2勝1敗(未記録1),―,2勝1敗',
        'ウエ(削除済み),,1勝2敗,―',
        '',
      ].join('\r\n'),
    );
  });

  test('数式になる名前は，見出しの行でも 1 列目でも無害化する', () => {
    const csv = buildCrossTableCsv([
      createPlayerStatistics({ playerId: 'a', playerName: '=1+1' }),
      createPlayerStatistics({ playerId: 'b', playerName: '-一,二"' }),
    ]);
    expect(csv).toBe(`\uFEFF選手名,'=1+1,"'-一,二"""\r\n'=1+1,―,\r\n"'-一,二""",,―\r\n`);
  });
});

describe('crossTableCsvFileName', () => {
  test.each([
    ['2026-12-01', '2026-12-31', '対戦表_2026年12月.csv'],
    ['', '', '対戦表_全期間.csv'],
    ['2026-12-01', '2026-12-15', '対戦表_2026-12-01〜2026-12-15.csv'],
  ])('「%s」〜「%s」は %s', (dateFrom, dateTo, expected) => {
    expect(crossTableCsvFileName({ dateFrom, dateTo })).toBe(expected);
  });
});
