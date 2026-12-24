import { fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { useDialogOpen } from './use-dialog-open';

function TestDialog({ open, onClose = () => {} }: { open: boolean; onClose?: () => void }) {
  const dialogProps = useDialogOpen(open, onClose);
  return <dialog {...dialogProps} />;
}

describe('useDialogOpen', () => {
  // ブラウザと同じく open 属性を切り替え，呼ばれた回数を数える
  const showModal = vi.fn(function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  });
  const close = vi.fn(function (this: HTMLDialogElement) {
    this.removeAttribute('open');
  });
  const original = {
    showModal: HTMLDialogElement.prototype.showModal,
    close: HTMLDialogElement.prototype.close,
  };

  beforeEach(() => {
    showModal.mockClear();
    close.mockClear();
    Object.assign(HTMLDialogElement.prototype, { showModal, close });
  });

  afterEach(() => {
    Object.assign(HTMLDialogElement.prototype, original);
  });

  test('false → true → false で，showModal と close を 1 回ずつ呼ぶ', () => {
    const { container, rerender } = render(<TestDialog open={false} />);
    const dialog = container.querySelector('dialog')!;

    rerender(<TestDialog open />);
    expect(dialog.open).toBe(true);
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();

    rerender(<TestDialog open={false} />);
    expect(dialog.open).toBe(false);
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  test('最初から false なら close を呼ばない', () => {
    render(<TestDialog open={false} />);

    expect(showModal).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });

  test('ブラウザが先に閉じた後に false になっても close を呼ばない', () => {
    const { container, rerender } = render(<TestDialog open />);
    // Esc 等でブラウザが閉じた状態にする
    container.querySelector('dialog')!.removeAttribute('open');

    rerender(<TestDialog open={false} />);

    expect(close).not.toHaveBeenCalled();
  });

  test('最初から true なら開く', () => {
    const { container } = render(<TestDialog open />);

    expect(container.querySelector('dialog')!.open).toBe(true);
    expect(showModal).toHaveBeenCalledTimes(1);
  });

  test('閉じて開き直した後に，前に閉じたときの close イベントが届いても onClose を呼ばない', () => {
    const onClose = vi.fn();
    const { container, rerender } = render(<TestDialog open onClose={onClose} />);
    const dialog = container.querySelector('dialog')!;
    rerender(<TestDialog open={false} onClose={onClose} />);
    rerender(<TestDialog open onClose={onClose} />);

    fireEvent(dialog, new Event('close'));

    expect(onClose).not.toHaveBeenCalled();
    expect(dialog.open).toBe(true);
  });

  test('Esc 等でブラウザが閉じたら onClose を 1 回呼ぶ', () => {
    const onClose = vi.fn();
    const { container } = render(<TestDialog open onClose={onClose} />);
    const dialog = container.querySelector('dialog')!;

    dialog.removeAttribute('open');
    fireEvent(dialog, new Event('close'));

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
