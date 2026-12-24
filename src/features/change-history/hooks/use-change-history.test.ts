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

function op(id: string, overrides?: Partial<AuditOperation>): AuditOperation {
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
    ...overrides,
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

  test('「もっと見る」の後に新しい変更が来ても一覧は読み直さず hasNewChanges を立てる（読んでいた位置を保つ）', async () => {
    const { result } = await renderLoaded();
    act(() => result.current.loadMore());
    await waitFor(() =>
      expect(result.current.operations.map((o) => o.operationId)).toEqual(['v1', 'older']),
    );
    expect(result.current.hasNewChanges).toBe(false);

    emitDbChange('matches');
    await waitFor(() => expect(result.current.hasNewChanges).toBe(true));
    await wait(50);
    // 先頭ページの取得は，最初の表示と，新しい変更があるかの裏での確認の 2 回だけ
    expect(firstPageCalls()).toHaveLength(2);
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
    // v2 は裏での確認の応答．読み直しは改めて取得した v3 を出す
    expect(firstPageCalls()).toHaveLength(3);
    expect(result.current.operations.map((o) => o.operationId)).toEqual(['v3']);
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
    // 最初の表示・裏での確認・絞り込みの変更による読み直し
    await waitFor(() => expect(firstPageCalls()).toHaveLength(3));
    await waitFor(() =>
      expect(result.current.operations.map((o) => o.operationId)).toEqual(['v3']),
    );

    emitDbChange('players');
    await waitFor(() =>
      expect(result.current.operations.map((o) => o.operationId)).toEqual(['v4']),
    );
    expect(firstPageCalls()).toHaveLength(4);
    expect(result.current.hasNewChanges).toBe(false);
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
  return { operations: ids.map((id) => op(id)), names: NAMES, nextCursor, restorableSince: 'x' };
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

  test('「もっと見る」の後も，1 ページ目の出欠表の取り込み元を残す（「取り込み」の要約が「追加」に変わらない）', async () => {
    const pageOf = (id: string, attendanceSheetSources: Record<string, string>, nextCursor: number | null) =>
      new Response(
        JSON.stringify({
          operations: [op(id)],
          names: { ...NAMES, attendanceSheetSources },
          nextCursor,
          restorableSince: 'x',
        }),
      );
    fetchMock.mockResolvedValueOnce(pageOf('first', { s1: 'chouseisan' }, 10));
    fetchMock.mockResolvedValueOnce(pageOf('second', { s2: 'app' }, null));
    const { result } = renderHook(() => useChangeHistory(null));
    await waitFor(() => expect(result.current.operations).toHaveLength(1));

    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.operations).toHaveLength(2));

    expect(result.current.names.attendanceSheetSources).toEqual({ s1: 'chouseisan', s2: 'app' });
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

describe('useChangeHistory: 「もっと見る」の後の「新しい変更があります」', () => {
  /** サーバーにある操作．先頭ページは絞り込みごとに返す内容を変えられる */
  let firstPage: (url: string) => AuditOperation[];
  let secondPage: AuditOperation[];
  /** 裏での確認の応答を差し替える（null なら firstPage の内容を返す） */
  let checkResponse: (() => Promise<Response>) | null;
  const serverMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('before=')) {
      return Response.json({ ...page([], null), operations: secondPage });
    }
    if (checkResponse) return checkResponse();
    return Response.json({ ...page([]), operations: firstPage(url) });
  });

  const urls = () => serverMock.mock.calls.map(([url]) => String(url));
  const firstPageUrls = () => urls().filter((url) => !url.includes('before='));

  beforeEach(() => {
    firstPage = () => [op('a'), op('b')];
    secondPage = [op('c')];
    checkResponse = null;
    serverMock.mockClear();
    vi.stubGlobal('fetch', serverMock);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  type View = Awaited<ReturnType<typeof renderLoadedMore>>;
  const ids = (view: View) => view.result.current.operations.map((o) => o.operationId);

  /** 2 ページ目まで読んだ状態にする．states には描画ごとの表示の状態が残る */
  async function renderLoadedMore(filter?: typeof TABLE_FILTER) {
    const states: { loading: boolean; error: string | null }[] = [];
    const view = renderHook(() => {
      const history = useChangeHistory(null);
      states.push({ loading: history.loading, error: history.error });
      return history;
    });
    const { result } = view;
    await waitFor(() => expect(result.current.loading).toBe(false));
    if (filter) {
      const before = firstPageUrls().length;
      act(() => result.current.setFilter(filter));
      await waitFor(() => expect(firstPageUrls()).toHaveLength(before + 1));
      await waitFor(() => expect(result.current.loading).toBe(false));
    }
    act(() => result.current.loadMore());
    await waitFor(() => expect(result.current.hasMore).toBe(false));
    expect(result.current.loading).toBe(false);
    states.length = 0;
    return { ...view, states };
  }

  /** 通知を流し，裏での確認の取得が始まるまで待つ */
  async function notify(table: Parameters<typeof emitDbChange>[0]) {
    const before = firstPageUrls().length;
    emitDbChange(table);
    await waitFor(() => expect(firstPageUrls()).toHaveLength(before + 1));
  }

  /** 応答の反映が終わるまで待つ */
  const settle = () => act(() => wait(30));

  test('再接続（null）が来ても，新しい変更が無ければ知らせない', async () => {
    const view = await renderLoadedMore();
    await notify(null);
    await settle();
    expect(view.result.current.hasNewChanges).toBe(false);
    expect(ids(view)).toEqual(['a', 'b', 'c']);
  });

  test('再接続（null）のときに新しい変更があれば知らせ，一覧は変えない', async () => {
    const view = await renderLoadedMore();
    firstPage = () => [op('new', { lastSeq: 9 }), op('a')];
    await notify(null);
    await waitFor(() => expect(view.result.current.hasNewChanges).toBe(true));
    expect(ids(view)).toEqual(['a', 'b', 'c']);
    expect(view.result.current.hasMore).toBe(false);
  });

  test('新しい変更が無かった後も，次の通知で改めて確かめて知らせる', async () => {
    const view = await renderLoadedMore();
    await notify(null);
    await settle();
    expect(view.result.current.hasNewChanges).toBe(false);

    firstPage = () => [op('new', { lastSeq: 9 }), op('a')];
    await notify('players');
    await waitFor(() => expect(view.result.current.hasNewChanges).toBe(true));
  });

  test('2 ページ目で読み込み済みの操作が先頭ページに入っていても知らせない', async () => {
    const view = await renderLoadedMore();
    firstPage = () => [op('a'), op('c')];
    await notify('players');
    await settle();
    expect(view.result.current.hasNewChanges).toBe(false);
  });

  test.each([
    ['1 ページ目', 'a'],
    ['2 ページ目', 'c'],
  ])('%s の操作に変更が加わった（lastSeq だけが変わった）ときも知らせる', async (_, id) => {
    const view = await renderLoadedMore();
    firstPage = () => [op(id, { lastSeq: 2 }), op('b')];
    await notify('players');
    await waitFor(() => expect(view.result.current.hasNewChanges).toBe(true));
  });

  test('操作 ID が同じでも操作者が違えば，別の操作として知らせる', async () => {
    const view = await renderLoadedMore();
    firstPage = () => [op('a', { userId: 'u2' }), op('a'), op('b')];
    await notify('players');
    await waitFor(() => expect(view.result.current.hasNewChanges).toBe(true));
  });

  test('絞り込み中は，条件に合わない変更では知らせず，条件に合う変更で知らせる', async () => {
    const view = await renderLoadedMore(TABLE_FILTER);
    // 絞り込みなしの先頭ページにだけ新しい操作がある
    const newMatch = op('new-match', { lastSeq: 8, tables: ['matches'] });
    firstPage = (url) => (url.includes('table=players') ? [op('a'), op('b')] : [newMatch, op('a')]);
    await notify('matches');
    await settle();
    expect(view.result.current.hasNewChanges).toBe(false);

    firstPage = (url) =>
      url.includes('table=players') ? [op('new-player', { lastSeq: 9 }), op('a')] : [newMatch];
    await notify('players');
    await waitFor(() => expect(view.result.current.hasNewChanges).toBe(true));
  });

  test('裏での確認は，今の絞り込みのすべての条件で先頭ページを取得する', async () => {
    await renderLoadedMore({
      dateFrom: '2026-12-01',
      dateTo: '2026-12-10',
      userId: 'u1',
      table: 'players',
    });
    await notify('players');
    const params = new URL(firstPageUrls().at(-1)!, 'http://localhost').searchParams;
    expect(Object.fromEntries(params)).toEqual({
      from: new Date('2026-12-01T00:00:00').toISOString(),
      to: new Date('2026-12-11T00:00:00').toISOString(),
      user: 'u1',
      table: 'players',
    });
  });

  test('裏での確認中も確認後も「読み込み中」やエラーを出さず，一覧も変えない', async () => {
    const view = await renderLoadedMore();
    const res = deferredJsonResponse();
    checkResponse = async () => res.res;
    await notify('players');
    await settle();
    expect(view.result.current.hasNewChanges).toBe(false);
    expect(ids(view)).toEqual(['a', 'b', 'c']);

    await act(async () => res.release(page(['new'])));
    expect(view.result.current.hasNewChanges).toBe(true);
    expect(ids(view)).toEqual(['a', 'b', 'c']);
    expect(view.states.filter((s) => s.loading || s.error !== null)).toEqual([]);
  });

  const FAILURES: [string, () => Promise<Response>][] = [
    ['500 応答', async () => Response.json({ error: 'サーバーエラー' }, { status: 500 })],
    ['通信断', () => Promise.reject(new TypeError('Failed to fetch'))],
  ];

  test.each(FAILURES)(
    '裏での確認が%sで失敗したら，エラーは出さずに知らせる',
    async (_, respond) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const view = await renderLoadedMore();
      checkResponse = respond;
      await notify('players');
      await waitFor(() => expect(view.result.current.hasNewChanges).toBe(true));
      expect(ids(view)).toEqual(['a', 'b', 'c']);
      expect(view.states.filter((s) => s.loading || s.error !== null)).toEqual([]);
    },
  );

  test('既に知らせているときは，次の通知で確認の取得をしない', async () => {
    const view = await renderLoadedMore();
    firstPage = () => [op('new', { lastSeq: 9 })];
    await notify('players');
    await waitFor(() => expect(view.result.current.hasNewChanges).toBe(true));

    const before = urls().length;
    emitDbChange('players');
    await act(() => wait(REALTIME_REFRESH_DEBOUNCE_MS + 150));
    expect(urls()).toHaveLength(before);
    expect(view.result.current.hasNewChanges).toBe(true);
  });

  /** 確認の応答を止めたまま通知を流す．戻り値で古い確認の結果を後から届ける */
  async function startPendingCheck() {
    let settleCheck!: { resolve: (res: Response) => void; reject: (err: unknown) => void };
    checkResponse = () =>
      new Promise((resolve, reject) => {
        settleCheck = { resolve, reject };
      });
    await notify('players');
    checkResponse = null;
    return settleCheck;
  }

  const RESTARTS: [string, (view: View) => void][] = [
    ['絞り込みの変更', (view) => view.result.current.setFilter(TABLE_FILTER)],
    ['読み直し', (view) => void view.result.current.reload()],
  ];
  const STALE_RESULTS: [string, (check: Awaited<ReturnType<typeof startPendingCheck>>) => void][] =
    [
      ['未読の操作を含む応答', (check) => check.resolve(Response.json(page(['stale'])))],
      ['500 応答', (check) => check.resolve(Response.json({ error: 'x' }, { status: 500 }))],
      ['通信断', (check) => check.reject(new TypeError('Failed to fetch'))],
    ];

  describe.each(RESTARTS)('確認中に%sをした場合', (_, restart) => {
    test.each(STALE_RESULTS)(
      '読み直しの完了後に古い確認の結果（%s）が届いても知らせない',
      async (__, deliver) => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const view = await renderLoadedMore();
        const check = await startPendingCheck();
        act(() => restart(view));
        await waitFor(() => expect(ids(view)).toEqual(['a', 'b']));

        deliver(check);
        await settle();
        expect(view.result.current.hasNewChanges).toBe(false);
        expect(view.result.current.error).toBeNull();
        expect(ids(view)).toEqual(['a', 'b']);
      },
    );

    test('読み直しの途中に古い確認の結果が届いても，完了後まで知らせない', async () => {
      const view = await renderLoadedMore();
      const check = await startPendingCheck();
      const reloadRes = deferredJsonResponse();
      checkResponse = async () => reloadRes.res;
      const before = firstPageUrls().length;
      act(() => restart(view));
      await waitFor(() => expect(firstPageUrls()).toHaveLength(before + 1));
      await settle();

      check.resolve(Response.json(page(['stale'])));
      await settle();
      expect(view.result.current.hasNewChanges).toBe(false);

      await act(async () => reloadRes.release(page(['fresh'])));
      await waitFor(() => expect(ids(view)).toEqual(['fresh']));
      expect(view.result.current.hasNewChanges).toBe(false);
    });

    test('読み直して再び「もっと見る」まで進んだ後に古い確認の結果が届いても知らせない', async () => {
      const view = await renderLoadedMore();
      const check = await startPendingCheck();
      act(() => restart(view));
      await waitFor(() => expect(ids(view)).toEqual(['a', 'b']));
      act(() => view.result.current.loadMore());
      await waitFor(() => expect(ids(view)).toEqual(['a', 'b', 'c']));

      check.resolve(Response.json(page(['stale'])));
      await settle();
      expect(view.result.current.hasNewChanges).toBe(false);
    });
  });

  test('読み直した後は，前の一覧にあった操作ではなく今の一覧と見比べる', async () => {
    const view = await renderLoadedMore();
    // 読み直すと c が無くなっている
    secondPage = [op('d')];
    await act(async () => {
      await view.result.current.reload();
    });
    act(() => view.result.current.loadMore());
    await waitFor(() => expect(ids(view)).toEqual(['a', 'b', 'd']));

    firstPage = () => [op('c'), op('a')];
    await notify('players');
    await waitFor(() => expect(view.result.current.hasNewChanges).toBe(true));
  });
});
