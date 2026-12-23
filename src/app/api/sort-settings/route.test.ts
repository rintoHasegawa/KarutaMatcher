// @vitest-environment node
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { API_MESSAGES } from '@/constants/messages';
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

import { GET, PATCH } from './route';

const USER = createAuthUser();
const MASTER = { ...USER, role: 'master' };

function buildRequest(init?: RequestInit): NextRequest {
  return makeRequest('http://localhost/api/sort-settings', init);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/sort-settings', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await GET();
    expect(res.status).toBe(401);
  });

  test('ソート順設定を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { organizations: [{ data: { sort_order: ['name', 'rank', 'grade'] } }] },
    });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sortOrder: ['name', 'rank', 'grade'] });
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { organizations: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await GET();
    expect(res.status).toBe(500);
  });
});

describe('PATCH /api/sort-settings', () => {
  const VALID_BODY = JSON.stringify({ sortOrder: ['rank', 'name', 'grade'] });

  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await PATCH(buildRequest({ method: 'PATCH', body: VALID_BODY }));
    expect(res.status).toBe(403);
  });

  // かるた会の設定変更は master 以上（SPEC_02「権限ごとの操作範囲」．Issue #163）
  test('editor は 403 で，organizations を更新しない', async () => {
    const client = createAuthedMockClient({ ...USER, role: 'editor' });
    mockApiClient.current = client;
    const res = await PATCH(buildRequest({ method: 'PATCH', body: VALID_BODY }));
    expect(res.status).toBe(403);
    expect(client.calls.organizations?.update).toBeUndefined();
  });

  test('ソート順が不正なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(MASTER);
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ sortOrder: ['name', 'name'] }) }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('ソート順が不正です');
  });

  test.each(['master', 'admin'])('%s は更新でき，success を返す', async (role) => {
    const client = createAuthedMockClient({ ...USER, role }, {
      tables: { organizations: [{ data: [{ id: USER.orgId }], error: null }] },
    });
    mockApiClient.current = client;
    const res = await PATCH(buildRequest({ method: 'PATCH', body: VALID_BODY }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(client.calls.organizations.update[0][0]).toEqual({ sort_order: ['rank', 'name', 'grade'] });
    expect(client.calls.organizations.eq[0]).toEqual(['id', USER.orgId]);
  });

  test('更新エラー時は 500 で，本文は定型文（DB のエラー文を含まない）', async () => {
    mockApiClient.current = createAuthedMockClient(MASTER, {
      tables: { organizations: [{ data: null, error: { message: 'fail: organizations_pkey' } }] },
    });
    const res = await PATCH(buildRequest({ method: 'PATCH', body: VALID_BODY }));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body).toEqual({ error: API_MESSAGES.unexpectedError });
    expect(JSON.stringify(body)).not.toContain('organizations_pkey');
  });

  // RLS で弾かれると Supabase はエラーを返さず 0 行更新になる．反映されていないのに成功を返さない
  test('organizations が 0 行更新なら 500（定型文）', async () => {
    mockApiClient.current = createAuthedMockClient(MASTER, {
      tables: { organizations: [{ data: [], error: null }] },
    });
    const res = await PATCH(buildRequest({ method: 'PATCH', body: VALID_BODY }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: API_MESSAGES.unexpectedError });
  });
});

/**
 * 期待（Issue #308）: 壊れた JSON・オブジェクトでないボディは 400「リクエストの形式が不正です」で，DB に書き込まない．
 * 認証・権限エラー（401・403）はボディの検証より先に返す
 */
describe('PATCH /api/sort-settings のボディの形式', () => {
  function send(raw: string) {
    return PATCH(makeRequest('http://localhost/api/sort-settings', { method: 'PATCH', body: raw }));
  }

  test.each([
    ['壊れた JSON', '{"a":'],
    ['空', ''],
    ['null', 'null'],
    ['配列', JSON.stringify([{ sortOrder: ['rank', 'name', 'grade'] }])],
  ])('ボディが %s なら 400 で書き込まない', async (_label, raw) => {
    const client = createAuthedMockClient(MASTER);
    mockApiClient.current = client;

    const res = await send(raw);

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('リクエストの形式が不正です');
    // 認証（memberships の読み取り）以外のテーブルに触れない
    expect(Object.keys(client.calls)).toEqual(['memberships']);
  });

  test('未認証なら 401，editor なら 403 を，壊れた JSON でも先に返す', async () => {
    mockApiClient.current = createMockSupabaseClient();
    expect((await send('{"a":')).status).toBe(401);

    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'editor' });
    expect((await send('{"a":')).status).toBe(403);
  });
});
