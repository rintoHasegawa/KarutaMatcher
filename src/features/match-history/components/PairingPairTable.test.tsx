import { describe, test, expect, vi } from 'vitest';
import { createEvent, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';

import { PairingPairTable } from './PairingPairTable';
import type { EditPlayer, MatchEditData, PairingEdit } from '../utils/types';

/**
 * 特性化テスト: 組み合わせの編集のペアの表の現状の挙動（行の構成・選手のボタンの状態・ドラッグ・選手変更）を固定する．
 * 保存済みのペアは matchId，保存前に追加したペアは new-N で伝える
 */
const NAMES: Record<string, string> = { p1: 'アカ', p2: 'イト', p3: 'ウノ', p4: 'エト', p5: 'オダ', p6: 'カイ' };

const NORMAL =
  'block w-full cursor-grab truncate rounded-md border px-3 py-1.5 text-center text-sm transition-colors';
const DEFAULT_CLASS = `${NORMAL} border-gray-300 bg-white text-gray-700 hover:bg-gray-50`;
const NEW_PAIR_CLASS = `${NORMAL} border-green-300 bg-white text-gray-700 hover:bg-gray-50`;
const SELECTED_CLASS = `${NORMAL} border-blue-500 bg-blue-100 font-bold text-blue-700`;
const SWAP_TARGET_CLASS = `${NORMAL} border-blue-300 bg-white text-gray-700 hover:bg-blue-50`;
const PICKING_CLASS =
  'block w-full truncate rounded-md border border-amber-400 bg-amber-50 px-3 py-1.5 text-center text-sm font-bold text-amber-700 transition-colors hover:bg-amber-100 cursor-pointer';
const REPLACING_CLASS =
  'block w-full truncate rounded-md border border-amber-500 bg-amber-100 px-3 py-1.5 text-center text-sm font-bold text-amber-700';

const CANDIDATE_CLASS =
  'rounded-md border px-3 py-1.5 text-sm transition-colors border-gray-300 bg-white text-gray-700 hover:bg-gray-50';
const CANDIDATE_SELECTED_CLASS =
  'rounded-md border px-3 py-1.5 text-sm transition-colors border-blue-500 bg-blue-100 font-bold text-blue-700';

function match(id: string): MatchEditData {
  return {
    id,
    match_no: 1,
    player1_id: 'old1',
    player2_id: 'old2',
    player1_rank: 'C',
    player2_rank: 'C',
    winner_id: null,
    card_diff: null,
    note: '',
    player1: null,
    player2: null,
  };
}

function candidates(count: number): EditPlayer[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `c${i + 1}`,
    name: `候補${i + 1}`,
    name_kana: '',
    rank: 'C',
    deleted_at: null,
  }));
}

/** 保存済み 2 組（m1: アカ・イト／m2: ウノ・エト）と追加 1 組（new-0: オダ・カイ）を出す */
function createProps(overrides: Partial<ComponentProps<typeof PairingPairTable>> = {}) {
  return {
    matches: [match('m1'), match('m2')],
    pairingEdits: new Map<string, PairingEdit>([
      ['m1', { player1Id: 'p1', player2Id: 'p2' }],
      ['m2', { player1Id: 'p3', player2Id: 'p4' }],
    ]),
    deletedIds: new Set<string>(),
    newPairs: [{ player1Id: 'p5', player2Id: 'p6' }],
    pairingSelection: null,
    playerName: (id: string) => NAMES[id] ?? '不明',
    isDeletedPlayer: () => false,
    onSelectPlayer: vi.fn(),
    onDragSwap: vi.fn(),
    onDeletePair: vi.fn(),
    onUndoDelete: vi.fn(),
    onRemoveNewPair: vi.fn(),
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
    ...overrides,
  };
}

function renderTable(overrides: Partial<ComponentProps<typeof PairingPairTable>> = {}) {
  const props = createProps(overrides);
  render(<PairingPairTable {...props} />);
  return props;
}

const button = (name: string) => screen.getByRole('button', { name });
/** 見出しを除いた行 */
const bodyRows = () => screen.getAllByRole('row').slice(1);
const rowTexts = () => bodyRows().map((row) => row.textContent);

