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

describe('GET /api/match-rests', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await GET(buildRequest('http://localhost/api/match-rests'));
    expect(res.status).toBe(401);
  });

  test('休み履歴を返す', async () => {
    const rests = [{ player_id: 'p1', date: '2026-04-01', match_no: 1 }];
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { match_rests: [{ data: rests }] },
    });
    const res = await GET(buildRequest('http://localhost/api/match-rests'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(rests);
  });

  test('date_from フィルタ付きでも 200', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { match_rests: [{ data: [] }] },
    });
    const res = await GET(buildRequest('http://localhost/api/match-rests?date_from=2026-01-01'));
    expect(res.status).toBe(200);
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { match_rests: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await GET(buildRequest('http://localhost/api/match-rests'));
    expect(res.status).toBe(500);
  });
});
