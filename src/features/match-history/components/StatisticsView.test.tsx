import { describe, test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { StatisticsView } from './StatisticsView';
import type { PlayerStatistics, StatisticsFilter } from '../utils/types';

const defaultFilter: StatisticsFilter = { dateFrom: '', dateTo: '' };

function createPlayerStat(overrides?: Partial<PlayerStatistics>): PlayerStatistics {
  return {
    playerId: 'p1',
    playerName: '山田太郎',
    playerNameKana: 'ヤマダタロウ',
    rank: 'A',
    matchesPlayed: 10,
    wins: 7,
    losses: 3,
    unrecorded: 0,
    winRate: 70,
    headToHead: [
      { opponentId: 'p2', opponentName: '鈴木花子', matches: 5, wins: 3, losses: 2 },
    ],
    gradeStats: [
      { rank: 'B', matches: 5, wins: 3, winRate: 60 },
      { rank: 'C', matches: 3, wins: 2, winRate: 66.7 },
    ],
    ...overrides,
  };
}

describe('StatisticsView', () => {
  test('統計データがない場合メッセージを表示する', () => {
    render(
      <StatisticsView statistics={[]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );
    expect(screen.getByText('統計データがありません')).toBeInTheDocument();
  });

  test('選手統計を表示する', () => {
    const stat = createPlayerStat();
    render(
      <StatisticsView statistics={[stat]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    expect(screen.getByText('山田太郎')).toBeInTheDocument();
    expect(screen.getByText('A')).toBeInTheDocument();
    expect(screen.getByText('10')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('70%')).toBeInTheDocument();
  });

  test('詳細ボタンで直接対決・級別勝率が表示される', async () => {
    const user = userEvent.setup();
    const stat = createPlayerStat();
    render(
      <StatisticsView statistics={[stat]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    await user.click(screen.getByRole('button', { name: '詳細' }));
    expect(screen.getByText('直接対決')).toBeInTheDocument();
    expect(screen.getByText('級別勝率')).toBeInTheDocument();
    expect(screen.getByText('鈴木花子')).toBeInTheDocument();
  });

  test('期間プリセットボタンが表示される', () => {
    render(
      <StatisticsView statistics={[]} filter={defaultFilter} onFilterChange={vi.fn()} />,
    );

    expect(screen.getByText('直近7日')).toBeInTheDocument();
    expect(screen.getByText('直近30日')).toBeInTheDocument();
    expect(screen.getByText('直近90日')).toBeInTheDocument();
    expect(screen.getByText('全期間')).toBeInTheDocument();
  });

  test('プリセットボタンでフィルターが変更される', async () => {
    const user = userEvent.setup();
    const onFilterChange = vi.fn();
    render(
      <StatisticsView statistics={[]} filter={defaultFilter} onFilterChange={onFilterChange} />,
    );

    await user.click(screen.getByText('直近30日'));

    expect(onFilterChange).toHaveBeenCalledWith(
      expect.objectContaining({
        dateFrom: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        dateTo: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      }),
    );
  });
});
