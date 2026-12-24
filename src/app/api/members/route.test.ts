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

type AuthUserRow = { id: string; email: string; email_confirmed_at?: string };

/** 登録済み（確認済み）の人と，招待済みでまだ一度もログインしていない人 */
const REGISTERED: AuthUserRow = { id: 'existing', email: INVITE.email, email_confirmed_at: '2026-01-01T00:00:00Z' };
const UNCONFIRMED: AuthUserRow = { id: 'existing', email: INVITE.email };

function otherUsers(count: number): AuthUserRow[] {
  return Array.from({ length: count }, (_, i) => ({ id: `other-${i}`, email: `other-${i}@example.com` }));
}

/** 実際の listUsers と同じく，page・perPage（既定 50 件）で区切って返す */
function listUsersInPages(admin: MockSupabaseClient, users: AuthUserRow[]) {
  admin.auth.admin.listUsers.mockImplementation(async ({ page = 1, perPage = 50 } = {}) => ({
    data: { users: users.slice((page - 1) * perPage, page * perPage) },
    error: null,
  }));
}

/** 認証ユーザーが既にいる service role クライアント（招待すると，再送と同じく既存の ID を返す） */
function adminWithUsers(users: AuthUserRow[], tables: Record<string, QueryResult[]> = {}): MockSupabaseClient {
  const admin = createMockSupabaseClient({ tables });
  listUsersInPages(admin, users);
  admin.auth.admin.inviteUserByEmail.mockResolvedValue({ data: { user: { id: 'existing' } }, error: null });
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

  test('認証ユーザーが 1000 件を超えても，2 ページ目のメンバーのメールアドレスを出す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        memberships: [
          { data: [{ user_id: 'late', role: 'editor', created_at: '', player_id: null, players: null }] },
        ],
      },
    });
    const admin = createMockSupabaseClient();
    listUsersInPages(admin, [...otherUsers(1000), { id: 'late', email: 'late@example.com' }]);
    mockAdminClient.current = admin;

    const res = await GET();

    expect((await res.json())[0].email).toBe('late@example.com');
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

  // SPEC_02「マスターの昇格・降格」: 招待で付けられる権限は editor / viewer だけ
  test.each(['master', 'admin'])('招待では %s を付けられず 400 で，招待も書き込みもしない', async (role) => {
    mockApiClient.current = inviterClient();
    const admin = invitingAdmin();
    mockAdminClient.current = admin;

    const res = await invite({ ...INVITE, role });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('権限が不正です');
    expect(admin.auth.admin.inviteUserByEmail).not.toHaveBeenCalled();
    expect(admin.calls.memberships?.insert).toBeUndefined();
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

  test.each([
    ['空白だけ', '  ', 'メールアドレスは必須です'],
    ['@ が無い', 'abc', MEMBER_MESSAGES.invalidEmail],
    ['@ の前が無い', '@example.com', MEMBER_MESSAGES.invalidEmail],
    ['@ の後が無い', 'a@', MEMBER_MESSAGES.invalidEmail],
    ['途中に空白がある', 'a b@example.com', MEMBER_MESSAGES.invalidEmail],
    ['2 つ並んでいる', 'a@example.com,b@example.com', MEMBER_MESSAGES.invalidEmail],
  ])('メールアドレスが%sなら 400 で，認証ユーザーの検索も招待もしない', async (_label, email, message) => {
    mockApiClient.current = inviterClient();
    const admin = invitingAdmin();
    mockAdminClient.current = admin;

    const res = await invite({ ...INVITE, email });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(message);
    expect(admin.auth.admin.listUsers).not.toHaveBeenCalled();
    expect(admin.auth.admin.inviteUserByEmail).not.toHaveBeenCalled();
  });

  test.each(['a.b+tag@sub.example.co.jp', "o'brien_1@example.com", 'a..b.@example.ne.jp', '選手@例え.jp'])(
    '%s は形式の検証で拒否しない',
    async (email) => {
      mockApiClient.current = inviterClient();
      mockAdminClient.current = invitingAdmin();
      expect((await invite({ ...INVITE, email })).status).toBe(201);
    },
  );

  test('前後の空白は除いて招待し，記録する', async () => {
    const client = inviterClient();
    mockApiClient.current = client;
    const admin = invitingAdmin();
    mockAdminClient.current = admin;

    const res = await invite({ ...INVITE, email: ` ${INVITE.email}\n` });

    expect(res.status).toBe(201);
    expect(admin.auth.admin.inviteUserByEmail).toHaveBeenCalledWith(INVITE.email, expect.anything());
    expect(client.calls.invitations.insert[0][0]).toMatchObject({ email: INVITE.email });
  });

  test('Supabase Auth が形式の誤りとして断ったら 400 で，所属を作らない', async () => {
    mockApiClient.current = inviterClient();
    const admin = createMockSupabaseClient();
    admin.auth.admin.inviteUserByEmail.mockResolvedValue({
      data: null,
      error: { code: 'validation_failed', message: 'Unable to validate email address: invalid format' },
    });
    mockAdminClient.current = admin;

    const res = await invite(INVITE);

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(MEMBER_MESSAGES.invalidEmail);
    expect(admin.from).not.toHaveBeenCalled();
  });

  test('正常時は 201 で，選手つきの所属を作る', async () => {
    mockApiClient.current = inviterClient();
    const admin = invitingAdmin();
    mockAdminClient.current = admin;

    const res = await invite(INVITE);

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ success: true, invited: true });
    expect(admin.auth.admin.inviteUserByEmail).toHaveBeenCalledWith(INVITE.email, expect.anything());
    expect(admin.calls.memberships.insert).toEqual([
      [{ user_id: 'new-user', org_id: USER.orgId, role: 'viewer', player_id: PLAYER_ID }],
    ]);
  });

  test.each([
    ['エラーコード', { code: 'email_exists', message: 'conflict' }],
    ['エラー文', { message: 'A user with this email address has already been registered' }],
  ])('探した直後に登録された（%s で判定）なら 409 で，所属を作らず誰も削除しない', async (_label, error) => {
    mockApiClient.current = inviterClient();
    const admin = createMockSupabaseClient();
    admin.auth.admin.inviteUserByEmail.mockResolvedValue({ data: null, error });
    mockAdminClient.current = admin;

    const res = await invite(INVITE);

    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(MEMBER_MESSAGES.justRegistered);
    expect(admin.from).not.toHaveBeenCalled();
    expect(admin.auth.admin.deleteUser).not.toHaveBeenCalled();
  });

  test('招待メールの送信に失敗したら 500 で，所属を作らない', async () => {
    mockApiClient.current = inviterClient();
    const admin = createMockSupabaseClient();
    admin.auth.admin.inviteUserByEmail.mockResolvedValue({ data: null, error: { message: 'smtp error' } });
    mockAdminClient.current = admin;

    const res = await invite(INVITE);

    expect(res.status).toBe(500);
    expect(admin.from).not.toHaveBeenCalled();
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
    const admin = invitingAdmin({ memberships: [{ error: { message: dbError } }, { data: [] }] });
    mockAdminClient.current = admin;

    const res = await invite(INVITE);

    expect(res.status).toBe(status);
    expect((await res.json()).error).toBe(message);
    expect(admin.auth.admin.deleteUser).toHaveBeenCalledWith('new-user');
    // 削除してよいかは，会を絞らずに本人の所属だけで確かめる
    expect(admin.calls.memberships.eq).toEqual([['user_id', 'new-user']]);
  });
});

