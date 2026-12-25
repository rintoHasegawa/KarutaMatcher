// @vitest-environment node
/**
 * 出欠表の一覧・登録 API（GET / POST /api/attendance-sheets）のテスト．
 * 仕様: SPEC_01「出欠」の API 表，SPEC_02 の権限表（閲覧は全メンバー，登録・削除は master 以上）と
 * 「外部サービス（調整さん）からの取得」（不正な URL は取得しない・読み取れなければ登録しない）
 *
 * 調整さんへの取得（fetch）は vi.stubGlobal で必ずモックする
 */
import { createHash } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { ATTENDANCE_MESSAGES, ATTENDANCE_SHEETS_MAX } from '@/constants/attendance';
import { createFakePostgrestClient } from '@/test-utils/fake-postgrest';
import { makeRequest } from '@/test-utils/request';
import {
  createAuthUser,
  createAuthedMockClient,
  createMockSupabaseClient,
  type MockSupabaseClient,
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
import { GET, POST } from './route';

const HASH = '19da15bbf4bc4d458de22b853b266554';
const URL_OK = `https://chouseisan.com/s?h=${HASH}`;
const SHEET_ID = '00000000-0000-4000-8000-0000000000a1';
const MASTER = createAuthUser({ role: 'master' });

const fetchMock = vi.fn<typeof fetch>();

/** 調整さんの出欠表ページ（window.Chouseisan を埋め込んだ HTML） */
function chouseisanHtml(title = '2026年12月 練習'): string {
  const data = {
    event: {
      id: 1,
      name: title,
      upd_datetime: '2026-12-01 10:00:00',
      members: [{ id: 1, name: '山田太郎', comment: '', kouho: [1] }],
    },
    choices: [{ num: 0, choice: '12/2 18:00-19:30', fixed: 0 }],
  };
  return `<html><script>window.Chouseisan = ${JSON.stringify(data)};</script></html>`;
}

type AdminMock = MockSupabaseClient & { rpc: ReturnType<typeof vi.fn> };

function setAdmin(rpcError: { message: string } | null = null): AdminMock {
  const admin = createMockSupabaseClient({ tables: { players: [{ data: [] }] } }) as AdminMock;
  admin.rpc = vi.fn().mockResolvedValue({ data: null, error: rpcError });
  mockAdminClient.current = admin;
  return admin;
}

function postRequest(body: unknown, raw = false): NextRequest {
  return makeRequest('http://localhost/api/attendance-sheets', {
    method: 'POST',
    body: raw ? (body as string) : JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('GET /api/attendance-sheets', () => {
  test('未ログインなら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();

    const res = await GET();

    expect(res.status).toBe(401);
  });

  test('viewer も閲覧できる', async () => {
    mockApiClient.current = createAuthedMockClient(createAuthUser({ role: 'viewer' }), {
      tables: { attendance_sheets: [{ data: [] }], attendance_choices: [{ data: [] }], attendance_responses: [{ data: [] }] },
    });

    const res = await GET();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([]);
  });

  test('候補の期間・候補数・回答者数・選手に当たらなかった人数を集計し，候補の新しい順に並べる', async () => {
    const OLD = '00000000-0000-4000-8000-0000000000b1';
    const NEW = '00000000-0000-4000-8000-0000000000b2';
    const NODATE = '00000000-0000-4000-8000-0000000000b3';
    const client = createAuthedMockClient(createAuthUser({ role: 'viewer' }), {
      tables: {
        // 登録の新しい順（NODATE → OLD → NEW）で返る
        attendance_sheets: [
          {
            data: [
              { id: NODATE, source_hash: 'c'.repeat(32), title: '日付なし', fetched_at: '2026-12-10T00:00:00Z', created_at: '2026-12-10T00:00:00Z' },
              { id: OLD, source_hash: 'a'.repeat(32), title: '11月', fetched_at: '2026-11-01T00:00:00Z', created_at: '2026-12-05T00:00:00Z' },
              { id: NEW, source_hash: 'b'.repeat(32), title: '12月', fetched_at: '2026-12-01T00:00:00Z', created_at: '2026-11-01T00:00:00Z' },
            ],
          },
        ],
        attendance_choices: [
          {
            data: [
              { sheet_id: OLD, date: '2026-11-20' },
              { sheet_id: OLD, date: '2026-11-03' },
              { sheet_id: NEW, date: '2026-12-25' },
              { sheet_id: NEW, date: null },
              { sheet_id: NEW, date: '2026-12-02' },
              { sheet_id: NODATE, date: null },
            ],
          },
        ],
        attendance_responses: [
          {
            data: [
              { sheet_id: NEW, player_id: 'p1' },
              { sheet_id: NEW, player_id: null },
              { sheet_id: NEW, player_id: null },
              { sheet_id: OLD, player_id: 'p1' },
            ],
          },
        ],
      },
    });
    mockApiClient.current = client;

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.map((s: { id: string }) => s.id)).toEqual([NEW, OLD, NODATE]);
    expect(body[0]).toEqual({
      id: NEW,
      title: '12月',
      sourceUrl: `https://chouseisan.com/s?h=${'b'.repeat(32)}`,
      fetchedAt: '2026-12-01T00:00:00Z',
      firstDate: '2026-12-02',
      lastDate: '2026-12-25',
      choiceCount: 3,
      respondentCount: 3,
      unmatchedCount: 2,
    });
    expect(body[1]).toMatchObject({ firstDate: '2026-11-03', lastDate: '2026-11-20', choiceCount: 2, unmatchedCount: 0 });
    expect(body[2]).toMatchObject({ firstDate: null, lastDate: null, choiceCount: 1, respondentCount: 0 });
  });

  test('全出欠表の候補・回答がそれぞれ 1 回の取得の上限（max_rows）を超えても，正しく集計する', async () => {
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const org = { org_id: 'org-A' };
    // 出欠表 A の行だけで上限に達し，B の行が切り捨てられる並びにする
    const [A, B] = [id(1), id(2)];
    const data = createFakePostgrestClient({
      tables: {
        attendance_sheets: [A, B].map((sheetId) => ({
          ...org, id: sheetId, source: 'chouseisan', source_hash: HASH, title: sheetId, fetched_at: null, created_at: '2026-12-01',
        })),
        attendance_choices: [
          ...Array.from({ length: 1000 }, (_, i) => ({ ...org, id: id(i), sheet_id: A, date: '2026-11-10' })),
          { ...org, id: id(1000), sheet_id: B, date: '2026-12-02' },
          { ...org, id: id(1001), sheet_id: B, date: '2026-12-25' },
        ],
        attendance_responses: [
          ...Array.from({ length: 1000 }, (_, i) => ({ ...org, id: id(i), sheet_id: A, player_id: 'p1' })),
          { ...org, id: id(1000), sheet_id: B, player_id: null },
          { ...org, id: id(1001), sheet_id: B, player_id: 'p1' },
        ],
      },
      maxRows: 1000,
    });
    const client = createAuthedMockClient(createAuthUser({ orgId: 'org-A' }));
    const authFrom = client.from.getMockImplementation() as (table: string) => unknown;
    client.from.mockImplementation((table: string) =>
      table.startsWith('attendance_') ? data.from(table as 'attendance_sheets') : authFrom(table),
    );
    mockApiClient.current = client;

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body).toMatchObject([
      { id: B, firstDate: '2026-12-02', lastDate: '2026-12-25', choiceCount: 2, respondentCount: 2, unmatchedCount: 1 },
      { id: A, choiceCount: 1000, respondentCount: 1000, unmatchedCount: 0 },
    ]);
  });

  test('対象かるた会（x-org-id）で絞り込む', async () => {
    const client = createAuthedMockClient(createAuthUser({ orgId: 'org-A' }), {
      tables: { attendance_sheets: [{ data: [] }], attendance_choices: [{ data: [] }], attendance_responses: [{ data: [] }] },
    });
    mockApiClient.current = client;

    await GET();

    for (const table of ['attendance_sheets', 'attendance_choices', 'attendance_responses']) {
      expect(client.calls[table].eq).toContainEqual(['org_id', 'org-A']);
    }
  });

  test('読み込みに失敗したら 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockApiClient.current = createAuthedMockClient(MASTER, {
      tables: { attendance_sheets: [{ data: null, error: { message: 'fail' } }] },
    });

    const res = await GET();

    expect(res.status).toBe(500);
  });
});

