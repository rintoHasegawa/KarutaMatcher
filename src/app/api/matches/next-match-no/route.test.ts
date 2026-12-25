// @vitest-environment node
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { makeRequest } from '@/test-utils/request';

import {
  createAuthUser,
  createAuthedMockClient,
  createMockSupabaseClient,
} from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));

import { GET } from './route';

const USER = createAuthUser();

function buildRequest(url: string): NextRequest {
  return makeRequest(url);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/matches/next-match-no', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await GET(buildRequest('http://localhost/api/matches/next-match-no?date=2026-04-01'));
    expect(res.status).toBe(401);
  });

  test('日付がなければ 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await GET(buildRequest('http://localhost/api/matches/next-match-no'));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('日付は必須です');
  });

  test('既存試合がなければ matchNo は 1', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: [] }] },
    });
    const res = await GET(buildRequest('http://localhost/api/matches/next-match-no?date=2026-04-01'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ matchNo: 1 });
  });

  test('既存試合の最大番号 + 1 を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: [{ match_no: 5 }] }] },
    });
    const res = await GET(buildRequest('http://localhost/api/matches/next-match-no?date=2026-04-01'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ matchNo: 6 });
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await GET(buildRequest('http://localhost/api/matches/next-match-no?date=2026-04-01'));
    expect(res.status).toBe(500);
  });
});

/** 期待: 実在する YYYY-MM-DD でなければ 400 で DB に問い合わせない */
describe('GET /api/matches/next-match-no の日付の検証', () => {
  test.each(['abc', '2026-02-31', '0000-01-01', '2026-4-1'])('date=%s は 400', async (date) => {
    const client = createAuthedMockClient(USER, { tables: { matches: [{ data: [] }] } });
    mockApiClient.current = client;

    const res = await GET(buildRequest(`http://localhost/api/matches/next-match-no?date=${date}`));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('日付の形式が不正です');
    expect(Object.keys(client.calls)).toEqual(['memberships']);
  });
});
