import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { MATCH_NO_MESSAGES } from '@/constants/messages';

import { useNextMatchNo } from './use-next-match-no';

// apiFetch はグローバル fetch へ引数をそのまま透過するモックにする
vi.mock('@/lib/api/client', () => ({
  apiFetch: (...args: Parameters<typeof fetch>) =>
    (globalThis.fetch as typeof fetch)(...args),
  setActiveOrgId: () => {},
}));

const DATE_A = '2026-04-01';
const DATE_B = '2026-04-02';

function okRes(data: unknown) {
  return { ok: true, json: async () => data } as Response;
}

function ngRes() {
  return { ok: false, json: async () => ({ error: '失敗しました' }) } as Response;
}

/** 応答を保留にし，resolvers[i] で i 番目の要求に応答できるようにする */
function deferFetch() {
  const resolvers: { url: string; resolve: (res: Response) => void; reject: (e: unknown) => void }[] = [];
  (fetch as ReturnType<typeof vi.fn>).mockImplementation(
    (url: string) =>
      new Promise<Response>((resolve, reject) => {
        resolvers.push({ url: String(url), resolve, reject });
      }),
  );
  return resolvers;
}

// 仕様（SPEC_01 対戦履歴の手入力追加）: 試合番号は日付選択時に自動採番される．
// 取得中・取得失敗時は番号を未取得として扱い，前の日付の番号を引き継がない．
describe('useNextMatchNo', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('指定日の次の試合番号を API から取得する', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes({ matchNo: 5 }));

    const { result } = renderHook(() => useNextMatchNo(DATE_A));

    await waitFor(() => expect(result.current.nextMatchNo).toBe(5));
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();
    const urls = (fetch as ReturnType<typeof vi.fn>).mock.calls.map(([url]) => String(url));
    expect(urls).toEqual([`/api/matches/next-match-no?date=${DATE_A}`]);
  });

  test('取得中は番号が null で loading が true', async () => {
    const resolvers = deferFetch();

    const { result } = renderHook(() => useNextMatchNo(DATE_A));

    expect(result.current.nextMatchNo).toBeNull();
    expect(result.current.loading).toBe(true);
    expect(result.current.error).toBeNull();

    await waitFor(() => expect(resolvers).toHaveLength(1));
    await act(async () => {
      resolvers[0].resolve(okRes({ matchNo: 2 }));
    });
    expect(result.current.nextMatchNo).toBe(2);
    expect(result.current.loading).toBe(false);
  });

  describe('取得失敗', () => {
    test('API がエラー応答を返すと番号は null で fetchFailed エラーになる', async () => {
      (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(ngRes());

      const { result } = renderHook(() => useNextMatchNo(DATE_A));

      await waitFor(() => expect(result.current.error).toBe(MATCH_NO_MESSAGES.fetchFailed));
      expect(result.current.nextMatchNo).toBeNull();
      expect(result.current.loading).toBe(false);
    });

    test('通信エラーでも番号は null で fetchFailed エラーになる', async () => {
      (fetch as ReturnType<typeof vi.fn>).mockRejectedValue(new TypeError('Failed to fetch'));

      const { result } = renderHook(() => useNextMatchNo(DATE_A));

      await waitFor(() => expect(result.current.error).toBe(MATCH_NO_MESSAGES.fetchFailed));
      expect(result.current.nextMatchNo).toBeNull();
      expect(result.current.loading).toBe(false);
    });

    test.each([
      ['matchNo が無い', {}],
      ['matchNo が文字列', { matchNo: '3' }],
      ['matchNo が null', { matchNo: null }],
    ])('応答が不正（%s）なら番号は null で fetchFailed エラーになる', async (_label, body) => {
      (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes(body));

      const { result } = renderHook(() => useNextMatchNo(DATE_A));

      await waitFor(() => expect(result.current.error).toBe(MATCH_NO_MESSAGES.fetchFailed));
      expect(result.current.nextMatchNo).toBeNull();
    });

    test('応答の JSON 解析に失敗しても fetchFailed エラーになる', async () => {
      (fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
        ok: true,
        json: async () => {
          throw new SyntaxError('Unexpected token');
        },
      } as unknown as Response);

      const { result } = renderHook(() => useNextMatchNo(DATE_A));

      await waitFor(() => expect(result.current.error).toBe(MATCH_NO_MESSAGES.fetchFailed));
      expect(result.current.nextMatchNo).toBeNull();
    });

    // 仕様（Issue #360）: 応答が無い取得は失敗として扱う（未取得のまま保存できない状態を続けない）
    test.each([
      { label: '既定は 15 秒', timeoutMs: undefined, expected: 15_000 },
      { label: '引数で 5 秒', timeoutMs: 5_000, expected: 5_000 },
    ])('応答が無いまま時間が過ぎたら fetchFailed エラーになる（$label）', async ({ timeoutMs, expected }) => {
      const controller = new AbortController();
      const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
      (fetch as ReturnType<typeof vi.fn>).mockImplementation(
        (_url: string, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
          }),
      );

      const { result } = renderHook(() => useNextMatchNo(DATE_A, timeoutMs));
      expect(result.current.loading).toBe(true);
      expect(timeout.mock.calls).toEqual([[expected]]);

      await act(async () => controller.abort(new DOMException('timeout', 'TimeoutError')));

      expect(result.current.error).toBe(MATCH_NO_MESSAGES.fetchFailed);
      expect(result.current.nextMatchNo).toBeNull();
      expect(result.current.loading).toBe(false);
    });
  });

  describe('日付の切り替え', () => {
    test('日付を切り替えた直後のレンダーから前の日付の番号を返さない', async () => {
      const resolvers = deferFetch();
      const { result, rerender } = renderHook(({ date }) => useNextMatchNo(date), {
        initialProps: { date: DATE_A },
      });
      await waitFor(() => expect(resolvers).toHaveLength(1));
      await act(async () => {
        resolvers[0].resolve(okRes({ matchNo: 4 }));
      });
      expect(result.current.nextMatchNo).toBe(4);

      rerender({ date: DATE_B });

      expect(result.current.nextMatchNo).toBeNull();
      expect(result.current.loading).toBe(true);
      expect(result.current.error).toBeNull();
    });

    test('前の日付の取得失敗エラーは日付を切り替えると消える', async () => {
      const resolvers = deferFetch();
      const { result, rerender } = renderHook(({ date }) => useNextMatchNo(date), {
        initialProps: { date: DATE_A },
      });
      await waitFor(() => expect(resolvers).toHaveLength(1));
      await act(async () => {
        resolvers[0].resolve(ngRes());
      });
      expect(result.current.error).toBe(MATCH_NO_MESSAGES.fetchFailed);

      rerender({ date: DATE_B });
      expect(result.current.error).toBeNull();
      expect(result.current.loading).toBe(true);

      await waitFor(() => expect(resolvers).toHaveLength(2));
      expect(resolvers[1].url).toBe(`/api/matches/next-match-no?date=${DATE_B}`);
      await act(async () => {
        resolvers[1].resolve(okRes({ matchNo: 8 }));
      });
      expect(result.current.nextMatchNo).toBe(8);
      expect(result.current.error).toBeNull();
    });

    test('切り替え前の日付の古い応答が後から届いても破棄する', async () => {
      const resolvers = deferFetch();
      const { result, rerender } = renderHook(({ date }) => useNextMatchNo(date), {
        initialProps: { date: DATE_A },
      });
      await waitFor(() => expect(resolvers).toHaveLength(1));

      rerender({ date: DATE_B });
      await waitFor(() => expect(resolvers).toHaveLength(2));

      await act(async () => {
        resolvers[1].resolve(okRes({ matchNo: 7 }));
      });
      expect(result.current.nextMatchNo).toBe(7);

      await act(async () => {
        resolvers[0].resolve(okRes({ matchNo: 2 }));
      });
      expect(result.current.nextMatchNo).toBe(7);
      expect(result.current.error).toBeNull();
    });

    test('古い応答が新しい日付の応答より前に届いても採用しない', async () => {
      const resolvers = deferFetch();
      const { result, rerender } = renderHook(({ date }) => useNextMatchNo(date), {
        initialProps: { date: DATE_A },
      });
      await waitFor(() => expect(resolvers).toHaveLength(1));

      rerender({ date: DATE_B });
      await waitFor(() => expect(resolvers).toHaveLength(2));

      await act(async () => {
        resolvers[0].resolve(okRes({ matchNo: 2 }));
      });
      expect(result.current.nextMatchNo).toBeNull();
      expect(result.current.loading).toBe(true);
      expect(result.current.error).toBeNull();
    });

    test('切り替え前の日付の古い失敗応答が後から届いてもエラーにしない', async () => {
      const resolvers = deferFetch();
      const { result, rerender } = renderHook(({ date }) => useNextMatchNo(date), {
        initialProps: { date: DATE_A },
      });
      await waitFor(() => expect(resolvers).toHaveLength(1));

      rerender({ date: DATE_B });
      await waitFor(() => expect(resolvers).toHaveLength(2));
      await act(async () => {
        resolvers[1].resolve(okRes({ matchNo: 7 }));
      });

      await act(async () => {
        resolvers[0].resolve(ngRes());
      });
      expect(result.current.nextMatchNo).toBe(7);
      expect(result.current.error).toBeNull();
    });
  });
  // Issue #192: 保存で番号が進んだ後，同じ日付のまま次の番号を取り直す
  describe('refresh（同じ日付での取り直し）', () => {
    test('refresh を呼ぶと同じ日付で API を取り直し，新しい番号を返す', async () => {
      const resolvers = deferFetch();
      const { result } = renderHook(() => useNextMatchNo(DATE_A));
      await waitFor(() => expect(resolvers).toHaveLength(1));
      await act(async () => {
        resolvers[0].resolve(okRes({ matchNo: 3 }));
      });
      expect(result.current.nextMatchNo).toBe(3);

      act(() => {
        result.current.refresh();
      });

      await waitFor(() => expect(resolvers).toHaveLength(2));
      expect(resolvers[1].url).toBe(`/api/matches/next-match-no?date=${DATE_A}`);
      await act(async () => {
        resolvers[1].resolve(okRes({ matchNo: 4 }));
      });
      expect(result.current.nextMatchNo).toBe(4);
      expect(result.current.loading).toBe(false);
      expect(result.current.error).toBeNull();
    });

    test('取り直し中は前の番号を返さず null・loading になる', async () => {
      const resolvers = deferFetch();
      const { result } = renderHook(() => useNextMatchNo(DATE_A));
      await waitFor(() => expect(resolvers).toHaveLength(1));
      await act(async () => {
        resolvers[0].resolve(okRes({ matchNo: 3 }));
      });

      act(() => {
        result.current.refresh();
      });

      expect(result.current.nextMatchNo).toBeNull();
      expect(result.current.loading).toBe(true);
      expect(result.current.error).toBeNull();
    });

    test('前回の取得失敗エラーは取り直し中に消え，成功すれば番号を返す', async () => {
      const resolvers = deferFetch();
      const { result } = renderHook(() => useNextMatchNo(DATE_A));
      await waitFor(() => expect(resolvers).toHaveLength(1));
      await act(async () => {
        resolvers[0].resolve(ngRes());
      });
      expect(result.current.error).toBe(MATCH_NO_MESSAGES.fetchFailed);

      act(() => {
        result.current.refresh();
      });
      expect(result.current.error).toBeNull();
      expect(result.current.loading).toBe(true);

      await waitFor(() => expect(resolvers).toHaveLength(2));
      await act(async () => {
        resolvers[1].resolve(okRes({ matchNo: 6 }));
      });
      expect(result.current.nextMatchNo).toBe(6);
      expect(result.current.error).toBeNull();
    });

    test('取り直しが失敗したら番号は null で fetchFailed エラーになる', async () => {
      const resolvers = deferFetch();
      const { result } = renderHook(() => useNextMatchNo(DATE_A));
      await waitFor(() => expect(resolvers).toHaveLength(1));
      await act(async () => {
        resolvers[0].resolve(okRes({ matchNo: 3 }));
      });

      act(() => {
        result.current.refresh();
      });
      await waitFor(() => expect(resolvers).toHaveLength(2));
      await act(async () => {
        resolvers[1].resolve(ngRes());
      });

      expect(result.current.nextMatchNo).toBeNull();
      expect(result.current.error).toBe(MATCH_NO_MESSAGES.fetchFailed);
      expect(result.current.loading).toBe(false);
    });

    test('取り直し前の古い応答が後から届いても破棄する', async () => {
      const resolvers = deferFetch();
      const { result } = renderHook(() => useNextMatchNo(DATE_A));
      await waitFor(() => expect(resolvers).toHaveLength(1));

      // 最初の取得が終わる前に取り直す
      act(() => {
        result.current.refresh();
      });
      await waitFor(() => expect(resolvers).toHaveLength(2));

      await act(async () => {
        resolvers[1].resolve(okRes({ matchNo: 5 }));
      });
      expect(result.current.nextMatchNo).toBe(5);

      await act(async () => {
        resolvers[0].resolve(okRes({ matchNo: 4 }));
      });
      expect(result.current.nextMatchNo).toBe(5);
    });

    test('古い応答が取り直しの応答より先に届いても採用しない', async () => {
      const resolvers = deferFetch();
      const { result } = renderHook(() => useNextMatchNo(DATE_A));
      await waitFor(() => expect(resolvers).toHaveLength(1));

      act(() => {
        result.current.refresh();
      });
      await waitFor(() => expect(resolvers).toHaveLength(2));

      await act(async () => {
        resolvers[0].resolve(okRes({ matchNo: 4 }));
      });
      expect(result.current.nextMatchNo).toBeNull();
      expect(result.current.loading).toBe(true);
    });

    test('refresh は再レンダーをまたいで同じ関数を返す', async () => {
      (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes({ matchNo: 1 }));
      const { result, rerender } = renderHook(() => useNextMatchNo(DATE_A));
      const first = result.current.refresh;

      await waitFor(() => expect(result.current.nextMatchNo).toBe(1));
      rerender();

      expect(result.current.refresh).toBe(first);
    });
  });
  // 仕様（Issue #224）: 日付が未確定（null．サーバー描画・ハイドレーション中）の間は API を呼ばず，
  // 番号は未取得（null）のまま．日付が確定したら取得する
  describe('日付が未確定（null）のとき', () => {
    test('API を呼ばず，番号は null・loading は true・エラーなし', async () => {
      (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes({ matchNo: 5 }));

      const { result } = renderHook(() => useNextMatchNo(null));

      // 非同期の取得が走らないことを確かめるため，マイクロタスクを流してから判定する
      await act(async () => {
        await Promise.resolve();
      });
      expect(fetch).not.toHaveBeenCalled();
      expect(result.current.nextMatchNo).toBeNull();
      expect(result.current.loading).toBe(true);
      expect(result.current.error).toBeNull();
    });

    test('null の間に refresh を呼んでも API を呼ばない', async () => {
      (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes({ matchNo: 5 }));

      const { result } = renderHook(() => useNextMatchNo(null));
      await act(async () => {
        result.current.refresh();
        await Promise.resolve();
      });

      expect(fetch).not.toHaveBeenCalled();
      expect(result.current.nextMatchNo).toBeNull();
    });

    test('null から日付が確定すると，その日付で取得する', async () => {
      (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes({ matchNo: 3 }));

      const { result, rerender } = renderHook(
        ({ date }: { date: string | null }) => useNextMatchNo(date),
        { initialProps: { date: null as string | null } },
      );
      expect(fetch).not.toHaveBeenCalled();

      rerender({ date: DATE_A });

      await waitFor(() => expect(result.current.nextMatchNo).toBe(3));
      const urls = (fetch as ReturnType<typeof vi.fn>).mock.calls.map(([url]) => String(url));
      expect(urls).toEqual([`/api/matches/next-match-no?date=${DATE_A}`]);
    });
  });
});
