// @vitest-environment node
/**
 * 対戦の日の出欠 API（POST /api/attendance-sheets/day）のテスト．
 * 仕様: SPEC_01「対戦決定」の出欠（調整さん）の反映・「出欠」の API 表（editor 以上），
 * SPEC_02 の権限表と「外部サービス（調整さん）からの取得」（直前 1 分以内に取り込んだ出欠表は自動では取り直さない．
 * つながらない出欠表は前回の内容と取得日時を使い，理由を返す）
 *
 * 「最新を取り込む」（force）でも，最短の間隔（15 秒）以内に取り込んだ出欠表は取り直さず保存済みの内容を返す
 *
 * 調整さんへの取得（fetch）は vi.stubGlobal で必ずモックする
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';

import {
  ATTENDANCE_ANSWER,
  ATTENDANCE_AUTO_REFRESH_INTERVAL_MS,
  ATTENDANCE_FORCE_REFRESH_MIN_INTERVAL_MS,
  ATTENDANCE_MESSAGES,
} from '@/constants/attendance';
import { createFakePostgrestClient } from '@/test-utils/fake-postgrest';
import { makeRequest } from '@/test-utils/request';
import {
  createAuthUser,
  createAuthedMockClient,
  createMockSupabaseClient,
  type MockSupabaseClient,
  type QueryResult,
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

const DATE = '2026-12-02';
const SHEET_A = '00000000-0000-4000-8000-0000000000a1';
const SHEET_B = '00000000-0000-4000-8000-0000000000a2';
const HASH_A = 'a'.repeat(32);
const HASH_B = 'b'.repeat(32);
const EDITOR = createAuthUser({ role: 'editor', orgId: 'org-A' });

const PLAYERS = [
  { id: 'p-yamada', name: '山田太郎', name_kana: 'やまだたろう' },
  { id: 'p-tanaka', name: '田中一郎', name_kana: 'たなかいちろう' },
  { id: 'p-s1', name: '鈴木花子', name_kana: 'すずきはなこ' },
  { id: 'p-s2', name: '鈴木花子', name_kana: 'すずきはなこ' },
];

const fetchMock = vi.fn<typeof fetch>();

function chouseisanHtml(): string {
  const data = {
    event: { id: 1, name: '12月', upd_datetime: '2026-12-01 10:00:00', members: [] },
    choices: [{ num: 0, choice: '12/2 18:00-19:30', fixed: 0 }],
  };
  return `<html><script>window.Chouseisan = ${JSON.stringify(data)};</script></html>`;
}

function isoAgo(ms: number): string {
  return new Date(Date.now() - ms).toISOString();
}

type AdminMock = MockSupabaseClient & { rpc: ReturnType<typeof vi.fn> };

function setAdmin(): AdminMock {
  const admin = createMockSupabaseClient({ tables: { players: [{ data: [] }] } }) as AdminMock;
  admin.rpc = vi.fn().mockResolvedValue({ data: null, error: null });
  mockAdminClient.current = admin;
  return admin;
}

function dayRequest(body: unknown, raw = false): NextRequest {
  return makeRequest('http://localhost/api/attendance-sheets/day', {
    method: 'POST',
    body: raw ? (body as string) : JSON.stringify(body),
  });
}

type Fixture = {
  /** 1 回目（その日の候補を含む出欠表を探す）の attendance_choices */
  dayChoices?: QueryResult;
  /** 取り込みの対象（attendance_sheets の 1 回目） */
  targets?: QueryResult;
  /** 取り込み後に読む出欠表（attendance_sheets の 2 回目） */
  sheets?: QueryResult;
  /** 取り込み後に読むその日の候補（attendance_choices の 2 回目） */
  choices?: QueryResult;
  responses?: QueryResult;
  players?: QueryResult;
};

function setClient(fixture: Fixture, user = EDITOR): MockSupabaseClient {
  const client = createAuthedMockClient(user, {
    tables: {
      attendance_choices: [fixture.dayChoices ?? { data: [] }, fixture.choices ?? { data: [] }],
      attendance_sheets: [fixture.targets ?? { data: [] }, fixture.sheets ?? { data: [] }],
      attendance_responses: [fixture.responses ?? { data: [] }],
      players: [fixture.players ?? { data: PLAYERS }],
    },
  });
  mockApiClient.current = client;
  return client;
}

