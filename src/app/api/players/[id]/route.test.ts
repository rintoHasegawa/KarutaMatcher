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

import { GET, PATCH, DELETE } from './route';

const USER = createAuthUser();

function buildRequest(init?: RequestInit): NextRequest {
  return makeRequest('http://localhost/api/players/p1', init);
}

function makeParams(id = 'p1') {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/players/[id]', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await GET(buildRequest(), makeParams());
    expect(res.status).toBe(401);
  });

  test('選手が見つかれば 200', async () => {
    const player = { id: 'p1', name: '山田' };
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: player }] },
    });
    const res = await GET(buildRequest(), makeParams());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(player);
  });

  test('選手が見つからなければ 404', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: null, error: { message: 'not found' } }] },
    });
    const res = await GET(buildRequest(), makeParams());
    expect(res.status).toBe(404);
  });
});

describe('PATCH /api/players/[id]', () => {
  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ name: '新名前' }) }),
      makeParams(),
    );
    expect(res.status).toBe(403);
  });

  test('名前が空文字なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ name: '   ' }) }),
      makeParams(),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('名前は必須です');
  });

  test('正常時は更新結果を返す', async () => {
    const updated = { id: 'p1', name: '新名前' };
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: updated }] },
    });
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ name: '新名前' }) }),
      makeParams(),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(updated);
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ name: '新名前' }) }),
      makeParams(),
    );
    expect(res.status).toBe(500);
  });
});

describe('DELETE /api/players/[id]', () => {
  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(403);
  });

  test('正常時は success を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: null, error: null }] },
    });
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(500);
  });
});
