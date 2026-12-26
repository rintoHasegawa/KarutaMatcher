import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { OAUTH_CONSENT_MESSAGES } from '@/constants/mcp';
import { createSessionResult } from '@/test-utils/supabase-mock';

/**
 * 仕様（TECH_01「同意画面」「ファイル配置」，SPEC_02「認証不要な公開エンドポイント」）:
 * - MCP_ENABLED が "true" でなければ 404
 * - ログイン必須（未ログインなら authorization_id を保ったままログインへ）
 * - getAuthorizationDetails で取得したクライアント名・戻り先・スコープを表示する
 * - 以前に許可済みで redirect_url が返ったら同意を求めずにそのまま戻す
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

const mockAuth = vi.hoisted(() => ({
  getSession: vi.fn(),
  getUser: vi.fn(),
  oauth: { getAuthorizationDetails: vi.fn() },
}));
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: mockAuth })),
}));

import OAuthConsentPage from './page';

const AUTH_ID = 'auth_ID-123';

function details(overrides: Record<string, unknown> = {}) {
  return {
    authorization_id: AUTH_ID,
    redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
    client: { id: 'c1', name: 'Claude', uri: 'https://claude.ai', logo_uri: '' },
    user: { id: 'u1', email: 'user@example.com' },
    scope: 'openid email',
    ...overrides,
  };
}

async function renderPage(params: Record<string, string | string[] | undefined>) {
  const element = await OAuthConsentPage({
    searchParams: Promise.resolve(params),
    params: Promise.resolve({}),
  } as unknown as Parameters<typeof OAuthConsentPage>[0]);
  return render(element);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('MCP_ENABLED', 'true');
  mockAuth.getSession.mockResolvedValue(createSessionResult());
  mockAuth.getUser.mockResolvedValue({ data: { user: { id: 'u1', email: 'user@example.com' } } });
  mockAuth.oauth.getAuthorizationDetails.mockResolvedValue({ data: details(), error: null });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('OAuthConsentPage', () => {
  test.each([undefined, 'false', ''])('MCP_ENABLED が %j なら 404（ログインへも送らない）', async (value) => {
    vi.stubEnv('MCP_ENABLED', value as unknown as string);

    await expect(renderPage({ authorization_id: AUTH_ID })).rejects.toThrow('NOT_FOUND');
    expect(nav.redirect).not.toHaveBeenCalled();
    expect(mockAuth.oauth.getAuthorizationDetails).not.toHaveBeenCalled();
  });

  test('未ログインなら authorization_id を保った redirectTo 付きでログインへ送る', async () => {
    mockAuth.getUser.mockResolvedValue({ data: { user: null } });

    await expect(renderPage({ authorization_id: AUTH_ID })).rejects.toThrow(/^REDIRECT:/);

    const url = new URL(nav.redirect.mock.calls[0][0], 'http://localhost');
    expect(url.pathname).toBe('/login');
    const back = new URL(url.searchParams.get('redirectTo')!, 'http://localhost');
    expect(back.pathname).toBe('/oauth/consent');
    expect(back.searchParams.get('authorization_id')).toBe(AUTH_ID);
    expect(mockAuth.oauth.getAuthorizationDetails).not.toHaveBeenCalled();
  });

  test('未ログインで authorization_id が無ければ同意画面へ戻るログインへ送る', async () => {
    mockAuth.getUser.mockResolvedValue({ data: { user: null } });

    await expect(renderPage({})).rejects.toThrow(/^REDIRECT:/);

    const url = new URL(nav.redirect.mock.calls[0][0], 'http://localhost');
    expect(url.searchParams.get('redirectTo')).toBe('/oauth/consent');
  });

  test.each([
    ['無い', {}],
    ['形が不正', { authorization_id: '../admin' }],
    ['複数指定', { authorization_id: [AUTH_ID, AUTH_ID] }],
  ])('authorization_id が%s なら「認可リクエストが正しくありません」', async (_label, params) => {
    await renderPage(params);

    expect(screen.getByText(OAUTH_CONSENT_MESSAGES.invalidRequest)).toBeInTheDocument();
    expect(mockAuth.oauth.getAuthorizationDetails).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: '許可する' })).not.toBeInTheDocument();
  });

  test('取得に失敗したら「確認できませんでした」', async () => {
    mockAuth.oauth.getAuthorizationDetails.mockResolvedValue({ data: null, error: { message: 'expired' } });

    await renderPage({ authorization_id: AUTH_ID });

    expect(screen.getByText(OAUTH_CONSENT_MESSAGES.fetchFailed)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '許可する' })).not.toBeInTheDocument();
  });

  test('クライアント名・戻り先・スコープ・ログイン中のアカウントを表示する', async () => {
    await renderPage({ authorization_id: AUTH_ID });

    expect(mockAuth.oauth.getAuthorizationDetails).toHaveBeenCalledWith(AUTH_ID);
    expect(screen.getByText('Claude')).toBeInTheDocument();
    expect(screen.getByText('https://claude.ai/api/mcp/auth_callback')).toBeInTheDocument();
    expect(screen.getByText('メールアドレス')).toBeInTheDocument();
    expect(screen.getByText('user@example.com')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '許可する' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '拒否する' })).toBeInTheDocument();
  });

  test('以前に許可済み（redirect_url のみ）なら同意を求めずにそこへ戻す', async () => {
    mockAuth.oauth.getAuthorizationDetails.mockResolvedValue({
      data: { redirect_url: 'https://claude.ai/api/mcp/auth_callback?code=abc' },
      error: null,
    });

    await expect(renderPage({ authorization_id: AUTH_ID })).rejects.toThrow(
      'REDIRECT:https://claude.ai/api/mcp/auth_callback?code=abc',
    );
  });

  test('許可済みでも戻り先が安全でなければ送らず「確認できませんでした」', async () => {
    mockAuth.oauth.getAuthorizationDetails.mockResolvedValue({
      data: { redirect_url: 'javascript:alert(1)' },
      error: null,
    });

    await renderPage({ authorization_id: AUTH_ID });

    expect(nav.redirect).not.toHaveBeenCalled();
    expect(screen.getByText(OAUTH_CONSENT_MESSAGES.fetchFailed)).toBeInTheDocument();
  });
});
