import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ATTENDANCE_MESSAGES } from '@/constants/attendance';

import { useAttendanceSheets } from './use-attendance-sheets';

/** 出欠表の一覧の操作の，処理中の ID・失敗・取り直しの現状の挙動を固定する */

const LIST_PATH = '/api/attendance-sheets';

const fetchMock = vi.fn();
/** 操作（GET 以外）への応答．テストごとに差し替える */
let reply: () => Response | Promise<Response>;
/** GET の応答の版（取り直すたびに増える） */
let version: number;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

function calls(): string[] {
  return fetchMock.mock.calls.map(([url, init]) => `${init?.method ?? 'GET'} ${url}`);
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

async function renderLoaded() {
  const hook = renderHook(() => useAttendanceSheets());
  await waitFor(() => expect(hook.result.current.sheets).toEqual([{ id: 'v1' }]));
  fetchMock.mockClear();
  return hook;
}

type Hook = ReturnType<typeof useAttendanceSheets>;

const CHOICES = [{ id: null, date: '2027-01-06', timeLabel: null }];

/** 操作・処理中の ID・送る先・送る本文（無ければ undefined）・API のメッセージが無いときの文言 */
const ACTIONS: [string, (h: Hook) => Promise<boolean>, string, string, unknown, string][] = [
  ['register', (h) => h.register('https://x'), 'new', `POST ${LIST_PATH}`, { url: 'https://x' }, ATTENDANCE_MESSAGES.saveFailed],
  [
    'createApp',
    (h) => h.createApp('1月', CHOICES),
    'new-app',
    `POST ${LIST_PATH}`,
    { source: 'app', title: '1月', choices: CHOICES },
    ATTENDANCE_MESSAGES.saveFailed,
  ],
  ['remove', (h) => h.remove('s1'), 's1', `DELETE ${LIST_PATH}/s1`, undefined, ATTENDANCE_MESSAGES.deleteFailed],
  ['refresh', (h) => h.refresh('s1'), 's1', `POST ${LIST_PATH}/s1/refresh`, undefined, ATTENDANCE_MESSAGES.fetchFailed],
];

beforeEach(() => {
  version = 0;
  reply = () => json({});
  fetchMock.mockReset().mockImplementation(async (_url: string, init?: RequestInit) => {
    if (init?.method) return reply();
    version += 1;
    return json([{ id: `v${version}` }]);
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useAttendanceSheets', () => {
  test.each(ACTIONS)(
    '%s は対象の ID を処理中にして送信し，一覧を取り直してから解除して true を返す',
    async (_name, action, busyId, request, body) => {
      const { result } = await renderLoaded();
      const reload = deferred<Response>();
      fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
        init?.method ? Promise.resolve(json({})) : reload.promise,
      );

      let done: Promise<boolean> | undefined;
      act(() => {
        done = action(result.current);
      });
      expect(result.current.busyId).toBe(busyId);
      await waitFor(() => expect(calls()).toEqual([request, `GET ${LIST_PATH}`]));
      expect(result.current.busyId).toBe(busyId);

      let ok: boolean | undefined;
      await act(async () => {
        reload.resolve(json([{ id: 'v2' }]));
        ok = await done;
      });

      expect(ok).toBe(true);
      expect(result.current.busyId).toBeNull();
      expect(result.current.sheets).toEqual([{ id: 'v2' }]);
      const init = fetchMock.mock.calls[0][1] as RequestInit;
      expect(init.body === undefined ? undefined : JSON.parse(String(init.body))).toEqual(body);
      expect(new Headers(init.headers).get('Content-Type')).toBe(body === undefined ? null : 'application/json');
    },
  );

  test.each(ACTIONS)(
    '%s が本文の無い失敗なら操作ごとの文言を出し，取り直さず false を返す',
    async (_name, action, _busyId, request, _body, fallback) => {
      reply = () => new Response(null, { status: 500 });
      const { result } = await renderLoaded();

      let ok: boolean | undefined;
      await act(async () => {
        ok = await action(result.current);
      });

      expect(ok).toBe(false);
      expect(result.current.actionError).toBe(fallback);
      expect(result.current.error).toBeNull();
      expect(result.current.busyId).toBeNull();
      expect(calls()).toEqual([request]);
      expect(result.current.sheets).toEqual([{ id: 'v1' }]);
    },
  );

  test('409 なら API のメッセージを出し，次の操作が成功したら消える', async () => {
    reply = () => json({ error: 'この出欠表は登録済みです' }, 409);
    const { result } = await renderLoaded();

    await act(async () => {
      await result.current.register('https://x');
    });
    expect(result.current.actionError).toBe('この出欠表は登録済みです');

    reply = () => json({});
    await act(async () => {
      await result.current.refresh('s1');
    });
    expect(result.current.actionError).toBeNull();
  });

  test('通信エラーなら通信エラーの文言を出し，処理中を解除して false を返す', async () => {
    reply = () => Promise.reject(new TypeError('network'));
    const { result } = await renderLoaded();

    let ok: boolean | undefined;
    await act(async () => {
      ok = await result.current.remove('s1');
    });

    expect(ok).toBe(false);
    expect(result.current.actionError).toBe(ATTENDANCE_MESSAGES.connectionFailed);
    expect(result.current.busyId).toBeNull();
    expect(calls()).toEqual([`DELETE ${LIST_PATH}/s1`]);
  });
});
