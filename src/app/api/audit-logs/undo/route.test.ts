import { describe, test, expect, vi, beforeEach } from 'vitest';

import {
  createAuthUser,
  createAuthedMockClient,
  createMockSupabaseClient,
} from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));
const mockAdminClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => mockAdminClient.current),
}));

import { POST } from './route';

const USER = createAuthUser();

beforeEach(() => {
  vi.clearAllMocks();
  mockAdminClient.current = createMockSupabaseClient();
});

describe('POST /api/audit-logs/undo', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await POST();
    expect(res.status).toBe(401);
  });

  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await POST();
    expect(res.status).toBe(403);
  });

  test('取り消し可能なログがなければ 404', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { audit_logs: [{ data: null, error: { message: 'not found' } }] },
    });
    const res = await POST();
    expect(res.status).toBe(404);
  });

  test('許可されていないテーブルなら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        audit_logs: [
          {
            data: {
              id: 'log-1',
              action: 'INSERT',
              table_name: 'organizations',
              record_id: 'rec-1',
              old_data: null,
            },
          },
        ],
      },
    });
    const res = await POST();
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('この変更は取り消しできません');
  });

  test('INSERT の取り消しは admin で delete し success を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        audit_logs: [
          {
            data: {
              id: 'log-1',
              action: 'INSERT',
              table_name: 'players',
              record_id: 'rec-1',
              old_data: null,
            },
          },
          { data: null, error: null }, // 使用済みログ削除
        ],
      },
    });
    mockAdminClient.current = createMockSupabaseClient({
      tables: { players: [{ data: null, error: null }] },
    });
    const res = await POST();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });

  test('UPDATE の取り消しでエラーなら 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        audit_logs: [
          {
            data: {
              id: 'log-1',
              action: 'UPDATE',
              table_name: 'players',
              record_id: 'rec-1',
              old_data: { id: 'rec-1', name: '旧名前' },
            },
          },
        ],
      },
    });
    mockAdminClient.current = createMockSupabaseClient({
      tables: { players: [{ data: null, error: { message: 'undo fail' } }] },
    });
    const res = await POST();
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('取り消しに失敗しました');
  });

  test('old_data のない UPDATE は 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        audit_logs: [
          {
            data: {
              id: 'log-1',
              action: 'UPDATE',
              table_name: 'players',
              record_id: 'rec-1',
              old_data: null,
            },
          },
        ],
      },
    });
    const res = await POST();
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('この変更は取り消しできません');
  });
});
