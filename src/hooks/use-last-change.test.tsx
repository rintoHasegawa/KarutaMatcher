import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { invalidateLastChanges, useLastChange } from './use-last-change';

const U1 = 'bbbbbbbb-1111-4111-8111-111111111111';

// 結果はモジュール内でキャッシュされるため，テストごとに別の ID を使う
let counter = 0;
function newId(): string {
  counter += 1;
  return `11111111-1111-4111-8111-${String(Date.now() % 1e6).padStart(6, '0')}${String(counter).padStart(6, '0')}`;
}

type Latest = Record<string, { userId: string | null; actorType: string; createdAt: string }>;

let responder: (ids: string[]) => { status?: number; latest?: Latest; users?: Record<string, string> };
const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
  const { ids } = JSON.parse(String(init?.body)) as { ids: string[] };
  const { status = 200, latest = {}, users = {} } = responder(ids);
  return new Response(JSON.stringify({ latest, users }), { status });
});

beforeEach(() => {
  fetchMock.mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useLastChange', () => {
  test('同じ時期に要求された行をまとめて 1 回で問い合わせる', async () => {
    const ids = [newId(), newId(), newId()];
    responder = (requested) => ({
      latest: Object.fromEntries(
        requested.map((id) => [id, { userId: U1, actorType: 'user', createdAt: '2026-12-16T05:00:00Z' }]),
      ),
      users: { [U1]: '山田太郎' },
    });

    const hooks = ids.map((id) => renderHook(() => useLastChange('players', id)));

    for (const h of hooks) {
      await waitFor(() => expect(h.result.current).toEqual({ userName: '山田太郎', createdAt: '2026-12-16T05:00:00Z' }));
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/audit-logs/latest');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ table: 'players', ids });
  });

  test('想定外の形の応答（latest が無い JSON）でも例外にせず null', async () => {
    const id = newId();
    fetchMock.mockImplementationOnce(async () => new Response(JSON.stringify({ players: [] }), { status: 200 }));
    const h = renderHook(() => useLastChange('players', id));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 10));
    expect(h.result.current).toBeNull();
  });

  test('変更履歴が無い行は null', async () => {
    const id = newId();
    responder = () => ({ latest: {} });
    const h = renderHook(() => useLastChange('matches', id));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 10));
    expect(h.result.current).toBeNull();
  });

  test('操作者なしは「システム」，引けない利用者は「退会済みユーザー」', async () => {
    const system = newId();
    const gone = newId();
    responder = () => ({
      latest: {
        [system]: { userId: null, actorType: 'system', createdAt: '2026-12-16T05:00:00Z' },
        [gone]: { userId: U1, actorType: 'user', createdAt: '2026-12-16T05:00:00Z' },
      },
      users: {},
    });
    const a = renderHook(() => useLastChange('players', system));
    const b = renderHook(() => useLastChange('players', gone));
    await waitFor(() => expect(a.result.current?.userName).toBe('システム'));
    await waitFor(() => expect(b.result.current?.userName).toBe('退会済みユーザー'));
  });

  test('取得に失敗した行は次の表示で取り直す', async () => {
    const id = newId();
    responder = () => ({ status: 500 });
    const first = renderHook(() => useLastChange('players', id));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 10));
    expect(first.result.current).toBeNull();
    first.unmount();

    responder = () => ({
      latest: { [id]: { userId: U1, actorType: 'user', createdAt: '2026-12-16T05:00:00Z' } },
      users: { [U1]: '山田太郎' },
    });
    const second = renderHook(() => useLastChange('players', id));
    await waitFor(() => expect(second.result.current?.userName).toBe('山田太郎'));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('invalidateLastChanges（他の人の変更を反映するときのキャッシュ破棄）', () => {
  function latestFor(id: string, userName: string, createdAt: string) {
    return () => ({
      latest: { [id]: { userId: U1, actorType: 'user', createdAt } },
      users: { [U1]: userName },
    });
  }

  test('表示中の行がキャッシュの有効期間内でも取り直し，新しい最終変更を出す', async () => {
    const id = newId();
    responder = latestFor(id, '山田太郎', '2026-12-16T05:00:00Z');
    const h = renderHook(() => useLastChange('players', id));
    await waitFor(() => expect(h.result.current?.createdAt).toBe('2026-12-16T05:00:00Z'));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    responder = latestFor(id, '佐藤花子', '2026-12-16T06:00:00Z');
    act(() => invalidateLastChanges('players'));

    await waitFor(() =>
      expect(h.result.current).toEqual({ userName: '佐藤花子', createdAt: '2026-12-16T06:00:00Z' }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('捨てなければキャッシュの有効期間内は取り直さない（比較のため）', async () => {
    const id = newId();
    responder = latestFor(id, '山田太郎', '2026-12-16T05:00:00Z');
    const first = renderHook(() => useLastChange('players', id));
    await waitFor(() => expect(first.result.current?.userName).toBe('山田太郎'));
    const second = renderHook(() => useLastChange('players', id));
    await waitFor(() => expect(second.result.current?.userName).toBe('山田太郎'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('別のテーブルのキャッシュは捨てない（その行は問い合わせ直さない）', async () => {
    const id = newId();
    responder = latestFor(id, '山田太郎', '2026-12-16T05:00:00Z');
    const h = renderHook(() => useLastChange('matches', id));
    await waitFor(() => expect(h.result.current?.userName).toBe('山田太郎'));
    fetchMock.mockClear();

    act(() => invalidateLastChanges('players'));
    await new Promise((r) => setTimeout(r, 30));

    const matchesCalls = fetchMock.mock.calls.filter(([, init]) => JSON.parse(String(init?.body)).table === 'matches');
    expect(matchesCalls).toHaveLength(0);
    expect(h.result.current?.userName).toBe('山田太郎');
  });
});
