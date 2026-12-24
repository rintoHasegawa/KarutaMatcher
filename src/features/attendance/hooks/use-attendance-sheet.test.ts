import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ATTENDANCE_MESSAGES } from '@/constants/attendance';

import { useAttendanceSheet } from './use-attendance-sheet';

/** 出欠表 1 件の操作の，処理中・失敗・取り直しの現状の挙動を固定する */

const SHEET_PATH = '/api/attendance-sheets/s1';

type Reply = () => Response | Promise<Response>;

const fetchMock = vi.fn();
/** 操作（GET 以外）への応答．テストごとに差し替える */
let reply: Reply;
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
  const hook = renderHook(() => useAttendanceSheet('s1'));
  await waitFor(() => expect(hook.result.current.sheet).toEqual({ version: 1 }));
  fetchMock.mockClear();
  return hook;
}

type Hook = ReturnType<typeof useAttendanceSheet>;

const CHOICES = [{ id: null, date: '2027-01-06', timeLabel: null }];
const ANSWER = { name: '山田', comment: null, answers: { c1: 1 } } as Parameters<Hook['saveResponse']>[1];

/** 操作・送る先・送る本文（無ければ undefined）・API のメッセージが無いときの文言 */
const ACTIONS: [string, (h: Hook) => Promise<boolean>, string, unknown, string][] = [
  ['refresh', (h) => h.refresh(), `POST ${SHEET_PATH}/refresh`, undefined, ATTENDANCE_MESSAGES.fetchFailed],
  [
    'update',
    (h) => h.update('1月', CHOICES),
    `PATCH ${SHEET_PATH}`,
    { title: '1月', choices: CHOICES },
    ATTENDANCE_MESSAGES.saveFailed,
  ],
  ['regenerateLink', (h) => h.regenerateLink(), `POST ${SHEET_PATH}/answer-link`, undefined, ATTENDANCE_MESSAGES.linkFailed],
  [
    'saveResponse',
    (h) => h.saveResponse('r1', ANSWER),
    `PUT ${SHEET_PATH}/responses/r1`,
    ANSWER,
    ATTENDANCE_MESSAGES.responseSaveFailed,
  ],
  [
    'deleteResponse',
    (h) => h.deleteResponse('r1'),
    `DELETE ${SHEET_PATH}/responses/r1`,
    undefined,
    ATTENDANCE_MESSAGES.responseDeleteFailed,
  ],
];

beforeEach(() => {
  version = 0;
  reply = () => json({});
  fetchMock.mockReset().mockImplementation(async (_url: string, init?: RequestInit) => {
    if (init?.method) return reply();
    version += 1;
    return json({ version });
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useAttendanceSheet', () => {
  test.each(ACTIONS)('%s は送信してから出欠表を取り直し，true を返す', async (_name, action, request, body) => {
    const { result } = await renderLoaded();

    let ok: boolean | undefined;
    await act(async () => {
      ok = await action(result.current);
    });

    expect(ok).toBe(true);
    expect(calls()).toEqual([request, `GET ${SHEET_PATH}`]);
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.body === undefined ? undefined : JSON.parse(String(init.body))).toEqual(body);
    expect(new Headers(init.headers).get('Content-Type')).toBe(body === undefined ? null : 'application/json');
    expect(result.current.sheet).toEqual({ version: 2 });
    expect(result.current.actionError).toBeNull();
    expect(result.current.busy).toBe(false);
  });

  test.each(ACTIONS)(
    '%s が本文の無い失敗なら操作ごとの文言を出し，取り直さず false を返す',
    async (_name, action, request, _body, fallback) => {
      reply = () => new Response(null, { status: 500 });
      const { result } = await renderLoaded();

      let ok: boolean | undefined;
      await act(async () => {
        ok = await action(result.current);
      });

      expect(ok).toBe(false);
      expect(result.current.actionError).toBe(fallback);
      expect(calls()).toEqual([request]);
      expect(result.current.busy).toBe(false);
      expect(result.current.sheet).toEqual({ version: 1 });
    },
  );

  test('409 なら API のメッセージを出す', async () => {
    reply = () => json({ error: '同じ名前の回答がすでにあります' }, 409);
    const { result } = await renderLoaded();

    await act(async () => {
      await result.current.saveResponse('r1', ANSWER);
    });

    expect(result.current.actionError).toBe('同じ名前の回答がすでにあります');
    expect(result.current.error).toBeNull();
  });

  test('通信エラーなら通信エラーの文言を出して false を返し，次の操作を始めたら消す', async () => {
    reply = () => Promise.reject(new TypeError('network'));
    const { result } = await renderLoaded();

    let ok: boolean | undefined;
    await act(async () => {
      ok = await result.current.refresh();
    });
    expect(ok).toBe(false);
    expect(result.current.actionError).toBe(ATTENDANCE_MESSAGES.connectionFailed);
    expect(result.current.busy).toBe(false);
    expect(calls()).toEqual([`POST ${SHEET_PATH}/refresh`]);

    const pending = deferred<Response>();
    reply = () => pending.promise;
    let next: Promise<boolean> | undefined;
    act(() => {
      next = result.current.refresh();
    });
    expect(result.current.actionError).toBeNull();
    expect(result.current.busy).toBe(true);

    await act(async () => {
      pending.resolve(json({}));
      await next;
    });
    expect(result.current.busy).toBe(false);
  });

  test('出欠表を取り直し終えるまで処理中のままにする', async () => {
    const { result } = await renderLoaded();
    const reload = deferred<Response>();
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      init?.method ? Promise.resolve(json({})) : reload.promise,
    );

    let done: Promise<boolean> | undefined;
    act(() => {
      done = result.current.refresh();
    });
    await waitFor(() => expect(calls()).toContain(`GET ${SHEET_PATH}`));
    expect(result.current.busy).toBe(true);

    await act(async () => {
      reload.resolve(json({ version: 2 }));
      await done;
    });
    expect(result.current.busy).toBe(false);
  });

  test('操作は成功し取り直しだけ失敗したら，true を返し取得のエラーを出す', async () => {
    const { result } = await renderLoaded();
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
      init?.method ? json({}) : new Response(null, { status: 500 }),
    );

    let ok: boolean | undefined;
    await act(async () => {
      ok = await result.current.refresh();
    });

    expect(ok).toBe(true);
    expect(result.current.error).toBe(ATTENDANCE_MESSAGES.detailFailed);
    expect(result.current.actionError).toBeNull();
  });
});
