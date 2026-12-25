import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { PAIRING_COPY_MESSAGES } from '@/constants/messages';

import { CopyPairingButton } from './CopyPairingButton';

const clickCopy = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole('button', { name: '組み合わせをコピー' }));

const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

afterEach(() => {
  vi.restoreAllMocks();
  if (clipboardDescriptor) Object.defineProperty(navigator, 'clipboard', clipboardDescriptor);
  else Reflect.deleteProperty(navigator, 'clipboard');
});

describe('CopyPairingButton', () => {
  test('押すと文章をコピーして「コピーしました」を出す．押す前は何も出さない', async () => {
    const user = userEvent.setup();
    render(<CopyPairingButton text={'見出し\n\nA - B'} />);
    expect(screen.queryByText('コピーしました')).not.toBeInTheDocument();

    await clickCopy(user);

    expect(await screen.findByText('コピーしました')).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe('見出し\n\nA - B');
  });

  test('拒否されたら失敗の案内を出し，もう一度押して成功すれば「コピーしました」に替わる', async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(new Error('denied'));
    render(<CopyPairingButton text="A - B" />);

    await clickCopy(user);
    expect(await screen.findByText(PAIRING_COPY_MESSAGES.failed)).toBeInTheDocument();
    expect(screen.queryByText('コピーしました')).not.toBeInTheDocument();

    await clickCopy(user);
    expect(await screen.findByText('コピーしました')).toBeInTheDocument();
    expect(screen.queryByText(PAIRING_COPY_MESSAGES.failed)).not.toBeInTheDocument();
  });

  test('navigator.clipboard が無い環境でも失敗の案内を出す', async () => {
    const user = userEvent.setup();
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    render(<CopyPairingButton text="A - B" />);

    await clickCopy(user);

    expect(await screen.findByText(PAIRING_COPY_MESSAGES.failed)).toBeInTheDocument();
  });

  test.each([
    ['成功', false, PAIRING_COPY_MESSAGES.copied],
    ['失敗', true, PAIRING_COPY_MESSAGES.failed],
  ])('%sの表示は，文章が変わると消え，変わらない再描画では残る', async (_label, rejects, message) => {
    const user = userEvent.setup();
    if (rejects) vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
    const { rerender } = render(<CopyPairingButton text="A - B" />);
    await clickCopy(user);
    expect(await screen.findByText(message)).toBeInTheDocument();

    rerender(<CopyPairingButton text="A - B" />);
    expect(screen.getByText(message)).toBeInTheDocument();

    rerender(<CopyPairingButton text="A - C" />);
    expect(screen.queryByText(message)).not.toBeInTheDocument();
  });

  test('コピーの完了を待つ間に文章が変わったら，新しい文章をコピー済みと見せない', async () => {
    const user = userEvent.setup();
    let finish = () => {};
    vi.spyOn(navigator.clipboard, 'writeText').mockReturnValue(new Promise((resolve) => (finish = () => resolve())));
    const { rerender } = render(<CopyPairingButton text="A - B" />);
    await clickCopy(user);
    rerender(<CopyPairingButton text="A - C" />);

    await act(async () => finish());

    expect(screen.queryByText('コピーしました')).not.toBeInTheDocument();
  });
});
