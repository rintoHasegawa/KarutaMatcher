import { describe, test, expect, vi } from 'vitest';
import { NextResponse } from 'next/server';

import { getSession, requireAuth, requireRole, WRITE_ROLES } from './session';

function createMockSupabase(user: { id: string } | null, userData: { org_id: string; role: string } | null) {
  return {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user },
        error: user ? null : { message: 'not found' },
      }),
    },
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: userData,
            error: userData ? null : { message: 'not found' },
          }),
        }),
      }),
    }),
  } as unknown as Parameters<typeof getSession>[0];
}

describe('getSession', () => {
  test('認証済みユーザーのセッションを返す', async () => {
    const supabase = createMockSupabase(
      { id: 'user-1' },
      { org_id: 'org-1', role: 'editor' },
    );

    const session = await getSession(supabase);

    expect(session).toEqual({
      userId: 'user-1',
      orgId: 'org-1',
      role: 'editor',
    });
  });

  test('未認証の場合 null を返す', async () => {
    const supabase = createMockSupabase(null, null);

    const session = await getSession(supabase);

    expect(session).toBeNull();
  });

  test('users レコードがない場合 null を返す', async () => {
    const supabase = createMockSupabase({ id: 'user-1' }, null);

    const session = await getSession(supabase);

    expect(session).toBeNull();
  });
});

describe('requireAuth', () => {
  test('認証済みならセッションを返す', async () => {
    const supabase = createMockSupabase(
      { id: 'user-1' },
      { org_id: 'org-1', role: 'master' },
    );

    const result = await requireAuth(supabase);

    expect(result).not.toBeInstanceOf(NextResponse);
    expect(result).toEqual({
      userId: 'user-1',
      orgId: 'org-1',
      role: 'master',
    });
  });

  test('未認証なら 401 レスポンスを返す', async () => {
    const supabase = createMockSupabase(null, null);

    const result = await requireAuth(supabase);

    expect(result).toBeInstanceOf(NextResponse);
    expect((result as NextResponse).status).toBe(401);
  });
});

describe('requireRole', () => {
  test('許可されたロールなら null を返す', () => {
    const session = { userId: 'u', orgId: 'o', role: 'editor' as const };
    const result = requireRole(session, WRITE_ROLES);
    expect(result).toBeNull();
  });

  test('権限不足なら 403 レスポンスを返す', () => {
    const session = { userId: 'u', orgId: 'o', role: 'viewer' as const };
    const result = requireRole(session, WRITE_ROLES);
    expect(result).toBeInstanceOf(NextResponse);
    expect(result!.status).toBe(403);
  });
});
