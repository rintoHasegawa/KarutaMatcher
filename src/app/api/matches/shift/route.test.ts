// @vitest-environment node
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';
import { makeRequest } from '@/test-utils/request';

import {
  createAuthUser,
  createAuthedMockClient,
  createMockSupabaseClient,
} from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));

import { PUT } from './route';

const USER = createAuthUser();

function buildRequest(body: unknown): NextRequest {
  return makeRequest('http://localhost/api/matches/shift', {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('PUT /api/matches/shift', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await PUT(buildRequest({ date: '2026-04-01' }));
    expect(res.status).toBe(401);
  });

  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await PUT(buildRequest({ date: '2026-04-01' }));
    expect(res.status).toBe(403);
  });

  test('日付がなければ 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await PUT(buildRequest({}));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('日付は必須です');
  });

  test('対象行がなければ success を返す', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: [] }] },
    });
    const res = await PUT(buildRequest({ date: '2026-04-01' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });

  test('取得エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: null, error: { message: 'fetch fail' } }] },
    });
    const res = await PUT(buildRequest({ date: '2026-04-01' }));
    expect(res.status).toBe(500);
  });

  test('既に連番なら更新せず success を返す', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        matches: [{ data: [{ id: 'm1', match_no: 1 }, { id: 'm2', match_no: 2 }] }],
        match_rests: [{ data: [] }],
      },
    });
    mockApiClient.current = client;
    const res = await PUT(buildRequest({ date: '2026-04-01' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    // 連番なので matches への update は発生しない
    expect(client.calls.matches.update).toBeUndefined();
  });

  test('歯抜けの試合番号を連番に詰める（[1,3] → 3 を 2 に更新）', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        matches: [
          { data: [{ id: 'm1', match_no: 1 }, { id: 'm3', match_no: 3 }] }, // 取得
          { data: null, error: null }, // matches update（3→2）
        ],
        match_rests: [
          { data: [] }, // 孤立した休みの検索
          { data: null, error: null }, // match_rests 連動 update
        ],
      },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ date: '2026-04-01' }));
    expect(res.status).toBe(200);

    const updates = client.calls.matches.update ?? [];
    // 1 はそのまま、3 だけが 2 に更新される（1 回のみ）
    expect(updates.length).toBe(1);
    expect((updates[0][0] as { match_no: number }).match_no).toBe(2);
  });

  test('matches に存在しない休みレコードは孤児として削除する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        matches: [{ data: [{ id: 'm1', match_no: 1 }] }],
        match_rests: [
          // 試合番号 1 は有効、5 は孤児
          { data: [{ id: 'r1', match_no: 1 }, { id: 'r5', match_no: 5 }] },
          { data: null, error: null }, // delete
        ],
      },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ date: '2026-04-01' }));
    expect(res.status).toBe(200);

    expect(client.calls.match_rests.delete).toEqual([[]]);
    // delete().in('id', [...]) に孤児 id のみが渡る
    const inArgs = client.calls.match_rests.in[0];
    expect(inArgs[0]).toBe('id');
    expect(inArgs[1]).toEqual(['r5']);
  });

  test('match_rests 連動更新エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        matches: [
          { data: [{ id: 'm1', match_no: 2 }] }, // 2 を 1 に詰める
          { data: null, error: null }, // matches update（成功）
        ],
        match_rests: [
          { data: [] }, // 孤立した休みの検索
          { data: null, error: { message: 'rest update fail' } }, // 連動 update（失敗）
        ],
      },
    });
    const res = await PUT(buildRequest({ date: '2026-04-01' }));
    expect(res.status).toBe(500);
  });

  test('match update エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        matches: [
          { data: [{ id: 'm1', match_no: 2 }] }, // 2 を 1 に詰める必要あり
          { data: null, error: { message: 'update fail' } },
        ],
      },
    });
    const res = await PUT(buildRequest({ date: '2026-04-01' }));
    expect(res.status).toBe(500);
  });
});

/**
 * 期待（孤立した休み）: 対戦の無い試合番号に残った休みは，番号を詰める前に消す．
 * 後から消すと，詰めた先の番号に残った休みが UNIQUE(org_id, date, match_no) で衝突するか，別の試合の休みになる
 */
