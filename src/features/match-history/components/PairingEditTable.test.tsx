import { describe, test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { PairingEditTable } from './PairingEditTable';
import type { MatchEditData, PairingEdit, EditPlayer } from '../utils/types';

const players: EditPlayer[] = [
  { id: 'p1', name: 'アカ', name_kana: 'アカ', rank: 'C', deleted_at: null },
  { id: 'p2', name: 'イト', name_kana: 'イト', rank: 'C', deleted_at: null },
  { id: 'p3', name: 'ウノ', name_kana: 'ウノ', rank: 'C', deleted_at: null },
];

function playerName(id: string): string {
  return players.find((p) => p.id === id)?.name ?? '不明';
}

function match(id: string, player1_id: string, player2_id: string): MatchEditData {
  return {
    id,
    match_no: 1,
    player1_id,
    player2_id,
    player1_rank: 'C',
    player2_rank: 'C',
    winner_id: null,
    card_diff: null,
    note: '',
    player1: null,
    player2: null,
  };
}

type Props = React.ComponentProps<typeof PairingEditTable>;

/** 必須プロップを既定値で埋めるヘルパ。休み関連のみ各テストで上書きする。 */
function baseProps(overrides: Partial<Props> = {}): Props {
  const matches = [match('m1', 'p1', 'p2')];
  const pairingEdits = new Map<string, PairingEdit>([
    ['m1', { player1Id: 'p1', player2Id: 'p2' }],
  ]);
  return {
    matches,
    pairingEdits,
    deletedIds: new Set<string>(),
    newPairs: [],
    pairingSelection: null,
    addingPair: false,
    addPairSelection: [],
    addPairSearch: '',
    addPairSearchResults: [],
    playerName,
    isDeletedPlayer: () => false,
    onSelectPlayer: vi.fn(),
    onDragSwap: vi.fn(),
    onDeletePair: vi.fn(),
    onUndoDelete: vi.fn(),
    onRemoveNewPair: vi.fn(),
    onSelectAddPairPlayer: vi.fn(),
    onStartAddingPair: vi.fn(),
    onCancelAddingPair: vi.fn(),
    onAddPairSearchChange: vi.fn(),
    replacingPlayer: null,
    replaceSearch: '',
    replaceCandidate: null,
    replaceSearchResults: [],
    onStartReplace: vi.fn(),
    onCancelReplace: vi.fn(),
    onReplaceSearchChange: vi.fn(),
    onSelectCandidate: vi.fn(),
    onConfirmReplace: vi.fn(),
    onSelectReplacePosition: vi.fn(),
    restPlayerId: null,
    editingRest: false,
    restSearch: '',
    restSearchResults: [],
    onStartEditingRest: vi.fn(),
    onCancelEditingRest: vi.fn(),
    onRestSearchChange: vi.fn(),
    onSelectRestPlayer: vi.fn(),
    onClearRest: vi.fn(),
    ...overrides,
  };
}

describe('PairingEditTable 休み UI', () => {
  test('休みが未設定なら「休みを設定」ボタンを表示する', () => {
    render(<PairingEditTable {...baseProps({ restPlayerId: null })} />);
    expect(screen.getByRole('button', { name: '休みを設定' })).toBeInTheDocument();
    expect(screen.queryByText('休み:')).not.toBeInTheDocument();
  });

  test('休みが設定されていれば休み選手名・変更・解除を表示する', () => {
    render(<PairingEditTable {...baseProps({ restPlayerId: 'p3' })} />);
    expect(screen.getByText('休み:')).toBeInTheDocument();
    expect(screen.getByText('ウノ')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '変更' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '解除' })).toBeInTheDocument();
  });

  test('「休みを設定」クリックで onStartEditingRest が呼ばれる', async () => {
    const user = userEvent.setup();
    const onStartEditingRest = vi.fn();
    render(<PairingEditTable {...baseProps({ restPlayerId: null, onStartEditingRest })} />);
    await user.click(screen.getByRole('button', { name: '休みを設定' }));
    expect(onStartEditingRest).toHaveBeenCalledTimes(1);
  });

  test('「解除」クリックで onClearRest が呼ばれる', async () => {
    const user = userEvent.setup();
    const onClearRest = vi.fn();
    render(<PairingEditTable {...baseProps({ restPlayerId: 'p3', onClearRest })} />);
    await user.click(screen.getByRole('button', { name: '解除' }));
    expect(onClearRest).toHaveBeenCalledTimes(1);
  });

  test('編集中は休み候補を表示し、クリックで onSelectRestPlayer が呼ばれる', async () => {
    const user = userEvent.setup();
    const onSelectRestPlayer = vi.fn();
    render(
      <PairingEditTable
        {...baseProps({
          editingRest: true,
          restSearchResults: [players[2]],
          onSelectRestPlayer,
        })}
      />,
    );
    expect(screen.getByText('休みにする選手を選択')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'ウノ' }));
    expect(onSelectRestPlayer).toHaveBeenCalledWith('p3');
  });

  test('編集中で候補が空なら「休みにできる選手がいません」を表示する', () => {
    render(
      <PairingEditTable {...baseProps({ editingRest: true, restSearch: '', restSearchResults: [] })} />,
    );
    expect(screen.getByText('休みにできる選手がいません')).toBeInTheDocument();
  });
});