/**
 * 仕様（SPEC_02「メンバーの招待」）: 登録済みの人はメールを送らずに所属させ，未確認の人には送り直す．
 * 所属の登録に失敗したとき，認証ユーザーを削除するのは今回の招待で新しく作った場合だけ．
 */
describe('POST /api/members の既に認証ユーザーがいる人', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  test('登録済みの人は，招待メールを送らずに所属させ，invitations に記録しない', async () => {
    const client = inviterClient();
    mockApiClient.current = client;
    const admin = adminWithUsers([REGISTERED]);
    mockAdminClient.current = admin;

    const res = await invite(INVITE);

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ success: true, invited: false });
    expect(admin.auth.admin.inviteUserByEmail).not.toHaveBeenCalled();
    expect(admin.calls.memberships.insert).toEqual([
      [{ user_id: 'existing', org_id: USER.orgId, role: 'viewer', player_id: PLAYER_ID }],
    ]);
    expect(client.calls.invitations).toBeUndefined();
  });

  test('招待済みで未確認の人には招待メールを送り直して所属させ，invitations に記録する', async () => {
    const client = inviterClient();
    mockApiClient.current = client;
    const admin = adminWithUsers([UNCONFIRMED]);
    mockAdminClient.current = admin;

    const res = await invite(INVITE);

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ success: true, invited: true });
    expect(admin.auth.admin.inviteUserByEmail).toHaveBeenCalledTimes(1);
    expect(admin.calls.memberships.insert).toEqual([
      [{ user_id: 'existing', org_id: USER.orgId, role: 'viewer', player_id: PLAYER_ID }],
    ]);
    expect(client.calls.invitations.insert).toEqual([
      [{ org_id: USER.orgId, email: INVITE.email, role: 'viewer', invited_by: USER.id }],
    ]);
  });

  test.each([
    ['入力が大文字まじり', 'A@Example.COM', REGISTERED],
    ['登録側が大文字まじり', INVITE.email, { ...REGISTERED, email: 'A@Example.COM' }],
  ])('大文字小文字が違っても登録済みの人として扱う（%s）', async (_label, email, user) => {
    mockApiClient.current = inviterClient();
    const admin = adminWithUsers([user]);
    mockAdminClient.current = admin;

    const res = await invite({ ...INVITE, email });

    expect(await res.json()).toEqual({ success: true, invited: false });
    expect(admin.auth.admin.inviteUserByEmail).not.toHaveBeenCalled();
  });

  test('1000 件を超えた先にいる登録済みの人も見つける', async () => {
    mockApiClient.current = inviterClient();
    const admin = adminWithUsers([...otherUsers(1000), REGISTERED]);
    mockAdminClient.current = admin;

    const res = await invite(INVITE);

    expect(await res.json()).toEqual({ success: true, invited: false });
    expect(admin.auth.admin.inviteUserByEmail).not.toHaveBeenCalled();
  });

  test.each([
    ['登録済み', REGISTERED],
    ['未確認', UNCONFIRMED],
  ])('既にこの会のメンバー（%s）なら 409 で，招待も書き込みもしない', async (_label, user) => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [{ data: { is_guest: false } }],
        // [0]=選手に結びついたメンバー, [1]=この人の所属
        memberships: [{ data: null }, { data: { user_id: 'existing' } }],
      },
    });
    mockApiClient.current = client;
    const admin = adminWithUsers([user]);
    mockAdminClient.current = admin;

    const res = await invite(INVITE);

    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(MEMBER_MESSAGES.alreadyMember);
    // この会の，この人の所属で判定している
    expect(client.calls.memberships.eq.slice(-2)).toEqual([
      ['org_id', USER.orgId],
      ['user_id', 'existing'],
    ]);
    expect(admin.auth.admin.inviteUserByEmail).not.toHaveBeenCalled();
    expect(admin.auth.admin.deleteUser).not.toHaveBeenCalled();
    expect(admin.from).not.toHaveBeenCalled();
    for (const calls of Object.values(client.calls)) {
      for (const method of ['insert', 'update', 'upsert', 'delete']) expect(calls).not.toHaveProperty(method);
    }
  });

  test('認証ユーザーを探せなければ 500 で，招待も書き込みもしない', async () => {
    mockApiClient.current = inviterClient();
    const admin = invitingAdmin();
    admin.auth.admin.listUsers.mockResolvedValue({ data: { users: [] }, error: { message: 'fail' } });
    mockAdminClient.current = admin;

    const res = await invite(INVITE);

    expect(res.status).toBe(500);
    expect(admin.auth.admin.inviteUserByEmail).not.toHaveBeenCalled();
    expect(admin.from).not.toHaveBeenCalled();
  });

  test('既にメンバーかを確かめられなければ 500 で，招待も書き込みもしない', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        players: [{ data: { is_guest: false } }],
        memberships: [{ data: null }, { error: { message: 'fail' } }],
      },
    });
    const admin = adminWithUsers([UNCONFIRMED]);
    mockAdminClient.current = admin;

    const res = await invite(INVITE);

    expect(res.status).toBe(500);
    expect(admin.auth.admin.inviteUserByEmail).not.toHaveBeenCalled();
    expect(admin.from).not.toHaveBeenCalled();
  });

  // 所属が無いと答えても（{ data: [] }）削除しないことを確かめる
  test.each<[string, AuthUserRow, Record<string, QueryResult[]>]>([
    ['登録済み・所属の登録', REGISTERED, { memberships: [{ error: { message: 'fail' } }, { data: [] }] }],
    ['未確認・所属の登録', UNCONFIRMED, { memberships: [{ error: { message: 'fail' } }, { data: [] }] }],
    ['登録済み・users 行の登録', REGISTERED, { users: [{ error: { message: 'fail' } }], memberships: [{ data: [] }] }],
    ['未確認・users 行の登録', UNCONFIRMED, { users: [{ error: { message: 'fail' } }], memberships: [{ data: [] }] }],
  ])('前からいる人（%s）は，失敗してもアカウントを削除しない', async (_label, user, tables) => {
    const client = inviterClient();
    mockApiClient.current = client;
    const admin = adminWithUsers([user], tables);
    mockAdminClient.current = admin;

    const res = await invite(INVITE);

    expect(res.status).toBe(500);
    expect(admin.auth.admin.deleteUser).not.toHaveBeenCalled();
    expect(client.calls.invitations).toBeUndefined();
  });
});

