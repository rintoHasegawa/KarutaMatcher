import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';

import { PairLossConfirmDialog } from './PairLossConfirmDialog';

const base = { open: true, lostPairCount: 2, onConfirm: () => {}, onCancel: () => {} };

test('閉じている間は出さない', () => {
  render(<PairLossConfirmDialog {...base} open={false} />);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

test('消える組数を示し，0 組になったら文が変わる', () => {
  const { rerender } = render(<PairLossConfirmDialog {...base} />);
  expect(screen.getByRole('dialog')).toHaveTextContent(/2 組\s*消えます/);

  rerender(<PairLossConfirmDialog {...base} lostPairCount={0} />);
  expect(screen.getByRole('dialog')).toHaveTextContent('消えるペアはなくなりました');
  expect(screen.getByRole('dialog')).not.toHaveTextContent('0 組');
});

test('「変更する」と「キャンセル」をそれぞれ伝える', async () => {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  render(<PairLossConfirmDialog {...base} onConfirm={onConfirm} onCancel={onCancel} />);
  await userEvent.click(screen.getByRole('button', { name: 'キャンセル' }));
  expect([onConfirm.mock.calls.length, onCancel.mock.calls.length]).toEqual([0, 1]);
  await userEvent.click(screen.getByRole('button', { name: '変更する' }));
  expect([onConfirm.mock.calls.length, onCancel.mock.calls.length]).toEqual([1, 1]);
});
