import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { MonthNavigator } from './MonthNavigator';

// 仕様（Issue #196 と同じ考え方）: 今月は利用者のローカル時刻で決める．
// UTC で決めると，日本時間の月初 0:00〜8:59 に前の月になる
describe('MonthNavigator の今月（日本時間の境界）', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test.each([
    ['日本時間 12/1 0:00', '2026-11-30T15:00:00Z', '2026-12-01', '2026-12-31'],
    ['日本時間 11/30 23:59', '2026-11-30T14:59:00Z', '2026-11-01', '2026-11-30'],
    ['日本時間 1/1 8:59', '2026-12-31T23:59:00Z', '2027-01-01', '2027-01-31'],
  ])('%s', (_label, utc, dateFrom, dateTo) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(utc));
    const onRangeChange = vi.fn();
    render(<MonthNavigator range={{ dateFrom: '', dateTo: '' }} onRangeChange={onRangeChange} />);

    fireEvent.click(screen.getByRole('button', { name: '今月' }));

    expect(onRangeChange).toHaveBeenCalledWith({ dateFrom, dateTo });
  });
});
