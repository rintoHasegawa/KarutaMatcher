import { describe, test, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

import { createMockSupabaseClient } from '@/test-utils/supabase-mock';

const mockAdminClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => mockAdminClient.current),
}));

import { POST } from './route';

function buildRequest(body: unknown): NextRequest {
  return new NextRequest(
    new Request('http://localhost/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  );
}

const VALID_BODY = { orgName: 'テストかるた会', email: 'a@example.com', password: 'password' };

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/auth/signup', () => {
  test('かるた会名が空なら 400', async () => {
    mockAdminClient.current = createMockSupabaseClient();
    const res = await POST(buildRequest({ ...VALID_BODY, orgName: '' }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('かるた会名は必須です');
  });

  test('メールアドレスがなければ 400', async () => {
    mockAdminClient.current = createMockSupabaseClient();
    const res = await POST(buildRequest({ ...VALID_BODY, email: undefined }));
    expect(res.status).toBe(400);
  });

  test('パスワードが短ければ 400', async () => {
    mockAdminClient.current = createMockSupabaseClient();
    const res = await POST(buildRequest({ ...VALID_BODY, password: '123' }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('パスワードは6文字以上で入力してください');
  });

  test('既に登録済みのメールなら 400', async () => {
    const client = createMockSupabaseClient();
    client.auth.admin.createUser.mockResolvedValue({
      data: null,
      error: { message: 'User already been registered' },
    });
    mockAdminClient.current = client;
    const res = await POST(buildRequest(VALID_BODY));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('このメールアドレスは既に登録されています');
  });

  test('org 作成に失敗したら 500 でロールバックする', async () => {
    const client = createMockSupabaseClient({
      tables: { organizations: [{ data: null, error: { message: 'org fail' } }] },
    });
    client.auth.admin.createUser.mockResolvedValue({
      data: { user: { id: 'user-1' } },
      error: null,
    });
    mockAdminClient.current = client;
    const res = await POST(buildRequest(VALID_BODY));
    expect(res.status).toBe(500);
    expect(client.auth.admin.deleteUser).toHaveBeenCalledWith('user-1');
  });

  test('users 登録に失敗したら 500 で org と auth ユーザーをロールバックする', async () => {
    const client = createMockSupabaseClient({
      tables: {
        organizations: [
          { data: { id: 'org-1' } }, // insert 成功
          { data: null, error: null }, // ロールバック delete
        ],
        users: [{ data: null, error: { message: 'user fail' } }],
      },
    });
    client.auth.admin.createUser.mockResolvedValue({
      data: { user: { id: 'user-1' } },
      error: null,
    });
    mockAdminClient.current = client;

    const res = await POST(buildRequest(VALID_BODY));
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe('ユーザーの登録に失敗しました');
    // org 削除と auth ユーザー削除の両方が実行される
    expect(client.calls.organizations.delete).toBeDefined();
    expect(client.auth.admin.deleteUser).toHaveBeenCalledWith('user-1');
  });

  test('かるた会名は前後空白を trim して insert される', async () => {
    const client = createMockSupabaseClient({
      tables: {
        organizations: [{ data: { id: 'org-1' } }],
        users: [{ data: null, error: null }],
      },
    });
    client.auth.admin.createUser.mockResolvedValue({
      data: { user: { id: 'user-1' } },
      error: null,
    });
    mockAdminClient.current = client;

    await POST(buildRequest({ ...VALID_BODY, orgName: '  テスト会  ' }));

    const orgInsert = client.calls.organizations.insert[0][0] as Record<string, unknown>;
    expect(orgInsert.name).toBe('テスト会');
  });

  test('正常時は emailConfirmation を返す', async () => {
    const client = createMockSupabaseClient({
      tables: {
        organizations: [{ data: { id: 'org-1' } }],
        users: [{ data: null, error: null }],
      },
    });
    client.auth.admin.createUser.mockResolvedValue({
      data: { user: { id: 'user-1' } },
      error: null,
    });
    mockAdminClient.current = client;
    const res = await POST(buildRequest(VALID_BODY));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ emailConfirmation: true });
  });
});
