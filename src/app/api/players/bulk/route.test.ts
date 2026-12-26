// @vitest-environment node
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { API_MESSAGES, PLAYER_MESSAGES } from '@/constants/messages';
import { makeRequest } from '@/test-utils/request';
import { createAuthUser, createAuthedMockClient, createMockSupabaseClient } from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));

// 照合し直しそのものは src/lib/supabase/attendance.test.ts で確かめるため，ここでは呼ばれ方だけを見る
const ADMIN_CLIENT = vi.hoisted(() => ({ admin: true }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn(() => ADMIN_CLIENT) }));
vi.mock('@/lib/supabase/attendance', () => ({ rematchAttendanceResponses: vi.fn(async () => null) }));

import { createAdminClient } from '@/lib/supabase/admin';
import { createApiClient } from '@/lib/supabase/api';
import { rematchAttendanceResponses } from '@/lib/supabase/attendance';

import { PATCH, POST } from './route';

const URL_BULK = 'http://localhost/api/players/bulk';
const USER = createAuthUser();
const TEMPLATE_ID = '00000000-0000-4000-8000-0000000000d1';
const GRADE_ID = '00000000-0000-4000-8000-0000000000b1';
const OTHER_ORG_GRADE = '00000000-0000-4000-8000-0000000000b9';
const INVALID_BODY = 'リクエストの形式が不正です';

type Client = ReturnType<typeof createAuthedMockClient>;

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

function person(overrides: Record<string, unknown> = {}) {
  return { name: '山田太郎', nameKana: 'やまだたろう', rank: 'A', ...overrides };
}