describe('PUT /api/matches/shift の孤立した休み', () => {
  type Row = { id: string; match_no: number };
  type Result = { data: Row[] | null; error: { message: string } | null };

  /**
   * 行を実際に書き換える簡易 DB．match_rests は本物と同じく 1 試合 1 休みの UNIQUE 制約を持つ
   * （結果を順に返す共通モックでは，更新と削除の順序による衝突を再現できない）．
   * afterRead は，そのテーブルを最初に読んだ直後に割り込むほかの人の操作
   */
  function createShiftDb(
    initial: { matches: Row[]; match_rests: Row[] },
    afterRead: Partial<Record<keyof typeof initial, (db: typeof initial) => void>> = {},
  ) {
    const interrupts = { ...afterRead };
    const client = createAuthedMockClient(USER);
    const db = structuredClone(initial);
    const fromOther = client.from.getMockImplementation() as (table: string) => unknown;

    client.from.mockImplementation((table: string) => {
      if (table !== 'matches' && table !== 'match_rests') return fromOther(table);

      let matchNo: number | undefined;
      const inFilters: Array<(row: Row) => boolean> = [];
      let newNo: number | undefined;
      let isDelete = false;

      const run = (): Result => {
        const targets = db[table].filter(
          (r) => (matchNo === undefined || r.match_no === matchNo) && inFilters.every((matches) => matches(r)),
        );
        if (isDelete) {
          db[table] = db[table].filter((r) => !targets.includes(r));
          return { data: null, error: null };
        }
        if (newNo === undefined) {
          const data = structuredClone(targets);
          interrupts[table]?.(db);
          delete interrupts[table];
          return { data, error: null };
        }
        const isTaken = db[table].some((r) => r.match_no === newNo && !targets.includes(r));
        if (table === 'match_rests' && targets.length > 0 && isTaken) {
          return { data: null, error: { message: 'duplicate key value violates unique constraint' } };
        }
        for (const r of targets) r.match_no = newNo;
        return { data: null, error: null };
      };

      const builder = {
        select: () => builder,
        order: () => builder,
        update: (values: { match_no: number }) => {
          newNo = values.match_no;
          return builder;
        },
        delete: () => {
          isDelete = true;
          return builder;
        },
        eq: (column: string, value: unknown) => {
          if (column === 'match_no') matchNo = value as number;
          return builder;
        },
        in: (column: 'id' | 'match_no', values: unknown[]) => {
          inFilters.push((row) => values.includes(row[column]));
          return builder;
        },
        then: (resolve: (value: Result) => unknown) => resolve(run()),
      };
      return builder;
    });

    return { client, db };
  }

  test('詰めた先の番号に孤立した休みがあっても，休みごと番号を詰める', async () => {
    const { client, db } = createShiftDb({
      matches: [{ id: 'm1', match_no: 1 }, { id: 'm3', match_no: 3 }],
      match_rests: [{ id: 'r2', match_no: 2 }, { id: 'r3', match_no: 3 }],
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ date: '2026-04-01' }));

    expect(res.status).toBe(200);
    expect(db.matches).toEqual([{ id: 'm1', match_no: 1 }, { id: 'm3', match_no: 2 }]);
    expect(db.match_rests).toEqual([{ id: 'r3', match_no: 2 }]);
  });

  test('休みの無い試合を詰めた先に孤立した休みがあっても，その試合の休みにしない', async () => {
    const { client, db } = createShiftDb({
      matches: [{ id: 'm1', match_no: 1 }, { id: 'm3', match_no: 3 }],
      match_rests: [{ id: 'r1', match_no: 1 }, { id: 'r2', match_no: 2 }],
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ date: '2026-04-01' }));

    expect(res.status).toBe(200);
    expect(db.match_rests).toEqual([{ id: 'r1', match_no: 1 }]);
  });

  test.each([
    ['取得', [{ data: null, error: { message: 'select fail' } }]],
    ['削除', [{ data: [{ id: 'r2', match_no: 2 }] }, { data: null, error: { message: 'delete fail' } }]],
  ])('孤立した休みの%sに失敗したら 500 で，番号を変えない', async (_label, restResults) => {
    const client = createAuthedMockClient(USER, {
      tables: {
        matches: [{ data: [{ id: 'm1', match_no: 1 }, { id: 'm3', match_no: 3 }] }, { data: null }],
        match_rests: restResults,
      },
    });
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ date: '2026-04-01' }));

    expect(res.status).toBe(500);
    expect(client.calls.matches.update).toBeUndefined();
  });

  test('対戦を読んだ直後にほかの人が保存した試合の休みは，孤立とみなさず残す', async () => {
    const { client, db } = createShiftDb(
      { matches: [{ id: 'm1', match_no: 1 }], match_rests: [{ id: 'r1', match_no: 1 }] },
      {
        matches: (current) => {
          current.matches.push({ id: 'm2', match_no: 2 });
          current.match_rests.push({ id: 'r2', match_no: 2 });
        },
      },
    );
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ date: '2026-04-01' }));

    expect(res.status).toBe(200);
    expect(db.match_rests).toEqual([{ id: 'r1', match_no: 1 }, { id: 'r2', match_no: 2 }]);
  });

  test('休みを読んだ直後にほかの人の操作で番号が詰まっても，動いた先の試合の休みは消さない', async () => {
    const { client, db } = createShiftDb(
      {
        matches: [{ id: 'm1', match_no: 1 }, { id: 'm3', match_no: 3 }],
        match_rests: [{ id: 'r3', match_no: 3 }],
      },
      {
        match_rests: (current) => {
          current.matches[1].match_no = 2;
          current.match_rests[0].match_no = 2;
        },
      },
    );
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ date: '2026-04-01' }));

    expect(res.status).toBe(200);
    expect(db.match_rests).toEqual([{ id: 'r3', match_no: 2 }]);
  });

  test('対戦が 1 件も無い日は，休みに触れない', async () => {
    const { client, db } = createShiftDb({ matches: [], match_rests: [{ id: 'r1', match_no: 1 }] });
    mockApiClient.current = client;

    const res = await PUT(buildRequest({ date: '2026-04-01' }));

    expect(res.status).toBe(200);
    expect(db.match_rests).toEqual([{ id: 'r1', match_no: 1 }]);
  });
});

