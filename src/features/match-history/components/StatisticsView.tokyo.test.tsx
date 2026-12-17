import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { StatisticsView } from './StatisticsView';

// 仕様（Issue #196）: 期間プリセット（直近 n 日）の開始日・終了日は利用者のローカル時刻の日付で求める．
// 仕様（Issue #223）: 直近 n 日は今日を含めて n 日分（12/16 の直近 7 日は 12/10〜12/16）．
// 本ファイルは TZ=Asia/Tokyo 固定（vitest.config.ts の tz-tokyo プロジェクト）で実行される．
describe('StatisticsView の期間プリセット（日本時間の早朝）', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test.each([
    { label: '直近7日', utc: '2026-12-15T15:00:01Z', dateFrom: '2026-12-10', dateTo: '2026-12-16' },
    { label: '直近30日', utc: '2026-12-15T23:59:00Z', dateFrom: '2026-11-17', dateTo: '2026-12-16' },
    { label: '直近90日', utc: '2026-12-16T00:00:00Z', dateFrom: '2026-09-18', dateTo: '2026-12-16' },
    { label: '直近7日', utc: '2026-12-15T14:59:00Z', dateFrom: '2026-12-09', dateTo: '2026-12-15' },
  ])('$utc に「$label」で $dateFrom〜$dateTo が渡る', async ({ label, utc, dateFrom, dateTo }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(utc));
    const user = userEvent.setup();
    const onFilterChange = vi.fn();
    render(
      <StatisticsView
        statistics={[]}
        filter={{ dateFrom: '', dateTo: '' }}
        onFilterChange={onFilterChange}
      />,
    );

    await user.click(screen.getByRole('button', { name: label }));

    expect(onFilterChange).toHaveBeenCalledWith({ dateFrom, dateTo });
  });
});
