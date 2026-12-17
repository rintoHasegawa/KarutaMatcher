// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { GET as GET_NESTED, OPTIONS as OPTIONS_NESTED } from './api/mcp/route';
import { GET, OPTIONS } from './route';

/**
 * 仕様（SPEC_02「認証不要な公開エンドポイント」，TECH_01「ファイル配置」「環境変数」）:
 * - /.well-known/oauth-protected-resource と /.well-known/oauth-protected-resource/api/mcp の両方で
 *   resource = <オリジン>/api/mcp，authorization_servers = [<SUPABASE_URL>/auth/v1]，resource_name のみを返す
 * - CORS を許可する
 * - MCP_ENABLED が "true" でなければ 404
 * - オリジンはリクエストの URL から作る（X-Forwarded-Host から推定しない）
 */

const ORIGIN = 'https://karuta-matcher.netlify.app';
const SUPABASE_URL = 'https://abc.supabase.co';

const routes = [
  ['/.well-known/oauth-protected-resource', GET, OPTIONS],
  ['/.well-known/oauth-protected-resource/api/mcp', GET_NESTED, OPTIONS_NESTED],
] as const;

function get(path: string, headers: Record<string, string> = {}) {
  return new NextRequest(new URL(path, ORIGIN), { headers });
}

beforeEach(() => {
  vi.stubEnv('MCP_ENABLED', 'true');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', SUPABASE_URL);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe.each(routes)('%s', (path, getHandler, optionsHandler) => {
  test('保護リソースのメタデータを返す（resource・authorization_servers・resource_name のみ）', async () => {
    const res = getHandler(get(path));

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.resource).toBe(`${ORIGIN}/api/mcp`);
    expect(body.authorization_servers).toEqual([`${SUPABASE_URL}/auth/v1`]);
    expect(body.resource_name).toBe('KarutaMatcher');
    // 秘密情報・設定値を返さない
    const text = JSON.stringify(body);
    expect(text).not.toMatch(/key|secret|token_endpoint|service_role/i);
  });

  test('CORS を許可する', () => {
    const res = getHandler(get(path));
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });

  test('X-Forwarded-Host を名乗っても resource のオリジンは変わらない', async () => {
    const res = getHandler(get(path, { 'x-forwarded-host': 'evil.example.com' }));
    const body = await res.json();
    expect(body.resource).toBe(`${ORIGIN}/api/mcp`);
  });

  test('OPTIONS（プリフライト）は CORS を許可する', () => {
    const res = optionsHandler();
    expect(res.status).toBeLessThan(300);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });

  test.each([undefined, 'false', '', 'TRUE'])('MCP_ENABLED が %j なら GET・OPTIONS は 404', (value) => {
    vi.stubEnv('MCP_ENABLED', value as unknown as string);
    expect(getHandler(get(path)).status).toBe(404);
    expect(optionsHandler().status).toBe(404);
  });
});
