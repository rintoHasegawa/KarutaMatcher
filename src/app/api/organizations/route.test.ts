// @vitest-environment node
import { describe, test, expect, vi, beforeEach } from 'vitest';

import { ORGANIZATION_MESSAGES } from '@/constants/messages';
import { createMockSupabaseClient } from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));
const mockAdminClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => mockAdminClient.current),
}));

import { createAdminClient } from '@/lib/supabase/admin';
import { GET, POST } from './route';

/** getUser が指定ユーザー（null で未認証）を返す API クライアントを作る */
function apiClientFor(userId: string | null, tables = {}) {
  const client = createMockSupabaseClient({ tables });
  client.auth.getUser.mockResolvedValue({
    data: { user: userId ? { id: userId } : null },
    error: userId ? null : { message: 'no user' },
  });
  return client;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAdminClient.current = createMockSupabaseClient();
});

describe('GET /api/organizations', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = apiClientFor(null);
    const res = await GET();
    expect(res.status).toBe(401);
  });

  test('自分が所属する org の一覧（id/name/role）を返す', async () => {
    mockApiClient.current = apiClientFor('user-1', {
      memberships: [
        {
          data: [
            { org_id: 'org-a', role: 'master', organizations: { name: '会A' } },
            { org_id: 'org-b', role: 'viewer', organizations: { name: '会B' } },
          ],
        },
      ],
    });

    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([
      { id: 'org-a', name: '会A', role: 'master' },
      { id: 'org-b', name: '会B', role: 'viewer' },
    ]);
  });

  test('一覧は自分の user_id で絞り込む（他人の org は含まれない）', async () => {
    const client = apiClientFor('user-1', {
      memberships: [{ data: [] }],
    });
    mockApiClient.current = client;

    await GET();

    // membership 参照は自分の user_id にスコープされている
    expect(client.calls.memberships.eq).toContainEqual(['user_id', 'user-1']);
  });

  test('埋め込み organizations が配列形式でも name を解決する', async () => {
    mockApiClient.current = apiClientFor('user-1', {
      memberships: [
        {
          data: [{ org_id: 'org-a', role: 'editor', organizations: [{ name: '会A' }] }],
        },
      ],
    });

    const res = await GET();
    expect(await res.json()).toEqual([{ id: 'org-a', name: '会A', role: 'editor' }]);
  });

  test('memberships 取得エラー時は 500', async () => {
    mockApiClient.current = apiClientFor('user-1', {
      memberships: [{ data: null, error: { message: 'db error' } }],
    });
    const res = await GET();
    expect(res.status).toBe(500);
  });
});

/**
 * 仕様（SPEC_02「かるた会の作成」/ Issue #318）: アプリの利用者はロールに関わらずかるた会を作れない．
 * 未ログインなら 401，ログイン済みなら常に 403 を返して何も書き込まない
 */
describe('POST /api/organizations', () => {
  function expectNoDbAccess(client: ReturnType<typeof apiClientFor>) {
    expect(client.from).not.toHaveBeenCalled();
    expect(createAdminClient).not.toHaveBeenCalled();
  }

  test('未ログインなら 401 で，何も書き込まない', async () => {
    const client = apiClientFor(null);
    mockApiClient.current = client;

    const res = await POST();

    expect(res.status).toBe(401);
    expectNoDbAccess(client);
  });

  test('ログイン済みなら 403 で運営への連絡を案内し，何も書き込まない', async () => {
    const client = apiClientFor('user-1');
    mockApiClient.current = client;

    const res = await POST();

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: ORGANIZATION_MESSAGES.createForbidden });
    expectNoDbAccess(client);
  });

  test.each(['admin', 'master'])('既存の会の %s でも 403 で，何も書き込まない', async (role) => {
    const client = apiClientFor('user-1', {
      memberships: [{ data: [{ org_id: 'org-a', role, organizations: { name: '会A' } }] }],
    });
    mockApiClient.current = client;

    const res = await POST();

    expect(res.status).toBe(403);
    // 所属・ロールを読むことは妨げない．書き込みが無いことだけを確かめる
    for (const log of Object.values(client.calls)) {
      for (const method of ['insert', 'upsert', 'update', 'delete']) {
        expect(log[method]).toBeUndefined();
      }
    }
    expect(createAdminClient).not.toHaveBeenCalled();
  });
});
