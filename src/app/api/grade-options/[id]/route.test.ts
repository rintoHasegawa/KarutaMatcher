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

import { EDIT_CONFLICT_MESSAGES } from '@/constants/messages';
import { PATCH, DELETE } from './route';

const USER = createAuthUser();

/** x-org-id のかるた会が使う区分テンプレートの取得結果（organizations の先頭の応答） */
const ORG_TEMPLATE = { data: { grade_template_id: 't1' }, error: null };

// ID は UUID の形（route はパスの ID が UUID の形でないとき 404 を返す）
const OPTION_ID = '00000000-0000-4000-8000-0000000000b1';
const OTHER_ORG_OPTION = '00000000-0000-4000-8000-0000000000b9';

function buildRequest(init?: RequestInit): NextRequest {
  return makeRequest(`http://localhost/api/grade-options/${OPTION_ID}`, init);
}

function makeParams(id = OPTION_ID) {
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
    const updated = { id: OPTION_ID, label: 'B級' };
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
      tables: { organizations: [ORG_TEMPLATE], grade_options: [{ data: [{ id: OPTION_ID }], error: null }] },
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
      tables: { organizations: [ORG_TEMPLATE], grade_options: [{ data: { id: OPTION_ID, label: 'B級' } }] },
    });
    mockApiClient.current = client;

    const res = await PATCH(patchRequest(), makeParams(OPTION_ID));

    expect(res.status).toBe(200);
    expect(client.calls.organizations.eq).toContainEqual(['id', 'org-A']);
    expect(client.calls.grade_options.eq).toContainEqual(['id', OPTION_ID]);
    expect(client.calls.grade_options.eq).toContainEqual(['template_id', 't1']);
  });

  test('DELETE は x-org-id のかるた会のテンプレートと id で絞り込んで削除する', async () => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: { organizations: [ORG_TEMPLATE], grade_options: [{ data: [{ id: OPTION_ID }] }] },
    });
    mockApiClient.current = client;

    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams(OPTION_ID));

    expect(res.status).toBe(200);
    expect(client.calls.organizations.eq).toContainEqual(['id', 'org-A']);
    expect(client.calls.grade_options.eq).toContainEqual(['id', OPTION_ID]);
    expect(client.calls.grade_options.eq).toContainEqual(['template_id', 't1']);
  });

  test('PATCH でかるた会にテンプレートが未設定なら 404 で，grade_options を更新しない', async () => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: { organizations: [{ data: { grade_template_id: null } }] },
    });
    mockApiClient.current = client;

    const res = await PATCH(patchRequest(), makeParams(OPTION_ID));

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe(NOT_FOUND);
    expect(client.calls.grade_options?.update ?? []).toHaveLength(0);
  });

  test('DELETE でかるた会にテンプレートが未設定なら 404 で，grade_options を削除しない', async () => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: { organizations: [{ data: { grade_template_id: null } }] },
    });
    mockApiClient.current = client;

    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams(OPTION_ID));

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe(NOT_FOUND);
    expect(client.calls.grade_options?.delete ?? []).toHaveLength(0);
  });

  test('PATCH で別の会の id（絞り込みで 0 件）なら 404', async () => {
    mockApiClient.current = createAuthedMockClient(ORG_USER, {
      tables: { organizations: [ORG_TEMPLATE], grade_options: [{ data: null, error: null }] },
    });

    const res = await PATCH(patchRequest(), makeParams(OTHER_ORG_OPTION));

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

    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams(OTHER_ORG_OPTION));

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe(NOT_FOUND);
  });

  test('かるた会のテンプレート取得でエラーなら PATCH / DELETE とも 500 で，grade_options を操作しない', async () => {
    const patchClient = createAuthedMockClient(ORG_USER, {
      tables: { organizations: [{ data: null, error: { message: 'fail' } }] },
    });
    mockApiClient.current = patchClient;
    const patchRes = await PATCH(patchRequest(), makeParams(OPTION_ID));
    expect(patchRes.status).toBe(500);
    expect(patchClient.calls.grade_options).toBeUndefined();

    const deleteClient = createAuthedMockClient(ORG_USER, {
      tables: { organizations: [{ data: null, error: { message: 'fail' } }] },
    });
    mockApiClient.current = deleteClient;
    const deleteRes = await DELETE(buildRequest({ method: 'DELETE' }), makeParams(OPTION_ID));
    expect(deleteRes.status).toBe(500);
    expect(deleteClient.calls.grade_options).toBeUndefined();
  });
});

/**
 * 仕様（SPEC_02「マルチテナント」）: パスの ID が UUID の形でないときも 404（DB に問い合わせない）．
 */
describe('/api/grade-options/[id] のパスの ID の形式', () => {
  test.each([
    ['PATCH', () => PATCH(buildRequest({ method: 'PATCH', body: JSON.stringify({ label: 'B級' }) }), makeParams('g1'))],
    ['DELETE', () => DELETE(buildRequest({ method: 'DELETE' }), makeParams('g1'))],
  ])('%s はパスの ID が UUID の形でなければ 404「区分選択肢が見つかりません」', async (_label, call) => {
    const client = createAuthedMockClient(USER, {
      tables: { organizations: [ORG_TEMPLATE], grade_options: [{ data: [{ id: OPTION_ID }] }] },
    });
    mockApiClient.current = client;

    const res = await call();

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe('区分選択肢が見つかりません');
    expect(client.calls.organizations).toBeUndefined();
    expect(client.calls.grade_options).toBeUndefined();
  });
});

