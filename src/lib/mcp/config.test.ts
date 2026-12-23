// @vitest-environment node
import { afterEach, describe, expect, test, vi } from 'vitest';

import { isMcpEnabled, mcpResourceUrl, supabaseAuthIssuer } from './config';

/**
 * 仕様（TECH_01「環境変数」）:
 * - MCP_ENABLED が "true" のときだけ有効（未設定・それ以外は無効）
 * - 認可サーバーの URL は NEXT_PUBLIC_SUPABASE_URL に /auth/v1 を付けたもの
 * - MCP サーバーの URL はリクエストのオリジン + /api/mcp
 */

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('isMcpEnabled', () => {
  test('MCP_ENABLED が "true" なら有効', () => {
    vi.stubEnv('MCP_ENABLED', 'true');
    expect(isMcpEnabled()).toBe(true);
  });

  test('未設定なら無効（既定は無効）', () => {
    vi.stubEnv('MCP_ENABLED', undefined as unknown as string);
    expect(isMcpEnabled()).toBe(false);
  });

  test.each(['', 'false', 'TRUE', 'True', '1', 'yes', ' true', 'true '])(
    '"%s" は無効',
    (value) => {
      vi.stubEnv('MCP_ENABLED', value);
      expect(isMcpEnabled()).toBe(false);
    },
  );
});

describe('supabaseAuthIssuer', () => {
  test('Supabase の URL に /auth/v1 を付ける', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://abc.supabase.co');
    expect(supabaseAuthIssuer()).toBe('https://abc.supabase.co/auth/v1');
  });

  test('末尾のスラッシュがあっても二重にしない', () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'http://127.0.0.1:54321/');
    expect(supabaseAuthIssuer()).toBe('http://127.0.0.1:54321/auth/v1');
  });
});

describe('mcpResourceUrl', () => {
  test('オリジンに /api/mcp を付ける', () => {
    expect(mcpResourceUrl('https://karuta-matcher.netlify.app')).toBe(
      'https://karuta-matcher.netlify.app/api/mcp',
    );
  });
});
