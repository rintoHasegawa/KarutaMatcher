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
  return makeRequest('http://localhost/api/grade-options/reorder', {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('PUT /api/grade-options/reorder', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await PUT(buildRequest({ orderedIds: ['g1'] }));
    expect(res.status).toBe(401);
  });

  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await PUT(buildRequest({ orderedIds: ['g1'] }));
    expect(res.status).toBe(403);
  });

  test('並び順データが空配列なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildRequest({ orderedIds: [] }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('並び順データが不正です');
  });

  test('正常時は success を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { grade_options: [{ data: null, error: null }] },
    });
    const res = await PUT(buildRequest({ orderedIds: ['g1', 'g2', 'g3'] }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });

  test('各 id に配列順の sort_order（1始まり）を割り当てて更新する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { grade_options: [{ data: null, error: null }] },
    });
    mockApiClient.current = client;

    await PUT(buildRequest({ orderedIds: ['gC', 'gA', 'gB'] }));

    const updates = client.calls.grade_options.update ?? [];
    const eqs = client.calls.grade_options.eq ?? [];
    expect(updates.length).toBe(3);
    // i 番目の update は sort_order=i+1、対応する eq('id', orderedIds[i])
    expect(updates.map((u) => (u[0] as { sort_order: number }).sort_order)).toEqual([1, 2, 3]);
    expect(eqs.map((e) => e[1])).toEqual(['gC', 'gA', 'gB']);
  });

  test('更新エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { grade_options: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await PUT(buildRequest({ orderedIds: ['g1', 'g2'] }));
    expect(res.status).toBe(500);
  });
});
