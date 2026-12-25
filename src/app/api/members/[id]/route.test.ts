// @vitest-environment node
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { MEMBER_MESSAGES } from '@/constants/messages';
import { makeRequest } from '@/test-utils/request';

import {
  createAccessToken,
  createAuthUser,
  createAuthedMockClient,
  createMockSupabaseClient,
  createSessionResult,
  type QueryResult,
} from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));
const mockAdminClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => mockAdminClient.current),
}));

import { createAdminClient } from '@/lib/supabase/admin';
import { PATCH, DELETE } from './route';

const USER = createAuthUser({ role: 'master' });

// 対象メンバーの ID は UUID の形（route はパスの ID が UUID の形でないとき 404 を返す）
const MEMBER_ID = '00000000-0000-4000-8000-0000000000c2';

function buildRequest(id: string, init?: RequestInit): NextRequest {
  return makeRequest(`http://localhost/api/members/${id}`, init);
}

function makeParams(id: string) {
  return { params: Promise.resolve({ id }) };
}

/** 対象行の先読み（maybeSingle）の結果: 指定ロールの editor / viewer 行が自分の会にある */
function targetRow(role: string = 'editor'): QueryResult {
  return { data: { role }, error: null };
}

/** 先読みの結果のあと，更新・削除の結果を返す service role クライアント */
function adminWith(mutateResult: QueryResult, target: QueryResult = targetRow()) {
  return createMockSupabaseClient({ tables: { memberships: [target, mutateResult] } });
}

/**
 * 権限の変更（DB 関数 change_member_role）を呼べる service role クライアント
 * @param rpcError - DB 関数が拒否したときのエラー（null なら成功）
 * @param current - currentRole の照合で読む，相手の今の所属
 */
function roleAdmin(rpcError: { message: string } | null = null, current: QueryResult = targetRow()) {
  return Object.assign(createMockSupabaseClient({ tables: { memberships: [current] } }), {
    rpc: vi.fn().mockResolvedValue({ data: null, error: rpcError }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAdminClient.current = createMockSupabaseClient();
});

describe('PATCH /api/members/[id]', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await PATCH(buildRequest(MEMBER_ID, { method: 'PATCH', body: '{}' }), makeParams(MEMBER_ID));
    expect(res.status).toBe(401);
  });

  // service role で書くため DB の「OAuth は書き込み不可」が効かず，API で止めないと読み取り専用の制限を抜けられる
  test('AI クライアント（OAuth）のトークンなら，master でも 401 で何も書き込まない', async () => {
    const client = createAuthedMockClient(USER);
    client.auth.getSession.mockResolvedValue(createSessionResult(createAccessToken({ client_id: 'x' })));
    mockApiClient.current = client;
    const admin = roleAdmin();
    mockAdminClient.current = admin;

    const res = await PATCH(
      buildRequest(MEMBER_ID, { method: 'PATCH', body: JSON.stringify({ role: 'viewer' }) }),
      makeParams(MEMBER_ID),
    );

    expect(res.status).toBe(401);
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(admin.rpc).not.toHaveBeenCalled();
    expect(client.calls).toEqual({});
  });

  test('editor は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'editor' });
    const res = await PATCH(
      buildRequest(MEMBER_ID, { method: 'PATCH', body: JSON.stringify({ role: 'viewer' }) }),
      makeParams(MEMBER_ID),
    );
    expect(res.status).toBe(403);
  });

  test('権限が不正なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PATCH(
      buildRequest(MEMBER_ID, { method: 'PATCH', body: JSON.stringify({ role: 'admin' }) }),
      makeParams(MEMBER_ID),
    );
    expect(res.status).toBe(400);
  });

  test('正常時は success を返し、アクティブ org・操作者・対象を DB 関数に渡す', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const admin = roleAdmin();
    mockAdminClient.current = admin;
    const res = await PATCH(
      buildRequest(MEMBER_ID, { method: 'PATCH', body: JSON.stringify({ role: 'viewer' }) }),
      makeParams(MEMBER_ID),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(admin.rpc.mock.calls).toEqual([
      ['change_member_role', { p_org_id: USER.orgId, p_actor_id: USER.id, p_user_id: MEMBER_ID, p_role: 'viewer' }],
    ]);
    // 確認と更新は DB 関数の 1 回の呼び出しで行い，memberships を直接書き換えない
    expect(admin.from).not.toHaveBeenCalled();
  });

  test('DB 関数の想定外のエラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    mockAdminClient.current = roleAdmin({ message: 'fail' });
    const res = await PATCH(
      buildRequest(MEMBER_ID, { method: 'PATCH', body: JSON.stringify({ role: 'viewer' }) }),
      makeParams(MEMBER_ID),
    );
    expect(res.status).toBe(500);
  });
});

