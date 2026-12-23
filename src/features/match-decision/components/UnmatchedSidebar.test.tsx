import { describe, test, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { PAIR_DRAG_TYPE } from '@/constants/team-match';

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

describe('UnmatchedSidebar から参加者を外す', () => {
  test('× を押すとその選手を外し，選手の選択はしない', async () => {
    const onRemoveParticipant = vi.fn();
    const onSelectPlayer = vi.fn();
    render(<UnmatchedSidebar {...defaultProps} onSelectPlayer={onSelectPlayer} onRemoveParticipant={onRemoveParticipant} />);
    await userEvent.click(screen.getByRole('button', { name: '鈴木花子を参加から外す' }));
    expect(onRemoveParticipant.mock.calls).toEqual([['p2']]);
    expect(onSelectPlayer).not.toHaveBeenCalled();
  });

  test('右クリックのメニューからも外せ，希望の項目もある', async () => {
    const onRemoveParticipant = vi.fn();
    render(<UnmatchedSidebar {...defaultProps} onRemoveParticipant={onRemoveParticipant} />);
    fireEvent.contextMenu(screen.getByText('山田太郎'));
    expect(screen.getByRole('button', { name: '希望なし' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '参加から外す' }));
    expect(onRemoveParticipant.mock.calls).toEqual([['p1']]);
  });

  test('参加者が 0 人なら「全員対戦済み」ではなく，参加者を選ぶ案内を出す', () => {
    const { rerender } = render(<UnmatchedSidebar {...defaultProps} unmatchedPlayers={[]} participantCount={0} />);
    expect(screen.getByText(/参加者がいません/)).toBeInTheDocument();
    expect(screen.queryByText('全員対戦済みです')).not.toBeInTheDocument();

    rerender(<UnmatchedSidebar {...defaultProps} unmatchedPlayers={[]} participantCount={2} />);
    expect(screen.getByText('全員対戦済みです')).toBeInTheDocument();
  });
});

describe('UnmatchedSidebar のドラッグ＆ドロップ', () => {
  const card = () => screen.getByText('山田太郎').closest('button')!;

  test('ペアの選手のドラッグは受け取り（preventDefault する），落とすとその選手と入れ替える', () => {
    const onReplaceFromPair = vi.fn();
    render(<UnmatchedSidebar {...defaultProps} onReplaceFromPair={onReplaceFromPair} />);
    const dt = {
      types: ['text/plain'],
      getData: () => JSON.stringify({ playerId: 'x', source: 'pair', pairIndex: 1, position: 'player1' }),
      dropEffect: '',
    };
    expect(fireEvent.dragOver(card(), { dataTransfer: dt })).toBe(false);
    expect(dt.dropEffect).toBe('move');
    fireEvent.drop(card(), { dataTransfer: dt });
    expect(onReplaceFromPair).toHaveBeenCalledWith(1, 'player1', 'p1', 'x');
  });

  test('ペアごとのドラッグは受け取らない（preventDefault しない）', () => {
    render(<UnmatchedSidebar {...defaultProps} onReplaceFromPair={vi.fn()} />);
    const dt = { types: [PAIR_DRAG_TYPE], getData: () => '0', dropEffect: '' };
    expect(fireEvent.dragOver(card(), { dataTransfer: dt })).toBe(true);
    expect(dt.dropEffect).toBe('');
  });
});