describe('POST /api/attendance-sheets', () => {
  test('未ログインなら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();

    const res = await POST(postRequest({ url: URL_OK }));

    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test.each(['editor', 'viewer'])('%s は 403 で取得しない', async (role) => {
    mockApiClient.current = createAuthedMockClient(createAuthUser({ role }));

    const res = await POST(postRequest({ url: URL_OK }));

    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test.each([
    ['別のホスト', `https://example.com/s?h=${HASH}`],
    ['似たホスト', `https://chouseisan.com.evil.example/s?h=${HASH}`],
    ['ポート付き', `https://chouseisan.com:8443/s?h=${HASH}`],
    ['別のパス', `https://chouseisan.com/x?h=${HASH}`],
    ['ハッシュの桁が違う', 'https://chouseisan.com/s?h=abc'],
    ['h が 2 つ', `https://chouseisan.com/s?h=${HASH}&h=${HASH}`],
    ['URL でない', 'chouseisan'],
    ['文字列でない', 123],
    ['未指定', undefined],
  ])('不正な URL（%s）は 400 で取得しない', async (_label, url) => {
    const client = createAuthedMockClient(MASTER);
    mockApiClient.current = client;

    const res = await POST(postRequest({ url }));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(ATTENDANCE_MESSAGES.invalidUrl);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(client.calls.attendance_sheets).toBeUndefined();
  });

  test('壊れた JSON は 400 で取得しない', async () => {
    mockApiClient.current = createAuthedMockClient(MASTER);

    const res = await POST(postRequest('{"url":', true));

    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('取得・読み取りに成功したら登録して 201 と ID を返し，service role で候補・回答を保存する', async () => {
    fetchMock.mockResolvedValue(new Response(chouseisanHtml(), { status: 200 }));
    const client = createAuthedMockClient(MASTER, {
      tables: { attendance_sheets: [{ data: [] }, { data: { id: SHEET_ID } }] },
    });
    mockApiClient.current = client;
    const admin = setAdmin();

    const res = await POST(postRequest({ url: URL_OK }));

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: SHEET_ID });
    // 取得先は固定のホストとハッシュから組み立て直した URL
    expect(fetchMock.mock.calls[0][0]).toBe(URL_OK);
    // 登録はハッシュだけを持ち，かるた会・操作者を付ける
    const inserted = client.calls.attendance_sheets.insert[0][0] as Record<string, unknown>;
    expect(inserted).toMatchObject({
      org_id: MASTER.orgId,
      source_hash: HASH,
      title: '2026年12月 練習',
      updated_by: MASTER.id,
    });
    expect(inserted).not.toHaveProperty('url');
    // 既存の登録の確認も対象かるた会で絞り込む
    expect(client.calls.attendance_sheets.eq).toContainEqual(['org_id', MASTER.orgId]);
    expect(vi.mocked(createAdminClient)).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: MASTER.id, operationId: expect.any(String) }),
    );
    expect(admin.rpc).toHaveBeenCalledWith(
      'apply_attendance_snapshot',
      expect.objectContaining({ p_org_id: MASTER.orgId, p_sheet_id: SHEET_ID }),
    );
  });

  test('admin も登録できる', async () => {
    fetchMock.mockResolvedValue(new Response(chouseisanHtml(), { status: 200 }));
    mockApiClient.current = createAuthedMockClient(createAuthUser({ role: 'admin' }), {
      tables: { attendance_sheets: [{ data: [] }, { data: { id: SHEET_ID } }] },
    });
    setAdmin();

    const res = await POST(postRequest({ url: URL_OK }));

    expect(res.status).toBe(201);
  });

  test.each([
    ['同じ URL', URL_OK],
    ['大文字のハッシュ', `https://chouseisan.com/s?h=${HASH.toUpperCase()}`],
    ['http', `http://chouseisan.com/s?h=${HASH}`],
    ['前後の空白', `  ${URL_OK}  `],
  ])('登録済みの出欠表（%s）は 409 で取得しない', async (_label, url) => {
    const client = createAuthedMockClient(MASTER, {
      tables: { attendance_sheets: [{ data: [{ source_hash: HASH }] }] },
    });
    mockApiClient.current = client;

    const res = await POST(postRequest({ url }));

    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe(ATTENDANCE_MESSAGES.duplicate);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(client.calls.attendance_sheets.insert).toBeUndefined();
  });

  test(`${ATTENDANCE_SHEETS_MAX} 件登録済みなら 400 で取得しない`, async () => {
    const existing = Array.from({ length: ATTENDANCE_SHEETS_MAX }, (_, i) => ({
      source_hash: i.toString(16).padStart(32, '0'),
    }));
    mockApiClient.current = createAuthedMockClient(MASTER, { tables: { attendance_sheets: [{ data: existing }] } });

    const res = await POST(postRequest({ url: URL_OK }));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(ATTENDANCE_MESSAGES.tooMany);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test(`${ATTENDANCE_SHEETS_MAX - 1} 件までなら登録できる`, async () => {
    fetchMock.mockResolvedValue(new Response(chouseisanHtml(), { status: 200 }));
    const existing = Array.from({ length: ATTENDANCE_SHEETS_MAX - 1 }, (_, i) => ({
      source_hash: i.toString(16).padStart(32, '0'),
    }));
    mockApiClient.current = createAuthedMockClient(MASTER, {
      tables: { attendance_sheets: [{ data: existing }, { data: { id: SHEET_ID } }] },
    });
    setAdmin();

    const res = await POST(postRequest({ url: URL_OK }));

    expect(res.status).toBe(201);
  });

  test.each([
    ['つながらない', () => fetchMock.mockRejectedValue(new TypeError('fetch failed')), 502, ATTENDANCE_MESSAGES.fetchFailed],
    ['調整さんで 404', () => fetchMock.mockResolvedValue(new Response('', { status: 404 })), 404, ATTENDANCE_MESSAGES.sourceNotFound],
    [
      '読み取れない',
      () => fetchMock.mockResolvedValue(new Response('<html></html>', { status: 200 })),
      502,
      ATTENDANCE_MESSAGES.parseFailed,
    ],
  ])('取得・読み取りに失敗（%s）したら登録しない', async (_label, arrange, status, message) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    arrange();
    const client = createAuthedMockClient(MASTER, { tables: { attendance_sheets: [{ data: [] }] } });
    mockApiClient.current = client;
    const admin = setAdmin();

    const res = await POST(postRequest({ url: URL_OK }));

    expect(res.status).toBe(status);
    expect((await res.json()).error).toBe(message);
    expect(client.calls.attendance_sheets.insert).toBeUndefined();
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test('同時に同じ出欠表が登録された（一意制約違反）ときは 409', async () => {
    fetchMock.mockResolvedValue(new Response(chouseisanHtml(), { status: 200 }));
    mockApiClient.current = createAuthedMockClient(MASTER, {
      tables: {
        attendance_sheets: [
          { data: [] },
          { data: null, error: { message: 'duplicate key', code: '23505' } as { message: string } },
        ],
      },
    });
    const admin = setAdmin();

    const res = await POST(postRequest({ url: URL_OK }));

    expect(res.status).toBe(409);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test('候補・回答の保存に失敗したら，作った出欠表を消して 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockResolvedValue(new Response(chouseisanHtml(), { status: 200 }));
    const client = createAuthedMockClient(MASTER, {
      tables: { attendance_sheets: [{ data: [] }, { data: { id: SHEET_ID } }, { data: null }] },
    });
    mockApiClient.current = client;
    setAdmin({ message: 'rpc failed' });

    const res = await POST(postRequest({ url: URL_OK }));

    expect(res.status).toBe(500);
    expect(client.calls.attendance_sheets.delete).toHaveLength(1);
    expect(client.calls.attendance_sheets.eq).toContainEqual(['id', SHEET_ID]);
  });
});

describe('GET /api/attendance-sheets の取り込み元（Issue #274）', () => {
  test('取り込み元を返し，アプリの出欠表は調整さんの URL を持たない（sourceUrl は null）', async () => {
    const APP = '00000000-0000-4000-8000-0000000000c1';
    const CHOU = '00000000-0000-4000-8000-0000000000c2';
    mockApiClient.current = createAuthedMockClient(createAuthUser({ role: 'viewer' }), {
      tables: {
        attendance_sheets: [
          {
            data: [
              { id: APP, source: 'app', source_hash: null, title: '2027年1月の練習', fetched_at: '2026-12-10T00:00:00Z', created_at: '2026-12-10T00:00:00Z' },
              { id: CHOU, source: 'chouseisan', source_hash: HASH, title: '12月', fetched_at: '2026-12-01T00:00:00Z', created_at: '2026-12-01T00:00:00Z' },
            ],
          },
        ],
        attendance_choices: [{ data: [{ sheet_id: APP, date: '2027-01-06' }, { sheet_id: CHOU, date: '2026-12-02' }] }],
        attendance_responses: [{ data: [{ sheet_id: APP, player_id: null }] }],
      },
    });

    const res = await GET();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.find((s: { id: string }) => s.id === APP)).toMatchObject({
      source: 'app',
      sourceUrl: null,
      choiceCount: 1,
      respondentCount: 1,
      unmatchedCount: 1,
    });
    expect(body.find((s: { id: string }) => s.id === CHOU)).toMatchObject({
      source: 'chouseisan',
      sourceUrl: URL_OK,
    });
    // アプリの出欠表は回答用 URL を一覧に出さない（viewer にも返るため）
    expect(JSON.stringify(body)).not.toContain('/a/');
  });
});

describe('POST /api/attendance-sheets（アプリの出欠表．Issue #274）', () => {
  const APP_BODY = {
    source: 'app',
    title: '  2027年1月の練習  ',
    // 時間帯の空白だけは「時間帯なし」（null）
    choices: [{ date: '2027-01-13', timeLabel: '18:00-19:30' }, { date: '2027-01-06', timeLabel: '  ' }],
  };

  /** 件数の確認 → 作成 → （失敗時の）取り消し の順に attendance_sheets を読む */
  function appClient(user = MASTER, linkResult: { data?: unknown; error?: { message: string } | null } = { data: null }) {
    const client = createAuthedMockClient(user, {
      tables: {
        attendance_sheets: [{ data: null }, { data: { id: SHEET_ID } }, { data: null }],
        attendance_answer_links: [linkResult],
      },
    });
    mockApiClient.current = client;
    return client;
  }

  test.each(['editor', 'viewer'])('%s は 403 で作らない', async (role) => {
    const client = createAuthedMockClient(createAuthUser({ role }));
    mockApiClient.current = client;
    const admin = setAdmin();

    const res = await POST(postRequest(APP_BODY));

    expect(res.status).toBe(403);
    expect(client.calls.attendance_sheets).toBeUndefined();
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test.each(['master', 'admin'])('%s は作成でき，候補を保存して回答用 URL を発行する（201 と ID）', async (role) => {
    const user = createAuthUser({ role });
    const client = appClient(user);
    const admin = setAdmin();

    const res = await POST(postRequest(APP_BODY));

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: SHEET_ID });
    expect(fetchMock).not.toHaveBeenCalled();
    // 出欠表は app・調整さんのハッシュ無し・名前は前後の空白を除く
    const inserted = client.calls.attendance_sheets.insert[0][0] as Record<string, unknown>;
    expect(inserted).toMatchObject({
      org_id: user.orgId,
      source: 'app',
      source_hash: null,
      title: '2027年1月の練習',
      updated_by: user.id,
    });
    // 候補は操作者付きの service role で DB 関数に渡す
    expect(vi.mocked(createAdminClient)).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: user.id, operationId: expect.any(String) }),
    );
    expect(admin.rpc).toHaveBeenCalledTimes(1);
    const [fn, args] = admin.rpc.mock.calls[0];
    expect(fn).toBe('save_app_attendance_choices');
    expect(args).toMatchObject({ p_org_id: user.orgId, p_sheet_id: SHEET_ID, p_title: '2027年1月の練習' });
    expect(args.p_choices).toEqual([
      { id: null, label: '1/6(水)', date: '2027-01-06', time_label: null },
      { id: null, label: '1/13(水) 18:00-19:30', date: '2027-01-13', time_label: '18:00-19:30' },
    ]);
    // 回答用 URL: 32 バイトの base64url（43 文字）と SHA-256
    const link = client.calls.attendance_answer_links.insert[0][0] as Record<string, string>;
    expect(link.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(link).toMatchObject({
      sheet_id: SHEET_ID,
      org_id: user.orgId,
      token_hash: createHash('sha256').update(link.token, 'utf8').digest('hex'),
      created_by: user.id,
    });
    // 作り終えたら取り消さない
    expect(client.calls.attendance_sheets.delete).toBeUndefined();
  });

  test.each([
    ['名前が無い', { source: 'app', choices: [{ date: '2027-01-06' }] }, ATTENDANCE_MESSAGES.titleRequired],
    ['名前が空白だけ', { source: 'app', title: '  ', choices: [{ date: '2027-01-06' }] }, ATTENDANCE_MESSAGES.titleRequired],
    ['名前が 201 文字', { source: 'app', title: 'あ'.repeat(201), choices: [{ date: '2027-01-06' }] }, ATTENDANCE_MESSAGES.titleTooLong],
    ['候補が無い', { source: 'app', title: 't', choices: [] }, ATTENDANCE_MESSAGES.choicesRequired],
    ['候補が配列でない', { source: 'app', title: 't', choices: 'x' }, ATTENDANCE_MESSAGES.choicesRequired],
    ['日付が実在しない', { source: 'app', title: 't', choices: [{ date: '2027-02-30' }] }, ATTENDANCE_MESSAGES.invalidChoice],
    ['日付の形が違う', { source: 'app', title: 't', choices: [{ date: '2027/01/06' }] }, ATTENDANCE_MESSAGES.invalidChoice],
    ['時間帯が文字列でない', { source: 'app', title: 't', choices: [{ date: '2027-01-06', timeLabel: 1 }] }, ATTENDANCE_MESSAGES.invalidChoice],
    [
      '同じ日付・時間帯が重なる',
      { source: 'app', title: 't', choices: [{ date: '2027-01-06', timeLabel: '18:00' }, { date: '2027-01-06', timeLabel: ' 18:00 ' }] },
      ATTENDANCE_MESSAGES.duplicateChoice,
    ],
    [
      '候補が 201 件',
      {
        source: 'app',
        title: 't',
        choices: Array.from({ length: 201 }, (_, i) => ({ date: '2027-01-06', timeLabel: `枠${i}` })),
      },
      ATTENDANCE_MESSAGES.tooManyChoices,
    ],
  ])('入力が正しくない（%s）と 400 で作らない', async (_label, body, message) => {
    const client = createAuthedMockClient(MASTER);
    mockApiClient.current = client;
    const admin = setAdmin();

    const res = await POST(postRequest(body));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(message);
    expect(client.calls.attendance_sheets?.insert).toBeUndefined();
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test('候補の保存に失敗したら，作った出欠表を消して 500（回答用 URL も作らない）', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const client = appClient();
    setAdmin({ message: 'rpc failed' });

    const res = await POST(postRequest(APP_BODY));

    expect(res.status).toBe(500);
    expect(client.calls.attendance_sheets.delete).toHaveLength(1);
    expect(client.calls.attendance_sheets.eq).toContainEqual(['id', SHEET_ID]);
    expect(client.calls.attendance_answer_links).toBeUndefined();
  });

  test('回答用 URL の発行に失敗したら，作った出欠表を消して 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const client = appClient(MASTER, { data: null, error: { message: 'link failed' } });
    setAdmin();

    const res = await POST(postRequest(APP_BODY));

    expect(res.status).toBe(500);
    expect(client.calls.attendance_sheets.delete).toHaveLength(1);
    expect(client.calls.attendance_sheets.eq).toContainEqual(['id', SHEET_ID]);
    expect(client.calls.attendance_sheets.eq).toContainEqual(['org_id', MASTER.orgId]);
  });

  test('出欠表の作成に失敗したら 500 で候補を保存しない', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockApiClient.current = createAuthedMockClient(MASTER, {
      tables: { attendance_sheets: [{ data: null }, { data: null, error: { message: 'insert failed' } }] },
    });
    const admin = setAdmin();

    const res = await POST(postRequest(APP_BODY));

    expect(res.status).toBe(500);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  /**
   * 件数の確認（select の count）の応答を差し替える．共通モックは count を返せないため，
   * attendance_sheets の最初の from() だけ { count } を返すビルダーにする
   */
  function withSheetCount(client: MockSupabaseClient, count: number) {
    const original = client.from.getMockImplementation() as (table: string) => unknown;
    let first = true;
    client.from.mockImplementation((table: string) => {
      if (table === 'attendance_sheets' && first) {
        first = false;
        // キューの 1 つ目（件数の確認の分）を消費して，作成以降の応答の順を保つ
        original(table);
        const result = { data: null, count, error: null };
        const builder: Record<string, unknown> = {
          select: () => builder,
          eq: () => builder,
          then: (resolve: (v: typeof result) => unknown) => Promise.resolve(result).then(resolve),
        };
        return builder;
      }
      return original(table);
    });
  }

  test(`${ATTENDANCE_SHEETS_MAX} 件登録済みなら 400 で作らない（調整さんの出欠表と合わせて数える）`, async () => {
    const client = appClient();
    withSheetCount(client, ATTENDANCE_SHEETS_MAX);
    const admin = setAdmin();

    const res = await POST(postRequest(APP_BODY));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(ATTENDANCE_MESSAGES.tooMany);
    expect(client.calls.attendance_sheets?.insert).toBeUndefined();
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test(`${ATTENDANCE_SHEETS_MAX - 1} 件までなら作れる`, async () => {
    const client = appClient();
    withSheetCount(client, ATTENDANCE_SHEETS_MAX - 1);
    setAdmin();

    const res = await POST(postRequest(APP_BODY));

    expect(res.status).toBe(201);
  });

  test('source が app でなければ調整さんの登録として扱う（URL が無ければ 400）', async () => {
    mockApiClient.current = createAuthedMockClient(MASTER);
    const admin = setAdmin();

    const res = await POST(postRequest({ ...APP_BODY, source: 'chouseisan' }));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(ATTENDANCE_MESSAGES.invalidUrl);
    expect(admin.rpc).not.toHaveBeenCalled();
  });
});

describe('POST /api/attendance-sheets の取り消しの失敗', () => {
  const DELETE_ERROR = { message: 'delete failed' };
  const APP_BODY = { source: 'app', title: '練習', choices: [{ date: '2027-01-06' }] };

  test.each([
    ['調整さん: 候補・回答の保存に失敗', { url: URL_OK }, { message: 'save failed' }, null],
    ['アプリ: 候補の保存に失敗', APP_BODY, { message: 'save failed' }, null],
    ['アプリ: 回答用 URL の発行に失敗', APP_BODY, null, { message: 'link failed' }],
  ])('%sし，作った出欠表も消せなければ，残った出欠表の ID をログに残して 500', async (_label, body, saveError, linkError) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockResolvedValue(new Response(chouseisanHtml(), { status: 200 }));
    mockApiClient.current = createAuthedMockClient(MASTER, {
      tables: {
        attendance_sheets: [{ data: [] }, { data: { id: SHEET_ID } }, { data: null, error: DELETE_ERROR }],
        attendance_answer_links: [{ data: null, error: linkError }],
      },
    });
    setAdmin(saveError);

    const res = await POST(postRequest(body));

    expect(res.status).toBe(500);
    expect(log).toHaveBeenCalledWith(expect.stringContaining('rollback'), SHEET_ID, DELETE_ERROR);
  });
});
