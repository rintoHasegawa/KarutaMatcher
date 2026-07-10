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

import { GET, PUT, DELETE } from './route';

const USER = createAuthUser();

function buildRequest(url: string): NextRequest {
  return makeRequest(url);
}

function buildBodyRequest(method: 'PUT' | 'DELETE', body: unknown): NextRequest {
  return makeRequest('http://localhost/api/match-rests', {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/match-rests', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await GET(buildRequest('http://localhost/api/match-rests'));
    expect(res.status).toBe(401);
  });

  test('休み履歴を返す', async () => {
    const rests = [{ player_id: 'p1', date: '2026-04-01', match_no: 1 }];
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { match_rests: [{ data: rests }] },
    });
    const res = await GET(buildRequest('http://localhost/api/match-rests'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(rests);
  });

  test('date_from フィルタ付きでも 200', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { match_rests: [{ data: [] }] },
    });
    const res = await GET(buildRequest('http://localhost/api/match-rests?date_from=2026-01-01'));
    expect(res.status).toBe(200);
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { match_rests: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await GET(buildRequest('http://localhost/api/match-rests'));
    expect(res.status).toBe(500);
  });
});

describe('PUT /api/match-rests', () => {
  const validBody = { date: '2026-04-01', matchNo: 1, playerId: 'p1' };

  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await PUT(buildBodyRequest('PUT', validBody));
    expect(res.status).toBe(401);
  });

  test('viewer（書き込み権限なし）は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await PUT(buildBodyRequest('PUT', validBody));
    expect(res.status).toBe(403);
  });

  test('date が空なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildBodyRequest('PUT', { ...validBody, date: '' }));
    expect(res.status).toBe(400);
  });

  test('date が欠落していれば 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildBodyRequest('PUT', { matchNo: 1, playerId: 'p1' }));
    expect(res.status).toBe(400);
  });

  test('matchNo が 0 なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildBodyRequest('PUT', { ...validBody, matchNo: 0 }));
    expect(res.status).toBe(400);
  });

  test('matchNo が負数なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildBodyRequest('PUT', { ...validBody, matchNo: -2 }));
    expect(res.status).toBe(400);
  });

  test('matchNo が非整数なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildBodyRequest('PUT', { ...validBody, matchNo: 1.5 }));
    expect(res.status).toBe(400);
  });

  test('matchNo が欠落していれば 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildBodyRequest('PUT', { date: '2026-04-01', playerId: 'p1' }));
    expect(res.status).toBe(400);
  });

  test('playerId が空なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildBodyRequest('PUT', { ...validBody, playerId: '' }));
    expect(res.status).toBe(400);
  });

  test('playerId が欠落していれば 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildBodyRequest('PUT', { date: '2026-04-01', matchNo: 1 }));
    expect(res.status).toBe(400);
  });

  test('正常時は既存を削除してから新規 insert し success を返す', async () => {
    const client = createAuthedMockClient(USER, {
      // 1 回目の from(match_rests)=delete、2 回目=insert
      tables: { match_rests: [{ data: null, error: null }, { data: null, error: null }] },
    });
    mockApiClient.current = client;
    const res = await PUT(buildBodyRequest('PUT', validBody));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });

    const calls = client.calls.match_rests;
    // 既存削除（delete）と新規登録（insert）の両方が呼ばれる
    expect(calls.delete).toHaveLength(1);
    expect(calls.insert).toHaveLength(1);
    // insert のペイロードに org_id / date / match_no / player_id が含まれる
    const insertPayload = calls.insert[0][0] as Record<string, unknown>;
    expect(insertPayload).toMatchObject({
      org_id: USER.orgId,
      date: '2026-04-01',
      match_no: 1,
      player_id: 'p1',
    });
  });

  test('org スコープ（org_id）で絞り込んで削除する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { match_rests: [{ data: null, error: null }, { data: null, error: null }] },
    });
    mockApiClient.current = client;
    await PUT(buildBodyRequest('PUT', validBody));

    // delete 時の eq に org_id が含まれる（他 org のレコードを消さない）
    const eqArgs = client.calls.match_rests.eq.map((a) => a[0]);
    expect(eqArgs).toContain('org_id');
    expect(eqArgs).toContain('date');
    expect(eqArgs).toContain('match_no');
  });

  test('削除で DB エラーなら 500（insert に進まない）', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { match_rests: [{ data: null, error: { message: 'fail' } }] },
    });
    mockApiClient.current = client;
    const res = await PUT(buildBodyRequest('PUT', validBody));
    expect(res.status).toBe(500);
    expect(client.calls.match_rests.insert).toBeUndefined();
  });

  test('insert で DB エラーなら 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        match_rests: [
          { data: null, error: null },
          { data: null, error: { message: 'fail' } },
        ],
      },
    });
    const res = await PUT(buildBodyRequest('PUT', validBody));
    expect(res.status).toBe(500);
  });
});

describe('DELETE /api/match-rests', () => {
  const validBody = { date: '2026-04-01', matchNo: 1 };

  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await DELETE(buildBodyRequest('DELETE', validBody));
    expect(res.status).toBe(401);
  });

  test('viewer（書き込み権限なし）は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await DELETE(buildBodyRequest('DELETE', validBody));
    expect(res.status).toBe(403);
  });

  test('date が欠落していれば 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await DELETE(buildBodyRequest('DELETE', { matchNo: 1 }));
    expect(res.status).toBe(400);
  });

  test('matchNo が 0 なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await DELETE(buildBodyRequest('DELETE', { ...validBody, matchNo: 0 }));
    expect(res.status).toBe(400);
  });

  test('matchNo が負数なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await DELETE(buildBodyRequest('DELETE', { ...validBody, matchNo: -1 }));
    expect(res.status).toBe(400);
  });

  test('matchNo が非整数なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await DELETE(buildBodyRequest('DELETE', { ...validBody, matchNo: 2.3 }));
    expect(res.status).toBe(400);
  });

  test('matchNo が欠落していれば 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await DELETE(buildBodyRequest('DELETE', { date: '2026-04-01' }));
    expect(res.status).toBe(400);
  });

  test('正常時は該当 (date, matchNo) を削除し success を返す', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { match_rests: [{ data: null, error: null }] },
    });
    mockApiClient.current = client;
    const res = await DELETE(buildBodyRequest('DELETE', validBody));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(client.calls.match_rests.delete).toHaveLength(1);
  });

  test('org スコープ（org_id, date, match_no）で絞り込んで削除する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { match_rests: [{ data: null, error: null }] },
    });
    mockApiClient.current = client;
    await DELETE(buildBodyRequest('DELETE', validBody));

    const eqArgs = client.calls.match_rests.eq.map((a) => a[0]);
    expect(eqArgs).toContain('org_id');
    expect(eqArgs).toContain('date');
    expect(eqArgs).toContain('match_no');
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { match_rests: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await DELETE(buildBodyRequest('DELETE', validBody));
    expect(res.status).toBe(500);
  });
});
