// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { INVALID_BODY_MESSAGE, INVALID_DATE_MESSAGE, isDateString, readJsonObject } from './request-body';

function requestWith(body: string): Request {
  return new Request('http://localhost/api/test', { method: 'POST', body });
}

/**
 * 期待: 壊れた JSON・オブジェクトでない値・配列は null（呼び出し側で 400 にする），オブジェクトはそのまま返す
 */
describe('readJsonObject', () => {
  test('JSON のオブジェクトはそのまま返す', async () => {
    expect(await readJsonObject(requestWith(JSON.stringify({ date: '2026-04-01', n: 1 })))).toEqual({
      date: '2026-04-01',
      n: 1,
    });
  });

  test('空のオブジェクトも返す（null にしない）', async () => {
    expect(await readJsonObject(requestWith('{}'))).toEqual({});
  });

  test.each([
    ['壊れた JSON', '{"date":'],
    ['空のボディ', ''],
    ['null', 'null'],
    ['配列', '[1,2]'],
    ['空の配列', '[]'],
    ['数値', '123'],
    ['0', '0'],
    ['文字列', '"text"'],
    ['true', 'true'],
    ['false', 'false'],
  ])('%s は null', async (_label, raw) => {
    expect(await readJsonObject(requestWith(raw))).toBeNull();
  });

  test('ボディ無しのリクエストでも例外を投げず null', async () => {
    const request = new Request('http://localhost/api/test', { method: 'POST' });
    await expect(readJsonObject(request)).resolves.toBeNull();
  });
});

/**
 * 期待: YYYY-MM-DD の形で，かつ実在する日付だけ true
 */
describe('isDateString', () => {
  test.each([
    ['通常の日付', '2026-04-01'],
    ['うるう年の 2/29', '2024-02-29'],
    ['年末', '2026-12-31'],
    ['年始', '2026-01-01'],
    ['30 日の月の末日', '2026-04-30'],
    ['最も古い年', '0001-01-01'],
    ['最も新しい年', '9999-12-31'],
  ])('%s は true', (_label, value) => {
    expect(isDateString(value)).toBe(true);
  });

  test.each([
    ['スラッシュ区切り', '2026/04/01'],
    ['ゼロ埋めなし', '2026-4-1'],
    ['存在しない日（2/31）', '2026-02-31'],
    ['平年の 2/29', '2026-02-29'],
    ['4 月 31 日', '2026-04-31'],
    ['13 月', '2026-13-01'],
    ['0 月', '2026-00-10'],
    ['0 日', '2026-04-00'],
    ['時刻つき', '2026-04-01T00:00:00Z'],
    ['前後に空白', ' 2026-04-01 '],
    ['末尾に改行', '2026-04-01\n'],
    ['空文字', ''],
    ['文字列', 'abc'],
    ['5 桁の年', '20260-04-01'],
    ['0 年（PostgreSQL に無い）', '0000-01-01'],
  ])('%s は false', (_label, value) => {
    expect(isDateString(value)).toBe(false);
  });

  test.each([
    ['数値', 20260401],
    ['null', null],
    ['undefined', undefined],
    ['Date', new Date('2026-04-01')],
    ['配列', ['2026-04-01']],
  ])('文字列でない値（%s）は false', (_label, value) => {
    expect(isDateString(value)).toBe(false);
  });
});

describe('エラー文言', () => {
  test('ボディ不正・日付不正のメッセージ', () => {
    expect(INVALID_BODY_MESSAGE).toBe('リクエストの形式が不正です');
    expect(INVALID_DATE_MESSAGE).toBe('日付の形式が不正です');
  });
});
