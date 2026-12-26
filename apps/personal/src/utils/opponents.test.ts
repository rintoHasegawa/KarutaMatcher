import { describe, expect, test } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';
import type { MatchRecord, Opponent } from '@personal/types/records';
import { toMatchRecord } from '@personal/utils/convert';
import {
  pickHighlights,
  searchOpponents,
  sortOpponents,
  summarizeOpponents,
  type OpponentSort,
} from '@personal/utils/opponents';

/** 自分（player-1）の対戦の記録を作る（初期値は 2026-03-15 の未記録の個人戦） */
const record = (overrides: Partial<MatchRecord> = {}): MatchRecord => ({
  ...toMatchRecord(createMatch(), 'player-1', new Map()),
  ...overrides,
});

const opponent = (id: string, overrides: Partial<Opponent> = {}): Opponent => ({
  id,
  clubId: 'club-1',
  name: id,
  kana: '',
  deleted: false,
  ...overrides,
});

/** 相手 1 人との wins 勝 losses 敗・未記録 unrecorded の対戦を作る */
const versus = (
  opponentId: string,
  [wins, losses, unrecorded = 0]: [number, number, number?],
  date = '2026-03-15',
): MatchRecord[] => [
  ...Array.from({ length: wins }, () => record({ opponentId, date, result: 'win' })),
  ...Array.from({ length: losses }, () => record({ opponentId, date, result: 'loss' })),
  ...Array.from({ length: unrecorded }, () => record({ opponentId, date, result: 'unrecorded' })),
];

const highlightIds = (records: MatchRecord[]) => {
  const { mostPlayed, strongest, toughest } = pickHighlights(summarizeOpponents(records, []));
  return [mostPlayed, strongest, toughest].map((item) => item?.opponent.id ?? null);
};

describe('summarizeOpponents', () => {
  test('相手ごとにまとめ，対戦の多い順に並べて最後に対戦した日を付ける', () => {
    const records = [
      ...versus('x', [1, 0], '2026-04-01'),
      ...versus('y', [1, 1, 1], '2026-03-31'),
      ...versus('x', [0, 1], '2026-01-01'),
    ];
    const items = summarizeOpponents(records, [opponent('x'), opponent('y')]);
    expect(items.map((i) => [i.opponent.id, i.summary.matches, i.lastDate])).toEqual([
      ['y', 3, '2026-03-31'],
      ['x', 2, '2026-04-01'],
    ]);
    expect(items[0].summary).toMatchObject({ wins: 1, losses: 1, unrecorded: 1, winRate: 50 });
  });

  test('会が違えば，同じ名前の人でも別の相手として数える', () => {
    const records = [
      record({ opponentId: 'x1', clubId: 'club-1', result: 'win' }),
      record({ opponentId: 'x2', clubId: 'club-2', result: 'loss' }),
    ];
    const items = summarizeOpponents(records, [
      opponent('x1', { name: '山田太郎', clubId: 'club-1' }),
      opponent('x2', { name: '山田太郎', clubId: 'club-2' }),
    ]);
    expect(items.map((i) => [i.opponent.clubId, i.summary.matches])).toEqual([
      ['club-1', 1],
      ['club-2', 1],
    ]);
  });

  test('削除済みの相手も，印を残して出す', () => {
    const items = summarizeOpponents(versus('x', [1, 0]), [opponent('x', { deleted: true })]);
    expect(items[0].opponent.deleted).toBe(true);
  });

  test('相手の情報が無ければ「不明」として，対戦は落とさない', () => {
    const items = summarizeOpponents(versus('x', [1, 0]), []);
    expect(items[0].opponent).toMatchObject({ id: 'x', name: '不明' });
    expect(items[0].summary.matches).toBe(1);
  });
});

