import { afterEach, describe, expect, test, vi } from 'vitest';

import { localDaysAgo, localToday, toLocalDateKey } from './local-date';

// 仕様（Issue #196）: 「今日」は利用者のブラウザのローカル時刻の日付で求める．
// 日本時間 0:00〜8:59（UTC では前日）でも日本時間の日付になること．
// 本ファイルは vitest.config.ts の tz-tokyo プロジェクトで TZ=Asia/Tokyo に固定して実行される．

describe('タイムゾーンの固定', () => {
  test('Asia/Tokyo で実行されている', () => {
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe('Asia/Tokyo');
    expect(new Date('2026-12-15T15:00:00Z').getHours()).toBe(0);
  });
});

describe('日本時間の日付の境界', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test.each([
    { label: '日本時間 23:59（前日）', utc: '2026-12-15T14:59:00Z', expected: '2026-12-15' },
    { label: '日本時間 0:00 ちょうど', utc: '2026-12-15T15:00:00Z', expected: '2026-12-16' },
    { label: '日本時間 0:00 直後', utc: '2026-12-15T15:00:01Z', expected: '2026-12-16' },
    { label: '日本時間 8:59', utc: '2026-12-15T23:59:00Z', expected: '2026-12-16' },
    { label: '日本時間 8:59:59', utc: '2026-12-15T23:59:59Z', expected: '2026-12-16' },
    { label: '日本時間 9:00', utc: '2026-12-16T00:00:00Z', expected: '2026-12-16' },
  ])('$label は $expected', ({ utc, expected }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(utc));

    expect(localToday()).toBe(expected);
    expect(localToday(new Date(utc))).toBe(expected);
    expect(toLocalDateKey(new Date(utc))).toBe(expected);
  });

  test('年をまたぐ: 日本時間 1/1 0:30（UTC 12/31）は 1/1', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-31T15:30:00Z'));
    expect(localToday()).toBe('2027-01-01');
  });

  test('日本時間の早朝の「n 日前」は日本時間の今日から数える', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // 日本時間 2026-12-16 0:30（UTC 12/15 15:30）
    vi.setSystemTime(new Date('2026-12-15T15:30:00Z'));
    expect(localDaysAgo(0)).toBe('2026-12-16');
    expect(localDaysAgo(1)).toBe('2026-12-15');
    expect(localDaysAgo(30)).toBe('2026-11-16');
  });

  test('月またぎ・年またぎを日本時間の早朝に跨いでも暦日で数える', () => {
    // 日本時間 2026-03-01 0:30（UTC 2/28 15:30）
    expect(localDaysAgo(1, new Date('2026-02-28T15:30:00Z'))).toBe('2026-02-28');
    // 日本時間 2028-03-01 0:30（うるう年）
    expect(localDaysAgo(1, new Date('2028-02-29T15:30:00Z'))).toBe('2028-02-29');
    // 日本時間 2027-01-01 8:59
    expect(localDaysAgo(1, new Date('2026-12-31T23:59:00Z'))).toBe('2026-12-31');
  });
});
