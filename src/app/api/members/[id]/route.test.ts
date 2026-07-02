import { describe, test, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { makeRequest } from '@/test-utils/request';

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

import { PATCH, DELETE } from './route';

const USER = createAuthUser({ role: 'master' });

function buildRequest(id: string, init?: RequestInit): NextRequest {
  return makeRequest(`http://localhost/api/members/${id}`, init);
}

function makeParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAdminClient.current = createMockSupabaseClient();
});

describe('PATCH /api/members/[id]', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await PATCH(buildRequest('user-2', { method: 'PATCH', body: '{}' }), makeParams('user-2'));
    expect(res.status).toBe(401);
  });

  test('editor は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'editor' });
    const res = await PATCH(
      buildRequest('user-2', { method: 'PATCH', body: JSON.stringify({ role: 'viewer' }) }),
      makeParams('user-2'),
    );
    expect(res.status).toBe(403);
  });

  test('自分自身の権限変更は 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PATCH(
      buildRequest('user-1', { method: 'PATCH', body: JSON.stringify({ role: 'viewer' }) }),
      makeParams('user-1'),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('自分の権限は変更できません');
  });

  test('権限が不正なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PATCH(
      buildRequest('user-2', { method: 'PATCH', body: JSON.stringify({ role: 'admin' }) }),
      makeParams('user-2'),
    );
    expect(res.status).toBe(400);
  });

  test('正常時は success を返し、その org の membership を更新する', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const admin = createMockSupabaseClient({
      tables: { memberships: [{ data: null, error: null }] },
    });
    mockAdminClient.current = admin;
    const res = await PATCH(
      buildRequest('user-2', { method: 'PATCH', body: JSON.stringify({ role: 'viewer' }) }),
      makeParams('user-2'),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    // 更新は対象ユーザー かつ アクティブ org に絞られている
    expect(admin.calls.memberships.eq).toContainEqual(['user_id', 'user-2']);
    expect(admin.calls.memberships.eq).toContainEqual(['org_id', USER.orgId]);
  });

  test('membership 更新エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    mockAdminClient.current = createMockSupabaseClient({
      tables: { memberships: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await PATCH(
      buildRequest('user-2', { method: 'PATCH', body: JSON.stringify({ role: 'viewer' }) }),
      makeParams('user-2'),
    );
    expect(res.status).toBe(500);
  });
});

describe('DELETE /api/members/[id]', () => {
  test('editor は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'editor' });
    const res = await DELETE(buildRequest('user-2', { method: 'DELETE' }), makeParams('user-2'));
    expect(res.status).toBe(403);
  });

  test('自分自身の削除は 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await DELETE(buildRequest('user-1', { method: 'DELETE' }), makeParams('user-1'));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('自分自身は削除できません');
  });

  test('正常時はその org の membership のみ削除し、auth ユーザーは削除しない', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const admin = createMockSupabaseClient({
      tables: { memberships: [{ data: null, error: null }] },
    });
    mockAdminClient.current = admin;
    const res = await DELETE(buildRequest('user-2', { method: 'DELETE' }), makeParams('user-2'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    // 削除は対象ユーザー かつ アクティブ org の membership に限定される
    expect(admin.calls.memberships.delete).toBeDefined();
    expect(admin.calls.memberships.eq).toContainEqual(['user_id', 'user-2']);
    expect(admin.calls.memberships.eq).toContainEqual(['org_id', USER.orgId]);
    // 多所属対応のため auth ユーザー自体（＝他 org の membership）は削除しない
    expect(admin.auth.admin.deleteUser).not.toHaveBeenCalled();
  });

  test('membership 削除エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    mockAdminClient.current = createMockSupabaseClient({
      tables: { memberships: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await DELETE(buildRequest('user-2', { method: 'DELETE' }), makeParams('user-2'));
    expect(res.status).toBe(500);
  });
});
