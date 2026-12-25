// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';

import { PAIR_DRAG_TYPE } from '@/constants/team-match';

import { acceptPlayerDragOver, isPairDrag, parsePairIndex } from './pair-drag';

function dragEvent(types: string[]) {
  const dataTransfer = { types, dropEffect: 'none' } as unknown as DataTransfer;
  return { dataTransfer, preventDefault: vi.fn() };
}

describe('isPairDrag', () => {
  test('ペアのドラッグの型を持つときだけ true', () => {
    expect(isPairDrag({ types: [PAIR_DRAG_TYPE] } as unknown as DataTransfer)).toBe(true);
    expect(isPairDrag({ types: ['text/plain'] } as unknown as DataTransfer)).toBe(false);
    expect(isPairDrag(null)).toBe(false);
    expect(isPairDrag(undefined)).toBe(false);
  });
});

describe('parsePairIndex', () => {
  test('0 以上の整数の添字を返す', () => {
    expect(parsePairIndex('0')).toBe(0);
    expect(parsePairIndex('3')).toBe(3);
  });

  test('値が無い・整数でない・負数なら null', () => {
    expect(parsePairIndex('')).toBeNull();
    expect(parsePairIndex('1.5')).toBeNull();
    expect(parsePairIndex('-1')).toBeNull();
    expect(parsePairIndex('abc')).toBeNull();
    expect(parsePairIndex(null)).toBeNull();
  });
});

describe('acceptPlayerDragOver', () => {
  test('選手のドラッグは移動として受け取る（preventDefault し dropEffect を move に）', () => {
    const e = dragEvent(['text/plain']);
    expect(acceptPlayerDragOver(e)).toBe(true);
    expect(e.preventDefault).toHaveBeenCalledTimes(1);
    expect(e.dataTransfer.dropEffect).toBe('move');
  });

  test('ペアのドラッグは受け取らない（preventDefault せず dropEffect も変えない）', () => {
    const e = dragEvent([PAIR_DRAG_TYPE]);
    expect(acceptPlayerDragOver(e)).toBe(false);
    expect(e.preventDefault).not.toHaveBeenCalled();
    expect(e.dataTransfer.dropEffect).toBe('none');
  });
});
