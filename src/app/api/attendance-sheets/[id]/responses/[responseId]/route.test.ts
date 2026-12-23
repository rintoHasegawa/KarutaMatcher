// @vitest-environment node
/**
 * アプリの出欠表の回答の修正・削除 API（PUT / DELETE /api/attendance-sheets/[id]/responses/[responseId]）のテスト．
 * 仕様: SPEC_01「出欠」の API 表（master 以上．名前を別の回答と同じにすると 409），
 * SPEC_02「出欠の回答用 URL（ログインしない回答）」（なりすましは master が直す・消す．入力の検証は回答用 URL と同じ），
 * 「出欠表」（ID 指定の API は org_id でも絞り込み，別の会・UUID でない ID は 404．
 * アプリの出欠表の関数は調整さんの出欠表を拒む）
 */
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { ATTENDANCE_MESSAGES } from '@/constants/attendance';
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
import { DELETE, PUT } from './route';

const SHEET_ID = '00000000-0000-4000-8000-0000000000a1';
const RESPONSE_ID = '00000000-0000-4000-8000-0000000000e1';
const C1 = '00000000-0000-4000-8000-0000000000c1';
const MASTER = createAuthUser({ role: 'master', orgId: 'org-A' });
const VALID = { name: '山田太郎', comment: '', answers: { [C1]: 2 } };

type AdminMock = MockSupabaseClient & { rpc: ReturnType<typeof vi.fn> };

function setAdmin(rpcError: { message: string } | null = null): AdminMock {
  const admin = createMockSupabaseClient({
    tables: { players: [{ data: [{ id: 'p-yamada', name: '山田太郎', name_kana: 'やまだたろう' }] }] },
  }) as AdminMock;
  admin.rpc = vi.fn().mockResolvedValue({ data: RESPONSE_ID, error: rpcError });
  mockAdminClient.current = admin;
  return admin;
}

function makeParams(id = SHEET_ID, responseId = RESPONSE_ID) {
  return { params: Promise.resolve({ id, responseId }) };
}

