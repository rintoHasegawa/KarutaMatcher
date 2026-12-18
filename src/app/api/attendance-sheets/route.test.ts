/**
 * 出欠表の一覧・登録 API（GET / POST /api/attendance-sheets）のテスト．
 * 仕様: SPEC_01「出欠」の API 表，SPEC_02 の権限表（閲覧は全メンバー，登録・削除は master 以上）と
 * 「外部サービス（調整さん）からの取得」（不正な URL は取得しない・読み取れなければ登録しない）
 *
 * 調整さんへの取得（fetch）は vi.stubGlobal で必ずモックする
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { ATTENDANCE_MESSAGES, ATTENDANCE_SHEETS_MAX } from '@/constants/attendance';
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
