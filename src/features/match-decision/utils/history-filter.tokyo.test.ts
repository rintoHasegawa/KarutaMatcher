import { afterEach, describe, expect, test, vi } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';

import { filterHistoryByPeriod } from './history-filter';

// 仕様（Issue #196）: 「直近 n 日」の境界は利用者のローカル時刻の今日から数える．
// 本ファイルは TZ=Asia/Tokyo 固定（vitest.config.ts の tz-tokyo プロジェクト）で実行される．
describe('filterHistoryByPeriod（recent_days・日本時間の境界）', () => {
  const history = [
    createMatch({ date: '2026-12-16', match_no: 1 }),
    createMatch({ date: '2026-12-15', match_no: 1 }),
    createMatch({ date: '2026-12-14', match_no: 1 }),
    createMatch({ date: '2026-11-16', match_no: 1 }),
    createMatch({ date: '2026-11-15', match_no: 1 }),
  ];

  afterEach(() => {
    vi.useRealTimers();
  });

  test.each([
    { label: '日本時間 0:00 直後', utc: '2026-12-15T15:00:01Z' },
    { label: '日本時間 8:59', utc: '2026-12-15T23:59:00Z' },
    { label: '日本時間 9:00', utc: '2026-12-16T00:00:00Z' },
  ])('$label（日本時間 12/16）の直近 1 日は 12/15 以降', ({ utc }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(utc));

    const dates = filterHistoryByPeriod(history, { type: 'recent_days', days: 1 }).map((m) => m.date);

    expect(dates).toEqual(['2026-12-16', '2026-12-15']);
  });

  test('日本時間 23:59（12/15）の直近 1 日は 12/14 以降', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T14:59:00Z'));

    const dates = filterHistoryByPeriod(history, { type: 'recent_days', days: 1 }).map((m) => m.date);

    expect(dates).toEqual(['2026-12-16', '2026-12-15', '2026-12-14']);
  });

  test('日本時間 0:30（12/16）の既定（30 日）は 11/16 以降', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T15:30:00Z'));

    const dates = filterHistoryByPeriod(history, { type: 'recent_days' }).map((m) => m.date);

    expect(dates).toEqual(['2026-12-16', '2026-12-15', '2026-12-14', '2026-11-16']);
  });
});
