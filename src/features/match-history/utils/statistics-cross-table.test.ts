import { describe, expect, test } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';
import { createPlayer } from '@/test-utils/fixtures/player';
import { calculateStatistics } from '@/utils/statistics-calculator';

import { buildCrossTable, describeCrossTableCell } from './statistics-cross-table';

const PLAYERS = ['a', 'b', 'c', 'd'].map((id) => createPlayer({ id, name: id }));
const played = (player1_id: string, player2_id: string, winner_id: string | null) =>
  createMatch({ player1_id, player2_id, winner_id });

/** a-b: a の 2 勝 1 敗と未記録 1，a-c: 未記録 2 だけ，b-d: d の 1 勝，c-d: 未記録 1 */
const MATCHES = [
  played('a', 'b', 'a'),
  played('b', 'a', 'a'),
  played('a', 'b', 'b'),
  played('b', 'a', null),
  played('a', 'c', null),
  played('c', 'a', null),
  played('b', 'd', 'd'),
  played('c', 'd', null),
];

/** 指定した選手だけを，指定した順に並べた対戦表 */
function tableOf(...ids: string[]) {
  const stats = calculateStatistics(MATCHES, PLAYERS);
  return buildCrossTable(ids.map((id) => stats.find((s) => s.playerId === id)!));
}

/** 仕様: 行と列に同じ順で選手を並べ，マスは行の選手から見た勝敗 */
describe('buildCrossTable', () => {
  test('行の選手から見た勝敗・未記録を出し，当たっていない組は null，自分自身は self', () => {
    const { rows } = tableOf('a', 'b', 'c', 'd');
    expect(rows.map((r) => r.player.playerId)).toEqual(['a', 'b', 'c', 'd']);
    expect(rows.map((r) => r.cells)).toEqual([
      ['self', { wins: 2, losses: 1, unrecorded: 1 }, { wins: 0, losses: 0, unrecorded: 2 }, null],
      [{ wins: 1, losses: 2, unrecorded: 1 }, 'self', null, { wins: 0, losses: 1, unrecorded: 0 }],
      [{ wins: 0, losses: 0, unrecorded: 2 }, null, 'self', { wins: 0, losses: 0, unrecorded: 1 }],
      [null, { wins: 1, losses: 0, unrecorded: 0 }, { wins: 0, losses: 0, unrecorded: 1 }, 'self'],
    ]);
  });

  test('受け取った順を変えると，行と列の両方が同じ順に変わる', () => {
    const { rows } = tableOf('d', 'b', 'a');
    expect(rows.map((r) => r.player.playerId)).toEqual(['d', 'b', 'a']);
    expect(rows.map((r) => r.cells.indexOf('self'))).toEqual([0, 1, 2]);
    expect(rows[2].cells).toEqual([null, { wins: 2, losses: 1, unrecorded: 1 }, 'self']);
  });

  test('hiddenMatches は，表に出ている選手と出ていない選手の対戦だけを，未記録を含めて数える', () => {
    expect(tableOf('a', 'b', 'c', 'd').hiddenMatches).toBe(0);
    // d が外れる: b-d 1 回，c-d 1 回
    expect(tableOf('a', 'b', 'c').hiddenMatches).toBe(2);
    // c・d が外れる: a-c 2 回，b-d 1 回（c-d はどちらも表に出ていないので数えない）
    expect(tableOf('a', 'b').hiddenMatches).toBe(3);
  });

  test('選手がいなければ空', () => {
    expect(buildCrossTable([])).toEqual({ rows: [], hiddenMatches: 0 });
  });
});

describe('describeCrossTableCell', () => {
  test('回数と勝敗を出す', () => {
    expect(describeCrossTableCell('山田', '佐藤', { wins: 2, losses: 1, unrecorded: 0 })).toBe(
      '山田 対 佐藤: 3 回（2 勝 1 敗）',
    );
  });

  test('回数は未記録を含む', () => {
    const text = describeCrossTableCell('山田', '佐藤', { wins: 2, losses: 1, unrecorded: 2 });
    expect(text).toMatch(/^山田 対 佐藤: 5 回（2 勝 1 敗.*未記録 ?2.*）$/);
  });

  test('当たっていなければ「対戦なし」', () => {
    expect(describeCrossTableCell('山田', '佐藤', null)).toBe('山田 対 佐藤: 対戦なし');
  });
});
