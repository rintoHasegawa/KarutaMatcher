import { useRef } from 'react';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { installFullscreenMock, type FullscreenMock } from '@/test-utils/fullscreen-mock';

import { useFullscreen } from './use-fullscreen';

function Target() {
  const ref = useRef<HTMLDivElement>(null);
  const { supported, isFullscreen, toggle } = useFullscreen(ref);
  return (
    <div ref={ref} data-testid="target">
      <button onClick={toggle}>切り替え</button>
      <output>{`${supported ? '対応' : '非対応'}・${isFullscreen ? '全画面' : '通常'}`}</output>
    </div>
  );
}

const state = () => screen.getByRole('status').textContent;
const clickToggle = () => userEvent.click(screen.getByRole('button', { name: '切り替え' }));

describe('useFullscreen', () => {
  let fullscreen: FullscreenMock;

  beforeEach(() => {
    fullscreen = installFullscreenMock();
  });

  afterEach(() => {
    fullscreen.restore();
  });

  test('切り替えると渡した要素を全画面にし，もう一度切り替えるとやめる', async () => {
    render(<Target />);
    expect(state()).toBe('対応・通常');

    await clickToggle();
    expect(document.fullscreenElement).toBe(screen.getByTestId('target'));
    expect(state()).toBe('対応・全画面');

    await clickToggle();
    expect(document.fullscreenElement).toBeNull();
    expect(state()).toBe('対応・通常');
  });

  test('ブラウザの操作で終わっても状態が合い，次の切り替えで再び全画面になる', async () => {
    render(<Target />);
    await clickToggle();

    act(() => fullscreen.change(null));
    expect(state()).toBe('対応・通常');

    await clickToggle();
    expect(state()).toBe('対応・全画面');
  });

  test('ほかの要素が全画面になっても，全画面とは扱わない', () => {
    render(<Target />);
    act(() => fullscreen.change(document.body));
    expect(state()).toBe('対応・通常');
  });

  test('全画面にするのを断られてもエラーにせず，状態を変えない', async () => {
    fullscreen.request.mockRejectedValueOnce(new TypeError('Permissions check failed'));
    render(<Target />);

    // 投げられると未処理の rejection になり，vitest が失敗にする
    await clickToggle();

    expect(fullscreen.request).toHaveBeenCalledTimes(1);
    expect(state()).toBe('対応・通常');
  });

  test('やめるのを断られてもエラーにせず，全画面のままにする', async () => {
    render(<Target />);
    await clickToggle();
    fullscreen.exit.mockRejectedValueOnce(new TypeError('Not in fullscreen'));

    await clickToggle();

    expect(fullscreen.exit).toHaveBeenCalledTimes(1);
    expect(state()).toBe('対応・全画面');
  });

  test.each([
    ['fullscreenEnabled が無い', undefined],
    ['fullscreenEnabled が false', false],
  ])('%sブラウザでは対応していないと返す', (_label, enabled) => {
    fullscreen.setEnabled(enabled);
    render(<Target />);
    expect(state()).toBe('非対応・通常');
  });

  test('画面から外れたら，全画面の変化を聞くのをやめる', () => {
    const add = vi.spyOn(document, 'addEventListener');
    const remove = vi.spyOn(document, 'removeEventListener');
    const { unmount } = render(<Target />);
    const listener = add.mock.calls.find(([type]) => type === 'fullscreenchange')?.[1];
    expect(listener).toBeDefined();

    unmount();

    expect(remove).toHaveBeenCalledWith('fullscreenchange', listener);
    add.mockRestore();
    remove.mockRestore();
  });
});
