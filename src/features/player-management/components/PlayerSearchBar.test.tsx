import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { PlayerSearchBar } from './PlayerSearchBar';

describe('PlayerSearchBar', () => {
  test('検索フィールドと並べ替えセレクトが表示される', () => {
    render(
      <PlayerSearchBar search="" sort="name_asc" onSearchChange={vi.fn()} onSortChange={vi.fn()} />,
    );

    expect(screen.getByPlaceholderText('選手名で検索')).toBeInTheDocument();
    expect(screen.getByDisplayValue('名前（昇順）')).toBeInTheDocument();
  });

  test('検索入力で onSearchChange が呼ばれる', async () => {
    const user = userEvent.setup();
    const onSearchChange = vi.fn();

    render(
      <PlayerSearchBar
        search=""
        sort="name_asc"
        onSearchChange={onSearchChange}
        onSortChange={vi.fn()}
      />,
    );

    await user.type(screen.getByPlaceholderText('選手名で検索'), 'テスト');
    expect(onSearchChange).toHaveBeenCalled();
  });

  test('並べ替え変更で onSortChange が呼ばれる', async () => {
    const user = userEvent.setup();
    const onSortChange = vi.fn();

    render(
      <PlayerSearchBar
        search=""
        sort="name_asc"
        onSearchChange={vi.fn()}
        onSortChange={onSortChange}
      />,
    );

    await user.selectOptions(screen.getByDisplayValue('名前（昇順）'), 'rank_asc');
    expect(onSortChange).toHaveBeenCalledWith('rank_asc');
  });
});
