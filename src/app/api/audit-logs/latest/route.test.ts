// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { AUDIT_LATEST_CHUNK_SIZE, AUDIT_LATEST_MAX_IDS } from '@/constants/audit';
import { makeRequest } from '@/test-utils/request';
import { createAuthUser, createAuthedMockClient, createMockSupabaseClient } from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({
    auth: {
      admin: {
        getUserById: vi.fn(async (id: string) => ({
          data: { user: { email: 'x@example.com', user_metadata: { full_name: `name-${id.slice(0, 4)}` } } },
          error: null,
        })),
      },
    },
  })),
}));

import { POST } from './route';

const VIEWER = createAuthUser({ role: 'viewer' });
const U1 = 'bbbbbbbb-1111-4111-8111-111111111111';
const U2 = 'cccccccc-2222-4222-8222-222222222222';

function uuid(i: number): string {
  return `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`;
}

function req(body: unknown): NextRequest {
  return makeRequest('http://localhost/api/audit-logs/latest', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/audit-logs/latest', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    expect((await POST(req({ table: 'players', ids: [] }))).status).toBe(401);
  });

  test.each([
    ['本文が JSON でない', 'not json'],
    ['table が選手・対戦以外', { table: 'grade_options', ids: [uuid(1)] }],
    ['ids が配列でない', { table: 'players', ids: uuid(1) }],
    ['ids に UUID でない値', { table: 'players', ids: [uuid(1), 'abc'] }],
    [`ids が ${AUDIT_LATEST_MAX_IDS} 件を超える`, { table: 'players', ids: Array.from({ length: AUDIT_LATEST_MAX_IDS + 1 }, (_, i) => uuid(i)) }],
  ])('不正な指定は 400（%s）', async (_label, body) => {
    const client = createAuthedMockClient(VIEWER);
    mockApiClient.current = client;
    expect((await POST(req(body))).status).toBe(400);
    expect(client.calls.audit_logs).toBeUndefined();
  });

  test(`${AUDIT_LATEST_MAX_IDS} 件ちょうどは受け付け，${AUDIT_LATEST_CHUNK_SIZE} 件ずつに分けて問い合わせる`, async () => {
    const client = createAuthedMockClient(VIEWER, { tables: { audit_logs: [{ data: [] }] } });
    mockApiClient.current = client;
    const ids = Array.from({ length: AUDIT_LATEST_MAX_IDS }, (_, i) => uuid(i));

    const res = await POST(req({ table: 'matches', ids }));

    expect(res.status).toBe(200);
    const inCalls = client.calls.audit_logs.in as [string, string[]][];
    expect(inCalls).toHaveLength(Math.ceil(AUDIT_LATEST_MAX_IDS / AUDIT_LATEST_CHUNK_SIZE));
    expect(inCalls.every(([col, chunk]) => col === 'record_id' && chunk.length <= AUDIT_LATEST_CHUNK_SIZE)).toBe(true);
    expect(new Set(inCalls.flatMap(([, chunk]) => chunk)).size).toBe(AUDIT_LATEST_MAX_IDS);
    expect(client.calls.audit_logs.eq).toContainEqual(['org_id', VIEWER.orgId]);
    expect(client.calls.audit_logs.eq).toContainEqual(['table_name', 'matches']);
  });

  test('重複した ID は 1 回だけ問い合わせる', async () => {
    const client = createAuthedMockClient(VIEWER, { tables: { audit_logs: [{ data: [] }] } });
    mockApiClient.current = client;
    await POST(req({ table: 'players', ids: [uuid(1), uuid(1), uuid(2)] }));
    const inCalls = client.calls.audit_logs.in as [string, string[]][];
    expect(inCalls).toEqual([['record_id', [uuid(1), uuid(2)]]]);
  });

  test('行ごとに最新（seq の大きい順で最初）の変更を返し，履歴の無い行は含めない', async () => {
    const client = createAuthedMockClient(VIEWER, {
      rpcs: { list_member_player_names: { data: [{ user_id: U1, player_name: '山田' }, { user_id: U2, player_name: '佐藤' }] } },
      tables: {
        audit_logs: [
          {
            data: [
              { record_id: uuid(1), user_id: U2, actor_type: 'user', created_at: '2026-12-16T05:00:00Z', seq: 30 },
              { record_id: uuid(2), user_id: null, actor_type: 'system', created_at: '2026-12-15T05:00:00Z', seq: 20 },
              { record_id: uuid(1), user_id: U1, actor_type: 'user', created_at: '2026-12-14T05:00:00Z', seq: 10 },
            ],
          },
        ],
      },
    });
    mockApiClient.current = client;

    const body = await (await POST(req({ table: 'players', ids: [uuid(1), uuid(2), uuid(3)] }))).json();

    expect(body.latest).toEqual({
      [uuid(1)]: { userId: U2, actorType: 'user', createdAt: '2026-12-16T05:00:00Z' },
      [uuid(2)]: { userId: null, actorType: 'system', createdAt: '2026-12-15T05:00:00Z' },
    });
    expect(body.users).toEqual({ [U2]: '佐藤' });
    // U1 は最新の変更の操作者ではないので含めない（上の toEqual）
    expect(client.rpc).toHaveBeenCalledWith('list_member_player_names', { p_org_id: VIEWER.orgId });
  });

  test('操作者の選手が未設定なら，Google の氏名でなくメールアドレスの @ より前を返す', async () => {
    mockApiClient.current = createAuthedMockClient(VIEWER, {
      rpcs: { list_member_player_names: { data: [{ user_id: U1, player_name: null }] } },
      tables: {
        audit_logs: [
          { data: [{ record_id: uuid(1), user_id: U1, actor_type: 'user', created_at: '2026-12-16T05:00:00Z', seq: 1 }] },
        ],
      },
    });
    const body = await (await POST(req({ table: 'players', ids: [uuid(1)] }))).json();
    expect(body.users).toEqual({ [U1]: 'x' });
  });

  test('DB エラーは 500', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockApiClient.current = createAuthedMockClient(VIEWER, {
      tables: { audit_logs: [{ data: null, error: { message: 'boom' } }] },
    });
    expect((await POST(req({ table: 'players', ids: [uuid(1)] }))).status).toBe(500);
    spy.mockRestore();
  });
});
