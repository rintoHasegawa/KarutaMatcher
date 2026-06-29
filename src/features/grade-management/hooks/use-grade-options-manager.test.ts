import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { useGradeOptionsManager } from './use-grade-options-manager';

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
    expect(result.current.error).toBe('区分の取得に失敗しました');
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

    await waitFor(() => expect(result.current.error).toBe('区分の追加に失敗しました'));
  });
});
