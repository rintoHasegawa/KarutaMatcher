import { describe, expect, test } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';
import { createPlayer } from '@/test-utils/fixtures/player';

import { buildMatchHistoryCsv, matchHistoryCsvFileName } from './match-history-csv';
import type { MatchWithPlayers, TeamMatchMap } from './types';

const HEADER = '日付,試合番号,選手1,選手1の級,選手2,選手2の級,勝者,枚数差,団体戦,備考';
const AKA = createPlayer({ id: 'p1', name: 'アカ', rank: 'A' });
const ITO = createPlayer({ id: 'p2', name: 'イト', rank: 'A' });
const NO_TEAMS: TeamMatchMap = new Map();

function match(overrides: Partial<MatchWithPlayers> = {}): MatchWithPlayers {
  return {
    ...createMatch({ date: '2026-12-05', player1_id: 'p1', player2_id: 'p2', player1_rank: 'C', player2_rank: 'D' }),
    player1: AKA,
    player2: ITO,
    ...overrides,
  };
}

/** BOM と見出しを確かめ，データの行を返す */
function dataLines(matches: MatchWithPlayers[], teams: TeamMatchMap = NO_TEAMS): string[] {
  const lines = buildMatchHistoryCsv(matches, teams).split('\r\n');
  expect(lines[0]).toBe(`\uFEFF${HEADER}`);
  expect(lines.at(-1)).toBe('');
  return lines.slice(1, -1);
}

describe('buildMatchHistoryCsv', () => {
  test('決まった列の順に出し，級は選手の今の級ではなく対戦時点のものを使う', () => {
    const teams: TeamMatchMap = new Map([
      ['t1', { id: 't1', date: '2026-12-05', team1_name: '東京', team2_name: '大阪', created_at: '' }],
    ]);
    const row = match({ match_no: 3, winner_id: 'p2', card_diff: 7, team_match_id: 't1', note: '接戦' });
    expect(dataLines([row], teams)).toEqual(['2026-12-05,3,アカ,C,イト,D,イト,7,東京 vs 大阪,接戦']);
  });

  test('未記録の勝者・枚数差・団体戦・備考は空欄', () => {
    expect(dataLines([match()])).toEqual(['2026-12-05,1,アカ,C,イト,D,,,,']);
  });

  test('枚数差 0 は空欄にしない', () => {
    expect(dataLines([match({ winner_id: 'p1', card_diff: 0 })])).toEqual(['2026-12-05,1,アカ,C,イト,D,アカ,0,,']);
  });

  test('削除済みの選手は画面と同じ「(削除済み)」，見つからない選手は「不明」と書く（勝者の列も同じ）', () => {
    const deleted = createPlayer({ id: 'p1', name: 'アカ', deleted_at: '2026-12-10T00:00:00Z' });
    expect(
      dataLines([
        match({ player1: deleted, winner_id: 'p1' }),
        match({ match_no: 2, player2: null, winner_id: 'p2' }),
      ]),
    ).toEqual(['2026-12-05,1,アカ(削除済み),C,イト,D,アカ(削除済み),,,', '2026-12-05,2,アカ,C,不明,D,不明,,,']);
  });

  test('日付・試合番号（数の大小）の昇順に並べ，受け取った配列は変えない', () => {
    const input = [
      match({ date: '2027-01-01', match_no: 1 }),
      match({ match_no: 10 }),
      match({ match_no: 2 }),
      match({ date: '2026-11-30', match_no: 5 }),
    ];
    const before = [...input];
    expect(dataLines(input).map((line) => line.split(',').slice(0, 2).join('#'))).toEqual([
      '2026-11-30#5',
      '2026-12-05#2',
      '2026-12-05#10',
      '2027-01-01#1',
    ]);
    expect(input).toEqual(before);
  });

  test('選手名・団体戦・備考の数式と区切り文字を無害化する', () => {
    const teams: TeamMatchMap = new Map([
      ['t1', { id: 't1', date: '2026-12-05', team1_name: '=A', team2_name: 'B,C', created_at: '' }],
    ]);
    const row = match({
      player1: createPlayer({ id: 'p1', name: '@アカ' }),
      winner_id: 'p1',
      team_match_id: 't1',
      note: '-1 枚,"誤審"\n再試合',
    });
    expect(dataLines([row], teams)).toEqual([
      '2026-12-05,1,\'@アカ,C,イト,D,\'@アカ,,"\'=A vs B,C","\'-1 枚,""誤審""\n再試合"',
    ]);
  });
});

describe('matchHistoryCsvFileName', () => {
  test.each([
    ['2026-12-01', '2026-12-31', '対戦履歴_2026年12月.csv'],
    ['', '', '対戦履歴_全期間.csv'],
    ['2026-12-01', '2026-12-15', '対戦履歴_2026-12-01〜2026-12-15.csv'],
  ])('%s〜%s は %s', (dateFrom, dateTo, expected) => {
    expect(matchHistoryCsvFileName({ dateFrom, dateTo })).toBe(expected);
  });
});
