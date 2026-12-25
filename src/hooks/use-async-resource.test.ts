import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, test, vi } from 'vitest';

import { useAsyncResource } from './use-async-resource';

describe('useAsyncResource', () => {
  test('初期状態は loading=true, data=initialData, error=null', () => {
    const fetcher = vi.fn().mockResolvedValue(['x']);
    const { result } = renderHook(() => useAsyncResource(fetcher, [] as string[], 'failed'));

    expect(result.current.loading).toBe(true);
    expect(result.current.data).toEqual([]);
    expect(result.current.error).toBeNull();
  });

  test('マウント後に fetcher 成功で data 設定・loading=false', async () => {
    const fetcher = vi.fn().mockResolvedValue(['a', 'b']);
    const { result } = renderHook(() => useAsyncResource(fetcher, [] as string[], 'failed'));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.data).toEqual(['a', 'b']);
    expect(result.current.error).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  test('fetcher が throw すると error にメッセージが設定され data は初期値のまま', async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useAsyncResource(fetcher, ['init'] as string[], 'failed'));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe('failed');
    expect(result.current.data).toEqual(['init']);
  });

  test('refetch で再取得され、error はクリアされる', async () => {
    const fetcher = vi
      .fn()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce(['ok']);
    const { result } = renderHook(() => useAsyncResource(fetcher, [] as string[], 'failed'));

    await waitFor(() => expect(result.current.error).toBe('failed'));

    await act(async () => {
      await result.current.refetch();
    });

    expect(result.current.error).toBeNull();
    expect(result.current.data).toEqual(['ok']);
  });

  test('setData で楽観的更新・ロールバックができる', async () => {
    const fetcher = vi.fn().mockResolvedValue(['a']);
    const { result } = renderHook(() => useAsyncResource(fetcher, [] as string[], 'failed'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.setData(['optimistic']));
    expect(result.current.data).toEqual(['optimistic']);

    act(() => result.current.setData(['a']));
    expect(result.current.data).toEqual(['a']);
  });

  test('refresh は loading を立てずに取り直す（取り直しの間も今のデータを出したまま）', async () => {
    let release!: (v: string[]) => void;
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(['a'])
      .mockImplementationOnce(
        () =>
          new Promise<string[]>((r) => {
            release = r;
          }),
      );
    const { result } = renderHook(() => useAsyncResource(fetcher, [] as string[], 'failed'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    let pending!: Promise<void>;
    act(() => {
      pending = result.current.refresh();
    });
    expect(result.current.loading).toBe(false);
    expect(result.current.data).toEqual(['a']);

    await act(async () => {
      release(['b']);
      await pending;
    });
    expect(result.current.loading).toBe(false);
    expect(result.current.data).toEqual(['b']);
  });

  test('refresh が失敗すると error を設定し，data は前のまま', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(['a']).mockRejectedValueOnce(new Error('boom'));
    const { result } = renderHook(() => useAsyncResource(fetcher, [] as string[], 'failed'));
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.error).toBe('failed');
    expect(result.current.data).toEqual(['a']);
    expect(result.current.loading).toBe(false);
  });

  // 仕様（Issue #258）: ほかの人の変更を反映しただけで，保存の失敗の表示が消えないようにする
  test('refresh が成功しても，保存の失敗（setError した error）は消えない．refetch なら消える', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(['a']).mockResolvedValue(['b']);
    const { result } = renderHook(() => useAsyncResource(fetcher, [] as string[], 'failed'));
    await waitFor(() => expect(result.current.loading).toBe(false));
    act(() => result.current.setError('保存できませんでした'));

    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.data).toEqual(['b']);
    expect(result.current.error).toBe('保存できませんでした');

    await act(async () => {
      await result.current.refetch();
    });
    expect(result.current.error).toBeNull();
  });

  test('refresh が成功すると，取得の失敗の error は消える', async () => {
    const fetcher = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValueOnce(['ok']);
    const { result } = renderHook(() => useAsyncResource(fetcher, [] as string[], 'failed'));
    await waitFor(() => expect(result.current.error).toBe('failed'));

    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.error).toBeNull();
    expect(result.current.data).toEqual(['ok']);
  });

  describe('応答が前後したとき', () => {
    /** 取得のたびに保留にする fetcher（calls[i] で i 番目の取得に応答する） */
    async function renderDeferred() {
      const calls: { resolve: (v: string[]) => void; reject: (e: Error) => void }[] = [];
      const fetcher = () => new Promise<string[]>((resolve, reject) => calls.push({ resolve, reject }));
      const { result } = renderHook(() => {
        // 毎回同じ fetcher を渡す（参照安定）
        return useAsyncResource(fetcher, [] as string[], 'failed');
      });
      await waitFor(() => expect(calls).toHaveLength(1));
      return { result, calls };
    }

    test('後から始めた refresh の結果を，遅れて届いた初回の取得で上書きしない', async () => {
      const { result, calls } = await renderDeferred();
      act(() => void result.current.refresh());
      await act(async () => calls[1].resolve(['new']));
      await act(async () => calls[0].resolve(['old']));

      expect(result.current.data).toEqual(['new']);
      expect(result.current.loading).toBe(false);
    });

    test('後から始めた refresh が成功していれば，遅れて届いた初回の取得の失敗を表示しない', async () => {
      const { result, calls } = await renderDeferred();
      act(() => void result.current.refresh());
      await act(async () => calls[1].resolve(['new']));
      await act(async () => calls[0].reject(new Error('boom')));

      expect(result.current.error).toBeNull();
      expect(result.current.data).toEqual(['new']);
      expect(result.current.loading).toBe(false);
    });

    test('順番どおりに届けば，途中の結果も最後の結果も反映する', async () => {
      const { result, calls } = await renderDeferred();
      act(() => void result.current.refresh());
      await act(async () => calls[0].resolve(['first']));
      expect(result.current.data).toEqual(['first']);
      await act(async () => calls[1].resolve(['second']));
      expect(result.current.data).toEqual(['second']);
    });

    test('後から始めた refresh だけ失敗したら，初回の取得の結果は出し，失敗の表示も残す', async () => {
      const { result, calls } = await renderDeferred();
      act(() => void result.current.refresh());
      await act(async () => calls[1].reject(new Error('boom')));
      await act(async () => calls[0].resolve(['first']));

      expect(result.current.data).toEqual(['first']);
      expect(result.current.error).toBe('failed');
      expect(result.current.loading).toBe(false);
    });
  });
});
