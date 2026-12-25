// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { MAX_CARD_DIFF } from '@/constants/match';

import { INVALID_DATE_MESSAGE } from '@/lib/api/request-body';

import {
  DATE_REQUIRED_MESSAGE,
  INVALID_CARD_DIFF_MESSAGE,
  INVALID_MATCH_NO_MESSAGE,
  isValidCardDiff,
  parseMatchSlot,
} from './match-validation';

/**
 * 仕様（SPEC_01「対戦履歴の手入力追加」・結果編集）: 枚数差は未記録（null）か 0〜MAX_CARD_DIFF の整数．
 * 対戦の作成（POST /api/matches）と結果の保存（PUT /api/matches/results）で同じ範囲を使う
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

/**
 * 仕様: 1 試合の指定（date・matchNo）は，日付が未指定・文字列でなければ「日付は必須です」，
 * 形式違い・実在しない日付は「日付の形式が不正です」，試合番号が正の整数でなければ「試合番号が不正です」．
 * 日付を先に確かめる（休み・団体戦の作成の API で同じ基準）
 */
describe('parseMatchSlot', () => {
  test('実在する日付と正の整数の試合番号なら，その値を返す', () => {
    expect(parseMatchSlot({ date: '2026-04-01', matchNo: 3, other: 'x' })).toEqual({ date: '2026-04-01', matchNo: 3 });
  });

  test.each([
    ['未指定', undefined],
    ['空文字', ''],
    ['数値', 20260401],
    ['null', null],
  ])('日付が %s なら DATE_REQUIRED_MESSAGE', (_label, date) => {
    expect(parseMatchSlot({ date, matchNo: 1 })).toBe(DATE_REQUIRED_MESSAGE);
  });

  test.each([
    ['形式違い', '2026/04/01'],
    ['実在しない日付', '2026-02-31'],
  ])('日付が %s なら INVALID_DATE_MESSAGE', (_label, date) => {
    expect(parseMatchSlot({ date, matchNo: 1 })).toBe(INVALID_DATE_MESSAGE);
  });

  test.each([
    ['未指定', undefined],
    ['0', 0],
    ['負数', -1],
    ['非整数', 1.5],
    ['文字列', '1'],
  ])('試合番号が %s なら INVALID_MATCH_NO_MESSAGE', (_label, matchNo) => {
    expect(parseMatchSlot({ date: '2026-04-01', matchNo })).toBe(INVALID_MATCH_NO_MESSAGE);
  });

  test('日付と試合番号の両方が不正なら日付のメッセージを返す', () => {
    expect(parseMatchSlot({ date: '', matchNo: 0 })).toBe(DATE_REQUIRED_MESSAGE);
  });
});