describe('sortOpponents', () => {
  const items = summarizeOpponents(
    [
      ...versus('strong', [3, 1], '2026-04-04'),
      ...versus('zero', [0, 2], '2026-04-03'),
      ...versus('none', [0, 0, 5], '2026-04-02'),
      ...versus('half', [3, 3], '2026-04-01'),
    ],
    [
      opponent('strong', { kana: 'わだ' }),
      opponent('zero', { kana: 'あべ' }),
      opponent('none', { kana: 'さとう' }),
      opponent('half', { kana: 'かとう' }),
    ],
  );

  test.each<[OpponentSort, string[]]>([
    ['matches', ['half', 'none', 'strong', 'zero']],
    ['recent', ['strong', 'zero', 'none', 'half']],
    // 勝敗の記録が無い相手は，全敗（0%）と区別してどちらの向きでも最後
    ['win-rate-desc', ['strong', 'half', 'zero', 'none']],
    ['win-rate-asc', ['zero', 'half', 'strong', 'none']],
    ['name', ['zero', 'half', 'none', 'strong']],
  ])('%s', (sort, expected) => {
    expect(sortOpponents(items, sort).map((i) => i.opponent.id)).toEqual(expected);
  });

  test('元の並びは変えない', () => {
    const before = [...items];
    sortOpponents(items, 'name');
    expect(items).toEqual(before);
  });
});

describe('searchOpponents', () => {
  const items = summarizeOpponents(
    [...versus('x', [1, 0]), ...versus('y', [1, 0])],
    [
      opponent('x', { name: '佐藤花子', kana: 'さとうはなこ' }),
      opponent('y', { name: '山田太郎', kana: 'やまだたろう' }),
    ],
  );

  test.each([
    ['名前', '佐藤', ['x']],
    ['よみ', 'やまだ', ['y']],
    ['カタカナ', 'ヤマダ', ['y']],
    ['ローマ字', 'yamada', ['y']],
    ['前後の空白は無視', ' 佐藤 ', ['x']],
    ['空欄はすべて', '', ['x', 'y']],
    ['空白だけもすべて', '  ', ['x', 'y']],
    ['該当なし', '鈴木', []],
  ])('%s', (_, keyword, expected) => {
    expect(searchOpponents(items, keyword).map((i) => i.opponent.id)).toEqual(expected);
  });
});

describe('pickHighlights（よく当たる・得意・苦手）', () => {
  test('相手がいなければすべて null', () => {
    expect(highlightIds([])).toEqual([null, null, null]);
  });

  test('勝敗が 4 試合では選ばず，5 試合から選ぶ', () => {
    expect(highlightIds([...versus('w', [4, 0]), ...versus('l', [0, 4])]).slice(1)).toEqual([
      null,
      null,
    ]);
    expect(highlightIds([...versus('w', [5, 0]), ...versus('l', [0, 5])]).slice(1)).toEqual([
      'w',
      'l',
    ]);
  });

  test('未記録は 5 試合に数えない', () => {
    expect(highlightIds([...versus('w', [4, 0, 3]), ...versus('l', [0, 4, 3])]).slice(1)).toEqual([
      null,
      null,
    ]);
  });

  test('勝率がちょうど 50% の相手は，得意にも苦手にもしない', () => {
    expect(highlightIds(versus('even', [5, 5]))).toEqual(['even', null, null]);
  });

  test('50% をわずかに上回る・下回る相手は選ぶ', () => {
    expect(highlightIds(versus('w', [3, 2])).slice(1)).toEqual(['w', null]);
    expect(highlightIds(versus('l', [2, 3])).slice(1)).toEqual([null, 'l']);
  });

  test('勝率が最も高い・低い相手を選び，同じ勝率なら対戦の多い相手を選ぶ', () => {
    const records = [
      ...versus('w80', [4, 1]),
      ...versus('w80-more', [8, 2]),
      ...versus('w60', [9, 6]),
      ...versus('l20', [1, 4]),
      ...versus('l20-more', [2, 8]),
      ...versus('l40', [4, 6]),
    ];
    expect(highlightIds(records)).toEqual(['w60', 'w80-more', 'l20-more']);
  });
});