/** 出欠表 A（その日に 2 つの時間帯）だけがある状態 */
function sheetAFixture(fetchedAt: string, responses: unknown[] = []): Fixture {
  return {
    dayChoices: { data: [{ sheet_id: SHEET_A }, { sheet_id: SHEET_A }] },
    targets: { data: [{ id: SHEET_A, source_hash: HASH_A, created_at: '2026-11-20T00:00:00Z', fetched_at: fetchedAt }] },
    sheets: { data: [{ id: SHEET_A, title: '12月 練習', fetched_at: fetchedAt }] },
    choices: {
      data: [
        { id: 'c-early', sheet_id: SHEET_A, position: 0, label: '12/2(水) 18:00-19:30', time_label: '18:00-19:30' },
        { id: 'c-late', sheet_id: SHEET_A, position: 1, label: '12/2(水) 19:30-21:00', time_label: '19:30-21:00' },
      ],
    },
    responses: { data: responses },
  };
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

describe('POST /api/attendance-sheets/day の権限と入力', () => {
  test('未ログインなら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();

    const res = await POST(dayRequest({ date: DATE }));

    expect(res.status).toBe(401);
  });

  test('viewer は 403 で取得しない', async () => {
    mockApiClient.current = createAuthedMockClient(createAuthUser({ role: 'viewer' }));

    const res = await POST(dayRequest({ date: DATE }));

    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test.each([
    ['形が違う', '2026/12/02'],
    ['存在しない月', '2026-13-01'],
    ['文字列でない', 20261202],
    ['未指定', undefined],
    ['実在しない日（2/31）', '2026-02-31'],
    ['平年の 2/29', '2026-02-29'],
    ['0 年', '0000-01-01'],
  ])('日付が不正（%s）なら 400', async (_label, date) => {
    const client = setClient({});

    const res = await POST(dayRequest({ date }));

    expect(res.status).toBe(400);
    expect(client.calls.attendance_choices).toBeUndefined();
  });

  test('refresh が auto / force / none 以外なら 400', async () => {
    setClient({});

    const res = await POST(dayRequest({ date: DATE, refresh: 'always' }));

    expect(res.status).toBe(400);
  });

  test('壊れた JSON は 400', async () => {
    setClient({});

    const res = await POST(dayRequest('{', true));

    expect(res.status).toBe(400);
  });

  test('その日の候補を含む出欠表が無ければ（別の会の出欠表しかない場合も）空を返し，取得しない', async () => {
    const client = setClient({ dayChoices: { data: [] } });

    const res = await POST(dayRequest({ date: DATE }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ date: DATE, slots: [], sheets: [] });
    expect(client.calls.attendance_choices.eq).toContainEqual(['org_id', 'org-A']);
    expect(client.calls.attendance_choices.eq).toContainEqual(['date', DATE]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test.each(['master', 'admin'])('%s も使える', async (role) => {
    setClient(sheetAFixture(isoAgo(10_000)), createAuthUser({ role, orgId: 'org-A' }));

    const res = await POST(dayRequest({ date: DATE, refresh: 'none' }));

    expect(res.status).toBe(200);
  });
});

describe('POST /api/attendance-sheets/day の取り込み直し', () => {
  test('auto（既定）: 1 分以内に取り込んだ出欠表は取り直さない', async () => {
    setClient(sheetAFixture(isoAgo(ATTENDANCE_AUTO_REFRESH_INTERVAL_MS - 5_000)));
    const admin = setAdmin();

    const res = await POST(dayRequest({ date: DATE }));

    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(admin.rpc).not.toHaveBeenCalled();
  });

  test('auto: 1 分より前に取り込んだ出欠表は，service role（操作者付き）で取り込み直す', async () => {
    fetchMock.mockResolvedValue(new Response(chouseisanHtml(), { status: 200 }));
    setClient(sheetAFixture(isoAgo(ATTENDANCE_AUTO_REFRESH_INTERVAL_MS + 5_000)));
    const admin = setAdmin();

    const res = await POST(dayRequest({ date: DATE, refresh: 'auto' }));

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(`https://chouseisan.com/s?h=${HASH_A}`);
    expect(vi.mocked(createAdminClient)).toHaveBeenCalledWith(
      expect.objectContaining({ actorId: EDITOR.id, operationId: expect.any(String) }),
    );
    expect(admin.rpc).toHaveBeenCalledWith(
      'apply_attendance_snapshot',
      expect.objectContaining({ p_org_id: 'org-A', p_sheet_id: SHEET_A }),
    );
    expect((await res.json()).sheets[0].refreshError).toBeNull();
  });

  test('force: 1 分以内でも，最短の間隔（15 秒）より前に取り込んだ出欠表は取り直す', async () => {
    fetchMock.mockResolvedValue(new Response(chouseisanHtml(), { status: 200 }));
    setClient(sheetAFixture(isoAgo(ATTENDANCE_FORCE_REFRESH_MIN_INTERVAL_MS + 1_000)));
    const admin = setAdmin();

    const res = await POST(dayRequest({ date: DATE, refresh: 'force' }));

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(admin.rpc).toHaveBeenCalledWith('apply_attendance_snapshot', expect.objectContaining({ p_sheet_id: SHEET_A }));
    expect((await res.json()).sheets[0].refreshError).toBeNull();
  });

  test('force: 最短の間隔（15 秒）以内に取り込んだ出欠表は取り直さず，保存済みの内容をエラーなしで返す', async () => {
    const fetchedAt = isoAgo(ATTENDANCE_FORCE_REFRESH_MIN_INTERVAL_MS - 5_000);
    setClient(sheetAFixture(fetchedAt, [{ sheet_id: SHEET_A, name: '山田太郎', answers: [1, 3], player_id: 'p-yamada' }]));
    const admin = setAdmin();

    const res = await POST(dayRequest({ date: DATE, refresh: 'force' }));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(admin.rpc).not.toHaveBeenCalled();
    expect(body.sheets[0]).toMatchObject({ id: SHEET_A, fetchedAt, refreshError: null });
    expect(body.slots[0].answers).toEqual({ 'p-yamada': ATTENDANCE_ANSWER.YES });
  });

  test('force: 間隔の境界ちょうど（15 秒前）に取り込んだ出欠表は取り直す', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-02T09:00:00Z'));
    try {
      fetchMock.mockResolvedValue(new Response(chouseisanHtml(), { status: 200 }));
      setClient(sheetAFixture(isoAgo(ATTENDANCE_FORCE_REFRESH_MIN_INTERVAL_MS)));
      setAdmin();

      const res = await POST(dayRequest({ date: DATE, refresh: 'force' }));

      expect(res.status).toBe(200);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  test.each([
    ['無い', undefined],
    ['日時として読めない', 'not-a-date'],
  ])('force: 取得日時が%s出欠表は取りに行く', async (_label, fetchedAt) => {
    fetchMock.mockResolvedValue(new Response(chouseisanHtml(), { status: 200 }));
    setClient(sheetAFixture(fetchedAt as string));
    setAdmin();

    const res = await POST(dayRequest({ date: DATE, refresh: 'force' }));

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('auto: 最短の間隔（15 秒）より前でも 1 分以内なら取り直さない（auto の間隔は 1 分のまま）', async () => {
    setClient(sheetAFixture(isoAgo(ATTENDANCE_FORCE_REFRESH_MIN_INTERVAL_MS + 5_000)));
    setAdmin();

    const res = await POST(dayRequest({ date: DATE, refresh: 'auto' }));

    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('none: 古くても取り直さない', async () => {
    setClient(sheetAFixture(isoAgo(24 * 60 * 60 * 1000)));
    setAdmin();

    const res = await POST(dayRequest({ date: DATE, refresh: 'none' }));

    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test('取り直しに失敗した出欠表は，前回の内容と取得日時を返し，refreshError に理由を入れる', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchMock.mockRejectedValue(new TypeError('fetch failed'));
    const fetchedAt = isoAgo(10 * 60 * 1000);
    setClient(sheetAFixture(fetchedAt, [{ sheet_id: SHEET_A, name: '山田太郎', answers: [1, 3], player_id: 'p-yamada' }]));
    const admin = setAdmin();

    const res = await POST(dayRequest({ date: DATE, refresh: 'force' }));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(admin.rpc).not.toHaveBeenCalled();
    expect(body.sheets[0]).toMatchObject({ id: SHEET_A, fetchedAt, refreshError: ATTENDANCE_MESSAGES.fetchFailed });
    expect(body.slots).toHaveLength(2);
    expect(body.slots[0].answers).toEqual({ 'p-yamada': ATTENDANCE_ANSWER.YES });
  });

  test('一部の出欠表だけ失敗したときは，失敗した出欠表にだけ refreshError を付ける', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchMock.mockImplementation(async (input) =>
      String(input).includes(HASH_A) ? new Response(chouseisanHtml(), { status: 200 }) : new Response('', { status: 404 }),
    );
    const old = isoAgo(10 * 60 * 1000);
    setClient({
      dayChoices: { data: [{ sheet_id: SHEET_A }, { sheet_id: SHEET_B }] },
      targets: {
        data: [
          { id: SHEET_A, source_hash: HASH_A, created_at: '2026-11-20T00:00:00Z', fetched_at: old },
          { id: SHEET_B, source_hash: HASH_B, created_at: '2026-11-20T00:00:00Z', fetched_at: old },
        ],
      },
      sheets: {
        data: [
          { id: SHEET_A, title: 'A', fetched_at: old },
          { id: SHEET_B, title: 'B', fetched_at: old },
        ],
      },
    });
    setAdmin();

    const res = await POST(dayRequest({ date: DATE }));
    const body = await res.json();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const byId = Object.fromEntries(body.sheets.map((s: { id: string }) => [s.id, s]));
    expect(byId[SHEET_A].refreshError).toBeNull();
    expect(byId[SHEET_B].refreshError).toBe(ATTENDANCE_MESSAGES.sourceNotFound);
  });
});

describe('POST /api/attendance-sheets/day の返す内容', () => {
  test('その日の候補を時間帯ごとに返し，選手に当たった回答者の回答だけを選手 ID ごとに入れる', async () => {
    const client = setClient(
      sheetAFixture(isoAgo(1_000), [
        { sheet_id: SHEET_A, name: '山田太郎', answers: [1, 2], player_id: 'p-yamada' },
        { sheet_id: SHEET_A, name: '田中一郎', answers: [3], player_id: 'p-tanaka' },
        { sheet_id: SHEET_A, name: '見学者', answers: [1, 1], player_id: null },
      ]),
    );

    const res = await POST(dayRequest({ date: DATE, refresh: 'none' }));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.date).toBe(DATE);
    expect(body.slots).toEqual([
      {
        choiceId: 'c-early',
        sheetId: SHEET_A,
        sheetTitle: '12月 練習',
        label: '12/2(水) 18:00-19:30',
        timeLabel: '18:00-19:30',
        answers: { 'p-yamada': ATTENDANCE_ANSWER.YES, 'p-tanaka': ATTENDANCE_ANSWER.NO },
      },
      {
        choiceId: 'c-late',
        sheetId: SHEET_A,
        sheetTitle: '12月 練習',
        label: '12/2(水) 19:30-21:00',
        timeLabel: '19:30-21:00',
        // 候補より短い回答は未回答
        answers: { 'p-yamada': ATTENDANCE_ANSWER.MAYBE, 'p-tanaka': ATTENDANCE_ANSWER.NONE },
      },
    ]);
    // 対象かるた会と，その日の候補に絞り込む
    expect(client.calls.attendance_choices.eq).toContainEqual(['org_id', 'org-A']);
    expect(client.calls.attendance_sheets.eq).toContainEqual(['org_id', 'org-A']);
    expect(client.calls.attendance_responses.eq).toContainEqual(['org_id', 'org-A']);
    expect(client.calls.players.is).toContainEqual(['deleted_at', null]);
  });

  test('同じ選手に複数の回答者が当たったら ○ > △ > × > 未回答 の順で採る', async () => {
    setClient(
      sheetAFixture(isoAgo(1_000), [
        // 早い時間帯: × と ○ → ○，遅い時間帯: 未回答 と △ → △
        { sheet_id: SHEET_A, name: '山田太郎', answers: [3, 0], player_id: 'p-yamada' },
        { sheet_id: SHEET_A, name: 'やまだたろう', answers: [1, 2], player_id: 'p-yamada' },
        // 早い時間帯: 未回答 と × → ×
        { sheet_id: SHEET_A, name: '田中一郎', answers: [0, 1], player_id: 'p-tanaka' },
        { sheet_id: SHEET_A, name: 'たなかいちろう', answers: [3, 3], player_id: 'p-tanaka' },
      ]),
    );

    const res = await POST(dayRequest({ date: DATE, refresh: 'none' }));
    const body = await res.json();

    expect(body.slots[0].answers).toEqual({ 'p-yamada': ATTENDANCE_ANSWER.YES, 'p-tanaka': ATTENDANCE_ANSWER.NO });
    expect(body.slots[1].answers).toEqual({ 'p-yamada': ATTENDANCE_ANSWER.MAYBE, 'p-tanaka': ATTENDANCE_ANSWER.YES });
  });

  test('選手に当たらなかった名前を，一致する選手なし（unmatchedNames）と同姓同名（ambiguousNames）に分けて返す', async () => {
    setClient(
      sheetAFixture(isoAgo(1_000), [
        { sheet_id: SHEET_A, name: '山田太郎', answers: [1, 1], player_id: 'p-yamada' },
        { sheet_id: SHEET_A, name: '鈴木 花子', answers: [1, 1], player_id: null },
        { sheet_id: SHEET_A, name: '見学者', answers: [1, 1], player_id: null },
        { sheet_id: SHEET_A, name: '佐藤次郎', answers: [2, 2], player_id: null },
      ]),
    );

    const res = await POST(dayRequest({ date: DATE, refresh: 'none' }));
    const body = await res.json();

    expect(body.sheets).toHaveLength(1);
    expect(body.sheets[0]).toMatchObject({ id: SHEET_A, title: '12月 練習', refreshError: null });
    expect(body.sheets[0].unmatchedNames).toEqual(['見学者', '佐藤次郎']);
    expect(body.sheets[0].ambiguousNames).toEqual(['鈴木 花子']);
    // 当たっていない回答者は時間帯の回答に入らない
    expect(Object.keys(body.slots[0].answers)).toEqual(['p-yamada']);
  });

  test('その日の出欠表の回答が 1 回の取得の上限（max_rows）を超えても，全員の回答を回答者の並び順で返す', async () => {
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const org = { org_id: 'org-A' };
    const sheetIds = [1, 2, 3, 4].map(id);
    // 回答者 300 人の出欠表が 4 つ．id の順は position の逆にする
    const responses = sheetIds.flatMap((sheetId, s) =>
      Array.from({ length: 300 }, (_, i) => ({
        ...org,
        id: id(s * 300 + (299 - i)),
        sheet_id: sheetId,
        position: i,
        name: `回答者${i}`,
        answers: [ATTENDANCE_ANSWER.YES],
        player_id: i < 298 ? `p${i}` : null,
      })),
    );
    const data = createFakePostgrestClient({
      tables: {
        attendance_sheets: sheetIds.map((sheetId) => ({ ...org, id: sheetId, source: 'app', title: sheetId, fetched_at: null })),
        attendance_choices: sheetIds.map((sheetId, s) => ({
          ...org, id: id(s), sheet_id: sheetId, date: DATE, position: 0, label: '12/2(水)', time_label: null,
        })),
        attendance_responses: responses,
      },
      maxRows: 1000,
    });
    const client = setClient({});
    const authFrom = client.from.getMockImplementation() as (table: string) => unknown;
    client.from.mockImplementation((table: string) =>
      table.startsWith('attendance_') ? data.from(table as 'attendance_sheets') : authFrom(table),
    );

    const res = await POST(dayRequest({ date: DATE, refresh: 'none' }));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.slots.map((s: { answers: object }) => Object.keys(s.answers).length)).toEqual([298, 298, 298, 298]);
    expect(body.sheets.map((s: { unmatchedNames: string[] }) => s.unmatchedNames)).toEqual(
      sheetIds.map(() => ['回答者298', '回答者299']),
    );
  });

  test('回答の読み込みに失敗したら 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setClient({ ...sheetAFixture(isoAgo(1_000)), responses: { data: null, error: { message: 'fail' } } });

    const res = await POST(dayRequest({ date: DATE, refresh: 'none' }));

    expect(res.status).toBe(500);
  });

  test('読み込みに失敗したら 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setClient({ dayChoices: { data: null, error: { message: 'fail' } } });

    const res = await POST(dayRequest({ date: DATE }));

    expect(res.status).toBe(500);
  });
});

describe('POST /api/attendance-sheets/day のアプリの出欠表（Issue #274）', () => {
  const SHEET_APP = '00000000-0000-4000-8000-0000000000a3';
  const OLD = isoAgo(ATTENDANCE_AUTO_REFRESH_INTERVAL_MS * 10);

  /** 調整さんの出欠表 A とアプリの出欠表がどちらもその日の候補を持つ状態 */
  function mixedFixture(): Fixture {
    return {
      dayChoices: { data: [{ sheet_id: SHEET_A }, { sheet_id: SHEET_APP }] },
      targets: {
        data: [
          { id: SHEET_A, source: 'chouseisan', source_hash: HASH_A, created_at: '2026-11-20T00:00:00Z', fetched_at: OLD },
          { id: SHEET_APP, source: 'app', source_hash: null, created_at: '2026-11-20T00:00:00Z', fetched_at: OLD },
        ],
      },
      sheets: {
        data: [
          { id: SHEET_A, source: 'chouseisan', title: '12月 練習', fetched_at: OLD },
          { id: SHEET_APP, source: 'app', title: '2026年12月の練習', fetched_at: OLD },
        ],
      },
      choices: {
        data: [
          { id: 'c-a', sheet_id: SHEET_A, position: 0, label: '12/2(水) 18:00-19:30', time_label: '18:00-19:30' },
          { id: 'c-app', sheet_id: SHEET_APP, position: 3, label: '12/2(水)', time_label: null },
        ],
      },
      responses: {
        data: [
          // アプリの出欠表の回答も position を添字にした配列
          { sheet_id: SHEET_APP, name: '田中一郎', answers: [0, 0, 0, ATTENDANCE_ANSWER.YES], player_id: 'p-tanaka' },
          { sheet_id: SHEET_APP, name: '見学者', answers: [0, 0, 0, ATTENDANCE_ANSWER.YES], player_id: null },
        ],
      },
    };
  }

  test.each(['auto', 'force'])('%s でもアプリの出欠表は取り込み直さない（調整さんの出欠表だけ取り込む）', async (refresh) => {
    fetchMock.mockResolvedValue(new Response(chouseisanHtml(), { status: 200 }));
    setClient(mixedFixture());
    const admin = setAdmin();

    const res = await POST(dayRequest({ date: DATE, refresh }));

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(`https://chouseisan.com/s?h=${HASH_A}`);
    expect(admin.rpc).toHaveBeenCalledTimes(1);
    expect(admin.rpc.mock.calls[0][1]).toMatchObject({ p_sheet_id: SHEET_A });
  });

  test('アプリの出欠表だけなら調整さんへ取りに行かない', async () => {
    const fixture = mixedFixture();
    setClient({
      ...fixture,
      dayChoices: { data: [{ sheet_id: SHEET_APP }] },
      targets: { data: [(fixture.targets!.data as unknown[])[1]] },
    });
    setAdmin();

    const res = await POST(dayRequest({ date: DATE, refresh: 'force' }));

    expect(res.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(vi.mocked(createAdminClient)).not.toHaveBeenCalled();
  });

  test('出欠表ごとに取り込み元（source）を返し，アプリの出欠表の保存済みの回答を時間帯に反映する', async () => {
    setClient(mixedFixture());
    setAdmin();

    const res = await POST(dayRequest({ date: DATE, refresh: 'none' }));
    const body = await res.json();

    expect(res.status).toBe(200);
    const sheetById = Object.fromEntries(body.sheets.map((s: { id: string }) => [s.id, s]));
    expect(sheetById[SHEET_A]).toMatchObject({ source: 'chouseisan' });
    expect(sheetById[SHEET_APP]).toMatchObject({ source: 'app', refreshError: null, unmatchedNames: ['見学者'] });
    const appSlot = body.slots.find((s: { choiceId: string }) => s.choiceId === 'c-app');
    expect(appSlot).toMatchObject({ sheetId: SHEET_APP, sheetTitle: '2026年12月の練習', timeLabel: null });
    expect(appSlot.answers).toEqual({ 'p-tanaka': ATTENDANCE_ANSWER.YES });
  });
});
