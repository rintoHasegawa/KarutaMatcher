// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { isUuid } from './uuid';

/**
 * 仕様（SPEC_02「マルチテナント」）: パスの ID・入力の参照 ID が UUID の形でないときは
 * DB に渡さず 404・400 とする．その判定に使う．
 */
describe('isUuid', () => {
  test.each([
    ['小文字の UUID', '123e4567-e89b-42d3-a456-426614174000'],
    ['大文字の UUID', '123E4567-E89B-42D3-A456-426614174000'],
    ['crypto.randomUUID() の値', crypto.randomUUID()],
    ['すべて 0 の UUID', '00000000-0000-0000-0000-000000000000'],
  ])('%s は true', (_label, value) => {
    expect(isUuid(value)).toBe(true);
  });

  test.each([
    ['空文字', ''],
    ['仮 ID', 'p1'],
    ['not-a-uuid', 'not-a-uuid'],
    ['ハイフン無し', '123e4567e89b42d3a456426614174000'],
    ['桁が 1 つ足りない', '123e4567-e89b-42d3-a456-42661417400'],
    ['桁が 1 つ多い', '123e4567-e89b-42d3-a456-4266141740000'],
    ['16 進数以外の文字を含む', '123e4567-e89b-42d3-a456-42661417400g'],
    ['前後に空白', ' 123e4567-e89b-42d3-a456-426614174000 '],
    ['波括弧付き', '{123e4567-e89b-42d3-a456-426614174000}'],
    ['末尾に改行', '123e4567-e89b-42d3-a456-426614174000\n'],
    ['SQL 片を含む', "123e4567-e89b-42d3-a456-426614174000' OR 1=1"],
  ])('%s は false', (_label, value) => {
    expect(isUuid(value)).toBe(false);
  });

  test.each([
    ['null', null],
    ['undefined', undefined],
    ['数値', 123],
    ['オブジェクト', { id: '123e4567-e89b-42d3-a456-426614174000' }],
    ['配列', ['123e4567-e89b-42d3-a456-426614174000']],
  ])('文字列でない値（%s）は false', (_label, value) => {
    expect(isUuid(value)).toBe(false);
  });
});
