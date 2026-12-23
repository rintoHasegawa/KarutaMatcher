// @vitest-environment node
/**
 * 回答用 URL の作り直し API（POST /api/attendance-sheets/[id]/answer-link）のテスト．
 * 仕様: SPEC_01「出欠」の API 表（master 以上．アプリの出欠表の回答用 URL を作り直し，前の URL は使えなくなる．
 * { answerPath } を返す），「attendance_answer_links」（出欠表ごとに 1 行．作り直しで行を置き換える），
 * SPEC_02「出欠の回答用 URL（ログインしない回答）」（トークンは 32 バイトの base64url（43 文字）．
 * DB にはトークンと SHA-256 を持つ），「出欠表」（ID 指定の API は org_id でも絞り込み，別の会・UUID でない ID は 404）
 */
import { createHash } from 'node:crypto';

import { beforeEach, describe, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
import { makeRequest } from '@/test-utils/request';
import { createAuthUser, createAuthedMockClient, createMockSupabaseClient } from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));

import { POST } from './route';

const SHEET_ID = '00000000-0000-4000-8000-0000000000a1';
const MASTER = createAuthUser({ role: 'master', orgId: 'org-A' });
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function buildRequest(id = SHEET_ID): NextRequest {
  return makeRequest(`http://localhost/api/attendance-sheets/${id}/answer-link`, { method: 'POST' });
}

function makeParams(id = SHEET_ID) {
  return { params: Promise.resolve({ id }) };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('POST /api/attendance-sheets/[id]/answer-link', () => {
  test('未ログインなら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();

    const res = await POST(buildRequest(), makeParams());

    expect(res.status).toBe(401);
  });

  test.each(['editor', 'viewer'])('%s は 403 で作り直さない', async (role) => {
    const client = createAuthedMockClient(createAuthUser({ role, orgId: 'org-A' }));
    mockApiClient.current = client;

    const res = await POST(buildRequest(), makeParams());

    expect(res.status).toBe(403);
    expect(client.calls.attendance_answer_links).toBeUndefined();
  });

  test.each(['master', 'admin'])('%s は作り直せ，新しいトークン（43 文字）と SHA-256 で行を置き換えて answerPath を返す', async (role) => {
    const user = createAuthUser({ role, orgId: 'org-A' });
    const client = createAuthedMockClient(user, {
      tables: { attendance_sheets: [{ data: { id: SHEET_ID, source: 'app' } }] },
    });
    mockApiClient.current = client;

    const res = await POST(buildRequest(), makeParams());
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(Object.keys(body)).toEqual(['answerPath']);
    expect(body.answerPath).toMatch(/^\/a\/[A-Za-z0-9_-]{43}$/);
    const token = body.answerPath.slice('/a/'.length);

    // 出欠表は id と対象かるた会で絞り込む
    expect(client.calls.attendance_sheets.eq).toContainEqual(['id', SHEET_ID]);
    expect(client.calls.attendance_sheets.eq).toContainEqual(['org_id', 'org-A']);
    // 出欠表ごとに 1 行（sheet_id で置き換える）
    const [row, options] = client.calls.attendance_answer_links.upsert[0] as [Record<string, unknown>, { onConflict: string }];
    expect(options).toMatchObject({ onConflict: 'sheet_id' });
    expect(row).toMatchObject({
      sheet_id: SHEET_ID,
      org_id: 'org-A',
      token,
      token_hash: createHash('sha256').update(token, 'utf8').digest('hex'),
      created_by: user.id,
    });
    expect(row.token).toMatch(TOKEN_PATTERN);
  });

  test('作り直すたびに別のトークンになる（前の URL は使えなくなる）', async () => {
    const tokens = new Set<string>();
    for (let i = 0; i < 3; i++) {
      mockApiClient.current = createAuthedMockClient(MASTER, {
        tables: { attendance_sheets: [{ data: { id: SHEET_ID, source: 'app' } }] },
      });
      const res = await POST(buildRequest(), makeParams());
      tokens.add((await res.json()).answerPath);
    }

    expect(tokens.size).toBe(3);
  });

  test('UUID の形でない ID は DB に問い合わせずに 404', async () => {
    const client = createAuthedMockClient(MASTER);
    mockApiClient.current = client;

    const res = await POST(buildRequest('abc'), makeParams('abc'));

    expect(res.status).toBe(404);
    expect(client.calls.attendance_sheets).toBeUndefined();
    expect(client.calls.attendance_answer_links).toBeUndefined();
  });

  test('別の会の出欠表・存在しない出欠表（絞り込みで 0 件）は 404 で作り直さない', async () => {
    const client = createAuthedMockClient(MASTER, { tables: { attendance_sheets: [{ data: null }] } });
    mockApiClient.current = client;

    const res = await POST(buildRequest(), makeParams());

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe(ATTENDANCE_MESSAGES.notFound);
    expect(client.calls.attendance_answer_links).toBeUndefined();
  });

  test('調整さんの出欠表は 400 で回答用 URL を作らない', async () => {
    const client = createAuthedMockClient(MASTER, {
      tables: { attendance_sheets: [{ data: { id: SHEET_ID, source: 'chouseisan' } }] },
    });
    mockApiClient.current = client;

    const res = await POST(buildRequest(), makeParams());

    expect(res.status).toBe(400);
    expect(client.calls.attendance_answer_links).toBeUndefined();
  });

  test('出欠表の読み込みに失敗したら 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockApiClient.current = createAuthedMockClient(MASTER, {
      tables: { attendance_sheets: [{ data: null, error: { message: 'fail' } }] },
    });

    const res = await POST(buildRequest(), makeParams());

    expect(res.status).toBe(500);
  });

  test('保存に失敗したら 500 で，トークンを返さない', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockApiClient.current = createAuthedMockClient(MASTER, {
      tables: {
        attendance_sheets: [{ data: { id: SHEET_ID, source: 'app' } }],
        attendance_answer_links: [{ data: null, error: { message: 'fail' } }],
      },
    });

    const res = await POST(buildRequest(), makeParams());
    const body = await res.json();

    expect(res.status).toBe(500);
    expect(body.error).toBe(ATTENDANCE_MESSAGES.linkFailed);
    expect(body).not.toHaveProperty('answerPath');
  });
});
