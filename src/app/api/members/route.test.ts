// @vitest-environment node
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

import {
  createAuthUser,
  createAuthedMockClient,
  createMockSupabaseClient,
} from '@/test-utils/supabase-mock';
import { MEMBER_MESSAGES } from '@/constants/messages';
import { makeRequest } from '@/test-utils/request';
import type { MockSupabaseClient, QueryResult } from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));
const mockAdminClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => mockAdminClient.current),
}));

import { createAdminClient } from '@/lib/supabase/admin';
import { GET, POST } from './route';

const USER = createAuthUser({ role: 'master' });
const PLAYER_ID = '00000000-0000-4000-8000-0000000000a1';

/** 正しい招待の本文（どの選手のアカウントかを必ず指定する．Issue #253） */
const INVITE = { email: 'a@example.com', role: 'viewer', playerId: PLAYER_ID };

/** 招待の検証で読む 選手・その選手に結びついたメンバー の結果を仕込んだクライアント */
function inviterClient(
  player: QueryResult = { data: { is_guest: false } },
  linked: QueryResult = { data: null },
) {
  return createAuthedMockClient(USER, { tables: { players: [player], memberships: [linked] } });
}

/** 招待メールの送信に成功する service role クライアント */
function invitingAdmin(tables: Record<string, QueryResult[]> = {}): MockSupabaseClient {
  const admin = createMockSupabaseClient({ tables });
  admin.auth.admin.inviteUserByEmail.mockResolvedValue({ data: { user: { id: 'new-user' } }, error: null });
  return admin;
}

function invite(body: unknown) {
  return POST(buildRequest({ method: 'POST', body: JSON.stringify(body) }));
}

function buildRequest(init?: RequestInit): NextRequest {
  return makeRequest('http://localhost/api/members', init);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAdminClient.current = createMockSupabaseClient();
});

describe('GET /api/members', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await GET();
    expect(res.status).toBe(401);
  });

  test('editor は権限不足で 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'editor' });
    const res = await GET();
    expect(res.status).toBe(403);
  });

  test('その org の memberships からメンバー一覧を返す（email は admin から付与．選手は未設定なら null）', async () => {
    // memberships キュー: [0]=getSession のロール解決用, [1]=一覧取得用
    const client = createAuthedMockClient(USER, {
      tables: {
        memberships: [
          {
            data: [
              { user_id: 'user-1', role: 'master', created_at: '2026-01-01', player_id: null, players: null },
              {
                user_id: 'user-2',
                role: 'editor',
                created_at: '2026-01-02',
                player_id: PLAYER_ID,
                players: { name: '山田' },
              },
            ],
          },
        ],
      },
    });
    mockApiClient.current = client;
    const admin = createMockSupabaseClient();
    admin.auth.admin.listUsers.mockResolvedValue({
      data: {
        users: [
          { id: 'user-1', email: 'a@example.com' },
          { id: 'user-2', email: 'b@example.com' },
        ],
      },
      error: null,
    });
    mockAdminClient.current = admin;

    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([
      {
        id: 'user-1',
        email: 'a@example.com',
        role: 'master',
        createdAt: '2026-01-01',
        playerId: null,
        playerName: null,
      },
      {
        id: 'user-2',
        email: 'b@example.com',
        role: 'editor',
        createdAt: '2026-01-02',
        playerId: PLAYER_ID,
        playerName: '山田',
      },
    ]);
    // 一覧はアクティブ org（session.orgId）で絞られている
    expect(client.calls.memberships.eq).toContainEqual(['org_id', USER.orgId]);
  });

  test('memberships 取得エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { memberships: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await GET();
    expect(res.status).toBe(500);
  });
});

