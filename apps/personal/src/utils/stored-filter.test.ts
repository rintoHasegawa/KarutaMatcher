import { describe, expect, test } from 'vitest';

import {
  DEFAULT_FILTER,
  parseStoredFilter,
  serializeFilter,
  type RecordsFilter,
} from '@personal/utils/stored-filter';

const owner = {
  userId: 'user-1',
  clubs: [{ id: 'club-1', name: '東京会', playerName: '自分' }],
};

const filter: RecordsFilter = {
  clubId: 'club-1',
  period: 'custom',
  customRange: { from: '2028-02-29', to: null },
};

/** 正しい保存値の一部だけを差し替えた文字列 */
const storedWith = (overrides: Record<string, unknown>) =>
  JSON.stringify({ userId: 'user-1', ...filter, ...overrides });

test('初期値は，すべての会・全期間', () => {
  expect(DEFAULT_FILTER).toEqual({
    clubId: 'all',
    period: 'all',
    customRange: { from: null, to: null },
  });
});

describe('parseStoredFilter', () => {
  test('本人が保存した絞り込みを，そのまま読み戻す', () => {
    expect(parseStoredFilter(serializeFilter(filter, 'user-1'), owner)).toEqual(filter);
  });

  test('すべての会の合算も読み戻す', () => {
    const all: RecordsFilter = { ...filter, clubId: 'all', period: 'last-fiscal-year' };
    expect(parseStoredFilter(serializeFilter(all, 'user-1'), owner)).toEqual(all);
  });

  test.each<[string, string | null]>([
    ['保存が無い', null],
    ['別の人のもの', serializeFilter(filter, 'user-2')],
    ['持ち主が無い', storedWith({ userId: undefined })],
    ['今の所属に無い会', storedWith({ clubId: 'club-9' })],
    ['空文字', ''],
    ['JSON でない', '{broken'],
    ['null', 'null'],
    ['数値', '1'],
    ['配列', '[]'],
    ['知らない期間', storedWith({ period: 'next-month' })],
    ['期間が無い', storedWith({ period: undefined })],
    ['期間の指定が無い', storedWith({ customRange: undefined })],
    ['期間の指定が null', storedWith({ customRange: null })],
    ['日付が片方欠けている', storedWith({ customRange: { from: null } })],
    ['実在しない日付', storedWith({ customRange: { from: '2026-02-29', to: null } })],
    ['実在しない月', storedWith({ customRange: { from: null, to: '2026-13-01' } })],
    ['日付の書式が違う', storedWith({ customRange: { from: '2026/01/01', to: null } })],
    ['日付が文字列でない', storedWith({ customRange: { from: 20260101, to: null } })],
  ])('%s なら初期値に戻す', (_, stored) => {
    expect(parseStoredFilter(stored, owner)).toEqual(DEFAULT_FILTER);
  });
});
