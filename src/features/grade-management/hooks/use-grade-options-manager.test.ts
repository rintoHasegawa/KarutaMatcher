import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { GRADE_OPTION_MESSAGES } from '@/constants/messages';

import { useGradeOptionsManager } from './use-grade-options-manager';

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

const sampleOptions = [
  { id: 'o1', template_id: 't1', label: '社会人', sort_order: 1 },
  { id: 'o2', template_id: 't1', label: '大学生', sort_order: 2 },
];

/** ok レスポンスのモックを生成 */
function okRes(data: unknown) {
  return { ok: true, json: async () => data };
}

/** error レスポンスのモックを生成 */
function errRes(data: unknown = {}) {
  return { ok: false, json: async () => data };
}

describe('useGradeOptionsManager（特性化テスト）', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('初期状態は loading=true, options=[], error=null', () => {
    // 初回 GET を返すが、同期的なレンダー直後の状態を観測する
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes(sampleOptions));

    const { result } = renderHook(() => useGradeOptionsManager());

    expect(result.current.loading).toBe(true);
    expect(result.current.options).toEqual([]);
    expect(result.current.error).toBeNull();
  });

  test('マウント後の GET 成功で loading=false, options にレスポンスが設定される', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes(sampleOptions));

    const { result } = renderHook(() => useGradeOptionsManager());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.options).toEqual(sampleOptions);
    expect(result.current.error).toBeNull();
    expect(fetch).toHaveBeenCalledWith('/api/grade-options');
  });

  test('マウント後の GET 失敗で loading=false, error="区分の取得に失敗しました"', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(errRes());

    const { result } = renderHook(() => useGradeOptionsManager());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe(GRADE_OPTION_MESSAGES.fetchFailed);
    expect(result.current.options).toEqual([]);
  });

  test('addOption 成功で POST→再 GET が呼ばれ true を返す', async () => {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    // 1回目: 初回 GET, 2回目: POST, 3回目: 再 GET
    fetchMock
      .mockResolvedValueOnce(okRes([]))
      .mockResolvedValueOnce(okRes({}))
      .mockResolvedValueOnce(okRes(sampleOptions));

    const { result } = renderHook(() => useGradeOptionsManager());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let ret: boolean | undefined;
    await act(async () => {
      ret = await result.current.addOption('新区分');
    });

    expect(ret).toBe(true);
    expect(fetch).toHaveBeenCalledWith('/api/grade-options', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: '新区分' }),
    });
    // POST 後に再 GET されている（GET が計2回）
    const getCalls = fetchMock.mock.calls.filter((c) => c[0] === '/api/grade-options' && c[1] === undefined);
    expect(getCalls.length).toBe(2);
    await waitFor(() => expect(result.current.options).toEqual(sampleOptions));
  });

  test('addOption 失敗で false かつ error にレスポンスの error が設定される', async () => {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce(okRes([]))
      .mockResolvedValueOnce(errRes({ error: 'ラベル重複' }));

    const { result } = renderHook(() => useGradeOptionsManager());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let ret: boolean | undefined;
    await act(async () => {
      ret = await result.current.addOption('重複');
    });

    expect(ret).toBe(false);
    await waitFor(() => expect(result.current.error).toBe('ラベル重複'));
  });

  test('addOption 失敗時に error が無ければ既定メッセージになる', async () => {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce(okRes([]))
      .mockResolvedValueOnce(errRes({}));

    const { result } = renderHook(() => useGradeOptionsManager());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.addOption('x');
    });

    await waitFor(() => expect(result.current.error).toBe(GRADE_OPTION_MESSAGES.addFailed));
  });

  test('reorderOptions 失敗で false、ローカルロールバックされ error が残る', async () => {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce(okRes(sampleOptions)) // 初回 GET
      .mockResolvedValueOnce(errRes({ error: '並べ替え失敗' })); // PUT 失敗

    const { result } = renderHook(() => useGradeOptionsManager());
    await waitFor(() => expect(result.current.options).toEqual(sampleOptions));

    let ret: boolean | undefined;
    await act(async () => {
      ret = await result.current.reorderOptions(['o2', 'o1']);
    });

    expect(ret).toBe(false);
    // 失敗時は再 GET しない（GET は初回の1回のみ）
    const getCalls = fetchMock.mock.calls.filter((c) => c[0] === '/api/grade-options' && c[1] === undefined);
    expect(getCalls.length).toBe(1);
    // 楽観的更新はローカルでロールバックされ、元の並び順に戻る
    expect(result.current.options).toEqual(sampleOptions);
    // エラーは保持される（再 GET で消えない）
    expect(result.current.error).toBe('並べ替え失敗');
  });
});

/**
 * 仕様（Issue #392）: 追加・削除・並べ替えとも，通信エラー・JSON でない応答・サーバーのエラー応答で，
 * それぞれの失敗のメッセージを表示し，もう一度操作できる．並べ替えは失敗したら保存済みの並びに戻す．
 */
