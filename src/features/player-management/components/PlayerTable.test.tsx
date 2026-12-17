import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { PLAYER_MESSAGES } from '@/constants/messages';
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

  // 仕様（Issue #251）: 検索・絞り込みで 0 件のときは「条件に一致する選手がいません」，
  // 会に選手がいない（既定の表示で 0 件）ときは「選手が登録されていません」
  test('isFiltered を指定しない 0 件では「選手が登録されていません」を表示し，「条件に一致する」は出さない', () => {
    renderWithAuth(<PlayerTable players={[]} onEdit={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByText('選手が登録されていません')).toBeInTheDocument();
    expect(screen.queryByText('条件に一致する選手がいません')).not.toBeInTheDocument();
  });

  test('isFiltered=false の 0 件では「選手が登録されていません」を表示する', () => {
    renderWithAuth(<PlayerTable players={[]} isFiltered={false} onEdit={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByText('選手が登録されていません')).toBeInTheDocument();
    expect(screen.queryByText('条件に一致する選手がいません')).not.toBeInTheDocument();
  });

  test('isFiltered=true の 0 件では「条件に一致する選手がいません」を表示し，「登録されていません」は出さない', () => {
    renderWithAuth(<PlayerTable players={[]} isFiltered onEdit={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByText('条件に一致する選手がいません')).toBeInTheDocument();
    expect(screen.queryByText('選手が登録されていません')).not.toBeInTheDocument();
  });

  test('0 件の文言は PLAYER_MESSAGES の定数と一致する', () => {
    expect(PLAYER_MESSAGES.empty).toBe('選手が登録されていません');
    expect(PLAYER_MESSAGES.noMatch).toBe('条件に一致する選手がいません');
  });

  test('isFiltered=true でも選手がいれば一覧を表示し，0 件の文言は出さない', () => {
    const players = [createPlayerWithGrade({ name: '山田太郎' })];
    renderWithAuth(<PlayerTable players={players} isFiltered onEdit={vi.fn()} onDelete={vi.fn()} />);
    expect(screen.getByText('山田太郎')).toBeInTheDocument();
    expect(screen.queryByText('条件に一致する選手がいません')).not.toBeInTheDocument();
    expect(screen.queryByText('選手が登録されていません')).not.toBeInTheDocument();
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
