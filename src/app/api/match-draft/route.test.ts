// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { MATCH_DRAFT_MESSAGES } from '@/constants/match-draft';
import { draftOf, draftPair, pid } from '@/test-utils/match-draft';
import { makeRequest } from '@/test-utils/request';
import {
  createAuthedMockClient,
  createAuthUser,
  createMockSupabaseClient,
  type QueryResult,
} from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));

import { GET, PUT } from './route';

const USER = createAuthUser();
const DRAFT = draftOf({ participantIds: [pid(1), pid(2)], pairs: [draftPair(pid(1), pid(2))] });
const UPDATED_AT = '2026-12-22T00:00:00Z';
const DAY_MS = 24 * 60 * 60 * 1000;
const dateAfter = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);
const VALID = { expectedVersion: 3, date: dateAfter(0), state: DRAFT };

function setup({ role = 'editor', row, rpc = {} }: { role?: string; row?: QueryResult; rpc?: QueryResult } = {}) {
  const client = Object.assign(
    createAuthedMockClient({ ...USER, role }, { tables: row ? { match_drafts: [row] } : {} }),
    { rpc: vi.fn().mockResolvedValue({ data: null, error: null, ...rpc }) },
  );
  mockApiClient.current = client;
  return client;
}

const put = (body: unknown) =>
  PUT(makeRequest('http://localhost/api/match-draft', { method: 'PUT', body: JSON.stringify(body) }));

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('GET /api/match-draft', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    expect((await GET()).status).toBe(401);
  });

  test('viewer でも，この会の下書きを読める', async () => {
    const client = setup({
      role: 'viewer',
      row: { data: { version: 3, date: '2026-12-22', state: DRAFT, updated_at: UPDATED_AT } },
    });
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ version: 3, date: '2026-12-22', state: DRAFT, updatedAt: UPDATED_AT });
    expect(client.calls.match_drafts.eq).toEqual([['org_id', USER.orgId]]);
  });

  test('下書きがまだ無ければ version 0 を返す', async () => {
    setup();
    expect(await (await GET()).json()).toEqual({ version: 0, date: null, state: null, updatedAt: null });
  });

  test('DB エラーは 500 で，内部の情報を返さない', async () => {
    setup({ row: { error: { message: 'secret detail' } } });
    const res = await GET();
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('secret');
  });
});

describe('PUT /api/match-draft', () => {
  test('viewer は 403 で，DB 関数を呼ばない', async () => {
    const client = setup({ role: 'viewer' });
    expect((await put(VALID)).status).toBe(403);
    expect(client.rpc).not.toHaveBeenCalled();
  });

  test('見ていた version・日付・検証した下書きだけを，アクティブな会に対して保存する', async () => {
    const client = setup({ rpc: { data: { ok: true, version: 4, updated_at: UPDATED_AT } } });
    const res = await put({ ...VALID, orgId: 'other-org', state: { ...DRAFT, extra: 'x' } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ version: 4, updatedAt: UPDATED_AT });
    expect(client.rpc.mock.calls).toEqual([
      ['save_match_draft', { p_org_id: USER.orgId, p_expected_version: 3, p_date: VALID.date, p_state: DRAFT }],
    ]);
  });

  test('version が違えば 409 で最新の下書きを返す', async () => {
    setup({ rpc: { data: { ok: false, version: 9, date: '2026-12-21', state: DRAFT, updated_at: UPDATED_AT } } });
    const res = await put(VALID);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ version: 9, date: '2026-12-21', state: DRAFT, updatedAt: UPDATED_AT });
  });

  test.each([
    ['ボディがオブジェクトでない', []],
    ['version が無い', { ...VALID, expectedVersion: undefined }],
    ['version が負', { ...VALID, expectedVersion: -1 }],
    ['version が小数', { ...VALID, expectedVersion: 1.5 }],
    ['version が文字列', { ...VALID, expectedVersion: '3' }],
    ['日付が無い', { ...VALID, date: undefined }],
    ['日付の形が違う', { ...VALID, date: '2026/12/22' }],
    ['実在しない日付', { ...VALID, date: '2026-02-30' }],
    ['下書きが無い', { ...VALID, state: undefined }],
    ['下書きの形が違う', { ...VALID, state: { ...DRAFT, participantIds: ['x'] } }],
    ['知らない形式の版', { ...VALID, state: { ...DRAFT, v: 2 } }],
  ])('%sなら 400 で，DB 関数を呼ばない', async (_label, body) => {
    const client = setup();
    expect((await put(body)).status).toBe(400);
    expect(client.rpc).not.toHaveBeenCalled();
  });

  test('世界のどこでもまだ来ていない日付は 400（時計の進んだ端末）', async () => {
    const client = setup();
    const res = await put({ ...VALID, date: dateAfter(2) });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: MATCH_DRAFT_MESSAGES.futureDate });
    expect(client.rpc).not.toHaveBeenCalled();
  });

  test('UTC+14 の地域でもう来ている日付は受け付ける', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T10:00:00Z') });
    try {
      setup({ rpc: { data: { ok: true, version: 4, updated_at: UPDATED_AT } } });
      expect((await put({ ...VALID, date: '2026-12-23' })).status).toBe(200);
      vi.setSystemTime(new Date('2026-12-22T09:59:59Z'));
      expect((await put({ ...VALID, date: '2026-12-23' })).status).toBe(400);
    } finally {
      vi.useRealTimers();
    }
  });

  test.each([
    ['match_draft_forbidden', 403],
    ['some internal error', 500],
  ])('DB 関数のエラー（%s）は %i', async (message, status) => {
    setup({ rpc: { error: { message } } });
    const res = await put(VALID);
    expect(res.status).toBe(status);
    expect(await res.text()).not.toContain(message);
  });
});
