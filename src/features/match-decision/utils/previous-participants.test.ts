import { describe, expect, test } from 'vitest';

import { findPreviousParticipants, formatPreviousDate } from './previous-participants';

const TODAY = '2026-12-25';
const match = (date: string, player1_id: string, player2_id: string) => ({ date, player1_id, player2_id });
const rest = (date: string, player_id: string) => ({ date, player_id });

/** 前回の日付と，並び順によらない参加者 */
function find(...args: Parameters<typeof findPreviousParticipants>) {
  const previous = findPreviousParticipants(...args);
  return previous && { date: previous.date, playerIds: previous.playerIds.toSorted() };
}

// 仕様（SPEC_01 参加者の選択）: 前回は，対戦か休みの記録がある日のうち，画面の日付より前で最も新しい日
describe('findPreviousParticipants', () => {
  test('最も新しい日の対戦と休みの選手を，重複なしで返す（記録の並び順によらない）', () => {
    const history = [
      match('2026-12-11', 'old1', 'old2'),
      match('2026-12-18', 'a', 'b'),
      match('2026-12-18', 'c', 'a'),
      match('2026-12-04', 'old3', 'old4'),
    ];
    const rests = [rest('2026-12-18', 'd'), rest('2026-12-18', 'b'), rest('2026-12-11', 'old5')];
    const expected = { date: '2026-12-18', playerIds: ['a', 'b', 'c', 'd'] };

    expect(find(history, rests, TODAY)).toEqual(expected);
    expect(find(history.toReversed(), rests.toReversed(), TODAY)).toEqual(expected);
  });

  test('画面の日付と，それより後の記録は前回にしない', () => {
    const history = [match(TODAY, 'x', 'y'), match('2026-12-26', 'x', 'y'), match('2026-12-24', 'a', 'b')];
    const rests = [rest(TODAY, 'z'), rest('2027-01-01', 'z')];
    expect(find(history, rests, TODAY)).toEqual({ date: '2026-12-24', playerIds: ['a', 'b'] });
  });

  test('休みの記録だけの日も前回になる', () => {
    expect(find([match('2026-12-11', 'a', 'b')], [rest('2026-12-18', 'c')], TODAY)).toEqual({
      date: '2026-12-18',
      playerIds: ['c'],
    });
  });

  test('年をまたいでも最も新しい日を選ぶ', () => {
    const history = [match('2025-12-28', 'a', 'b'), match('2025-02-01', 'c', 'd')];
    expect(find(history, [], '2026-01-05')?.date).toBe('2025-12-28');
  });

  test('画面の日付が変わると前回も変わる', () => {
    const history = [match('2026-12-18', 'a', 'b'), match(TODAY, 'c', 'd')];
    expect(find(history, [], TODAY)).toEqual({ date: '2026-12-18', playerIds: ['a', 'b'] });
    expect(find(history, [], '2026-12-26')).toEqual({ date: TODAY, playerIds: ['c', 'd'] });
  });

  test.each([
    { label: '記録が無い', history: [], rests: [] },
    { label: '画面の日付以降の記録しか無い', history: [match(TODAY, 'a', 'b')], rests: [rest('2026-12-26', 'c')] },
  ])('$label なら null', ({ history, rests }) => {
    expect(findPreviousParticipants(history, rests, TODAY)).toBeNull();
  });
});

describe('formatPreviousDate', () => {
  test.each([
    ['2026-12-18', TODAY, '12/18'],
    ['2026-01-05', TODAY, '1/5'],
    ['2025-12-28', '2026-01-05', '2025/12/28'],
  ])('%s（画面の日付 %s）は %s', (date, today, expected) => {
    expect(formatPreviousDate(date, today)).toBe(expected);
  });
});
