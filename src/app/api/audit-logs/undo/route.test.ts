import { describe, test, expect, vi, beforeEach } from 'vitest';

import {
  createAuthUser,
  createAuthedMockClient,
  createMockSupabaseClient,
  type MockSupabaseClient,
} from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({
  current: null as unknown as MockSupabaseClient,
}));
const mockAdminClient = vi.hoisted(() => ({
  current: null as unknown as MockSupabaseClient,
}));

vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => mockAdminClient.current),
}));

import { POST } from './route';

const USER = createAuthUser();

/** audit_logs から読み出される 1 件のログ（既定は players の rec-1 を対象にする） */
function auditLog(overrides: Record<string, unknown>) {
  return {
    id: 'log-1',
    table_name: 'players',
    record_id: 'rec-1',
    old_data: null,
    ...overrides,
  };
}

/** 対象行の org 検証（admin での select）が「自分の org の行」を返す結果 */
const OWNED_TARGET = { data: { org_id: USER.orgId } };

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
      tables: { audit_logs: [{ data: auditLog({ action: 'INSERT' }) }] },
    });
    mockAdminClient.current = createMockSupabaseClient({
      tables: {
        // 1 回目: 対象行の org 検証、2 回目: 実際の delete
        players: [OWNED_TARGET, { data: null, error: null }],
        audit_logs: [{ data: [{ id: 'log-1' }], error: null }],
      },
    });
    const res = await POST();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });

    // 多層防御として delete にも org_id 条件が付いていること
    const eqArgs = mockAdminClient.current.calls.players.eq;
    expect(eqArgs).toContainEqual(['org_id', USER.orgId]);
  });

  test('UPDATE の取り消しでエラーなら 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        audit_logs: [
          { data: auditLog({ action: 'UPDATE', old_data: { id: 'rec-1', name: '旧名前' } }) },
        ],
      },
    });
    mockAdminClient.current = createMockSupabaseClient({
      tables: { players: [OWNED_TARGET, { data: null, error: { message: 'undo fail' } }] },
    });
    const res = await POST();
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('取り消しに失敗しました');
  });

  test('対象行が他 org のものなら Undo せず 404', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        audit_logs: [
          { data: auditLog({ action: 'UPDATE', old_data: { name: 'HACKED' } }) },
        ],
      },
    });
    mockAdminClient.current = createMockSupabaseClient({
      tables: { players: [{ data: { org_id: 'org-other' } }] },
    });
    const res = await POST();
    expect(res.status).toBe(404);
    // 書き換え系のメソッドが一切呼ばれていないこと
    expect(mockAdminClient.current.calls.players.update).toBeUndefined();
    expect(mockAdminClient.current.calls.players.delete).toBeUndefined();
  });

  test('対象行が存在しない UPDATE は 404', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        audit_logs: [{ data: auditLog({ action: 'UPDATE', old_data: { name: '旧名前' } }) }],
      },
    });
    mockAdminClient.current = createMockSupabaseClient({
      tables: { players: [{ data: null, error: null }] },
    });
    const res = await POST();
    expect(res.status).toBe(404);
    expect(mockAdminClient.current.calls.players.update).toBeUndefined();
  });

  test('old_data が他 org の org_id を持つ場合は 403', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        audit_logs: [
          {
            data: auditLog({
              action: 'UPDATE',
              old_data: { name: '旧名前', org_id: 'org-other' },
            }),
          },
        ],
      },
    });
    mockAdminClient.current = createMockSupabaseClient({
      tables: { players: [OWNED_TARGET, { data: null, error: null }] },
    });
    const res = await POST();
    expect(res.status).toBe(403);
    expect(mockAdminClient.current.calls.players?.update).toBeUndefined();
  });

  test('DELETE の取り消しは復元先の org_id を自分の org に固定する', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        audit_logs: [
          { data: auditLog({ action: 'DELETE', old_data: { id: 'rec-1', name: '復活選手' } }) },
        ],
      },
    });
    mockAdminClient.current = createMockSupabaseClient({
      tables: {
        players: [{ data: null, error: null }],
        audit_logs: [{ data: [{ id: 'log-1' }], error: null }],
      },
    });
    const res = await POST();
    expect(res.status).toBe(200);
    expect(mockAdminClient.current.calls.players.insert[0][0]).toEqual({
      id: 'rec-1',
      name: '復活選手',
      org_id: USER.orgId,
    });
  });

  test('old_data がオブジェクトでない UPDATE は 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { audit_logs: [{ data: auditLog({ action: 'UPDATE', old_data: 'not-json' }) }] },
    });
    const res = await POST();
    expect(res.status).toBe(400);
  });

  test('使用済みログは service role で削除する', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { audit_logs: [{ data: auditLog({ action: 'INSERT' }) }] },
    });
    mockAdminClient.current = createMockSupabaseClient({
      tables: {
        players: [OWNED_TARGET, { data: null, error: null }],
        audit_logs: [{ data: [{ id: 'log-1' }], error: null }],
      },
    });
    await POST();

    // RLS 適用クライアントには audit_logs の DELETE ポリシーが無く握り潰されるため、
    // 削除は必ず admin 側で行われる必要がある
    expect(mockApiClient.current.calls.audit_logs.delete).toBeUndefined();
    expect(mockAdminClient.current.calls.audit_logs.delete).toHaveLength(1);
    expect(mockAdminClient.current.calls.audit_logs.eq).toContainEqual(['id', 'log-1']);
    expect(mockAdminClient.current.calls.audit_logs.eq).toContainEqual(['org_id', USER.orgId]);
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
