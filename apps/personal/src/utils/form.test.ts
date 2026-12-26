import { describe, expect, test } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';
import type { MatchRecord, MatchResult } from '@personal/types/records';
import { toMatchRecord } from '@personal/utils/convert';
import { currentWinStreak, longestWinStreak, recentForm } from '@personal/utils/form';

/** 自分（player-1）の対戦の記録を作る（初期値は 2026-03-15 の未記録の個人戦） */
const record = (overrides: Partial<MatchRecord> = {}): MatchRecord => ({
  ...toMatchRecord(createMatch(), 'player-1', new Map()),
  ...overrides,
});

const RESULTS: Record<string, MatchResult> = { '○': 'win', '●': 'loss', '-': 'unrecorded' };

/** 「○●-」（勝ち・負け・未記録）を，新しい順の対戦にする（ID は m0 が最も新しい） */
const newestFirst = (marks: string) =>
  [...marks].map((mark, i) => record({ id: `m${i}`, result: RESULTS[mark] }));

const ids = (records: MatchRecord[]) => records.map((r) => r.id);

describe('recentForm（最近の 10 試合）', () => {
  test('新しい 10 試合を，古い順に返す', () => {
    expect(ids(recentForm(newestFirst('○●○●○●○●○●○●')))).toEqual([
      'm9',
      'm8',
      'm7',
      'm6',
      'm5',
      'm4',
      'm3',
      'm2',
      'm1',
      'm0',
    ]);
  });

  test('未記録は飛ばし，その分だけ前の試合まで含める', () => {
    expect(ids(recentForm(newestFirst('-○○○○○-○○○○○○')))).toEqual([
      'm11',
      'm10',
      'm9',
      'm8',
      'm7',
      'm5',
      'm4',
      'm3',
      'm2',
      'm1',
    ]);
  });

  test('10 試合に満たなければ，あるだけ返す', () => {
    expect(ids(recentForm(newestFirst('○-●')))).toEqual(['m2', 'm0']);
    expect(recentForm(newestFirst('--'))).toEqual([]);
  });
});

describe('currentWinStreak（今の連勝）', () => {
  test.each([
    ['', 0],
    ['--', 0],
    ['●○○', 0],
    ['○○●○', 2],
    ['○○○', 3],
    // 未記録は連勝に数えず，途切れさせもしない
    ['-○-○●', 2],
    ['-●○', 0],
  ])('新しい順に「%s」なら %i', (marks, expected) => {
    expect(currentWinStreak(newestFirst(marks))).toBe(expected);
  });

  test('10 試合を超えても数える', () => {
    expect(currentWinStreak(newestFirst('○'.repeat(12)))).toBe(12);
  });
});

describe('longestWinStreak（最長の連勝）', () => {
  test.each([
    ['', 0],
    ['●-●', 0],
    ['○●○○○●○○', 3],
    ['○●○○○', 3],
    ['●○-○●○', 2],
  ])('「%s」なら %i', (marks, expected) => {
    expect(longestWinStreak(newestFirst(marks))).toBe(expected);
  });
});
