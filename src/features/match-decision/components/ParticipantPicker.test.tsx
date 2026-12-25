import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import type { MatchPlayer } from '../utils/types';

import { ParticipantPicker } from './ParticipantPicker';

const players: MatchPlayer[] = [
  { id: 'p1', name: '山田太郎', name_kana: 'やまだたろう', rank: 'A', grade_option_id: null, is_active: true },
  { id: 'p2', name: '鈴木花子', name_kana: 'すずきはなこ', rank: 'B', grade_option_id: null, is_active: true },
];

function setup() {
  const props = { onSetParticipant: vi.fn(), onAddParticipants: vi.fn(), onClearParticipants: vi.fn() };
  render(<ParticipantPicker players={players} selectedIds={new Set(['p1'])} {...props} />);
  return props;
}

test('見出しに参加者の人数を出し，検索で選んだ人を参加にする', async () => {
  const { onSetParticipant } = setup();
  expect(screen.getByRole('heading', { name: '参加者（1名）' })).toBeInTheDocument();
  await userEvent.type(screen.getByRole('combobox', { name: '参加者を検索して追加' }), 'suzuki{Enter}');
  expect(onSetParticipant.mock.calls).toEqual([['p2', true]]);
});

test('「一覧から選ぶ」で一覧を開き，選んで閉じられる', async () => {
  const { onSetParticipant } = setup();
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: '一覧から選ぶ' }));
  const dialog = screen.getByRole('dialog', { name: '参加者を一覧から選ぶ' });
  await userEvent.click(within(dialog).getByRole('button', { name: /山田太郎/ }));
  expect(onSetParticipant.mock.calls).toEqual([['p1', false]]);

  await userEvent.click(within(dialog).getByRole('button', { name: '閉じる' }));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('前回の参加者のうち，まだ参加していない人をまとめて足す', async () => {
  const onAddParticipants = vi.fn();
  render(
    <ParticipantPicker
      players={players}
      selectedIds={new Set(['p1'])}
      onSetParticipant={vi.fn()}
      onAddParticipants={onAddParticipants}
      onClearParticipants={vi.fn()}
      previousParticipants={{ date: '2026-12-18', playerIds: ['p1', 'p2'] }}
      today="2026-12-25"
    />,
  );
  await userEvent.click(screen.getByRole('button', { name: '前回（12/18）の参加者 1 名を追加' }));
  expect(onAddParticipants.mock.calls).toEqual([[['p2']]]);
});
