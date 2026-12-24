import { describe, test, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import { PLAYER_SEARCH_PLACEHOLDER } from '@/constants/player';
import { TEAM_MATCH_MESSAGES } from '@/constants/team-match';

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

/**
 * 仕様（今回合意）: 選手を探す検索欄（ペア追加・選手変更・休み）は placeholder「名前・よみ・ローマ字」で，
 * 打った文字を変換しない（カタカナ・ひらがな・ローマ字のまま親へ通知する）．
 */
describe('PairingEditTable 検索欄', () => {
  test.each([
    ['ペア追加', { addingPair: true }, 'onAddPairSearchChange'],
    ['選手変更', { replacingPlayer: { matchId: 'm1', position: 'player1' as const } }, 'onReplaceSearchChange'],
    ['休み', { editingRest: true }, 'onRestSearchChange'],
  ] as const)('%s の検索欄は placeholder が「名前・よみ・ローマ字」で，入力を変換せずに通知する', async (_label, state, handler) => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<PairingEditTable {...baseProps({ ...state, [handler]: onChange })} />);

    const input = screen.getByPlaceholderText(PLAYER_SEARCH_PLACEHOLDER);
    expect(PLAYER_SEARCH_PLACEHOLDER).toBe('名前・よみ・ローマ字');

    await user.type(input, 'ア');
    expect(onChange).toHaveBeenLastCalledWith('ア');
    await user.clear(input);
    await user.type(input, 'あ');
    expect(onChange).toHaveBeenLastCalledWith('あ');
    await user.clear(input);
    await user.type(input, 'a');
    expect(onChange).toHaveBeenLastCalledWith('a');
  });

  test('IME 確定時もカタカナをひらがなに変換しない', () => {
    const onRestSearchChange = vi.fn();
    render(<PairingEditTable {...baseProps({ editingRest: true, onRestSearchChange })} />);
    const input = screen.getByPlaceholderText(PLAYER_SEARCH_PLACEHOLDER);

    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: 'ウノ' } });
    fireEvent.compositionEnd(input, { target: { value: 'ウノ' } });

    expect(onRestSearchChange).toHaveBeenCalledWith('ウノ');
    expect(onRestSearchChange).not.toHaveBeenCalledWith('うの');
  });

  test('渡された検索文字列（カタカナ）をそのまま表示する', () => {
    render(<PairingEditTable {...baseProps({ editingRest: true, restSearch: 'ウノ' })} />);

    expect(screen.getByPlaceholderText(PLAYER_SEARCH_PLACEHOLDER)).toHaveValue('ウノ');
  });
});

describe('PairingEditTable ペアが無いときの文言（Issue #258）', () => {
  const DELETED = 'この試合のペアはすべて削除されています。「ペアを追加」から入力し直せます';
  const empty = { matches: [], pairingEdits: new Map<string, PairingEdit>() };

  test('試合の全ペアが削除されたときは，入力し直せることを伝え，「ペアを追加」を出す', () => {
    render(<PairingEditTable {...baseProps({ ...empty, isMatchEmpty: true })} />);
    expect(screen.getByText(DELETED)).toBeInTheDocument();
    expect(screen.queryByText(TEAM_MATCH_MESSAGES.noIndividualPairs)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ペアを追加' })).toBeInTheDocument();
  });

  test('団体戦だけの試合では，別の文言（個人戦のペアが無い）を出す', () => {
    render(<PairingEditTable {...baseProps(empty)} />);
    expect(screen.getByText(TEAM_MATCH_MESSAGES.noIndividualPairs)).toBeInTheDocument();
    expect(screen.queryByText(DELETED)).not.toBeInTheDocument();
  });

  test('追加したペアがあれば，どちらの文言も出さない', () => {
    render(
      <PairingEditTable
        {...baseProps({ ...empty, isMatchEmpty: true, newPairs: [{ player1Id: 'p1', player2Id: 'p2' }] })}
      />,
    );
    expect(screen.getByRole('button', { name: 'アカ' })).toBeInTheDocument();
    expect(screen.queryByText(DELETED)).not.toBeInTheDocument();
  });
});

/** 特性化テスト: ペア追加・休みの候補のボタンの一覧（0 件の文言・上限・選択中の表示）の現状を固定する */
describe('PairingEditTable 候補の一覧', () => {
  const CANDIDATES: EditPlayer[] = Array.from({ length: 21 }, (_, i) => ({
    id: `c${i + 1}`,
    name: `候補${i + 1}`,
    name_kana: '',
    rank: 'C',
    deleted_at: null,
  }));
  const BASE = 'rounded-md border px-3 py-1.5 text-sm transition-colors';

  test.each([
    ['ペア追加', { addingPair: true, addPairSearchResults: CANDIDATES, addPairSelection: ['c2'] }, 'onSelectAddPairPlayer'],
    ['休み', { editingRest: true, restSearchResults: CANDIDATES, restPlayerId: 'c2' }, 'onSelectRestPlayer'],
  ] as const)('%s の候補は先頭の 20 人を順に出し，選択中だけを強調して，クリックで通知する', async (_label, state, handler) => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(<PairingEditTable {...baseProps({ ...state, [handler]: onSelect } as Partial<Props>)} />);

    const buttons = screen.getAllByRole('button', { name: /^候補/ });
    expect(buttons.map((b) => b.textContent)).toEqual(CANDIDATES.slice(0, 20).map((p) => p.name));
    expect(buttons[0]).toHaveAttribute('class', `${BASE} border-gray-300 bg-white text-gray-700 hover:bg-gray-50`);
    expect(buttons[1]).toHaveAttribute('class', `${BASE} border-blue-500 bg-blue-100 font-bold text-blue-700`);
    expect(buttons[0].parentElement).toHaveAttribute('class', 'flex flex-wrap gap-1.5');

    await user.click(buttons[2]);
    expect(onSelect.mock.calls).toEqual([['c3']]);
  });

  test.each<[string, Partial<Props>, string]>([
    ['ペア追加（検索なし）', { addingPair: true }, '追加可能な選手がいません'],
    ['ペア追加（検索あり）', { addingPair: true, addPairSearch: 'zzz' }, '該当する選手がいません'],
    ['休み（検索なし）', { editingRest: true }, '休みにできる選手がいません'],
    ['休み（検索あり）', { editingRest: true, restSearch: 'zzz' }, '該当する選手がいません'],
  ])('%s で候補が 0 件なら，状況に合う文言を出す', (_label, state, message) => {
    render(<PairingEditTable {...baseProps(state)} />);

    expect(screen.getByText(message)).toHaveAttribute('class', 'text-xs text-gray-500');
  });
});
