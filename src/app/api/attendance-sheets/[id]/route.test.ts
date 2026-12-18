/**
 * 出欠表の詳細・削除 API（GET / DELETE /api/attendance-sheets/[id]）のテスト．
 * 仕様: SPEC_01「出欠」の API 表（詳細は候補・回答・対応の状態．削除は master 以上），
 * SPEC_02「出欠表」（ID 指定の API は org_id でも絞り込み，別の会の ID・UUID の形でない ID は 404）
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import { makeRequest } from '@/test-utils/request';
import { createAuthUser, createAuthedMockClient, createMockSupabaseClient } from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));

import { DELETE, GET } from './route';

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