describe('POST /api/members の新しく作った人のロールバック', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  test('users 行の登録に失敗したときも，所属を作らずに削除する', async () => {
    mockApiClient.current = inviterClient();
    const admin = invitingAdmin({ users: [{ error: { message: 'fail' } }], memberships: [{ data: [] }] });
    mockAdminClient.current = admin;

    const res = await invite(INVITE);

    expect(res.status).toBe(500);
    expect(admin.calls.memberships.insert).toBeUndefined();
    expect(admin.auth.admin.deleteUser).toHaveBeenCalledWith('new-user');
  });

  test.each<[string, QueryResult]>([
    ['どこかの会に所属している', { data: [{ org_id: 'org-2' }] }],
    ['所属を確かめられない', { error: { message: 'fail' } }],
  ])('%s ときは削除しない', async (_label, belongs) => {
    mockApiClient.current = inviterClient();
    const admin = invitingAdmin({ memberships: [{ error: { message: 'insert fail' } }, belongs] });
    mockAdminClient.current = admin;

    const res = await invite(INVITE);

    expect(res.status).toBe(500);
    expect(admin.auth.admin.deleteUser).not.toHaveBeenCalled();
  });

  test('同時の招待で先に所属が付いていたら 409 で，削除しない', async () => {
    mockApiClient.current = inviterClient();
    const admin = invitingAdmin({
      memberships: [
        { error: { message: 'duplicate key value violates unique constraint "memberships_user_id_org_id_key"' } },
        { data: [{ org_id: USER.orgId }] },
      ],
    });
    mockAdminClient.current = admin;

    const res = await invite(INVITE);

    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(MEMBER_MESSAGES.alreadyMember);
    expect(admin.auth.admin.deleteUser).not.toHaveBeenCalled();
  });
});

