// @vitest-environment node
/**
 * 出欠表の詳細・削除 API（GET / DELETE /api/attendance-sheets/[id]）のテスト．
 * 仕様: SPEC_01「出欠」の API 表（詳細は候補・回答・対応の状態．削除は master 以上），
 * SPEC_02「出欠表」（ID 指定の API は org_id でも絞り込み，別の会の ID・UUID の形でない ID は 404）
 *
 * アプリの出欠表（Issue #274）: SPEC_01「出欠」の API 表（GET は取り込み元を返し，アプリの出欠表は answerPath
 * （editor 以上にだけ値．viewer は null）を付けて候補を日付・時間帯の順に並べる．PATCH は master 以上で，
 * 調整さんの出欠表は 400），SPEC_02「出欠の回答用 URL（ログインしない回答）」（トークンを viewer に見せない）
 *
 * 同時編集（Issue #415）: PATCH の expected（編集を始めたときの名前・候補）が今の内容と違えば 409．省略すると比べない．
 * 形が不正なら 400
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import { INVALID_BODY_MESSAGE } from '@/lib/api/request-body';
import { makeRequest } from '@/test-utils/request';
import {
  createAuthUser,
  createAuthedMockClient,
  createMockRpcClient,
  createMockSupabaseClient,
  type MockRpcClient,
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
import { DELETE, GET, PATCH } from './route';

const SHEET_ID = '00000000-0000-4000-8000-0000000000a1';
const OTHER_ORG_SHEET = '00000000-0000-4000-8000-0000000000f1';
const HASH = '0123456789abcdef0123456789abcdef';
const VIEWER = createAuthUser({ role: 'viewer', orgId: 'org-A' });
const MASTER = createAuthUser({ role: 'master', orgId: 'org-A' });

function buildRequest(init?: RequestInit): NextRequest {
  return makeRequest(`http://localhost/api/attendance-sheets/${SHEET_ID}`, init);
}

function makeParams(id = SHEET_ID) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/attendance-sheets/[id]', () => {
  test('未ログインなら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();

    const res = await GET(buildRequest(), makeParams());

    expect(res.status).toBe(401);
  });

  test('UUID の形でない ID は DB に問い合わせずに 404', async () => {
    const client = createAuthedMockClient(VIEWER);
    mockApiClient.current = client;

    const res = await GET(buildRequest(), makeParams('not-a-uuid'));

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe(ATTENDANCE_MESSAGES.notFound);
    expect(client.calls.attendance_sheets).toBeUndefined();
  });

  test('別の会の出欠表（絞り込みで 0 件）は 404', async () => {
    const client = createAuthedMockClient(VIEWER, { tables: { attendance_sheets: [{ data: null }] } });
    mockApiClient.current = client;

    const res = await GET(buildRequest(), makeParams(OTHER_ORG_SHEET));

    expect(res.status).toBe(404);
    expect(client.calls.attendance_sheets.eq).toContainEqual(['id', OTHER_ORG_SHEET]);
    expect(client.calls.attendance_sheets.eq).toContainEqual(['org_id', 'org-A']);
  });

  test('viewer も詳細を見られ，回答ごとに対応の状態（matched / unmatched / ambiguous）を返す', async () => {
    const client = createAuthedMockClient(VIEWER, {
      tables: {
        attendance_sheets: [
          { data: { id: SHEET_ID, source_hash: HASH, title: '12月', fetched_at: '2026-12-01T00:00:00Z' } },
        ],
        attendance_choices: [
          { data: [{ id: 'c1', position: 0, label: '12/2(水) 18:00-19:30', date: '2026-12-02', time_label: '18:00-19:30' }] },
        ],
        attendance_responses: [
          {
            data: [
              { id: 'r1', name: '山田太郎', comment: '遅れます', answers: [1], player_id: 'p-yamada' },
              { id: 'r2', name: '鈴木 花子', comment: null, answers: [2], player_id: null },
              { id: 'r3', name: '見学者', comment: null, answers: [3], player_id: null },
            ],
          },
        ],
        players: [
          {
            data: [
              { id: 'p-yamada', name: '山田太郎', name_kana: 'やまだたろう' },
              { id: 'p-s1', name: '鈴木花子', name_kana: 'すずきはなこ' },
              { id: 'p-s2', name: '鈴木花子', name_kana: 'すずきはなこ' },
            ],
          },
        ],
      },
    });
    mockApiClient.current = client;

    const res = await GET(buildRequest(), makeParams());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toEqual({
      id: SHEET_ID,
      title: '12月',
      sourceUrl: `https://chouseisan.com/s?h=${HASH}`,
      fetchedAt: '2026-12-01T00:00:00Z',
      choices: [{ id: 'c1', position: 0, label: '12/2(水) 18:00-19:30', date: '2026-12-02', timeLabel: '18:00-19:30' }],
      responses: [
        { id: 'r1', name: '山田太郎', comment: '遅れます', answers: [1], playerId: 'p-yamada', status: 'matched' },
        { id: 'r2', name: '鈴木 花子', comment: null, answers: [2], playerId: null, status: 'ambiguous' },
        { id: 'r3', name: '見学者', comment: null, answers: [3], playerId: null, status: 'unmatched' },
      ],
    });
    // 候補・回答・照合の相手（削除されていない選手）も対象かるた会で絞り込む
    expect(client.calls.attendance_choices.eq).toContainEqual(['org_id', 'org-A']);
    expect(client.calls.attendance_choices.eq).toContainEqual(['sheet_id', SHEET_ID]);
    expect(client.calls.attendance_responses.eq).toContainEqual(['org_id', 'org-A']);
    expect(client.calls.attendance_responses.eq).toContainEqual(['sheet_id', SHEET_ID]);
    expect(client.calls.players.eq).toContainEqual(['org_id', 'org-A']);
    expect(client.calls.players.is).toContainEqual(['deleted_at', null]);
  });

  test('候補・回答の読み込みに失敗したら 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockApiClient.current = createAuthedMockClient(VIEWER, {
      tables: {
        attendance_sheets: [{ data: { id: SHEET_ID, source_hash: HASH, title: '', fetched_at: '' } }],
        attendance_choices: [{ data: null, error: { message: 'fail' } }],
      },
    });

    const res = await GET(buildRequest(), makeParams());

    expect(res.status).toBe(500);
  });
});

describe('DELETE /api/attendance-sheets/[id]', () => {
  test('未ログインなら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();

    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());

    expect(res.status).toBe(401);
  });

  test.each(['editor', 'viewer'])('%s は 403 で削除しない', async (role) => {
    const client = createAuthedMockClient(createAuthUser({ role, orgId: 'org-A' }));
    mockApiClient.current = client;

    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());

    expect(res.status).toBe(403);
    expect(client.calls.attendance_sheets).toBeUndefined();
  });

  test.each(['master', 'admin'])('%s は削除でき，id と対象かるた会で絞り込む', async (role) => {
    const client = createAuthedMockClient(createAuthUser({ role, orgId: 'org-A' }), {
      tables: { attendance_sheets: [{ data: [{ id: SHEET_ID }] }] },
    });
    mockApiClient.current = client;

    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(client.calls.attendance_sheets.delete).toHaveLength(1);
    expect(client.calls.attendance_sheets.eq).toContainEqual(['id', SHEET_ID]);
    expect(client.calls.attendance_sheets.eq).toContainEqual(['org_id', 'org-A']);
  });

  test('UUID の形でない ID は 404', async () => {
    const client = createAuthedMockClient(MASTER);
    mockApiClient.current = client;

    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams('abc'));

    expect(res.status).toBe(404);
    expect(client.calls.attendance_sheets).toBeUndefined();
  });

  test('別の会の出欠表・存在しない出欠表（削除 0 件）は 404', async () => {
    mockApiClient.current = createAuthedMockClient(MASTER, { tables: { attendance_sheets: [{ data: [] }] } });

    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams(OTHER_ORG_SHEET));

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe(ATTENDANCE_MESSAGES.notFound);
  });

  test('削除に失敗したら 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockApiClient.current = createAuthedMockClient(MASTER, {
      tables: { attendance_sheets: [{ data: null, error: { message: 'fail' } }] },
    });

    const res = await DELETE(buildRequest({ method: 'DELETE' }), makeParams());

    expect(res.status).toBe(500);
  });
});

describe('GET /api/attendance-sheets/[id]（アプリの出欠表．Issue #274）', () => {
  const TOKEN = 'T'.repeat(43);
  const APP_SHEET = { id: SHEET_ID, source: 'app', source_hash: null, title: '2027年1月の練習', fetched_at: '2026-12-10T00:00:00Z' };
  /** position は足した順（0: 1/13，1: 1/6 19:30，2: 1/6 18:00）．表示は日付 → 時間帯の順 */
  const APP_CHOICES = [
    { id: 'c0', position: 0, label: '1/13(水)', date: '2027-01-13', time_label: null },
    { id: 'c1', position: 1, label: '1/6(水) 19:30-21:00', date: '2027-01-06', time_label: '19:30-21:00' },
    { id: 'c2', position: 2, label: '1/6(水) 18:00-19:30', date: '2027-01-06', time_label: '18:00-19:30' },
  ];

  function appClient(role: string, link: unknown = { token: TOKEN }) {
    const client = createAuthedMockClient(createAuthUser({ role, orgId: 'org-A' }), {
      tables: {
        attendance_sheets: [{ data: APP_SHEET }],
        attendance_choices: [{ data: APP_CHOICES }],
        attendance_responses: [{ data: [] }],
        players: [{ data: [] }],
        attendance_answer_links: [{ data: link }],
      },
    });
    mockApiClient.current = client;
    return client;
  }

  test.each(['editor', 'master', 'admin'])('%s には回答用ページのパス（/a/<トークン>）を返す', async (role) => {
    const client = appClient(role);

    const res = await GET(buildRequest(), makeParams());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject({ source: 'app', sourceUrl: null, answerPath: `/a/${TOKEN}` });
    expect(client.calls.attendance_answer_links.eq).toContainEqual(['sheet_id', SHEET_ID]);
    expect(client.calls.attendance_answer_links.eq).toContainEqual(['org_id', 'org-A']);
  });

  test('viewer には answerPath を null で返し，トークンを読まない', async () => {
    const client = appClient('viewer');

    const res = await GET(buildRequest(), makeParams());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toHaveProperty('answerPath', null);
    expect(JSON.stringify(body)).not.toContain(TOKEN);
    expect(client.calls.attendance_answer_links).toBeUndefined();
  });

  test('回答用 URL が無ければ answerPath は null', async () => {
    appClient('editor', null);

    const res = await GET(buildRequest(), makeParams());

    expect((await res.json()).answerPath).toBeNull();
  });

  test('候補を日付 → 時間帯の順に並べて返す（position は変えない）', async () => {
    appClient('viewer');

    const res = await GET(buildRequest(), makeParams());
    const body = await res.json();

    expect(body.choices.map((c: { id: string; position: number }) => [c.id, c.position])).toEqual([
      ['c2', 2],
      ['c1', 1],
      ['c0', 0],
    ]);
  });

  test('調整さんの出欠表は source が chouseisan で，answerPath の項目自体を付けず，トークンも読まない', async () => {
    const client = createAuthedMockClient(createAuthUser({ role: 'master', orgId: 'org-A' }), {
      tables: {
        attendance_sheets: [{ data: { id: SHEET_ID, source: 'chouseisan', source_hash: HASH, title: '12月', fetched_at: '2026-12-01T00:00:00Z' } }],
        attendance_choices: [{ data: [] }],
        attendance_responses: [{ data: [] }],
        players: [{ data: [] }],
      },
    });
    mockApiClient.current = client;

    const res = await GET(buildRequest(), makeParams());
    const body = await res.json();

    expect(body.source).toBe('chouseisan');
    expect(body.sourceUrl).toBe(`https://chouseisan.com/s?h=${HASH}`);
    expect(body).not.toHaveProperty('answerPath');
    expect(client.calls.attendance_answer_links).toBeUndefined();
  });

  test('回答用 URL の読み込みに失敗したら 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockApiClient.current = createAuthedMockClient(createAuthUser({ role: 'editor', orgId: 'org-A' }), {
      tables: {
        attendance_sheets: [{ data: APP_SHEET }],
        attendance_choices: [{ data: [] }],
        attendance_responses: [{ data: [] }],
        players: [{ data: [] }],
        attendance_answer_links: [{ data: null, error: { message: 'fail' } }],
      },
    });

    const res = await GET(buildRequest(), makeParams());

    expect(res.status).toBe(500);
  });
});

