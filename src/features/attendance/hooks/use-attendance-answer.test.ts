import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import type { PublicAttendanceSheet } from '@/types/attendance';

import { useAttendanceAnswer } from './use-attendance-answer';

/**
 * 仕様（SPEC_01「アプリの出欠表」回答用ページ / Issue #415）: 送信の結果と読み直し．
 * 画面を通した動き（フォームの入力が残る等）は AttendanceAnswerView.test.tsx で確かめる
 */

const ENDPOINT = '/api/attendance-answer/token';
const INPUT = { name: '田中三郎', comment: null, answers: {} };

function sheet(names: string[]): PublicAttendanceSheet {
  return {
    orgName: 'テストかるた会',
    title: '1月の練習',
    choices: [],
    responses: names.map((name) => ({ id: `r-${name}`, name, comment: null, answers: [] })),
    playerNames: [],
  };
}

const INITIAL = sheet(['山田太郎']);

type Reply = () => Response | Promise<Response>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const nameTaken: Reply = () => json({ error: ATTENDANCE_MESSAGES.nameTaken }, 409);
const gone: Reply = () => json({ error: ATTENDANCE_MESSAGES.responseNotFound }, 404);

const RELOAD_FAILURES: [string, Reply][] = [
  ['API の失敗', () => new Response(null, { status: 500 })],
  ['通信エラー', () => Promise.reject(new TypeError('network'))],
];

const fetchMock = vi.fn();

/** POST と読み直しの応答を決めて送る */
async function submitWith(post: Reply, reload: Reply, responseId: string | null = 'r1') {
  fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => (init?.method === 'POST' ? post() : reload()));
  const { result } = renderHook(() => useAttendanceAnswer('token', INITIAL));
  let outcome: unknown;
  await act(async () => {
    outcome = await result.current.submit(INPUT, responseId);
  });
  return { result, outcome };
}

function methods() {
  return fetchMock.mock.calls.map(([url, init]) => `${init?.method ?? 'GET'} ${url}`);
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('useAttendanceAnswer', () => {
  test.each([
    ['新しい回答は responseId を付けず', null, INPUT],
    ['直す回答は responseId を付けて', 'r1', { ...INPUT, responseId: 'r1' }],
  ])('%s送り，保存できたら全員の回答を読み直す', async (_name, responseId, body) => {
    const latest = sheet(['山田太郎', '田中三郎']);
    const { result, outcome } = await submitWith(() => json({ success: true }), () => json(latest), responseId);

    expect(outcome).toBe('saved');
    expect(methods()).toEqual([`POST ${ENDPOINT}`, `GET ${ENDPOINT}`]);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual(body);
    expect(result.current.sheet).toEqual(latest);
    expect(result.current.submitting).toBe(false);
  });

  test.each(RELOAD_FAILURES)('保存できて読み直しだけ失敗しても（%s），保存できたとし，前の表を残す', async (_name, reload) => {
    const { result, outcome } = await submitWith(() => json({ success: true }), reload);

    expect(outcome).toBe('saved');
    expect(result.current.error).toBeNull();
    expect(result.current.sheet).toEqual(INITIAL);
  });

  test.each(RELOAD_FAILURES)('同じ名前で止まり読み直しにも失敗したら（%s），案内は出し，前の表を残す', async (_name, reload) => {
    const { result, outcome } = await submitWith(nameTaken, reload);

    expect(outcome).toBe('failed');
    expect(result.current.error).toBe(ATTENDANCE_MESSAGES.answerNameTaken('田中三郎'));
    expect(result.current.sheet).toEqual(INITIAL);
    expect(result.current.submitting).toBe(false);
  });

  test('消されていて同じ名前の回答も無ければ response_gone を返す', async () => {
    const { result, outcome } = await submitWith(gone, () => json(sheet([])));

    expect(outcome).toBe('response_gone');
    expect(result.current.error).toBe(ATTENDANCE_MESSAGES.answerGone);
    expect(result.current.sheet).toEqual(sheet([]));
  });

  test('消されていて同じ名前の回答があれば，同じ名前の案内を出し failed を返す', async () => {
    const { result, outcome } = await submitWith(gone, () => json(sheet(['田中 三郎'])));

    expect(outcome).toBe('failed');
    expect(result.current.error).toBe(ATTENDANCE_MESSAGES.answerNameTaken('田中三郎'));
  });

  test.each(RELOAD_FAILURES)('消されていて読み直しに失敗したら（%s），新しい回答に切り替えさせない', async (_name, reload) => {
    const { result, outcome } = await submitWith(gone, reload);

    expect(outcome).toBe('failed');
    expect(result.current.error).toBe(ATTENDANCE_MESSAGES.answerGoneReloadFailed);
  });

  test('ほかの失敗は API のメッセージを出し，読み直さない', async () => {
    const { result, outcome } = await submitWith(
      () => json({ error: ATTENDANCE_MESSAGES.answerLinkNotFound }, 404),
      () => json(sheet([])),
    );

    expect(outcome).toBe('failed');
    expect(result.current.error).toBe(ATTENDANCE_MESSAGES.answerLinkNotFound);
    expect(methods()).toEqual([`POST ${ENDPOINT}`]);
  });

  test('clearError でエラーを消す', async () => {
    const { result } = await submitWith(nameTaken, () => json(INITIAL));

    act(() => result.current.clearError());

    expect(result.current.error).toBeNull();
  });
});
