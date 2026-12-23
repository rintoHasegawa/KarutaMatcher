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

import { PUT } from './route';

const USER = createAuthUser();

/** 区分選択肢の ID（API は UUID の形の ID だけを受け付けるため，テストの ID も UUID の形にする） */
const G1 = '00000000-0000-4000-8000-000000000001';
const G2 = '00000000-0000-4000-8000-000000000002';
const G3 = '00000000-0000-4000-8000-000000000003';
const GA = '00000000-0000-4000-8000-00000000000a';
const GB = '00000000-0000-4000-8000-00000000000b';
const GC = '00000000-0000-4000-8000-00000000000c';
/** 別のかるた会のテンプレートの選択肢 ID */
const OTHER_ORG_OPTION = '00000000-0000-4000-8000-0000000000ff';
const X1 = '00000000-0000-4000-8000-0000000000e1';
const X2 = '00000000-0000-4000-8000-0000000000e2';

/** x-org-id のかるた会が使う区分テンプレートの取得結果（organizations の先頭の応答） */
const ORG_TEMPLATE = { data: { grade_template_id: 't1' }, error: null };

/** 所有確認（その会のテンプレートの選択肢か）の select が返す行 */
function ownedRows(ids: string[]) {
  return { data: ids.map((id) => ({ id })), error: null };
}

function buildRequest(body: unknown): NextRequest {
  return makeRequest('http://localhost/api/grade-options/reorder', {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('PUT /api/grade-options/reorder', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await PUT(buildRequest({ orderedIds: [G1] }));
    expect(res.status).toBe(401);
  });

  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await PUT(buildRequest({ orderedIds: [G1] }));
    expect(res.status).toBe(403);
  });

  test('並び順データが空配列なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildRequest({ orderedIds: [] }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('並び順データが不正です');
  });

  test('正常時は success を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        organizations: [ORG_TEMPLATE],
        grade_options: [ownedRows([G1, G2, G3]), { data: null, error: null }],
      },
    });
    const res = await PUT(buildRequest({ orderedIds: [G1, G2, G3] }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });

  test('各 id に配列順の sort_order（1始まり）を割り当てて更新する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        organizations: [ORG_TEMPLATE],
        grade_options: [ownedRows([GA, GB, GC]), { data: null, error: null }],
      },
    });
    mockApiClient.current = client;

    await PUT(buildRequest({ orderedIds: [GC, GA, GB] }));

    const updates = client.calls.grade_options.update ?? [];
    const idEqs = (client.calls.grade_options.eq ?? []).filter((e) => e[0] === 'id');
    expect(updates.length).toBe(3);
    // i 番目の update は sort_order=i+1、対応する eq('id', orderedIds[i])
    expect(updates.map((u) => (u[0] as { sort_order: number }).sort_order)).toEqual([1, 2, 3]);
    expect(idEqs.map((e) => e[1])).toEqual([GC, GA, GB]);
  });

  test('更新エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        organizations: [ORG_TEMPLATE],
        grade_options: [ownedRows([G1, G2]), { data: null, error: { message: 'fail' } }],
      },
    });
    const res = await PUT(buildRequest({ orderedIds: [G1, G2] }));
    expect(res.status).toBe(500);
  });
});

/**
 * 仕様（SPEC_02「マルチテナント」）:
 * org_id を持たない grade_options は，対象かるた会のテンプレートの template_id で絞り込む（RLS だけに頼らない）．
 * 別の会の行は「見つからない」として 404．
 * 重複 ID は並び順データとして不正（400「並び順データが不正です」．ユーザー判断で追加された仕様）．
 */
describe('PUT /api/grade-options/reorder の対象かるた会による絞り込み', () => {
  const ORG_USER = createAuthUser({ orgId: 'org-A' });
  const NOT_FOUND = '区分選択肢が見つかりません';

  test('x-org-id のかるた会のテンプレートで全 ID の所有を確認し，各 update も template_id で絞り込む', async () => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: {
        organizations: [ORG_TEMPLATE],
        grade_options: [ownedRows([G1, G2]), { data: null, error: null }],
      },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ orderedIds: [G1, G2] }));

    expect(res.status).toBe(200);
    expect(client.calls.organizations.eq).toContainEqual(['id', 'org-A']);
    const ins = client.calls.grade_options.in ?? [];
    expect(ins).toHaveLength(1);
    expect([...(ins[0][1] as string[])].sort()).toEqual([G1, G2]);
    // 所有確認 1 回 + update 2 回の，いずれも template_id で絞り込む
    const templateEqs = (client.calls.grade_options.eq ?? []).filter((e) => e[0] === 'template_id');
    expect(templateEqs).toEqual([
      ['template_id', 't1'],
      ['template_id', 't1'],
      ['template_id', 't1'],
    ]);
    expect(client.calls.grade_options.update).toHaveLength(2);
  });

  test('一部が別の会の id（所有確認で件数が足りない）なら 404 で，update を 1 回も呼ばない', async () => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: {
        organizations: [ORG_TEMPLATE],
        grade_options: [ownedRows([G1, G2]), { data: null, error: null }],
      },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ orderedIds: [G1, OTHER_ORG_OPTION, G2] }));

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe(NOT_FOUND);
    expect(client.calls.grade_options.update ?? []).toHaveLength(0);
  });

  test('全てが別の会の id（所有確認で 0 件）なら 404 で，update を呼ばない', async () => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: { organizations: [ORG_TEMPLATE], grade_options: [ownedRows([])] },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ orderedIds: [X1, X2] }));

    expect(res.status).toBe(404);
    expect(client.calls.grade_options.update ?? []).toHaveLength(0);
  });

  test('かるた会にテンプレートが未設定なら 404 で，grade_options を操作しない', async () => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: { organizations: [{ data: { grade_template_id: null } }] },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ orderedIds: [G1] }));

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe(NOT_FOUND);
    expect(client.calls.grade_options).toBeUndefined();
  });

  test('かるた会のテンプレート取得でエラーなら 500 で，grade_options を操作しない', async () => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: { organizations: [{ data: null, error: { message: 'fail' } }] },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ orderedIds: [G1] }));

    expect(res.status).toBe(500);
    expect(client.calls.grade_options).toBeUndefined();
  });

  test('所有確認の取得でエラーなら 500 で，update を呼ばない', async () => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: { organizations: [ORG_TEMPLATE], grade_options: [{ data: null, error: { message: 'fail' } }] },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ orderedIds: [G1] }));

    expect(res.status).toBe(500);
    expect(client.calls.grade_options.update ?? []).toHaveLength(0);
  });

  test('orderedIds に重複があれば 400「並び順データが不正です」で，DB を操作しない', async () => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: { organizations: [ORG_TEMPLATE], grade_options: [ownedRows([G1, G2])] },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ orderedIds: [G1, G2, G1] }));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('並び順データが不正です');
    expect(client.calls.grade_options).toBeUndefined();
  });
});

