import { describe, expect, test } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';
import type { MatchRecord, RestRecord } from '@personal/types/records';
import { toMatchRecord } from '@personal/utils/convert';
import { groupByDay } from '@personal/utils/practice-days';

/** 自分（player-1）の対戦の記録を作る（初期値は 2026-03-15 の未記録の個人戦） */
const record = (overrides: Partial<MatchRecord> = {}): MatchRecord => ({
  ...toMatchRecord(createMatch(), 'player-1', new Map()),
  ...overrides,
});

const rest = (overrides: Partial<RestRecord> = {}): RestRecord => ({
  id: 'rest',
  clubId: 'club-1',
  date: '2026-03-15',
  matchNo: 1,
  ...overrides,
});

describe('groupByDay（練習日数）', () => {
  test('記録が無ければ 0 日', () => {
    expect(groupByDay([], [])).toEqual([]);
  });

  test('休みだけの日も練習した日に数え，新しい日を先に並べる', () => {
    const days = groupByDay(
      [record({ date: '2026-03-31' })],
      [rest({ date: '2026-04-01' }), rest({ date: '2026-03-01' })],
    );
    expect(days.map((d) => [d.date, d.matches.length, d.rests.length])).toEqual([
      ['2026-04-01', 0, 1],
      ['2026-03-31', 1, 0],
      ['2026-03-01', 0, 1],
    ]);
  });

  test('同じ日の 2 つの会の対戦と休みは，1 日にまとめる', () => {
    const days = groupByDay(
      [record({ id: 'a', clubId: 'club-1' }), record({ id: 'b', clubId: 'club-2' })],
      [rest({ clubId: 'club-2' })],
    );
    expect(days).toHaveLength(1);
    expect(days[0].matches.map((m) => m.id)).toEqual(['a', 'b']);
    expect(days[0].rests).toHaveLength(1);
  });

  test('未記録の対戦だけの日も数える', () => {
    expect(groupByDay([record({ result: 'unrecorded' })], [])).toHaveLength(1);
  });
});