describe('useGradeOptionsManager の追加・削除・並べ替えの失敗', () => {
  const threeOptions = [...sampleOptions, { id: 'o3', template_id: 't1', label: '高校生', sort_order: 3 }];

  type Reply = () => Promise<unknown>;
  type Manager = ReturnType<typeof useGradeOptionsManager>;

  /** サーバーが返す区分の一覧（GET の応答） */
  let serverOptions: typeof threeOptions;
  /** 変更系（POST・DELETE・PUT）の応答．呼び出し順に使う */
  let replies: Reply[];

  const reply =
    (value: unknown): Reply =>
    async () =>
      value;
  const networkError: Reply = async () => {
    throw new TypeError('Failed to fetch');
  };
  /** JSON でない応答（プロキシのエラー画面の HTML 等） */
  const htmlError = reply({
    ok: false,
    status: 502,
    json: async () => {
      throw new SyntaxError('Unexpected token <');
    },
  });

  /** テストから好きな時点で応答を返せるようにする */
  function deferred() {
    let resolve!: (value: unknown) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<unknown>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { reply: () => promise, resolve, reject };
  }

  beforeEach(() => {
    serverOptions = threeOptions;
    replies = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        if (!init?.method) return Promise.resolve(okRes(serverOptions));
        const next = replies.shift();
        if (!next) throw new Error('想定していない変更系の呼び出し');
        return next();
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function setup() {
    const { result } = renderHook(() => useGradeOptionsManager());
    await waitFor(() => expect(result.current.options).toEqual(serverOptions));
    return result;
  }

  const ids = (manager: Manager) => manager.options.map((o) => o.id);

  const OPERATIONS: Array<[string, string, (m: Manager) => Promise<boolean>]> = [
    ['追加', GRADE_OPTION_MESSAGES.addFailed, (m) => m.addOption('中学生')],
    ['削除', GRADE_OPTION_MESSAGES.deleteFailed, (m) => m.deleteOption('o1')],
    ['並べ替え', GRADE_OPTION_MESSAGES.reorderFailed, (m) => m.reorderOptions(['o3', 'o1', 'o2'])],
  ];
  const FAILURES: Array<[string, Reply, string | null]> = [
    ['通信エラー', networkError, null],
    ['JSON でないエラー応答', htmlError, null],
    ['理由の無いエラー応答', reply(errRes({})), null],
    ['理由つきのエラー応答', reply(errRes({ error: 'サーバーの理由' })), 'サーバーの理由'],
  ];
  const CASES = OPERATIONS.flatMap(([operation, fallback, run]) =>
    FAILURES.map(([failure, failed, reason]) => ({ operation, failure, run, failed, message: reason ?? fallback })),
  );

  test.each(CASES)(
    '$operation: $failure なら失敗のメッセージを出し，一覧は保存済みのままで，もう一度操作すると成功する',
    async ({ run, failed, message }) => {
      const result = await setup();
      replies = [failed, reply(okRes({ success: true }))];

      let ret: boolean | undefined;
      await act(async () => {
        ret = await run(result.current);
      });

      expect(ret).toBe(false);
      expect(result.current.error).toBe(message);
      expect(result.current.loading).toBe(false);
      expect(result.current.options).toEqual(threeOptions);

      await act(async () => {
        ret = await run(result.current);
      });

      expect(ret).toBe(true);
      expect(result.current.error).toBeNull();
    },
  );

  describe('続けて並べ替えたとき', () => {
    const FIRST = ['o2', 'o1', 'o3'];
    const SECOND = ['o2', 'o3', 'o1'];

    /** 1 回目の応答を待つ間に 2 回目の並べ替えをした状態にする */
    async function reorderTwice() {
      const result = await setup();
      const first = deferred();
      const second = deferred();
      replies = [first.reply, second.reply];
      act(() => void result.current.reorderOptions(FIRST));
      expect(ids(result.current)).toEqual(FIRST);
      act(() => void result.current.reorderOptions(SECOND));
      expect(ids(result.current)).toEqual(SECOND);
      return { result, first, second };
    }

    test('両方失敗したら，1 回目の途中の並びではなく保存済みの並びに戻る', async () => {
      const { result, first, second } = await reorderTwice();

      await act(async () => first.reject(new TypeError('Failed to fetch')));
      // 2 回目の応答を待つ間は 2 回目の並びのまま
      expect(ids(result.current)).toEqual(SECOND);
      await act(async () => second.reject(new TypeError('Failed to fetch')));

      expect(result.current.options).toEqual(threeOptions);
      expect(result.current.error).toBe(GRADE_OPTION_MESSAGES.reorderFailed);
    });

    test('1 回目が成功し 2 回目が失敗したら，1 回目の並びに戻る', async () => {
      const { result, first, second } = await reorderTwice();

      await act(async () => first.resolve(okRes({ success: true })));
      expect(ids(result.current)).toEqual(SECOND);
      await act(async () => second.resolve(errRes({})));

      expect(ids(result.current)).toEqual(FIRST);
      expect(result.current.error).toBe(GRADE_OPTION_MESSAGES.reorderFailed);
    });

    test('1 回目の成功の後に始めた 2 回目が失敗しても，1 回目の並びに戻る', async () => {
      const result = await setup();
      replies = [reply(okRes({ success: true })), networkError];

      await act(async () => void (await result.current.reorderOptions(FIRST)));
      await act(async () => void (await result.current.reorderOptions(SECOND)));

      expect(ids(result.current)).toEqual(FIRST);
    });
  });

  test('並べ替えの応答を待つ間に新しい一覧が届いていたら，失敗しても古い並びで上書きしない', async () => {
    const result = await setup();
    const pending = deferred();
    replies = [pending.reply];
    act(() => void result.current.reorderOptions(['o3', 'o1', 'o2']));

    // ほかの人が区分を足した一覧が届く
    const latest = [...threeOptions, { id: 'o4', template_id: 't1', label: '中学生', sort_order: 4 }];
    serverOptions = latest;
    await act(async () => result.current.refetch());
    expect(result.current.options).toEqual(latest);

    await act(async () => pending.reject(new TypeError('Failed to fetch')));

    expect(result.current.options).toEqual(latest);
    expect(result.current.error).toBe(GRADE_OPTION_MESSAGES.reorderFailed);
  });
});
