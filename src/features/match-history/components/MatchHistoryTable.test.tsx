import { describe, test, expect, vi, beforeAll } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

beforeAll(() => {
  // jsdom には dialog の showModal/close が存在しないためモック
  HTMLDialogElement.prototype.showModal = vi.fn();
  HTMLDialogElement.prototype.close = vi.fn();
});

import { MatchHistoryTable } from './MatchHistoryTable';
import type { MatchWithPlayers } from '../utils/types';
import { createMatch } from '@/test-utils/fixtures/match';
import { createPlayer } from '@/test-utils/fixtures/player';

const player1 = createPlayer({ id: 'p1', name: '山田太郎', rank: 'A' });
const player2 = createPlayer({ id: 'p2', name: '鈴木花子', rank: 'B' });
const deletedPlayer = createPlayer({
  id: 'p-del',
  name: '削除太郎',
  rank: 'C',
  deleted_at: '2026-01-01T00:00:00Z',
});

function createMatchWithPlayers(
  overrides?: Partial<MatchWithPlayers>,
): MatchWithPlayers {
  const base = createMatch(overrides);
  return {
    ...base,
    player1: player1,
    player2: player2,
    ...overrides,
  };
}

describe('MatchHistoryTable', () => {
  test('対戦データがない場合、メッセージを表示する', () => {
    render(
      <MatchHistoryTable matches={[]} isFiltered={false} onUpdateResult={vi.fn()} onDelete={vi.fn()} />,
    );
    expect(screen.getByText('対戦履歴がありません')).toBeInTheDocument();
  });

  describe('グループ表示（通常時）', () => {
    test('日付・試合番号・参加人数のグループ行が表示される', () => {
      const matches = [
        createMatchWithPlayers({ id: 'm1', date: '2026-03-15', match_no: 1, player1_id: 'p1', player2_id: 'p2' }),
      ];

      render(
        <MatchHistoryTable matches={matches} isFiltered={false} onUpdateResult={vi.fn()} onDelete={vi.fn()} />,
      );

      expect(screen.getByText('2026-03-15')).toBeInTheDocument();
      expect(screen.getByText('第1試合')).toBeInTheDocument();
      expect(screen.getByText('2人参加')).toBeInTheDocument();
    });

    test('グループをクリックすると個別ペアが展開される', async () => {
      const user = userEvent.setup();
      const matches = [
        createMatchWithPlayers({ id: 'm1', date: '2026-03-15', match_no: 1, player1_id: 'p1', player2_id: 'p2' }),
      ];

      render(
        <MatchHistoryTable matches={matches} isFiltered={false} onUpdateResult={vi.fn()} onDelete={vi.fn()} />,
      );

      // 展開前は選手名が見えない
      expect(screen.queryByText('山田太郎')).not.toBeInTheDocument();

      await user.click(screen.getByText('2026-03-15'));

      expect(screen.getByText('山田太郎')).toBeInTheDocument();
      expect(screen.getByText('鈴木花子')).toBeInTheDocument();
    });

    test('複数ペアが同じグループにまとまる', () => {
      const player3 = createPlayer({ id: 'p3', name: '佐藤次郎', rank: 'C' });
      const player4 = createPlayer({ id: 'p4', name: '高橋美咲', rank: 'D' });
      const matches = [
        createMatchWithPlayers({ id: 'm1', date: '2026-03-15', match_no: 1, player1_id: 'p1', player2_id: 'p2' }),
        { ...createMatch({ id: 'm2', date: '2026-03-15', match_no: 1, player1_id: 'p3', player2_id: 'p4' }), player1: player3, player2: player4 },
      ];

      render(
        <MatchHistoryTable matches={matches} isFiltered={false} onUpdateResult={vi.fn()} onDelete={vi.fn()} />,
      );

      // グループは1つだけ
      expect(screen.getAllByText('第1試合')).toHaveLength(1);
      expect(screen.getByText('4人参加')).toBeInTheDocument();
    });
  });

  describe('フラット表示（選手名フィルター時）', () => {
    test('日付・試合番号・選手名がフラットに表示される', () => {
      const match = createMatchWithPlayers({
        id: 'm1',
        date: '2026-03-15',
        match_no: 1,
        player1_id: 'p1',
        player2_id: 'p2',
        winner_id: 'p1',
        card_diff: 5,
      });

      render(
        <MatchHistoryTable matches={[match]} isFiltered={true} onUpdateResult={vi.fn()} onDelete={vi.fn()} />,
      );

      expect(screen.getByText('2026-03-15')).toBeInTheDocument();
      expect(screen.getByText('山田太郎')).toBeInTheDocument();
      expect(screen.getByText('鈴木花子')).toBeInTheDocument();
      expect(screen.getByText('5')).toBeInTheDocument();
    });

    test('勝者未記録の場合、選手名がハイライトされない', () => {
      const match = createMatchWithPlayers({ id: 'm1', winner_id: null, card_diff: null });

      render(
        <MatchHistoryTable matches={[match]} isFiltered={true} onUpdateResult={vi.fn()} onDelete={vi.fn()} />,
      );

      // 両選手名ともハイライトなし（bg-green-100 クラスがない）
      const player1El = screen.getByText('山田太郎');
      const player2El = screen.getByText('鈴木花子');
      expect(player1El.className).not.toContain('bg-green-100');
      expect(player2El.className).not.toContain('bg-green-100');
    });

    test('削除済み選手にラベルが表示される', () => {
      const match: MatchWithPlayers = {
        ...createMatch({ id: 'm1', player1_id: 'p-del', player2_id: 'p2' }),
        player1: deletedPlayer,
        player2: player2,
      };

      render(
        <MatchHistoryTable matches={[match]} isFiltered={true} onUpdateResult={vi.fn()} onDelete={vi.fn()} />,
      );

      expect(screen.getByText('削除太郎(削除済み)')).toBeInTheDocument();
    });

    test('編集ボタンで結果入力フォームが表示される', async () => {
      const user = userEvent.setup();
      const match = createMatchWithPlayers({ id: 'm1' });

      render(
        <MatchHistoryTable matches={[match]} isFiltered={true} onUpdateResult={vi.fn()} onDelete={vi.fn()} />,
      );

      await user.click(screen.getByRole('button', { name: '編集' }));
      expect(screen.getByLabelText('枚数差')).toBeInTheDocument();
    });

    test('削除ボタンで確認ダイアログが表示される', async () => {
      const user = userEvent.setup();
      const match = createMatchWithPlayers({ id: 'm1' });

      render(
        <MatchHistoryTable matches={[match]} isFiltered={true} onUpdateResult={vi.fn()} onDelete={vi.fn()} />,
      );

      const deleteButtons = screen.getAllByRole('button', { name: '削除' });
      await user.click(deleteButtons[0]);
      expect(screen.getByText('対戦データの削除')).toBeInTheDocument();
    });
  });
});
