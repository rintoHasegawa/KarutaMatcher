import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { createPlayer } from '@/test-utils/fixtures/player';
import { renderWithAuth } from '@/test-utils/auth';

import type { PlayerWithGrade } from '../hooks/use-players';

import { PlayerTable } from './PlayerTable';

function createPlayerWithGrade(overrides?: Partial<PlayerWithGrade>): PlayerWithGrade {
  return {
    ...createPlayer(),
    grade_options: { label: '社会人' },
    ...overrides,
  };
}

describe('PlayerTable', () => {
  test('選手が0人の場合にメッセージを表示する', () => {
    renderWithAuth(<PlayerTable players={[]} onEdit={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByText('選手が登録されていません')).toBeInTheDocument();
  });

  test('選手一覧を表示する', () => {
    const players = [
      createPlayerWithGrade({ name: '山田太郎', rank: 'A' }),
      createPlayerWithGrade({ name: '鈴木花子', rank: 'B', grade_options: { label: '高校生' } }),
    ];

    renderWithAuth(<PlayerTable players={players} onEdit={vi.fn()} onDelete={vi.fn()} />);

    expect(screen.getByText('山田太郎')).toBeInTheDocument();
    expect(screen.getByText('鈴木花子')).toBeInTheDocument();
    expect(screen.getByText('A級')).toBeInTheDocument();
    expect(screen.getByText('B級')).toBeInTheDocument();
    expect(screen.getByText('社会人')).toBeInTheDocument();
    expect(screen.getByText('高校生')).toBeInTheDocument();
  });

  test('区分が未設定の場合に「未設定」と表示する', () => {
    const players = [createPlayerWithGrade({ name: 'テスト', grade_options: null })];

    renderWithAuth(<PlayerTable players={players} onEdit={vi.fn()} onDelete={vi.fn()} />);

    expect(screen.getByText('未設定')).toBeInTheDocument();
  });

  test('ゲスト選手を正しく表示する', () => {
    const players = [
      createPlayerWithGrade({
        name: 'ゲスト選手',
        is_guest: true,
        guest_org_name: '東京かるた会',
      }),
    ];

    renderWithAuth(<PlayerTable players={players} onEdit={vi.fn()} onDelete={vi.fn()} />);

    expect(screen.getByText('東京かるた会')).toBeInTheDocument();
  });

  test('編集ボタンをクリックすると onEdit が呼ばれる', async () => {
    const user = userEvent.setup();
    const onEdit = vi.fn();
    const player = createPlayerWithGrade({ id: 'player-1', name: 'テスト選手' });

    renderWithAuth(<PlayerTable players={[player]} onEdit={onEdit} onDelete={vi.fn()} />);

    await user.click(screen.getByText('編集'));
    expect(onEdit).toHaveBeenCalledWith('player-1');
  });

  test('削除ボタンをクリックすると onDelete が呼ばれる', async () => {
    const user = userEvent.setup();
    const onDelete = vi.fn();
    const player = createPlayerWithGrade({ name: 'テスト選手' });

    renderWithAuth(<PlayerTable players={[player]} onEdit={vi.fn()} onDelete={onDelete} />);

    await user.click(screen.getByText('削除'));
    expect(onDelete).toHaveBeenCalledWith(player);
  });
});
