import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { useRestore } from './use-restore';
import type { RestorePreview, RestoreTarget } from '../utils/types';

const TARGET: RestoreTarget = {
  mode: 'operation',
  operationId: '11111111-1111-4111-8111-111111111111',
  userId: null,
};

function preview(maxSeq: number): RestorePreview {
  return {
    maxSeq,
    items: [],
    names: { players: {}, gradeOptions: {}, gradeTemplates: {}, users: {} },
  };
}

function okRes(data: unknown) {
  return new Response(JSON.stringify(data), { status: 200 });
}

/** 本文（json()）を後から渡せる応答．前のプレビューの応答が遅れて届く状況を作る */
function deferredJsonResponse(ok = true) {
  let release!: (data: unknown) => void;
  const res = {
    ok,
    status: ok ? 200 : 500,
    json: () =>
      new Promise((r) => {
        release = r;
      }),
  } as Response;
  return { res, release: (data: unknown) => release(data) };
}

const fetchMock = vi.fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>();

function bodyOf(call: Parameters<typeof fetchMock>) {
  return JSON.parse(String(call[1]?.body)) as Record<string, unknown>;
}

function callsTo(path: string) {
  return fetchMock.mock.calls.filter(([url]) => String(url) === path);
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function renderOpened(onRestored = vi.fn()) {
  fetchMock.mockResolvedValueOnce(okRes(preview(10)));
  const view = renderHook(() => useRestore(onRestored));
  act(() => view.result.current.open(TARGET));
  await waitFor(() => expect(view.result.current.preview?.maxSeq).toBe(10));
  expect(view.result.current.loading).toBe(false);
  return view;
}

describe('useRestore: 古いプレビューの応答', () => {
  test('force を切り替えて戻すと，前の切り替えの応答が後から届いてもプレビューは最後の取得の結果のまま', async () => {
    const { result } = await renderOpened();

    const forced = deferredJsonResponse();
    fetchMock.mockResolvedValueOnce(forced.res);
    act(() => result.current.setForce(true));
    await waitFor(() => expect(callsTo('/api/audit-logs/restore/preview')).toHaveLength(2));

    fetchMock.mockResolvedValueOnce(okRes(preview(30)));
    act(() => result.current.setForce(false));
    await waitFor(() => expect(result.current.preview?.maxSeq).toBe(30));
    expect(result.current.force).toBe(false);

    await act(async () => forced.release(preview(20)));
    expect(result.current.preview?.maxSeq).toBe(30);
    expect(result.current.loading).toBe(false);
    expect(result.current.error).toBeNull();

    const previewCalls = callsTo('/api/audit-logs/restore/preview');
    expect(previewCalls.map((c) => bodyOf(c).force)).toEqual([false, true, false]);
  });

  test('実行時は今の force と，その force で取得したプレビューの maxSeq を対で送る', async () => {
    const onRestored = vi.fn();
    const { result } = await renderOpened(onRestored);

    const forced = deferredJsonResponse();
    fetchMock.mockResolvedValueOnce(forced.res);
    act(() => result.current.setForce(true));
    await waitFor(() => expect(callsTo('/api/audit-logs/restore/preview')).toHaveLength(2));

    fetchMock.mockResolvedValueOnce(okRes(preview(30)));
    act(() => result.current.setForce(false));
    await waitFor(() => expect(result.current.preview?.maxSeq).toBe(30));
    await act(async () => forced.release(preview(20)));

    fetchMock.mockResolvedValueOnce(okRes({ appliedCount: 1 }));
    await act(async () => {
      await result.current.execute();
    });
    const restoreCalls = callsTo('/api/audit-logs/restore');
    expect(restoreCalls).toHaveLength(1);
    expect(bodyOf(restoreCalls[0])).toEqual({ ...TARGET, force: false, expectedMaxSeq: 30 });
    expect(onRestored).toHaveBeenCalledTimes(1);
  });

  test('force を有効にして取得し終えたら，実行は force: true とそのプレビューの maxSeq で送る', async () => {
    const { result } = await renderOpened();

    fetchMock.mockResolvedValueOnce(okRes(preview(20)));
    act(() => result.current.setForce(true));
    await waitFor(() => expect(result.current.preview?.maxSeq).toBe(20));

    fetchMock.mockResolvedValueOnce(okRes({ appliedCount: 1 }));
    await act(async () => {
      await result.current.execute();
    });
    expect(bodyOf(callsTo('/api/audit-logs/restore')[0])).toEqual({
      ...TARGET,
      force: true,
      expectedMaxSeq: 20,
    });
  });

  test('前の切り替えのプレビューが失敗応答で後から届いても，エラーを出さない', async () => {
    const { result } = await renderOpened();

    const forced = deferredJsonResponse(false);
    fetchMock.mockResolvedValueOnce(forced.res);
    act(() => result.current.setForce(true));
    await waitFor(() => expect(callsTo('/api/audit-logs/restore/preview')).toHaveLength(2));

    fetchMock.mockResolvedValueOnce(okRes(preview(30)));
    act(() => result.current.setForce(false));
    await waitFor(() => expect(result.current.preview?.maxSeq).toBe(30));

    await act(async () => forced.release({ error: '古いエラー' }));
    expect(result.current.error).toBeNull();
    expect(result.current.preview?.maxSeq).toBe(30);
  });

  test('プレビューの取得中に閉じると読み込み中が解除され，後から届いたプレビューを反映しない', async () => {
    const pending = deferredJsonResponse();
    fetchMock.mockResolvedValueOnce(pending.res);
    const { result } = renderHook(() => useRestore(vi.fn()));
    act(() => result.current.open(TARGET));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(result.current.loading).toBe(true);

    act(() => result.current.close());
    expect(result.current.loading).toBe(false);
    expect(result.current.target).toBeNull();

    await act(async () => pending.release(preview(10)));
    expect(result.current.preview).toBeNull();
    expect(result.current.loading).toBe(false);
  });

  test('取得中に閉じた後で別の確認画面を開くと，前の取得の応答ではなく新しい取得の結果を出す', async () => {
    const pending = deferredJsonResponse();
    fetchMock.mockResolvedValueOnce(pending.res);
    const { result } = renderHook(() => useRestore(vi.fn()));
    act(() => result.current.open(TARGET));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    act(() => result.current.close());

    const next: RestoreTarget = { mode: 'since', since: '2026-12-16T00:00:00Z' };
    const nextPending = deferredJsonResponse();
    fetchMock.mockResolvedValueOnce(nextPending.res);
    act(() => result.current.open(next));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));

    await act(async () => pending.release(preview(10)));
    expect(result.current.preview).toBeNull();
    expect(result.current.loading).toBe(true);

    await act(async () => nextPending.release(preview(40)));
    expect(result.current.preview?.maxSeq).toBe(40);
    expect(result.current.loading).toBe(false);
  });
});
