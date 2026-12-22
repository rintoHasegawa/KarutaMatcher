import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { PairCheckList } from './PairCheckList';

describe('PairCheckList', () => {
  test('行ごとにチェックボックスとペアの表示を出し，チェック状態を反映する', () => {
    render(
      <PairCheckList
        items={[
          { key: 'a', label: '山田 vs 鈴木', checked: true, onToggle: vi.fn() },
          { key: 'b', label: '佐藤 vs 高橋', checked: false, onToggle: vi.fn() },
        ]}
      />,
    );
    expect(screen.getByLabelText('山田 vs 鈴木')).toBeChecked();
    expect(screen.getByLabelText('佐藤 vs 高橋')).not.toBeChecked();
  });

  test('チェックボックスを押すとその行の onToggle を呼ぶ', async () => {
    const onToggleA = vi.fn();
    const onToggleB = vi.fn();
    render(
      <PairCheckList
        items={[
          { key: 1, label: '山田 vs 鈴木', checked: false, onToggle: onToggleA },
          { key: 2, label: '佐藤 vs 高橋', checked: false, onToggle: onToggleB },
        ]}
      />,
    );
    await userEvent.click(screen.getByLabelText('佐藤 vs 高橋'));
    expect(onToggleB).toHaveBeenCalledTimes(1);
    expect(onToggleA).not.toHaveBeenCalled();
  });

  test('行が無ければチェックボックスを出さない', () => {
    render(<PairCheckList items={[]} />);
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });
});
