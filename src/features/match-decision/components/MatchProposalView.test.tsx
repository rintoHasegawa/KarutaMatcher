import { describe, test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { CONSECUTIVE_MATCH_NOTE } from '@/constants/match';

import { MatchProposalView } from './MatchProposalView';
import type { MatchProposal, MatchPlayer } from '../utils/types';

const players: MatchPlayer[] = [
  { id: 'p1', name: '山田太郎', rank: 'A', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p2', name: '鈴木花子', rank: 'B', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p3', name: '佐藤一郎', rank: 'C', grade_option_id: null, name_kana: '', is_active: true },
  { id: 'p4', name: '高橋美咲', rank: 'D', grade_option_id: null, name_kana: '', is_active: true },
];

describe('MatchProposalView', () => {
  test('ペアが表示される', () => {
    const proposal: MatchProposal = {
      pairs: [
        { player1: players[0], player2: players[1], rankDiff: 1, note: '' },
        { player1: players[2], player2: players[3], rankDiff: 1, note: '' },
      ],
      score: 20,
      restPlayer: null,
    };

    render(<MatchProposalView proposal={proposal} onSwap={vi.fn()} />);

    expect(screen.getByText('対戦案')).toBeInTheDocument();
    const diffs = screen.getAllByText('級差: 1');
    expect(diffs).toHaveLength(2);
  });

  test('連続対戦違反が強調表示される', () => {
    const proposal: MatchProposal = {
      pairs: [
        {
          player1: players[0],
          player2: players[1],
          rankDiff: 1,
          note: CONSECUTIVE_MATCH_NOTE,
        },
      ],
      score: 1000,
      restPlayer: null,
    };

    render(<MatchProposalView proposal={proposal} onSwap={vi.fn()} />);

    expect(screen.getByText(CONSECUTIVE_MATCH_NOTE)).toBeInTheDocument();
  });

  test('休み選手が表示される', () => {
    const restPlayer = { id: 'p5', name: '田中健太', rank: 'E', grade_option_id: null, name_kana: '', is_active: true };
    const proposal: MatchProposal = {
      pairs: [
        { player1: players[0], player2: players[1], rankDiff: 1, note: '' },
      ],
      score: 10,
      restPlayer,
    };

    render(<MatchProposalView proposal={proposal} onSwap={vi.fn()} />);

    expect(screen.getByText(/休み: 田中健太/)).toBeInTheDocument();
  });

  test('選手カードをクリックすると選択状態になる', async () => {
    const proposal: MatchProposal = {
      pairs: [
        { player1: players[0], player2: players[1], rankDiff: 1, note: '' },
        { player1: players[2], player2: players[3], rankDiff: 1, note: '' },
      ],
      score: 20,
      restPlayer: null,
    };

    render(<MatchProposalView proposal={proposal} onSwap={vi.fn()} />);

    // 1 人目をクリック
    await userEvent.click(screen.getByText('山田太郎', { exact: false }));
    expect(screen.getByText(/交換先の選手をクリック/)).toBeInTheDocument();
  });

  test('2 人クリックで onSwap が呼ばれる', async () => {
    const onSwap = vi.fn();
    const proposal: MatchProposal = {
      pairs: [
        { player1: players[0], player2: players[1], rankDiff: 1, note: '' },
        { player1: players[2], player2: players[3], rankDiff: 1, note: '' },
      ],
      score: 20,
      restPlayer: null,
    };

    render(<MatchProposalView proposal={proposal} onSwap={onSwap} />);

    // 山田太郎をクリック → 佐藤一郎をクリック
    const buttons = screen.getAllByRole('button');
    await userEvent.click(buttons[0]); // 山田太郎
    await userEvent.click(buttons[2]); // 佐藤一郎

    expect(onSwap).toHaveBeenCalledWith(0, 'player1', players[2].id);
  });
});
