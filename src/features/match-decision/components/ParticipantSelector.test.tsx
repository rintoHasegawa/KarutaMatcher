import { describe, test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { ParticipantSelector } from './ParticipantSelector';
import type { MatchPlayer } from '../utils/types';

const players: MatchPlayer[] = [
  { id: 'p1', name: '山田太郎', rank: 'A', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p2', name: '鈴木花子', rank: 'B', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p3', name: '佐藤一郎', rank: 'C', grade_option_id: null, name_kana: '', is_active: true },
];

describe('ParticipantSelector', () => {
  const defaultProps = {
    players,
    selectedIds: new Set<string>(),
    onToggle: vi.fn(),
    onSelectAll: vi.fn(),
    onDeselectAll: vi.fn(),
  };

  test('全選手が未参加パネルに表示される', () => {
    render(<ParticipantSelector {...defaultProps} />);
    expect(screen.getByText('山田太郎')).toBeInTheDocument();
    expect(screen.getByText('鈴木花子')).toBeInTheDocument();
    expect(screen.getByText('佐藤一郎')).toBeInTheDocument();
    expect(screen.getByText('未参加（3）')).toBeInTheDocument();
  });

  test('選択済み選手が参加パネルに表示される', () => {
    render(
      <ParticipantSelector {...defaultProps} selectedIds={new Set(['p1', 'p2'])} />,
    );
    expect(screen.getByText('参加（2）')).toBeInTheDocument();
    expect(screen.getByText('未参加（1）')).toBeInTheDocument();
    expect(screen.getByText('2 / 3 人選択中')).toBeInTheDocument();
  });

  test('全選択ボタンが動作する', async () => {
    const onSelectAll = vi.fn();
    render(<ParticipantSelector {...defaultProps} onSelectAll={onSelectAll} />);
    await userEvent.click(screen.getByText('全選択'));
    expect(onSelectAll).toHaveBeenCalled();
  });

  test('全解除ボタンが動作する', async () => {
    const onDeselectAll = vi.fn();
    render(<ParticipantSelector {...defaultProps} onDeselectAll={onDeselectAll} />);
    await userEvent.click(screen.getByText('全解除'));
    expect(onDeselectAll).toHaveBeenCalled();
  });

  test('検索で選手をフィルタできる', async () => {
    render(<ParticipantSelector {...defaultProps} />);
    const input = screen.getByPlaceholderText('選手を検索...');
    await userEvent.type(input, '山田');
    expect(screen.getByText('山田太郎')).toBeInTheDocument();
    expect(screen.queryByText('鈴木花子')).not.toBeInTheDocument();
  });

  test('未参加の選手をクリックすると onToggle が呼ばれる', async () => {
    const onToggle = vi.fn();
    render(<ParticipantSelector {...defaultProps} onToggle={onToggle} />);
    await userEvent.click(screen.getByText('山田太郎'));
    expect(onToggle).toHaveBeenCalledWith('p1');
  });

  test('参加の選手をクリックすると onToggle が呼ばれる', async () => {
    const onToggle = vi.fn();
    render(
      <ParticipantSelector
        {...defaultProps}
        selectedIds={new Set(['p1'])}
        onToggle={onToggle}
      />,
    );
    await userEvent.click(screen.getByText('山田太郎'));
    expect(onToggle).toHaveBeenCalledWith('p1');
  });
});
