import { afterEach, describe, expect, test, vi } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';

import { filterHistoryByPeriod } from './history-filter';

// 仕様（Issue #196）: 「直近 n 日」の境界は利用者のローカル時刻の今日から数える．
// 仕様（Issue #223）: 「直近 n 日」は今日を含めて n 日分（直近 1 日は今日のみ，既定 30 日は 12/16 なら 11/17 以降）．
// 本ファイルは TZ=Asia/Tokyo 固定（vitest.config.ts の tz-tokyo プロジェクト）で実行される．
describe('filterHistoryByPeriod（recent_days・日本時間の境界）', () => {
  const history = [
    createMatch({ date: '2026-12-16', match_no: 1 }),
    createMatch({ date: '2026-12-15', match_no: 1 }),
    createMatch({ date: '2026-12-14', match_no: 1 }),
    createMatch({ date: '2026-11-17', match_no: 1 }),
    createMatch({ date: '2026-11-16', match_no: 1 }),
  ];

  afterEach(() => {
    vi.useRealTimers();
  });

  test.each([
    { label: '日本時間 0:00 直後', utc: '2026-12-15T15:00:01Z' },
    { label: '日本時間 8:59', utc: '2026-12-15T23:59:00Z' },
    { label: '日本時間 9:00', utc: '2026-12-16T00:00:00Z' },
  ])('$label（日本時間 12/16）の直近 1 日は 12/16（今日）のみ', ({ utc }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(utc));

    const dates = filterHistoryByPeriod(history, { type: 'recent_days', days: 1 }).map((m) => m.date);

    expect(dates).toEqual(['2026-12-16']);
  });

  test('日本時間 23:59（12/15）の直近 1 日は 12/15 以降（前日 12/14 を含まない）', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T14:59:00Z'));

    const dates = filterHistoryByPeriod(history, { type: 'recent_days', days: 1 }).map((m) => m.date);

    // 12/16 は未来の日付だが，下限（開始日）だけで絞るため含まれる
    expect(dates).toEqual(['2026-12-16', '2026-12-15']);
  });

  test('日本時間 0:30（12/16）の既定（30 日）は 11/17 以降', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T15:30:00Z'));

    const dates = filterHistoryByPeriod(history, { type: 'recent_days' }).map((m) => m.date);

    expect(dates).toEqual(['2026-12-16', '2026-12-15', '2026-12-14', '2026-11-17']);
  });

  test('日本時間 0:30（12/16）の直近 7 日は 12/10〜12/16（12/9 を含まない）', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T15:30:00Z'));
    const week = [
      createMatch({ date: '2026-12-16', match_no: 1 }),
      createMatch({ date: '2026-12-10', match_no: 1 }),
      createMatch({ date: '2026-12-09', match_no: 1 }),
    ];

    const dates = filterHistoryByPeriod(week, { type: 'recent_days', days: 7 }).map((m) => m.date);

    expect(dates).toEqual(['2026-12-16', '2026-12-10']);
  });
});
