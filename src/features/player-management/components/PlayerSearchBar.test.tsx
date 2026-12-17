import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { PLAYER_SEARCH_PLACEHOLDER } from '@/constants/player';

import { PlayerSearchBar } from './PlayerSearchBar';

describe('PlayerSearchBar', () => {
  test('検索フィールドと並べ替えセレクトが表示される', () => {
    render(
      <PlayerSearchBar
        search=""
        sortField="name"
        onSearchChange={vi.fn()}
        onSortFieldChange={vi.fn()} activeFilter="active" onActiveFilterChange={vi.fn()}
      />,
    );

    expect(screen.getByPlaceholderText('名前・よみ・ローマ字')).toBeInTheDocument();
    expect(screen.getByDisplayValue('名前順')).toBeInTheDocument();
  });

  test('検索入力で onSearchChange が呼ばれる', async () => {
    const user = userEvent.setup();
    const onSearchChange = vi.fn();

    render(
      <PlayerSearchBar
        search=""
        sortField="name"
        onSearchChange={onSearchChange}
        onSortFieldChange={vi.fn()} activeFilter="active" onActiveFilterChange={vi.fn()}
      />,
    );

    await user.type(screen.getByPlaceholderText(PLAYER_SEARCH_PLACEHOLDER), 'テ');
    expect(onSearchChange).toHaveBeenCalledWith('テ');
  });

  test('並べ替え変更で onSortFieldChange が呼ばれる', async () => {
    const user = userEvent.setup();
    const onSortFieldChange = vi.fn();

    render(
      <PlayerSearchBar
        search=""
        sortField="name"
        onSearchChange={vi.fn()}
        onSortFieldChange={onSortFieldChange} activeFilter="active" onActiveFilterChange={vi.fn()}
      />,
    );

    await user.selectOptions(screen.getByDisplayValue('名前順'), 'rank');
    expect(onSortFieldChange).toHaveBeenCalledWith('rank');
  });

  test('区分順が選択肢に含まれる', () => {
    render(
      <PlayerSearchBar
        search=""
        sortField="name"
        onSearchChange={vi.fn()}
        onSortFieldChange={vi.fn()} activeFilter="active" onActiveFilterChange={vi.fn()}
      />,
    );

    const select = screen.getByDisplayValue('名前順') as HTMLSelectElement;
    const options = Array.from(select.options).map((o) => o.text);
    expect(options).toContain('区分順');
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
        sortField="name"
        onSearchChange={onSearchChange}
        onSortFieldChange={vi.fn()} activeFilter="active" onActiveFilterChange={vi.fn()}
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
        sortField="name"
        onSearchChange={onSearchChange}
        onSortFieldChange={vi.fn()} activeFilter="active" onActiveFilterChange={vi.fn()}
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
