import { describe, test, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

import {
  createAuthUser,
  createAuthedMockClient,
  createMockSupabaseClient,
} from '@/test-utils/supabase-mock';
import { makeRequest } from '@/test-utils/request';
import type { MockSupabaseClient } from '@/test-utils/supabase-mock';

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

const USER = createAuthUser({ role: 'master' });

function buildRequest(init?: RequestInit): NextRequest {
  return makeRequest('http://localhost/api/members', init);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAdminClient.current = createMockSupabaseClient();
});

describe('GET /api/members', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await GET();
    expect(res.status).toBe(401);
  });

  test('editor は権限不足で 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'editor' });
    const res = await GET();
    expect(res.status).toBe(403);
  });

  test('その org の memberships からメンバー一覧を返す（email は admin から付与）', async () => {
    // memberships キュー: [0]=getSession のロール解決用, [1]=一覧取得用
    const client = createAuthedMockClient(USER, {
      tables: {
        memberships: [
          { data: [{ user_id: 'user-1', role: 'master', created_at: '2026-01-01' }] },
        ],
      },
    });
    mockApiClient.current = client;
    const admin = createMockSupabaseClient();
    admin.auth.admin.listUsers.mockResolvedValue({
      data: { users: [{ id: 'user-1', email: 'a@example.com' }] },
      error: null,
    });
    mockAdminClient.current = admin;

    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([
      { id: 'user-1', email: 'a@example.com', role: 'master', createdAt: '2026-01-01' },
    ]);
    // 一覧はアクティブ org（session.orgId）で絞られている
    expect(client.calls.memberships.eq).toContainEqual(['org_id', USER.orgId]);
  });

  test('memberships 取得エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { memberships: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await GET();
    expect(res.status).toBe(500);
  });
});

describe('POST /api/members', () => {
  test('editor は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'editor' });
    const res = await POST(
      buildRequest({ method: 'POST', body: JSON.stringify({ email: 'a@example.com', role: 'viewer' }) }),
    );
    expect(res.status).toBe(403);
  });

  test('メールアドレスがなければ 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await POST(
      buildRequest({ method: 'POST', body: JSON.stringify({ role: 'viewer' }) }),
    );
    expect(res.status).toBe(400);
  });

  test('権限が不正なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await POST(
      buildRequest({ method: 'POST', body: JSON.stringify({ email: 'a@example.com', role: 'admin' }) }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('権限が不正です');
  });

  test('正常時は 201 で success を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { invitations: [{ data: null, error: null }] },
    });
    const admin = createMockSupabaseClient({
      tables: { users: [{ data: null, error: null }] },
    });
    admin.auth.admin.inviteUserByEmail.mockResolvedValue({
      data: { user: { id: 'new-user' } },
      error: null,
    });
    mockAdminClient.current = admin;

    const res = await POST(
      buildRequest({ method: 'POST', body: JSON.stringify({ email: 'a@example.com', role: 'viewer' }) }),
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ success: true });
  });

  test('招待エラー（登録済み）なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const admin = createMockSupabaseClient();
    admin.auth.admin.inviteUserByEmail.mockResolvedValue({
      data: null,
      error: { message: 'User already been registered' },
    });
    mockAdminClient.current = admin;

    const res = await POST(
      buildRequest({ method: 'POST', body: JSON.stringify({ email: 'a@example.com', role: 'viewer' }) }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('このメールアドレスは既に登録されています');
  });

  test('memberships 登録失敗なら 500 で招待ユーザーをロールバックする', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    // users upsert は成功、memberships insert が失敗するケース
    const admin: MockSupabaseClient = createMockSupabaseClient({
      tables: {
        users: [{ data: null, error: null }],
        memberships: [{ data: null, error: { message: 'insert fail' } }],
      },
    });
    admin.auth.admin.inviteUserByEmail.mockResolvedValue({
      data: { user: { id: 'new-user' } },
      error: null,
    });
    mockAdminClient.current = admin;

    const res = await POST(
      buildRequest({ method: 'POST', body: JSON.stringify({ email: 'a@example.com', role: 'viewer' }) }),
    );
    expect(res.status).toBe(500);
    expect(admin.auth.admin.deleteUser).toHaveBeenCalledWith('new-user');
  });
});

describe('POST /api/members の変更履歴の操作者', () => {
  test('service role のクライアントに操作者（自分）と操作 ID を渡す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { invitations: [{ data: null, error: null }] },
    });
    const admin = createMockSupabaseClient({ tables: { users: [{ data: null, error: null }] } });
    admin.auth.admin.inviteUserByEmail.mockResolvedValue({ data: { user: { id: 'new-user' } }, error: null });
    mockAdminClient.current = admin;

    await POST(buildRequest({ method: 'POST', body: JSON.stringify({ email: 'a@example.com', role: 'viewer' }) }));

    expect(createAdminClient).toHaveBeenCalledWith({
      actorId: USER.id,
      operationId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
    });
  });
});

/**
 * 期待（Issue #308）: 壊れた JSON・オブジェクトでないボディは 400「リクエストの形式が不正です」で，DB に書き込まない．
 * 認証・権限エラー（401・403）はボディの検証より先に返す
 */
describe('POST /api/members のボディの形式', () => {
  function send(raw: string) {
    return POST(makeRequest('http://localhost/api/members', { method: 'POST', body: raw }));
  }

  test.each([
    ['壊れた JSON', '{"a":'],
    ['空', ''],
    ['null', 'null'],
    ['配列', JSON.stringify([{ email: 'a@example.com', role: 'viewer' }])],
  ])('ボディが %s なら 400 で書き込まない', async (_label, raw) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;

    const res = await send(raw);

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('リクエストの形式が不正です');
    // 認証（memberships の読み取り）以外のテーブルに触れない
    expect(Object.keys(client.calls)).toEqual(['memberships']);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  test('未認証なら 401，editor なら 403 を，壊れた JSON でも先に返す', async () => {
    mockApiClient.current = createMockSupabaseClient();
    expect((await send('{"a":')).status).toBe(401);

    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'editor' });
    expect((await send('{"a":')).status).toBe(403);
  });
});
