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

import { PATCH, DELETE } from './route';

const USER = createAuthUser();

/** x-org-id のかるた会が使う区分テンプレートの取得結果（organizations の先頭の応答） */
const ORG_TEMPLATE = { data: { grade_template_id: 't1' }, error: null };

function buildRequest(init?: RequestInit): NextRequest {
  return makeRequest('http://localhost/api/grade-options/g1', init);
}

function makeParams(id = 'g1') {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('PATCH /api/grade-options/[id]', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await PATCH(buildRequest({ method: 'PATCH', body: '{}' }), makeParams());
    expect(res.status).toBe(401);
  });

  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ label: 'B級' }) }),
      makeParams(),
    );
    expect(res.status).toBe(403);
  });

  test('区分名が空なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ label: '  ' }) }),
      makeParams(),
    );
    expect(res.status).toBe(400);
  });

  test('正常時は更新結果を返す', async () => {
    const updated = { id: 'g1', label: 'B級' };
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { organizations: [ORG_TEMPLATE], grade_options: [{ data: updated }] },
    });
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ label: 'B級' }) }),
      makeParams(),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(updated);
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { organizations: [ORG_TEMPLATE], grade_options: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ label: 'B級' }) }),
      makeParams(),
    );
    expect(res.status).toBe(500);
  });
});

describe('DELETE /api/grade-options/[id]', () => {
  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(403);
  });

  test('正常時は success を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { organizations: [ORG_TEMPLATE], grade_options: [{ data: [{ id: 'g1' }], error: null }] },
    });
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { organizations: [ORG_TEMPLATE], grade_options: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());
    expect(res.status).toBe(500);
  });
});

/**
 * 仕様（SPEC_02「マルチテナント」）:
 * org_id を持たない grade_options は，対象かるた会のテンプレートの template_id で絞り込む（RLS だけに頼らない）．
 * 別の会の行は「見つからない」として 404，更新・削除で対象が 0 件のときも 404．
 */
describe('/api/grade-options/[id] の対象かるた会による絞り込み', () => {
  const ORG_USER = createAuthUser({ orgId: 'org-A' });
  const NOT_FOUND = '区分選択肢が見つかりません';

  function patchRequest() {
    return buildRequest({ method: 'PATCH', body: JSON.stringify({ label: 'B級' }) });
  }

  test('PATCH は x-org-id のかるた会のテンプレートと id で絞り込んで更新する', async () => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: { organizations: [ORG_TEMPLATE], grade_options: [{ data: { id: 'g1', label: 'B級' } }] },
    });
    mockApiClient.current = client;

    const res = await PATCH(patchRequest(), makeParams('g1'));

    expect(res.status).toBe(200);
    expect(client.calls.organizations.eq).toContainEqual(['id', 'org-A']);
    expect(client.calls.grade_options.eq).toContainEqual(['id', 'g1']);
    expect(client.calls.grade_options.eq).toContainEqual(['template_id', 't1']);
  });

  test('DELETE は x-org-id のかるた会のテンプレートと id で絞り込んで削除する', async () => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: { organizations: [ORG_TEMPLATE], grade_options: [{ data: [{ id: 'g1' }] }] },
    });
    mockApiClient.current = client;

    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams('g1'));

    expect(res.status).toBe(200);
    expect(client.calls.organizations.eq).toContainEqual(['id', 'org-A']);
    expect(client.calls.grade_options.eq).toContainEqual(['id', 'g1']);
    expect(client.calls.grade_options.eq).toContainEqual(['template_id', 't1']);
  });

  test('PATCH でかるた会にテンプレートが未設定なら 404 で，grade_options を更新しない', async () => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: { organizations: [{ data: { grade_template_id: null } }] },
    });
    mockApiClient.current = client;

    const res = await PATCH(patchRequest(), makeParams('g1'));

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe(NOT_FOUND);
    expect(client.calls.grade_options?.update ?? []).toHaveLength(0);
  });

  test('DELETE でかるた会にテンプレートが未設定なら 404 で，grade_options を削除しない', async () => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: { organizations: [{ data: { grade_template_id: null } }] },
    });
    mockApiClient.current = client;

    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams('g1'));

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe(NOT_FOUND);
    expect(client.calls.grade_options?.delete ?? []).toHaveLength(0);
  });

  test('PATCH で別の会の id（絞り込みで 0 件）なら 404', async () => {
    mockApiClient.current = createAuthedMockClient(ORG_USER, {
      tables: { organizations: [ORG_TEMPLATE], grade_options: [{ data: null, error: null }] },
    });

    const res = await PATCH(patchRequest(), makeParams('other-org-option'));

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe(NOT_FOUND);
  });

  test.each([
    ['空配列', []],
    ['null', null],
  ])('DELETE で別の会の id（絞り込みで 0 件: %s）なら 404', async (_label, data) => {
    mockApiClient.current = createAuthedMockClient(ORG_USER, {
      tables: { organizations: [ORG_TEMPLATE], grade_options: [{ data, error: null }] },
    });

    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams('other-org-option'));

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe(NOT_FOUND);
  });

  test('かるた会のテンプレート取得でエラーなら PATCH / DELETE とも 500 で，grade_options を操作しない', async () => {
    const patchClient = createAuthedMockClient(ORG_USER, {
      tables: { organizations: [{ data: null, error: { message: 'fail' } }] },
    });
    mockApiClient.current = patchClient;
    const patchRes = await PATCH(patchRequest(), makeParams('g1'));
    expect(patchRes.status).toBe(500);
    expect(patchClient.calls.grade_options).toBeUndefined();

    const deleteClient = createAuthedMockClient(ORG_USER, {
      tables: { organizations: [{ data: null, error: { message: 'fail' } }] },
    });
    mockApiClient.current = deleteClient;
    const deleteRes = await DELETE(buildRequest({ method: 'DELETE' }), makeParams('g1'));
    expect(deleteRes.status).toBe(500);
    expect(deleteClient.calls.grade_options).toBeUndefined();
  });
});
