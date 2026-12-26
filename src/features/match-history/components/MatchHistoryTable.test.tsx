import { describe, test, expect, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithAuth } from '@/test-utils/auth';

import { MatchHistoryTable } from './MatchHistoryTable';
import type { MatchWithPlayers } from '../utils/types';
import type { RestPlayerMap } from '../hooks/use-match-history-page';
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

  // 仕様（SPEC_01「試合ロック（保護）」・Issue #165）: 保護中は編集ページへ遷移せず，押しても試合が開閉しない．
  // 鍵ボタン・編集リンクの操作（クリック・キーボード）は見出し行の開閉に伝わらない
  describe('保護中の編集リンク・鍵ボタンの操作（Issue #165）', () => {
    function renderOneMatch(isLocked: boolean, onToggleLock = vi.fn().mockResolvedValue(undefined)) {
      const matches = [
        createMatchWithPlayers({ id: 'm1', date: '2026-03-15', match_no: 2, player1_id: 'p1', player2_id: 'p2', is_locked: isLocked }),
      ];
      renderWithAuth(<MatchHistoryTable matches={matches} isFiltered={false} onToggleLock={onToggleLock} />);
      return { onToggleLock, editLink: screen.getByText('編集').closest('a')! };
    }

    test('保護中の編集リンクは aria-disabled="true" を持つ', () => {
      const { editLink } = renderOneMatch(true);
      expect(editLink).toHaveAttribute('aria-disabled', 'true');
    });

    test('保護していない編集リンクは aria-disabled を持たず，href どおりの編集ページを指す', () => {
      const { editLink } = renderOneMatch(false);
      expect(editLink).not.toHaveAttribute('aria-disabled');
      expect(editLink).toHaveAttribute('href', '/o/test-org-id/history/2026-03-15/2/edit');
    });

    test('保護中の編集リンクをクリックしても，遷移せず試合も開かない', async () => {
      const user = userEvent.setup();
      const { editLink } = renderOneMatch(true);
      await user.click(editLink);
      expect(screen.queryByText('山田太郎')).not.toBeInTheDocument();
      // 既定動作（遷移）が取り消されている
      expect(fireEvent.click(editLink)).toBe(false);
      expect(screen.queryByText('山田太郎')).not.toBeInTheDocument();
    });

    test.each([true, false])('編集リンク上で Enter を押しても見出し行は開閉しない（保護中=%s）', (isLocked) => {
      const { editLink } = renderOneMatch(isLocked);
      fireEvent.keyDown(editLink, { key: 'Enter' });
      expect(screen.queryByText('山田太郎')).not.toBeInTheDocument();
    });

    test('保護中の編集リンクにフォーカスして Enter を押しても試合が開かない', async () => {
      const user = userEvent.setup();
      const { editLink } = renderOneMatch(true);
      editLink.focus();
      await user.keyboard('{Enter}');
      expect(screen.queryByText('山田太郎')).not.toBeInTheDocument();
    });

    test('見出し行そのものは Enter で開閉できる（伝播を止めたのは子の操作だけ）', () => {
      renderOneMatch(true);
      const header = screen.getByText('第2試合').closest('[role="button"]')!;
      fireEvent.keyDown(header, { key: 'Enter' });
      expect(screen.getByText('山田太郎')).toBeInTheDocument();
      fireEvent.keyDown(header, { key: ' ' });
      expect(screen.queryByText('山田太郎')).not.toBeInTheDocument();
    });

    test('保護していない試合の鍵ボタンをクリックすると保護する（onToggleLock に true）．試合は開かない', async () => {
      const user = userEvent.setup();
      const { onToggleLock } = renderOneMatch(false);
      await user.click(screen.getByRole('button', { name: '保護する' }));
      expect(onToggleLock).toHaveBeenCalledTimes(1);
      expect(onToggleLock).toHaveBeenCalledWith('2026-03-15', 2, true);
      expect(screen.queryByText('山田太郎')).not.toBeInTheDocument();
    });

    test('保護中の試合の鍵ボタンをクリックすると保護を解除する（onToggleLock に false）', async () => {
      const user = userEvent.setup();
      const { onToggleLock } = renderOneMatch(true);
      await user.click(screen.getByRole('button', { name: '保護を解除' }));
      expect(onToggleLock).toHaveBeenCalledWith('2026-03-15', 2, false);
    });

    test.each(['{Enter}', ' '])('鍵ボタンにフォーカスして %s を押すと保護が切り替わり，試合は開閉しない', async (key) => {
      const user = userEvent.setup();
      const { onToggleLock } = renderOneMatch(false);
      screen.getByRole('button', { name: '保護する' }).focus();
      await user.keyboard(key);
      expect(onToggleLock).toHaveBeenCalledTimes(1);
      expect(onToggleLock).toHaveBeenCalledWith('2026-03-15', 2, true);
      expect(screen.queryByText('山田太郎')).not.toBeInTheDocument();
    });

    test('日ごと表示でも，鍵ボタンの Enter で保護が切り替わり試合は開閉しない', async () => {
      const user = userEvent.setup();
      const { onToggleLock } = renderOneMatch(false);
      await user.click(screen.getByRole('button', { name: '日ごと' }));
      await user.click(screen.getByText('2026-03-15'));
      screen.getByRole('button', { name: '保護する' }).focus();
      await user.keyboard('{Enter}');
      expect(onToggleLock).toHaveBeenCalledWith('2026-03-15', 2, true);
      expect(screen.queryByText('山田太郎')).not.toBeInTheDocument();
    });

    test('viewer には鍵ボタン・編集リンクが表示されない', () => {
      const matches = [createMatchWithPlayers({ id: 'm1', is_locked: true })];
      renderWithAuth(<MatchHistoryTable matches={matches} isFiltered={false} />, { session: { role: 'viewer' } });
      expect(screen.queryByText('編集')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '保護を解除' })).not.toBeInTheDocument();
    });
  });

  // Issue #165: 640px 未満のカード表示でも全ての項目の内容が読める．
  // jsdom では CSS の切り替えが効かないため，表示する内容（ペアごとの項目）を検証する（レイアウトはブラウザ検証で確認済み）
  describe('ペアごとの内容（展開時・絞り込み時）', () => {
    const player3 = createPlayer({ id: 'p3', name: '佐藤次郎', rank: 'C' });
    const player4 = createPlayer({ id: 'p4', name: '高橋美咲', rank: 'D' });

    function buildPairs(): MatchWithPlayers[] {
      return [
        createMatchWithPlayers({
          id: 'm1', date: '2026-03-15', match_no: 1, player1_id: 'p1', player2_id: 'p2',
          winner_id: 'p2', card_diff: 5, note: '運命戦',
        }),
        {
          ...createMatch({
            id: 'm2', date: '2026-03-15', match_no: 1, player1_id: 'p3', player2_id: 'p4',
            winner_id: null, card_diff: null, note: '',
          }),
          player1: player3,
          player2: player4,
        },
      ];
    }

    /** tbody の行（ペア）を取得する．表示順は渡した順 */
    function getPairRows(): HTMLElement[] {
      return screen.getAllByRole('row').filter((row) => row.closest('tbody'));
    }

    function assertPairContents(rows: HTMLElement[]) {
      expect(rows).toHaveLength(2);
      const [recorded, unrecorded] = rows;

      // 記録済みのペア: 選手名・勝者の印・枚数差・備考
      const r = within(recorded);
      expect(r.getByText('山田太郎')).toBeInTheDocument();
      expect(r.getByText('鈴木花子')).toBeInTheDocument();
      // 「勝ち」の印は勝者（選手2）の項目にだけ付く
      expect(r.getAllByText('勝ち')).toHaveLength(1);
      expect(r.getByText('勝ち').closest('td')).toBe(r.getByText('鈴木花子').closest('td'));
      expect(r.getByText('鈴木花子').closest('.bg-green-100')).not.toBeNull();
      expect(r.getByText('山田太郎').closest('.bg-green-100')).toBeNull();
      expect(recorded.textContent).toContain('5枚');
      expect(r.getByText('運命戦')).toBeInTheDocument();
      // 勝者が記録済みのときは勝敗の未記録表示を出さない
      expect(r.queryByText('勝敗')).not.toBeInTheDocument();

      // 未記録のペア: 勝敗・枚数差が未記録と分かる．勝ちの印は無い
      const u = within(unrecorded);
      expect(u.getByText('佐藤次郎')).toBeInTheDocument();
      expect(u.getByText('高橋美咲')).toBeInTheDocument();
      expect(u.queryByText('勝ち')).not.toBeInTheDocument();
      expect(u.getByText('勝敗').closest('td')!.textContent).toContain('未記録');
      expect(u.getByText('枚数差').closest('td')!.textContent).toContain('未記録');
      expect(u.getByText('備考').closest('td')!.textContent).toContain('-');
    }

    test('試合を展開すると，ペアごとに選手名・勝者の印・枚数差・備考が出る', async () => {
      const user = userEvent.setup();
      renderWithAuth(<MatchHistoryTable matches={buildPairs()} isFiltered={false} />);
      await user.click(screen.getByText('第1試合'));
      assertPairContents(getPairRows());
    });

    test('展開したペアは API が返した順（id 順）に並ぶ', async () => {
      const user = userEvent.setup();
      renderWithAuth(<MatchHistoryTable matches={buildPairs()} isFiltered={false} />);
      await user.click(screen.getByText('第1試合'));
      const rows = getPairRows();
      expect(rows[0].textContent).toContain('山田太郎');
      expect(rows[1].textContent).toContain('佐藤次郎');
    });

    test('選手名で絞り込んだときも，ペアごとに日付・試合・選手名・勝者の印・枚数差・備考が出る', () => {
      renderWithAuth(<MatchHistoryTable matches={buildPairs()} isFiltered={true} />);
      const rows = getPairRows();
      assertPairContents(rows);
      for (const row of rows) {
        expect(within(row).getByText('2026-03-15')).toBeInTheDocument();
        expect(within(row).getByText('試合', { selector: 'span.w-12' }).closest('td')!.textContent).toContain('第1試合');
      }
    });

    test('展開したペアの表では日付・試合の項目は出さない（見出し行に出ているため）', async () => {
      const user = userEvent.setup();
      renderWithAuth(<MatchHistoryTable matches={buildPairs()} isFiltered={false} />);
      await user.click(screen.getByText('第1試合'));
      const [first] = getPairRows();
      expect(within(first).queryByText('日付')).not.toBeInTheDocument();
      expect(within(first).queryByText('2026-03-15')).not.toBeInTheDocument();
    });

    test('枚数差が 0 でも未記録扱いにせず「0枚」と出す', async () => {
      const user = userEvent.setup();
      const matches = [createMatchWithPlayers({ id: 'm1', player1_id: 'p1', player2_id: 'p2', winner_id: 'p1', card_diff: 0 })];
      renderWithAuth(<MatchHistoryTable matches={matches} isFiltered={false} />);
      await user.click(screen.getByText('第1試合'));
      const [row] = getPairRows();
      const cardDiffCell = within(row).getByText('枚数差').closest('td')!;
      expect(cardDiffCell.textContent).toContain('0枚');
      expect(cardDiffCell.textContent).not.toContain('未記録');
    });

    test('削除済み選手が勝者でもカードに「勝ち」の印と削除済みの表示が出る', () => {
      const match: MatchWithPlayers = {
        ...createMatch({ id: 'm1', player1_id: 'p-del', player2_id: 'p2', winner_id: 'p-del', card_diff: 3 }),
        player1: deletedPlayer,
        player2: player2,
      };
      renderWithAuth(<MatchHistoryTable matches={[match]} isFiltered={true} />);
      const [row] = getPairRows();
      const cell = within(row).getByText('削除太郎(削除済み)').closest('td')!;
      expect(within(cell).getByText('勝ち')).toBeInTheDocument();
    });
  });

  // 仕様（SPEC_01「対戦履歴閲覧」/ Issue #173）: 削除済み選手は「山田太郎(削除済み)」（半角括弧）で表示し，
  // 「不明」とは表示しない
  describe('削除済みの選手の表示（Issue #173）', () => {
    function restMap(entries: [string, { playerId: string; name: string; deleted: boolean }][]): RestPlayerMap {
      return new Map(entries);
    }

    test('展開したペアで削除済みの選手（勝者を含む）に半角の (削除済み) が付き，「不明」は出ない', async () => {
      const user = userEvent.setup();
      const match: MatchWithPlayers = {
        ...createMatch({ id: 'm1', date: '2026-03-15', match_no: 1, player1_id: 'p-del', player2_id: 'p2', winner_id: 'p-del', card_diff: 2 }),
        player1: deletedPlayer,
        player2: player2,
      };
      renderWithAuth(<MatchHistoryTable matches={[match]} isFiltered={false} />);

      await user.click(screen.getByText('2026-03-15'));

      const label = screen.getByText('削除太郎(削除済み)');
      expect(label).toBeInTheDocument();
      expect(label.className).toContain('text-gray-400');
      expect(screen.queryByText(/不明/)).not.toBeInTheDocument();
      expect(screen.queryByText(/（削除済み）/)).not.toBeInTheDocument();
    });

    test('休みの削除済みの選手は「休み: 名前(削除済み)」と半角で表示する', async () => {
      const user = userEvent.setup();
      const matches = [
        createMatchWithPlayers({ id: 'm1', date: '2026-03-15', match_no: 1, player1_id: 'p1', player2_id: 'p2' }),
      ];
      renderWithAuth(
        <MatchHistoryTable
          matches={matches}
          isFiltered={false}
          restPlayerMap={restMap([['2026-03-15:1', { playerId: 'p-del', name: '削除太郎', deleted: true }]])}
        />,
      );

      await user.click(screen.getByText('2026-03-15'));

      const restSpan = screen.getByText('削除太郎(削除済み)');
      expect(restSpan.parentElement?.textContent).toBe('休み: 削除太郎(削除済み)');
      expect(restSpan.className).toContain('text-gray-400');
      expect(screen.queryByText(/（削除済み）/)).not.toBeInTheDocument();
      expect(screen.queryByText(/不明/)).not.toBeInTheDocument();
    });

    test('削除されていない休みの選手には (削除済み) を付けない', async () => {
      const user = userEvent.setup();
      const matches = [
        createMatchWithPlayers({ id: 'm1', date: '2026-03-15', match_no: 1, player1_id: 'p1', player2_id: 'p2' }),
      ];
      renderWithAuth(
        <MatchHistoryTable
          matches={matches}
          isFiltered={false}
          restPlayerMap={restMap([['2026-03-15:1', { playerId: 'p3', name: '佐藤次郎', deleted: false }]])}
        />,
      );

      await user.click(screen.getByText('2026-03-15'));

      expect(screen.getByText('佐藤次郎').parentElement?.textContent).toBe('休み: 佐藤次郎');
      expect(screen.queryByText(/削除済み/)).not.toBeInTheDocument();
    });
  });

  // 仕様（SPEC_01「対戦履歴閲覧」）: 参加人数はペアの選手に休みの選手を加えて数える．
  // 日ごと表示でも休みを含め，その日のペア・休みを通して重複なしで数える
  describe('参加人数に休みの選手を含める', () => {
    const p3 = createPlayer({ id: 'p3', name: '佐藤次郎', rank: 'C' });
    const p4 = createPlayer({ id: 'p4', name: '高橋美咲', rank: 'D' });
    const p5 = createPlayer({ id: 'p5', name: '伊藤五郎', rank: 'E' });

    function pair(id: string, matchNo: number, a: typeof player1, b: typeof player1, date = '2026-03-15'): MatchWithPlayers {
      return { ...createMatch({ id, date, match_no: matchNo, player1_id: a.id, player2_id: b.id }), player1: a, player2: b };
    }

    test('休みが記録されている試合は「N人参加」が 1 人多くなる', () => {
      const matches = [pair('m1', 1, player1, player2), pair('m2', 1, p3, p4)];
      const rests: RestPlayerMap = new Map([['2026-03-15:1', { playerId: 'p5', name: '伊藤五郎', deleted: false }]]);

      renderWithAuth(<MatchHistoryTable matches={matches} isFiltered={false} restPlayerMap={rests} />);

      expect(screen.getByText('5人参加')).toBeInTheDocument();
    });

    test('休みの無い試合の人数は変わらない（他の試合の休みを数えない）', () => {
      const matches = [pair('m1', 1, player1, player2), pair('m2', 2, player1, player2)];
      const rests: RestPlayerMap = new Map([['2026-03-15:1', { playerId: 'p5', name: '伊藤五郎', deleted: false }]]);

      renderWithAuth(<MatchHistoryTable matches={matches} isFiltered={false} restPlayerMap={rests} />);

      expect(screen.getByText('3人参加')).toBeInTheDocument(); // 第1試合: 2 + 休み 1
      expect(screen.getByText('2人参加')).toBeInTheDocument(); // 第2試合: 休み無し
    });

    test('休みの選手が削除済みでも参加人数に数える', () => {
      const matches = [pair('m1', 1, player1, player2)];
      const rests: RestPlayerMap = new Map([['2026-03-15:1', { playerId: 'p-del', name: '削除太郎', deleted: true }]]);

      renderWithAuth(<MatchHistoryTable matches={matches} isFiltered={false} restPlayerMap={rests} />);

      expect(screen.getByText('3人参加')).toBeInTheDocument();
    });

    test('日ごと表示の人数は休みを含め，同じ日の別の試合のペアにいる休みの選手を重複して数えない', async () => {
      const user = userEvent.setup();
      // 第1試合: p1-p2, p3-p4, 休み p5 / 第2試合: p5-p1, p2-p3, 休み p4
      // → その日の参加者は p1〜p5 の 5 人
      const matches = [
        pair('m1', 1, player1, player2),
        pair('m2', 1, p3, p4),
        pair('m3', 2, p5, player1),
        pair('m4', 2, player2, p3),
      ];
      const rests: RestPlayerMap = new Map([
        ['2026-03-15:1', { playerId: 'p5', name: '伊藤五郎', deleted: false }],
        ['2026-03-15:2', { playerId: 'p4', name: '高橋美咲', deleted: false }],
      ]);

      renderWithAuth(<MatchHistoryTable matches={matches} isFiltered={false} restPlayerMap={rests} />);
      await user.click(screen.getByRole('button', { name: '日ごと' }));

      const dateHeader = screen.getByText('2026-03-15').closest('button')!;
      expect(within(dateHeader).getByText('2試合')).toBeInTheDocument();
      expect(within(dateHeader).getByText('5人参加')).toBeInTheDocument();
    });

    test('日ごと表示で休みの選手がその日どのペアにもいなければ 1 人として加える', async () => {
      const user = userEvent.setup();
      const matches = [pair('m1', 1, player1, player2), pair('m2', 2, player1, player2)];
      const rests: RestPlayerMap = new Map([
        ['2026-03-15:1', { playerId: 'p5', name: '伊藤五郎', deleted: false }],
        ['2026-03-15:2', { playerId: 'p5', name: '伊藤五郎', deleted: false }],
      ]);

      renderWithAuth(<MatchHistoryTable matches={matches} isFiltered={false} restPlayerMap={rests} />);
      await user.click(screen.getByRole('button', { name: '日ごと' }));

      const dateHeader = screen.getByText('2026-03-15').closest('button')!;
      expect(within(dateHeader).getByText('3人参加')).toBeInTheDocument();
    });

    test('日ごと表示で別の日の休みは数えない', async () => {
      const user = userEvent.setup();
      const matches = [pair('m1', 1, player1, player2, '2026-03-15'), pair('m2', 1, player1, player2, '2026-03-16')];
      const rests: RestPlayerMap = new Map([['2026-03-16:1', { playerId: 'p5', name: '伊藤五郎', deleted: false }]]);

      renderWithAuth(<MatchHistoryTable matches={matches} isFiltered={false} restPlayerMap={rests} />);
      await user.click(screen.getByRole('button', { name: '日ごと' }));

      expect(within(screen.getByText('2026-03-15').closest('button')!).getByText('2人参加')).toBeInTheDocument();
      expect(within(screen.getByText('2026-03-16').closest('button')!).getByText('3人参加')).toBeInTheDocument();
    });
  });
});

