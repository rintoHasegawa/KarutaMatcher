// @vitest-environment node
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { NextResponse } from 'next/server';

import { setActiveOrgHeader } from '@/test-utils/active-org';
import { createAccessToken, createSessionResult } from '@/test-utils/supabase-mock';

import { getSession, requireAuth, requireRole, WRITE_ROLES } from './session';

/**
 * 新しい getSession の仕様（複数かるた会対応）:
 * - 認証は auth.getUser() で判定する
 * - アクティブ org は x-org-id ヘッダ（next/headers）から受け取る
 * - そのユーザーが「そのアクティブ org」に所属しているかを memberships で検証し、
 *   所属している場合はその org での role を返す
 * - ヘッダ無し / 非メンバー / 未認証 の場合は null（＝401 相当）を返す
 *
 * next/headers の headers() は setup.ts でモックされ、x-org-id は
 * setActiveOrgHeader() で制御する。
 */

/**
 * memberships を org ごとの role で解決するモック Supabase を生成する。
 *
 * @param user - auth.getUser() が返すユーザー（null なら未認証）
 * @param membershipsByOrg - org_id -> role のマップ。指定 org に所属していなければ
 *   その org での single() は「行なし」を返す。
 */
function createMockSupabase(
  user: { id: string } | null,
  membershipsByOrg: Record<string, string> = {},
) {
  return {
    auth: {
      getSession: vi.fn().mockResolvedValue(createSessionResult()),
      getUser: vi.fn().mockResolvedValue({
        data: { user },
        error: user ? null : { message: 'not found' },
      }),
    },
    from: vi.fn((table: string) => {
      // eq に渡された org_id を捕捉して role を解決する
      let requestedOrgId: string | null = null;
      const builder: Record<string, unknown> = {
        select: vi.fn(() => builder),
        eq: vi.fn((column: string, value: string) => {
          if (column === 'org_id') requestedOrgId = value;
          return builder;
        }),
        single: vi.fn(() => {
          if (table !== 'memberships' || requestedOrgId === null) {
            return Promise.resolve({ data: null, error: { message: 'no row' } });
          }
          const role = membershipsByOrg[requestedOrgId];
          return Promise.resolve(
            role
              ? { data: { role }, error: null }
              : { data: null, error: { message: 'no row' } },
          );
        }),
      };
      return builder;
    }),
  } as unknown as Parameters<typeof getSession>[0];
}

beforeEach(() => {
  setActiveOrgHeader(null);
});

describe('getSession', () => {
  test('認証済み + x-org-id が所属 org を指す場合、その org の role を返す', async () => {
    setActiveOrgHeader('org-1');
    const supabase = createMockSupabase({ id: 'user-1' }, { 'org-1': 'editor' });

    const session = await getSession(supabase);

    expect(session).toEqual({
      userId: 'user-1',
      orgId: 'org-1',
      role: 'editor',
    });
  });

  test('未認証の場合 null を返す', async () => {
    setActiveOrgHeader('org-1');
    const supabase = createMockSupabase(null);

    const session = await getSession(supabase);

    expect(session).toBeNull();
  });

  test('x-org-id ヘッダが無い場合 null を返す', async () => {
    // ヘッダ未設定（アクティブ org 不明）
    const supabase = createMockSupabase({ id: 'user-1' }, { 'org-1': 'editor' });

    const session = await getSession(supabase);

    expect(session).toBeNull();
  });

  test('非メンバーの org を x-org-id が指す場合 null を返す', async () => {
    // user-1 は org-1 のみ所属。ヘッダは org-2（非所属）を指す
    setActiveOrgHeader('org-2');
    const supabase = createMockSupabase({ id: 'user-1' }, { 'org-1': 'master' });

    const session = await getSession(supabase);

    expect(session).toBeNull();
  });

  test('同一ユーザーでも x-org-id が指す org に応じて role が変わる', async () => {
    // 会A（org-a）では master、会B（org-b）では viewer
    const supabase = () =>
      createMockSupabase({ id: 'user-1' }, { 'org-a': 'master', 'org-b': 'viewer' });

    setActiveOrgHeader('org-a');
    expect(await getSession(supabase())).toEqual({
      userId: 'user-1',
      orgId: 'org-a',
      role: 'master',
    });

    setActiveOrgHeader('org-b');
    expect(await getSession(supabase())).toEqual({
      userId: 'user-1',
      orgId: 'org-b',
      role: 'viewer',
    });
  });
});

describe('requireAuth', () => {
  test('認証済み + 所属 org ならセッションを返す', async () => {
    setActiveOrgHeader('org-1');
    const supabase = createMockSupabase({ id: 'user-1' }, { 'org-1': 'master' });

    const result = await requireAuth(supabase);

    expect(result).not.toBeInstanceOf(NextResponse);
    expect(result).toEqual({
      userId: 'user-1',
      orgId: 'org-1',
      role: 'master',
    });
  });

  test('未認証なら 401 レスポンスを返す', async () => {
    setActiveOrgHeader('org-1');
    const supabase = createMockSupabase(null);

    const result = await requireAuth(supabase);

    expect(result).toBeInstanceOf(NextResponse);
    expect((result as NextResponse).status).toBe(401);
  });

  test('非メンバーの org を指す場合も 401 レスポンスを返す', async () => {
    setActiveOrgHeader('org-2');
    const supabase = createMockSupabase({ id: 'user-1' }, { 'org-1': 'master' });

    const result = await requireAuth(supabase);

    expect(result).toBeInstanceOf(NextResponse);
    expect((result as NextResponse).status).toBe(401);
  });

  test('AI クライアント（OAuth）のトークンなら，所属していても 401 を返し，所属を調べない', async () => {
    setActiveOrgHeader('org-1');
    const supabase = createMockSupabase({ id: 'user-1' }, { 'org-1': 'master' });
    vi.mocked(supabase.auth.getSession).mockResolvedValue(
      createSessionResult(createAccessToken({ client_id: 'x' })) as never,
    );

    const result = await requireAuth(supabase);

    expect(result).toBeInstanceOf(NextResponse);
    expect((result as NextResponse).status).toBe(401);
    expect(supabase.from).not.toHaveBeenCalled();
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
