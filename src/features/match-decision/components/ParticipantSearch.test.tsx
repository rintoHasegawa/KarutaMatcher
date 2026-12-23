import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { PLAYER_MESSAGES } from '@/constants/messages';
import { PLAYER_SEARCH_PLACEHOLDER } from '@/constants/player';

import type { MatchPlayer } from '../utils/types';

import { ParticipantSearch } from './ParticipantSearch';

/**
 * 仕様: 名前・よみ・ローマ字で未参加の人だけを候補に出し，Enter・クリックで 1 人ずつ追加する．
 * 追加後は空になりフォーカスを保つ．日本語変換中の Enter では追加しない
 */
function player(id: string, name: string, name_kana: string, is_active = true): MatchPlayer {
  return { id, name, name_kana, rank: 'A', grade_option_id: null, is_active };
}

const YAMADA = player('k1', '山田太郎', 'やまだたろう');
const SUZUKI = player('k2', '鈴木花子', 'すずきはなこ');
const ONO = player('k3', '大野一郎', 'おおのいちろう');
// 「やま」で 3 人当たる．よみの順は 山内 → 山田 → 山本
const YAMAUCHI = player('k4', '山内次郎', 'やまうちじろう');
const YAMAMOTO = player('k5', '山本三郎', 'やまもとさぶろう');
const PLAYERS = [YAMAMOTO, SUZUKI, YAMADA, ONO, YAMAUCHI];

const input = () => screen.getByRole('combobox', { name: '参加者を検索して追加' });
const options = () => screen.queryAllByRole('option');
const optionNames = () => options().map((o) => PLAYERS.find((p) => o.textContent?.includes(p.name))?.name);
const activeName = () => options().find((o) => o.getAttribute('aria-selected') === 'true')?.textContent;

function setup(selected: string[] = [], players = PLAYERS) {
  const onAdd = vi.fn();
  const ui = (ids: string[], list: MatchPlayer[]) => (
    <ParticipantSearch players={list} selectedIds={new Set(ids)} onAdd={onAdd} />
  );
  const { rerender } = render(ui(selected, players));
  return { onAdd, update: (ids: string[], list = players) => rerender(ui(ids, list)) };
}

