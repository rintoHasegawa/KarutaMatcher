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

describe('GET /api/statistics', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await GET(buildRequest('http://localhost/api/statistics'));
    expect(res.status).toBe(401);
  });

  test('matches 取得エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await GET(buildRequest('http://localhost/api/statistics'));
    expect(res.status).toBe(500);
  });

  test('players 取得エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        matches: [{ data: [] }],
        players: [{ data: null, error: { message: 'fail' } }],
      },
    });
    const res = await GET(buildRequest('http://localhost/api/statistics'));
    expect(res.status).toBe(500);
  });

  test('正常時は統計データ（配列）を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        matches: [{ data: [] }],
        players: [{ data: [] }],
      },
    });
    const res = await GET(buildRequest('http://localhost/api/statistics?active=active'));
    expect(res.status).toBe(200);
    expect(Array.isArray(await res.json())).toBe(true);
  });

  // Issue #165: 対戦数が同じ相手の並び等が読み込むたびに変わらないよう，対戦データの取得順を固定する
  test('対戦データを日付降順 → 試合番号降順 → id 昇順で取得する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        matches: [{ data: [] }],
        players: [{ data: [] }],
      },
    });
    mockApiClient.current = client;
    const res = await GET(buildRequest('http://localhost/api/statistics'));
    expect(res.status).toBe(200);
    expect(client.calls['matches'].order).toEqual([
      ['date', { ascending: false }],
      ['match_no', { ascending: false }],
      ['id', { ascending: true }],
    ]);
  });
});