/** 選手のボタンを左上から順に，クラスだけ取り出す */
const playerClasses = () =>
  ['アカ', 'イト', 'ウノ', 'エト', 'オダ', 'カイ'].map((name) => button(name).getAttribute('class'));

function createDataTransfer(payload = '') {
  let stored = payload;
  return {
    effectAllowed: '',
    dropEffect: '',
    setData: vi.fn((_type: string, value: string) => {
      stored = value;
    }),
    getData: vi.fn(() => stored),
  };
}

/** 各ペアの選手の位置．[表示名, matchId, position] */
const SLOTS = [
  ['アカ', 'm1', 'player1'],
  ['イト', 'm1', 'player2'],
  ['オダ', 'new-0', 'player1'],
  ['カイ', 'new-0', 'player2'],
] as const;

describe('PairingPairTable 行の構成', () => {
  test('保存済みのペア，追加したペアの順に並べ，編集中の選手名を出す', () => {
    renderTable();

    expect(rowTexts()).toEqual(['アカvsイト', 'ウノvsエト', 'オダvsカイ']);
    expect(bodyRows().map((row) => row.getAttribute('class'))).toEqual([null, null, 'bg-green-50']);
  });

  test('編集データの無い保存済みのペアは出さない', () => {
    renderTable({ pairingEdits: new Map([['m2', { player1Id: 'p3', player2Id: 'p4' }]]) });

    expect(rowTexts()).toEqual(['ウノvsエト', 'オダvsカイ']);
  });

  test('削除済みの選手の表記は，保存済みのペアにだけ出す', () => {
    renderTable({ isDeletedPlayer: (id) => ['p2', 'p3', 'p5', 'p6'].includes(id) });

    expect(rowTexts()).toEqual(['アカvsイト(削除済み)', 'ウノ(削除済み)vsエト', 'オダvsカイ']);
  });

  test('renderPairActions の操作は，保存済みのペアの下の行にだけ出す', () => {
    renderTable({ renderPairActions: (m) => <span>{`操作-${m.id}`}</span>, deletedIds: new Set(['m2']) });

    expect(rowTexts()).toEqual(['アカvsイト', '操作-m1', 'ウノ vs エト元に戻す', 'オダvsカイ']);
    expect(bodyRows()[0]).toHaveAttribute('class', 'border-b-0');
    expect(bodyRows()[3]).toHaveAttribute('class', 'bg-green-50');
  });

  test('表の中のクリックは外側に伝えない（外側のクリックで選択が解除されるため）', async () => {
    const user = userEvent.setup();
    const onOuterClick = vi.fn();
    render(
      <div onClick={onOuterClick}>
        <PairingPairTable {...createProps()} />
      </div>,
    );

    await user.click(button('アカ'));

    expect(onOuterClick).not.toHaveBeenCalled();
  });
});

describe('PairingPairTable 削除・取り消し', () => {
  test('削除するペアは打ち消し線の行になり，「元に戻す」で該当ペアを通知する', async () => {
    const user = userEvent.setup();
    const { onUndoDelete } = renderTable({ deletedIds: new Set(['m1']) });

    expect(rowTexts()[0]).toBe('アカ vs イト元に戻す');
    expect(bodyRows()[0]).toHaveClass('bg-gray-50');
    expect(within(bodyRows()[0]).getAllByRole('cell')[0]).toHaveClass('line-through');
    expect(within(bodyRows()[0]).getAllByRole('button')).toHaveLength(1);

    await user.click(button('元に戻す'));
    expect(vi.mocked(onUndoDelete).mock.calls).toEqual([['m1']]);
  });

  test('保存済みのペアは「ペアを削除」で matchId を，追加したペアは「追加を取消」で番号を通知する', async () => {
    const user = userEvent.setup();
    const { onDeletePair, onRemoveNewPair } = renderTable({
      newPairs: [
        { player1Id: 'p5', player2Id: 'p6' },
        { player1Id: 'p1', player2Id: 'p2' },
      ],
    });
    expect(screen.getAllByRole('button', { name: 'ペアを削除' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: '追加を取消' })).toHaveLength(2);

    await user.click(screen.getAllByRole('button', { name: 'ペアを削除' })[1]);
    await user.click(screen.getAllByRole('button', { name: '追加を取消' })[1]);

    expect(vi.mocked(onDeletePair).mock.calls).toEqual([['m2']]);
    expect(vi.mocked(onRemoveNewPair).mock.calls).toEqual([[1]]);
  });
});

