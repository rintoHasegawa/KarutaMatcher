import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { ColumnFilterMenu } from './ColumnFilterMenu';

/** 仕様: Issue #326（見出しの絞り込みボタンとチェックボックスの一覧） */

const ADULT = { value: 'g1', label: '社会人', order: 1 };
const HIGH_SCHOOL = { value: 'g2', label: '高校生', order: 2 };
const UNSET = { value: 'unset', label: '未設定', order: 3 };

function renderMenu(selected = [ADULT, UNSET]) {
  const onToggle = vi.fn();
  const onClear = vi.fn();
  render(
    <>
      <ColumnFilterMenu
        columnLabel="区分"
        options={[ADULT, HIGH_SCHOOL, UNSET]}
        selected={selected}
        onToggle={onToggle}
        onClear={onClear}
      />
      <p>一覧の外</p>
    </>,
  );
  return { user: userEvent.setup(), onToggle, onClear };
}

const button = () => screen.getByRole('button', { name: /^区分で絞り込む/ });
const panel = () => screen.queryByRole('group', { name: '区分の絞り込み' });

describe('ColumnFilterMenu', () => {
  test('ボタンの名前で，絞り込みの列と選択中の件数が分かる', () => {
    renderMenu();
    expect(button()).toHaveAccessibleName('区分で絞り込む（2件選択中）');
  });

  test('未選択ならボタンの名前に件数を付けず，「解除」は押せない', async () => {
    const { user } = renderMenu([]);
    expect(button()).toHaveAccessibleName('区分で絞り込む');

    await user.click(button());
    expect(screen.getByRole('button', { name: '解除' })).toBeDisabled();
  });

  test('ボタンで開閉し，開くと選択中の選択肢にチェックが付いている', async () => {
    const { user } = renderMenu();
    expect(panel()).not.toBeInTheDocument();
    expect(button()).toHaveAttribute('aria-expanded', 'false');

    await user.click(button());
    expect(button()).toHaveAttribute('aria-expanded', 'true');
    expect(within(panel()!).getByRole('checkbox', { name: '社会人' })).toBeChecked();
    expect(within(panel()!).getByRole('checkbox', { name: '高校生' })).not.toBeChecked();
    expect(within(panel()!).getByRole('checkbox', { name: '未設定' })).toBeChecked();

    await user.click(button());
    expect(panel()).not.toBeInTheDocument();
  });

  test('チェックボックスで onToggle，「解除」で onClear を呼び，どちらも開いたままにする', async () => {
    const { user, onToggle, onClear } = renderMenu();
    await user.click(button());

    await user.click(screen.getByRole('checkbox', { name: '高校生' }));
    expect(onToggle).toHaveBeenCalledExactlyOnceWith(HIGH_SCHOOL);

    await user.click(screen.getByRole('button', { name: '解除' }));
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(panel()).toBeInTheDocument();
  });

  test('外側を押すと閉じる', async () => {
    const { user } = renderMenu();
    await user.click(button());

    await user.click(screen.getByText('一覧の外'));
    expect(panel()).not.toBeInTheDocument();
  });

  test('Esc で閉じ，フォーカスをボタンに戻す', async () => {
    const { user } = renderMenu();
    await user.click(button());
    await user.click(screen.getByRole('checkbox', { name: '高校生' }));
    expect(button()).not.toHaveFocus();

    await user.keyboard('{Escape}');
    expect(panel()).not.toBeInTheDocument();
    expect(button()).toHaveFocus();
  });
});
