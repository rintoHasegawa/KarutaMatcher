import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import type { MatchPlayer } from '../utils/types';

import { PreviousParticipantsButton } from './PreviousParticipantsButton';

const player = (id: string, is_active = true): MatchPlayer => ({
  id,
  name: `選手${id}`,
  name_kana: 'せんしゅ',
  rank: 'A',
  grade_option_id: null,
  is_active,
});

/** 前回（12/18）は a・b・c と，非アクティブの inactive，選手一覧にいない（削除済みの）deleted が参加した */
function setup(overrides: Partial<React.ComponentProps<typeof PreviousParticipantsButton>> = {}) {
  const onAdd = vi.fn<(playerIds: string[]) => void>();
  render(
    <PreviousParticipantsButton
      previous={{ date: '2026-12-18', playerIds: ['a', 'b', 'c', 'inactive', 'deleted'] }}
      today="2026-12-25"
      players={[player('a'), player('b'), player('c'), player('absent'), player('inactive', false)]}
      selectedIds={new Set()}
      onAdd={onAdd}
      {...overrides}
    />,
  );
  return onAdd;
}

test('削除済み・非アクティブ・参加済みの選手を除いた人数を出し，押すとその人たちだけを足す', async () => {
  const onAdd = setup({ selectedIds: new Set(['a', 'absent']) });

  await userEvent.click(screen.getByRole('button', { name: '前回（12/18）の参加者 2 名を追加' }));

  expect(onAdd).toHaveBeenCalledTimes(1);
  expect(onAdd.mock.calls[0][0].toSorted()).toEqual(['b', 'c']);
});

test('前回が今年でなければ年も出す', () => {
  setup({ previous: { date: '2025-12-28', playerIds: ['a'] }, today: '2026-01-05' });
  expect(screen.getByRole('button', { name: '前回（2025/12/28）の参加者 1 名を追加' })).toBeInTheDocument();
});

test.each<[string, Parameters<typeof setup>[0]]>([
  ['前回の記録が無い', { previous: null }],
  ['画面の日付が未確定', { today: null }],
  ['足せる人が全員参加済み', { selectedIds: new Set(['a', 'b', 'c']) }],
  [
    '前回の人が全員，非アクティブか削除済み',
    { previous: { date: '2026-12-18', playerIds: ['inactive', 'deleted'] } },
  ],
])('%s ときは出さない', (_, overrides) => {
  setup(overrides);
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});
