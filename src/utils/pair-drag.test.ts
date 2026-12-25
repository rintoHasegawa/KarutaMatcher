// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { PAIR_DRAG_TYPE } from '@/constants/team-match';

import { getPairDragKey } from './pair-drag';

describe('getPairDragKey', () => {
  const withData = (dragType: string, raw: string) =>
    ({ getData: (type: string) => (type === dragType ? raw : '') }) as unknown as DataTransfer;

  test('ペアのドラッグの型で載せたキーを返す', () => {
    expect(getPairDragKey(withData(PAIR_DRAG_TYPE, '0'))).toBe('0');
  });

  test('ペアのドラッグでない・値が無いなら null', () => {
    expect(getPairDragKey(withData('text/plain', '0'))).toBeNull();
    expect(getPairDragKey(withData(PAIR_DRAG_TYPE, ''))).toBeNull();
    expect(getPairDragKey(null)).toBeNull();
    expect(getPairDragKey(undefined)).toBeNull();
  });
});
