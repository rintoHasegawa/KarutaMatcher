// @vitest-environment node
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { createMcpSupabaseClient } from './supabase';

/**
 * 仕様（TECH_01「MCP サーバーでのトークンの扱い」「ファイル配置」supabase.ts）:
 * anon キーと利用者本人のトークンで DB を呼ぶ。service role キーは使わない
 */

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://supabase.test');
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anon-key');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', 'service-role-key');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test('DB 関数を，anon キーと本人のトークンで呼ぶ（service role キーを送らない）', async () => {
  const fetchMock = vi.fn<typeof fetch>(async () => Response.json(null));
  vi.stubGlobal('fetch', fetchMock);

  await createMcpSupabaseClient('user-token').rpc('mcp_record_match_results', { p_org_id: 'o', p_results: [] });

  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0];
  const headers = new Headers(init?.headers);
  expect(String(url)).toBe('http://supabase.test/rest/v1/rpc/mcp_record_match_results');
  expect(headers.get('authorization')).toBe('Bearer user-token');
  expect(headers.get('apikey')).toBe('anon-key');
  expect(JSON.stringify([...headers])).not.toContain('service-role-key');
});
