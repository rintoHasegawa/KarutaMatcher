// @vitest-environment node
import { describe, expect, test } from 'vitest';

import { OAUTH_SCOPE_DESCRIPTIONS } from '@/constants/mcp';

import {
  describeScopes,
  isSafeRedirectUrl,
  isSameOriginRequest,
  isValidAuthorizationId,
} from './oauth-consent';

/**
 * 仕様（TECH_01「同意画面」「ファイル配置」oauth-consent.ts，SPEC_02「認証不要な公開エンドポイント」）:
 * - authorization_id の形の確認（英数字・ハイフン・アンダースコア．1〜128 文字）
 * - 決定の POST は同一オリジン（Origin．無ければ Sec-Fetch-Site: same-origin）だけ受け付ける
 * - 戻り先の確認，スコープの説明
 */

const ORIGIN = 'http://localhost:3000';

describe('isValidAuthorizationId', () => {
  test.each(['abc', 'ABC-def_123', 'a', 'a'.repeat(128), '0123456789'])(
    '%s は受け付ける',
    (id) => {
      expect(isValidAuthorizationId(id)).toBe(true);
    },
  );

  test.each([
    ['空文字', ''],
    ['129 文字', 'a'.repeat(129)],
    ['スラッシュ', 'abc/def'],
    ['パスの遡り', '../admin'],
    ['ドット', 'abc.def'],
    ['空白', 'abc def'],
    ['クエリ', 'abc?x=1'],
    ['エンコード済み', 'abc%2F'],
    ['日本語', 'あいう'],
    ['改行', 'abc\n'],
  ])('%s（%j）は受け付けない', (_label, id) => {
    expect(isValidAuthorizationId(id)).toBe(false);
  });

  test.each([null, undefined, 123, {}, ['abc']])('文字列でない値 %j は受け付けない', (v) => {
    expect(isValidAuthorizationId(v)).toBe(false);
  });
});

describe('isSameOriginRequest', () => {
  test('Origin がリクエストのオリジンと一致すれば受け付ける', () => {
    expect(isSameOriginRequest(new Headers({ origin: ORIGIN }), ORIGIN)).toBe(true);
  });

  test.each([
    'http://evil.example.com',
    'http://localhost:3001',
    'https://localhost:3000',
    'null',
    `${ORIGIN}.evil.com`,
  ])('Origin が %s なら拒否する', (origin) => {
    expect(isSameOriginRequest(new Headers({ origin }), ORIGIN)).toBe(false);
  });

  test('Origin が別オリジンなら Sec-Fetch-Site が same-origin でも拒否する', () => {
    const headers = new Headers({ origin: 'http://evil.example.com', 'sec-fetch-site': 'same-origin' });
    expect(isSameOriginRequest(headers, ORIGIN)).toBe(false);
  });

  test('Origin が無く Sec-Fetch-Site が same-origin なら受け付ける', () => {
    expect(isSameOriginRequest(new Headers({ 'sec-fetch-site': 'same-origin' }), ORIGIN)).toBe(true);
  });

  test.each(['cross-site', 'same-site', 'none'])(
    'Origin が無く Sec-Fetch-Site が %s なら拒否する',
    (site) => {
      expect(isSameOriginRequest(new Headers({ 'sec-fetch-site': site }), ORIGIN)).toBe(false);
    },
  );

  test('Origin も Sec-Fetch-Site も無ければ拒否する', () => {
    expect(isSameOriginRequest(new Headers(), ORIGIN)).toBe(false);
  });
});

describe('isSafeRedirectUrl', () => {
  test.each([
    'https://claude.ai/api/mcp/auth_callback?code=abc&state=xyz',
    'http://localhost:6274/oauth/callback?code=abc',
    'cursor://anysphere.cursor-mcp/oauth/callback?code=abc',
  ])('%s は送ってよい', (url) => {
    expect(isSafeRedirectUrl(url)).toBe(true);
  });

  test.each([
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
  ])('危険なスキーム %s には送らない', (url) => {
    expect(isSafeRedirectUrl(url)).toBe(false);
  });

  test.each(['', 'not a url', '/relative/path'])('URL として解釈できない %j には送らない', (url) => {
    expect(isSafeRedirectUrl(url)).toBe(false);
  });

  test.each([null, undefined, 1, {}])('文字列でない値 %j には送らない', (v) => {
    expect(isSafeRedirectUrl(v)).toBe(false);
  });
});

describe('describeScopes', () => {
  test('既知のスコープは日本語の説明にする', () => {
    expect(describeScopes('openid email')).toEqual([
      { scope: 'openid', description: OAUTH_SCOPE_DESCRIPTIONS.openid },
      { scope: 'email', description: OAUTH_SCOPE_DESCRIPTIONS.email },
    ]);
  });

  test('Supabase が対応するスコープ（openid・email・profile・phone・offline_access）はすべて説明がある', () => {
    for (const s of ['openid', 'email', 'profile', 'phone', 'offline_access']) {
      const [d] = describeScopes(s);
      expect(d.description).not.toBe(s);
      expect(d.description.length).toBeGreaterThan(0);
    }
  });

  test('知らないスコープは名前のまま出す', () => {
    expect(describeScopes('custom:write')).toEqual([{ scope: 'custom:write', description: 'custom:write' }]);
  });

  test('連続・前後の空白は無視する', () => {
    expect(describeScopes('  openid   profile  ').map((s) => s.scope)).toEqual(['openid', 'profile']);
  });

  test('空文字なら空の一覧', () => {
    expect(describeScopes('')).toEqual([]);
  });
});
