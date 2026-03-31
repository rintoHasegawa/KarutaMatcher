import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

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

    expect(screen.getByPlaceholderText('選手名で検索')).toBeInTheDocument();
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

    await user.type(screen.getByPlaceholderText('選手名で検索'), 'テスト');
    expect(onSearchChange).toHaveBeenCalled();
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
});
