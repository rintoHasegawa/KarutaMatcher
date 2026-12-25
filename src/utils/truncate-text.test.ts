// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { truncateText } from './truncate-text';

describe('truncateText', () => {
  test.each([
    ['上限より短い', 'あい', 3, 'あい'],
    ['上限ちょうど', 'あいう', 3, 'あいう'],
    ['上限を超える', 'あいうえ', 3, 'あいう'],
    ['境目が絵文字の途中', 'あい😀', 3, 'あい'],
    ['絵文字が上限に収まる', 'あ😀う', 3, 'あ😀'],
    ['空文字', '', 3, ''],
  ])('%s', (_label, text, max, expected) => {
    expect(truncateText(text, max)).toBe(expected);
  });
});
