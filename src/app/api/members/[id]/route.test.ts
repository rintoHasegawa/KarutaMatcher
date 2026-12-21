import { describe, test, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { makeRequest } from '@/test-utils/request';

import {
  createAuthUser,
  createAuthedMockClient,
  createMockSupabaseClient,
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

  test('editor は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'editor' });
    const res = await PATCH(
      buildRequest(MEMBER_ID, { method: 'PATCH', body: JSON.stringify({ role: 'viewer' }) }),
      makeParams(MEMBER_ID),
    );
    expect(res.status).toBe(403);
  });

  test('自分自身の権限変更は 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PATCH(
      buildRequest('user-1', { method: 'PATCH', body: JSON.stringify({ role: 'viewer' }) }),
      makeParams('user-1'),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('自分の権限は変更できません');
  });

  test('権限が不正なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PATCH(
      buildRequest(MEMBER_ID, { method: 'PATCH', body: JSON.stringify({ role: 'admin' }) }),
      makeParams(MEMBER_ID),
    );
    expect(res.status).toBe(400);
  });

  test('正常時は success を返し、その org の membership を更新する', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const admin = createMockSupabaseClient({
      tables: { memberships: [{ data: [{ user_id: MEMBER_ID }], error: null }] },
    });
    mockAdminClient.current = admin;
    const res = await PATCH(
      buildRequest(MEMBER_ID, { method: 'PATCH', body: JSON.stringify({ role: 'viewer' }) }),
      makeParams(MEMBER_ID),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    // 更新は対象ユーザー かつ アクティブ org に絞られている
    expect(admin.calls.memberships.eq).toContainEqual(['user_id', MEMBER_ID]);
    expect(admin.calls.memberships.eq).toContainEqual(['org_id', USER.orgId]);
  });

  test('membership 更新エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    mockAdminClient.current = createMockSupabaseClient({
      tables: { memberships: [{ data: null, error: { message: 'fail' } }] },
    });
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
    const admin = createMockSupabaseClient({
      tables: { memberships: [{ data: [{ user_id: MEMBER_ID }], error: null }] },
    });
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
    mockAdminClient.current = createMockSupabaseClient({
      tables: { memberships: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await DELETE(buildRequest(MEMBER_ID, { method: 'DELETE' }), makeParams(MEMBER_ID));
    expect(res.status).toBe(500);
  });
});

/**
 * 仕様（SPEC_02「マルチテナント」）: メンバーの権限変更・削除（/api/members/[id]）は対象かるた会の org_id で絞り込み，
 * 対象が 0 件（別の会のメンバー・存在しない・既に外された）・パスのユーザー ID が UUID の形でないときは 404．
 */
describe('/api/members/[id] の対象 0 件・ID の形式', () => {
  const patchCall = (id: string) =>
    PATCH(buildRequest(id, { method: 'PATCH', body: JSON.stringify({ role: 'viewer' }) }), makeParams(id));
  const deleteCall = (id: string) => DELETE(buildRequest(id, { method: 'DELETE' }), makeParams(id));

  describe.each([
    ['PATCH', patchCall],
    ['DELETE', deleteCall],
  ])('%s', (_label, call) => {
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
      const admin = createMockSupabaseClient({
        tables: { memberships: [{ data: [{ user_id: upper }], error: null }] },
      });
      mockAdminClient.current = admin;

      const res = await call(upper);

      expect(res.status).toBe(200);
      expect(admin.calls.memberships.eq).toContainEqual(['user_id', upper]);
    });

    test.each([
      ['空配列', []],
      ['null', null],
    ])('対象が 0 件（data が %s）なら 404「メンバーが見つかりません」', async (_desc, data) => {
      mockApiClient.current = createAuthedMockClient(USER);
      const admin = createMockSupabaseClient({
        tables: { memberships: [{ data, error: null }] },
      });
      mockAdminClient.current = admin;

      const res = await call(MEMBER_ID);

      expect(res.status).toBe(404);
      expect((await res.json()).error).toBe('メンバーが見つかりません');
      // 0 件の判定は，対象かるた会で絞り込んだ上での件数による
      expect(admin.calls.memberships.eq).toContainEqual(['user_id', MEMBER_ID]);
      expect(admin.calls.memberships.eq).toContainEqual(['org_id', USER.orgId]);
    });

    test('別の会のメンバーの ID（自分の会では 0 件）は存在を明かさず 404', async () => {
      const otherOrgMember = '00000000-0000-4000-8000-0000000000f9';
      mockApiClient.current = createAuthedMockClient(USER);
      mockAdminClient.current = createMockSupabaseClient({
        tables: { memberships: [{ data: [], error: null }] },
      });

      const res = await call(otherOrgMember);

      expect(res.status).toBe(404);
      expect((await res.json()).error).toBe('メンバーが見つかりません');
    });

    test('更新・削除した行を返させる（件数で 0 件を判定するため select を付ける）', async () => {
      mockApiClient.current = createAuthedMockClient(USER);
      const admin = createMockSupabaseClient({
        tables: { memberships: [{ data: [{ user_id: MEMBER_ID }], error: null }] },
      });
      mockAdminClient.current = admin;

      const res = await call(MEMBER_ID);

      expect(res.status).toBe(200);
      expect(admin.calls.memberships.select).toEqual([['user_id']]);
    });
  });

  test('PATCH: 自分自身の権限変更の 400 は UUID の判定より先に返る', async () => {
    // USER.id（'user-1'）は UUID の形ではないが，自分自身なので 400
    mockApiClient.current = createAuthedMockClient(USER);
    const admin = createMockSupabaseClient();
    mockAdminClient.current = admin;

    const res = await patchCall(USER.id);

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('自分の権限は変更できません');
    expect(admin.from).not.toHaveBeenCalled();
  });

  test.each([
    ['admin', 'admin'],
    ['master', 'master'],
    ['未指定', undefined],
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

  test('PATCH: editor への変更も受け付け，その role で更新する', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const admin = createMockSupabaseClient({
      tables: { memberships: [{ data: [{ user_id: MEMBER_ID }], error: null }] },
    });
    mockAdminClient.current = admin;

    const res = await PATCH(
      buildRequest(MEMBER_ID, { method: 'PATCH', body: JSON.stringify({ role: 'editor' }) }),
      makeParams(MEMBER_ID),
    );

    expect(res.status).toBe(200);
    expect(admin.calls.memberships.update).toEqual([[{ role: 'editor' }]]);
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
    const admin = createMockSupabaseClient({
      tables: { memberships: [{ data: [], error: null }] },
    });
    mockAdminClient.current = admin;

    const res = await deleteCall(MEMBER_ID);

    expect(res.status).toBe(404);
    expect(admin.auth.admin.deleteUser).not.toHaveBeenCalled();
  });
});

describe('/api/members/[id] の変更履歴の操作者', () => {
  test.each(['PATCH', 'DELETE'] as const)('%s は service role のクライアントに操作者（自分）と操作 ID を渡す', async (method) => {
    mockApiClient.current = createAuthedMockClient(USER);
    mockAdminClient.current = createMockSupabaseClient({
      tables: { memberships: [{ data: [{ user_id: MEMBER_ID }], error: null }] },
    });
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