function putRequest(body: unknown): NextRequest {
  return makeRequest(`http://localhost/api/attendance-sheets/${SHEET_ID}/responses/${RESPONSE_ID}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

function deleteRequest(): NextRequest {
  return makeRequest(`http://localhost/api/attendance-sheets/${SHEET_ID}/responses/${RESPONSE_ID}`, { method: 'DELETE' });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('PUT /api/attendance-sheets/[id]/responses/[responseId]', () => {
  test('未ログインなら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const admin = setAdmin();

    const res = await PUT(putRequest(VALID), makeParams());

    expect(res.status).toBe(401);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test.each(['editor', 'viewer'])('%s は 403 で直さない', async (role) => {
    mockApiClient.current = createAuthedMockClient(createAuthUser({ role, orgId: 'org-A' }));
    const admin = setAdmin();

    const res = await PUT(putRequest(VALID), makeParams());

    expect(res.status).toBe(403);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test.each(['master', 'admin'])('%s は回答 ID を指定して直せる（操作者付きの service role で保存）', async (role) => {
    const user = createAuthUser({ role, orgId: 'org-A' });
    mockApiClient.current = createAuthedMockClient(user);
    const admin = setAdmin();

    const res = await PUT(putRequest(VALID), makeParams());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(vi.mocked(createAdminClient)).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: user.id, operationId: expect.any(String) }),
    );
    expect(admin.rpc).toHaveBeenCalledWith(
      'save_attendance_response',
      expect.objectContaining({
        p_org_id: 'org-A',
        p_sheet_id: SHEET_ID,
        p_response_id: RESPONSE_ID,
        p_name: '山田太郎',
        p_comment: null,
        p_answers: { [C1]: 2 },
        p_player_id: 'p-yamada',
      }),
    );
  });

  test.each([
    ['出欠表 ID', 'abc', RESPONSE_ID],
    ['回答 ID', SHEET_ID, 'abc'],
  ])('%sが UUID の形でなければ 404 で保存しない', async (_label, id, responseId) => {
    mockApiClient.current = createAuthedMockClient(MASTER);
    const admin = setAdmin();

    const res = await PUT(putRequest(VALID), makeParams(id, responseId));

    expect(res.status).toBe(404);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test.each([
    ['名前が空', { ...VALID, name: '' }, ATTENDANCE_MESSAGES.nameRequired],
    ['名前が 101 文字', { ...VALID, name: 'あ'.repeat(101) }, ATTENDANCE_MESSAGES.nameTooLong],
    ['コメントが 1001 文字', { ...VALID, comment: 'い'.repeat(1001) }, ATTENDANCE_MESSAGES.commentTooLong],
    ['回答の値が 4', { ...VALID, answers: { [C1]: 4 } }, ATTENDANCE_MESSAGES.invalidAnswers],
    ['候補 ID が UUID でない', { ...VALID, answers: { x: 1 } }, ATTENDANCE_MESSAGES.invalidAnswers],
  ])('入力が正しくない（%s）と 400 で保存しない', async (_label, body, message) => {
    mockApiClient.current = createAuthedMockClient(MASTER);
    const admin = setAdmin();

    const res = await PUT(putRequest(body), makeParams());

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(message);
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test.each([
    ['名前が別の回答と同じ', 'attendance_name_taken', 409, ATTENDANCE_MESSAGES.nameTaken],
    ['別の会・存在しない出欠表', 'attendance_sheet_not_found', 404, ATTENDANCE_MESSAGES.notFound],
    ['回答が見つからない（別の出欠表の回答を含む）', 'attendance_response_not_found', 404, ATTENDANCE_MESSAGES.responseNotFound],
    ['調整さんの出欠表', 'attendance_sheet_not_app', 400, ATTENDANCE_MESSAGES.notAppSheet],
    ['候補が変わった', 'attendance_choices_changed', 409, ATTENDANCE_MESSAGES.choicesChanged],
  ])('%s（DB 関数のエラー）は %s → %s', async (_label, raised, status, message) => {
    mockApiClient.current = createAuthedMockClient(MASTER);
    setAdmin({ message: raised });

    const res = await PUT(putRequest(VALID), makeParams());

    expect(res.status).toBe(status);
    expect((await res.json()).error).toBe(message);
  });

  test('想定外の DB エラーは 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockApiClient.current = createAuthedMockClient(MASTER);
    setAdmin({ message: 'boom' });

    const res = await PUT(putRequest(VALID), makeParams());

    expect(res.status).toBe(500);
  });
});

describe('DELETE /api/attendance-sheets/[id]/responses/[responseId]', () => {
  test('未ログインなら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();

    const res = await DELETE(deleteRequest(), makeParams());

    expect(res.status).toBe(401);
  });

  test.each(['editor', 'viewer'])('%s は 403 で消さない', async (role) => {
    const client = createAuthedMockClient(createAuthUser({ role, orgId: 'org-A' }));
    mockApiClient.current = client;

    const res = await DELETE(deleteRequest(), makeParams());

    expect(res.status).toBe(403);
    expect(client.calls.attendance_responses).toBeUndefined();
  });

  test.each(['master', 'admin'])('%s は消せ，回答 ID・出欠表・対象かるた会で絞り込む', async (role) => {
    const client = createAuthedMockClient(createAuthUser({ role, orgId: 'org-A' }), {
      tables: {
        attendance_sheets: [{ data: { source: 'app' } }],
        attendance_responses: [{ data: [{ id: RESPONSE_ID }] }],
      },
    });
    mockApiClient.current = client;

    const res = await DELETE(deleteRequest(), makeParams());

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(client.calls.attendance_sheets.eq).toContainEqual(['id', SHEET_ID]);
    expect(client.calls.attendance_sheets.eq).toContainEqual(['org_id', 'org-A']);
    expect(client.calls.attendance_responses.delete).toHaveLength(1);
    expect(client.calls.attendance_responses.eq).toContainEqual(['id', RESPONSE_ID]);
    expect(client.calls.attendance_responses.eq).toContainEqual(['sheet_id', SHEET_ID]);
    expect(client.calls.attendance_responses.eq).toContainEqual(['org_id', 'org-A']);
  });

  test.each([
    ['出欠表 ID', 'abc', RESPONSE_ID],
    ['回答 ID', SHEET_ID, 'abc'],
  ])('%sが UUID の形でなければ DB に問い合わせずに 404', async (_label, id, responseId) => {
    const client = createAuthedMockClient(MASTER);
    mockApiClient.current = client;

    const res = await DELETE(deleteRequest(), makeParams(id, responseId));

    expect(res.status).toBe(404);
    expect(client.calls.attendance_sheets).toBeUndefined();
    expect(client.calls.attendance_responses).toBeUndefined();
  });

  test('別の会の出欠表（絞り込みで 0 件）は 404 で消さない', async () => {
    const client = createAuthedMockClient(MASTER, { tables: { attendance_sheets: [{ data: null }] } });
    mockApiClient.current = client;

    const res = await DELETE(deleteRequest(), makeParams());

    expect(res.status).toBe(404);
    expect(client.calls.attendance_responses).toBeUndefined();
  });

  test('調整さんの出欠表の回答は 400 で消さない（取り込み直すと戻るため）', async () => {
    const client = createAuthedMockClient(MASTER, { tables: { attendance_sheets: [{ data: { source: 'chouseisan' } }] } });
    mockApiClient.current = client;

    const res = await DELETE(deleteRequest(), makeParams());

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(ATTENDANCE_MESSAGES.notAppSheet);
    expect(client.calls.attendance_responses).toBeUndefined();
  });

  test('回答が無い（別の出欠表の回答・消し済み）は 404', async () => {
    mockApiClient.current = createAuthedMockClient(MASTER, {
      tables: { attendance_sheets: [{ data: { source: 'app' } }], attendance_responses: [{ data: [] }] },
    });

    const res = await DELETE(deleteRequest(), makeParams());

    expect(res.status).toBe(404);
    expect((await res.json()).error).toBe(ATTENDANCE_MESSAGES.responseNotFound);
  });

  test('削除に失敗したら 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    mockApiClient.current = createAuthedMockClient(MASTER, {
      tables: {
        attendance_sheets: [{ data: { source: 'app' } }],
        attendance_responses: [{ data: null, error: { message: 'fail' } }],
      },
    });

    const res = await DELETE(deleteRequest(), makeParams());

    expect(res.status).toBe(500);
  });
});
