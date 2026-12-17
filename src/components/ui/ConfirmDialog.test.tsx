import type { ReactNode } from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';

import { ConfirmDialog } from './ConfirmDialog';

// 仕様（Issue #238）: 本文に要素（強調等）を渡せる．確定に必要な情報の取得中等は確定ボタンを押せなくできる．
// 既定（confirmDisabled 未指定）は従来どおり押せる
function renderDialog(overrides: Partial<Parameters<typeof ConfirmDialog>[0]> = {}) {
  const props = {
    open: true,
    title: '確認',
    message: '削除しますか？' as ReactNode,
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
    ...overrides,
  };
  render(<ConfirmDialog {...props} />);
  return props;
}

describe('ConfirmDialog', () => {
  test('文字列の本文を表示し，既定では確定ボタンを押せる（従来の呼び出しが変わらない）', async () => {
    const props = renderDialog();

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('削除しますか？')).toBeInTheDocument();
    const confirm = within(dialog).getByRole('button', { name: '削除' });
    expect(confirm).toBeEnabled();

    await userEvent.click(confirm);
    expect(props.onConfirm).toHaveBeenCalledTimes(1);
  });

  test('本文に要素（ReactNode）を渡すとそのまま描画される', () => {
    renderDialog({
      message: (
        <>
          <strong>2026-12-16 第3試合</strong>として保存しますか？
        </>
      ),
    });

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('2026-12-16 第3試合').tagName).toBe('STRONG');
    expect(dialog).toHaveTextContent('2026-12-16 第3試合として保存しますか？');
  });

  test('confirmDisabled のとき確定ボタンは押せず，押しても onConfirm は呼ばれない．キャンセルは押せる', async () => {
    const props = renderDialog({ confirmLabel: '保存', confirmDisabled: true });

    const dialog = screen.getByRole('dialog');
    const confirm = within(dialog).getByRole('button', { name: '保存' });
    expect(confirm).toBeDisabled();
    await userEvent.click(confirm);
    expect(props.onConfirm).not.toHaveBeenCalled();

    const cancel = within(dialog).getByRole('button', { name: 'キャンセル' });
    expect(cancel).toBeEnabled();
    await userEvent.click(cancel);
    expect(props.onCancel).toHaveBeenCalledTimes(1);
  });

  test('confirmDisabled={false} を明示すると押せる', () => {
    renderDialog({ confirmLabel: '保存', confirmDisabled: false });

    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled();
  });
});
