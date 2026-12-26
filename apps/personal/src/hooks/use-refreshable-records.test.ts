import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import type { PersonalRecords } from '@personal/types/records';

import { useRefreshableRecords } from './use-refreshable-records';

const createRecords = (overrides: Partial<PersonalRecords> = {}): PersonalRecords => ({
  userId: 'user-1',
  today: '2026-03-15',
  clubs: [{ id: 'club', name: 'A会', playerName: '自分' }],
  unlinkedClubNames: [],
  opponents: [],
  matches: [],
  rests: [],
  ...overrides,
});

const INITIAL = createRecords();
const UPDATED = createRecords({ today: '2026-03-16' });

const fetchMock = vi.fn<typeof fetch>();
const location = { assign: vi.fn(), reload: vi.fn() };

const respondWith = (body: unknown, status = 200) =>
  fetchMock.mockImplementation(async () => Response.json(body, { status }));
const goOffline = () => fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-15T00:00:00Z') });
  fetchMock.mockReset();
  location.assign.mockReset();
  location.reload.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('location', location);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const render = () => renderHook(() => useRefreshableRecords(INITIAL)).result;

/** 時間が過ぎてから画面に戻ってくる */
async function returnAfter(ms: number) {
  vi.setSystemTime(Date.now() + ms);
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

describe('useRefreshableRecords: 更新', () => {
  test('読み直した記録に置き換える', async () => {
    respondWith({ status: 'ok', records: UPDATED });
    const result = render();
    await act(() => result.current.refresh());

    expect(result.current).toMatchObject({
      records: UPDATED,
      refreshing: false,
      refreshFailed: false,
    });
  });

  test('失敗したら前の記録を残して知らせ，次に成功したら知らせを消す', async () => {
    goOffline();
    const result = render();
    await act(() => result.current.refresh());
    expect(result.current).toMatchObject({
      records: INITIAL,
      refreshing: false,
      refreshFailed: true,
    });

    respondWith({ status: 'ok', records: UPDATED });
    await act(() => result.current.refresh());
    expect(result.current).toMatchObject({ records: UPDATED, refreshFailed: false });
  });

  test('失敗した後に通信が戻ったら，自動で読み直す', async () => {
    goOffline();
    const result = render();
    await act(() => result.current.refresh());

    respondWith({ status: 'ok', records: UPDATED });
    act(() => void window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(result.current.records).toEqual(UPDATED));
    expect(result.current.refreshFailed).toBe(false);
  });

  test('読み直している間に重ねて押しても，通信は 1 回だけ', async () => {
    let respond: (response: Response) => void = () => {};
    fetchMock.mockReturnValue(new Promise((resolve) => (respond = resolve)));
    const result = render();
    act(() => {
      void result.current.refresh();
      void result.current.refresh();
    });
    expect(result.current.refreshing).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();

    await act(async () => respond(Response.json({ status: 'ok', records: UPDATED })));
    await waitFor(() => expect(result.current.refreshing).toBe(false));
  });
});

describe('useRefreshableRecords: 見てよい人が変わった', () => {
  test('別の人の記録が返ったら，前の人の画面に混ぜず，ページごと読み直す', async () => {
    respondWith({
      status: 'ok',
      records: createRecords({ userId: 'user-2', today: '2026-03-16' }),
    });
    const result = render();
    await act(() => result.current.refresh());

    expect(location.reload).toHaveBeenCalledOnce();
    expect(result.current.records.userId).toBe('user-1');
  });

  test('ログアウトしていたら，ログイン画面へ移る', async () => {
    respondWith({ status: 'signed-out' }, 401);
    const result = render();
    await act(() => result.current.refresh());
    expect(location.assign.mock.calls).toEqual([['/login']]);
  });

  test('結びつきが外れていたら，ページごと読み直して案内を出す', async () => {
    respondWith({ status: 'not-linked', clubNames: ['A会'] });
    const result = render();
    await act(() => result.current.refresh());
    expect(location.reload).toHaveBeenCalledOnce();
  });
});

describe('useRefreshableRecords: 画面に戻ってきたとき', () => {
  test('時間が過ぎていれば読み直し，すぐなら読み直さない', async () => {
    respondWith({ status: 'ok', records: UPDATED });
    const result = render();

    await returnAfter(5_000);
    expect(fetchMock).not.toHaveBeenCalled();

    await returnAfter(10 * 60_000);
    await waitFor(() => expect(result.current.records).toEqual(UPDATED));

    await returnAfter(5_000);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  test('画面が隠れたときは読み直さない', async () => {
    render();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await returnAfter(10 * 60_000);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