// Issue #207: 試合ごとに団体戦（チーム名・人数・全体の勝敗）と個人戦に分けて表示する
describe('MatchHistoryTable の団体戦', () => {
  const p3 = createPlayer({ id: 'p3', name: '佐藤次郎', rank: 'C' });
  const p4 = createPlayer({ id: 'p4', name: '高橋美咲', rank: 'D' });
  const p5 = createPlayer({ id: 'p5', name: '田中健太', rank: 'E' });
  const p6 = createPlayer({ id: 'p6', name: '伊藤真央', rank: 'F' });
  const TEAM = { id: 't1', date: '2026-03-15', team1_name: '東京', team2_name: '大阪', created_at: '2026-03-15T00:00:00Z' };
  const teamMatchMap = new Map([[TEAM.id, TEAM]]);

  const matches: MatchWithPlayers[] = [
    createMatchWithPlayers({ id: 'm1', date: '2026-03-15', match_no: 1, player1_id: 'p1', player2_id: 'p2', team_match_id: 't1', winner_id: 'p1', card_diff: 3 }),
    { ...createMatch({ id: 'm2', date: '2026-03-15', match_no: 1, player1_id: 'p3', player2_id: 'p4', team_match_id: 't1', winner_id: 'p3', card_diff: 2 }), player1: p3, player2: p4 },
    { ...createMatch({ id: 'm3', date: '2026-03-15', match_no: 1, player1_id: 'p5', player2_id: 'p6' }), player1: p5, player2: p6 },
  ];

  test('展開すると団体戦の見出し（チーム名・人数・全体の勝敗）と個人戦に分かれる', async () => {
    const user = userEvent.setup();
    renderWithAuth(<MatchHistoryTable matches={matches} teamMatchMap={teamMatchMap} isFiltered={false} />);

    await user.click(screen.getByText('2026-03-15'));

    expect(screen.getByText('東京 vs 大阪')).toBeInTheDocument();
    expect(screen.getByText('（2対2）')).toBeInTheDocument();
    expect(screen.getByText('2勝0敗で東京の勝ち')).toBeInTheDocument();
    expect(screen.getByText('個人戦')).toBeInTheDocument();
    // 各ペアは 1 回だけ出る
    expect(screen.getAllByText('山田太郎')).toHaveLength(1);
    expect(screen.getAllByText('田中健太')).toHaveLength(1);
  });

  test('未記録のペアがある団体戦は未決着', async () => {
    const user = userEvent.setup();
    const pending = matches.map((m) => (m.id === 'm2' ? { ...m, winner_id: null, card_diff: null } : m));
    renderWithAuth(<MatchHistoryTable matches={pending} teamMatchMap={teamMatchMap} isFiltered={false} />);
    await user.click(screen.getByText('2026-03-15'));
    expect(screen.getByText(/未決着/)).toBeInTheDocument();
  });

  test('団体戦が無い試合は従来どおり（団体戦・個人戦の見出しを出さない）', async () => {
    const user = userEvent.setup();
    const individual = matches.map((m) => ({ ...m, team_match_id: null }));
    renderWithAuth(<MatchHistoryTable matches={individual} teamMatchMap={teamMatchMap} isFiltered={false} />);
    await user.click(screen.getByText('2026-03-15'));
    expect(screen.queryByText('東京 vs 大阪')).not.toBeInTheDocument();
    expect(screen.queryByText('個人戦')).not.toBeInTheDocument();
  });

  test('選手で絞り込んだ一覧では団体戦のペアに団体戦名を添える（個人戦には添えない）', () => {
    renderWithAuth(<MatchHistoryTable matches={matches} teamMatchMap={teamMatchMap} isFiltered={true} />);
    expect(screen.getAllByText(/東京 vs 大阪/)).toHaveLength(2);
  });
});

