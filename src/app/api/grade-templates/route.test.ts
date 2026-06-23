import { describe, test, expect, vi, beforeEach } from 'vitest';

import {
  createAuthUser,
  createAuthedMockClient,
  createMockSupabaseClient,
} from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));

import { GET, DELETE } from './route';

const USER = createAuthUser();

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/grade-templates', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await GET();
    expect(res.status).toBe(401);
  });

  test('テンプレート未設定なら null を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { organizations: [{ data: { grade_template_id: null } }] },
    });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toBeNull();
  });

  test('テンプレート情報を返す', async () => {
    const template = { id: 't1', name: '標準' };
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        organizations: [{ data: { grade_template_id: 't1' } }],
        grade_templates: [{ data: template }],
      },
    });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(template);
  });

  test('organizations 取得エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { organizations: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await GET();
    expect(res.status).toBe(500);
  });
});

describe('DELETE /api/grade-templates', () => {
  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await DELETE();
    expect(res.status).toBe(403);
  });

  test('正常時は success を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        organizations: [
          { data: { grade_template_id: 't1' } }, // select
          { data: null, error: null }, // update（参照外し）
        ],
        grade_templates: [{ data: null, error: null }], // delete
      },
    });
    const res = await DELETE();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });

  test('参照外し更新エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        organizations: [
          { data: { grade_template_id: 't1' } },
          { data: null, error: { message: 'update fail' } },
        ],
      },
    });
    const res = await DELETE();
    expect(res.status).toBe(500);
  });
});
