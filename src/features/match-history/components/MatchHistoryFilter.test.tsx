import { describe, test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { MatchHistoryFilter } from './MatchHistoryFilter';
import type { HistoryFilter } from '../utils/types';

const defaultFilter: HistoryFilter = {
  dateFrom: '',
  dateTo: '',
  playerName: '',
};

describe('MatchHistoryFilter', () => {
  test('フィルター入力欄が表示される', () => {
    render(<MatchHistoryFilter filter={defaultFilter} onFilterChange={vi.fn()} />);

    expect(screen.getByLabelText('開始日')).toBeInTheDocument();
    expect(screen.getByLabelText('終了日')).toBeInTheDocument();
    expect(screen.getByLabelText('選手名')).toBeInTheDocument();
    expect(screen.getByText('検索')).toBeInTheDocument();
    expect(screen.getByText('リセット')).toBeInTheDocument();
  });

  test('検索ボタンでフィルターが適用される', async () => {
    const user = userEvent.setup();
    const onFilterChange = vi.fn();
    render(<MatchHistoryFilter filter={defaultFilter} onFilterChange={onFilterChange} />);

    await user.type(screen.getByLabelText('選手名'), '山田');
    await user.click(screen.getByText('検索'));

    expect(onFilterChange).toHaveBeenCalledWith(
      expect.objectContaining({ playerName: '山田' }),
    );
  });

  test('リセットボタンでフィルターがクリアされる', async () => {
    const user = userEvent.setup();
    const onFilterChange = vi.fn();
    const filter: HistoryFilter = { dateFrom: '2026-01-01', dateTo: '2026-03-30', playerName: '山田' };
    render(<MatchHistoryFilter filter={filter} onFilterChange={onFilterChange} />);

    await user.click(screen.getByText('リセット'));

    expect(onFilterChange).toHaveBeenCalledWith({
      dateFrom: '',
      dateTo: '',
      playerName: '',
    });
  });
});
