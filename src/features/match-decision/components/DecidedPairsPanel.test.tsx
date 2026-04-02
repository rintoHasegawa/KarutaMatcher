import { describe, test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { MatchPair, MatchPlayer } from '../utils/types';

import { DecidedPairsPanel } from './DecidedPairsPanel';

const p1: MatchPlayer = { id: 'p1', name: '山田太郎', rank: 'A', grade_option_id: null, name_kana: '', is_active: true };
const p2: MatchPlayer = { id: 'p2', name: '鈴木花子', rank: 'B', grade_option_id: null, name_kana: '', is_active: true };
const p3: MatchPlayer = { id: 'p3', name: '佐藤一郎', rank: 'C', grade_option_id: null, name_kana: '', is_active: true };
const p4: MatchPlayer = { id: 'p4', name: '高橋美咲', rank: 'D', grade_option_id: null, name_kana: '', is_active: true };

const pairs: MatchPair[] = [
  { player1: p1, player2: p2, rankDiff: 1, note: '' },
  { player1: p3, player2: p4, rankDiff: 1, note: '' },
];

const defaultProps = {
  decidedPairs: [] as MatchPair[],
  lockedIndices: new Set<number>(),
  selection: null,
  restPlayer: null,
  referencePeriod: { type: 'all' as const },
  searchTimeLimit: 3000,
  unmatchedCount: 4,
  reshuffleCount: 4,
  saving: false,
  error: null,
  onSetReferencePeriod: vi.fn(),
  onSetSearchTimeLimit: vi.fn(),
  onDecide: vi.fn(),
  onSelectPairPlayer: vi.fn(),
  onSwap: vi.fn(),
  onRemovePair: vi.fn(),
  onClearAllPairs: vi.fn(),
  onToggleLock: vi.fn(),
  onReplaceFromSidebar: vi.fn(),
  onSwapWithRest: vi.fn(),
  onReplaceRestFromSidebar: vi.fn(),
  onSetRestPlayer: vi.fn(),
  onToggleRestLock: vi.fn(),
  onSelectRestPlayer: vi.fn(),
  onSave: vi.fn(),
  restLocked: false,
  isOdd: false,
};

describe('DecidedPairsPanel', () => {
  test('設定セクションが表示される', () => {
    render(<DecidedPairsPanel {...defaultProps} />);

    expect(screen.getByText('設定')).toBeInTheDocument();
  });

  test('対戦を決めるボタンが表示される', () => {
    render(<DecidedPairsPanel {...defaultProps} />);

    expect(screen.getByText('対戦を決める')).toBeInTheDocument();
  });

  test('reshuffleCount < 2 のときボタンが無効', () => {
    render(<DecidedPairsPanel {...defaultProps} reshuffleCount={1} unmatchedCount={1} />);

    expect(screen.getByText('対戦を決める')).toBeDisabled();
  });

  test('対戦を決めるボタンをクリックすると onDecide が呼ばれる', async () => {
    const onDecide = vi.fn();
    render(<DecidedPairsPanel {...defaultProps} onDecide={onDecide} />);

    await userEvent.click(screen.getByText('対戦を決める'));
    expect(onDecide).toHaveBeenCalled();
  });

  test('ペアがあるとき対戦ペアセクションが表示される', () => {
    render(<DecidedPairsPanel {...defaultProps} decidedPairs={pairs} />);

    expect(screen.getByText('対戦ペア（2組）')).toBeInTheDocument();
    expect(screen.getByText('確定・保存')).toBeInTheDocument();
  });

  test('ペアがないとき対戦ペアセクションは表示されない', () => {
    render(<DecidedPairsPanel {...defaultProps} />);

    expect(screen.queryByText(/対戦ペア/)).not.toBeInTheDocument();
    expect(screen.queryByText('確定・保存')).not.toBeInTheDocument();
  });

  test('エラーメッセージが表示される', () => {
    render(<DecidedPairsPanel {...defaultProps} error="テストエラー" />);

    expect(screen.getByText('テストエラー')).toBeInTheDocument();
  });

  test('保存中はボタンが無効', () => {
    render(<DecidedPairsPanel {...defaultProps} decidedPairs={pairs} saving={true} />);

    expect(screen.getByText('保存中...')).toBeDisabled();
  });

  test('休み選手が表示される', () => {
    render(<DecidedPairsPanel {...defaultProps} decidedPairs={pairs} restPlayer={p1} isOdd={true} />);

    expect(screen.getByText(/休み/)).toBeInTheDocument();
  });
});
