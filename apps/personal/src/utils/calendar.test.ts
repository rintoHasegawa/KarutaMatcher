import { describe, expect, test } from 'vitest';

import { calendarCells } from '@personal/utils/calendar';

describe('calendarCells', () => {
  test.each([
    // 月, 初日より前の空きマス（日曜始まり）, 末日
    ['2026-02', 0, '2026-02-28'],
    ['2026-08', 6, '2026-08-31'],
    ['2026-12', 2, '2026-12-31'],
    ['2028-02', 2, '2028-02-29'],
  ])('%s は空き %i マスの後に，1 日から %s まで並ぶ', (month, blanks, lastDate) => {
    const cells = calendarCells(month);
    expect(cells.slice(0, blanks)).toEqual(Array(blanks).fill(null));
    expect(cells[blanks]).toBe(`${month}-01`);
    expect(cells.at(-1)).toBe(lastDate);
    expect(cells).toHaveLength(blanks + Number(lastDate.slice(-2)));
  });
});
