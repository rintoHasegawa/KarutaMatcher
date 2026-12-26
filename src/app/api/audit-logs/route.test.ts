// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { AUDIT_PAGE_SIZE, AUDIT_RETENTION_DAYS } from '@/constants/audit';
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
  createAdminClient: vi.fn(() => ({
    auth: {
      admin: {
        getUserById: vi.fn(async (id: string) => ({
          data: { user: { email: `${id}@example.com`, user_metadata: {} } },
          error: null,
        })),
      },
    },
  })),
}));

import { GET } from './route';

const VIEWER = createAuthUser({ role: 'viewer' });
const U1 = 'bbbbbbbb-1111-4111-8111-111111111111';
const REC = '11111111-1111-4111-8111-111111111111';

type RpcClient = MockSupabaseClient & { rpc: ReturnType<typeof vi.fn> };

function withRpc(client: MockSupabaseClient, data: unknown, error: unknown = null): RpcClient {
  const c = client as RpcClient;
  // 一覧（list_audit_operations）以外の DB 関数（名前を引く list_member_player_names）は元のモックに任せる
  const otherRpc = client.rpc as (name: string) => unknown;
  c.rpc = vi.fn(async (name: string) => (name === 'list_audit_operations' ? { data, error } : otherRpc(name)));
  return c;
}

function rpcOp(lastSeq: number) {
  return {
    operation_id: `aaaaaaaa-0000-4000-8000-${String(lastSeq).padStart(12, '0')}`,
    user_id: U1,
    actor_type: 'user',
    first_seq: lastSeq,
    last_seq: lastSeq,
    started_at: '2026-12-16T05:00:00Z',
    change_count: 1,
    tables: ['matches'],
    restore_of: null,
    changes: [
      {
        seq: lastSeq,
        action: 'INSERT',
        table_name: 'matches',
        record_id: REC,
        old_data: null,
        new_data: { id: REC },
        created_at: '2026-12-16T05:00:00Z',
      },
    ],
  };
}

/** 閲覧者のクライアント．linked は操作者の名前を引く DB 関数の行 */
function viewerClient(...linked: unknown[]) {
  return createAuthedMockClient(VIEWER, { rpcs: { list_member_player_names: { data: linked } } });
}

