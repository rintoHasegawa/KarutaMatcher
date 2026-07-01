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

import { PATCH, DELETE } from './route';

const USER = createAuthUser();

function buildRequest(init?: RequestInit): NextRequest {
  return makeRequest('http://localhost/api/grade-options/g1', init);
}

function makeParams(id = 'g1') {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('PATCH /api/grade-options/[id]', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await PATCH(buildRequest({ method: 'PATCH', body: '{}' }), makeParams());
    expect(res.status).toBe(401);
  });

  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ label: 'B級' }) }),
      makeParams(),
    );
    expect(res.status).toBe(403);
  });

  test('区分名が空なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ label: '  ' }) }),
      makeParams(),
    );
    expect(res.status).toBe(400);
  });

  test('正常時は更新結果を返す', async () => {
    const updated = { id: 'g1', label: 'B級' };
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { grade_options: [{ data: updated }] },
    });
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ label: 'B級' }) }),
      makeParams(),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(updated);
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { grade_options: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ label: 'B級' }) }),
      makeParams(),
    );
    expect(res.status).toBe(500);
  });
});

describe('DELETE /api/grade-options/[id]', () => {
  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(403);
  });

  test('正常時は success を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { grade_options: [{ data: null, error: null }] },
    });
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { grade_options: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(500);
  });
});
