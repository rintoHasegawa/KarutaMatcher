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
});
