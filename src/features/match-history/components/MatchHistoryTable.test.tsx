import { describe, test, expect } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithAuth } from '@/test-utils/auth';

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
    renderWithAuth(
      <MatchHistoryTable matches={[]} isFiltered={false} />,
    );
    expect(screen.getByText('対戦履歴がありません')).toBeInTheDocument();
  });

  describe('グループ表示（通常時）', () => {
    test('日付・試合番号・参加人数のグループ行が表示される', () => {
      const matches = [
        createMatchWithPlayers({ id: 'm1', date: '2026-03-15', match_no: 1, player1_id: 'p1', player2_id: 'p2' }),
      ];

      renderWithAuth(
        <MatchHistoryTable matches={matches} isFiltered={false} />,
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

      renderWithAuth(
        <MatchHistoryTable matches={matches} isFiltered={false} />,
      );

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

      renderWithAuth(
        <MatchHistoryTable matches={matches} isFiltered={false} />,
      );

      expect(screen.getAllByText('第1試合')).toHaveLength(1);
      expect(screen.getByText('4人参加')).toBeInTheDocument();
    });

    test('編集リンクが表示される', () => {
      const matches = [
        createMatchWithPlayers({ id: 'm1', date: '2026-03-15', match_no: 1, player1_id: 'p1', player2_id: 'p2' }),
      ];

      renderWithAuth(
        <MatchHistoryTable matches={matches} isFiltered={false} />,
      );

      const editLink = screen.getByText('編集');
      expect(editLink).toBeInTheDocument();
      // 複数かるた会対応で編集リンクは org スコープのパス（/o/<orgId>/...）になる。
      // renderWithAuth の既定 org は 'test-org-id'。
      expect(editLink.closest('a')).toHaveAttribute(
        'href',
        '/o/test-org-id/history/2026-03-15/1/edit',
      );
    });
    // 仕様（SPEC_01「試合ロック（保護）」）: ロック中は編集ページへの遷移を無効化する
    describe('編集リンクと保護', () => {
      test('保護中の試合では編集リンクをクリックしても遷移しない（既定動作が取り消される）', () => {
        const matches = [
          createMatchWithPlayers({ id: 'm1', date: '2026-03-15', match_no: 1, player1_id: 'p1', player2_id: 'p2', is_locked: true }),
        ];
        renderWithAuth(<MatchHistoryTable matches={matches} isFiltered={false} />);

        const editLink = screen.getByText('編集').closest('a')!;
        expect(editLink).toHaveAttribute('href', '/o/test-org-id/history/2026-03-15/1/edit');
        // fireEvent は preventDefault された場合に false を返す
        expect(fireEvent.click(editLink)).toBe(false);
        // クリックがグループ行に伝わらず，展開もされない
        expect(screen.queryByText('山田太郎')).not.toBeInTheDocument();
      });

      test('保護中でない試合では編集リンクのクリックでグループが展開されない（行のクリックに伝わらない）', () => {
        const matches = [
          createMatchWithPlayers({ id: 'm1', date: '2026-03-15', match_no: 1, player1_id: 'p1', player2_id: 'p2', is_locked: false }),
        ];
        renderWithAuth(<MatchHistoryTable matches={matches} isFiltered={false} />);

        const editLink = screen.getByText('編集').closest('a')!;
        // jsdom は文書間の遷移を実装していないため，伝播の最後で既定動作だけを止める
        const stopNavigation = (e: Event) => e.preventDefault();
        document.addEventListener('click', stopNavigation);
        try {
          fireEvent.click(editLink);
        } finally {
          document.removeEventListener('click', stopNavigation);
        }
        expect(screen.queryByText('山田太郎')).not.toBeInTheDocument();
      });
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

      renderWithAuth(
        <MatchHistoryTable matches={[match]} isFiltered={true} />,
      );

      expect(screen.getByText('2026-03-15')).toBeInTheDocument();
      expect(screen.getByText('山田太郎')).toBeInTheDocument();
      expect(screen.getByText('鈴木花子')).toBeInTheDocument();
      expect(screen.getByText('5')).toBeInTheDocument();
    });

    test('勝者未記録の場合、選手名がハイライトされない', () => {
      const match = createMatchWithPlayers({ id: 'm1', winner_id: null, card_diff: null });

      renderWithAuth(
        <MatchHistoryTable matches={[match]} isFiltered={true} />,
      );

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

      renderWithAuth(
        <MatchHistoryTable matches={[match]} isFiltered={true} />,
      );

      expect(screen.getByText('削除太郎(削除済み)')).toBeInTheDocument();
    });
  });
});