describe('PairingPairTable 選手の選択（クリックでの入れ替え）', () => {
  test.each(SLOTS)('%s のクリックで %s の %s を通知する', async (name, matchId, position) => {
    const user = userEvent.setup();
    const { onSelectPlayer, onSelectReplacePosition } = renderTable();

    await user.click(button(name));

    expect(vi.mocked(onSelectPlayer).mock.calls).toEqual([[matchId, position]]);
    expect(onSelectReplacePosition).not.toHaveBeenCalled();
  });

  test('未選択のときは，保存済みは灰色・追加は緑の枠で，どれもドラッグできる', () => {
    renderTable();

    expect(playerClasses()).toEqual([
      DEFAULT_CLASS, DEFAULT_CLASS, DEFAULT_CLASS, DEFAULT_CLASS, NEW_PAIR_CLASS, NEW_PAIR_CLASS,
    ]);
    for (const name of Object.values(NAMES)) expect(button(name)).toHaveAttribute('draggable', 'true');
  });

  test.each([
    ['m1', 'player1', [SELECTED_CLASS, DEFAULT_CLASS, SWAP_TARGET_CLASS, SWAP_TARGET_CLASS, SWAP_TARGET_CLASS, SWAP_TARGET_CLASS]],
    ['m1', 'player2', [DEFAULT_CLASS, SELECTED_CLASS, SWAP_TARGET_CLASS, SWAP_TARGET_CLASS, SWAP_TARGET_CLASS, SWAP_TARGET_CLASS]],
    ['new-0', 'player1', [SWAP_TARGET_CLASS, SWAP_TARGET_CLASS, SWAP_TARGET_CLASS, SWAP_TARGET_CLASS, SELECTED_CLASS, NEW_PAIR_CLASS]],
    ['new-0', 'player2', [SWAP_TARGET_CLASS, SWAP_TARGET_CLASS, SWAP_TARGET_CLASS, SWAP_TARGET_CLASS, NEW_PAIR_CLASS, SELECTED_CLASS]],
  ] as const)('%s の %s を選ぶと，その選手を選択中，ほかのペアを入れ替え先として示す（同じペアの相手は変えない）', (matchId, position, expected) => {
    renderTable({ pairingSelection: { matchId, position } });

    expect(playerClasses()).toEqual(expected);
  });
});

describe('PairingPairTable ドラッグでの入れ替え', () => {
  test.each(SLOTS)('%s のドラッグ開始で %s の %s を載せる', (name, matchId, position) => {
    renderTable();
    const dataTransfer = createDataTransfer();

    fireEvent.dragStart(button(name), { dataTransfer });

    expect(dataTransfer.setData.mock.calls).toEqual([['text/plain', JSON.stringify({ matchId, position })]]);
    expect(dataTransfer.effectAllowed).toBe('move');
  });

  test.each(SLOTS)('%s の上ではドロップを受け付ける', (name) => {
    renderTable();
    const dataTransfer = createDataTransfer();
    const event = createEvent.dragOver(button(name), { dataTransfer });

    fireEvent(button(name), event);

    expect(event.defaultPrevented).toBe(true);
    expect(dataTransfer.dropEffect).toBe('move');
  });

  test.each(SLOTS)('%s へのドロップで，元の位置と %s の %s を通知する', (name, matchId, position) => {
    const { onDragSwap } = renderTable();
    const dataTransfer = createDataTransfer(JSON.stringify({ matchId: 'm2', position: 'player2' }));
    const event = createEvent.drop(button(name), { dataTransfer });

    fireEvent(button(name), event);

    expect(event.defaultPrevented).toBe(true);
    expect(vi.mocked(onDragSwap).mock.calls).toEqual([['m2', 'player2', matchId, position]]);
  });

  test('同じペアの相手へのドロップは通知する', () => {
    const { onDragSwap } = renderTable();

    fireEvent.drop(button('イト'), {
      dataTransfer: createDataTransfer(JSON.stringify({ matchId: 'm1', position: 'player1' })),
    });

    expect(vi.mocked(onDragSwap).mock.calls).toEqual([['m1', 'player1', 'm1', 'player2']]);
  });

  test.each([
    ['同じ位置', JSON.stringify({ matchId: 'm1', position: 'player1' })],
    ['matchId の無いデータ', JSON.stringify({ position: 'player2' })],
    ['position の無いデータ', JSON.stringify({ matchId: 'm2' })],
    ['JSON でない文字列', 'https://example.com'],
    ['空文字', ''],
  ])('%sのドロップは無視する', (_label, payload) => {
    const { onDragSwap } = renderTable();

    fireEvent.drop(button('アカ'), { dataTransfer: createDataTransfer(payload) });

    expect(onDragSwap).not.toHaveBeenCalled();
  });
});