/**
 * 期待（入力検証）: 壊れた JSON・オブジェクトでないボディは 400「リクエストの形式が不正です」．
 * 日付が未指定・文字列でなければ 400「日付は必須です」，形式違い・実在しない日付は 400「日付の形式が不正です」．
 * いずれも DB に問い合わせず，書き込みもしない
 */
describe('PUT /api/matches/shift の入力検証', () => {
  function rawRequest(raw: string): NextRequest {
    return makeRequest('http://localhost/api/matches/shift', { method: 'PUT', body: raw });
  }

  /** 認証（memberships）以外のテーブルに触れていない */
  function expectNoDbAccess(client: ReturnType<typeof createAuthedMockClient>) {
    expect(Object.keys(client.calls).filter((t) => t !== 'memberships')).toEqual([]);
  }

  test.each([
    ['壊れた JSON', '{"date":'],
    ['null', 'null'],
    ['配列', '["2026-04-01"]'],
    ['数値', '1'],
  ])('ボディが %s なら 400 で書き込まない', async (_label, raw) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await PUT(rawRequest(raw));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('リクエストの形式が不正です');
    expectNoDbAccess(client);
  });

  test.each([
    ['スラッシュ区切り', '2026/04/01'],
    ['存在しない日付', '2026-02-31'],
    ['ゼロ埋めなし', '2026-4-1'],
  ])('日付が %s なら 400「日付の形式が不正です」で書き込まない', async (_label, date) => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await PUT(buildRequest({ date }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('日付の形式が不正です');
    expectNoDbAccess(client);
  });

  test('日付が数値なら 400「日付は必須です」で書き込まない', async () => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await PUT(buildRequest({ date: 20260401 }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('日付は必須です');
    expectNoDbAccess(client);
  });

  test('日付が未指定でも DB に触れない', async () => {
    const client = createAuthedMockClient(USER);
    mockApiClient.current = client;
    const res = await PUT(buildRequest({}));
    expect(res.status).toBe(400);
    expectNoDbAccess(client);
  });
});