function req(query = ''): NextRequest {
  return makeRequest(`http://localhost/api/audit-logs${query}`);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/audit-logs', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = withRpc(createMockSupabaseClient(), []);
    const res = await GET(req());
    expect(res.status).toBe(401);
  });

  test('viewer も閲覧できる．操作を整形し，操作者名を解決して返す', async () => {
    const client = withRpc(viewerClient({ user_id: U1, player_name: '山田' }), [rpcOp(5)]);
    mockApiClient.current = client;

    const res = await GET(req());

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.operations).toHaveLength(1);
    expect(body.operations[0]).toMatchObject({
      userId: U1,
      lastSeq: 5,
      changeCount: 1,
      changes: [{ seq: 5, action: 'INSERT', tableName: 'matches', recordId: REC }],
    });
    expect(body.names.users).toEqual({ [U1]: '山田' });
    expect(body.nextCursor).toBeNull();
    expect(client.rpc).toHaveBeenCalledWith(
      'list_audit_operations',
      expect.objectContaining({ p_org_id: VIEWER.orgId, p_limit: AUDIT_PAGE_SIZE + 1 }),
    );
  });

  test('操作者の選手が未設定なら，メールアドレスの @ より前だけを返す（メール全体は応答に含めない）', async () => {
    mockApiClient.current = withRpc(viewerClient({ user_id: U1, player_name: null }), [rpcOp(5)]);
    const text = await (await GET(req())).text();
    expect(JSON.parse(text).names.users).toEqual({ [U1]: U1 });
    expect(text).not.toContain('@example.com');
  });

  test('1 件多く返ってきたら次のページがあり，nextCursor はページ末尾の seq', async () => {
    const rows = Array.from({ length: AUDIT_PAGE_SIZE + 1 }, (_, i) => rpcOp(100 - i));
    mockApiClient.current = withRpc(viewerClient(), rows);

    const body = await (await GET(req())).json();

    expect(body.operations).toHaveLength(AUDIT_PAGE_SIZE);
    expect(body.nextCursor).toBe(100 - (AUDIT_PAGE_SIZE - 1));
  });

  test('絞り込みを RPC に渡す（日時は ISO に正規化）', async () => {
    const client = withRpc(createAuthedMockClient(VIEWER), []);
    mockApiClient.current = client;

    await GET(req(`?before=50&from=2026-12-01T00:00:00%2B09:00&user=${U1}&table=players`));

    expect(client.rpc).toHaveBeenCalledWith(
      'list_audit_operations',
      expect.objectContaining({
        p_before_seq: 50,
        p_from: '2026-11-30T15:00:00.000Z',
        p_user_id: U1,
        p_table: 'players',
      }),
    );
  });

  test.each([
    ['before が数字でない', '?before=abc'],
    ['before が安全な整数を超える', '?before=9007199254740992'],
    ['before の桁が多すぎる', `?before=1${'0'.repeat(30)}`],
    ['from が日時でない', '?from=yesterday'],
    ['from が 0 年', '?from=0000-01-01'],
    ['from が 10000 年以降', '?from=%2B275760-09-13'],
    ['to が 0 年', '?to=0000-01-01'],
    ['to が 10000 年以降', '?to=%2B010000-01-01T00:00:00Z'],
    ['to が紀元前', '?to=-000001-01-01T00:00:00Z'],
    ['to が日時でない', '?to=xx'],
    ['user が UUID でない', '?user=someone'],
    ['table が記録対象外', '?table=invitations'],
    ['record が UUID でない', '?table=players&record=abc'],
    ['record に table が無い', `?record=${REC}`],
  ])('不正な絞り込みは 400（%s）', async (_label, query) => {
    const client = withRpc(createAuthedMockClient(VIEWER), []);
    mockApiClient.current = client;
    const res = await GET(req(query));
    expect(res.status).toBe(400);
    expect(client.rpc).not.toHaveBeenCalled();
  });

  test('table と record を指定するとその行だけの履歴を返す（この会に限る・ページングなし）', async () => {
    const client = withRpc(
      createAuthedMockClient(VIEWER, {
        tables: {
          audit_logs: [
            {
              data: [
                {
                  seq: 9,
                  action: 'UPDATE',
                  table_name: 'players',
                  record_id: REC,
                  old_data: { id: REC, name: '山田', rank: 'B' },
                  new_data: { id: REC, name: '山田', rank: 'A' },
                  created_at: '2026-12-16T05:00:00Z',
                  operation_id: 'aaaaaaaa-0000-4000-8000-000000000009',
                  user_id: U1,
                  actor_type: 'user',
                  restore_of: null,
                },
              ],
            },
          ],
        },
      }),
      [],
    );
    mockApiClient.current = client;

    const res = await GET(req(`?table=players&record=${REC}`));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.operations).toHaveLength(1);
    expect(body.nextCursor).toBeNull();
    expect(client.rpc).not.toHaveBeenCalledWith('list_audit_operations', expect.anything());
    const eqs = client.calls.audit_logs.eq;
    expect(eqs).toContainEqual(['org_id', VIEWER.orgId]);
    expect(eqs).toContainEqual(['table_name', 'players']);
    expect(eqs).toContainEqual(['record_id', REC]);
  });

  test('RPC のエラーは 500（DB のエラー文を返さない）', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockApiClient.current = withRpc(createAuthedMockClient(VIEWER), null, { message: 'permission denied for x' });
    const res = await GET(req());
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('permission denied');
    spy.mockRestore();
  });

  test('restorableSince は保存期間（1 年）前の日時', async () => {
    mockApiClient.current = withRpc(createAuthedMockClient(VIEWER), []);
    const body = await (await GET(req())).json();
    const expected = Date.now() - AUDIT_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    expect(Math.abs(Date.parse(body.restorableSince) - expected)).toBeLessThan(60 * 1000);
  });
});