describe('ParticipantSearch の候補', () => {
  test('打つまでは候補を出さない', async () => {
    setup();
    expect(input()).toHaveAttribute('placeholder', PLAYER_SEARCH_PLACEHOLDER);
    await userEvent.click(input());
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    await userEvent.type(input(), '   ');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  test.each([
    ['名前', '山田'],
    ['ローマ字（全体）', 'yamada'],
    ['ローマ字（途中まで）', 'yamad'],
    ['ローマ字（大文字）', 'YAMADA'],
    ['ひらがな', 'やまだ'],
    ['カタカナ', 'ヤマダ'],
  ])('%s で絞り込め，打った文字は変換されずに残る', async (_label, keyword) => {
    setup();
    await userEvent.type(input(), keyword);
    expect(screen.getByRole('listbox', { name: '追加できる選手' })).toBeInTheDocument();
    expect(optionNames()).toEqual(['山田太郎']);
    expect(input()).toHaveValue(keyword);
  });

  test('長音の表記ゆれ（おおの ← ono）でも絞り込める', async () => {
    setup();
    await userEvent.type(input(), 'ono');
    expect(optionNames()).toEqual(['大野一郎']);
  });

  test('未参加の人だけをよみの順に出す', async () => {
    setup([YAMADA.id]);
    await userEvent.type(input(), 'やま');
    expect(optionNames()).toEqual(['山内次郎', '山本三郎']);
  });

  test('非アクティブの人は，よみが先でも後ろに印付きで出す', async () => {
    setup([], [{ ...YAMAUCHI, is_active: false }, YAMADA, YAMAMOTO]);
    await userEvent.type(input(), 'やま');
    expect(optionNames()).toEqual(['山田太郎', '山本三郎', '山内次郎']);
    expect(options().map((o) => o.textContent?.includes('非アクティブ'))).toEqual([false, false, true]);
  });

  test('参加中の人しか当たらなければ，すでに参加していると伝える', async () => {
    const { onAdd } = setup([YAMADA.id]);
    await userEvent.type(input(), 'yamada{Enter}');
    expect(screen.getByRole('status')).toHaveTextContent('山田太郎 はすでに参加しています');
    expect(options()).toEqual([]);
    expect(onAdd).not.toHaveBeenCalled();
  });

  test('誰にも当たらなければその旨を出し，Enter でも追加しない', async () => {
    const { onAdd } = setup();
    await userEvent.type(input(), 'zzz{Enter}');
    expect(screen.getByRole('status')).toHaveTextContent(PLAYER_MESSAGES.noMatch);
    expect(onAdd).not.toHaveBeenCalled();
  });
});

describe('ParticipantSearch の追加', () => {
  test('Enter で先頭の候補を追加し，空にしてフォーカスを保つ（続けて次の人を打てる）', async () => {
    const { onAdd } = setup();
    await userEvent.type(input(), 'やま{Enter}');
    expect(onAdd.mock.calls).toEqual([[YAMAUCHI.id]]);
    expect(input()).toHaveValue('');
    expect(input()).toHaveFocus();

    await userEvent.keyboard('すず{Enter}');
    expect(onAdd).toHaveBeenLastCalledWith(SUZUKI.id);
  });

  test('クリックで追加し，空にしてフォーカスを保つ', async () => {
    const { onAdd } = setup();
    await userEvent.type(input(), 'やま');
    await userEvent.click(screen.getByRole('option', { name: /山本三郎/ }));
    expect(onAdd.mock.calls).toEqual([[YAMAMOTO.id]]);
    expect(input()).toHaveValue('');
    expect(input()).toHaveFocus();
  });

  test('矢印で選んだ候補を Enter で追加する（端では反対の端へ回る）', async () => {
    const { onAdd } = setup();
    await userEvent.type(input(), 'やま');
    expect(activeName()).toContain('山内次郎');
    await userEvent.keyboard('{ArrowDown}');
    expect(activeName()).toContain('山田太郎');
    expect(input()).toHaveAttribute('aria-activedescendant', screen.getByRole('option', { selected: true }).id);
    await userEvent.keyboard('{ArrowUp}{ArrowUp}');
    expect(activeName()).toContain('山本三郎');
    await userEvent.keyboard('{Enter}');
    expect(onAdd.mock.calls).toEqual([[YAMAMOTO.id]]);
  });

  test('打ち直したら先頭の候補に戻る', async () => {
    const { onAdd } = setup();
    await userEvent.type(input(), 'や{ArrowDown}{ArrowDown}ま{Enter}');
    expect(onAdd.mock.calls).toEqual([[YAMAUCHI.id]]);
  });

  test('Esc で打った文字と候補が消え，追加しない', async () => {
    const { onAdd } = setup();
    await userEvent.type(input(), 'やま{Escape}');
    expect(input()).toHaveValue('');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    expect(onAdd).not.toHaveBeenCalled();
  });

  test.each([
    ['isComposing', { isComposing: true }],
    ['keyCode 229（Safari の確定の Enter）', { keyCode: 229 }],
  ])('変換中のキー（%s）では追加も取り消しもせず，変換を終えた後の Enter で追加する', async (_label, init) => {
    const { onAdd } = setup();
    await userEvent.type(input(), 'やまだ');
    fireEvent.keyDown(input(), { key: 'Enter', ...init });
    fireEvent.keyDown(input(), { key: 'Escape', ...init });
    expect(onAdd).not.toHaveBeenCalled();
    expect(input()).toHaveValue('やまだ');

    fireEvent.keyDown(input(), { key: 'Enter', keyCode: 13 });
    expect(onAdd.mock.calls).toEqual([[YAMADA.id]]);
  });
});

describe('ParticipantSearch: 他の人の操作で候補が変わったとき', () => {
  test('前の候補が参加して減っても，矢印で選んだ人が追加される', async () => {
    const { onAdd, update } = setup();
    await userEvent.type(input(), 'やま{ArrowDown}');
    expect(activeName()).toContain('山田太郎');

    update([YAMAUCHI.id]);
    expect(activeName()).toContain('山田太郎');
    await userEvent.keyboard('{Enter}');
    expect(onAdd.mock.calls).toEqual([[YAMADA.id]]);
  });

  test('前に候補が増えても，矢印で選んだ人が追加される', async () => {
    const { onAdd, update } = setup([YAMAUCHI.id]);
    await userEvent.type(input(), 'やま{ArrowDown}');
    expect(activeName()).toContain('山本三郎');

    update([]);
    await userEvent.keyboard('{Enter}');
    expect(onAdd.mock.calls).toEqual([[YAMAMOTO.id]]);
  });

  test('打った後に，より前に並ぶ人が候補に増えても，打った時点の先頭の人が追加される', async () => {
    const { onAdd, update } = setup([YAMAUCHI.id]);
    await userEvent.type(input(), 'やま');
    expect(activeName()).toContain('山田太郎');

    update([]);
    expect(optionNames()[0]).toBe('山内次郎');
    expect(activeName()).toContain('山田太郎');
    await userEvent.keyboard('{Enter}');
    expect(onAdd.mock.calls).toEqual([[YAMADA.id]]);
  });

  describe.each([
    ['打った時点の先頭の人', '', YAMAUCHI],
    ['矢印で選んだ人', '{ArrowDown}', YAMADA],
  ])('%sが候補から外れたとき', (_label, keys, chosen) => {
    async function loseChosen() {
      const utils = setup();
      await userEvent.type(input(), `やま${keys}`);
      expect(activeName()).toContain(chosen.name);
      utils.update([chosen.id]);
      return utils;
    }

    test('選んでいる人はいない扱いになり，Enter では誰も追加しない', async () => {
      const { onAdd } = await loseChosen();
      expect(options()).toHaveLength(2);
      expect(activeName()).toBeUndefined();
      expect(input()).not.toHaveAttribute('aria-activedescendant');

      await userEvent.keyboard('{Enter}');
      expect(onAdd).not.toHaveBeenCalled();
      expect(input()).toHaveValue('やま');
    });

    test.each([
      ['↓ で先頭', '{ArrowDown}', 0],
      ['↑ で末尾', '{ArrowUp}', -1],
      ['打ち直すと先頭', '{Backspace}ま', 0],
    ])('%sを選び直せる', async (_key, key, position) => {
      const { onAdd } = await loseChosen();
      const expected = optionNames().at(position);
      await userEvent.keyboard(key);
      expect(activeName()).toContain(expected);
      await userEvent.keyboard('{Enter}');
      expect(onAdd.mock.calls).toEqual([[PLAYERS.find((p) => p.name === expected)?.id]]);
    });
  });
});
