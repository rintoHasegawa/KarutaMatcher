import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { PLAYER_SEARCH_PLACEHOLDER } from '@/constants/player';

import { PlayerSearchBar } from './PlayerSearchBar';

describe('PlayerSearchBar', () => {
  // 仕様（Issue #326）: 並べ替えは表の見出しで行うため，並べ替えのプルダウンは出さない
  test('検索フィールドとアクティブの絞り込みだけが表示される', () => {
    render(
      <PlayerSearchBar
        search=""
        onSearchChange={vi.fn()}
        activeFilter="active"
        onActiveFilterChange={vi.fn()}
      />,
    );

    expect(screen.getByPlaceholderText('名前・よみ・ローマ字')).toBeInTheDocument();
    expect(screen.getAllByRole('combobox')).toEqual([screen.getByDisplayValue('アクティブ')]);
  });

  test('検索入力で onSearchChange が呼ばれる', async () => {
    const user = userEvent.setup();
    const onSearchChange = vi.fn();

    render(
      <PlayerSearchBar
        search=""
        onSearchChange={onSearchChange}
        activeFilter="active"
        onActiveFilterChange={vi.fn()}
      />,
    );

    await user.type(screen.getByPlaceholderText(PLAYER_SEARCH_PLACEHOLDER), 'テ');
    expect(onSearchChange).toHaveBeenCalledWith('テ');
  });

  test('アクティブの絞り込みを変えると onActiveFilterChange が呼ばれる', async () => {
    const user = userEvent.setup();
    const onActiveFilterChange = vi.fn();
    render(
      <PlayerSearchBar
        search=""
        onSearchChange={vi.fn()}
        activeFilter="active"
        onActiveFilterChange={onActiveFilterChange}
      />,
    );

    await user.selectOptions(screen.getByRole('combobox'), 'all');
    expect(onActiveFilterChange).toHaveBeenCalledWith('all');
  });

  // 仕様（今回合意）: 検索欄は打った文字を変換しない（カタカナ・ひらがな・ローマ字のまま渡す）
  test.each([
    ['カタカナ', 'ヤ'],
    ['ひらがな', 'や'],
    ['ローマ字', 'y'],
  ])('%s を入力すると変換せずにそのまま onSearchChange に渡す', async (_label, ch) => {
    const user = userEvent.setup();
    const onSearchChange = vi.fn();

    render(
      <PlayerSearchBar
        search=""
        onSearchChange={onSearchChange}
        activeFilter="active"
        onActiveFilterChange={vi.fn()}
      />,
    );

    await user.type(screen.getByPlaceholderText(PLAYER_SEARCH_PLACEHOLDER), ch);
    expect(onSearchChange).toHaveBeenCalledWith(ch);
  });

  test('IME 確定時も変換しない（カタカナのまま）', () => {
    const onSearchChange = vi.fn();
    render(
      <PlayerSearchBar
        search=""
        onSearchChange={onSearchChange}
        activeFilter="active"
        onActiveFilterChange={vi.fn()}
      />,
    );
    const input = screen.getByPlaceholderText(PLAYER_SEARCH_PLACEHOLDER);

    fireEvent.compositionStart(input);
    fireEvent.change(input, { target: { value: 'ヤマダ' } });
    fireEvent.compositionEnd(input, { target: { value: 'ヤマダ' } });

    expect(onSearchChange).toHaveBeenCalledWith('ヤマダ');
    expect(onSearchChange).not.toHaveBeenCalledWith('やまだ');
  });
});
