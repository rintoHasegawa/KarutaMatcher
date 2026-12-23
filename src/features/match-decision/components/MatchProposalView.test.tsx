import { describe, test, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { CONSECUTIVE_MATCH_NOTE } from '@/constants/match';

import { MatchProposalView } from './MatchProposalView';
import type { MatchPair, MatchPlayer } from '../utils/types';

const players: MatchPlayer[] = [
  { id: 'p1', name: '山田太郎', rank: 'A', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p2', name: '鈴木花子', rank: 'B', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p3', name: '佐藤一郎', rank: 'C', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p4', name: '高橋美咲', rank: 'D', grade_option_id: null, name_kana: '', is_active: true },
];

const pairs: MatchPair[] = [
  { player1: players[0], player2: players[1], rankDiff: 1, note: '' },
  { player1: players[2], player2: players[3], rankDiff: 1, note: '' },
];

const defaultProps = {
  pairs,
  selection: null,
  onSelectPairPlayer: vi.fn(),
  onSwap: vi.fn(),
};

describe('MatchProposalView', () => {
  test('ペアが表示される', () => {
    render(<MatchProposalView {...defaultProps} />);

    const diffs = screen.getAllByText('級差1');
    expect(diffs).toHaveLength(2);
  });

  test('連続対戦違反が強調表示される', () => {
    const violationPairs: MatchPair[] = [
      {
        player1: players[0],
        player2: players[1],
        rankDiff: 1,
        note: CONSECUTIVE_MATCH_NOTE,
      },
    ];

    render(<MatchProposalView {...defaultProps} pairs={violationPairs} />);

    expect(screen.getByText(CONSECUTIVE_MATCH_NOTE)).toBeInTheDocument();
  });

  // 仕様（Issue #237）: スマホ幅で「連続対戦（止むを得ず）」付きのペアの行がはみ出さない（収まらない分は折り返す）．
  // jsdom ではレイアウトを測れないため，行が折り返す指定であることだけを確かめる
  test('連続対戦違反の付いたペアの行は折り返せる（はみ出さない）', () => {
    const violationPairs: MatchPair[] = [
      { player1: players[0], player2: players[1], rankDiff: 1, note: CONSECUTIVE_MATCH_NOTE },
    ];

    render(<MatchProposalView {...defaultProps} pairs={violationPairs} />);

    const row = screen.getByText(CONSECUTIVE_MATCH_NOTE).closest('[data-pair-card]') as HTMLElement;
    expect(row).not.toBeNull();
    expect(row).toHaveClass('flex-wrap');
    expect(row).toHaveClass('max-w-full');
  });

  test('選手カードをクリックで onSelectPairPlayer が呼ばれる', async () => {
    const onSelect = vi.fn();

    render(<MatchProposalView {...defaultProps} onSelectPairPlayer={onSelect} />);

    await userEvent.click(screen.getByText('山田太郎', { exact: false }));
    expect(onSelect).toHaveBeenCalledWith(0, 'player1', 'p1');
  });

  test('削除ボタンが onRemovePair を呼ぶ', async () => {
    const onRemove = vi.fn();

    render(<MatchProposalView {...defaultProps} onRemovePair={onRemove} />);

    const removeButtons = screen.getAllByLabelText('ペアを解除');
    expect(removeButtons).toHaveLength(2);

    await userEvent.click(removeButtons[0]);
    expect(onRemove).toHaveBeenCalledWith(0);
  });

  test('固定トグルが onToggleLock を呼ぶ', async () => {
    const onToggle = vi.fn();
    const locked = new Set([0]);

    render(
      <MatchProposalView
        {...defaultProps}
        lockedIndices={locked}
        onToggleLock={onToggle}
      />,
    );

    const lockButtons = screen.getAllByLabelText(/固定/);
    expect(lockButtons).toHaveLength(2);

    await userEvent.click(lockButtons[0]);
    expect(onToggle).toHaveBeenCalledWith(0);

    await userEvent.click(lockButtons[1]);
    expect(onToggle).toHaveBeenCalledWith(1);
  });
});

describe('MatchProposalView から参加者を外す', () => {
  test.each([
    ['左の選手', '山田太郎', 'p1', new Set<number>()],
    ['右の選手', '鈴木花子', 'p2', new Set<number>()],
    ['固定中のペアの選手', '山田太郎', 'p1', new Set([0])],
  ])('%sをメニューから外せる', async (_label, name, id, lockedIndices) => {
    const onRemoveParticipant = vi.fn();
    render(<MatchProposalView {...defaultProps} lockedIndices={lockedIndices} onRemoveParticipant={onRemoveParticipant} />);
    fireEvent.contextMenu(screen.getByText(name, { exact: false }));
    await userEvent.click(screen.getByRole('button', { name: '参加から外す' }));
    expect(onRemoveParticipant.mock.calls).toEqual([[id]]);
  });
});
