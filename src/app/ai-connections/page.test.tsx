import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

/**
 * 仕様（TECH_01「AI 連携の管理画面（/ai-connections）」「環境変数」）:
 * - MCP_ENABLED が "true" でなければ 404（未ログインでもログインへ送らない）
 * - ログイン必須（未ログインは redirectTo=/ai-connections を付けてログインへ送る）
 * - ページは有効・無効とログインを確かめるだけで，一覧・解除は画面のコンポーネントに任せる
 */

// redirect・notFound は本番では throw して描画を止める．テストでも throw させて検出する
const nav = vi.hoisted(() => ({
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
  notFound: vi.fn(() => {
    throw new Error('NOT_FOUND');
  }),
}));
vi.mock('next/navigation', () => nav);

const mockAuth = vi.hoisted(() => ({ getSession: vi.fn(), getUser: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: mockAuth })),
}));

// 画面本体（一覧・解除）は別のテストで確かめるため差し替える
vi.mock('@/features/ai-connect/components/AiConnectionsView', () => ({
  AiConnectionsView: () => <div data-testid="ai-connections-view" />,
}));

import { createSessionResult } from '@/test-utils/supabase-mock';

import AiConnectionsPage, { dynamic } from './page';

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('MCP_ENABLED', 'true');
  mockAuth.getSession.mockResolvedValue(createSessionResult());
  mockAuth.getUser.mockResolvedValue({ data: { user: { id: 'u1', email: 'user@example.com' } } });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('AiConnectionsPage', () => {
  test('リクエスト時に有効・無効を判定するため静的化しない', () => {
    expect(dynamic).toBe('force-dynamic');
  });

  test.each([undefined, 'false', '', 'TRUE', '1'])(
    'MCP_ENABLED が %j なら 404（ログインへも送らない）',
    async (value) => {
      vi.stubEnv('MCP_ENABLED', value as unknown as string);
      mockAuth.getUser.mockResolvedValue({ data: { user: null } });

      await expect(AiConnectionsPage()).rejects.toThrow('NOT_FOUND');
      expect(nav.redirect).not.toHaveBeenCalled();
    },
  );

  test('未ログインなら redirectTo=/ai-connections を付けてログインへ送る', async () => {
    mockAuth.getUser.mockResolvedValue({ data: { user: null } });

    await expect(AiConnectionsPage()).rejects.toThrow(/^REDIRECT:/);

    expect(nav.notFound).not.toHaveBeenCalled();
    const url = new URL(nav.redirect.mock.calls[0][0], 'http://localhost');
    expect(url.pathname).toBe('/login');
    expect(url.searchParams.get('redirectTo')).toBe('/ai-connections');
  });

  test('ログイン済みなら AI 連携の画面を表示する', async () => {
    render(await AiConnectionsPage());

    expect(screen.getByTestId('ai-connections-view')).toBeInTheDocument();
    expect(nav.redirect).not.toHaveBeenCalled();
    expect(nav.notFound).not.toHaveBeenCalled();
  });
});
