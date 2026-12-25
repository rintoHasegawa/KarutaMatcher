import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { GRADE_TEMPLATE_MESSAGES } from '@/constants/messages';

import { emitDbChange } from '@/test-utils/realtime';

import { useGradeTemplate } from './use-grade-template';

vi.mock('@/contexts/realtime-context', async () => (await import('@/test-utils/realtime')).realtimeContextMock);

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

const sampleTemplate = { id: 't1', name: '一般用' };

function okRes(data: unknown) {
  return { ok: true, json: async () => data };
}

function errRes(data: unknown = {}) {
  return { ok: false, json: async () => data };
}

describe('useGradeTemplate（特性化テスト）', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('初期状態は loading=true, template=null, error=null', () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes(sampleTemplate));

    const { result } = renderHook(() => useGradeTemplate());

    expect(result.current.loading).toBe(true);
    expect(result.current.template).toBeNull();
    expect(result.current.error).toBeNull();
  });

  test('マウント後の GET 成功で loading=false, template にレスポンスが設定される', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(okRes(sampleTemplate));

    const { result } = renderHook(() => useGradeTemplate());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.template).toEqual(sampleTemplate);
    expect(result.current.error).toBeNull();
    expect(fetch).toHaveBeenCalledWith('/api/grade-templates');
  });

  test('マウント後の GET 失敗で loading=false, error="テンプレート情報の取得に失敗しました"', async () => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValue(errRes());

    const { result } = renderHook(() => useGradeTemplate());

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe(GRADE_TEMPLATE_MESSAGES.fetchFailed);
    expect(result.current.template).toBeNull();
  });

  test('applyPreset 成功で POST→再 GET が呼ばれ true を返す', async () => {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce(okRes(null))
      .mockResolvedValueOnce(okRes({}))
      .mockResolvedValueOnce(okRes(sampleTemplate));

    const { result } = renderHook(() => useGradeTemplate());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let ret: boolean | undefined;
    await act(async () => {
      ret = await result.current.applyPreset('general');
    });

    expect(ret).toBe(true);
    expect(fetch).toHaveBeenCalledWith('/api/grade-templates/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ presetKey: 'general' }),
    });
    await waitFor(() => expect(result.current.template).toEqual(sampleTemplate));
  });

  test('applyPreset 失敗で false かつ error にレスポンスの error が設定される', async () => {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce(okRes(null))
      .mockResolvedValueOnce(errRes({ error: '適用エラー' }));

    const { result } = renderHook(() => useGradeTemplate());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let ret: boolean | undefined;
    await act(async () => {
      ret = await result.current.applyPreset('bad');
    });

    expect(ret).toBe(false);
    await waitFor(() => expect(result.current.error).toBe('適用エラー'));
  });

  test('applyPreset 失敗時に error が無ければ既定メッセージになる', async () => {
    const fetchMock = fetch as ReturnType<typeof vi.fn>;
    fetchMock
      .mockResolvedValueOnce(okRes(null))
      .mockResolvedValueOnce(errRes({}));

    const { result } = renderHook(() => useGradeTemplate());
    await waitFor(() => expect(result.current.loading).toBe(false));

    await act(async () => {
      await result.current.applyPreset('bad');
    });

    await waitFor(() => expect(result.current.error).toBe(GRADE_TEMPLATE_MESSAGES.applyFailed));
  });
});

/** 仕様（Issue #258）: テンプレートは，ほかの人の保存結果を自動で反映する */
describe('useGradeTemplate（ほかの人の変更の反映）', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test.each(['grade_templates', 'organizations'] as const)('%s が変わったら，読み込み中にせず取り直す', async (table) => {
    let current = sampleTemplate;
    vi.stubGlobal('fetch', vi.fn(async () => okRes(current)));
    const loadings: boolean[] = [];
    const { result } = renderHook(() => {
      const state = useGradeTemplate();
      loadings.push(state.loading);
      return state;
    });
    await waitFor(() => expect(result.current.template).toEqual(sampleTemplate));
    loadings.length = 0;

    current = { id: 't2', name: '学校用' };
    emitDbChange(table);
    await waitFor(() => expect(result.current.template).toEqual(current), { timeout: 3000 });
    expect(loadings).not.toContain(true);
  });
});

describe('useGradeTemplate（通信エラー・JSON でない失敗応答）', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  const failures = [
    ['通信エラー', () => Promise.reject(new TypeError('Failed to fetch'))],
    [
      'JSON でない失敗応答',
      () => Promise.resolve({ ok: false, json: () => Promise.reject(new SyntaxError('Unexpected token <')) }),
    ],
  ] as const;

  test.each(failures)('applyPreset は%sでも例外を投げず，false を返してエラーを出す', async (_, fail) => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(okRes(sampleTemplate)).mockImplementationOnce(fail);
    const { result } = renderHook(() => useGradeTemplate());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let ret: boolean | undefined;
    await act(async () => {
      ret = await result.current.applyPreset('general');
    });

    expect(ret).toBe(false);
    expect(result.current.error).toBe(GRADE_TEMPLATE_MESSAGES.applyFailed);
    expect(result.current.template).toEqual(sampleTemplate);
  });

  test.each(failures)('removeTemplate は%sでも例外を投げず，false を返してエラーを出す', async (_, fail) => {
    (fetch as ReturnType<typeof vi.fn>).mockResolvedValueOnce(okRes(sampleTemplate)).mockImplementationOnce(fail);
    const { result } = renderHook(() => useGradeTemplate());
    await waitFor(() => expect(result.current.loading).toBe(false));

    let ret: boolean | undefined;
    await act(async () => {
      ret = await result.current.removeTemplate();
    });

    expect(ret).toBe(false);
    expect(result.current.error).toBe(GRADE_TEMPLATE_MESSAGES.deleteFailed);
    expect(result.current.template).toEqual(sampleTemplate);
  });
});