/**
 * 仕様（SPEC_02「マルチテナント」）:
 * 入力で受け取る参照 ID が UUID の形でない場合も 400 を返し，DB に問い合わせない（Issue #175）．
 * 本 API のエラー文言は「並び順データが不正です」．
 */
describe('PUT /api/grade-options/reorder の UUID の形のチェック', () => {
  const ORG_USER = createAuthUser({ orgId: 'org-A' });

  test.each([
    ['UUID の形でない文字列', [G1, 'not-a-uuid']],
    ['数値', [G1, 123]],
    ['null', [G1, null]],
    ['オブジェクト', [G1, { id: G2 }]],
    ['空文字', ['']],
    ['桁が足りない UUID', ['00000000-0000-4000-8000-00000000001']],
    ['前後に空白のある UUID', [` ${G1}`]],
    ['16 進数でない文字を含む UUID', ['00000000-0000-4000-8000-00000000000g']],
  ])('orderedIds に%sを含むと 400 で，organizations・grade_options に問い合わせない', async (_label, orderedIds) => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: {
        organizations: [ORG_TEMPLATE],
        grade_options: [ownedRows([G1, G2]), { data: null, error: null }],
      },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ orderedIds }));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('並び順データが不正です');
    expect(client.calls.organizations).toBeUndefined();
    expect(client.calls.grade_options).toBeUndefined();
  });

  test.each([
    ['文字列', 'not-an-array'],
    ['オブジェクト', { 0: G1 }],
    ['null', null],
  ])('orderedIds が配列でない（%s）と 400 で，DB に問い合わせない', async (_label, orderedIds) => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: { organizations: [ORG_TEMPLATE], grade_options: [ownedRows([G1])] },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ orderedIds }));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('並び順データが不正です');
    expect(client.calls.organizations).toBeUndefined();
    expect(client.calls.grade_options).toBeUndefined();
  });

  test('orderedIds が無いと 400 で，DB に問い合わせない', async () => {
    const client = createAuthedMockClient(ORG_USER);
    mockApiClient.current = client;

    const res = await PUT(buildRequest({}));

    expect(res.status).toBe(400);
    expect(client.calls.organizations).toBeUndefined();
    expect(client.calls.grade_options).toBeUndefined();
  });

  test('大文字の UUID は受け付けて並び替える', async () => {
    const upperA = GA.toUpperCase();
    const upperB = GB.toUpperCase();
    const client = createAuthedMockClient(ORG_USER, {
      tables: {
        organizations: [ORG_TEMPLATE],
        grade_options: [ownedRows([upperA, upperB]), { data: null, error: null }],
      },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ orderedIds: [upperB, upperA] }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    const idEqs = (client.calls.grade_options.eq ?? []).filter((e) => e[0] === 'id');
    expect(idEqs.map((e) => e[1])).toEqual([upperB, upperA]);
  });

  test('UUID の形の ID と形でない ID が混在すると 400 で，update を 1 回も呼ばない', async () => {
    const client = createAuthedMockClient(ORG_USER, {
      tables: {
        organizations: [ORG_TEMPLATE],
        grade_options: [ownedRows([G1, G2]), { data: null, error: null }],
      },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ orderedIds: [G1, G2, 'g3'] }));

    expect(res.status).toBe(400);
    expect(client.calls.grade_options).toBeUndefined();
  });
});

/**
 * 期待（Issue #308）: 壊れた JSON・オブジェクトでないボディは 400「リクエストの形式が不正です」で，DB に書き込まない．
 * 認証・権限エラー（401・403）はボディの検証より先に返す
 */
describe('PUT /api/grade-options/reorder のボディの形式', () => {
  function send(raw: string) {
    return PUT(makeRequest('http://localhost/api/grade-options/reorder', { method: 'PUT', body: raw }));
  }

  test.each([
    ['壊れた JSON', '{"a":'],
    ['空', ''],
    ['null', 'null'],
    ['配列', JSON.stringify([{ orderedIds: [G1] }])],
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
});
