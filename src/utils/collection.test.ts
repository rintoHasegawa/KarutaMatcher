// @vitest-environment node
import { describe, test, expect } from 'vitest';

import { mapById } from './collection';

describe('mapById', () => {
  test('空配列は空の Map を返す', () => {
    const result = mapById([]);
    expect(result.size).toBe(0);
  });

  test('通常ケースで id をキーにした Map を返す', () => {
    const items = [
      { id: 'a', name: 'Alice' },
      { id: 'b', name: 'Bob' },
    ];
    const result = mapById(items);
    expect(result.size).toBe(2);
    expect(result.get('a')).toEqual({ id: 'a', name: 'Alice' });
    expect(result.get('b')).toEqual({ id: 'b', name: 'Bob' });
  });

  test('id が重複する場合は後勝ちになる', () => {
    const items = [
      { id: 'a', name: 'First' },
      { id: 'a', name: 'Second' },
    ];
    const result = mapById(items);
    expect(result.size).toBe(1);
    expect(result.get('a')).toEqual({ id: 'a', name: 'Second' });
  });
});