function send(method: 'POST' | 'PATCH', body: unknown) {
  const handler = method === 'POST' ? POST : PATCH;
  return handler(makeRequest(URL_BULK, { method, body: typeof body === 'string' ? body : JSON.stringify(body) }));
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe.each(['POST', 'PATCH'] as const)('%s /api/players/bulk の権限（editor 以上だけ）', (method) => {
  const body = method === 'POST' ? { players: [person()] } : { ids: [uuid(1)], isActive: false };

  test('未認証なら 401', async () => {
    const client = createMockSupabaseClient();
    mockApiClient.current = client;

    expect((await send(method, body)).status).toBe(401);
    expect(client.calls.players).toBeUndefined();
  });

  test('閲覧メンバーは 403 で，選手に触れない', async () => {
    const client = createAuthedMockClient({ ...USER, role: 'viewer' });
    mockApiClient.current = client;

    expect((await send(method, body)).status).toBe(403);
    expect(client.calls.players).toBeUndefined();
    expect(createAdminClient).not.toHaveBeenCalled();
  });

  test.each(['editor', 'master', 'admin'])('%s は使える', async (role) => {
    mockApiClient.current = createAuthedMockClient(
      { ...USER, role },
      { tables: { players: [{ data: [{ id: uuid(1), name: '山田太郎', name_kana: 'やまだたろう' }] }] } },
    );

    expect((await send(method, body)).ok).toBe(true);
  });
});

describe('POST /api/players/bulk', () => {
  /** この会の区分は GRADE_ID だけ．insert は渡した人数分の行を返す */
  function setup(inserted: unknown[] = [], tables = {}): Client {
    const client = createAuthedMockClient(USER, {
      tables: {
        organizations: [{ data: { grade_template_id: TEMPLATE_ID } }],
        grade_options: [{ data: [{ id: GRADE_ID }] }],
        players: [{ data: inserted }],
        ...tables,
      },
    });
    mockApiClient.current = client;
    return client;
  }

  async function expectRejected(client: Client, body: unknown, message: string) {
    const res = await send('POST', body);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(message);
    expect(client.calls.players?.insert).toBeUndefined();
    expect(rematchAttendanceResponses).not.toHaveBeenCalled();
  }

  test('全員を 1 回の insert で登録し，201 で人数を返す', async () => {
    const client = setup([
      { id: 'p1', name: '山田太郎', name_kana: 'やまだたろう' },
      { id: 'p2', name: '佐藤花子', name_kana: 'さとうはなこ' },
    ]);

    const res = await send('POST', {
      players: [
        person({ name: ' 山田太郎 ', nameKana: 'ヤマダタロウ', gradeOptionId: GRADE_ID }),
        person({ name: '佐藤花子', nameKana: 'さとうはなこ', rank: 'F', guestOrgName: ' 他会 ' }),
      ],
    });

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ created: 2 });
    const common = { org_id: USER.orgId, updated_by: USER.id, is_active: true };
    expect(client.calls.players.insert).toHaveLength(1);
    expect(client.calls.players.insert[0][0]).toEqual([
      {
        ...common,
        name: '山田太郎',
        name_kana: 'やまだたろう',
        rank: 'A',
        grade_option_id: GRADE_ID,
        is_guest: false,
        guest_org_name: null,
      },
      {
        ...common,
        name: '佐藤花子',
        name_kana: 'さとうはなこ',
        rank: 'F',
        grade_option_id: null,
        is_guest: true,
        guest_org_name: '他会',
      },
    ]);
  });

  test('区分は，この会のテンプレートで絞って取得する', async () => {
    const client = setup([{ id: 'p1', name: 'a', name_kana: 'あ' }]);

    await send('POST', { players: [person({ gradeOptionId: GRADE_ID })] });

    expect(client.calls.organizations.eq).toContainEqual(['id', USER.orgId]);
    expect(client.calls.grade_options.eq).toContainEqual(['template_id', TEMPLATE_ID]);
  });

  test('org_id・updated_by・is_active 等は，ボディに書いても変えられない', async () => {
    const client = setup([{ id: 'p1', name: 'a', name_kana: 'あ' }]);
    const extra = {
      id: uuid(9),
      org_id: 'org-evil',
      orgId: 'org-evil',
      updated_by: 'evil',
      is_active: false,
      isActive: false,
      isGuest: true,
      is_guest: true,
      deleted_at: '2026-01-01',
    };

    const res = await send('POST', { ...extra, players: [person(extra)] });

    expect(res.status).toBe(201);
    expect(client.calls.players.insert[0][0]).toEqual([
      {
        name: '山田太郎',
        name_kana: 'やまだたろう',
        rank: 'A',
        grade_option_id: null,
        is_guest: false,
        guest_org_name: null,
        org_id: USER.orgId,
        updated_by: USER.id,
        is_active: true,
      },
    ]);
  });

  test.each([undefined, null, '', '   '])('所属かるた会名が %j ならゲストにしない', async (guestOrgName) => {
    const client = setup([{ id: 'p1', name: 'a', name_kana: 'あ' }]);

    await send('POST', { players: [person({ guestOrgName })] });

    expect(client.calls.players.insert[0][0]).toMatchObject([{ is_guest: false, guest_org_name: null }]);
  });

  test('150 人は登録できる', async () => {
    const client = setup(Array.from({ length: 150 }, (_, i) => ({ id: uuid(i), name: 'a', name_kana: 'あ' })));

    const res = await send('POST', { players: Array.from({ length: 150 }, () => person()) });

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ created: 150 });
    expect(client.calls.players.insert).toHaveLength(1);
    expect(client.calls.players.insert[0][0]).toHaveLength(150);
  });

  test('151 人は 400 で，だれも登録しない', async () => {
    const client = setup();

    const res = await send('POST', { players: Array.from({ length: 151 }, () => person()) });

    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('150人');
    expect(client.calls.players).toBeUndefined();
  });

  test('0 人は 400', async () => {
    const client = setup();

    expect((await send('POST', { players: [] })).status).toBe(400);
    expect(client.calls.players).toBeUndefined();
  });

  test.each([
    ['壊れた JSON', '{"players":['],
    ['null', 'null'],
    ['配列', '[]'],
    ['players なし', '{}'],
    ['players が配列でない', '{"players":{"length":1}}'],
  ])('ボディが %s なら 400', async (_label, raw) => {
    await expectRejected(setup(), raw, INVALID_BODY);
  });

  test.each<[string, unknown, string]>([
    ['名前が空', person({ name: '  ' }), '名前は必須です'],
    ['名前が文字列でない', person({ name: 1 }), '名前は必須です'],
    ['名前が 9 文字', person({ name: 'あ'.repeat(9) }), '名前は8文字以内で入力してください'],
    ['よみが無い', person({ nameKana: undefined }), 'よみは必須です'],
    ['よみが 21 文字', person({ nameKana: 'あ'.repeat(21) }), 'よみは20文字以内で入力してください'],
    ['よみが漢字', person({ nameKana: '山田' }), 'よみはひらがなで入力してください'],
    ['級が範囲外', person({ rank: 'G' }), '級が不正です'],
    ['級が無い', person({ rank: undefined }), '級が不正です'],
    ['所属かるた会名が 7 文字', person({ guestOrgName: 'あ'.repeat(7) }), '所属かるた会は6文字以内で入力してください'],
    ['所属かるた会名が文字列でない', person({ guestOrgName: 1 }), '所属かるた会の指定が不正です'],
    ['別の会の区分', person({ gradeOptionId: OTHER_ORG_GRADE }), '区分の指定が不正です'],
    ['区分が UUID でない', person({ gradeOptionId: 'x' }), '区分の指定が不正です'],
    ['区分が文字列でない', person({ gradeOptionId: [GRADE_ID] }), '区分の指定が不正です'],
    ['区分が 0', person({ gradeOptionId: 0 }), '区分の指定が不正です'],
    ['区分が false', person({ gradeOptionId: false }), '区分の指定が不正です'],
    ['行が null', null, INVALID_BODY],
    ['行が文字列', '山田', INVALID_BODY],
  ])('2 人目が不正（%s）なら 400 で，だれも登録しない', async (_label, invalid, message) => {
    await expectRejected(setup(), { players: [person(), invalid, person()] }, `2人目: ${message}`);
  });

  test('区分の ID は，1 人ずつの登録と同じく大文字・小文字を区別しない', async () => {
    const gradeId = 'abcdef00-0000-4000-8000-0000000000b1';
    setup([{ id: 'p1', name: 'a', name_kana: 'あ' }], { grade_options: [{ data: [{ id: gradeId }] }] });

    const res = await send('POST', { players: [person({ gradeOptionId: gradeId.toUpperCase() })] });

    expect(res.status).toBe(201);
  });

  test('テンプレートが未設定の会では，区分を指定できない', async () => {
    const client = setup([], { organizations: [{ data: { grade_template_id: null } }] });

    await expectRejected(client, { players: [person({ gradeOptionId: GRADE_ID })] }, '1人目: 区分の指定が不正です');
  });

  test('区分の取得に失敗したら 500 で，だれも登録しない', async () => {
    const client = setup([], { grade_options: [{ data: null, error: { message: 'grade fail' } }] });

    const res = await send('POST', { players: [person()] });

    expect(res.status).toBe(500);
    expect(client.calls.players).toBeUndefined();
  });

  test('insert の失敗は 500 の定型文で，DB のエラー文を出さず，照合もしない', async () => {
    setup([], { players: [{ data: null, error: { message: 'insert fail' } }] });

    const res = await send('POST', { players: [person()] });

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: API_MESSAGES.unexpectedError });
    expect(rematchAttendanceResponses).not.toHaveBeenCalled();
  });

  test('登録した全員の名前とよみで，出欠を同じ操作として照合し直す', async () => {
    setup([
      { id: 'p1', name: '山田太郎', name_kana: 'やまだたろう' },
      { id: 'p2', name: '佐藤花子', name_kana: 'さとうはなこ' },
    ]);

    await send('POST', { players: [person(), person({ name: '佐藤花子', nameKana: 'さとうはなこ' })] });

    expect(rematchAttendanceResponses).toHaveBeenCalledTimes(1);
    const [admin, orgId, names] = vi.mocked(rematchAttendanceResponses).mock.calls[0];
    expect(admin).toBe(ADMIN_CLIENT);
    expect(orgId).toBe(USER.orgId);
    expect([...names].sort()).toEqual(['山田太郎', 'やまだたろう', '佐藤花子', 'さとうはなこ'].sort());
    // 変更履歴で 1 つの操作にまとまるよう，insert と同じ操作 ID を使う
    expect(createAdminClient).toHaveBeenCalledWith({
      actorId: USER.id,
      operationId: vi.mocked(createApiClient).mock.calls[0][0],
    });
  });

  test('出欠の照合に失敗しても 201 を返す', async () => {
    setup([{ id: 'p1', name: '山田太郎', name_kana: 'やまだたろう' }]);
    vi.mocked(rematchAttendanceResponses).mockResolvedValueOnce({
      message: 'rematch failed',
    } as Awaited<ReturnType<typeof rematchAttendanceResponses>>);

    const res = await send('POST', { players: [person()] });

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ created: 1 });
    expect(console.error).toHaveBeenCalled();
  });
});

