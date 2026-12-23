// @vitest-environment node
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

import { makeRequest } from '@/test-utils/request';
import { createMockSupabaseClient } from '@/test-utils/supabase-mock';
import { ORG_NAME_MAX_LENGTH } from '@/constants/organization';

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

function buildRequest(init?: RequestInit): NextRequest {
  return makeRequest('http://localhost/api/organizations', init);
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

describe('POST /api/organizations', () => {
  function postBody(orgName: unknown) {
    return buildRequest({ method: 'POST', body: JSON.stringify({ orgName }) });
  }

  test('未認証なら 401', async () => {
    mockApiClient.current = apiClientFor(null);
    const res = await POST(postBody('新しい会'));
    expect(res.status).toBe(401);
  });

  test('かるた会名が空なら 400', async () => {
    mockApiClient.current = apiClientFor('user-1');
    const res = await POST(postBody(''));
    expect(res.status).toBe(400);
  });

  test('かるた会名が空白のみなら 400', async () => {
    mockApiClient.current = apiClientFor('user-1');
    const res = await POST(postBody('   '));
    expect(res.status).toBe(400);
  });

  test('かるた会名が最大長を超えるなら 400', async () => {
    mockApiClient.current = apiClientFor('user-1');
    const res = await POST(postBody('あ'.repeat(ORG_NAME_MAX_LENGTH + 1)));
    expect(res.status).toBe(400);
  });

  test('正常時は org を作成し、作成者を master として membership に追加して 201 を返す', async () => {
    mockApiClient.current = apiClientFor('user-1');
    const admin = createMockSupabaseClient({
      tables: {
        organizations: [{ data: { id: 'org-new' } }],
        users: [{ data: null, error: null }],
        memberships: [{ data: null, error: null }],
      },
    });
    mockAdminClient.current = admin;

    const res = await POST(postBody('  新しい会  '));

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: 'org-new' });
    // org 名は trim して保存される
    expect(admin.calls.organizations.insert).toContainEqual([{ name: '新しい会' }]);
    // 作成者を master として membership 登録
    expect(admin.calls.memberships.insert).toContainEqual([
      { user_id: 'user-1', org_id: 'org-new', role: 'master' },
    ]);
  });

  test('複数回作成できる（既に所属していても 409 で拒否しない）', async () => {
    const makeAdmin = (id: string) =>
      createMockSupabaseClient({
        tables: {
          organizations: [{ data: { id } }],
          users: [{ data: null, error: null }],
          memberships: [{ data: null, error: null }],
        },
      });

    mockApiClient.current = apiClientFor('user-1');
    mockAdminClient.current = makeAdmin('org-1');
    const res1 = await POST(postBody('会1'));
    expect(res1.status).toBe(201);

    mockApiClient.current = apiClientFor('user-1');
    mockAdminClient.current = makeAdmin('org-2');
    const res2 = await POST(postBody('会2'));
    expect(res2.status).toBe(201);
    expect(await res2.json()).toEqual({ id: 'org-2' });
  });

  test('org 作成失敗時は 500', async () => {
    mockApiClient.current = apiClientFor('user-1');
    mockAdminClient.current = createMockSupabaseClient({
      tables: { organizations: [{ data: null, error: { message: 'insert fail' } }] },
    });
    const res = await POST(buildRequest({ method: 'POST', body: JSON.stringify({ orgName: '会' }) }));
    expect(res.status).toBe(500);
  });

  test('membership 作成失敗時は org をロールバックして 500', async () => {
    mockApiClient.current = apiClientFor('user-1');
    const admin = createMockSupabaseClient({
      tables: {
        organizations: [{ data: { id: 'org-new' } }],
        users: [{ data: null, error: null }],
        memberships: [{ data: null, error: { message: 'membership fail' } }],
      },
    });
    mockAdminClient.current = admin;

    const res = await POST(buildRequest({ method: 'POST', body: JSON.stringify({ orgName: '会' }) }));

    expect(res.status).toBe(500);
    // 作成済みの org を削除してロールバックする
    expect(admin.calls.organizations.delete).toEqual([[]]);
    expect(admin.calls.organizations.eq).toContainEqual(['id', 'org-new']);
  });
});

describe('POST /api/organizations の変更履歴の操作者', () => {
  test('作成者を操作者として service role のクライアントに渡す', async () => {
    mockApiClient.current = apiClientFor('user-1');
    mockAdminClient.current = createMockSupabaseClient({
      tables: {
        organizations: [{ data: { id: 'org-new' } }],
        users: [{ data: null, error: null }],
        memberships: [{ data: null, error: null }],
      },
    });

    const res = await POST(buildRequest({ method: 'POST', body: JSON.stringify({ orgName: '会' }) }));

    expect(res.status).toBe(201);
    expect(createAdminClient).toHaveBeenCalledWith({
      actorId: 'user-1',
      operationId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
    });
  });
});

/**
 * 期待（Issue #308）: 壊れた JSON・オブジェクトでないボディは 400「リクエストの形式が不正です」で，DB に書き込まない．
 * 認証エラー（401）はボディの検証より先に返す
 */
describe('POST /api/organizations のボディの形式', () => {
  function send(raw: string) {
    return POST(makeRequest('http://localhost/api/organizations', { method: 'POST', body: raw }));
  }

  test.each([
    ['壊れた JSON', '{"a":'],
    ['空', ''],
    ['null', 'null'],
    ['配列', JSON.stringify([{ orgName: '会' }])],
  ])('ボディが %s なら 400 で書き込まない', async (_label, raw) => {
    const client = apiClientFor('user-1');
    mockApiClient.current = client;

    const res = await send(raw);

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('リクエストの形式が不正です');
    expect(client.from).not.toHaveBeenCalled();
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  test('未認証なら壊れた JSON でも 401', async () => {
    mockApiClient.current = apiClientFor(null);
    expect((await send('{"a":')).status).toBe(401);
  });
});
