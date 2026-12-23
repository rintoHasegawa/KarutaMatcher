// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { GUEST_ORG_NAME_MAX_LENGTH } from '@/constants/player';
import { RANKS } from '@/constants/rank';

import {
  GUEST_ORG_NAME_TOO_LONG_MESSAGE,
  INVALID_GUEST_MESSAGE,
  INVALID_GUEST_ORG_NAME_MESSAGE,
  isRank,
  parseGuestOrgName,
} from './player-validation';

/**
 * 期待: 未指定・null は null．文字列でなければエラー．trim 後に上限（6 文字）を超えればエラー．
 * それ以外は trim した値（空なら null）
 */
describe('parseGuestOrgName', () => {
  test.each([
    ['未指定', undefined],
    ['null', null],
    ['空文字', ''],
    ['空白だけ', '   '],
  ])('%s は null', (_label, value) => {
    expect(parseGuestOrgName(value)).toEqual({ value: null });
  });

  test('前後の空白を除いた値を返す', () => {
    expect(parseGuestOrgName('  他会  ')).toEqual({ value: '他会' });
  });

  test('上限ちょうど（6 文字）は通る', () => {
    const name = 'あ'.repeat(GUEST_ORG_NAME_MAX_LENGTH);
    expect(parseGuestOrgName(name)).toEqual({ value: name });
  });

  test('前後の空白を除けば上限以内なら通る', () => {
    const name = 'あ'.repeat(GUEST_ORG_NAME_MAX_LENGTH);
    expect(parseGuestOrgName(`   ${name}   `)).toEqual({ value: name });
  });

  test('上限を超える（7 文字）とエラー', () => {
    expect(parseGuestOrgName('あ'.repeat(GUEST_ORG_NAME_MAX_LENGTH + 1))).toEqual({
      error: GUEST_ORG_NAME_TOO_LONG_MESSAGE,
    });
  });

  test.each([
    ['数値', 123],
    ['0', 0],
    ['true', true],
    ['false', false],
    ['オブジェクト', { name: '他会' }],
    ['配列', ['他会']],
  ])('文字列でない値（%s）はエラー', (_label, value) => {
    expect(parseGuestOrgName(value)).toEqual({ error: INVALID_GUEST_ORG_NAME_MESSAGE });
  });

  test('エラー文言', () => {
    expect(INVALID_GUEST_MESSAGE).toBe('ゲストの指定が不正です');
    expect(INVALID_GUEST_ORG_NAME_MESSAGE).toBe('所属かるた会の指定が不正です');
    expect(GUEST_ORG_NAME_TOO_LONG_MESSAGE).toBe('所属かるた会は6文字以内で入力してください');
  });
});

describe('isRank', () => {
  test.each(RANKS.map((r) => [r]))('%s は true', (rank) => {
    expect(isRank(rank)).toBe(true);
  });

  test.each([
    ['小文字', 'a'],
    ['範囲外の級', 'G'],
    ['空文字', ''],
    ['null', null],
    ['undefined', undefined],
    ['数値', 1],
    ['配列', ['A']],
  ])('%s は false', (_label, value) => {
    expect(isRank(value)).toBe(false);
  });
});