describe('POST /api/members の招待の記録（invitations）の失敗', () => {
  const LOG_LABEL = 'Failed to record invitation:';

  function setup(invitation: QueryResult) {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [{ data: { is_guest: false } }],
        memberships: [{ data: null }],
        invitations: [invitation],
      },
    });
    mockApiClient.current = client;
    mockAdminClient.current = invitingAdmin();
    return { client, log: vi.spyOn(console, 'error').mockImplementation(() => {}) };
  }

  test('記録に失敗しても 201 を返し，ログには code と message だけを残す', async () => {
    const error = {
      code: '23514',
      message: 'new row violates check constraint',
      details: `Failing row contains (${INVITE.email}).`,
      hint: 'hint-text',
    };
    const { client, log } = setup({ error });

    const res = await invite(INVITE);

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ success: true, invited: true });
    expect(client.calls.invitations.insert).toHaveLength(1);
    // 引数全体の一致で，details・hint が無いことも確かめる
    expect(log.mock.calls).toEqual([[LOG_LABEL, { code: error.code, message: error.message }]]);
    expect(JSON.stringify(log.mock.calls)).not.toContain(INVITE.email);
  });

  test('記録に成功したときはログを出さない', async () => {
    const { client, log } = setup({ data: null });

    const res = await invite(INVITE);

    expect(res.status).toBe(201);
    expect(client.calls.invitations.insert).toHaveLength(1);
    expect(log).not.toHaveBeenCalled();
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