describe('PATCH /api/attendance-sheets/[id]（アプリの出欠表の編集．Issue #274）', () => {
  const C1 = '00000000-0000-4000-8000-0000000000c1';
  const VALID = {
    title: ' 2027年1月の練習（改） ',
    choices: [
      { date: '2027-01-20', timeLabel: '18:00-19:30' },
      { id: C1, date: '2027-01-06', timeLabel: null },
    ],
  };

  function setAdmin(rpcError: { message: string } | null = null): MockRpcClient {
    const admin = createMockRpcClient({}, { error: rpcError });
    mockAdminClient.current = admin;
    return admin;
  }

  function patchRequest(body: unknown, raw = false): NextRequest {
    return buildRequest({ method: 'PATCH', body: raw ? (body as string) : JSON.stringify(body) });
  }

  test('未ログインなら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const admin = setAdmin();

    const res = await PATCH(patchRequest(VALID), makeParams());

    expect(res.status).toBe(401);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test.each(['editor', 'viewer'])('%s は 403 で保存しない', async (role) => {
    mockApiClient.current = createAuthedMockClient(createAuthUser({ role, orgId: 'org-A' }));
    const admin = setAdmin();

    const res = await PATCH(patchRequest(VALID), makeParams());

    expect(res.status).toBe(403);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test.each(['master', 'admin'])('%s は名前・候補を保存できる（id のある候補は変更，無い候補は追加）', async (role) => {
    const user = createAuthUser({ role, orgId: 'org-A' });
    mockApiClient.current = createAuthedMockClient(user);
    const admin = setAdmin();

    const res = await PATCH(patchRequest(VALID), makeParams());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(vi.mocked(createAdminClient)).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: user.id, operationId: expect.any(String) }),
    );
    const [fn, args] = admin.rpc.mock.calls[0];
    expect(fn).toBe('save_app_attendance_choices');
    expect(args).toMatchObject({ p_org_id: 'org-A', p_sheet_id: SHEET_ID, p_title: '2027年1月の練習（改）' });
    expect(args.p_choices).toEqual([
      { id: C1, label: '1/6(水)', date: '2027-01-06', time_label: null },
      { id: null, label: '1/20(水) 18:00-19:30', date: '2027-01-20', time_label: '18:00-19:30' },
    ]);
  });

  test('UUID の形でない ID は 404 で保存しない', async () => {
    mockApiClient.current = createAuthedMockClient(MASTER);
    const admin = setAdmin();

    const res = await PATCH(patchRequest(VALID), makeParams('abc'));

    expect(res.status).toBe(404);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test.each([
    ['名前が無い', { choices: VALID.choices }, ATTENDANCE_MESSAGES.titleRequired],
    ['候補が空（全部消す）', { title: 't', choices: [] }, ATTENDANCE_MESSAGES.choicesRequired],
    ['候補 ID が UUID でない', { title: 't', choices: [{ id: 'c1', date: '2027-01-06' }] }, ATTENDANCE_MESSAGES.invalidChoice],
    [
      '同じ候補 ID が 2 回',
      { title: 't', choices: [{ id: C1, date: '2027-01-06' }, { id: C1, date: '2027-01-07' }] },
      ATTENDANCE_MESSAGES.invalidChoice,
    ],
    [
      '同じ日付・時間帯が重なる',
      { title: 't', choices: [{ id: C1, date: '2027-01-06' }, { date: '2027-01-06', timeLabel: '' }] },
      ATTENDANCE_MESSAGES.duplicateChoice,
    ],
    ['時間帯が 101 文字', { title: 't', choices: [{ date: '2027-01-06', timeLabel: 'x'.repeat(101) }] }, ATTENDANCE_MESSAGES.invalidChoice],
  ])('入力が正しくない（%s）と 400 で保存しない', async (_label, body, message) => {
    mockApiClient.current = createAuthedMockClient(MASTER);
    const admin = setAdmin();

    const res = await PATCH(patchRequest(body), makeParams());

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(message);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test('壊れた JSON は 400', async () => {
    mockApiClient.current = createAuthedMockClient(MASTER);
    const admin = setAdmin();

    const res = await PATCH(patchRequest('{"title":', true), makeParams());

    expect(res.status).toBe(400);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test.each([
    ['調整さんの出欠表', 'attendance_sheet_not_app', 400, ATTENDANCE_MESSAGES.notAppSheet],
    ['別の会・存在しない出欠表', 'attendance_sheet_not_found', 404, ATTENDANCE_MESSAGES.notFound],
    ['出欠表に無い候補 ID', 'attendance_choice_not_found', 409, ATTENDANCE_MESSAGES.choiceNotFound],
  ])('%s（DB 関数のエラー）は %s → %s', async (_label, raised, status, message) => {
    mockApiClient.current = createAuthedMockClient(MASTER);
    setAdmin({ message: raised });

    const res = await PATCH(patchRequest(VALID), makeParams());

    expect(res.status).toBe(status);
    expect((await res.json()).error).toBe(message);
  });

  describe('expected（編集を始めたときの内容．Issue #415）', () => {
    const C2 = '00000000-0000-4000-8000-0000000000c2';
    const EXPECTED = {
      title: '2027年1月の練習',
      choices: [
        { id: C1, date: '2027-01-06', timeLabel: '18:00-19:30' },
        { id: C2, date: '2027-01-13', timeLabel: null },
      ],
    };

    test('付けると，保存する内容とは別に，編集を始めたときの内容を DB 関数に渡す', async () => {
      mockApiClient.current = createAuthedMockClient(MASTER);
      const admin = setAdmin();

      const res = await PATCH(patchRequest({ ...VALID, expected: EXPECTED }), makeParams());

      expect(res.status).toBe(200);
      const [, args] = admin.rpc.mock.calls[0];
      expect(args.p_title).toBe('2027年1月の練習（改）');
      expect(args.p_expected).toEqual({
        title: '2027年1月の練習',
        choices: [
          { id: C1, date: '2027-01-06', time_label: '18:00-19:30' },
          { id: C2, date: '2027-01-13', time_label: null },
        ],
      });
    });

    test('省略すると比べない（p_expected に値を渡さずに保存する）', async () => {
      mockApiClient.current = createAuthedMockClient(MASTER);
      const admin = setAdmin();

      const res = await PATCH(patchRequest(VALID), makeParams());

      expect(res.status).toBe(200);
      expect(admin.rpc).toHaveBeenCalledTimes(1);
      expect(admin.rpc.mock.calls[0][1].p_expected ?? null).toBeNull();
    });

    test.each([
      ['null', null],
      ['文字列', 'x'],
      ['配列', []],
      ['名前が無い', { choices: EXPECTED.choices }],
      ['候補が無い', { title: 't' }],
      ['候補の id が無い', { title: 't', choices: [{ date: '2027-01-06', timeLabel: null }] }],
      ['候補の id が UUID でない', { title: 't', choices: [{ id: 'c1', date: '2027-01-06', timeLabel: null }] }],
      ['候補の日付が実在しない', { title: 't', choices: [{ id: C1, date: '2027-02-30', timeLabel: null }] }],
      ['候補の時間帯が文字列でない', { title: 't', choices: [{ id: C1, date: '2027-01-06', timeLabel: 1 }] }],
    ])('形が不正（%s）なら 400 で保存しない（比べずに保存することもしない）', async (_label, expected) => {
      mockApiClient.current = createAuthedMockClient(MASTER);
      const admin = setAdmin();

      const res = await PATCH(patchRequest({ ...VALID, expected }), makeParams());

      expect(res.status).toBe(400);
      expect((await res.json()).error).toBe(INVALID_BODY_MESSAGE);
      expect(admin.rpc).not.toHaveBeenCalled();
    });

    test('今の名前・候補と違えば（DB 関数の attendance_sheet_changed）409', async () => {
      mockApiClient.current = createAuthedMockClient(MASTER);
      setAdmin({ message: 'attendance_sheet_changed' });

      const res = await PATCH(patchRequest({ ...VALID, expected: EXPECTED }), makeParams());

      expect(res.status).toBe(409);
      expect((await res.json()).error).toBe(ATTENDANCE_MESSAGES.sheetChanged);
    });
  });

  test('想定外の DB エラーは 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockApiClient.current = createAuthedMockClient(MASTER);
    setAdmin({ message: 'boom' });

    const res = await PATCH(patchRequest(VALID), makeParams());

    expect(res.status).toBe(500);
  });
});
