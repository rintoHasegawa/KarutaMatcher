import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { PAIR_DRAG_TYPE } from '@/constants/team-match';

import type { PlayerSelection } from '../hooks/use-match-decision';
import type { MatchPlayer } from '../utils/types';

import { RestPlayerLane } from './RestPlayerLane';

const rest: MatchPlayer = { id: 'r1', name: '休み太郎', rank: 'C', grade_option_id: null, name_kana: '', is_active: true };

function setup(overrides: Partial<React.ComponentProps<typeof RestPlayerLane>> = {}) {
  const props = {
    restPlayer: rest,
    restLocked: false,
    isOdd: true,
    selection: null,
    onSetRestPlayer: vi.fn(),
    onToggleRestLock: vi.fn(),
    onSelectRestPlayer: vi.fn(),
    onSwapWithRest: vi.fn(),
    onReplaceRestFromSidebar: vi.fn(),
    ...overrides,
  };
  render(<RestPlayerLane {...props} />);
  // ドロップ先は休みの欄全体（「休み」の見出しを含む枠）
  const lane = screen.getByText('休み').parentElement!.parentElement!;
  return { props, lane };
}

const playerDrag = (data: object) => ({
  types: ['text/plain'],
  getData: () => JSON.stringify(data),
  dropEffect: '',
});

describe('RestPlayerLane のドラッグ＆ドロップ', () => {
  test('選手のドラッグは受け取り（preventDefault する），ペアの選手を落とすと休みと入れ替える', () => {
    const { props, lane } = setup();
    const dt = playerDrag({ playerId: 'p1', source: 'pair', pairIndex: 2, position: 'player2' });
    expect(fireEvent.dragOver(lane, { dataTransfer: dt })).toBe(false);
    expect(dt.dropEffect).toBe('move');
    fireEvent.drop(lane, { dataTransfer: dt });
    expect(props.onSwapWithRest).toHaveBeenCalledWith(2, 'player2', 'p1');
  });

  test('未割り当ての選手を落とすと休みの選手を置き換える', () => {
    const { props, lane } = setup();
    fireEvent.drop(lane, { dataTransfer: playerDrag({ playerId: 'p9', source: 'sidebar' }) });
    expect(props.onReplaceRestFromSidebar).toHaveBeenCalledWith('p9');
  });

  test('ペアごとのドラッグは受け取らない（preventDefault しない）', () => {
    const { lane } = setup();
    const dt = { types: [PAIR_DRAG_TYPE], getData: () => '0', dropEffect: '' };
    expect(fireEvent.dragOver(lane, { dataTransfer: dt })).toBe(true);
    expect(dt.dropEffect).toBe('');
  });

  test('休みを固定しているときは選手のドラッグも受け取らず，落としても入れ替えない', () => {
    const { props, lane } = setup({ restLocked: true });
    const dt = playerDrag({ playerId: 'p1', source: 'pair', pairIndex: 0, position: 'player1' });
    expect(fireEvent.dragOver(lane, { dataTransfer: dt })).toBe(true);
    fireEvent.drop(lane, { dataTransfer: dt });
    expect(props.onSwapWithRest).not.toHaveBeenCalled();
  });
});

describe('RestPlayerLane から参加者を外す', () => {
  test.each([false, true])('メニューから外せる（固定中: %s）．対戦希望の項目は出さない', async (restLocked) => {
    const onRemoveParticipant = vi.fn();
    setup({ restLocked, onRemoveParticipant });
    fireEvent.contextMenu(screen.getByText('休み太郎'));
    expect(screen.queryByRole('button', { name: '希望なし' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '参加から外す' }));
    expect(onRemoveParticipant.mock.calls).toEqual([['r1']]);
  });

  test('メニューを開いている間に休みの選手が替わったら閉じる（替わった後の人を外さない）', () => {
    const props = {
      restLocked: false,
      isOdd: true,
      selection: null,
      onSetRestPlayer: vi.fn(),
      onToggleRestLock: vi.fn(),
      onSelectRestPlayer: vi.fn(),
      onSwapWithRest: vi.fn(),
      onReplaceRestFromSidebar: vi.fn(),
      onRemoveParticipant: vi.fn(),
    };
    const { rerender } = render(<RestPlayerLane {...props} restPlayer={rest} />);
    fireEvent.contextMenu(screen.getByText('休み太郎'));
    expect(screen.getByRole('button', { name: '参加から外す' })).toBeInTheDocument();
    rerender(<RestPlayerLane {...props} restPlayer={{ ...rest, id: 'r2', name: '休み次郎' }} />);
    expect(screen.queryByRole('button', { name: '参加から外す' })).not.toBeInTheDocument();
  });
});

describe('RestPlayerLane の空の休み枠', () => {
  test.each<[string, PlayerSelection | null, string]>([
    ['何も選んでいない', null, '休みを選択'],
    ['休み枠を選択中', { source: 'rest', playerId: '' }, '選手をクリック'],
    ['未対戦の選手を選択中', { source: 'sidebar', playerId: 'p1' }, 'ここをクリック'],
    [
      'ペアの選手を選択中',
      { source: 'pair', playerId: 'p1', pairIndex: 0, position: 'player1' },
      'ここをクリック',
    ],
  ])('%s：次にする操作の案内を出し，押すと休み枠を選ぶ', async (_, selection, label) => {
    const { props } = setup({ restPlayer: null, selection });

    // 休みの選手がいないので，欄のボタンは空の休み枠だけ
    const slot = screen.getByRole('button');
    expect(slot).toHaveTextContent(new RegExp(`^${label}$`));

    await userEvent.click(slot);
    expect(props.onSelectRestPlayer).toHaveBeenCalledTimes(1);
  });
});
