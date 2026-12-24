import { describe, test, expect, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';

import { ResultEditTable, type ResultEditSharing } from './ResultEditTable';
import type { EditPlayer, MatchEditData, ResultEditState } from '../utils/types';

// Issue #154: 編集画面の結果タブも，640px 未満は対戦ごとのカード型，sm 以上は従来の表．
// jsdom は CSS を適用しないためレイアウトはブラウザ検証で確認済み．
// ここでは振る舞いとアクセシビリティ（label との結び付き・勝者の文字表示）を確かめる

const player = (id: string, name: string): EditPlayer => ({
  id,
  name,
  name_kana: '',
  rank: 'C',
  deleted_at: null,
});

const match = (id: string, p1: EditPlayer, p2: EditPlayer): MatchEditData => ({
  id,
  match_no: 1,
  player1_id: p1.id,
  player2_id: p2.id,
  player1_rank: 'C',
  player2_rank: 'C',
  winner_id: null,
  card_diff: null,
  note: '',
  player1: p1,
  player2: p2,
});

const A = player('p1', 'あ選手');
const B = player('p2', 'い選手');
const C = player('p3', 'う選手');
const D = player('p4', 'え選手');

const MATCHES = [match('m1', A, B), match('m2', C, D)];

const emptyEdit = (overrides: Partial<ResultEditState> = {}): ResultEditState => ({
  winnerId: null,
  cardDiff: '',
  note: '',
  ...overrides,
});

function StatefulTable({ initial }: { initial: Map<string, ResultEditState> }) {
  const [edits, setEdits] = useState(initial);
  return (
    <ResultEditTable
      matches={MATCHES}
      edits={edits}
      onUpdateEdit={(id, field, value) =>
        setEdits((prev) => {
          const next = new Map(prev);
          next.set(id, { ...prev.get(id)!, [field]: value });
          return next;
        })
      }
    />
  );
}

const defaultEdits = () =>
  new Map<string, ResultEditState>([
    ['m1', emptyEdit()],
    ['m2', emptyEdit()],
  ]);

const rowOf = (el: HTMLElement) => el.closest('tr') as HTMLElement;
const diffInputs = () => screen.getAllByLabelText('枚数差') as HTMLInputElement[];
const noteInputs = () => screen.getAllByLabelText('備考') as HTMLInputElement[];

describe('ResultEditTable 入力欄と label（Issue #154）', () => {
  test('各対戦の枚数差・備考が label で取得でき，id が重複しない', () => {
    render(<ResultEditTable matches={MATCHES} edits={defaultEdits()} onUpdateEdit={vi.fn()} />);

    const diffs = diffInputs();
    const notes = noteInputs();
    expect(diffs).toHaveLength(2);
    expect(notes).toHaveLength(2);

    const ids = [...diffs, ...notes].map((el) => el.id);
    expect(ids.every((id) => id !== '')).toBe(true);
    expect(new Set(ids).size).toBe(4);

    expect(within(rowOf(diffs[1])).getByRole('button', { name: 'う選手' })).toBeInTheDocument();
    expect(within(rowOf(notes[0])).getByRole('button', { name: 'あ選手' })).toBeInTheDocument();
  });

  test('枚数差・備考の入力が該当対戦の id で通知される（枚数差は数字のみ）', async () => {
    const user = userEvent.setup();
    const onUpdateEdit = vi.fn();
    render(<ResultEditTable matches={MATCHES} edits={defaultEdits()} onUpdateEdit={onUpdateEdit} />);

    await user.type(diffInputs()[1], '8');
    expect(onUpdateEdit).toHaveBeenLastCalledWith('m2', 'cardDiff', '8');

    await user.type(diffInputs()[0], 'z');
    expect(onUpdateEdit).toHaveBeenLastCalledWith('m1', 'cardDiff', '');

    await user.type(noteInputs()[0], 'x');
    expect(onUpdateEdit).toHaveBeenLastCalledWith('m1', 'note', 'x');
  });

  test('入力した値が該当対戦の入力欄にだけ反映される', async () => {
    const user = userEvent.setup();
    render(<StatefulTable initial={defaultEdits()} />);

    await user.type(diffInputs()[1], '15');
    await user.type(noteInputs()[0], 'お手つき');

    expect(diffInputs().map((el) => el.value)).toEqual(['', '15']);
    expect(noteInputs().map((el) => el.value)).toEqual(['お手つき', '']);
  });

  test('既存の結果が入力欄に表示される', () => {
    const edits = new Map([
      ['m1', emptyEdit({ cardDiff: '3', note: '既存' })],
      ['m2', emptyEdit()],
    ]);
    render(<ResultEditTable matches={MATCHES} edits={edits} onUpdateEdit={vi.fn()} />);

    expect(diffInputs()[0]).toHaveValue('3');
    expect(noteInputs()[0]).toHaveValue('既存');
  });
});

describe('ResultEditTable 勝者の表示（Issue #154）', () => {
  test('未選択 → 選手をタップで「勝者: 名前」→ 再タップで未選択に戻る', async () => {
    const user = userEvent.setup();
    render(<StatefulTable initial={defaultEdits()} />);

    const row1 = () => rowOf(screen.getByRole('button', { name: 'あ選手' }));
    expect(within(row1()).getByText('勝者: 未選択（勝った選手をタップ）')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'い選手' }));
    expect(within(row1()).getByText('勝者: い選手')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'あ選手' }));
    expect(within(row1()).getByText('勝者: あ選手')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'あ選手' }));
    expect(within(row1()).getByText('勝者: 未選択（勝った選手をタップ）')).toBeInTheDocument();
  });

  test('既存の勝者が表示され，他の対戦の表示には影響しない', () => {
    const edits = new Map([
      ['m1', emptyEdit()],
      ['m2', emptyEdit({ winnerId: 'p4' })],
    ]);
    render(<ResultEditTable matches={MATCHES} edits={edits} onUpdateEdit={vi.fn()} />);

    const row1 = rowOf(screen.getByRole('button', { name: 'あ選手' }));
    const row2 = rowOf(screen.getByRole('button', { name: 'え選手' }));
    expect(within(row1).getByText('勝者: 未選択（勝った選手をタップ）')).toBeInTheDocument();
    expect(within(row2).getByText('勝者: え選手')).toBeInTheDocument();
  });

  test('選手のタップで勝者が通知され，勝者を再タップすると null が通知される', async () => {
    const user = userEvent.setup();
    const onUpdateEdit = vi.fn();
    const edits = new Map([
      ['m1', emptyEdit({ winnerId: 'p1' })],
      ['m2', emptyEdit()],
    ]);
    render(<ResultEditTable matches={MATCHES} edits={edits} onUpdateEdit={onUpdateEdit} />);

    await user.click(screen.getByRole('button', { name: 'あ選手' }));
    expect(onUpdateEdit).toHaveBeenLastCalledWith('m1', 'winnerId', null);

    await user.click(screen.getByRole('button', { name: 'え選手' }));
    expect(onUpdateEdit).toHaveBeenLastCalledWith('m2', 'winnerId', 'p4');
  });
});

