// @vitest-environment node
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { makeRequest } from '@/test-utils/request';

const mockAuth = vi.hoisted(() => ({
  exchangeCodeForSession: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: mockAuth })),
}));

import { GET } from './route';

function buildRequest(url: string): NextRequest {
  return makeRequest(url);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAuth.exchangeCodeForSession.mockResolvedValue({ error: null });
});

describe('GET /auth/callback', () => {
  test('code が無ければ exchange せず /login?error=auth へリダイレクトする', async () => {
    const res = await GET(buildRequest('http://localhost/auth/callback'));

    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe(
      'http://localhost/login?error=auth',
    );
    expect(mockAuth.exchangeCodeForSession).not.toHaveBeenCalled();
  });

  test('exchange 成功時は既定の /organizations へリダイレクトする', async () => {
    const res = await GET(
      buildRequest('http://localhost/auth/callback?code=abc123'),
    );

    expect(mockAuth.exchangeCodeForSession).toHaveBeenCalledWith('abc123');
    expect(res.status).toBe(307);
    // 既定の遷移先は複数かるた会対応でハブ（/organizations）に変更
    expect(res.headers.get('location')).toBe('http://localhost/organizations');
  });

  test('exchange 成功時は redirectTo クエリを尊重する', async () => {
    const res = await GET(
      buildRequest(
        'http://localhost/auth/callback?code=abc123&redirectTo=/players',
      ),
    );

    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe('http://localhost/players');
  });

  test('exchange がエラーを返したら /login?error=auth へ退避する', async () => {
    mockAuth.exchangeCodeForSession.mockResolvedValue({
      error: { message: 'invalid code' },
    });

    const res = await GET(
      buildRequest('http://localhost/auth/callback?code=bad'),
    );

    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toBe(
      'http://localhost/login?error=auth',
    );
  });

  // 仕様: SPEC_02「ログイン後の戻り先（redirectTo）」（Issue #265．オープンリダイレクト対策）
  describe('redirectTo はアプリ内のパスに限る', () => {
    test.each([
      ['/organizations', '/organizations'],
      [
        '/oauth/consent?authorization_id=abc',
        '/oauth/consent?authorization_id=abc',
      ],
      ['/o/abc/history', '/o/abc/history'],
    ])('正常なパス %s はそのまま戻る', async (value, expected) => {
      const res = await GET(
        buildRequest(
          `http://localhost/auth/callback?code=abc123&redirectTo=${encodeURIComponent(value)}`,
        ),
      );

      expect(res.status).toBe(307);
      expect(res.headers.get('location')).toBe(`http://localhost${expected}`);
    });

    test.each([
      ['@evil.example'],
      ['.evil.example'],
      ['//evil.example'],
      ['/\\evil.example'],
      ['https://evil.example'],
      ['/\t/evil.example'],
      ['/\n/evil.example'],
    ])(
      '不正な redirectTo %j はアプリのオリジンの /organizations へ置き換える',
      async (value) => {
        const res = await GET(
          buildRequest(
            `http://localhost/auth/callback?code=abc123&redirectTo=${encodeURIComponent(value)}`,
          ),
        );

        expect(mockAuth.exchangeCodeForSession).toHaveBeenCalledWith('abc123');
        expect(res.status).toBe(307);
        const location = new URL(res.headers.get('location') ?? '');
        expect(location.origin).toBe('http://localhost');
        expect(location.host).toBe('localhost');
        expect(location.pathname).toBe('/organizations');
      },
    );

    test('エンコードされていない生のクエリ（redirectTo=@evil.example）でも外部ホストへ飛ばない', async () => {
      const res = await GET(
        buildRequest(
          'http://localhost/auth/callback?code=abc123&redirectTo=@evil.example',
        ),
      );

      expect(res.headers.get('location')).toBe('http://localhost/organizations');
    });

    test('二重にエンコードされた値（%2F%2Fevil.example）は /organizations へ置き換える', async () => {
      const res = await GET(
        buildRequest(
          'http://localhost/auth/callback?code=abc123&redirectTo=%252F%252Fevil.example',
        ),
      );

      expect(res.headers.get('location')).toBe('http://localhost/organizations');
    });

    test.each([['/.//evil.example'], ['/a/../..//evil.example']])(
      '正規化で // になるパス %s でもアプリのオリジンから出ない',
      async (value) => {
        const res = await GET(
          buildRequest(
            `http://localhost/auth/callback?code=abc123&redirectTo=${encodeURIComponent(value)}`,
          ),
        );

        const location = new URL(res.headers.get('location') ?? '');
        expect(location.origin).toBe('http://localhost');
      },
    );

    test('不正な redirectTo でも code が無ければ /login?error=auth へ戻す', async () => {
      const res = await GET(
        buildRequest(
          'http://localhost/auth/callback?redirectTo=%2F%2Fevil.example',
        ),
      );

      expect(res.headers.get('location')).toBe(
        'http://localhost/login?error=auth',
      );
      expect(mockAuth.exchangeCodeForSession).not.toHaveBeenCalled();
    });

    test('不正な redirectTo でも交換失敗時は /login?error=auth へ戻す', async () => {
      mockAuth.exchangeCodeForSession.mockResolvedValue({
        error: { message: 'invalid code' },
      });

      const res = await GET(
        buildRequest(
          'http://localhost/auth/callback?code=bad&redirectTo=%2F%2Fevil.example',
        ),
      );

      expect(res.headers.get('location')).toBe(
        'http://localhost/login?error=auth',
      );
    });
  });
});
