import { describe, test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';

import { MATCH_NO_MESSAGES } from '@/constants/messages';

import { MatchAddForm } from './MatchAddForm';
import type { AddPairEntry } from '../hooks/use-match-add';
import type { EditPlayer } from '../utils/types';

const PLAYERS: EditPlayer[] = [
  { id: 'p1', name: 'あ選手', name_kana: 'アセンシュ', rank: 'C', deleted_at: null },
  { id: 'p2', name: 'い選手', name_kana: 'イセンシュ', rank: 'C', deleted_at: null },
] as EditPlayer[];

const PAIR: AddPairEntry = { player1Id: 'p1', player2Id: 'p2', winnerId: null, cardDiff: '', note: '' };

function renderForm(overrides: Partial<ComponentProps<typeof MatchAddForm>> = {}) {
  const props: ComponentProps<typeof MatchAddForm> = {
    date: '2026-04-01',
    onDateChange: vi.fn(),
    matchNo: 3,
    onMatchNoChange: vi.fn(),
    maxMatchNo: 3,
    matchNoError: null,
    pairs: [PAIR],
    players: PLAYERS,
    usedPlayerIds: new Set(['p1', 'p2']),
    saving: false,
    error: null,
    onAddPair: vi.fn(),
    onRemovePair: vi.fn(),
    onUpdatePair: vi.fn(),
    onSave: vi.fn(),
    ...overrides,
  };
  render(<MatchAddForm {...props} />);
  return props;
}

const matchNoInput = () => screen.getByLabelText('試合番号') as HTMLInputElement;
const saveButton = () => screen.getByRole('button', { name: '保存' });

// 仕様（SPEC_01 対戦履歴の手入力追加）: 次の試合番号の取得中・取得失敗時は番号を未取得（空欄）
// として扱い，取得失敗時は番号欄の横にエラーを表示する．未取得の間は番号の入力と保存をできなくする
describe('MatchAddForm 試合番号', () => {
  test('番号を取得済みなら番号欄に表示され，入力・保存ができる', async () => {
    const user = userEvent.setup();
    const props = renderForm();

    expect(matchNoInput()).toHaveValue(3);
    expect(matchNoInput()).toBeEnabled();
    expect(saveButton()).toBeEnabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await user.click(saveButton());
    expect(props.onSave).toHaveBeenCalledTimes(1);
  });

  test('取得中（番号が null・エラーなし）は番号欄が空欄で入力不可，保存ボタンも無効', async () => {
    const user = userEvent.setup();
    const props = renderForm({ matchNo: null, maxMatchNo: null, matchNoError: null });

    expect(matchNoInput()).toHaveValue(null);
    expect(matchNoInput()).toBeDisabled();
    expect(saveButton()).toBeDisabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    await user.click(saveButton());
    expect(props.onSave).not.toHaveBeenCalled();
  });

  test('取得失敗時は番号欄が空欄で入力不可，保存ボタンが無効で，エラーが表示される', async () => {
    const user = userEvent.setup();
    const props = renderForm({
      matchNo: null,
      maxMatchNo: null,
      matchNoError: MATCH_NO_MESSAGES.fetchFailed,
    });

    expect(matchNoInput()).toHaveValue(null);
    expect(matchNoInput()).toBeDisabled();
    expect(saveButton()).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent(MATCH_NO_MESSAGES.fetchFailed);

    await user.type(matchNoInput(), '2');
    expect(props.onMatchNoChange).not.toHaveBeenCalled();
  });

  test('未取得の間は途中挿入（繰り下げ）の注意を表示しない', () => {
    renderForm({ matchNo: null, maxMatchNo: null, matchNoError: MATCH_NO_MESSAGES.fetchFailed });

    expect(screen.queryByText(/番号が1つずつ繰り下がります/)).not.toBeInTheDocument();
  });

  test('取得済みで上限より小さい番号なら繰り下げの注意を表示する', () => {
    renderForm({ matchNo: 2, maxMatchNo: 3 });

    expect(screen.getByText(/既存の第2試合以降の番号が1つずつ繰り下がります/)).toBeInTheDocument();
  });

  test('取得済みで末尾の番号なら繰り下げの注意を表示しない', () => {
    renderForm({ matchNo: 3, maxMatchNo: 3 });

    expect(screen.queryByText(/繰り下がります/)).not.toBeInTheDocument();
  });

  test('取得済みでもペアが無ければ保存ボタンは無効', () => {
    renderForm({ pairs: [], usedPlayerIds: new Set() });

    expect(saveButton()).toBeDisabled();
  });
});
