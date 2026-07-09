import { describe, test, expect, vi, beforeEach } from 'vitest';

import { AuthProvider } from '@/contexts/auth-context';

// redirect は本番では内部で throw して以降の描画を止める。
// テストでも同様に throw させ、遷移先を検出できるようにする。
const redirectMock = vi.hoisted(() =>
  vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
);
vi.mock('next/navigation', () => ({ redirect: redirectMock }));

const mockServerClient = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => mockServerClient.current),
}));

import OrgLayout from './layout';

/** getUser と memberships.single() の結果を差し込む server クライアントを作る */
function serverClientFor(
  user: { id: string; email?: string } | null,
  membership: { role: string } | null,
) {
  return {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user } }),
    },
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: membership }),
    })),
  };
}

function callLayout(orgId: string) {
  return OrgLayout({
    children: null,
    params: Promise.resolve({ orgId }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('OrgLayout（かるた会スコープ layout の membership 検証）', () => {
  test('未認証なら /login へリダイレクトする', async () => {
    mockServerClient.current = serverClientFor(null, null);

    await expect(callLayout('org-1')).rejects.toThrow('REDIRECT:/login');
    expect(redirectMock).toHaveBeenCalledWith('/login');
  });

  test('非メンバーの org を指す場合は /organizations へリダイレクトする', async () => {
    // 認証済みだが、その org の membership が無い
    mockServerClient.current = serverClientFor({ id: 'user-1' }, null);

    await expect(callLayout('org-x')).rejects.toThrow('REDIRECT:/organizations');
    expect(redirectMock).toHaveBeenCalledWith('/organizations');
  });

  test('メンバーなら遷移せず、その org のロールでセッションを供給する', async () => {
    mockServerClient.current = serverClientFor(
      { id: 'user-1', email: 'u@example.com' },
      { role: 'editor' },
    );

    const element = await callLayout('org-1');

    expect(redirectMock).not.toHaveBeenCalled();
    // ルート要素は AuthProvider で、アクティブ org のロールを持つセッションを渡す
    expect(element.type).toBe(AuthProvider);
    expect(element.props.session).toEqual({
      userId: 'user-1',
      orgId: 'org-1',
      role: 'editor',
      email: 'u@example.com',
    });
  });
});