describe('DELETE /api/members/[id]', () => {
  test('editor は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'editor' });
    const res = await DELETE(buildRequest(MEMBER_ID, { method: 'DELETE' }), makeParams(MEMBER_ID));
    expect(res.status).toBe(403);
  });

  test('自分自身の削除は 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await DELETE(buildRequest('user-1', { method: 'DELETE' }), makeParams('user-1'));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('自分自身は削除できません');
  });

  test('正常時はその org の membership のみ削除し、auth ユーザーは削除しない', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const admin = adminWith({ data: [{ user_id: MEMBER_ID }], error: null });
    mockAdminClient.current = admin;
    const res = await DELETE(buildRequest(MEMBER_ID, { method: 'DELETE' }), makeParams(MEMBER_ID));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    // 削除は対象ユーザー かつ アクティブ org の membership に限定される
    expect(admin.calls.memberships.delete).toEqual([[]]);
    expect(admin.calls.memberships.eq).toContainEqual(['user_id', MEMBER_ID]);
    expect(admin.calls.memberships.eq).toContainEqual(['org_id', USER.orgId]);
    // 多所属対応のため auth ユーザー自体（＝他 org の membership）は削除しない
    expect(admin.auth.admin.deleteUser).not.toHaveBeenCalled();
  });

  test('membership 削除エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    mockAdminClient.current = adminWith({ data: null, error: { message: 'fail' } });
    const res = await DELETE(buildRequest(MEMBER_ID, { method: 'DELETE' }), makeParams(MEMBER_ID));
    expect(res.status).toBe(500);
  });
});

/**
 * 仕様（SPEC_02「マルチテナント」）: メンバーの権限変更・削除（/api/members/[id]）は対象かるた会の org_id で絞り込み，
 * 対象が 0 件（別の会のメンバー・存在しない・既に外された）・パスのユーザー ID が UUID の形でないときは 404．
 * 仕様（SPEC_02「マスターの昇格・降格」「ログインユーザーと選手の結びつけ」）: 削除できるのは editor / viewer だけで，
 * 選手を設定できる相手も editor / viewer（と自分自身）だけである．ほかの master / admin の行は 403．
 * 権限の変更は DB 関数で行うため，下の「権限の変更」で確かめる．
 */
