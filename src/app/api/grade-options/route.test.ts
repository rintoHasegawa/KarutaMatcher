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

import { GET, POST } from './route';

const USER = createAuthUser();

function buildRequest(init?: RequestInit): NextRequest {
  return makeRequest('http://localhost/api/grade-options', init);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/grade-options', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await GET();
    expect(res.status).toBe(401);
  });

  test('テンプレート未設定なら空配列を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { organizations: [{ data: { grade_template_id: null } }] },
    });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
  });

  test('区分選択肢を返す', async () => {
    const options = [{ id: 'g1', label: 'A級', sort_order: 1 }];
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        organizations: [{ data: { grade_template_id: 't1' } }],
        grade_options: [{ data: options }],
      },
    });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(options);
  });

  test('grade_options 取得エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        organizations: [{ data: { grade_template_id: 't1' } }],
        grade_options: [{ data: null, error: { message: 'fail' } }],
      },
    });
    const res = await GET();
    expect(res.status).toBe(500);
  });
});

describe('POST /api/grade-options', () => {
  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await POST(buildRequest({ method: 'POST', body: JSON.stringify({ label: 'A級' }) }));
    expect(res.status).toBe(403);
  });

  test('区分名が空なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await POST(buildRequest({ method: 'POST', body: JSON.stringify({ label: '' }) }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('区分名は必須です');
  });

  test('テンプレート未設定なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { organizations: [{ data: { grade_template_id: null } }] },
    });
    const res = await POST(buildRequest({ method: 'POST', body: JSON.stringify({ label: 'A級' }) }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('テンプレートが設定されていません');
  });

  test('正常時は 201 で作成された区分を返す', async () => {
    const created = { id: 'g1', label: 'A級', sort_order: 1 };
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        organizations: [{ data: { grade_template_id: 't1' } }],
        grade_options: [
          { data: [{ sort_order: 0 }] }, // 最大 sort_order 取得
          { data: created }, // insert
        ],
      },
    });
    const res = await POST(buildRequest({ method: 'POST', body: JSON.stringify({ label: 'A級' }) }));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual(created);
  });
});
