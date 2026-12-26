// @vitest-environment node
import { AuthApiError } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { createClient } from '@/lib/supabase/server';
import { makeRequest } from '@/test-utils/request';

import { GET } from './route';

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));
// 本物の redirect と同じく，例外で処理を打ち切る
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT ${path}`);
  },
}));

const exchangeCodeForSession = vi.fn();

beforeEach(() => {
  exchangeCodeForSession.mockReset().mockResolvedValue({ data: {}, error: null });
  vi.mocked(createClient).mockResolvedValue({ auth: { exchangeCodeForSession } } as never);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

const callback = (query: string) =>
  GET(makeRequest(`https://personal.example/auth/callback${query}`));

describe('GET /auth/callback', () => {
  test('コードをセッションに交換して，成績へ送る', async () => {
    await expect(callback('?code=abc')).rejects.toThrow(/^REDIRECT \/$/);
    expect(exchangeCodeForSession.mock.calls).toEqual([['abc']]);
  });

  test.each(['', '?code=', '?error=access_denied'])(
    'コードが無ければ（"%s"），交換せずにログイン画面へ戻して失敗を知らせる',
    async (query) => {
      await expect(callback(query)).rejects.toThrow(/^REDIRECT \/login\?error=auth$/);
      expect(exchangeCodeForSession).not.toHaveBeenCalled();
    },
  );

  test('交換に失敗したら，ログイン画面へ戻して失敗を知らせる', async () => {
    exchangeCodeForSession.mockResolvedValue({
      data: {},
      error: new AuthApiError('invalid flow state', 400, 'flow_state_expired'),
    });
    await expect(callback('?code=abc')).rejects.toThrow(/^REDIRECT \/login\?error=auth$/);
  });

  test('URL に戻り先を書かれても，外部へ送らない', async () => {
    await expect(
      callback(
        '?code=abc&next=https://evil.example&redirectTo=//evil.example&redirect_to=//evil.example',
      ),
    ).rejects.toThrow(/^REDIRECT \/$/);
  });
});