describe('/api/members/[id] の対象 0 件・ID の形式', () => {
  const rolePatch = (id: string) =>
    PATCH(buildRequest(id, { method: 'PATCH', body: JSON.stringify({ role: 'viewer' }) }), makeParams(id));
  const patchCall = (id: string) =>
    PATCH(buildRequest(id, { method: 'PATCH', body: JSON.stringify({ playerId: null }) }), makeParams(id));
  const deleteCall = (id: string) => DELETE(buildRequest(id, { method: 'DELETE' }), makeParams(id));

  describe.each([
    [
      'PATCH（選手だけの変更）',
      patchCall,
      { master: MEMBER_MESSAGES.masterPlayerForbidden, admin: MEMBER_MESSAGES.masterPlayerForbidden },
    ],
    ['DELETE', deleteCall, { master: MEMBER_MESSAGES.masterDeleteForbidden, admin: MEMBER_MESSAGES.adminProtected }],
  ])('%s', (_label, call, forbidden) => {
    test.each([
      ['UUID の形でない文字列', 'not-a-uuid'],
      ['桁が足りない UUID 風の文字列', '00000000-0000-4000-8000-00000000c2'],
      ['空文字', ''],
    ])('パスの ID が %s なら 404「メンバーが見つかりません」で DB に問い合わせない', async (_desc, id) => {
      mockApiClient.current = createAuthedMockClient(USER);
      const admin = createMockSupabaseClient({
        tables: { memberships: [{ data: [{ user_id: id }], error: null }] },
      });
      mockAdminClient.current = admin;

      const res = await call(id);

      expect(res.status).toBe(404);
      expect((await res.json()).error).toBe('メンバーが見つかりません');
      expect(admin.from).not.toHaveBeenCalled();
    });

    test('大文字の UUID も UUID の形として受け付ける', async () => {
      const upper = MEMBER_ID.toUpperCase();
      mockApiClient.current = createAuthedMockClient(USER);
      const admin = adminWith({ data: [{ user_id: upper }], error: null });
      mockAdminClient.current = admin;

      const res = await call(upper);

      expect(res.status).toBe(200);
      expect(admin.calls.memberships.eq).toContainEqual(['user_id', upper]);
    });

    test.each([
      ['空配列', []],
      ['null', null],
    ])('先読みで対象が見つかっても，更新・削除が 0 件（data が %s）なら 404「メンバーが見つかりません」', async (_desc, data) => {
      // 先読みと更新・削除の間に外された・master に昇格された場合
      mockApiClient.current = createAuthedMockClient(USER);
      const admin = adminWith({ data, error: null });
      mockAdminClient.current = admin;

      const res = await call(MEMBER_ID);

      expect(res.status).toBe(404);
      expect((await res.json()).error).toBe('メンバーが見つかりません');
      // 0 件の判定は，対象かるた会で絞り込んだ上での件数による
      expect(admin.calls.memberships.eq).toContainEqual(['user_id', MEMBER_ID]);
      expect(admin.calls.memberships.eq).toContainEqual(['org_id', USER.orgId]);
    });

    test('先読みで対象が自分の会に無い（存在しない）なら 404 で，更新・削除しない', async () => {
      mockApiClient.current = createAuthedMockClient(USER);
      const admin = adminWith({ data: [{ user_id: MEMBER_ID }], error: null }, { data: null, error: null });
      mockAdminClient.current = admin;

      const res = await call(MEMBER_ID);

      expect(res.status).toBe(404);
      expect((await res.json()).error).toBe('メンバーが見つかりません');
      expect(admin.from).toHaveBeenCalledTimes(1);
      expect(admin.calls.memberships.update).toBeUndefined();
      expect(admin.calls.memberships.delete).toBeUndefined();
      // 先読みも対象かるた会で絞り込む
      expect(admin.calls.memberships.eq).toEqual([
        ['user_id', MEMBER_ID],
        ['org_id', USER.orgId],
      ]);
    });

    test('別の会のメンバーの ID（自分の会では 0 件）は存在を明かさず 404', async () => {
      const otherOrgMember = '00000000-0000-4000-8000-0000000000f9';
      mockApiClient.current = createAuthedMockClient(USER);
      const admin = adminWith({ data: [{ user_id: otherOrgMember }], error: null }, { data: null, error: null });
      mockAdminClient.current = admin;

      const res = await call(otherOrgMember);

      expect(res.status).toBe(404);
      expect((await res.json()).error).toBe('メンバーが見つかりません');
      expect(admin.from).toHaveBeenCalledTimes(1);
    });

    test.each(['master', 'admin'] as const)(
      '対象が %s なら 403 で理由を返し，更新・削除しない',
      async (role) => {
        mockApiClient.current = createAuthedMockClient(USER);
        const admin = adminWith({ data: [{ user_id: MEMBER_ID }], error: null }, targetRow(role));
        mockAdminClient.current = admin;

        const res = await call(MEMBER_ID);

        expect(res.status).toBe(403);
        expect((await res.json()).error).toBe(forbidden[role]);
        expect(admin.from).toHaveBeenCalledTimes(1);
        expect(admin.calls.memberships.update).toBeUndefined();
        expect(admin.calls.memberships.delete).toBeUndefined();
        expect(admin.auth.admin.deleteUser).not.toHaveBeenCalled();
      },
    );

    test.each(['master', 'admin'])('操作者が admin でも対象が %s なら 403', async (role) => {
      mockApiClient.current = createAuthedMockClient({ ...USER, role: 'admin' });
      const admin = adminWith({ data: [{ user_id: MEMBER_ID }], error: null }, targetRow(role));
      mockAdminClient.current = admin;

      const res = await call(MEMBER_ID);

      expect(res.status).toBe(403);
      expect(admin.calls.memberships.update).toBeUndefined();
      expect(admin.calls.memberships.delete).toBeUndefined();
    });

    test.each(['editor', 'viewer'])('対象が %s なら成功する', async (role) => {
      mockApiClient.current = createAuthedMockClient(USER);
      const admin = adminWith({ data: [{ user_id: MEMBER_ID }], error: null }, targetRow(role));
      mockAdminClient.current = admin;

      const res = await call(MEMBER_ID);

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ success: true });
      expect(admin.from).toHaveBeenCalledTimes(2);
    });

    test('更新・削除もロールを editor / viewer に絞る（先読み後に master へ昇格された行を変えない）', async () => {
      mockApiClient.current = createAuthedMockClient(USER);
      const admin = adminWith({ data: [{ user_id: MEMBER_ID }], error: null });
      mockAdminClient.current = admin;

      const res = await call(MEMBER_ID);

      expect(res.status).toBe(200);
      expect(admin.calls.memberships.in).toHaveLength(1);
      const [column, roles] = admin.calls.memberships.in[0] as [string, string[]];
      expect(column).toBe('role');
      expect([...roles].sort()).toEqual(['editor', 'viewer']);
    });

    test('先読みでエラーなら 500 で，更新・削除しない', async () => {
      mockApiClient.current = createAuthedMockClient(USER);
      const admin = adminWith({ data: [{ user_id: MEMBER_ID }], error: null }, { data: null, error: { message: 'fail' } });
      mockAdminClient.current = admin;

      const res = await call(MEMBER_ID);

      expect(res.status).toBe(500);
      expect(admin.calls.memberships.update).toBeUndefined();
      expect(admin.calls.memberships.delete).toBeUndefined();
    });

    test('更新・削除した行を返させる（件数で 0 件を判定するため select を付ける）', async () => {
      mockApiClient.current = createAuthedMockClient(USER);
      const admin = adminWith({ data: [{ user_id: MEMBER_ID }], error: null });
      mockAdminClient.current = admin;

      const res = await call(MEMBER_ID);

      expect(res.status).toBe(200);
      // 1 回目は先読み（role），2 回目は更新・削除した行（user_id）
      expect(admin.calls.memberships.select).toEqual([['role'], ['user_id']]);
    });
  });

  test.each(['not-a-uuid', '00000000-0000-4000-8000-00000000c2', ''])(
    'PATCH（権限の変更）: パスの ID が「%s」なら 404 で DB に問い合わせない',
    async (id) => {
      mockApiClient.current = createAuthedMockClient(USER);
      const admin = roleAdmin();
      mockAdminClient.current = admin;

      const res = await rolePatch(id);

      expect(res.status).toBe(404);
      expect((await res.json()).error).toBe('メンバーが見つかりません');
      expect(admin.from).not.toHaveBeenCalled();
      expect(admin.rpc).not.toHaveBeenCalled();
    },
  );

  test.each([
    ['admin', 'admin'],
    ['未指定', undefined],
    ['null', null],
    ['文字列でない値', ['editor']],
    ['未知の値', 'owner'],
  ])('PATCH: 不正な role（%s）の 400 は UUID の判定より先に返る', async (_desc, role) => {
    mockApiClient.current = createAuthedMockClient(USER);
    const admin = createMockSupabaseClient();
    mockAdminClient.current = admin;

    const res = await PATCH(
      buildRequest('not-a-uuid', { method: 'PATCH', body: JSON.stringify({ role }) }),
      makeParams('not-a-uuid'),
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('権限が不正です');
    expect(admin.from).not.toHaveBeenCalled();
  });

  test('DELETE: 自分自身の削除の 400 は UUID の判定より先に返る', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const admin = createMockSupabaseClient();
    mockAdminClient.current = admin;

    const res = await deleteCall(USER.id);

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('自分自身は削除できません');
    expect(admin.from).not.toHaveBeenCalled();
  });

  test('DELETE: 0 件のときも auth ユーザーは削除しない', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const admin = adminWith({ data: [], error: null });
    mockAdminClient.current = admin;

    const res = await deleteCall(MEMBER_ID);

    expect(res.status).toBe(404);
    expect(admin.auth.admin.deleteUser).not.toHaveBeenCalled();
  });
});

