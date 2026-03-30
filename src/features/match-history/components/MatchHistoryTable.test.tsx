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
      <MatchHistoryTable matches={[]} onUpdateResult={vi.fn()} onDelete={vi.fn()} />,
    );
    expect(screen.getByText('対戦履歴がありません')).toBeInTheDocument();
  });

  test('対戦データを表示する', () => {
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
      <MatchHistoryTable matches={[match]} onUpdateResult={vi.fn()} onDelete={vi.fn()} />,
    );

    expect(screen.getByText('2026-03-15')).toBeInTheDocument();
    // 勝者名が選手1名と重複するため getAllByText を使用
    expect(screen.getAllByText('山田太郎')).toHaveLength(2);
    expect(screen.getByText('鈴木花子')).toBeInTheDocument();
    expect(screen.getByText('5')).toBeInTheDocument();
  });

  test('勝者未記録の場合「未記録」と表示する', () => {
    const match = createMatchWithPlayers({
      id: 'm1',
      winner_id: null,
      card_diff: null,
    });

    render(
      <MatchHistoryTable matches={[match]} onUpdateResult={vi.fn()} onDelete={vi.fn()} />,
    );

    expect(screen.getByText('未記録')).toBeInTheDocument();
  });

  test('削除済み選手にラベルが表示される', () => {
    const match: MatchWithPlayers = {
      ...createMatch({ id: 'm1', player1_id: 'p-del', player2_id: 'p2' }),
      player1: deletedPlayer,
      player2: player2,
    };

    render(
      <MatchHistoryTable matches={[match]} onUpdateResult={vi.fn()} onDelete={vi.fn()} />,
    );

    expect(screen.getByText('削除太郎(削除済み)')).toBeInTheDocument();
  });

  test('編集ボタンで結果入力フォームが表示される', async () => {
    const user = userEvent.setup();
    const match = createMatchWithPlayers({ id: 'm1' });

    render(
      <MatchHistoryTable matches={[match]} onUpdateResult={vi.fn()} onDelete={vi.fn()} />,
    );

    await user.click(screen.getByRole('button', { name: '編集' }));
    // テーブルヘッダーとフォームラベルの両方に「勝者」が存在する
    expect(screen.getAllByText('勝者')).toHaveLength(2);
    expect(screen.getByLabelText('枚数差')).toBeInTheDocument();
  });

  test('削除ボタンで確認ダイアログが表示される', async () => {
    const user = userEvent.setup();
    const match = createMatchWithPlayers({ id: 'm1' });

    render(
      <MatchHistoryTable matches={[match]} onUpdateResult={vi.fn()} onDelete={vi.fn()} />,
    );

    // 操作列の削除ボタンをクリック（ダイアログ内にも「削除」があるため role で絞る）
    const deleteButtons = screen.getAllByRole('button', { name: '削除' });
    await user.click(deleteButtons[0]);
    expect(screen.getByText('対戦データの削除')).toBeInTheDocument();
  });
});