/**
 * 期待（Issue #308）: 壊れた JSON・オブジェクトでないボディは 400「リクエストの形式が不正です」で，DB に書き込まない．
 * 認証・権限エラー（401・403）と，UUID の形でない ID の 404はボディの検証より先に返す
 */
describe('PATCH /api/grade-options/[id] のボディの形式', () => {
  function send(raw: string, id?: string) {
    return PATCH(makeRequest(`http://localhost/api/grade-options/${OPTION_ID}`, { method: 'PATCH', body: raw }), makeParams(id));
  }

  test.each([
    ['壊れた JSON', '{"a":'],
    ['空', ''],
    ['null', 'null'],
    ['配列', JSON.stringify([{ label: 'B級' }])],
  ])('ボディが %s なら 400 で書き込まない', async (_label, raw) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;

    const res = await send(raw);

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('リクエストの形式が不正です');
    // 認証（memberships の読み取り）以外のテーブルに触れない
    expect(Object.keys(client.calls)).toEqual(['memberships']);
  });

  test('未認証なら 401，viewer なら 403 を，壊れた JSON でも先に返す', async () => {
    mockApiClient.current = createMockSupabaseClient();
    expect((await send('{"a":')).status).toBe(401);

    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    expect((await send('{"a":')).status).toBe(403);
  });

  test('ID が UUID の形でなければ壊れた JSON でも 404', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    expect((await send('{"a":', 'not-a-uuid')).status).toBe(404);
  });
});

/**
 * 仕様（Issue #258）: expectedLabel（編集を始めたときの名前）を付けると，ほかの人が先に別の名前に変えていたときは
 * 409 で何も書かず，今の名前を返す．比較と更新の間にほかの保存が挟まっても上書きしない（UPDATE の条件に付ける）．
 */
describe('PATCH /api/grade-options/[id] の保存の衝突（expectedLabel 付き）', () => {
  async function save(body: Record<string, unknown>, responses: unknown[]) {
    const client = createAuthedMockClient(USER, {
      tables: { organizations: [ORG_TEMPLATE], grade_options: responses.map((data) => ({ data })) },
    });
    mockApiClient.current = client;
    const res = await PATCH(buildRequest({ method: 'PATCH', body: JSON.stringify(body) }), makeParams());
    return { res, client };
  }

  test('名前が変わっていなければ更新し，UPDATE の条件に変更前の名前を付ける', async () => {
    const { res, client } = await save({ label: '大人', expectedLabel: '社会人' }, [{ id: OPTION_ID, label: '大人' }]);
    expect(res.status).toBe(200);
    expect(client.calls.grade_options.update).toEqual([[{ label: '大人' }]]);
    expect(client.calls.grade_options.eq).toContainEqual(['label', '社会人']);
  });

  test('先に別の名前に変えられていたら 409 で，今の名前を返す（更新は条件に合わず 0 件）', async () => {
    const { res, client } = await save({ label: '大人', expectedLabel: '社会人' }, [
      null,
      { id: OPTION_ID, label: '一般' },
    ]);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: EDIT_CONFLICT_MESSAGES.changedByOthers, current: '一般' });
    expect(client.calls.grade_options.update).toHaveLength(1);
    // 読み直しも，この会のテンプレートで絞り込む（別の会の区分の名前を返さない）
    expect(client.calls.grade_options.eq.filter(([column]) => column === 'template_id')).toEqual([
      ['template_id', 't1'],
      ['template_id', 't1'],
    ]);
  });

  test('先に同じ名前に変えられていたら，衝突にせず 200', async () => {
    const { res } = await save({ label: '大人', expectedLabel: '社会人' }, [null, { id: OPTION_ID, label: '大人' }]);
    expect(res.status).toBe(200);
  });

  test('名前を変えずに保存したら，ほかの人の変更を戻さず今の名前を返す', async () => {
    const current = { id: OPTION_ID, label: '一般' };
    const { res } = await save({ label: '社会人', expectedLabel: '社会人' }, [null, current]);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(current);
  });

  test('削除されていたら 404', async () => {
    const { res } = await save({ label: '大人', expectedLabel: '社会人' }, [null, null]);
    expect(res.status).toBe(404);
  });

  test('expectedLabel が文字列でなければ 400 で，何も書かない', async () => {
    const { res, client } = await save({ label: '大人', expectedLabel: 1 }, [{ id: OPTION_ID }]);
    expect(res.status).toBe(400);
    expect(client.calls.grade_options).toBeUndefined();
  });

  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await PATCH(
      buildRequest({ method: 'PATCH', body: JSON.stringify({ label: '大人', expectedLabel: '社会人' }) }),
      makeParams(),
    );
    expect(res.status).toBe(403);
  });
});