describe('/api/members/[id] の変更履歴の操作者', () => {
  test.each(['PATCH', 'DELETE'] as const)('%s は service role のクライアントに操作者（自分）と操作 ID を渡す', async (method) => {
    mockApiClient.current = createAuthedMockClient(USER);
    mockAdminClient.current =
      method === 'PATCH' ? roleAdmin() : adminWith({ data: [{ user_id: MEMBER_ID }], error: null });
    const res =
      method === 'PATCH'
        ? await PATCH(
            buildRequest(MEMBER_ID, { method: 'PATCH', body: JSON.stringify({ role: 'viewer' }) }),
            makeParams(MEMBER_ID),
          )
        : await DELETE(buildRequest(MEMBER_ID, { method: 'DELETE' }), makeParams(MEMBER_ID));
    expect(res.status).toBe(200);
    expect(createAdminClient).toHaveBeenCalledWith({
      actorId: USER.id,
      operationId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
    });
  });
});

/**
 * 期待（Issue #308）: 壊れた JSON・オブジェクトでないボディは 400「リクエストの形式が不正です」で，DB に書き込まない．
 * 認証・権限エラー（401・403）はボディの検証より先に返す
 */
describe('PATCH /api/members/[id] のボディの形式', () => {
  function send(raw: string) {
    return PATCH(makeRequest(`http://localhost/api/members/${MEMBER_ID}`, { method: 'PATCH', body: raw }), makeParams(MEMBER_ID));
  }

  test.each([
    ['壊れた JSON', '{"a":'],
    ['空', ''],
    ['null', 'null'],
    ['配列', JSON.stringify([{ role: 'viewer' }])],
  ])('ボディが %s なら 400 で書き込まない', async (_label, raw) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;

    const res = await send(raw);

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('リクエストの形式が不正です');
    // 認証（memberships の読み取り）以外のテーブルに触れない
    expect(Object.keys(client.calls)).toEqual(['memberships']);
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  test('未認証なら 401，editor なら 403 を，壊れた JSON でも先に返す', async () => {
    mockApiClient.current = createMockSupabaseClient();
    expect((await send('{"a":')).status).toBe(401);

    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'editor' });
    expect((await send('{"a":')).status).toBe(403);
  });
});

