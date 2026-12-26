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
/** 編集を開いたときの内容 */
const EXPECTED = { title: '12月', choices: [{ id: 'c1', date: '2026-12-02', timeLabel: '夜' }] };
const ANSWER = { name: '山田', comment: null, answers: { c1: 1 } } as Parameters<Hook['saveResponse']>[1];

type ActionCase = {
  name: string;
  action: (h: Hook) => Promise<unknown>;
  /** 送る先 */
  request: string;
  /** 送る本文（無ければ undefined） */
  body: unknown;
  /** API のメッセージが無いときの文言 */
  fallback: string;
  /** 成功・失敗のときに返す値 */
  saved: unknown;
  failed: unknown;
};

const BOOLEAN_RESULT = { saved: true, failed: false };

const ACTIONS: ActionCase[] = [
  {
    name: 'refresh',
    action: (h) => h.refresh(),
    request: `POST ${SHEET_PATH}/refresh`,
    body: undefined,
    fallback: ATTENDANCE_MESSAGES.fetchFailed,
    ...BOOLEAN_RESULT,
  },
  {
    name: 'update',
    action: (h) => h.update('1月', CHOICES, EXPECTED),
    request: `PATCH ${SHEET_PATH}`,
    body: { title: '1月', choices: CHOICES, expected: EXPECTED },
    fallback: ATTENDANCE_MESSAGES.saveFailed,
    saved: { kind: 'saved' },
    failed: { kind: 'failed' },
  },
  {
    name: 'regenerateLink',
    action: (h) => h.regenerateLink(),
    request: `POST ${SHEET_PATH}/answer-link`,
    body: undefined,
    fallback: ATTENDANCE_MESSAGES.linkFailed,
    ...BOOLEAN_RESULT,
  },
  {
    name: 'saveResponse',
    action: (h) => h.saveResponse('r1', ANSWER),
    request: `PUT ${SHEET_PATH}/responses/r1`,
    body: ANSWER,
    fallback: ATTENDANCE_MESSAGES.responseSaveFailed,
    ...BOOLEAN_RESULT,
  },
  {
    name: 'deleteResponse',
    action: (h) => h.deleteResponse('r1'),
    request: `DELETE ${SHEET_PATH}/responses/r1`,
    body: undefined,
    fallback: ATTENDANCE_MESSAGES.responseDeleteFailed,
    ...BOOLEAN_RESULT,
  },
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('useAttendanceSheet', () => {
  test.each(ACTIONS)('$name は送信してから出欠表を取り直し，成功を返す', async ({ action, request, body, saved }) => {
    const { result } = await renderLoaded();

    let outcome: unknown;
    await act(async () => {
      outcome = await action(result.current);
    });

    expect(outcome).toEqual(saved);
    expect(calls()).toEqual([request, `GET ${SHEET_PATH}`]);
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.body === undefined ? undefined : JSON.parse(String(init.body))).toEqual(body);
    expect(new Headers(init.headers).get('Content-Type')).toBe(body === undefined ? null : 'application/json');
    expect(result.current.sheet).toEqual({ version: 2 });
    expect(result.current.actionError).toBeNull();
    expect(result.current.busy).toBe(false);
  });

  test.each(ACTIONS)(
    '$name が本文の無い失敗なら操作ごとの文言を出し，取り直さず失敗を返す',
    async ({ action, request, fallback, failed }) => {
      reply = () => new Response(null, { status: 500 });
      const { result } = await renderLoaded();

      let outcome: unknown;
      await act(async () => {
        outcome = await action(result.current);
      });

      expect(outcome).toEqual(failed);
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

  describe('update で，ほかの人が先に変えていたとき（409．Issue #415）', () => {
    const conflictReply = () => json({ error: ATTENDANCE_MESSAGES.sheetChanged }, 409);

    test('今の内容を読み直して返し，表示も新しくする（エラーは出さない．何が変わったかはフォームが出す）', async () => {
      reply = conflictReply;
      const { result } = await renderLoaded();

      let outcome: unknown;
      await act(async () => {
        outcome = await result.current.update('1月', CHOICES, EXPECTED);
      });

      expect(outcome).toEqual({ kind: 'conflict', latest: { version: 2 } });
      expect(calls()).toEqual([`PATCH ${SHEET_PATH}`, `GET ${SHEET_PATH}`]);
      expect(result.current.sheet).toEqual({ version: 2 });
      expect(result.current.actionError).toBeNull();
      expect(result.current.busy).toBe(false);
    });

    test.each<[string, Reply]>([
      ['API の失敗', () => new Response(null, { status: 500 })],
      ['通信エラー', () => Promise.reject(new TypeError('network'))],
    ])('読み直しに失敗したら（%s），表示を残してその旨のエラーを出し，失敗を返す', async (_name, getReply) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { result } = await renderLoaded();
      fetchMock.mockImplementation(async (_url: string, init?: RequestInit) =>
        init?.method ? conflictReply() : getReply(),
      );

      let outcome: unknown;
      await act(async () => {
        outcome = await result.current.update('1月', CHOICES, EXPECTED);
      });

      expect(outcome).toEqual({ kind: 'failed' });
      expect(result.current.actionError).toBe(ATTENDANCE_MESSAGES.sheetChangedReloadFailed);
      expect(result.current.sheet).toEqual({ version: 1 });
      expect(result.current.busy).toBe(false);
    });
  });
});
