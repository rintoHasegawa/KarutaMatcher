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
  return makeRequest('http://localhost/api/matches/shift', {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('PUT /api/matches/shift', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await PUT(buildRequest({ date: '2026-04-01' }));
    expect(res.status).toBe(401);
  });

  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await PUT(buildRequest({ date: '2026-04-01' }));
    expect(res.status).toBe(403);
  });

  test('日付がなければ 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildRequest({}));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('日付は必須です');
  });

  test('対象行がなければ success を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: [] }] },
    });
    const res = await PUT(buildRequest({ date: '2026-04-01' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });

  test('取得エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: null, error: { message: 'fetch fail' } }] },
    });
    const res = await PUT(buildRequest({ date: '2026-04-01' }));
    expect(res.status).toBe(500);
  });

  test('既に連番なら更新せず success を返す', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        matches: [{ data: [{ id: 'm1', match_no: 1 }, { id: 'm2', match_no: 2 }] }],
        match_rests: [{ data: [] }],
      },
    });
    mockApiClient.current = client;
    const res = await PUT(buildRequest({ date: '2026-04-01' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    // 連番なので matches への update は発生しない
    expect(client.calls.matches.update).toBeUndefined();
  });

  test('歯抜けの試合番号を連番に詰める（[1,3] → 3 を 2 に更新）', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        matches: [
          { data: [{ id: 'm1', match_no: 1 }, { id: 'm3', match_no: 3 }] }, // 取得
          { data: null, error: null }, // matches update（3→2）
        ],
        match_rests: [
          { data: null, error: null }, // match_rests 連動 update
          { data: [] }, // orphan 検索
        ],
      },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ date: '2026-04-01' }));
    expect(res.status).toBe(200);

    const updates = client.calls.matches.update ?? [];
    // 1 はそのまま、3 だけが 2 に更新される（1 回のみ）
    expect(updates.length).toBe(1);
    expect((updates[0][0] as { match_no: number }).match_no).toBe(2);
  });

  test('matches に存在しない休みレコードは孤児として削除する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        matches: [{ data: [{ id: 'm1', match_no: 1 }] }],
        match_rests: [
          // 試合番号 1 は有効、5 は孤児
          { data: [{ id: 'r1', match_no: 1 }, { id: 'r5', match_no: 5 }] },
          { data: null, error: null }, // delete
        ],
      },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ date: '2026-04-01' }));
    expect(res.status).toBe(200);

    expect(client.calls.match_rests.delete).toEqual([[]]);
    // delete().in('id', [...]) に孤児 id のみが渡る
    const inArgs = client.calls.match_rests.in[0];
    expect(inArgs[0]).toBe('id');
    expect(inArgs[1]).toEqual(['r5']);
  });

  test('match_rests 連動更新エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        matches: [
          { data: [{ id: 'm1', match_no: 2 }] }, // 2 を 1 に詰める
          { data: null, error: null }, // matches update（成功）
        ],
        match_rests: [
          { data: null, error: { message: 'rest update fail' } }, // 連動 update（失敗）
        ],
      },
    });
    const res = await PUT(buildRequest({ date: '2026-04-01' }));
    expect(res.status).toBe(500);
  });

  test('match update エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        matches: [
          { data: [{ id: 'm1', match_no: 2 }] }, // 2 を 1 に詰める必要あり
          { data: null, error: { message: 'update fail' } },
        ],
      },
    });
    const res = await PUT(buildRequest({ date: '2026-04-01' }));
    expect(res.status).toBe(500);
  });
});

/**
 * 期待（入力検証）: 壊れた JSON・オブジェクトでないボディは 400「リクエストの形式が不正です」．
 * 日付が未指定・文字列でなければ 400「日付は必須です」，形式違い・実在しない日付は 400「日付の形式が不正です」．
 * いずれも DB に問い合わせず，書き込みもしない
 */
describe('PUT /api/matches/shift の入力検証', () => {
  function rawRequest(raw: string): NextRequest {
    return makeRequest('http://localhost/api/matches/shift', { method: 'PUT', body: raw });
  }

  /** 認証（memberships）以外のテーブルに触れていない */
  function expectNoDbAccess(client: ReturnType<typeof createAuthedMockClient>) {
    expect(Object.keys(client.calls).filter((t) => t !== 'memberships')).toEqual([]);
  }

  test.each([
    ['壊れた JSON', '{"date":'],
    ['null', 'null'],
    ['配列', '["2026-04-01"]'],
    ['数値', '1'],
  ])('ボディが %s なら 400 で書き込まない', async (_label, raw) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await PUT(rawRequest(raw));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('リクエストの形式が不正です');
    expectNoDbAccess(client);
  });

  test.each([
    ['スラッシュ区切り', '2026/04/01'],
    ['存在しない日付', '2026-02-31'],
    ['ゼロ埋めなし', '2026-4-1'],
  ])('日付が %s なら 400「日付の形式が不正です」で書き込まない', async (_label, date) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await PUT(buildRequest({ date }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('日付の形式が不正です');
    expectNoDbAccess(client);
  });

  test('日付が数値なら 400「日付は必須です」で書き込まない', async () => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await PUT(buildRequest({ date: 20260401 }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('日付は必須です');
    expectNoDbAccess(client);
  });

  test('日付が未指定でも DB に触れない', async () => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await PUT(buildRequest({}));
    expect(res.status).toBe(400);
    expectNoDbAccess(client);
  });
});
