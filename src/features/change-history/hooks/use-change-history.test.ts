import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { AUDIT_TABLES } from '@/constants/audit';
import { REALTIME_REFRESH_DEBOUNCE_MS } from '@/constants/realtime';
import { emitDbChange } from '@/test-utils/realtime';

vi.mock(
  '@/contexts/realtime-context',
  async () => (await import('@/test-utils/realtime')).realtimeContextMock,
);

import { useChangeHistory } from './use-change-history';
import type { AuditOperation } from '../utils/types';

const NAMES = { players: {}, gradeOptions: {}, gradeTemplates: {}, users: {} };

function op(id: string): AuditOperation {
  return {
    operationId: id,
    userId: null,
    actorType: 'system',
    lastSeq: 1,
    startedAt: '2026-12-16T02:00:00Z',
    changeCount: 1,
    tables: ['players'],
    restoreOf: null,
    changes: [],
  };
}

/** 呼ばれるたびに 1 つずつ操作を足した先頭ページを返す（cursor 付きは 2 ページ目） */
let firstPageVersion = 0;
let gate: Promise<void> | null = null;
const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
  const url = String(input);
  if (gate) await gate;
  if (url.includes('before=')) {
    return new Response(
      JSON.stringify({
        operations: [op('older')],
        names: NAMES,
        nextCursor: null,
        restorableSince: 'x',
      }),
    );
  }
  firstPageVersion += 1;
  return new Response(
    JSON.stringify({
      operations: [op(`v${firstPageVersion}`)],
      names: NAMES,
      nextCursor: 10,
      restorableSince: 'x',
    }),
  );
});

function firstPageCalls() {
  return fetchMock.mock.calls.filter(([url]) => !String(url).includes('before='));
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  firstPageVersion = 0;
  gate = null;
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function renderLoaded() {
  const view = renderHook(() => useChangeHistory(null));
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  expect(view.result.current.operations.map((o) => o.operationId)).toEqual(['v1']);
  return view;
}

describe('useChangeHistory: 他の人の変更の反映（リアルタイム）', () => {
  test('先頭ページだけを見ているときは，変更の通知で表示を切り替えずに先頭から読み直す', async () => {
    const { result } = await renderLoaded();

    let release!: () => void;
    gate = new Promise((r) => {
      release = r;
    });
    emitDbChange('players');
    await waitFor(() => expect(firstPageCalls()).toHaveLength(2));
    // 読み直しの間も「読み込み中」に切り替えず，今の一覧を出したまま
    expect(result.current.loading).toBe(false);
    expect(result.current.operations.map((o) => o.operationId)).toEqual(['v1']);

    await act(async () => release());
    await waitFor(() =>
      expect(result.current.operations.map((o) => o.operationId)).toEqual(['v2']),
    );
    expect(result.current.hasNewChanges).toBe(false);
  });

  test.each(AUDIT_TABLES.map((t) => [t]))(
    '%s の変更でも読み直す（変更履歴の対象テーブルすべて）',
    async (table) => {
      await renderLoaded();
      emitDbChange(table);
      await waitFor(() => expect(firstPageCalls()).toHaveLength(2));
    },
  );

  test('参加・再接続（null）でも読み直す', async () => {
    await renderLoaded();
    emitDbChange(null);
    await waitFor(() => expect(firstPageCalls()).toHaveLength(2));
  });

  test('「もっと見る」の後は自動で読み直さず hasNewChanges を立てる（読んでいた位置を保つ）', async () => {
    const { result } = await renderLoaded();
    act(() => result.current.loadMore());
    await waitFor(() =>
      expect(result.current.operations.map((o) => o.operationId)).toEqual(['v1', 'older']),
    );
    expect(result.current.hasNewChanges).toBe(false);

    emitDbChange('matches');
    await waitFor(() => expect(result.current.hasNewChanges).toBe(true));
    await wait(50);
    expect(firstPageCalls()).toHaveLength(1);
    expect(result.current.operations.map((o) => o.operationId)).toEqual(['v1', 'older']);
  });

  test('reload（最新の履歴を表示）で先頭から読み直し，hasNewChanges が消える', async () => {
    const { result } = await renderLoaded();
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.operations).toHaveLength(2));
    emitDbChange('players');
    await waitFor(() => expect(result.current.hasNewChanges).toBe(true));

    await act(async () => {
      await result.current.reload();
    });
    expect(result.current.hasNewChanges).toBe(false);
    expect(result.current.operations.map((o) => o.operationId)).toEqual(['v2']);
  });

  test('reload の後は先頭ページだけに戻るので，次の通知では再び自動で読み直す', async () => {
    const { result } = await renderLoaded();
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.operations).toHaveLength(2));
    await act(async () => {
      await result.current.reload();
    });

    emitDbChange('players');
    await waitFor(() => expect(firstPageCalls()).toHaveLength(3));
    expect(result.current.hasNewChanges).toBe(false);
  });

  test('絞り込みを変えて先頭から読み直すと hasNewChanges は消え，以後は自動で読み直す', async () => {
    const { result } = await renderLoaded();
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.operations).toHaveLength(2));
    emitDbChange('players');
    await waitFor(() => expect(result.current.hasNewChanges).toBe(true));

    act(() => result.current.setFilter({ dateFrom: '', dateTo: '', userId: '', table: 'players' }));
    await waitFor(() => expect(result.current.hasNewChanges).toBe(false));
    await waitFor(() => expect(firstPageCalls()).toHaveLength(2));

    emitDbChange('players');
    await waitFor(() => expect(firstPageCalls()).toHaveLength(3));
  });

  test('300ms 以内に続けて届いた通知は 1 回の読み直しにまとめる', async () => {
    await renderLoaded();
    emitDbChange('players');
    emitDbChange('matches');
    emitDbChange('match_rests');
    await wait(REALTIME_REFRESH_DEBOUNCE_MS + 150);
    expect(firstPageCalls()).toHaveLength(2);
  });
});

