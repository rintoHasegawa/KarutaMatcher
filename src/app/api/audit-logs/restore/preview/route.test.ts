// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { AUDIT_MESSAGES } from '@/constants/audit';
import { makeRequest } from '@/test-utils/request';
import {
  createAuthUser,
  createAuthedMockClient,
  createMockSupabaseClient,
  type MockSupabaseClient,
} from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({ auth: { admin: { getUserById: vi.fn() } } })),
}));

import { POST } from './route';

const OP = 'aaaaaaaa-0000-4000-8000-000000000001';
const P1 = '11111111-1111-4111-8111-111111111111';
const MASTER = createAuthUser({ role: 'master' });

type RpcClient = MockSupabaseClient & { rpc: ReturnType<typeof vi.fn> };

function client(role: string, result: { data?: unknown; error?: unknown } = {}): RpcClient {
  const c = createAuthedMockClient({ ...MASTER, role }) as RpcClient;
  c.rpc = vi.fn().mockResolvedValue({ data: result.data ?? null, error: result.error ?? null });
  mockApiClient.current = c;
  return c;
}

function req(body: unknown): NextRequest {
  return makeRequest('http://localhost/api/audit-logs/restore/preview', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/audit-logs/restore/preview', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    expect((await POST(req({ mode: 'operation', operationId: OP }))).status).toBe(401);
  });

  test.each(['editor', 'viewer'])('%s は 403', async (role) => {
    const c = client(role);
    expect((await POST(req({ mode: 'operation', operationId: OP }))).status).toBe(403);
    expect(c.rpc).not.toHaveBeenCalled();
  });

  test('dry run で DB 関数を呼び，maxSeq・行・名前を返す', async () => {
    const c = client('admin', {
      data: {
        max_seq: 77,
        applied_count: 0,
        items: [
          {
            table_name: 'players',
            record_id: P1,
            kind: 'update',
            status: 'ok',
            reason: null,
            current: { id: P1, name: '山田', rank: 'A' },
            target: { id: P1, name: '山田', rank: 'B' },
          },
        ],
      },
    });

    const res = await POST(req({ mode: 'operation', operationId: OP }));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.maxSeq).toBe(77);
    expect(body.items).toEqual([
      expect.objectContaining({ tableName: 'players', recordId: P1, kind: 'update', status: 'ok' }),
    ]);
    expect(body.names.players[P1]).toBe('山田');
    expect(c.rpc).toHaveBeenCalledWith('restore_audit_changes', {
      p_org_id: MASTER.orgId,
      p_mode: 'operation',
      p_operation_id: OP,
      p_operation_user_id: null,
      p_dry_run: true,
      p_force: false,
    });
  });

  test('force: true を渡す', async () => {
    const c = client('master', { data: { max_seq: 1, items: [] } });
    await POST(req({ mode: 'since', since: '2026-12-16T00:00:00Z', force: true }));
    expect(c.rpc).toHaveBeenCalledWith(
      'restore_audit_changes',
      expect.objectContaining({ p_mode: 'since', p_dry_run: true, p_force: true }),
    );
  });

  test.each([
    ['本文が JSON でない', 'xx'],
    ['mode が不正', { mode: 'everything' }],
    ['since が日時でない', { mode: 'since', since: 'abc' }],
  ])('不正な指定は 400（%s）', async (_label, body) => {
    const c = client('master');
    const res = await POST(req(body));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: AUDIT_MESSAGES.invalidRequest });
    expect(c.rpc).not.toHaveBeenCalled();
  });

  test.each([
    ['restore_too_old', 400],
    ['restore_too_large', 400],
    ['restore_forbidden', 403],
  ])('DB 関数の %s は %i', async (message, status) => {
    client('master', { error: { message } });
    expect((await POST(req({ mode: 'operation', operationId: OP }))).status).toBe(status);
  });
});
