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
  restPlayer: null,
  isOdd: false,
  selectedPlayers: players,
  onSelectPlayer: vi.fn(),
  onClearSelection: vi.fn(),
  onSetRestPlayer: vi.fn(),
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

  test('奇数時に休み選手の選択UIが表示される', () => {
    render(<UnmatchedSidebar {...defaultProps} isOdd={true} />);

    expect(screen.getByText(/奇数です/)).toBeInTheDocument();
    expect(screen.getAllByRole('combobox').length).toBeGreaterThanOrEqual(2);
  });

  test('休み選手が設定済みの場合に表示される', () => {
    render(
      <UnmatchedSidebar
        {...defaultProps}
        isOdd={true}
        restPlayer={players[2]}
        unmatchedPlayers={players.filter((p) => p.id !== 'p3')}
      />,
    );

    expect(screen.getByText('佐藤一郎')).toBeInTheDocument();
    expect(screen.getByText('解除')).toBeInTheDocument();
  });

  test('休み選手の解除ボタンが onSetRestPlayer(null) を呼ぶ', async () => {
    const onSetRest = vi.fn();
    render(
      <UnmatchedSidebar
        {...defaultProps}
        isOdd={true}
        restPlayer={players[0]}
        onSetRestPlayer={onSetRest}
      />,
    );

    await userEvent.click(screen.getByText('解除'));
    expect(onSetRest).toHaveBeenCalledWith(null);
  });

  test('休みロックボタンをクリックすると onToggleRestLock が呼ばれる', async () => {
    const onToggleRestLock = vi.fn();
    render(
      <UnmatchedSidebar
        {...defaultProps}
        isOdd={true}
        restPlayer={players[0]}
        onToggleRestLock={onToggleRestLock}
      />,
    );

    await userEvent.click(screen.getByLabelText('休みを固定する'));
    expect(onToggleRestLock).toHaveBeenCalledTimes(1);
  });

  test('休みロック中は解除ボタンが非表示になる', () => {
    render(
      <UnmatchedSidebar
        {...defaultProps}
        isOdd={true}
        restPlayer={players[0]}
        restLocked={true}
        onToggleRestLock={vi.fn()}
      />,
    );

    expect(screen.getByLabelText('休み固定を解除')).toBeInTheDocument();
    expect(screen.queryByText('解除')).not.toBeInTheDocument();
  });

  test('休みロック中はロック領域に青いスタイルが適用される', () => {
    const { container } = render(
      <UnmatchedSidebar
        {...defaultProps}
        isOdd={true}
        restPlayer={players[0]}
        restLocked={true}
        onToggleRestLock={vi.fn()}
      />,
    );

    const restSection = container.querySelector('.bg-blue-50\\/50');
    expect(restSection).toBeInTheDocument();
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
