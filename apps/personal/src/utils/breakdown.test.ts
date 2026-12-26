import { describe, expect, test } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';
import type { MatchRecord } from '@personal/types/records';
import {
  rankRelation,
  summarizeByMatchNo,
  summarizeByMyRank,
  summarizeByRankRelation,
  summarizeByTeamMatch,
} from '@personal/utils/breakdown';
import { toMatchRecord } from '@personal/utils/convert';
import type { GroupSummary } from '@personal/utils/summary';

/** 自分（player-1）の対戦の記録を作る（初期値は 2026-03-15 の未記録の個人戦） */
const record = (overrides: Partial<MatchRecord> = {}): MatchRecord => ({
  ...toMatchRecord(createMatch(), 'player-1', new Map()),
  ...overrides,
});

/** [項目, 対戦数, 勝ち数] の並びにする */
const digest = <K>(groups: GroupSummary<K>[]) =>
  groups.map(({ key, summary }) => [key, summary.matches, summary.wins]);

describe('rankRelation', () => {
  test.each([
    ['C', 'B', 'higher'],
    ['C', 'C', 'same'],
    ['C', 'D', 'lower'],
    ['F', 'A', 'higher'],
    ['A', 'F', 'lower'],
    ['', 'A', null],
    ['A', '', null],
  ])('自分が「%s」級で相手が「%s」級なら %s', (myRank, opponentRank, expected) => {
    expect(rankRelation(record({ myRank, opponentRank }))).toBe(expected);
  });
});

describe('summarizeByRankRelation', () => {
  test('上・同じ・下の順に並べ，対戦の無い区分と級の分からない対戦は出さない', () => {
    const records = [
      record({ myRank: 'C', opponentRank: 'E', result: 'win' }),
      record({ myRank: 'C', opponentRank: '', result: 'win' }),
      record({ myRank: 'C', opponentRank: 'A', result: 'loss' }),
    ];
    expect(digest(summarizeByRankRelation(records))).toEqual([
      ['higher', 1, 0],
      ['lower', 1, 1],
    ]);
  });

  test('自分の級が上がったら，同じ B 級の相手でも対戦した時点の級で分ける', () => {
    const records = [
      record({ myRank: 'B', opponentRank: 'B', result: 'win' }),
      record({ myRank: 'C', opponentRank: 'B', result: 'loss' }),
    ];
    expect(digest(summarizeByRankRelation(records))).toEqual([
      ['higher', 1, 0],
      ['same', 1, 1],
    ]);
  });
});

describe('summarizeByMyRank', () => {
  test('対戦した時点の自分の級で分け，級の高い順に並べる（分からない級は最後）', () => {
    const records = ['', 'D', 'B', 'D', 'C'].map((myRank) => record({ myRank, result: 'win' }));
    expect(digest(summarizeByMyRank(records))).toEqual([
      ['B', 1, 1],
      ['C', 1, 1],
      ['D', 2, 2],
      ['', 1, 1],
    ]);
  });
});

describe('summarizeByMatchNo', () => {
  test('試合番号の順に並べる（10 試合目が 2 試合目より前に来ない）', () => {
    const records = [10, 2, 1, 2].map((matchNo) => record({ matchNo, result: 'loss' }));
    expect(digest(summarizeByMatchNo(records))).toEqual([
      [1, 1, 0],
      [2, 2, 0],
      [10, 1, 0],
    ]);
  });
});

describe('summarizeByTeamMatch', () => {
  test('個人戦，団体戦の順に分ける', () => {
    const records = [
      record({ teamMatchLabel: '紅 vs 白', result: 'win' }),
      record({ result: 'loss' }),
      record({ teamMatchLabel: '青 vs 黄', result: 'unrecorded' }),
    ];
    expect(digest(summarizeByTeamMatch(records))).toEqual([
      [false, 1, 0],
      [true, 2, 1],
    ]);
  });
});
