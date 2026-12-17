import { describe, test, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { MATCH_NO_MESSAGES } from '@/constants/messages';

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
  // Issue #192: 「対戦を決める」画面の上部に日付と次に保存される試合番号を表示する
  describe('日付・試合番号バナー', () => {
    test('日付と「第N試合」が表示される', () => {
      render(<DecidedPairsPanel {...defaultProps} today="2026-04-01" nextMatchNo={3} />);

      expect(screen.getByText('2026-04-01')).toBeInTheDocument();
      expect(screen.getByText('第3試合')).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    test('番号が未取得（null）のときは日付だけを表示する', () => {
      render(<DecidedPairsPanel {...defaultProps} today="2026-04-01" nextMatchNo={null} />);

      expect(screen.getByText('2026-04-01')).toBeInTheDocument();
      expect(screen.queryByText(/第\d+試合/)).not.toBeInTheDocument();
    });

    test('番号の取得に失敗したら日付バナー内に alert でエラーを表示し，番号は出さない', () => {
      render(
        <DecidedPairsPanel
          {...defaultProps}
          today="2026-04-01"
          nextMatchNo={null}
          matchNoError={MATCH_NO_MESSAGES.fetchFailed}
        />,
      );

      const alert = screen.getByRole('alert');
      expect(alert).toHaveTextContent(MATCH_NO_MESSAGES.fetchFailed);
      const banner = screen.getByText('2026-04-01').parentElement as HTMLElement;
      expect(within(banner).getByRole('alert')).toBe(alert);
      expect(screen.queryByText(/第\d+試合/)).not.toBeInTheDocument();
    });

    // 仕様（Issue #224）: 今日が未確定（null．サーバー描画中）の間は日付・試合番号を出さない
    test('今日が未確定（null）のときは日付も試合番号も表示しない', () => {
      render(<DecidedPairsPanel {...defaultProps} today={null} nextMatchNo={3} />);

      expect(screen.queryByText(/\d{4}-\d{2}-\d{2}/)).not.toBeInTheDocument();
      expect(screen.queryByText(/第\d+試合/)).not.toBeInTheDocument();
    });

    test('matchNoError が null なら alert を出さない', () => {
      render(
        <DecidedPairsPanel {...defaultProps} today="2026-04-01" nextMatchNo={2} matchNoError={null} />,
      );

      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });
  });
});
