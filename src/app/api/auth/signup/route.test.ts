import { describe, test, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

import { makeRequest } from '@/test-utils/request';
import { ORG_NAME_MAX_LENGTH } from '@/constants/organization';
import { createMockSupabaseClient } from '@/test-utils/supabase-mock';
import type { MockSupabaseClient } from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));
const mockAdminClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => mockAdminClient.current),
}));

import { POST } from './route';

const USER_ID = 'auth-user-1';

function buildRequest(body: unknown): NextRequest {
  return makeRequest('http://localhost/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

/** getUser が認証済みユーザーを返す API クライアントを作る */
function authedApiClient(): MockSupabaseClient {
  const client = createMockSupabaseClient();
  client.auth.getUser.mockResolvedValue({
    data: { user: { id: USER_ID } },
    error: null,
  });
  return client;
}

/**
 * admin クライアントを作る。
 * users キューの 1 件目は「所属チェック（select.single）」、
 * 2 件目は「master 行の insert」に消費される。
 */
function adminClient(options?: {
  existingUser?: boolean;
  orgResult?: { data?: unknown; error?: { message: string } | null };
  userInsertError?: { message: string } | null;
  orgRollbackResult?: { data?: unknown; error?: { message: string } | null };
}): MockSupabaseClient {
  const {
    existingUser = false,
    orgResult = { data: { id: 'org-1' } },
    userInsertError = null,
    orgRollbackResult = { data: null, error: null },
  } = options ?? {};

  return createMockSupabaseClient({
    tables: {
      users: [
        // 所属チェック: 既存行があれば data を返す
        { data: existingUser ? { id: USER_ID } : null, error: null },
        // master 行の insert 結果
        { data: null, error: userInsertError },
      ],
      organizations: [orgResult, orgRollbackResult],
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockApiClient.current = authedApiClient();
  mockAdminClient.current = adminClient();
});

describe('POST /api/auth/signup', () => {
  test('未認証なら 401', async () => {
    const client = createMockSupabaseClient();
    client.auth.getUser.mockResolvedValue({
      data: { user: null },
      error: null,
    });
    mockApiClient.current = client;

    const res = await POST(buildRequest({ orgName: 'テストかるた会' }));

    expect(res.status).toBe(401);
    expect((await res.json()).error).toBe('認証が必要です');
  });

  test('getUser がエラーを返す場合も 401', async () => {
    const client = createMockSupabaseClient();
    client.auth.getUser.mockResolvedValue({
      data: { user: null },
      error: { message: 'invalid token' },
    });
    mockApiClient.current = client;

    const res = await POST(buildRequest({ orgName: 'テストかるた会' }));

    expect(res.status).toBe(401);
  });

  test('かるた会名が空なら 400', async () => {
    const res = await POST(buildRequest({ orgName: '' }));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('かるた会名は必須です');
  });

  test('かるた会名が空白のみなら 400', async () => {
    const res = await POST(buildRequest({ orgName: '   ' }));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('かるた会名は必須です');
  });

  test('かるた会名が未指定なら 400', async () => {
    const res = await POST(buildRequest({}));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('かるた会名は必須です');
  });

  test('かるた会名が最大文字数を超えたら 400', async () => {
    const tooLong = 'あ'.repeat(ORG_NAME_MAX_LENGTH + 1);

    const res = await POST(buildRequest({ orgName: tooLong }));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(
      `かるた会名は${ORG_NAME_MAX_LENGTH}文字以内で入力してください`,
    );
  });

  test('最大文字数ちょうどは許容される（境界値）', async () => {
    const exact = 'あ'.repeat(ORG_NAME_MAX_LENGTH);
    mockAdminClient.current = adminClient();

    const res = await POST(buildRequest({ orgName: exact }));

    expect(res.status).toBe(200);
  });

  test('既に users 行があれば 409（二重登録防止）', async () => {
    mockAdminClient.current = adminClient({ existingUser: true });

    const res = await POST(buildRequest({ orgName: 'テストかるた会' }));

    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe('既にかるた会に所属しています');
  });

  test('正常時は organizations と users(role=master) を作成し success を返す', async () => {
    const admin = adminClient();
    mockAdminClient.current = admin;

    const res = await POST(buildRequest({ orgName: 'テストかるた会' }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });

    // organizations に会名が insert される
    const orgInsert = admin.calls.organizations.insert[0][0] as Record<
      string,
      unknown
    >;
    expect(orgInsert.name).toBe('テストかるた会');

    // users に認証ユーザー id + org_id + role=master が insert される
    const userInsert = admin.calls.users.insert[0][0] as Record<
      string,
      unknown
    >;
    expect(userInsert).toEqual({
      id: USER_ID,
      org_id: 'org-1',
      role: 'master',
    });
  });

  test('かるた会名は前後空白を trim して insert される', async () => {
    const admin = adminClient();
    mockAdminClient.current = admin;

    await POST(buildRequest({ orgName: '  東京かるた会  ' }));

    const orgInsert = admin.calls.organizations.insert[0][0] as Record<
      string,
      unknown
    >;
    expect(orgInsert.name).toBe('東京かるた会');
  });

  test('org 作成に失敗したら 500', async () => {
    mockAdminClient.current = adminClient({
      orgResult: { data: null, error: { message: 'org fail' } },
    });

    const res = await POST(buildRequest({ orgName: 'テストかるた会' }));

    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('かるた会の作成に失敗しました');
  });

  test('users 登録に失敗したら 500 で organizations をロールバック削除する', async () => {
    const admin = adminClient({ userInsertError: { message: 'user fail' } });
    mockAdminClient.current = admin;

    const res = await POST(buildRequest({ orgName: 'テストかるた会' }));

    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('ユーザーの登録に失敗しました');

    // 作成済み org を削除（ロールバック）している
    expect(admin.calls.organizations.delete).toBeDefined();
    expect(admin.calls.organizations.eq).toBeDefined();
    expect(admin.calls.organizations.eq[0]).toEqual(['id', 'org-1']);
  });

  test('auth ユーザーは作成しない（admin.createUser を呼ばない）', async () => {
    const admin = adminClient();
    mockAdminClient.current = admin;

    await POST(buildRequest({ orgName: 'テストかるた会' }));

    expect(admin.auth.admin.createUser).not.toHaveBeenCalled();
  });
});
