import '@personal/instrumentation-client';

import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ScreenLink } from '@personal/components/ScreenLink';

import { NavigationProvider, useNavigation } from './navigation-context';

vi.mock('next/navigation', () => ({ usePathname: () => window.location.pathname }));

const fetchMock = vi.fn();
/** Next.js の「戻る・進む」の処理の代わり（instrumentation-client より後に登録される） */
const nextPopState = vi.fn();

function Probe() {
  const { pathname, from } = useNavigation();
  return (
    <>
      <output>{`${from} -> ${pathname}`}</output>
      <ScreenLink href="/history">履歴</ScreenLink>
      <ScreenLink href="/opponents/abc">相手</ScreenLink>
    </>
  );
}

const shown = () => screen.getByRole('status').textContent;
const click = (name: string) => userEvent.click(screen.getByRole('link', { name }));
const scrollTo = (y: number) => vi.stubGlobal('scrollY', y);

beforeEach(() => {
  window.history.replaceState(null, '', '/');
  fetchMock.mockReset();
  nextPopState.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('scrollY', 0);
  vi.stubGlobal(
    'scrollTo',
    vi.fn((_x: number, y: number) => scrollTo(y)),
  );
  window.addEventListener('popstate', nextPopState);
});

afterEach(() => {
  window.removeEventListener('popstate', nextPopState);
  vi.unstubAllGlobals();
});

const renderApp = () =>
  render(
    <NavigationProvider>
      <Probe />
    </NavigationProvider>,
  );

describe('画面の切り替え', () => {
  test('通信せずに URL と画面を変え，端末の「戻る・進む」でも Next.js に渡さず切り替える', async () => {
    renderApp();
    expect(shown()).toBe('null -> /');

    await click('履歴');
    expect(shown()).toBe('/ -> /history');
    expect(window.location.pathname).toBe('/history');

    await click('相手');
    expect(shown()).toBe('/history -> /opponents/abc');

    window.history.back();
    await waitFor(() => expect(shown()).toBe('/ -> /history'));
    window.history.back();
    await waitFor(() => expect(shown()).toBe('null -> /'));
    window.history.forward();
    await waitFor(() => expect(shown()).toBe('/ -> /history'));

    expect(nextPopState).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('戻ったときは見ていた位置に戻し，新しく開いた画面は先頭から見せる', async () => {
    renderApp();
    scrollTo(300);
    await click('履歴');
    expect(window.scrollY).toBe(0);

    scrollTo(800);
    await click('相手');
    expect(window.scrollY).toBe(0);

    window.history.back();
    await waitFor(() => expect(window.scrollY).toBe(800));
    window.history.back();
    await waitFor(() => expect(window.scrollY).toBe(300));
  });

  test('今の画面のリンクを押しても履歴を増やさず，先頭へ戻す', async () => {
    renderApp();
    await click('履歴');
    const { length } = window.history;
    scrollTo(500);
    await click('履歴');

    expect(window.history).toHaveLength(length);
    expect(window.scrollY).toBe(0);
    expect(shown()).toBe('/ -> /history');
  });

  test('アプリの画面でないパスへ戻るときは Next.js に任せる', async () => {
    window.history.replaceState(null, '', '/login');
    window.history.pushState(null, '', '/');
    renderApp();
    await act(async () => window.history.back());
    await waitFor(() => expect(nextPopState).toHaveBeenCalledOnce());
  });

  test('新しいタブで開く操作では，今の画面を変えない', async () => {
    renderApp();
    const user = userEvent.setup();
    // jsdom はリンク先への移動に対応していないため，既定の動きが残っていることだけを確かめて止める
    const onClick = vi.fn((event: Event) => {
      const wasPrevented = event.defaultPrevented;
      event.preventDefault();
      return wasPrevented;
    });
    window.addEventListener('click', onClick);
    await user.keyboard('{Control>}');
    await user.click(screen.getByRole('link', { name: '履歴' }));
    window.removeEventListener('click', onClick);

    expect(onClick).toHaveReturnedWith(false);
    expect(shown()).toBe('null -> /');
  });
});
