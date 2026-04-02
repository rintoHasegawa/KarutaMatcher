import { describe, test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { MatchPlayer } from '../utils/types';

import { UnmatchedSidebar } from './UnmatchedSidebar';

const players: MatchPlayer[] = [
  { id: 'p1', name: '山田太郎', rank: 'A', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p2', name: '鈴木花子', rank: 'B', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p3', name: '佐藤一郎', rank: 'C', grade_option_id: null, name_kana: '', is_active: true },
];

const defaultProps = {
  unmatchedPlayers: players,
  selection: null,
  preferences: new Map(),
  onSelectPlayer: vi.fn(),
  onClearSelection: vi.fn(),
  onSetPreference: vi.fn(),
};

describe('UnmatchedSidebar', () => {
  test('未対戦の選手一覧が表示される', () => {
    render(<UnmatchedSidebar {...defaultProps} />);

    expect(screen.getByText('未対戦（3名）')).toBeInTheDocument();
    expect(screen.getByText('山田太郎')).toBeInTheDocument();
    expect(screen.getByText('鈴木花子')).toBeInTheDocument();
    expect(screen.getByText('佐藤一郎')).toBeInTheDocument();
  });

  test('全員対戦済みの場合メッセージが表示される', () => {
    render(<UnmatchedSidebar {...defaultProps} unmatchedPlayers={[]} />);

    expect(screen.getByText('未対戦（0名）')).toBeInTheDocument();
    expect(screen.getByText('全員対戦済みです')).toBeInTheDocument();
  });

  test('選手をクリックすると onSelectPlayer が呼ばれる', async () => {
    const onSelect = vi.fn();
    render(<UnmatchedSidebar {...defaultProps} onSelectPlayer={onSelect} />);

    await userEvent.click(screen.getByText('山田太郎'));
    expect(onSelect).toHaveBeenCalledWith('p1');
  });

  test('サイドバー選択中の選手がハイライトされる', () => {
    render(
      <UnmatchedSidebar
        {...defaultProps}
        selection={{ source: 'sidebar', playerId: 'p1' }}
      />,
    );

    const button = screen.getByText('山田太郎').closest('button');
    expect(button?.className).toContain('ring-2');
  });
});
