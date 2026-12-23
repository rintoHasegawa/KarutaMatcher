// @vitest-environment node
import { describe, expect, test } from 'vitest';

import {
  formatDateHeading,
  formatJstDateTime,
  formatJstShortDate,
  formatRelativeTime,
  jstDateKey,
} from './jst-time';

describe('jstDateKey', () => {
  test('UTC 14:59 は日本時間の同じ日', () => {
    expect(jstDateKey('2026-12-15T14:59:59Z')).toBe('2026-12-15');
  });

  test('UTC 15:00 で日本時間の翌日になる（日付の境界）', () => {
    expect(jstDateKey('2026-12-15T15:00:00Z')).toBe('2026-12-16');
  });

  test('タイムゾーン付きの文字列・Date のどちらも受け付ける', () => {
    expect(jstDateKey('2026-12-16T00:30:00+09:00')).toBe('2026-12-16');
    expect(jstDateKey(new Date('2026-12-31T15:00:00Z'))).toBe('2027-01-01');
  });

  test('解釈できない値は空文字', () => {
    expect(jstDateKey('not-a-date')).toBe('');
  });
});

describe('formatJstDateTime / formatJstShortDate', () => {
  test('日本時間の「YYYY/MM/DD HH:mm」', () => {
    expect(formatJstDateTime('2026-12-16T05:20:00Z')).toBe('2026/12/16 14:20');
    // 0 時台は 24 時ではなく 00 時
    expect(formatJstDateTime('2026-12-15T15:05:00Z')).toBe('2026/12/16 00:05');
  });

  test('短い日付は「12/16」（0 埋めしない）', () => {
    expect(formatJstShortDate('2026-03-04T03:00:00Z')).toBe('3/4');
    expect(formatJstShortDate('2026-12-15T15:00:00Z')).toBe('12/16');
  });

  test('解釈できない値はそのまま返す', () => {
    expect(formatJstDateTime('xxx')).toBe('xxx');
    expect(formatJstShortDate('xxx')).toBe('xxx');
  });
});

describe('formatRelativeTime', () => {
  // 日本時間 2026-12-16（水）15:00
  const now = new Date('2026-12-16T06:00:00Z');

  test('1 分未満は「たった今」', () => {
    expect(formatRelativeTime('2026-12-16T05:59:30Z', now)).toBe('たった今');
  });

  test('1 時間未満は「N 分前」', () => {
    expect(formatRelativeTime('2026-12-16T05:57:00Z', now)).toBe('3 分前');
    expect(formatRelativeTime('2026-12-16T05:00:01Z', now)).toBe('59 分前');
  });

  test('今日（日本時間）は「今日 HH:mm」', () => {
    expect(formatRelativeTime('2026-12-16T02:20:00Z', now)).toBe('今日 11:20');
    // 日本時間 0:00 ちょうど（UTC 前日 15:00）も今日
    expect(formatRelativeTime('2026-12-15T15:00:00Z', now)).toBe('今日 00:00');
  });

  test('昨日（日本時間）は「昨日 HH:mm」', () => {
    expect(formatRelativeTime('2026-12-15T14:59:00Z', now)).toBe('昨日 23:59');
  });

  test('今年のそれより前は「M/D HH:mm」', () => {
    expect(formatRelativeTime('2026-12-14T05:20:00Z', now)).toBe('12/14 14:20');
  });

  test('前年以前は年付きの日付', () => {
    expect(formatRelativeTime('2025-12-16T05:20:00Z', now)).toBe('2025/12/16');
  });

  test('解釈できない値はそのまま返す', () => {
    expect(formatRelativeTime('bad', now)).toBe('bad');
  });
});

describe('formatDateHeading', () => {
  const now = new Date('2026-12-16T06:00:00Z');

  test('今日は「今日 12月16日（水）」', () => {
    expect(formatDateHeading('2026-12-16', now)).toBe('今日 12月16日（水）');
  });

  test('昨日は「昨日 12月15日（火）」', () => {
    expect(formatDateHeading('2026-12-15', now)).toBe('昨日 12月15日（火）');
  });

  test('今年のそれより前は年を付けない', () => {
    expect(formatDateHeading('2026-12-14', now)).toBe('12月14日（月）');
  });

  test('前年は年を付ける', () => {
    expect(formatDateHeading('2025-12-14', now)).toBe('2025年12月14日（日）');
  });

  test('「今日」は日本時間で決まる（UTC では前日の 15:00 以降）', () => {
    const justAfterMidnightJst = new Date('2026-12-15T15:00:00Z');
    expect(formatDateHeading('2026-12-16', justAfterMidnightJst)).toBe('今日 12月16日（水）');
    expect(formatDateHeading('2026-12-15', justAfterMidnightJst)).toBe('昨日 12月15日（火）');
  });

  test('年をまたぐ昨日', () => {
    const newYear = new Date('2027-01-01T01:00:00Z');
    expect(formatDateHeading('2026-12-31', newYear)).toBe('昨日 12月31日（木）');
  });
});
