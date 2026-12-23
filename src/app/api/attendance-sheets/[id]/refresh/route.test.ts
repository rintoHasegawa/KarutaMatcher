// @vitest-environment node
/**
 * 出欠表の取り込み直し API（POST /api/attendance-sheets/[id]/refresh）のテスト．
 * 仕様: SPEC_01「出欠」の API 表（editor 以上），SPEC_02 の権限表と「外部サービス（調整さん）からの取得」
 * （ロールとかるた会を API で確かめてから service role で書く．取得先は登録済みのハッシュだけ．
 * つながらないときは保存済みの内容を変えない）
 *
 * 調整さんへの取得（fetch）は vi.stubGlobal で必ずモックする
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { ATTENDANCE_FORCE_REFRESH_MIN_INTERVAL_MS, ATTENDANCE_MESSAGES } from '@/constants/attendance';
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
import { POST } from './route';

const SHEET_ID = '00000000-0000-4000-8000-0000000000a1';
const HASH = '0123456789abcdef0123456789abcdef';
const EDITOR = createAuthUser({ role: 'editor', orgId: 'org-A' });
const SHEET_ROW = { id: SHEET_ID, source_hash: HASH, created_at: '2026-11-20T00:00:00Z' };

const fetchMock = vi.fn<typeof fetch>();

function chouseisanHtml(): string {
  const data = {
    event: { id: 1, name: '12月', upd_datetime: '2026-12-01 10:00:00', members: [] },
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

function buildRequest(id = SHEET_ID): NextRequest {
  return makeRequest(`http://localhost/api/attendance-sheets/${id}/refresh`, { method: 'POST' });
}

function makeParams(id = SHEET_ID) {
  return { params: Promise.resolve({ id }) };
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

describe('POST /api/attendance-sheets/[id]/refresh', () => {
  test('未ログインなら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();

    const res = await POST(buildRequest(), makeParams());

    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('viewer は 403 で取得しない', async () => {
    mockApiClient.current = createAuthedMockClient(createAuthUser({ role: 'viewer' }));
    const admin = setAdmin();

    const res = await POST(buildRequest(), makeParams());

    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test.each(['editor', 'master', 'admin'])('%s は登録済みのハッシュで取り込み直せる（service role・操作者付きで保存）', async (role) => {
    fetchMock.mockResolvedValue(new Response(chouseisanHtml(), { status: 200 }));
    const user = createAuthUser({ role, orgId: 'org-A' });
    const client = createAuthedMockClient(user, { tables: { attendance_sheets: [{ data: SHEET_ROW }] } });
    mockApiClient.current = client;
    const admin = setAdmin();

    const res = await POST(buildRequest(), makeParams());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(fetchMock.mock.calls[0][0]).toBe(`https://chouseisan.com/s?h=${HASH}`);
    expect(client.calls.attendance_sheets.eq).toContainEqual(['id', SHEET_ID]);
    expect(client.calls.attendance_sheets.eq).toContainEqual(['org_id', 'org-A']);
    expect(vi.mocked(createAdminClient)).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: user.id, operationId: expect.any(String) }),
    );
    expect(admin.rpc).toHaveBeenCalledWith(
      'apply_attendance_snapshot',
      expect.objectContaining({ p_org_id: 'org-A', p_sheet_id: SHEET_ID }),
    );
  });

  test('UUID の形でない ID は 404 で取得しない', async () => {
    const client = createAuthedMockClient(EDITOR);
    mockApiClient.current = client;

    const res = await POST(buildRequest('xyz'), makeParams('xyz'));

    expect(res.status).toBe(404);
    expect(client.calls.attendance_sheets).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('別の会の出欠表（絞り込みで 0 件）は 404 で取得・保存しない', async () => {
    mockApiClient.current = createAuthedMockClient(EDITOR, { tables: { attendance_sheets: [{ data: null }] } });
    const admin = setAdmin();

    const res = await POST(buildRequest(), makeParams());

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe(ATTENDANCE_MESSAGES.notFound);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test('調整さんにつながらなければ 502 で，保存済みの内容は変えない', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    mockApiClient.current = createAuthedMockClient(EDITOR, { tables: { attendance_sheets: [{ data: SHEET_ROW }] } });
    const admin = setAdmin();

    const res = await POST(buildRequest(), makeParams());

    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe(ATTENDANCE_MESSAGES.fetchFailed);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test('調整さんで出欠表が見つからなければ 404', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchMock.mockResolvedValue(new Response('', { status: 404 }));
    mockApiClient.current = createAuthedMockClient(EDITOR, { tables: { attendance_sheets: [{ data: SHEET_ROW }] } });
    setAdmin();

    const res = await POST(buildRequest(), makeParams());

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe(ATTENDANCE_MESSAGES.sourceNotFound);
  });

  test('保存に失敗したら 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockResolvedValue(new Response(chouseisanHtml(), { status: 200 }));
    mockApiClient.current = createAuthedMockClient(EDITOR, { tables: { attendance_sheets: [{ data: SHEET_ROW }] } });
    setAdmin({ message: 'rpc failed' });

    const res = await POST(buildRequest(), makeParams());

    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe(ATTENDANCE_MESSAGES.saveFailed);
  });
});

describe('POST /api/attendance-sheets/[id]/refresh の最短の間隔（15 秒）', () => {
  function isoAgo(ms: number): string {
    return new Date(Date.now() - ms).toISOString();
  }

  test('前回の取り込みから間隔が経っていなければ，調整さんへ取りに行かず保存もせずに成功を返す', async () => {
    mockApiClient.current = createAuthedMockClient(EDITOR, {
      tables: {
        attendance_sheets: [{ data: { ...SHEET_ROW, fetched_at: isoAgo(ATTENDANCE_FORCE_REFRESH_MIN_INTERVAL_MS - 5_000) } }],
      },
    });
    const admin = setAdmin();

    const res = await POST(buildRequest(), makeParams());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test('前回の取り込みから間隔が経っていれば取り込み直す', async () => {
    fetchMock.mockResolvedValue(new Response(chouseisanHtml(), { status: 200 }));
    mockApiClient.current = createAuthedMockClient(EDITOR, {
      tables: {
        attendance_sheets: [{ data: { ...SHEET_ROW, fetched_at: isoAgo(ATTENDANCE_FORCE_REFRESH_MIN_INTERVAL_MS + 1_000) } }],
      },
    });
    const admin = setAdmin();

    const res = await POST(buildRequest(), makeParams());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(admin.rpc).toHaveBeenCalledWith('apply_attendance_snapshot', expect.objectContaining({ p_sheet_id: SHEET_ID }));
  });

  test('間隔の境界ちょうど（15 秒前）なら取り込み直す', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-02T09:00:00Z'));
    try {
      fetchMock.mockResolvedValue(new Response(chouseisanHtml(), { status: 200 }));
      mockApiClient.current = createAuthedMockClient(EDITOR, {
        tables: { attendance_sheets: [{ data: { ...SHEET_ROW, fetched_at: isoAgo(ATTENDANCE_FORCE_REFRESH_MIN_INTERVAL_MS) } }] },
      });
      setAdmin();

      const res = await POST(buildRequest(), makeParams());

      expect(res.status).toBe(200);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test('取得日時が日時として読めなければ取り込み直す', async () => {
    fetchMock.mockResolvedValue(new Response(chouseisanHtml(), { status: 200 }));
    mockApiClient.current = createAuthedMockClient(EDITOR, {
      tables: { attendance_sheets: [{ data: { ...SHEET_ROW, fetched_at: 'not-a-date' } }] },
    });
    setAdmin();

    const res = await POST(buildRequest(), makeParams());

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('アプリの出欠表は間隔内でも 400（取り込み元が無いことを先に返す）', async () => {
    mockApiClient.current = createAuthedMockClient(EDITOR, {
      tables: {
        attendance_sheets: [
          { data: { id: SHEET_ID, source: 'app', source_hash: null, created_at: '2026-11-20T00:00:00Z', fetched_at: isoAgo(1_000) } },
        ],
      },
    });
    setAdmin();

    const res = await POST(buildRequest(), makeParams());

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(ATTENDANCE_MESSAGES.notChouseisanSheet);
  });

  test('select に取得日時（fetched_at）を含めて読む', async () => {
    const client = createAuthedMockClient(EDITOR, {
      tables: { attendance_sheets: [{ data: { ...SHEET_ROW, fetched_at: isoAgo(1_000) } }] },
    });
    mockApiClient.current = client;
    setAdmin();

    await POST(buildRequest(), makeParams());

    expect(String(client.calls.attendance_sheets.select)).toContain('fetched_at');
  });
});

describe('POST /api/attendance-sheets/[id]/refresh（アプリの出欠表．Issue #274）', () => {
  test('アプリの出欠表は取り込み元が無いため 400 で，調整さんへ取りに行かず保存もしない', async () => {
    mockApiClient.current = createAuthedMockClient(EDITOR, {
      tables: {
        attendance_sheets: [{ data: { id: SHEET_ID, source: 'app', source_hash: null, created_at: '2026-11-20T00:00:00Z' } }],
      },
    });
    const admin = setAdmin();

    const res = await POST(buildRequest(), makeParams());

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(ATTENDANCE_MESSAGES.notChouseisanSheet);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test('調整さんの出欠表（source が chouseisan）は取り込み直せる', async () => {
    fetchMock.mockResolvedValue(new Response(chouseisanHtml(), { status: 200 }));
    mockApiClient.current = createAuthedMockClient(EDITOR, {
      tables: { attendance_sheets: [{ data: { ...SHEET_ROW, source: 'chouseisan' } }] },
    });
    const admin = setAdmin();

    const res = await POST(buildRequest(), makeParams());

    expect(res.status).toBe(200);
    expect(admin.rpc).toHaveBeenCalledWith('apply_attendance_snapshot', expect.anything());
  });
});
