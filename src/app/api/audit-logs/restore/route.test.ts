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

import { POST } from './route';

const OP = 'aaaaaaaa-0000-4000-8000-000000000001';
const U1 = 'bbbbbbbb-1111-4111-8111-111111111111';
const MASTER = createAuthUser({ role: 'master' });

type RpcClient = MockSupabaseClient & { rpc: ReturnType<typeof vi.fn> };

function client(role: string, result: { data?: unknown; error?: unknown } = {}): RpcClient {
  const c = createAuthedMockClient({ ...MASTER, role }) as RpcClient;
  c.rpc = vi.fn().mockResolvedValue({ data: result.data ?? null, error: result.error ?? null });
  mockApiClient.current = c;
  return c;
}

function req(body: unknown): NextRequest {
  return makeRequest('http://localhost/api/audit-logs/restore', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const VALID = { mode: 'operation', operationId: OP, userId: U1, expectedMaxSeq: 42 };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/audit-logs/restore', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    expect((await POST(req(VALID))).status).toBe(401);
  });

  test.each(['editor', 'viewer'])('%s は 403（DB 関数を呼ばない）', async (role) => {
    const c = client(role);
    expect((await POST(req(VALID))).status).toBe(403);
    expect(c.rpc).not.toHaveBeenCalled();
  });

  test.each(['master', 'admin'])('%s は実行でき，戻した件数を返す', async (role) => {
    const c = client(role, { data: { max_seq: 50, applied_count: 3, items: [] } });

    const res = await POST(req(VALID));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ appliedCount: 3 });
    expect(c.rpc).toHaveBeenCalledWith('restore_audit_changes', {
      p_org_id: MASTER.orgId,
      p_mode: 'operation',
      p_operation_id: OP,
      p_operation_user_id: U1,
      p_dry_run: false,
      p_expected_max_seq: 42,
      p_force: false,
    });
  });

  test('日時指定の復元・force を渡す', async () => {
    const c = client('master', { data: { applied_count: 0 } });
    await POST(req({ mode: 'since', since: '2026-12-16T09:00:00+09:00', expectedMaxSeq: 0, force: true }));
    expect(c.rpc).toHaveBeenCalledWith(
      'restore_audit_changes',
      expect.objectContaining({
        p_mode: 'since',
        p_since: '2026-12-16T00:00:00.000Z',
        p_expected_max_seq: 0,
        p_force: true,
      }),
    );
  });

  test('force は true のときだけ上書きする（"true" 等の値は false 扱い）', async () => {
    const c = client('master', { data: { applied_count: 0 } });
    await POST(req({ ...VALID, force: 'true' }));
    expect(c.rpc).toHaveBeenCalledWith('restore_audit_changes', expect.objectContaining({ p_force: false }));
  });

  test.each([
    ['本文が JSON でない', 'xx'],
    ['expectedMaxSeq が無い', { mode: 'operation', operationId: OP }],
    ['expectedMaxSeq が文字列', { ...VALID, expectedMaxSeq: '42' }],
    ['expectedMaxSeq が小数', { ...VALID, expectedMaxSeq: 1.5 }],
    ['expectedMaxSeq が負', { ...VALID, expectedMaxSeq: -1 }],
    ['復元の指定が不正', { mode: 'operation', operationId: 'x', expectedMaxSeq: 1 }],
  ])('不正な指定は 400（%s）', async (_label, body) => {
    const c = client('master');
    const res = await POST(req(body));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: AUDIT_MESSAGES.invalidRequest });
    expect(c.rpc).not.toHaveBeenCalled();
  });

  test.each([
    ['restore_stale', 409, AUDIT_MESSAGES.restoreStale],
    ['restore_failed', 409, AUDIT_MESSAGES.restoreRowsFailed],
    ['restore_forbidden', 403, '権限がありません'],
    ['restore_too_old', 400, AUDIT_MESSAGES.restoreTooOld],
    ['restore_too_large', 400, AUDIT_MESSAGES.restoreTooLarge],
    ['restore_invalid_argument', 400, AUDIT_MESSAGES.invalidRequest],
  ])('DB 関数の %s は %i', async (message, status, text) => {
    client('master', { error: { message } });
    const res = await POST(req(VALID));
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error: text });
  });

  test('それ以外の DB エラーは 500', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    client('master', { error: { message: 'deadlock detected' } });
    expect((await POST(req(VALID))).status).toBe(500);
    spy.mockRestore();
  });
});
