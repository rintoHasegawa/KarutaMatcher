import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { DEFAULT_SORT_ORDER } from '@/constants/sort';

import { useSortSettings } from './use-sort-settings';

/**
 * 特性化テスト（characterization test）
 * useEffect 内の同期 setState を解消するリファクタの安全網として、
 * 現状の挙動をそのまま固定する。
 */

function okRes(data: unknown) {
  return { ok: true, json: async () => data };
}

function errRes(data: unknown = {}) {
  return { ok: false, json: async () => data };
}

describe('useSortSettings（特性化テスト）', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('初期状態は loading=true, sortOrder=DEFAULT_SORT_ORDER, error=null', () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes({ sortOrder: ['rank'] }));

    const { result } = renderHook(() => useSortSettings());

    expect(result.current.loading).toBe(true);
    expect(result.current.sortOrder).toEqual(DEFAULT_SORT_ORDER);
    expect(result.current.error).toBeNull();
  });

  test('マウント後の GET 成功で loading=false, sortOrder にレスポンスが設定される', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes({ sortOrder: ['rank', 'name', 'grade'] }));

    const { result } = renderHook(() => useSortSettings());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.sortOrder).toEqual(['rank', 'name', 'grade']);
    expect(result.current.error).toBeNull();
    expect(fetch).toHaveBeenCalledWith('/api/sort-settings');
  });

  test('GET 成功でも sortOrder が無ければ DEFAULT_SORT_ORDER になる', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes({}));

    const { result } = renderHook(() => useSortSettings());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.sortOrder).toEqual(DEFAULT_SORT_ORDER);
  });

  test('マウント後の GET 失敗で loading=false, error="ソート設定の取得に失敗しました"', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(errRes());

    const { result } = renderHook(() => useSortSettings());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe('ソート設定の取得に失敗しました');
    expect(result.current.sortOrder).toEqual(DEFAULT_SORT_ORDER);
  });

  test('updateSortOrder 成功で true、sortOrder が即時更新される', async () => {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce(okRes({ sortOrder: ['name', 'rank', 'grade'] }))
      .mockResolvedValueOnce(okRes({}));

    const { result } = renderHook(() => useSortSettings());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let ret: boolean | undefined;
    await act(async () => {
      ret = await result.current.updateSortOrder(['grade', 'rank', 'name']);
    });

    expect(ret).toBe(true);
    expect(result.current.sortOrder).toEqual(['grade', 'rank', 'name']);
    expect(fetch).toHaveBeenCalledWith('/api/sort-settings', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sortOrder: ['grade', 'rank', 'name'] }),
    });
  });

  test('updateSortOrder 失敗で false を返し、PATCH 失敗後に再 GET される', async () => {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce(okRes({ sortOrder: ['name', 'rank', 'grade'] })) // 初回 GET
      .mockResolvedValueOnce(errRes()) // PATCH 失敗
      .mockResolvedValueOnce(okRes({ sortOrder: ['name', 'rank', 'grade'] })); // 再 GET（成功）

    const { result } = renderHook(() => useSortSettings());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let ret: boolean | undefined;
    await act(async () => {
      ret = await result.current.updateSortOrder(['grade', 'rank', 'name']);
    });

    expect(ret).toBe(false);
    // PATCH 失敗後に再 GET（GET が計2回呼ばれる）
    const getCalls = fetchMock.mock.calls.filter((c) => c[0] === '/api/sort-settings' && c[1] === undefined);
    expect(getCalls.length).toBe(2);
    // 現状の挙動: PATCH 失敗で error が一旦設定されるが、直後の再 GET 成功で
    // fetchSettings 冒頭の setError(null) により error は null に戻る。
    expect(result.current.error).toBeNull();
    // 楽観的更新で sortOrder は即時に更新され、再 GET 成功後も維持される
    expect(result.current.sortOrder).toEqual(['name', 'rank', 'grade']);
  });

  test('updateSortOrder 失敗かつ再 GET も失敗すると error が残る', async () => {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce(okRes({ sortOrder: ['name', 'rank', 'grade'] })) // 初回 GET
      .mockResolvedValueOnce(errRes()) // PATCH 失敗
      .mockResolvedValueOnce(errRes()); // 再 GET も失敗

    const { result } = renderHook(() => useSortSettings());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.updateSortOrder(['grade', 'rank', 'name']);
    });

    // 再 GET 失敗時は fetchSettings 側のエラーメッセージで上書きされる
    await waitFor(() => expect(result.current.error).toBe('ソート設定の取得に失敗しました'));
  });
});
