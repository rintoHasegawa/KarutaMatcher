// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { OAUTH_CONSENT_MESSAGES } from '@/constants/mcp';
import { createSessionResult } from '@/test-utils/supabase-mock';

/**
 * 仕様（TECH_01「同意画面」「ファイル配置」decision/route.ts，SPEC_02「認証不要な公開エンドポイント」）:
 * - 許可・拒否は POST．CSRF 対策として同一オリジン（Origin．無ければ Sec-Fetch-Site: same-origin）を確かめる
 * - ログインを確かめる（ログインへ転送しない）
 * - approveAuthorization / denyAuthorization（skipBrowserRedirect: true）の redirect_url へ 303 で送る
 * - MCP_ENABLED が "true" でなければ 404
 */

const mockAuth = vi.hoisted(() => ({
  getSession: vi.fn(),
  getUser: vi.fn(),
  oauth: {
    approveAuthorization: vi.fn(),
    denyAuthorization: vi.fn(),
  },
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: mockAuth })),
}));

import * as route from './route';

const ORIGIN = 'http://localhost:3000';
const AUTH_ID = 'auth_ID-123';
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback?code=abc&state=xyz';

function post(
  fields: Record<string, string> | null,
  headers: Record<string, string> = { origin: ORIGIN },
): NextRequest {
  const body = fields ? new URLSearchParams(fields).toString() : 'not-form';
  return new NextRequest(new URL('/oauth/consent/decision', ORIGIN), {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers },
    body,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('MCP_ENABLED', 'true');
  mockAuth.getSession.mockResolvedValue(createSessionResult());
  mockAuth.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } });
  mockAuth.oauth.approveAuthorization.mockResolvedValue({ data: { redirect_url: REDIRECT }, error: null });
  mockAuth.oauth.denyAuthorization.mockResolvedValue({
    data: { redirect_url: 'https://claude.ai/api/mcp/auth_callback?error=access_denied' },
    error: null,
  });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function expectNoDecision() {
  expect(mockAuth.oauth.approveAuthorization).not.toHaveBeenCalled();
  expect(mockAuth.oauth.denyAuthorization).not.toHaveBeenCalled();
}

describe('POST /oauth/consent/decision: 成功', () => {
  test('approve なら approveAuthorization（skipBrowserRedirect: true）を呼び，戻り先へ 303', async () => {
    const res = await route.POST(post({ authorization_id: AUTH_ID, decision: 'approve' }));

    expect(mockAuth.oauth.approveAuthorization).toHaveBeenCalledWith(AUTH_ID, { skipBrowserRedirect: true });
    expect(mockAuth.oauth.denyAuthorization).not.toHaveBeenCalled();
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(REDIRECT);
  });

  test('deny なら denyAuthorization（skipBrowserRedirect: true）を呼び，戻り先へ 303', async () => {
    const res = await route.POST(post({ authorization_id: AUTH_ID, decision: 'deny' }));

    expect(mockAuth.oauth.denyAuthorization).toHaveBeenCalledWith(AUTH_ID, { skipBrowserRedirect: true });
    expect(mockAuth.oauth.approveAuthorization).not.toHaveBeenCalled();
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toContain('error=access_denied');
  });

  test('Origin が無くても Sec-Fetch-Site: same-origin なら受け付ける', async () => {
    const res = await route.POST(
      post({ authorization_id: AUTH_ID, decision: 'approve' }, { 'sec-fetch-site': 'same-origin' }),
    );
    expect(res.status).toBe(303);
  });
});

describe('POST /oauth/consent/decision: 拒否', () => {
  test.each([undefined, 'false', ''])('MCP_ENABLED が %j なら 404（何もしない）', async (value) => {
    vi.stubEnv('MCP_ENABLED', value as unknown as string);

    const res = await route.POST(post({ authorization_id: AUTH_ID, decision: 'approve' }));

    expect(res.status).toBe(404);
    expectNoDecision();
    expect(mockAuth.getUser).not.toHaveBeenCalled();
  });

  test('別オリジンからの送信は 403', async () => {
    const res = await route.POST(
      post({ authorization_id: AUTH_ID, decision: 'approve' }, { origin: 'https://evil.example.com' }),
    );

    expect(res.status).toBe(403);
    expectNoDecision();
  });

  test('Origin が無く Sec-Fetch-Site が cross-site なら 403', async () => {
    const res = await route.POST(
      post({ authorization_id: AUTH_ID, decision: 'approve' }, { 'sec-fetch-site': 'cross-site' }),
    );
    expect(res.status).toBe(403);
    expectNoDecision();
  });

  test('Origin も Sec-Fetch-Site も無ければ 403', async () => {
    const res = await route.POST(post({ authorization_id: AUTH_ID, decision: 'approve' }, {}));
    expect(res.status).toBe(403);
    expectNoDecision();
  });

  test('未ログインなら 401（ログインへは転送しない）', async () => {
    mockAuth.getUser.mockResolvedValue({ data: { user: null } });

    const res = await route.POST(post({ authorization_id: AUTH_ID, decision: 'approve' }));

    expect(res.status).toBe(401);
    expect(res.headers.get('location')).toBeNull();
    expectNoDecision();
  });

  test.each(['', 'allow', 'APPROVE', 'yes'])('decision が %j なら 400', async (decision) => {
    const res = await route.POST(post({ authorization_id: AUTH_ID, decision }));

    expect(res.status).toBe(400);
    expect(await res.text()).toBe(OAUTH_CONSENT_MESSAGES.invalidRequest);
    expectNoDecision();
  });

  test('decision が無ければ 400', async () => {
    const res = await route.POST(post({ authorization_id: AUTH_ID }));
    expect(res.status).toBe(400);
    expectNoDecision();
  });

  test.each(['', '../admin', 'a/b', 'a'.repeat(129)])('authorization_id が %j なら 400', async (id) => {
    const res = await route.POST(post({ authorization_id: id, decision: 'approve' }));

    expect(res.status).toBe(400);
    expectNoDecision();
  });

  test('authorization_id が無ければ 400', async () => {
    const res = await route.POST(post({ decision: 'approve' }));
    expect(res.status).toBe(400);
    expectNoDecision();
  });

  test('Supabase がエラーを返したら 400（「確認できませんでした」）', async () => {
    mockAuth.oauth.approveAuthorization.mockResolvedValue({ data: null, error: { message: 'expired' } });

    const res = await route.POST(post({ authorization_id: AUTH_ID, decision: 'approve' }));

    expect(res.status).toBe(400);
    expect(await res.text()).toBe(OAUTH_CONSENT_MESSAGES.fetchFailed);
    expect(res.headers.get('location')).toBeNull();
  });

  test.each(['javascript:alert(1)', 'data:text/html,x', 'not a url'])(
    '戻り先が安全でない（%s）なら送らずに 400',
    async (redirect_url) => {
      mockAuth.oauth.approveAuthorization.mockResolvedValue({ data: { redirect_url }, error: null });

      const res = await route.POST(post({ authorization_id: AUTH_ID, decision: 'approve' }));

      expect(res.status).toBe(400);
      expect(res.headers.get('location')).toBeNull();
    },
  );

  test('エラー応答はキャッシュさせない', async () => {
    const res = await route.POST(post({ authorization_id: AUTH_ID, decision: 'x' }));
    expect(res.headers.get('cache-control')).toContain('no-store');
  });

  test('GET は提供しない（POST のみ）', () => {
    expect((route as Record<string, unknown>).GET).toBeUndefined();
  });
});
