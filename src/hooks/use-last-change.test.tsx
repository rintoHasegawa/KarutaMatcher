import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { useLastChange } from './use-last-change';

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
