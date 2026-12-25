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

type PendingRequest = {
  url: string;
  resolve: (res: Response) => void;
  reject: (e: unknown) => void;
};

/** 応答を保留にし，resolvers[i] で i 番目の要求に応答できるようにする */
function deferFetch() {
  const resolvers: PendingRequest[] = [];
  (fetch as ReturnType<typeof vi.fn>).mockImplementation(
    (url: string) =>
      new Promise<Response>((resolve, reject) => {
        resolvers.push({ url: String(url), resolve, reject });
      }),
  );
  return resolvers;
}

/** 保留中の要求に応答する */
async function respond(request: PendingRequest, res: Response) {
  await act(async () => {
    request.resolve(res);
  });
}

/** 応答を保留にして DATE_A で描画し，1 件目の要求が出るまで待つ（応答はしない） */
async function renderUntilFirstRequest() {
  const resolvers = deferFetch();
  const { result, rerender } = renderHook(({ date }) => useNextMatchNo(date), {
    initialProps: { date: DATE_A },
  });
  await waitFor(() => expect(resolvers).toHaveLength(1));
  return { resolvers, result, rerender };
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
    await respond(resolvers[0], okRes({ matchNo: 2 }));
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
      const { resolvers, result, rerender } = await renderUntilFirstRequest();
      await respond(resolvers[0], okRes({ matchNo: 4 }));
      expect(result.current.nextMatchNo).toBe(4);

      rerender({ date: DATE_B });

      expect(result.current.nextMatchNo).toBeNull();
      expect(result.current.loading).toBe(true);
      expect(result.current.error).toBeNull();
    });

    test('前の日付の取得失敗エラーは日付を切り替えると消える', async () => {
      const { resolvers, result, rerender } = await renderUntilFirstRequest();
      await respond(resolvers[0], ngRes());
      expect(result.current.error).toBe(MATCH_NO_MESSAGES.fetchFailed);

      rerender({ date: DATE_B });
      expect(result.current.error).toBeNull();
      expect(result.current.loading).toBe(true);

      await waitFor(() => expect(resolvers).toHaveLength(2));
      expect(resolvers[1].url).toBe(`/api/matches/next-match-no?date=${DATE_B}`);
      await respond(resolvers[1], okRes({ matchNo: 8 }));
      expect(result.current.nextMatchNo).toBe(8);
      expect(result.current.error).toBeNull();
    });

    test('切り替え前の日付の古い応答が後から届いても破棄する', async () => {
      const { resolvers, result, rerender } = await renderUntilFirstRequest();

      rerender({ date: DATE_B });
      await waitFor(() => expect(resolvers).toHaveLength(2));

      await respond(resolvers[1], okRes({ matchNo: 7 }));
      expect(result.current.nextMatchNo).toBe(7);

      await respond(resolvers[0], okRes({ matchNo: 2 }));
      expect(result.current.nextMatchNo).toBe(7);
      expect(result.current.error).toBeNull();
    });

    test('古い応答が新しい日付の応答より前に届いても採用しない', async () => {
      const { resolvers, result, rerender } = await renderUntilFirstRequest();

      rerender({ date: DATE_B });
      await waitFor(() => expect(resolvers).toHaveLength(2));

      await respond(resolvers[0], okRes({ matchNo: 2 }));
      expect(result.current.nextMatchNo).toBeNull();
      expect(result.current.loading).toBe(true);
      expect(result.current.error).toBeNull();
    });

    test('切り替え前の日付の古い失敗応答が後から届いてもエラーにしない', async () => {
      const { resolvers, result, rerender } = await renderUntilFirstRequest();

      rerender({ date: DATE_B });
      await waitFor(() => expect(resolvers).toHaveLength(2));
      await respond(resolvers[1], okRes({ matchNo: 7 }));

      await respond(resolvers[0], ngRes());
      expect(result.current.nextMatchNo).toBe(7);
      expect(result.current.error).toBeNull();
    });
  });
  // Issue #192: 保存で番号が進んだ後，同じ日付のまま次の番号を取り直す
  describe('refresh（同じ日付での取り直し）', () => {
    test('refresh を呼ぶと同じ日付で API を取り直し，新しい番号を返す', async () => {
      const { resolvers, result } = await renderUntilFirstRequest();
      await respond(resolvers[0], okRes({ matchNo: 3 }));
      expect(result.current.nextMatchNo).toBe(3);

      act(() => {
        result.current.refresh();
      });

      await waitFor(() => expect(resolvers).toHaveLength(2));
      expect(resolvers[1].url).toBe(`/api/matches/next-match-no?date=${DATE_A}`);
      await respond(resolvers[1], okRes({ matchNo: 4 }));
      expect(result.current.nextMatchNo).toBe(4);
      expect(result.current.loading).toBe(false);
      expect(result.current.error).toBeNull();
    });

    test('取り直し中は前の番号を返さず null・loading になる', async () => {
      const { resolvers, result } = await renderUntilFirstRequest();
      await respond(resolvers[0], okRes({ matchNo: 3 }));

      act(() => {
        result.current.refresh();
      });

      expect(result.current.nextMatchNo).toBeNull();
      expect(result.current.loading).toBe(true);
      expect(result.current.error).toBeNull();
    });

    test('前回の取得失敗エラーは取り直し中に消え，成功すれば番号を返す', async () => {
      const { resolvers, result } = await renderUntilFirstRequest();
      await respond(resolvers[0], ngRes());
      expect(result.current.error).toBe(MATCH_NO_MESSAGES.fetchFailed);

      act(() => {
        result.current.refresh();
      });
      expect(result.current.error).toBeNull();
      expect(result.current.loading).toBe(true);

      await waitFor(() => expect(resolvers).toHaveLength(2));
      await respond(resolvers[1], okRes({ matchNo: 6 }));
      expect(result.current.nextMatchNo).toBe(6);
      expect(result.current.error).toBeNull();
    });

    test('取り直しが失敗したら番号は null で fetchFailed エラーになる', async () => {
      const { resolvers, result } = await renderUntilFirstRequest();
      await respond(resolvers[0], okRes({ matchNo: 3 }));

      act(() => {
        result.current.refresh();
      });
      await waitFor(() => expect(resolvers).toHaveLength(2));
      await respond(resolvers[1], ngRes());

      expect(result.current.nextMatchNo).toBeNull();
      expect(result.current.error).toBe(MATCH_NO_MESSAGES.fetchFailed);
      expect(result.current.loading).toBe(false);
    });

    test('取り直し前の古い応答が後から届いても破棄する', async () => {
      const { resolvers, result } = await renderUntilFirstRequest();

      // 最初の取得が終わる前に取り直す
      act(() => {
        result.current.refresh();
      });
      await waitFor(() => expect(resolvers).toHaveLength(2));

      await respond(resolvers[1], okRes({ matchNo: 5 }));
      expect(result.current.nextMatchNo).toBe(5);

      await respond(resolvers[0], okRes({ matchNo: 4 }));
      expect(result.current.nextMatchNo).toBe(5);
    });

    test('古い応答が取り直しの応答より先に届いても採用しない', async () => {
      const { resolvers, result } = await renderUntilFirstRequest();

      act(() => {
        result.current.refresh();
      });
      await waitFor(() => expect(resolvers).toHaveLength(2));

      await respond(resolvers[0], okRes({ matchNo: 4 }));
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
  // 仕様（Issue #414）: 取得失敗のエラーから利用者が取り直す．エラーは結果が出るまで残し，自動では再試行しない
  describe('retry（取得失敗からの再試行）', () => {
    /** 1 件目の取得に失敗し，再試行の要求が出たところまで進める（応答はしない） */
    async function renderRetrying() {
      const view = await renderUntilFirstRequest();
      await respond(view.resolvers[0], ngRes());
      expect(view.result.current.retrying).toBe(false);
      act(() => view.result.current.retry());
      await waitFor(() => expect(view.resolvers).toHaveLength(2));
      return view;
    }

    test('失敗した後，自動では取り直さない', async () => {
      vi.useFakeTimers();
      try {
        const resolvers = deferFetch();
        const { result, rerender } = renderHook(() => useNextMatchNo(DATE_A));
        await respond(resolvers[0], ngRes());
        expect(result.current.error).toBe(MATCH_NO_MESSAGES.fetchFailed);

        await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));
        rerender();

        expect(resolvers).toHaveLength(1);
        expect(result.current.retrying).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    test('取り直している間は retrying が true で，エラーを出したまま同じ日付で取得する', async () => {
      const { resolvers, result } = await renderRetrying();

      expect(resolvers[1].url).toBe(`/api/matches/next-match-no?date=${DATE_A}`);
      expect(result.current.retrying).toBe(true);
      expect(result.current.error).toBe(MATCH_NO_MESSAGES.fetchFailed);
      expect(result.current.nextMatchNo).toBeNull();
    });

    test('成功すると番号が入り，エラーと retrying が消える', async () => {
      const { resolvers, result } = await renderRetrying();
      await respond(resolvers[1], okRes({ matchNo: 6 }));

      expect(result.current.nextMatchNo).toBe(6);
      expect(result.current.error).toBeNull();
      expect(result.current.retrying).toBe(false);
    });

    test.each<[string, (request: PendingRequest) => void]>([
      ['エラー応答', (request) => request.resolve(ngRes())],
      ['通信断', (request) => request.reject(new TypeError('Failed to fetch'))],
    ])('また失敗しても（%s）エラーが残り，もう一度再試行できる', async (_label, fail) => {
      const { resolvers, result } = await renderRetrying();
      await act(async () => fail(resolvers[1]));

      expect(result.current.error).toBe(MATCH_NO_MESSAGES.fetchFailed);
      expect(result.current.retrying).toBe(false);
      expect(resolvers).toHaveLength(2);

      act(() => result.current.retry());
      expect(result.current.retrying).toBe(true);
      await waitFor(() => expect(resolvers).toHaveLength(3));
      await respond(resolvers[2], okRes({ matchNo: 2 }));
      expect(result.current.nextMatchNo).toBe(2);
      expect(result.current.retrying).toBe(false);
    });

    test('日付を変えると retrying が終わり，前の日付の再試行の応答は使わない', async () => {
      const { resolvers, result, rerender } = await renderRetrying();

      rerender({ date: DATE_B });
      expect(result.current.retrying).toBe(false);
      expect(result.current.error).toBeNull();

      await waitFor(() => expect(resolvers).toHaveLength(3));
      await respond(resolvers[1], okRes({ matchNo: 6 }));
      expect(result.current.nextMatchNo).toBeNull();
      await respond(resolvers[2], okRes({ matchNo: 9 }));
      expect(result.current.nextMatchNo).toBe(9);
      expect(result.current.retrying).toBe(false);
    });

    test.each([
      ['成功', () => okRes({ matchNo: 7 }), 7],
      ['失敗', ngRes, null],
    ])('再試行中に別の取り直しが始まったら，その%sで retrying が終わる', async (_label, response, no) => {
      const { resolvers, result } = await renderRetrying();
      act(() => result.current.refreshSilently());
      await waitFor(() => expect(resolvers).toHaveLength(3));

      // 置き換えられた再試行の応答では終わらない
      await respond(resolvers[1], okRes({ matchNo: 6 }));
      expect(result.current.retrying).toBe(true);
      expect(result.current.nextMatchNo).toBeNull();

      await respond(resolvers[2], response());
      expect(result.current.retrying).toBe(false);
      expect(result.current.nextMatchNo).toBe(no);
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