describe('PATCH /api/players/bulk', () => {
  /**
   * @param found - 会にいる（削除されていない）選手の ID
   * @param updated - 更新された選手の ID
   */
  function setup(found: string[], updated: string[] = found): Client {
    const rows = (ids: string[]) => ({ data: ids.map((id) => ({ id })) });
    const client = createAuthedMockClient(USER, { tables: { players: [rows(found), rows(updated)] } });
    mockApiClient.current = client;
    return client;
  }

  test.each([true, false])('isActive=%s に切り替え，最終更新者を付けて人数を返す', async (isActive) => {
    const ids = [uuid(1), uuid(2)];
    const client = setup(ids);

    const res = await send('PATCH', { ids, isActive });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ updated: 2 });
    expect(client.calls.players.update).toEqual([[{ is_active: isActive, updated_by: USER.id }]]);
    expect(client.calls.players.in).toEqual([['id', ids], ['id', ids]]);
  });

  test('確認も更新も，自分の会の削除されていない選手に絞る', async () => {
    const client = setup([uuid(1)]);

    await send('PATCH', { ids: [uuid(1)], isActive: false });

    expect(client.calls.players.eq.filter(([column]) => column === 'org_id')).toEqual([
      ['org_id', USER.orgId],
      ['org_id', USER.orgId],
    ]);
    expect(client.calls.players.is).toEqual([['deleted_at', null], ['deleted_at', null]]);
  });

  test('既に同じ状態の選手は更新の対象から外し，変えた人数だけを返す', async () => {
    const client = setup([uuid(1), uuid(2)], [uuid(2)]);

    const res = await send('PATCH', { ids: [uuid(1), uuid(2)], isActive: false });

    expect(client.calls.players.eq).toContainEqual(['is_active', true]);
    expect(await res.json()).toEqual({ updated: 1 });
  });

  test('1 人でも見つからなければ 404 で，だれも変えない', async () => {
    const client = setup([uuid(1)]);

    const res = await send('PATCH', { ids: [uuid(1), uuid(2)], isActive: false });

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe(PLAYER_MESSAGES.bulkNotFound);
    expect(client.calls.players.update).toBeUndefined();
  });

  test('UUID の形でない ID が混ざれば 404 で，だれも変えない', async () => {
    const client = setup([uuid(1)]);

    const res = await send('PATCH', { ids: [uuid(1), 'not-a-uuid'], isActive: false });

    expect(res.status).toBe(404);
    expect(client.calls.players?.update).toBeUndefined();
  });

  test('重複した ID（大文字・小文字の違いを含む）は 1 人と数える', async () => {
    const id = 'abcdef00-0000-4000-8000-000000000001';
    const client = setup([id]);

    const res = await send('PATCH', { ids: [id, id, id.toUpperCase()], isActive: true });

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ updated: 1 });
    expect(client.calls.players.in[0]).toEqual(['id', [id]]);
  });

  test.each<[string, unknown]>([
    ['壊れた JSON', '{'],
    ['ids なし', { isActive: true }],
    ['ids が空', { ids: [], isActive: true }],
    ['ids が配列でない', { ids: uuid(1), isActive: true }],
    ['isActive なし', { ids: [uuid(1)] }],
    ['isActive が文字列', { ids: [uuid(1)], isActive: 'false' }],
    ['151 人', { ids: Array.from({ length: 151 }, (_, i) => uuid(i)), isActive: true }],
  ])('%s なら 400 で，選手に触れない', async (_label, body) => {
    const client = setup([uuid(1)]);

    expect((await send('PATCH', body)).status).toBe(400);
    expect(client.calls.players).toBeUndefined();
  });

  test.each([
    ['確認', [{ data: null, error: { message: 'db fail' } }]],
    ['更新', [{ data: [{ id: uuid(1) }] }, { data: null, error: { message: 'db fail' } }]],
  ])('%s の問い合わせに失敗したら 500 の定型文を返す', async (_label, players) => {
    mockApiClient.current = createAuthedMockClient(USER, { tables: { players } });

    const res = await send('PATCH', { ids: [uuid(1)], isActive: true });

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: API_MESSAGES.unexpectedError });
  });
});
