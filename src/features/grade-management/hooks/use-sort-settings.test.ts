import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { DEFAULT_SORT_ORDER } from '@/constants/sort';
import { SORT_SETTINGS_MESSAGES } from '@/constants/messages';

import { useSortSettings } from './use-sort-settings';

// apiFetch は x-org-id ヘッダを付与する fetch ラッパ。ここでは HTTP 呼び出し内容の
// 検証が目的のため、グローバル fetch へ引数をそのまま透過するモックにする
// （x-org-id 付与自体は src/lib/api/client.test.ts で検証する）。
vi.mock('@/lib/api/client', () => ({
  apiFetch: (...args: Parameters<typeof fetch>) =>
    (globalThis.fetch as typeof fetch)(...args),
  setActiveOrgId: () => {},
}));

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
    expect(result.current.error).toBe(SORT_SETTINGS_MESSAGES.fetchFailed);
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

  test('updateSortOrder 失敗で false を返し、ローカルロールバックされ error が残る', async () => {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce(okRes({ sortOrder: ['name', 'rank', 'grade'] })) // 初回 GET
      .mockResolvedValueOnce(errRes()); // PATCH 失敗

    const { result } = renderHook(() => useSortSettings());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let ret: boolean | undefined;
    await act(async () => {
      ret = await result.current.updateSortOrder(['grade', 'rank', 'name']);
    });

    expect(ret).toBe(false);
    // 失敗時は再 GET しない（GET は初回の1回のみ）
    const getCalls = fetchMock.mock.calls.filter((c) => c[0] === '/api/sort-settings' && c[1] === undefined);
    expect(getCalls.length).toBe(1);
    // 楽観的更新はローカルでロールバックされ、直前の値に戻る
    expect(result.current.sortOrder).toEqual(['name', 'rank', 'grade']);
    // エラーは保持される（再 GET で消えない）
    expect(result.current.error).toBe(SORT_SETTINGS_MESSAGES.updateFailed);
  });

  test('updateSortOrder は通信エラーでも例外を投げず，元の順序に戻してエラーを出す', async () => {
    (fetch as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce(okRes({ sortOrder: ['name', 'rank', 'grade'] }))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));

    const { result } = renderHook(() => useSortSettings());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let ret: boolean | undefined;
    await act(async () => {
      ret = await result.current.updateSortOrder(['grade', 'rank', 'name']);
    });

    expect(ret).toBe(false);
    expect(result.current.sortOrder).toEqual(['name', 'rank', 'grade']);
    expect(result.current.error).toBe(SORT_SETTINGS_MESSAGES.updateFailed);
  });

  describe('初回 GET の応答前に並べ替えたとき', () => {
    async function renderPending(patch: () => Promise<unknown>, later: () => Promise<unknown>) {
      let releaseGet!: (res: unknown) => void;
      let gets = 0;
      (fetch as ReturnType<typeof vi.fn>).mockImplementation((_url: string, init?: RequestInit) => {
        if (init?.method === 'PATCH') return patch();
        gets += 1;
        return gets === 1 ? new Promise((r) => (releaseGet = r)) : later();
      });
      const { result } = renderHook(() => useSortSettings());
      await waitFor(() => expect(releaseGet).toBeDefined());
      return { result, releaseGet: (res: unknown) => releaseGet(res) };
    }

    test('保存した順序を，遅れて届いた初回 GET の古い順序で上書きしない', async () => {
      const { result, releaseGet } = await renderPending(
        async () => okRes({}),
        async () => okRes({}),
      );
      await act(async () => {
        await result.current.updateSortOrder(['grade', 'rank', 'name']);
      });
      await act(async () => releaseGet(okRes({ sortOrder: ['name', 'rank', 'grade'] })));

      expect(result.current.sortOrder).toEqual(['grade', 'rank', 'name']);
      expect(result.current.loading).toBe(false);
    });

    test('保存に失敗したら，初期値ではなくサーバーの順序に戻し，エラーは残す', async () => {
      const saved = okRes({ sortOrder: ['name', 'rank', 'grade'] });
      const { result, releaseGet } = await renderPending(
        async () => errRes(),
        async () => saved,
      );
      await act(async () => {
        const updating = result.current.updateSortOrder(['grade', 'rank', 'name']);
        releaseGet(saved);
        await updating;
      });

      expect(result.current.sortOrder).toEqual(['name', 'rank', 'grade']);
      expect(result.current.error).toBe(SORT_SETTINGS_MESSAGES.updateFailed);
    });
  });
});