describe('ResultEditTable 共同編集の表示（Issue #258）', () => {
  const sharing = (overrides: Partial<ResultEditSharing> = {}): ResultEditSharing => ({
    typingLabel: () => null,
    conflictLabel: () => null,
    compositionHandlers: () => undefined,
    ...overrides,
  });

  test('入力中の人と，ぶつかった欄の保存済みの内容を，その対戦・その欄のそばにだけ出す', () => {
    render(
      <ResultEditTable
        matches={MATCHES}
        edits={defaultEdits()}
        onUpdateEdit={vi.fn()}
        sharing={sharing({
          typingLabel: (id, field) => (id === 'm1' && field === 'note' ? '花子さんが入力中' : null),
          conflictLabel: (id, field) => (id === 'm2' && field === 'cardDiff' ? '4' : null),
        })}
      />,
    );
    expect(screen.getByText('花子さんが入力中').closest('td')).toBe(noteInputs()[0].closest('td'));
    expect(screen.getByText('保存済みの内容: 4').closest('td')).toBe(diffInputs()[1].closest('td'));
  });

  test('勝者の衝突もその対戦の行に出す', () => {
    render(
      <ResultEditTable
        matches={MATCHES}
        edits={defaultEdits()}
        onUpdateEdit={vi.fn()}
        sharing={sharing({
          conflictLabel: (id, field) => (id === 'm2' && field === 'winnerId' ? '勝者 え選手' : null),
        })}
      />,
    );
    const label = screen.getByText('保存済みの内容: 勝者 え選手');
    expect(rowOf(label)).toBe(rowOf(screen.getByRole('button', { name: 'う選手' })));
  });

  test('備考・枚数差の日本語入力の変換の開始と終了を，その欄のハンドラーに伝える', () => {
    const calls: string[] = [];
    render(
      <ResultEditTable
        matches={MATCHES}
        edits={defaultEdits()}
        onUpdateEdit={vi.fn()}
        sharing={sharing({
          compositionHandlers: (id, field) => ({
            onCompositionStart: () => calls.push(`start ${id} ${field}`),
            onCompositionEnd: () => calls.push(`end ${id} ${field}`),
          }),
        })}
      />,
    );
    fireEvent.compositionStart(noteInputs()[1]);
    fireEvent.compositionEnd(noteInputs()[1]);
    fireEvent.compositionStart(diffInputs()[0]);
    expect(calls).toEqual(['start m2 note', 'end m2 note', 'start m1 cardDiff']);
  });
});