/** 本文（json()）を後から渡せる応答．古い取得の応答が遅れて届く状況を作る */
function deferredJsonResponse() {
  let release!: (data: unknown) => void;
  const res = {
    ok: true,
    status: 200,
    json: () =>
      new Promise((r) => {
        release = r;
      }),
  } as Response;
  return { res, release: (data: unknown) => release(data) };
}

function page(ids: string[], nextCursor: number | null = 10) {
  return { operations: ids.map(op), names: NAMES, nextCursor, restorableSince: 'x' };
}

const TABLE_FILTER = { dateFrom: '', dateTo: '', userId: '', table: 'players' };
const USER_FILTER = { dateFrom: '', dateTo: '', userId: 'u1', table: '' };

describe('useChangeHistory: 古い応答と連打', () => {
  test('絞り込みを変えた後に古い条件の応答が届いても，新しい条件の一覧と読み込み中を上書きしない', async () => {
    const { result } = await renderLoaded();

    const oldRes = deferredJsonResponse();
    const newRes = deferredJsonResponse();
    const mock = vi.fn().mockResolvedValueOnce(oldRes.res).mockResolvedValueOnce(newRes.res);
    vi.stubGlobal('fetch', mock);

    act(() => result.current.setFilter(TABLE_FILTER));
    await waitFor(() => expect(mock).toHaveBeenCalledTimes(1));
    act(() => result.current.setFilter(USER_FILTER));
    await waitFor(() => expect(mock).toHaveBeenCalledTimes(2));

    // 古い条件の応答が先に届いても反映せず，新しい取得が終わるまで読み込み中のまま
    await act(async () => oldRes.release(page(['old'], 99)));
    expect(result.current.operations.map((o) => o.operationId)).not.toContain('old');
    expect(result.current.loading).toBe(true);

    await act(async () => newRes.release(page(['new'], null)));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.operations.map((o) => o.operationId)).toEqual(['new']);
    expect(result.current.hasMore).toBe(false);
  });

  test('新しい条件の取得が先に終わった後に古い条件の応答が届いても，一覧を上書きしない', async () => {
    const { result } = await renderLoaded();

    const oldRes = deferredJsonResponse();
    const mock = vi
      .fn()
      .mockResolvedValueOnce(oldRes.res)
      .mockResolvedValueOnce(new Response(JSON.stringify(page(['new'], null))));
    vi.stubGlobal('fetch', mock);

    act(() => result.current.setFilter(TABLE_FILTER));
    await waitFor(() => expect(mock).toHaveBeenCalledTimes(1));
    act(() => result.current.setFilter(USER_FILTER));
    await waitFor(() =>
      expect(result.current.operations.map((o) => o.operationId)).toEqual(['new']),
    );

    await act(async () => oldRes.release(page(['old'], 99)));
    expect(result.current.operations.map((o) => o.operationId)).toEqual(['new']);
    expect(result.current.hasMore).toBe(false);
    expect(result.current.loading).toBe(false);
  });

  test('「もっと見る」の取得中に絞り込みを変えると，古い 2 ページ目を新しい一覧に追記しない', async () => {
    const { result } = await renderLoaded();

    const moreRes = deferredJsonResponse();
    const mock = vi
      .fn()
      .mockResolvedValueOnce(moreRes.res)
      .mockResolvedValueOnce(new Response(JSON.stringify(page(['new'], null))));
    vi.stubGlobal('fetch', mock);

    act(() => result.current.loadMore());
    await waitFor(() => expect(mock).toHaveBeenCalledTimes(1));
    expect(String(mock.mock.calls[0][0])).toContain('before=10');

    act(() => result.current.setFilter(TABLE_FILTER));
    await waitFor(() =>
      expect(result.current.operations.map((o) => o.operationId)).toEqual(['new']),
    );

    await act(async () => moreRes.release(page(['older'], null)));
    expect(result.current.operations.map((o) => o.operationId)).toEqual(['new']);
  });

  test('「もっと見る」を続けて 2 回押しても取得は 1 回で，行が重複しない', async () => {
    const { result } = await renderLoaded();

    let release!: () => void;
    gate = new Promise((r) => {
      release = r;
    });
    act(() => {
      result.current.loadMore();
      result.current.loadMore();
    });
    // 再描画を挟んでからもう 1 回押しても取得しない
    act(() => result.current.loadMore());
    await wait(20);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('before='))).toHaveLength(1);

    await act(async () => release());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.operations.map((o) => o.operationId)).toEqual(['v1', 'older']);
  });

  test('先頭からの取り直し中は「もっと見る」で取得しない（古い条件の続きを読まない）', async () => {
    const { result } = await renderLoaded();

    let release!: () => void;
    gate = new Promise((r) => {
      release = r;
    });
    act(() => {
      void result.current.reload();
    });
    await waitFor(() => expect(firstPageCalls()).toHaveLength(2));
    act(() => result.current.loadMore());
    await wait(20);
    expect(fetchMock.mock.calls.filter(([url]) => String(url).includes('before='))).toHaveLength(0);

    await act(async () => release());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.operations.map((o) => o.operationId)).toEqual(['v2']);

    // 取り直しが終われば「もっと見る」は再び使える
    act(() => result.current.loadMore());
    await waitFor(() =>
      expect(result.current.operations.map((o) => o.operationId)).toEqual(['v2', 'older']),
    );
  });

  test('古い条件の取得が通信エラーになっても，新しい条件の一覧にエラーを出さない', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = await renderLoaded();

    let rejectOld!: (err: unknown) => void;
    const mock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((_, reject) => {
            rejectOld = reject;
          }),
      )
      .mockResolvedValueOnce(new Response(JSON.stringify(page(['new'], null))));
    vi.stubGlobal('fetch', mock);

    act(() => result.current.setFilter(TABLE_FILTER));
    await waitFor(() => expect(mock).toHaveBeenCalledTimes(1));
    act(() => result.current.setFilter(USER_FILTER));
    await waitFor(() =>
      expect(result.current.operations.map((o) => o.operationId)).toEqual(['new']),
    );

    await act(async () => rejectOld(new TypeError('Failed to fetch')));
    expect(result.current.error).toBeNull();
    expect(result.current.loading).toBe(false);
    vi.mocked(console.error).mockRestore();
  });

  test('古い条件の取得が失敗応答でも，新しい条件の一覧にエラーを出さない', async () => {
    const { result } = await renderLoaded();

    let releaseOld!: (data: unknown) => void;
    const oldRes = {
      ok: false,
      status: 500,
      json: () =>
        new Promise((r) => {
          releaseOld = r;
        }),
    } as Response;
    const mock = vi
      .fn()
      .mockResolvedValueOnce(oldRes)
      .mockResolvedValueOnce(new Response(JSON.stringify(page(['new'], null))));
    vi.stubGlobal('fetch', mock);

    act(() => result.current.setFilter(TABLE_FILTER));
    await waitFor(() => expect(releaseOld).toBeDefined());
    act(() => result.current.setFilter(USER_FILTER));
    await waitFor(() =>
      expect(result.current.operations.map((o) => o.operationId)).toEqual(['new']),
    );

    await act(async () => releaseOld({ error: '古いエラー' }));
    expect(result.current.error).toBeNull();
  });
});
