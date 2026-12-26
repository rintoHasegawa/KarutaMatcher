import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { AUTH_MESSAGES } from '@/constants/messages';
import { readStoredFilter, writeStoredFilter } from '@personal/lib/filter-storage';

import { useLogout } from './use-logout';

const signOut = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { signOut } }) }));

const assign = vi.fn();

beforeEach(() => {
  signOut.mockReset().mockResolvedValue({ error: null });
  assign.mockReset();
  vi.stubGlobal('location', { assign });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  writeStoredFilter('保存した絞り込み');
});

afterEach(() => {
  writeStoredFilter(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useLogout', () => {
  test('この端末のセッションだけを終え，保存した絞り込みを消して，ログイン画面を読み込む', async () => {
    const { result } = renderHook(() => useLogout());
    await act(() => result.current.logout());

    // global では，かるた会アプリや AI 連携のセッションまで消える
    expect(signOut.mock.calls).toEqual([[{ scope: 'local' }]]);
    expect(readStoredFilter()).toBeNull();
    expect(window.localStorage).toHaveLength(0);
    expect(assign.mock.calls).toEqual([['/login']]);
  });

  test.each([
    ['エラーが返った', () => signOut.mockResolvedValue({ error: new Error('failed') })],
    ['例外になった', () => signOut.mockRejectedValue(new TypeError('Failed to fetch'))],
  ])('%sら，画面を移らずに知らせて，もう一度押せる', async (_label, fail) => {
    fail();
    const { result } = renderHook(() => useLogout());
    await act(() => result.current.logout());

    expect(assign).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ pending: false, error: AUTH_MESSAGES.networkError });
  });
});
