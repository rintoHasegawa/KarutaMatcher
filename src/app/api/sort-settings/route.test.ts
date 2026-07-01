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

import { GET, PATCH } from './route';

const USER = createAuthUser();

function buildRequest(init?: RequestInit): NextRequest {
  return makeRequest('http://localhost/api/sort-settings', init);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/sort-settings', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await GET();
    expect(res.status).toBe(401);
  });

  test('ソート順設定を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { organizations: [{ data: { sort_order: ['name', 'rank', 'grade'] } }] },
    });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sortOrder: ['name', 'rank', 'grade'] });
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { organizations: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await GET();
    expect(res.status).toBe(500);
  });
});

describe('PATCH /api/sort-settings', () => {
  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ sortOrder: ['name', 'rank', 'grade'] }) }),
    );
    expect(res.status).toBe(403);
  });

  test('ソート順が不正なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ sortOrder: ['name', 'name'] }) }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('ソート順が不正です');
  });

  test('正常時は success を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { organizations: [{ data: null, error: null }] },
    });
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ sortOrder: ['rank', 'name', 'grade'] }) }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });

  test('更新エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { organizations: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ sortOrder: ['rank', 'name', 'grade'] }) }),
    );
    expect(res.status).toBe(500);
  });
});