describe('PairingPairTable 選手変更', () => {
  test('「選手変更」でペアの matchId（追加したペアは new-N）を通知する', async () => {
    const user = userEvent.setup();
    const { onStartReplace } = renderTable();

    for (const edit of screen.getAllByRole('button', { name: '選手変更' })) await user.click(edit);

    expect(vi.mocked(onStartReplace).mock.calls).toEqual([['m1'], ['m2'], ['new-0']]);
  });

  test.each([
    ['m1', ['アカ', 'イト'], ['ウノ', 'エト', 'オダ', 'カイ']],
    ['new-0', ['オダ', 'カイ'], ['アカ', 'イト', 'ウノ', 'エト']],
  ])('%s の変更する選手を選ぶ間は，2 人とも選択待ちの表示でドラッグできず，クリックで位置を通知する', async (matchId, picking, others) => {
    const user = userEvent.setup();
    // 入れ替えの選択が残っていても，選択待ちの表示を優先する
    const { onSelectReplacePosition, onSelectPlayer, onDragSwap } = renderTable({
      replacingPlayer: { matchId },
      pairingSelection: { matchId, position: 'player1' },
    });

    for (const name of picking) {
      expect(button(name)).toHaveAttribute('class', PICKING_CLASS);
      expect(button(name)).toHaveAttribute('draggable', 'false');

      const dataTransfer = createDataTransfer(JSON.stringify({ matchId: 'm2', position: 'player1' }));
      fireEvent.dragStart(button(name), { dataTransfer });
      expect(dataTransfer.setData).not.toHaveBeenCalled();
      const over = createEvent.dragOver(button(name), { dataTransfer });
      fireEvent(button(name), over);
      expect(over.defaultPrevented).toBe(false);
      fireEvent.drop(button(name), { dataTransfer });

      await user.click(button(name));
    }
    for (const name of others) {
      expect(button(name)).toHaveAttribute('class', SWAP_TARGET_CLASS);
      expect(button(name)).toHaveAttribute('draggable', 'true');
    }

    expect(onDragSwap).not.toHaveBeenCalled();
    expect(onSelectPlayer).not.toHaveBeenCalled();
    expect(vi.mocked(onSelectReplacePosition).mock.calls).toEqual([[matchId, 'player1'], [matchId, 'player2']]);
    expect(rowTexts()).toHaveLength(3);
  });

  test.each([
    ['m1', 'player1', 'アカ', 1, [REPLACING_CLASS, DEFAULT_CLASS, DEFAULT_CLASS, DEFAULT_CLASS, NEW_PAIR_CLASS, NEW_PAIR_CLASS]],
    ['m1', 'player2', 'イト', 1, [DEFAULT_CLASS, REPLACING_CLASS, DEFAULT_CLASS, DEFAULT_CLASS, NEW_PAIR_CLASS, NEW_PAIR_CLASS]],
    ['new-0', 'player1', 'オダ', 3, [DEFAULT_CLASS, DEFAULT_CLASS, DEFAULT_CLASS, DEFAULT_CLASS, REPLACING_CLASS, NEW_PAIR_CLASS]],
    ['new-0', 'player2', 'カイ', 3, [DEFAULT_CLASS, DEFAULT_CLASS, DEFAULT_CLASS, DEFAULT_CLASS, NEW_PAIR_CLASS, REPLACING_CLASS]],
  ] as const)('%s の %s を変更中は，その選手を変更中の表示にし，ペアの下に検索の行を出す', async (matchId, position, name, rowIndex, expected) => {
    const user = userEvent.setup();
    const { onSelectPlayer, onSelectReplacePosition } = renderTable({ replacingPlayer: { matchId, position } });

    expect(playerClasses()).toEqual(expected);
    expect(button(name)).toHaveAttribute('draggable', 'true');
    expect(bodyRows()).toHaveLength(4);
    expect(bodyRows()[rowIndex]).toHaveClass('bg-blue-50');
    expect(within(bodyRows()[rowIndex]).getByText(`${name} を変更`)).toBeInTheDocument();

    await user.click(button(name));
    expect(vi.mocked(onSelectPlayer).mock.calls).toEqual([[matchId, position]]);
    expect(onSelectReplacePosition).not.toHaveBeenCalled();
  });

  test('操作の行があるときは，その下に検索の行を出す', () => {
    renderTable({
      renderPairActions: (m) => <span>{`操作-${m.id}`}</span>,
      replacingPlayer: { matchId: 'm1', position: 'player1' },
    });

    expect(rowTexts().slice(0, 3)).toEqual(['アカvsイト', '操作-m1', 'アカ を変更キャンセル候補がありません']);
  });

  test.each([
    ['', '候補がありません'],
    ['zzz', '該当する選手がいません'],
  ])('候補が 0 件で検索が「%s」なら「%s」を出す', (replaceSearch, message) => {
    renderTable({ replacingPlayer: { matchId: 'm1', position: 'player1' }, replaceSearch });

    expect(screen.getByText(message)).toHaveAttribute('class', 'text-xs text-gray-500');
  });

  test('候補は先頭の 20 人を順に出し，選んだ候補だけを強調して，クリックで通知する', async () => {
    const user = userEvent.setup();
    const list = candidates(21);
    const { onSelectCandidate } = renderTable({
      replacingPlayer: { matchId: 'm1', position: 'player1' },
      replaceSearchResults: list,
      replaceCandidate: 'c2',
    });

    const buttons = screen.getAllByRole('button', { name: /^候補/ });
    expect(buttons.map((b) => b.textContent)).toEqual(list.slice(0, 20).map((p) => p.name));
    expect(buttons[0]).toHaveAttribute('class', CANDIDATE_CLASS);
    expect(buttons[1]).toHaveAttribute('class', CANDIDATE_SELECTED_CLASS);
    expect(buttons[0].parentElement).toHaveAttribute('class', 'flex flex-wrap gap-1.5');

    await user.click(buttons[2]);
    expect(vi.mocked(onSelectCandidate).mock.calls).toEqual([['c3']]);
  });

  test('候補を選ぶ前は「確定」を出さず，「キャンセル」で取り消しを通知する', async () => {
    const user = userEvent.setup();
    const { onCancelReplace } = renderTable({ replacingPlayer: { matchId: 'm1', position: 'player1' } });

    expect(screen.queryByRole('button', { name: '確定' })).not.toBeInTheDocument();
    await user.click(button('キャンセル'));

    expect(onCancelReplace).toHaveBeenCalledTimes(1);
  });

  test('「確定」で確定を通知する', async () => {
    const user = userEvent.setup();
    const { onConfirmReplace } = renderTable({
      replacingPlayer: { matchId: 'm1', position: 'player1' },
      replaceSearchResults: candidates(1),
      replaceCandidate: 'c1',
    });

    await user.click(button('確定'));

    expect(onConfirmReplace).toHaveBeenCalledTimes(1);
  });
});
