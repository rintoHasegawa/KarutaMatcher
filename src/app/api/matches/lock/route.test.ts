// @vitest-environment node
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { makeRequest } from '@/test-utils/request';

import {
  createAuthUser,
  createAuthedMockClient,
  createMockSupabaseClient,
} from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));

import { PUT } from './route';

const USER = createAuthUser();

function buildRequest(body: unknown): NextRequest {
  return makeRequest('http://localhost/api/matches/lock', {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('PUT /api/matches/lock', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await PUT(buildRequest({ date: '2026-04-01', matchNo: 1, isLocked: true }));
    expect(res.status).toBe(401);
  });

  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await PUT(buildRequest({ date: '2026-04-01', matchNo: 1, isLocked: true }));
    expect(res.status).toBe(403);
  });

  test('パラメータが不正なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildRequest({ date: '2026-04-01', matchNo: 'x', isLocked: true }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('パラメータが不正です');
  });

  // matchNo は POST /api/matches と同じく正の整数のみ受理する。
  // 0・負数・非整数・NaN は .eq('match_no', ...) が何も一致せず
  // 更新が空振りしたまま success を返す（誤成功）ため 400 で弾く。
  test.each([0, -1, 1.5, NaN, Infinity])(
    'matchNo=%s は不正として 400',
    async (matchNo) => {
      mockApiClient.current = createAuthedMockClient(USER, {
        tables: { matches: [{ data: null, error: null }] },
      });
      const res = await PUT(buildRequest({ date: '2026-04-01', matchNo, isLocked: true }));
      expect(res.status).toBe(400);
    },
  );

  test('正常時は success を返し、指定試合を org/date/match_no で絞って is_locked 更新する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { matches: [{ data: null, error: null }] },
    });
    mockApiClient.current = client;
    const res = await PUT(buildRequest({ date: '2026-04-01', matchNo: 1, isLocked: true }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });

    // update ペイロードと絞り込み条件を検証
    expect(client.calls.matches.update[0][0]).toEqual({ is_locked: true });
    const eqs = client.calls.matches.eq.map((args) => args);
    expect(eqs).toContainEqual(['org_id', 'org-1']);
    expect(eqs).toContainEqual(['date', '2026-04-01']);
    expect(eqs).toContainEqual(['match_no', 1]);
  });

  test('isLocked=false でも boolean として受理される', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { matches: [{ data: null, error: null }] },
    });
    mockApiClient.current = client;
    const res = await PUT(buildRequest({ date: '2026-04-01', matchNo: 2, isLocked: false }));
    expect(res.status).toBe(200);
    expect(client.calls.matches.update[0][0]).toEqual({ is_locked: false });
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await PUT(buildRequest({ date: '2026-04-01', matchNo: 1, isLocked: false }));
    expect(res.status).toBe(500);
  });
});

/**
 * 期待（Issue #308）: 壊れた JSON・オブジェクトでないボディは 400「リクエストの形式が不正です」で，DB に書き込まない．
 * 認証・権限エラー（401・403）はボディの検証より先に返す
 */
describe('PUT /api/matches/lock のボディの形式', () => {
  function send(raw: string) {
    return PUT(makeRequest('http://localhost/api/matches/lock', { method: 'PUT', body: raw }));
  }

  test.each([
    ['壊れた JSON', '{"a":'],
    ['空', ''],
    ['null', 'null'],
    ['配列', JSON.stringify([{ date: '2026-04-01', matchNo: 1, isLocked: true }])],
  ])('ボディが %s なら 400 で書き込まない', async (_label, raw) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;

    const res = await send(raw);

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('リクエストの形式が不正です');
    // 認証（memberships の読み取り）以外のテーブルに触れない
    expect(Object.keys(client.calls)).toEqual(['memberships']);
  });

  test('未認証なら 401，viewer なら 403 を，壊れた JSON でも先に返す', async () => {
    mockApiClient.current = createMockSupabaseClient();
    expect((await send('{"a":')).status).toBe(401);

    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    expect((await send('{"a":')).status).toBe(403);
  });
});

/**
 * 期待: 日付が実在する YYYY-MM-DD でない・試合番号が integer の範囲外なら 400 で，DB に問い合わせない
 * （DB に渡すと型の誤りで 500 になるため）
 */
describe('PUT /api/matches/lock の日付・試合番号の範囲', () => {
  test.each([
    ['日付の形でない文字列', 'abc', 1],
    ['オブジェクトの日付', {}, 1],
    ['数値の日付', 20260401, 1],
    ['実在しない日付', '2026-02-31', 1],
    ['0 年', '0000-01-01', 1],
    ['integer の上限を超える試合番号', '2026-04-01', 2147483648],
  ])('%s なら 400 で書き込まない', async (_label, date, matchNo) => {
    const client = createAuthedMockClient(USER, { tables: { matches: [{ data: null, error: null }] } });
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ date, matchNo, isLocked: true }));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('パラメータが不正です');
    expect(Object.keys(client.calls)).toEqual(['memberships']);
  });

  test('integer の上限の試合番号は受理する', async () => {
    mockApiClient.current = createAuthedMockClient(USER, { tables: { matches: [{ data: null, error: null }] } });
    const res = await PUT(buildRequest({ date: '2026-04-01', matchNo: 2147483647, isLocked: true }));
    expect(res.status).toBe(200);
  });
});
