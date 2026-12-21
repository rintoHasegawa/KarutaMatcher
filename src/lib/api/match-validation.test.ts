import { describe, expect, test } from 'vitest';

import { MAX_CARD_DIFF } from '@/constants/match';

import { INVALID_CARD_DIFF_MESSAGE, isValidCardDiff } from './match-validation';

/**
 * 仕様（SPEC_01「対戦履歴の手入力追加」・結果編集）: 枚数差は未記録（null）か 0〜MAX_CARD_DIFF の整数．
 * 対戦の作成（POST /api/matches）と結果の更新（PUT /api/matches/[id]）で同じ範囲を使う
 */
describe('isValidCardDiff', () => {
  test.each([
    ['未記録（null）', null],
    ['下限 0', 0],
    ['中間の整数', 25],
    ['上限 MAX_CARD_DIFF', MAX_CARD_DIFF],
  ])('%s は有効', (_label, value) => {
    expect(isValidCardDiff(value)).toBe(true);
  });

  test.each([
    ['undefined', undefined],
    ['負数', -1],
    ['上限 + 1', MAX_CARD_DIFF + 1],
    ['小数', 1.5],
    ['数字の文字列', '5'],
    ['空文字', ''],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['真偽値', true],
    ['オブジェクト', {}],
  ])('%s は無効', (_label, value) => {
    expect(isValidCardDiff(value)).toBe(false);
  });
});

describe('INVALID_CARD_DIFF_MESSAGE', () => {
  test('画面の入力検証と同じ文言で，上限に MAX_CARD_DIFF を使う', () => {
    expect(INVALID_CARD_DIFF_MESSAGE).toBe(`枚数差は0〜${MAX_CARD_DIFF}の整数で入力してください`);
  });
});
