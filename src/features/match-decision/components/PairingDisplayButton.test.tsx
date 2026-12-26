import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { installFullscreenMock, type FullscreenMock } from '@/test-utils/fullscreen-mock';

import type { PairingSheet } from '../utils/pairing-text';
import { PairingDisplayButton } from './PairingDisplayButton';

const SHEET: PairingSheet = {
  heading: '2026年12月25日(金) 第3試合',
  blocks: [
    {
      key: 'g1',
      title: '【団体戦】東高校 vs 西高校',
      pairs: [
        { key: 'a', name1: '東1', name2: '西1' },
        { key: 'b', name1: '東2', name2: '西2' },
      ],
    },
    { key: 'individual', title: '【個人戦】', pairs: [{ key: 'c', name1: '山田', name2: '鈴木' }] },
  ],
  others: ['休み: 佐藤', '未対戦: 高橋、田中'],
};

const openDisplay = async () => {
  await userEvent.click(screen.getByRole('button', { name: '大きく表示' }));
  return screen.getByRole('dialog');
};
const inDialog = (name: string) => within(screen.getByRole('dialog')).queryByRole('button', { name });

/** Esc でブラウザが閉じた状態にする（jsdom の dialog は Esc に反応しない） */
const closeByEsc = (dialog: HTMLElement) => {
  dialog.removeAttribute('open');
  fireEvent(dialog, new Event('close'));
};

describe('PairingDisplayButton', () => {
  test('押すまで表示を開かず，押すと日付・試合番号を名前に持つ表示を開く', async () => {
    render(<PairingDisplayButton sheet={SHEET} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await openDisplay();

    expect(screen.getByRole('dialog', { name: '2026年12月25日(金) 第3試合' })).toBeInTheDocument();
  });

  test('見出し，団体戦，個人戦，休み，未対戦の順に出す', async () => {
    render(<PairingDisplayButton sheet={SHEET} />);
    const dialog = await openDisplay();

    expect([...dialog.querySelectorAll('h2, h3, li, p')].map((el) => el.textContent)).toEqual([
      '2026年12月25日(金) 第3試合',
      '【団体戦】東高校 vs 西高校',
      '東1-西1',
      '東2-西2',
      '【個人戦】',
      '山田-鈴木',
      '休み: 佐藤',
      '未対戦: 高橋、田中',
    ]);
  });

  test('日付も試合番号も分からないときの見出しは「対戦の組み合わせ」', async () => {
    render(<PairingDisplayButton sheet={{ ...SHEET, heading: '' }} />);
    await openDisplay();
    expect(screen.getByRole('dialog', { name: '対戦の組み合わせ' })).toBeInTheDocument();
  });

  test.each([
    ['「閉じる」', () => userEvent.click(inDialog('閉じる')!)],
    ['Esc', async () => closeByEsc(screen.getByRole('dialog'))],
  ])('%sで閉じ，もう一度開ける', async (_label, close) => {
    const { container } = render(<PairingDisplayButton sheet={SHEET} />);
    await openDisplay();

    await close();

    expect(container.querySelector('dialog')!.open).toBe(false);
    expect(screen.queryByText('山田')).not.toBeInTheDocument();
    expect(within(await openDisplay()).getByText('山田')).toBeInTheDocument();
  });
});

describe('PairingDisplayButton の全画面表示', () => {
  let fullscreen: FullscreenMock;

  beforeEach(() => {
    fullscreen = installFullscreenMock();
  });

  afterEach(() => {
    fullscreen.restore();
  });

  test('使えないブラウザでは切り替えのボタンを出さず，「閉じる」は出す', async () => {
    fullscreen.setEnabled(undefined);
    render(<PairingDisplayButton sheet={SHEET} />);
    await openDisplay();

    expect(inDialog('全画面にする')).not.toBeInTheDocument();
    expect(inDialog('全画面をやめる')).not.toBeInTheDocument();
    expect(inDialog('閉じる')).toBeInTheDocument();
  });

  test('全画面にするのは dialog の中の要素で，組み合わせと「閉じる」を含む', async () => {
    render(<PairingDisplayButton sheet={SHEET} />);
    const dialog = await openDisplay();

    await userEvent.click(inDialog('全画面にする')!);

    // <dialog> は仕様で全画面にできない（SPEC_01）
    const element = document.fullscreenElement as HTMLElement;
    expect(element).not.toBe(dialog);
    expect(dialog).toContainElement(element);
    expect(within(element).getByText('山田')).toBeInTheDocument();
    expect(within(element).getByRole('button', { name: '閉じる' })).toBeInTheDocument();
    expect(inDialog('全画面にする')).not.toBeInTheDocument();

    await userEvent.click(inDialog('全画面をやめる')!);
    expect(document.fullscreenElement).toBeNull();
    expect(inDialog('全画面にする')).toBeInTheDocument();
  });

  test('ブラウザの操作で全画面が終わると，ボタンが「全画面にする」に戻り，表示は開いたまま', async () => {
    render(<PairingDisplayButton sheet={SHEET} />);
    await openDisplay();
    await userEvent.click(inDialog('全画面にする')!);

    act(() => fullscreen.change(null));

    expect(inDialog('全画面にする')).toBeInTheDocument();
    expect(inDialog('全画面をやめる')).not.toBeInTheDocument();
  });

  test('断られても，大きな表示はそのまま使える', async () => {
    fullscreen.request.mockRejectedValueOnce(new TypeError('Permissions check failed'));
    render(<PairingDisplayButton sheet={SHEET} />);
    const dialog = await openDisplay();

    await userEvent.click(inDialog('全画面にする')!);

    expect(inDialog('全画面にする')).toBeInTheDocument();
    expect(within(dialog).getByText('山田')).toBeInTheDocument();
  });

  test('全画面のまま閉じると，全画面だった要素が画面から外れ（ブラウザの全画面も終わる），開き直すと通常に戻る', async () => {
    render(<PairingDisplayButton sheet={SHEET} />);
    await openDisplay();
    await userEvent.click(inDialog('全画面にする')!);
    const element = document.fullscreenElement!;

    await userEvent.click(inDialog('閉じる')!);
    expect(element.isConnected).toBe(false);
    // 要素が外れるとブラウザが全画面を終える
    act(() => fullscreen.change(null));

    await openDisplay();
    expect(inDialog('全画面にする')).toBeInTheDocument();
  });
});