describe('POST /api/members', () => {
  test('editor は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'editor' });
    const res = await POST(
      buildRequest({ method: 'POST', body: JSON.stringify({ email: 'a@example.com', role: 'viewer' }) }),
    );
    expect(res.status).toBe(403);
  });

  test('メールアドレスがなければ 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await POST(
      buildRequest({ method: 'POST', body: JSON.stringify({ role: 'viewer' }) }),
    );
    expect(res.status).toBe(400);
  });

  test('権限が不正なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await POST(
      buildRequest({ method: 'POST', body: JSON.stringify({ email: 'a@example.com', role: 'admin' }) }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('権限が不正です');
  });

  test.each([
    ['無い', undefined],
    ['null', null],
    ['空文字', ''],
  ])('選手の指定が%s なら 400「選手は必須です」で招待しない', async (_label, playerId) => {
    mockApiClient.current = inviterClient();
    const admin = invitingAdmin();
    mockAdminClient.current = admin;

    const res = await invite({ ...INVITE, playerId });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('選手は必須です');
    expect(admin.auth.admin.inviteUserByEmail).not.toHaveBeenCalled();
  });

  test.each<[string, unknown, QueryResult, QueryResult, number, string]>([
    ['UUID の形でない', 'abc', { data: { is_guest: false } }, { data: null }, 400, MEMBER_MESSAGES.invalidPlayer],
    ['見つからない', PLAYER_ID, { data: null }, { data: null }, 400, MEMBER_MESSAGES.invalidPlayer],
    ['ゲスト', PLAYER_ID, { data: { is_guest: true } }, { data: null }, 400, MEMBER_MESSAGES.invalidPlayer],
    [
      '他のメンバーに設定済み',
      PLAYER_ID,
      { data: { is_guest: false } },
      { data: { user_id: 'someone' } },
      409,
      MEMBER_MESSAGES.playerTaken,
    ],
  ])('選手が%s なら招待メールを送る前に拒否する', async (_label, playerId, player, linked, status, message) => {
    mockApiClient.current = inviterClient(player, linked);
    const admin = invitingAdmin();
    mockAdminClient.current = admin;

    const res = await invite({ ...INVITE, playerId });

    expect(res.status).toBe(status);
    expect((await res.json()).error).toBe(message);
    expect(admin.auth.admin.inviteUserByEmail).not.toHaveBeenCalled();
  });

  test('正常時は 201 で，選手つきの所属を作る', async () => {
    mockApiClient.current = inviterClient();
    const admin = invitingAdmin();
    mockAdminClient.current = admin;

    const res = await invite(INVITE);

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ success: true });
    expect(admin.calls.memberships.insert).toEqual([
      [{ user_id: 'new-user', org_id: USER.orgId, role: 'viewer', player_id: PLAYER_ID }],
    ]);
  });

  test('招待エラー（登録済み）なら 400', async () => {
    mockApiClient.current = inviterClient();
    const admin = createMockSupabaseClient();
    admin.auth.admin.inviteUserByEmail.mockResolvedValue({
      data: null,
      error: { message: 'User already been registered' },
    });
    mockAdminClient.current = admin;

    const res = await invite(INVITE);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('このメールアドレスは既に登録されています');
  });

  test.each([
    ['その他のエラー', 'insert fail', 500, 'メンバーの登録に失敗しました'],
    [
      '同時に他のメンバーへ設定された',
      'duplicate key value violates unique constraint "memberships_player_id_key"',
      409,
      MEMBER_MESSAGES.playerTaken,
    ],
    ['同時に選手が削除・ゲスト化された', 'membership_player_not_selectable', 400, MEMBER_MESSAGES.invalidPlayer],
  ])('memberships 登録失敗（%s）は招待ユーザーをロールバックする', async (_label, dbError, status, message) => {
    mockApiClient.current = inviterClient();
    const admin = invitingAdmin({ memberships: [{ data: null, error: { message: dbError } }] });
    mockAdminClient.current = admin;

    const res = await invite(INVITE);

    expect(res.status).toBe(status);
    expect((await res.json()).error).toBe(message);
    expect(admin.auth.admin.deleteUser).toHaveBeenCalledWith('new-user');
  });
});

describe('POST /api/members の変更履歴の操作者', () => {
  test('service role のクライアントに操作者（自分）と操作 ID を渡す', async () => {
    mockApiClient.current = inviterClient();
    mockAdminClient.current = invitingAdmin();

    await invite(INVITE);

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
describe('POST /api/members のボディの形式', () => {
  function send(raw: string) {
    return POST(makeRequest('http://localhost/api/members', { method: 'POST', body: raw }));
  }

  test.each([
    ['壊れた JSON', '{"a":'],
    ['空', ''],
    ['null', 'null'],
    ['配列', JSON.stringify([{ email: 'a@example.com', role: 'viewer' }])],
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
