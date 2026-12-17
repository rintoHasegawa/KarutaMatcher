import { describe, test, expect, vi, beforeEach } from 'vitest';

import { AuthProvider } from '@/contexts/auth-context';
import { RealtimeProvider } from '@/contexts/realtime-context';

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
  user: { id: string; email?: string; user_metadata?: Record<string, unknown> } | null,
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

  /** 要素の木から RealtimeProvider を探す */
  function findRealtimeProvider(node: unknown): { props: Record<string, unknown> } | null {
    if (!node || typeof node !== 'object') return null;
    const el = node as { type?: unknown; props?: { children?: unknown } & Record<string, unknown> };
    if (el.type === RealtimeProvider) return el as { props: Record<string, unknown> };
    const children = el.props?.children;
    for (const child of Array.isArray(children) ? children : [children]) {
      const found = findRealtimeProvider(child);
      if (found) return found;
    }
    return null;
  }

  test.each([
    ['full_name があれば full_name', { full_name: '山田太郎', name: 'yamada' }, '山田太郎'],
    ['full_name が無ければ name', { name: 'yamada' }, 'yamada'],
    ['どちらも無ければメールアドレス', {}, 'u@example.com'],
    ['空文字・文字列でない値は使わない', { full_name: '', name: 123 }, 'u@example.com'],
  ])('会のチャンネル（RealtimeProvider）を会 ID・ユーザー ID・在席表示の名前つきで組み込む（%s）', async (_l, meta, expected) => {
    mockServerClient.current = serverClientFor(
      { id: 'user-1', email: 'u@example.com', user_metadata: meta },
      { role: 'viewer' },
    );

    const element = await callLayout('org-1');
    const provider = findRealtimeProvider(element);
    expect(provider).not.toBeNull();
    expect(provider!.props).toMatchObject({ orgId: 'org-1', userId: 'user-1', displayName: expected });
  });
});
