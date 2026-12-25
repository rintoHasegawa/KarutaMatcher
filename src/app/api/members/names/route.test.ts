// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { createAuthUser, createAuthedMockClient, createMockSupabaseClient } from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({
    auth: {
      admin: {
        getUserById: vi.fn(async () => ({
          data: { user: { email: 'hanako@example.com', user_metadata: { full_name: '佐藤花子' } } },
          error: null,
        })),
      },
    },
  })),
}));

import { GET } from './route';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/members/names', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    expect((await GET()).status).toBe(401);
  });

  test('所属していないかるた会を指定すると，名前を読まずに 401', async () => {
    // x-org-id は指定済みで，その会の自分の所属（ロールの解決）が 0 行
    const { auth } = createAuthedMockClient(createAuthUser());
    const client = createMockSupabaseClient({ tables: { memberships: [{ data: null }] } });
    client.auth = auth;
    mockApiClient.current = client;

    expect((await GET()).status).toBe(401);
    expect(client.from).toHaveBeenCalledTimes(1);
    expect(client.rpc).not.toHaveBeenCalled();
  });

  test.each(['viewer', 'editor', 'master', 'admin'])(
    '%s も，この会のメンバーの 利用者 ID → 名前 を読める（メール全体・氏名は含めない）',
    async (role) => {
      const user = createAuthUser({ role });
      const client = createAuthedMockClient(user, {
        rpcs: {
          list_member_player_names: {
            data: [
              { user_id: 'u1', player_name: '山田' },
              { user_id: 'u2', player_name: null },
            ],
          },
        },
      });
      mockApiClient.current = client;

      const res = await GET();

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ u1: '山田', u2: 'hanako' });
      // memberships はほかの人の分を読めないため，自分のロールの解決にだけ使う．名前はこの会に絞って引く
      expect(client.calls.memberships.eq).toEqual([
        ['user_id', user.id],
        ['org_id', user.orgId],
      ]);
      expect(client.rpc.mock.calls).toEqual([['list_member_player_names', { p_org_id: user.orgId }]]);
    },
  );

  test('メンバーを読めなければ 500', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockApiClient.current = createAuthedMockClient(createAuthUser(), {
      rpcs: { list_member_player_names: { data: null, error: { message: 'boom' } } },
    });
    expect((await GET()).status).toBe(500);
    spy.mockRestore();
  });
});
