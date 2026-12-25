import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { MonthNavigator } from './MonthNavigator';

const NONE = { dateFrom: '', dateTo: '' };

function setup(range: { dateFrom: string; dateTo: string }) {
  const onRangeChange = vi.fn();
  render(<MonthNavigator range={range} onRangeChange={onRangeChange} />);
  const click = (name: string) => userEvent.click(screen.getByRole('button', { name }));
  return { onRangeChange, click };
}

/** 仕様: 「前の月」「次の月」「今月」「全期間」．月の指定が無いときは今月を基準に前後へ動く */
describe('MonthNavigator', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 25, 12));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test.each([
    [NONE, '月の指定なし'],
    [{ dateFrom: '2026-12-01', dateTo: '2026-12-15' }, '月の指定なし'],
    [{ dateFrom: '2026-11-01', dateTo: '2026-12-31' }, '月の指定なし'],
    [{ dateFrom: '2026-12-01', dateTo: '2026-12-31' }, '2026年12月'],
    [{ dateFrom: '2028-02-01', dateTo: '2028-02-29' }, '2028年2月'],
  ])('%o の表示は「%s」', (range, label) => {
    setup(range);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  test.each([
    ['未選択から前の月', NONE, '前の月', '2026-11-01', '2026-11-30'],
    ['未選択から次の月（年またぎ）', NONE, '次の月', '2027-01-01', '2027-01-31'],
    ['1 か月でない期間からも今月が基準', { dateFrom: '2025-05-03', dateTo: '2025-05-09' }, '前の月', '2026-11-01', '2026-11-30'],
    ['1 月から前の月（年またぎ）', { dateFrom: '2026-01-01', dateTo: '2026-01-31' }, '前の月', '2025-12-01', '2025-12-31'],
    ['うるう年の 2 月へ', { dateFrom: '2028-01-01', dateTo: '2028-01-31' }, '次の月', '2028-02-01', '2028-02-29'],
    ['平年の 2 月へ', { dateFrom: '2026-03-01', dateTo: '2026-03-31' }, '前の月', '2026-02-01', '2026-02-28'],
    ['別の月から今月', { dateFrom: '2025-05-01', dateTo: '2025-05-31' }, '今月', '2026-12-01', '2026-12-31'],
    ['全期間', { dateFrom: '2025-05-01', dateTo: '2025-05-31' }, '全期間', '', ''],
  ])('%s', async (_label, range, button, dateFrom, dateTo) => {
    const { onRangeChange, click } = setup(range);
    await click(button);
    expect(onRangeChange.mock.calls).toEqual([[{ dateFrom, dateTo }]]);
  });
});