/**
 * 仕様: 未記録だけに絞った一覧では，一部だけ未記録の試合はその対戦だけを出す．
 * 見出しの試合数・参加人数・団体戦の数と勝敗・保護の状態は絞り込む前の全体から出し，その旨を注記する
 */
describe('MatchHistoryTable 結果が未記録の対戦だけ', () => {
  const NOTE = /記録済みの対戦も含めた全体の数/;
  const DATE = '2026-03-15';
  const team = (id: string, team1_name: string, team2_name: string) => ({
    id,
    date: DATE,
    team1_name,
    team2_name,
    created_at: `2026-03-15T00:00:0${id.slice(1)}Z`,
  });
  const teamMatchMap = new Map([
    ['t1', team('t1', '東京', '大阪')],
    ['t2', team('t2', '京都', '奈良')],
  ]);

  /** 選手名は「<対戦 ID>の1」「<対戦 ID>の2」 */
  function pair(id: string, overrides: Partial<MatchWithPlayers>): MatchWithPlayers {
    const p1 = createPlayer({ id: `${id}-1`, name: `${id}の1` });
    const p2 = createPlayer({ id: `${id}-2`, name: `${id}の2` });
    return {
      ...createMatch({ id, date: DATE, match_no: 1, player1_id: p1.id, player2_id: p2.id }),
      player1: p1,
      player2: p2,
      ...overrides,
    };
  }

  const won = (id: string) => ({ winner_id: `${id}-1`, card_diff: 3 });
  const pending = { winner_id: null, card_diff: null };
  // 第1試合: 団体戦 t1（1 組だけ未記録）・t2（全部記録済み）・個人戦（記録済み）．第2試合: 全部記録済み
  const allMatches = [
    pair('a', { team_match_id: 't1', ...won('a'), is_locked: true }),
    pair('b', { team_match_id: 't1', ...pending }),
    pair('c', { team_match_id: 't2', ...won('c') }),
    pair('d', won('d')),
    pair('e', { match_no: 2, ...won('e') }),
  ];
  const matches = allMatches.filter((m) => m.id === 'b');

  function renderUnrecorded() {
    renderWithAuth(
      <MatchHistoryTable
        matches={matches}
        allMatches={allMatches}
        teamMatchMap={teamMatchMap}
        isFiltered={false}
        unrecordedOnly
      />,
    );
    return userEvent.setup();
  }

  function expectOnlyPairB() {
    expect(screen.getByText('bの1')).toBeInTheDocument();
    for (const id of ['a', 'c', 'd', 'e']) expect(screen.queryByText(`${id}の1`)).not.toBeInTheDocument();
  }

  test('試合ごと: 未記録の対戦だけを出し，人数・団体戦の数と勝敗・保護は全体のまま', async () => {
    const user = renderUnrecorded();
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    expect(screen.queryByText('第2試合')).not.toBeInTheDocument();
    expect(screen.getByText('8人参加')).toBeInTheDocument();
    expect(screen.getByText('団体戦2')).toBeInTheDocument();
    // 保護の印は記録済みの対戦（a）にだけ付いている
    expect(screen.getByRole('button', { name: '保護を解除' })).toBeInTheDocument();
    expect(screen.getByText('編集').closest('a')).toHaveAttribute('aria-disabled', 'true');

    await user.click(screen.getByText('第1試合'));
    expectOnlyPairB();
    expect(screen.getByText('東京 vs 大阪')).toBeInTheDocument();
    expect(screen.getByText('（2対2）')).toBeInTheDocument();
    expect(screen.getByText(/未決着/)).toHaveTextContent('1勝0敗');
    // 出す対戦が無い団体戦・個人戦の見出しは出さない
    expect(screen.queryByText('京都 vs 奈良')).not.toBeInTheDocument();
    expect(screen.queryByText('個人戦')).not.toBeInTheDocument();
  });

  test('日ごと: 試合数・人数は隠れている試合も含め，開くと未記録の対戦だけを出す', async () => {
    const user = renderUnrecorded();
    await user.click(screen.getByRole('button', { name: '日ごと' }));
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    expect(screen.getByText('2試合')).toBeInTheDocument();
    expect(screen.getByText('10人参加')).toBeInTheDocument();

    await user.click(screen.getByText(DATE));
    expect(screen.queryByText('第2試合')).not.toBeInTheDocument();
    await user.click(screen.getByText('第1試合'));
    expectOnlyPairB();
  });

  test('絞り込んでいないときは注記を出さない', () => {
    renderWithAuth(<MatchHistoryTable matches={allMatches} isFiltered={false} />);
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  });

  test('該当が無いときは専用の文を出す', () => {
    renderWithAuth(<MatchHistoryTable matches={[]} allMatches={allMatches} isFiltered={false} unrecordedOnly />);
    expect(screen.getByText('この条件で結果が未記録の対戦はありません')).toBeInTheDocument();
    expect(screen.queryByText('対戦履歴がありません')).not.toBeInTheDocument();
  });
});
