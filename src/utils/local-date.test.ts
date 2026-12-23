// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { localDaysAgo, localToday, toLocalDateKey } from './local-date';

// 仕様（Issue #196）: 日付の文字列（YYYY-MM-DD）は利用者のローカル時刻の日付で求める．
// ここでは実行環境のタイムゾーンに依らない検証をする（ローカル時刻で組み立てた Date を使う）．
// 日本時間の境界は local-date.tokyo.test.ts（TZ=Asia/Tokyo 固定）で検証する．

describe('toLocalDateKey', () => {
  test('ローカル時刻の年月日を YYYY-MM-DD（月・日は 0 埋め）で返す', () => {
    expect(toLocalDateKey(new Date(2026, 0, 5, 12, 0))).toBe('2026-01-05');
    expect(toLocalDateKey(new Date(2026, 11, 31, 23, 59, 59))).toBe('2026-12-31');
  });

  test('ローカルの 0:00 ちょうどはその日', () => {
    expect(toLocalDateKey(new Date(2026, 11, 16, 0, 0, 0))).toBe('2026-12-16');
  });
});

describe('localToday', () => {
  test('引数の時刻のローカルの日付を返す', () => {
    expect(localToday(new Date(2026, 11, 16, 0, 30))).toBe('2026-12-16');
  });

  test('引数を省略すると現在時刻のローカルの日付を返す', () => {
    const now = new Date();
    const expected = toLocalDateKey(now);
    // 実行中に日付が変わった場合を除けば一致する
    expect([expected, toLocalDateKey(new Date())]).toContain(localToday());
  });
});

describe('localDaysAgo', () => {
  test('0 日前は今日', () => {
    expect(localDaysAgo(0, new Date(2026, 11, 16, 8, 0))).toBe('2026-12-16');
  });

  test('同じ月の中で日数を引く', () => {
    expect(localDaysAgo(7, new Date(2026, 11, 14, 12, 0))).toBe('2026-12-07');
    expect(localDaysAgo(30, new Date(2026, 11, 14, 12, 0))).toBe('2026-11-14');
    expect(localDaysAgo(90, new Date(2026, 11, 14, 12, 0))).toBe('2026-09-15');
  });

  test('月またぎ: 平年の 3/1 の 1 日前は 2/28', () => {
    expect(localDaysAgo(1, new Date(2026, 2, 1, 0, 30))).toBe('2026-02-28');
  });

  test('月またぎ: うるう年の 3/1 の 1 日前は 2/29', () => {
    expect(localDaysAgo(1, new Date(2028, 2, 1, 0, 30))).toBe('2028-02-29');
  });

  test('年またぎ: 1/1 の 1 日前は前年の 12/31', () => {
    expect(localDaysAgo(1, new Date(2027, 0, 1, 0, 30))).toBe('2026-12-31');
  });

  test('ローカルの 23:59 でも暦日で数える（時刻は日付に影響しない）', () => {
    expect(localDaysAgo(1, new Date(2026, 11, 16, 23, 59))).toBe('2026-12-15');
    expect(localDaysAgo(1, new Date(2026, 11, 16, 0, 0))).toBe('2026-12-15');
  });

  test('引数の Date を書き換えない', () => {
    const now = new Date(2026, 11, 16, 8, 0);
    const before = now.getTime();
    localDaysAgo(30, now);
    expect(now.getTime()).toBe(before);
  });
});