/**
 * 仕様（SPEC_02「ログインユーザーと選手の結びつけ」）: 設定できるのは master / admin だけで，相手は editor / viewer と
 * 自分自身に限る．選べるのは同じかるた会の，ゲストでも削除済みでもない選手（違えば 400）で，他のメンバーに設定済みなら 409
 */
describe('PATCH /api/members/[id] の選手の設定', () => {
  const SELF = createAuthUser({ role: 'master', id: '00000000-0000-4000-8000-0000000000c1' });
  const PLAYER_ID = '00000000-0000-4000-8000-0000000000a1';
  const FOUND: QueryResult = { data: { is_guest: false } };
  const UPDATED: QueryResult = { data: [{ user_id: MEMBER_ID }] };

  /** 選手の検証で読む 選手・その選手に結びついたメンバー の結果を仕込む */
  function setup({
    player = FOUND,
    linked = { data: null },
    admin = adminWith(UPDATED),
  }: { player?: QueryResult; linked?: QueryResult; admin?: ReturnType<typeof createMockSupabaseClient> } = {}) {
    const client = createAuthedMockClient(SELF, { tables: { players: [player], memberships: [linked] } });
    mockApiClient.current = client;
    mockAdminClient.current = admin;
    return { client, admin };
  }

  function patch(id: string, body: unknown) {
    return PATCH(buildRequest(id, { method: 'PATCH', body: JSON.stringify(body) }), makeParams(id));
  }

  test.each([
    ['選手だけ', { playerId: PLAYER_ID }, { player_id: PLAYER_ID }],
    ['null で解除', { playerId: null }, { player_id: null }],
  ])('%s: 指定した項目だけを更新する', async (_label, body, expected) => {
    const { admin } = setup();

    const res = await patch(MEMBER_ID, body);

    expect(res.status).toBe(200);
    expect(admin.calls.memberships.update).toEqual([[expected]]);
    expect(admin.calls.memberships.eq).toContainEqual(['org_id', SELF.orgId]);
  });

  test.each([
    ['権限も選手も無い', '{}'],
    ['JSON でない', 'not json'],
    ['オブジェクトでない', '[]'],
  ])('本文が%s なら 400 で更新しない', async (_label, body) => {
    const { admin } = setup();
    const res = await PATCH(buildRequest(MEMBER_ID, { method: 'PATCH', body }), makeParams(MEMBER_ID));
    expect(res.status).toBe(400);
    expect(admin.from).not.toHaveBeenCalled();
  });

  test.each(['editor', 'viewer'])('%s は自分の選手も設定できず 403', async (role) => {
    mockApiClient.current = createAuthedMockClient({ ...SELF, role });
    const admin = adminWith(UPDATED);
    mockAdminClient.current = admin;

    expect((await patch(SELF.id, { playerId: PLAYER_ID })).status).toBe(403);
    expect(admin.from).not.toHaveBeenCalled();
  });

  test.each(['master', 'admin'])('ほかの %s の選手は 403 で更新しない', async (role) => {
    const { admin } = setup({ admin: adminWith(UPDATED, targetRow(role)) });
    expect((await patch(MEMBER_ID, { playerId: PLAYER_ID })).status).toBe(403);
    expect(admin.calls.memberships.update).toBeUndefined();
  });

  test('自分（master）の選手は設定できる．更新は master / admin の行に絞る', async () => {
    const { admin } = setup({
      admin: createMockSupabaseClient({ tables: { memberships: [{ data: [{ user_id: SELF.id }] }] } }),
    });

    const res = await patch(SELF.id, { playerId: PLAYER_ID });

    expect(res.status).toBe(200);
    expect(admin.calls.memberships.update).toEqual([[{ player_id: PLAYER_ID }]]);
    expect(admin.calls.memberships.eq).toContainEqual(['user_id', SELF.id]);
    const [column, roles] = admin.calls.memberships.in[0] as [string, string[]];
    expect(column).toBe('role');
    expect([...roles].sort()).toEqual(['admin', 'master']);
  });

  test.each([
    ['選手', PLAYER_ID],
    ['未設定（null）', null],
  ])('権限と%sを同時に指定すると，DB 関数の 1 回の呼び出しで両方を渡す', async (_label, playerId) => {
    const admin = roleAdmin();
    setup({ admin });

    const res = await patch(MEMBER_ID, { role: 'viewer', playerId });

    expect(res.status).toBe(200);
    expect(admin.rpc.mock.calls).toEqual([
      [
        'change_member_role',
        {
          p_org_id: SELF.orgId,
          p_actor_id: SELF.id,
          p_user_id: MEMBER_ID,
          p_role: 'viewer',
          p_set_player: true,
          p_player_id: playerId,
        },
      ],
    ]);
    expect(admin.calls.memberships?.update).toBeUndefined();
  });

  test('権限と同時に指定した選手が不正なら 400 で，権限も変えない', async () => {
    const admin = roleAdmin();
    setup({ admin, player: { data: { is_guest: true } } });

    const res = await patch(MEMBER_ID, { role: 'viewer', playerId: PLAYER_ID });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(MEMBER_MESSAGES.invalidPlayer);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test.each<[string, unknown, QueryResult]>([
    ['UUID の形でない文字列', 'abc', FOUND],
    ['空文字', '', FOUND],
    ['文字列でない値', 123, FOUND],
    ['見つからない選手', PLAYER_ID, { data: null }],
    ['ゲスト', PLAYER_ID, { data: { is_guest: true } }],
  ])('選手の指定が%s なら 400 で更新しない', async (_label, playerId, player) => {
    const { admin } = setup({ player });
    const res = await patch(MEMBER_ID, { playerId });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(MEMBER_MESSAGES.invalidPlayer);
    expect(admin.calls.memberships.update).toBeUndefined();
  });

  test('選手はこの会の削除済みでない行から探す（別の会・削除済みは見つからない扱い）', async () => {
    const { client } = setup();
    await patch(MEMBER_ID, { playerId: PLAYER_ID });
    expect(client.calls.players.eq).toEqual(
      expect.arrayContaining([
        ['id', PLAYER_ID],
        ['org_id', SELF.orgId],
      ]),
    );
    expect(client.calls.players.is).toEqual([['deleted_at', null]]);
  });

  test('他のメンバーに設定済みの選手は 409，本人に設定済みなら成功する', async () => {
    const { admin } = setup({ linked: { data: { user_id: SELF.id } } });
    const res = await patch(MEMBER_ID, { playerId: PLAYER_ID });
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(MEMBER_MESSAGES.playerTaken);
    expect(admin.calls.memberships.update).toBeUndefined();

    setup({ linked: { data: { user_id: MEMBER_ID } } });
    expect((await patch(MEMBER_ID, { playerId: PLAYER_ID })).status).toBe(200);
  });

  test.each([
    ['一意制約', 'duplicate key value violates unique constraint "memberships_player_id_key"', 409],
    ['選べない選手のトリガー', 'membership_player_not_selectable', 400],
    ['複合外部キー', 'violates foreign key constraint "memberships_player_fkey"', 400],
  ])('検証の後に DB の%sで拒否されたら，500 でなく入力の誤りとして返す', async (_label, message, status) => {
    setup({ admin: adminWith({ data: null, error: { message } }) });
    expect((await patch(MEMBER_ID, { playerId: PLAYER_ID })).status).toBe(status);

    // 権限と同時に変えたとき（DB 関数の中の更新が拒否される）も同じ
    setup({ admin: roleAdmin({ message }) });
    expect((await patch(MEMBER_ID, { role: 'viewer', playerId: PLAYER_ID })).status).toBe(status);
  });
});

/** 仕様（SPEC_02「マスターの昇格・降格」） */
describe('PATCH /api/members/[id] の権限の変更', () => {
  const ACTOR_ID = '00000000-0000-4000-8000-0000000000c1';

  function setup(admin = roleAdmin(), actorRole = 'master') {
    mockApiClient.current = createAuthedMockClient({ ...USER, id: ACTOR_ID, role: actorRole });
    mockAdminClient.current = admin;
    return admin;
  }

  function patch(id: string, body: unknown) {
    return PATCH(buildRequest(id, { method: 'PATCH', body: JSON.stringify(body) }), makeParams(id));
  }

  test.each(
    ['master', 'admin'].flatMap((actor) => ['master', 'editor', 'viewer'].map((role) => [actor, role] as const)),
  )('%s は %s への変更を行える', async (actor, role) => {
    const admin = setup(roleAdmin(), actor);

    const res = await patch(MEMBER_ID, { role });

    expect(res.status).toBe(200);
    expect(admin.rpc).toHaveBeenCalledTimes(1);
    expect(admin.rpc.mock.calls[0][1]).toMatchObject({ p_user_id: MEMBER_ID, p_role: role });
  });

  test('自分の権限も変えられる（マスターを降りる）', async () => {
    const admin = setup();

    const res = await patch(ACTOR_ID, { role: 'editor' });

    expect(res.status).toBe(200);
    expect(admin.rpc.mock.calls[0][1]).toMatchObject({ p_actor_id: ACTOR_ID, p_user_id: ACTOR_ID, p_role: 'editor' });
  });

  test.each(['editor', 'viewer'])('%s は 403 で，DB 関数を呼ばない', async (actor) => {
    const admin = setup(roleAdmin(), actor);
    expect((await patch(MEMBER_ID, { role: 'master' })).status).toBe(403);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test('admin への変更は 400 で，DB 関数を呼ばない', async () => {
    const admin = setup();
    const res = await patch(MEMBER_ID, { role: 'admin' });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('権限が不正です');
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test.each([
    ['待つ間に操作者が降格された', 'member_role_actor_forbidden', 403, MEMBER_MESSAGES.manageForbidden],
    ['相手がメンバーでない', 'member_role_target_not_found', 404, MEMBER_MESSAGES.notFound],
    ['相手が admin', 'member_role_admin_protected', 403, MEMBER_MESSAGES.adminProtected],
    ['ほかの master の選手の変更', 'member_role_player_protected', 403, MEMBER_MESSAGES.masterPlayerForbidden],
    ['master が 0 人になる', 'member_role_last_master', 409, MEMBER_MESSAGES.lastMaster],
  ])('DB 関数の拒否: %s（%s）なら %i', async (_label, raised, status, message) => {
    setup(roleAdmin({ message: raised }));
    const res = await patch(MEMBER_ID, { role: 'editor' });
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ error: message });
  });

  describe('currentRole（画面が見ていた変更前の権限）', () => {
    test.each([
      ['未知の値', 'owner'],
      ['空文字', ''],
      ['null', null],
      ['文字列でない値', 1],
      ['配列', ['editor']],
    ])('%s なら 400 で，照合も変更もしない', async (_label, currentRole) => {
      const admin = setup();
      const res = await patch(MEMBER_ID, { role: 'viewer', currentRole });
      expect(res.status).toBe(400);
      expect(admin.from).not.toHaveBeenCalled();
      expect(admin.rpc).not.toHaveBeenCalled();
    });

    test.each([
      ['editor のつもりが master になっていた', 'editor', 'master'],
      ['master のつもりが viewer になっていた', 'master', 'viewer'],
      ['admin のつもりが editor になっていた', 'admin', 'editor'],
    ])('%s なら 409 で，DB 関数を呼ばない', async (_label, currentRole, actual) => {
      const admin = setup(roleAdmin(null, targetRow(actual)));

      const res = await patch(MEMBER_ID, { role: 'viewer', currentRole });

      expect(res.status).toBe(409);
      expect((await res.json()).error).toBe(MEMBER_MESSAGES.roleChangedByOther);
      expect(admin.rpc).not.toHaveBeenCalled();
      // 照合するのは，アクティブ org での相手の所属
      expect(admin.from).toHaveBeenCalledTimes(1);
      expect(admin.calls.memberships.select).toEqual([['role']]);
      expect(admin.calls.memberships.eq).toEqual([
        ['user_id', MEMBER_ID],
        ['org_id', USER.orgId],
      ]);
    });

    test.each(['master', 'editor', 'viewer'])('今の権限（%s）と同じなら変更する', async (currentRole) => {
      const admin = setup(roleAdmin(null, targetRow(currentRole)));
      expect((await patch(MEMBER_ID, { role: 'viewer', currentRole })).status).toBe(200);
      expect(admin.rpc).toHaveBeenCalledTimes(1);
      // 画面の申告は DB 関数に渡さない
      expect(admin.rpc.mock.calls[0][1]).not.toHaveProperty('currentRole');
    });

    test('省略したら照合せずに変更する', async () => {
      const admin = setup(roleAdmin(null, targetRow('master')));
      expect((await patch(MEMBER_ID, { role: 'viewer' })).status).toBe(200);
      expect(admin.from).not.toHaveBeenCalled();
      expect(admin.rpc).toHaveBeenCalledTimes(1);
    });

    test.each<[string, QueryResult, string, number]>([
      ['メンバーでない', { data: null, error: null }, 'member_role_target_not_found', 404],
      ['admin', targetRow('admin'), 'member_role_admin_protected', 403],
    ])('相手が「%s」のときの応答は，currentRole を添えても変わらない', async (_label, current, raised, status) => {
      setup(roleAdmin({ message: raised }, current));
      expect((await patch(MEMBER_ID, { role: 'viewer', currentRole: 'editor' })).status).toBe(status);
    });

    test('照合の読み取りに失敗したら 500 で，変更しない', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const admin = setup(roleAdmin(null, { data: null, error: { message: 'fail' } }));
      expect((await patch(MEMBER_ID, { role: 'viewer', currentRole: 'editor' })).status).toBe(500);
      expect(admin.rpc).not.toHaveBeenCalled();
    });
  });
});
