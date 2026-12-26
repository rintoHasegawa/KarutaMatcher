// @vitest-environment node
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { NextRequest } from 'next/server';

import { EDIT_CONFLICT_MESSAGES } from '@/constants/messages';
import { MAX_MATCHES_PER_SAVE } from '@/lib/api/match-save';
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

import { GET, POST } from './route';

const USER = createAuthUser();

// 選手 ID は UUID の形（route は UUID の形でない ID を 400 で弾く）
const P_A = '00000000-0000-4000-8000-00000000000a';
const P_B = '00000000-0000-4000-8000-00000000000b';
const P_REST = '00000000-0000-4000-8000-0000000000e1';
const OTHER_ORG_PLAYER = '00000000-0000-4000-8000-0000000000f1';

/** players の問い合わせ結果（この会の選手）を作る */
function ownPlayers(...players: Array<{ id: string; rank?: string; deleted?: boolean }>) {
  return {
    data: players.map((p) => ({
      id: p.id,
      rank: p.rank ?? 'C',
      deleted_at: p.deleted ? '2026-01-01T00:00:00Z' : null,
    })),
  };
}

function postBody(body: Record<string, unknown>): RequestInit {
  return { method: 'POST', body: JSON.stringify(body) };
}

const PAIR = { player1Id: P_A, player2Id: P_B, player1Rank: 'A', player2Rank: 'B' };

function buildRequest(url: string, init?: RequestInit): NextRequest {
  return makeRequest(url, init);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/matches', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    const res = await GET(buildRequest('http://localhost/api/matches'));
    expect(res.status).toBe(401);
  });

  test('対戦履歴を返す', async () => {
    const matches = [{ id: 'm1', date: '2026-04-01', match_no: 1 }];
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: matches }] },
    });
    const res = await GET(buildRequest('http://localhost/api/matches'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(matches);
  });

  test('date_from・date_to で，自分の会の対戦を期間（両端を含む）に絞り込む', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { matches: [{ data: [] }] },
    });
    mockApiClient.current = client;
    const res = await GET(
      buildRequest('http://localhost/api/matches?date_from=2026-01-01&date_to=2026-12-31'),
    );
    expect(res.status).toBe(200);
    expect(client.calls.matches.eq).toEqual([['org_id', USER.orgId]]);
    expect(client.calls.matches.gte).toEqual([['date', '2026-01-01']]);
    expect(client.calls.matches.lte).toEqual([['date', '2026-12-31']]);
  });

  test('Supabase エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: null, error: { message: 'fail' } }] },
    });
    const res = await GET(buildRequest('http://localhost/api/matches'));
    expect(res.status).toBe(500);
  });

  // Issue #165: 同じ試合の中のペアの順序が読み込むたびに入れ替わらないよう，
  // 日付・試合番号の降順に加えて id の昇順で並びを固定する
  test('日付降順 → 試合番号降順（数の大小）→ id 昇順で返す', async () => {
    const newestFirst = [
      { id: 'm5', date: '2026-04-02', match_no: 1 },
      { id: 'm1', date: '2026-04-01', match_no: 10 },
      { id: 'm2', date: '2026-04-01', match_no: 2 },
      { id: 'm4', date: '2026-04-01', match_no: 2 },
      { id: 'm3', date: '2026-03-31', match_no: 3 },
    ];
    const byId = [...newestFirst].sort((a, b) => a.id.localeCompare(b.id));
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { matches: [{ data: byId }] },
    });
    const res = await GET(buildRequest('http://localhost/api/matches'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(newestFirst);
  });
});

describe('POST /api/matches', () => {
  const URL = 'http://localhost/api/matches';

  test('viewer は 403', async () => {
    mockApiClient.current = createAuthedMockClient({ ...USER, role: 'viewer' });
    const res = await POST(buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [] })));
    expect(res.status).toBe(403);
  });

  test('日付がなければ 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await POST(buildRequest(URL, postBody({ matchNo: 1, pairs: [PAIR] })));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('日付は必須です');
  });

  test('試合番号が不正なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await POST(buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 0, pairs: [PAIR] })));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('試合番号が不正です');
  });

  test('ペアが空なら 400', async () => {
    mockApiClient.current = createAuthedMockClient(USER);
    const res = await POST(buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [] })));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('ペアデータは必須です');
  });

  test('正常時は 201 で作成された対戦を返す', async () => {
    const created = [{ id: 'm1' }];
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P_A }, { id: P_B })], matches: [{ data: created }] },
    });
    const res = await POST(buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [PAIR] })));
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual(created);
  });

  test('insert エラー時は 500', async () => {
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P_A }, { id: P_B })],
        matches: [{ data: null, error: { message: 'insert fail' } }],
      },
    });
    const res = await POST(buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [PAIR] })));
    expect(res.status).toBe(500);
  });

  test('insert ペイロードに org_id / date / match_no / updated_by が組み込まれる', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P_A }, { id: P_B })], matches: [{ data: [{ id: 'm1' }] }] },
    });
    mockApiClient.current = client;

    await POST(
      buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 3, pairs: [{ ...PAIR, note: 'メモ' }] })),
    );

    const inserted = client.calls.matches.insert[0][0] as Array<Record<string, unknown>>;
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      org_id: 'org-1',
      date: '2026-04-01',
      match_no: 3,
      player1_id: P_A,
      player2_id: P_B,
      player1_rank: 'A',
      player2_rank: 'B',
      note: 'メモ',
      updated_by: 'user-1',
    });
  });

  test('note 省略時は空文字が補完される', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P_A }, { id: P_B })], matches: [{ data: [{ id: 'm1' }] }] },
    });
    mockApiClient.current = client;

    await POST(buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [PAIR] })));

    const inserted = client.calls.matches.insert[0][0] as Array<Record<string, unknown>>;
    expect(inserted[0].note).toBe('');
  });

  test('rank 未指定なら players から取得して補完する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P_A, rank: 'C' }, { id: P_B, rank: 'D' })],
        matches: [{ data: [{ id: 'm1' }] }],
      },
    });
    mockApiClient.current = client;

    await POST(
      buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [{ player1Id: P_A, player2Id: P_B }] })),
    );

    // 級の補完は x-org-id のかるた会の選手に絞る（SPEC_02「マルチテナント」）
    expect(client.calls.players.eq).toContainEqual(['org_id', USER.orgId]);
    const inserted = client.calls.matches.insert[0][0] as Array<Record<string, unknown>>;
    expect(inserted[0].player1_rank).toBe('C');
    expect(inserted[0].player2_rank).toBe('D');
  });

  test('ペイロードの級はサーバー側の級より優先される', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P_A, rank: 'C' }, { id: P_B, rank: 'D' })],
        matches: [{ data: [{ id: 'm1' }] }],
      },
    });
    mockApiClient.current = client;

    await POST(
      buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [{ player1Id: P_A, player2Id: P_B, player1Rank: 'A' }] })),
    );

    const inserted = client.calls.matches.insert[0][0] as Array<Record<string, unknown>>;
    expect(inserted[0].player1_rank).toBe('A');
    expect(inserted[0].player2_rank).toBe('D');
  });

  test('restPlayerId 指定時は match_rests に休み選手を記録する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P_A }, { id: P_B }, { id: P_REST })],
        matches: [{ data: [{ id: 'm1' }] }],
        match_rests: [{ data: null, error: null }],
      },
    });
    mockApiClient.current = client;

    await POST(
      buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [PAIR], restPlayerId: P_REST })),
    );

    expect(client.calls.match_rests?.upsert).toHaveLength(1);
    const restUpsert = client.calls.match_rests.upsert[0][0] as Record<string, unknown>;
    expect(restUpsert).toMatchObject({
      org_id: 'org-1',
      date: '2026-04-01',
      match_no: 1,
      player_id: P_REST,
      updated_by: 'user-1',
    });
    // 1 試合 1 休みの UNIQUE 制約に合わせて衝突キーを指定する
    expect(client.calls.match_rests.upsert[0][1]).toEqual({
      onConflict: 'org_id,date,match_no',
    });
  });

  test('休み記録は upsert 1 回のみで、insert/delete による二重登録をしない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P_A }, { id: P_B }, { id: P_REST })],
        matches: [{ data: [{ id: 'm1' }] }],
        match_rests: [{ data: null, error: null }],
      },
    });
    mockApiClient.current = client;

    await POST(
      buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [PAIR], restPlayerId: P_REST })),
    );

    expect(client.calls.match_rests.upsert).toHaveLength(1);
    expect(client.calls.match_rests.insert).toBeUndefined();
    expect(client.calls.match_rests.delete).toBeUndefined();
  });

  test('match_rests への記録失敗時は 500', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P_A }, { id: P_B }, { id: P_REST })],
        matches: [{ data: [{ id: 'm1' }] }], // 本体 insert は成功
        match_rests: [{ data: null, error: { message: 'rest insert fail' } }],
      },
    });
    mockApiClient.current = client;

    const res = await POST(
      buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [PAIR], restPlayerId: P_REST })),
    );

    expect(res.status).toBe(500);
  });

  test('restPlayerId 未指定なら match_rests には書き込まない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P_A }, { id: P_B })], matches: [{ data: [{ id: 'm1' }] }] },
    });
    mockApiClient.current = client;

    await POST(buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [PAIR] })));

    expect(client.calls.match_rests).toBeUndefined();
  });

  test('shiftExisting 指定で既存試合があれば match_no を +1 ずらす', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P_A }, { id: P_B })],
        matches: [
          { data: [{ match_no: 1 }] }, // 既存チェック（指定 matchNo が存在）
          { data: [{ id: 'x1', match_no: 1 }, { id: 'x2', match_no: 2 }] }, // ずらし対象
          { data: null, error: null }, // update x1
          { data: null, error: null }, // update x2
          { data: [{ id: 'm1' }] }, // 本体 insert
        ],
        match_rests: [{ data: null, error: null }],
      },
    });
    mockApiClient.current = client;

    const res = await POST(
      buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [PAIR], shiftExisting: true })),
    );

    expect(res.status).toBe(201);
    const updates = client.calls.matches.update ?? [];
    expect(updates.length).toBe(2);
    const newNos = updates.map((args) => (args[0] as { match_no: number }).match_no).sort();
    expect(newNos).toEqual([2, 3]);
  });

  test('shiftExisting でも既存試合がなければ ずらし処理をしない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P_A }, { id: P_B })],
        matches: [
          { data: [] }, // 既存チェック: 該当なし
          { data: [{ id: 'm1' }] }, // 本体 insert
        ],
      },
    });
    mockApiClient.current = client;

    const res = await POST(
      buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 5, pairs: [PAIR], shiftExisting: true })),
    );

    expect(res.status).toBe(201);
    expect(client.calls.matches.update).toBeUndefined();
  });

  // 繰り下げの失敗を無視して作成すると，新しいペアが既存の試合と同じ番号に混ざるため
  describe('shiftExisting の繰り下げで DB エラーが起きたら 500 で，対戦を作成しない', () => {
    const FAIL = { data: null, error: { message: 'fail' } };
    const OK = { data: null, error: null };
    const EXISTING = { data: [{ match_no: 1 }] };
    const TO_SHIFT = { data: [{ id: 'x2', match_no: 2 }, { id: 'x1', match_no: 1 }] };
    const CREATED = { data: [{ id: 'm1' }] };

    test.each([
      ['既存の試合の確認', [FAIL, CREATED], [], 0, 0],
      ['ずらす対象の取得', [EXISTING, FAIL, CREATED], [], 0, 0],
      ['対戦の番号の更新（1 件目）', [EXISTING, TO_SHIFT, FAIL, OK, CREATED], [OK, OK], 1, 0],
      ['対戦の番号の更新（2 件目）', [EXISTING, TO_SHIFT, OK, FAIL, CREATED], [OK, OK], 2, 0],
      ['休みの番号の更新', [EXISTING, TO_SHIFT, OK, OK, CREATED], [{ data: [] }, FAIL], 2, 1],
    ])('%s', async (_label, matches, matchRests, matchUpdates, restUpdates) => {
      const client = createAuthedMockClient(USER, {
        tables: {
          players: [ownPlayers({ id: P_A }, { id: P_B })],
          matches,
          match_rests: matchRests,
        },
      });
      mockApiClient.current = client;

      const res = await POST(
        buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [PAIR], shiftExisting: true })),
      );

      expect(res.status).toBe(500);
      expect(client.calls.matches.insert).toBeUndefined();
      // 失敗した時点で止め，残りの番号はずらさない
      expect(client.calls.matches.update ?? []).toHaveLength(matchUpdates);
      expect(client.calls.match_rests?.update ?? []).toHaveLength(restUpdates);
    });
  });
});

/**
 * 仕様（SPEC_01「試合単位の削除」）: 休みは試合と一緒に消え，番号が変わっても別の試合の休みにならない．
 * 期待: 対戦の無い試合番号に休みが残っていても（孤立した休み），途中挿入では各試合の休みが試合と一緒に
 * 繰り下がり，新しい試合には残っていた休みが付かない
 */
describe('POST /api/matches（shiftExisting）の孤立した休み', () => {
  type Row = { id: string; match_no: number };
  type Result = { data: Row[] | null; error: { message: string } | null };

  /**
   * 行を実際に書き換える簡易 DB．match_rests は本物と同じく 1 試合 1 休みの UNIQUE 制約を持つ
   * （結果を順に返す共通モックでは，更新と削除の順序による衝突を再現できない）．
   * afterRead は，そのテーブルを最初に読んだ直後に割り込むほかの人の操作
   */
  function createMatchDb(
    initial: { matches: Row[]; match_rests: Row[] },
    afterRead: Partial<Record<keyof typeof initial, (db: typeof initial) => void>> = {},
  ) {
    const interrupts = { ...afterRead };
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P_A }, { id: P_B })] },
    });
    const db = structuredClone(initial);
    const fromOther = client.from.getMockImplementation() as (table: string) => unknown;

    client.from.mockImplementation((table: string) => {
      if (table !== 'matches' && table !== 'match_rests') return fromOther(table);

      const filters: Array<(row: Row) => boolean> = [];
      let newNo: number | undefined;
      let inserted: Row[] | undefined;
      let isDelete = false;

      const run = (): Result => {
        if (inserted) {
          db[table].push(...inserted);
          return { data: inserted, error: null };
        }
        const targets = db[table].filter((row) => filters.every((matches) => matches(row)));
        if (isDelete) {
          db[table] = db[table].filter((row) => !targets.includes(row));
          return { data: null, error: null };
        }
        if (newNo === undefined) {
          const data = structuredClone(targets).sort((a, b) => b.match_no - a.match_no);
          interrupts[table]?.(db);
          delete interrupts[table];
          return { data, error: null };
        }
        const isTaken = db[table].some((row) => row.match_no === newNo && !targets.includes(row));
        if (table === 'match_rests' && targets.length > 0 && isTaken) {
          return { data: null, error: { message: 'duplicate key value violates unique constraint' } };
        }
        for (const row of targets) row.match_no = newNo;
        return { data: null, error: null };
      };

      const builder = {
        select: () => builder,
        order: () => builder,
        limit: () => builder,
        insert: (rows: Array<{ match_no: number }>) => {
          inserted = rows.map((row) => ({ id: 'new', match_no: row.match_no }));
          return builder;
        },
        update: (values: { match_no: number }) => {
          newNo = values.match_no;
          return builder;
        },
        delete: () => {
          isDelete = true;
          return builder;
        },
        eq: (column: string, value: unknown) => {
          if (column === 'match_no' || column === 'id') filters.push((row) => row[column] === value);
          return builder;
        },
        gte: (_column: string, value: number) => {
          filters.push((row) => row.match_no >= value);
          return builder;
        },
        in: (column: 'id' | 'match_no', values: unknown[]) => {
          filters.push((row) => values.includes(row[column]));
          return builder;
        },
        then: (resolve: (value: Result) => unknown) => resolve(run()),
      };
      return builder;
    });

    return { client, db };
  }

  /** 行を「試合番号: id」の対応にする（並び順に依存せず比べるため） */
  const byNo = (rows: Row[]) => Object.fromEntries(rows.map((row) => [row.match_no, row.id]));

  const add = (matchNo: number) =>
    POST(
      buildRequest(
        'http://localhost/api/matches',
        postBody({ date: '2026-04-01', matchNo, pairs: [PAIR], shiftExisting: true }),
      ),
    );

  const MATCHES = [1, 2, 3].map((no) => ({ id: `m${no}`, match_no: no }));

  test('途中挿入: 繰り下げた先に孤立した休みがあっても，各試合の休みは試合と一緒に繰り下がる', async () => {
    const { client, db } = createMatchDb({
      matches: MATCHES,
      match_rests: [{ id: 'r1', match_no: 1 }, { id: 'r3', match_no: 3 }, { id: 'orphan', match_no: 4 }],
    });
    mockApiClient.current = client;

    const res = await add(2);

    expect(res.status).toBe(201);
    expect(byNo(db.matches)).toEqual({ 1: 'm1', 2: 'new', 3: 'm2', 4: 'm3' });
    expect(byNo(db.match_rests)).toEqual({ 1: 'r1', 4: 'r3' });
  });

  test('途中挿入: 休みの無い試合を繰り下げた先に孤立した休みがあっても，その試合の休みにしない', async () => {
    const { client, db } = createMatchDb({ matches: MATCHES, match_rests: [{ id: 'orphan', match_no: 4 }] });
    mockApiClient.current = client;

    const res = await add(2);

    expect(res.status).toBe(201);
    expect(byNo(db.matches)).toEqual({ 1: 'm1', 2: 'new', 3: 'm2', 4: 'm3' });
    expect(db.match_rests).toEqual([]);
  });

  test('末尾への追加: 新しい試合の番号に孤立した休みがあっても，新しい試合の休みにしない', async () => {
    const { client, db } = createMatchDb({
      matches: MATCHES,
      match_rests: [{ id: 'r3', match_no: 3 }, { id: 'orphan', match_no: 4 }],
    });
    mockApiClient.current = client;

    const res = await add(4);

    expect(res.status).toBe(201);
    expect(byNo(db.matches)).toEqual({ 1: 'm1', 2: 'm2', 3: 'm3', 4: 'new' });
    expect(byNo(db.match_rests)).toEqual({ 3: 'r3' });
  });

  test('末尾への追加: 対戦を確かめた直後にほかの人が同じ番号で保存しても，その試合の休みは消さない', async () => {
    const { client, db } = createMatchDb({ matches: MATCHES, match_rests: [] }, {
      matches: (current) => {
        current.matches.push({ id: 'other', match_no: 4 });
        current.match_rests.push({ id: 'r4', match_no: 4 });
      },
    });
    mockApiClient.current = client;

    const res = await add(4);

    expect(res.status).toBe(201);
    expect(db.match_rests).toEqual([{ id: 'r4', match_no: 4 }]);
  });

  // 第 3 試合が欠番の日に，休みを読んだ直後，ほかの人の操作で第 4 試合が休みごと第 3 試合に詰まる
  test.each([
    ['末尾への追加', 4, { 3: 'r4' }],
    ['途中挿入', 2, { 4: 'r4' }],
  ])('%s: 休みを読んだ直後に番号が詰まっても，動いた先の試合の休みは消さない', async (_label, matchNo, expected) => {
    const { client, db } = createMatchDb(
      {
        matches: [1, 2, 4].map((no) => ({ id: `m${no}`, match_no: no })),
        match_rests: [{ id: 'r4', match_no: 4 }],
      },
      {
        match_rests: (current) => {
          current.matches[2].match_no = 3;
          current.match_rests[0].match_no = 3;
        },
      },
    );
    mockApiClient.current = client;

    const res = await add(matchNo);

    expect(res.status).toBe(201);
    expect(byNo(db.match_rests)).toEqual(expected);
  });

  const FAIL = { data: null, error: { message: 'fail' } };
  test.each([
    ['途中挿入で休みの取得', [{ data: [{ match_no: 1 }] }, { data: [{ id: 'm1', match_no: 1 }] }], [FAIL]],
    [
      '途中挿入で孤立した休みの削除',
      [{ data: [{ match_no: 1 }] }, { data: [{ id: 'm1', match_no: 1 }] }],
      [{ data: [{ id: 'orphan', match_no: 2 }] }, FAIL],
    ],
    ['末尾への追加で休みの取得', [{ data: [] }], [FAIL]],
    ['末尾への追加で孤立した休みの削除', [{ data: [] }], [{ data: [{ id: 'orphan', match_no: 1 }] }, FAIL]],
  ])('%sに失敗したら 500 で，番号を変えず対戦も作成しない', async (_label, matches, matchRests) => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P_A }, { id: P_B })], matches, match_rests: matchRests },
    });
    mockApiClient.current = client;

    const res = await add(1);

    expect(res.status).toBe(500);
    expect(client.calls.matches?.update).toBeUndefined();
    expect(client.calls.matches?.insert).toBeUndefined();
  });
});

/**
 * 仕様（SPEC_02「マルチテナント」）: 入力で受け取る参照 ID（対戦・休みの選手 ID）は，
 * 対象かるた会の削除されていない選手かを書き込みより前に検証し，違えば（UUID の形でない場合も含む）
 * 400「選手の指定が不正です」を返して何も書き込まない．
 */
describe('POST /api/matches の参照 ID（選手）の検証', () => {
  const URL = 'http://localhost/api/matches';
  const INVALID = '選手の指定が不正です';

  /** 何も書き込まれていない（繰り下げの update・対戦の insert・休みの upsert が無い）ことを確かめる */
  function expectNoWrites(client: ReturnType<typeof createAuthedMockClient>) {
    expect(client.calls.matches?.update).toBeUndefined();
    expect(client.calls.matches?.insert).toBeUndefined();
    expect(client.calls.match_rests?.upsert).toBeUndefined();
    expect(client.calls.match_rests?.update).toBeUndefined();
  }

  test('別の会の選手 ID（この会の問い合わせで返らない）なら 400 で，繰り下げ・作成・休みの記録をしない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P_A })], // P_B はこの会に居ない
        matches: [{ data: [{ match_no: 1 }] }, { data: [{ id: 'x1', match_no: 1 }] }, { data: [{ id: 'm1' }] }],
        match_rests: [{ data: null, error: null }],
      },
    });
    mockApiClient.current = client;

    const res = await POST(
      buildRequest(
        URL,
        postBody({
          date: '2026-04-01',
          matchNo: 1,
          pairs: [{ player1Id: P_A, player2Id: OTHER_ORG_PLAYER }],
          restPlayerId: P_REST,
          shiftExisting: true,
        }),
      ),
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(INVALID);
    // 選手はこの会で絞って問い合わせる
    expect(client.calls.players.eq).toContainEqual(['org_id', USER.orgId]);
    expectNoWrites(client);
  });

  test('存在しない選手 ID（問い合わせ結果が空）なら 400 で何も書き込まない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: [] }], matches: [{ data: [{ id: 'm1' }] }] },
    });
    mockApiClient.current = client;

    const res = await POST(buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [PAIR] })));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(INVALID);
    expectNoWrites(client);
  });

  test('同じ会の削除済み選手は新規作成では 400 で何も書き込まない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P_A }, { id: P_B, deleted: true })],
        matches: [{ data: [{ id: 'm1' }] }],
      },
    });
    mockApiClient.current = client;

    const res = await POST(buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [PAIR] })));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(INVALID);
    expectNoWrites(client);
  });

  test('2 組目以降のペアに別の会の選手が含まれていても 400 で 1 組目も作成しない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P_A }, { id: P_B })],
        matches: [{ data: [{ id: 'm1' }] }],
      },
    });
    mockApiClient.current = client;

    const res = await POST(
      buildRequest(
        URL,
        postBody({ date: '2026-04-01', matchNo: 1, pairs: [PAIR, { player1Id: P_A, player2Id: OTHER_ORG_PLAYER }] }),
      ),
    );

    expect(res.status).toBe(400);
    expectNoWrites(client);
  });

  test('休み選手が別の会の選手なら 400 で，対戦の作成も休みの記録もしない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P_A }, { id: P_B })], // 休み選手は返らない
        matches: [{ data: [{ id: 'm1' }] }],
        match_rests: [{ data: null, error: null }],
      },
    });
    mockApiClient.current = client;

    const res = await POST(
      buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [PAIR], restPlayerId: OTHER_ORG_PLAYER })),
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(INVALID);
    expectNoWrites(client);
  });

  test('休み選手が同じ会の削除済み選手なら 400 で何も書き込まない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P_A }, { id: P_B }, { id: P_REST, deleted: true })],
        matches: [{ data: [{ id: 'm1' }] }],
        match_rests: [{ data: null, error: null }],
      },
    });
    mockApiClient.current = client;

    const res = await POST(
      buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [PAIR], restPlayerId: P_REST })),
    );

    expect(res.status).toBe(400);
    expectNoWrites(client);
  });

  test.each([
    ['player1Id が UUID の形でない', { player1Id: 'not-a-uuid', player2Id: P_B }],
    ['player2Id が UUID の形でない', { player1Id: P_A, player2Id: 'not-a-uuid' }],
    ['player1Id が欠けている', { player2Id: P_B }],
    ['player2Id が数値', { player1Id: P_A, player2Id: 123 }],
  ])('%s なら 400 で，選手の問い合わせも書き込みもしない', async (_label, pair) => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P_A }, { id: P_B })], matches: [{ data: [{ id: 'm1' }] }] },
    });
    mockApiClient.current = client;

    const res = await POST(buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [pair] })));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(INVALID);
    expect(client.calls.players).toBeUndefined();
    expectNoWrites(client);
  });

  test('休み選手 ID が UUID の形でない文字列なら 400 で何も書き込まない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P_A }, { id: P_B })], matches: [{ data: [{ id: 'm1' }] }] },
    });
    mockApiClient.current = client;

    const res = await POST(
      buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [PAIR], restPlayerId: 'not-a-uuid' })),
    );

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(INVALID);
    expectNoWrites(client);
  });

  test.each([
    ['数値', 123],
    ['オブジェクト', { id: 'x' }],
  ])('休み選手 ID が文字列でない（%s）なら 400 で何も書き込まない', async (_label, restPlayerId) => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P_A }, { id: P_B })], matches: [{ data: [{ id: 'm1' }] }] },
    });
    mockApiClient.current = client;

    const res = await POST(buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [PAIR], restPlayerId })));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(INVALID);
    expectNoWrites(client);
  });

  test('ペア・休みの選手をまとめて 1 回で問い合わせ，全員この会の選手なら作成する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P_A }, { id: P_B }, { id: P_REST })],
        matches: [{ data: [{ id: 'm1' }] }],
        match_rests: [{ data: null, error: null }],
      },
    });
    mockApiClient.current = client;

    const res = await POST(
      buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [PAIR], restPlayerId: P_REST })),
    );

    expect(res.status).toBe(201);
    expect(client.calls.players.select).toHaveLength(1);
    const inArgs = client.calls.players.in[0];
    expect(inArgs[0]).toBe('id');
    expect([...(inArgs[1] as string[])].sort()).toEqual([P_A, P_B, P_REST].sort());
  });

  test('選手の問い合わせでエラーなら 500 で何も書き込まない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [{ data: null, error: { message: 'fail' } }], matches: [{ data: [{ id: 'm1' }] }] },
    });
    mockApiClient.current = client;

    const res = await POST(buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [PAIR] })));

    expect(res.status).toBe(500);
    expectNoWrites(client);
  });
});

describe('POST /api/matches の団体戦（teams・teamIndex）', () => {
  const URL = 'http://localhost/api/matches';
  const P_C = '00000000-0000-4000-8000-00000000000c';
  const P_D = '00000000-0000-4000-8000-00000000000d';
  const PAIR2 = { player1Id: P_C, player2Id: P_D };
  const players = ownPlayers({ id: P_A }, { id: P_B }, { id: P_C }, { id: P_D });

  test('teams を渡すと団体戦を先に作り，teamIndex のペアだけその団体戦を指す', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [players], team_matches: [{ data: null }], matches: [{ data: [{ id: 'm1' }] }] },
    });
    mockApiClient.current = client;

    const res = await POST(
      buildRequest(
        URL,
        postBody({
          date: '2026-04-01',
          matchNo: 1,
          pairs: [{ ...PAIR, teamIndex: 0 }, PAIR2],
          teams: [{ team1Name: ' 東京 ', team2Name: '大阪' }],
        }),
      ),
    );

    expect(res.status).toBe(201);
    const teams = client.calls.team_matches.insert[0][0] as Array<Record<string, unknown>>;
    expect(teams).toHaveLength(1);
    expect(teams[0]).toMatchObject({ org_id: 'org-1', date: '2026-04-01', team1_name: '東京', team2_name: '大阪' });
    const inserted = client.calls.matches.insert[0][0] as Array<Record<string, unknown>>;
    expect(inserted[0].team_match_id).toBe(teams[0].id);
    expect(inserted[1].team_match_id).toBeNull();
  });

  test('teams なしなら団体戦を作らず，全ペアが個人戦（team_match_id は null）', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [players], matches: [{ data: [{ id: 'm1' }] }] },
    });
    mockApiClient.current = client;
    const res = await POST(buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [PAIR, PAIR2] })));
    expect(res.status).toBe(201);
    expect(client.calls.team_matches).toBeUndefined();
    const inserted = client.calls.matches.insert[0][0] as Array<Record<string, unknown>>;
    expect(inserted.every((m) => m.team_match_id === null)).toBe(true);
  });

  test.each([
    ['teams が無いのに teamIndex がある', { pairs: [{ ...PAIR, teamIndex: 0 }] }],
    ['teamIndex が範囲外', { pairs: [{ ...PAIR, teamIndex: 1 }], teams: [{ team1Name: 'A', team2Name: 'B' }] }],
    ['teamIndex が負', { pairs: [{ ...PAIR, teamIndex: -1 }], teams: [{ team1Name: 'A', team2Name: 'B' }] }],
    ['teamIndex が小数', { pairs: [{ ...PAIR, teamIndex: 0.5 }], teams: [{ team1Name: 'A', team2Name: 'B' }] }],
    ['チーム名が空', { pairs: [{ ...PAIR, teamIndex: 0 }], teams: [{ team1Name: ' ', team2Name: 'B' }] }],
    ['チーム名が 51 文字', { pairs: [{ ...PAIR, teamIndex: 0 }], teams: [{ team1Name: 'あ'.repeat(51), team2Name: 'B' }] }],
    [
      'ペアの入っていない団体戦がある',
      { pairs: [{ ...PAIR, teamIndex: 0 }], teams: [{ team1Name: 'A', team2Name: 'B' }, { team1Name: 'C', team2Name: 'D' }] },
    ],
    ['teams が配列でない', { pairs: [PAIR], teams: 'x' }],
  ])('%s なら 400 で何も書き込まない', async (_label, body) => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [players], matches: [{ data: [{ id: 'm1' }] }] },
    });
    mockApiClient.current = client;
    const res = await POST(buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, ...body })));
    expect(res.status).toBe(400);
    expect(client.calls.team_matches).toBeUndefined();
    expect(client.calls.matches?.insert).toBeUndefined();
  });

  test('団体戦の作成に失敗したら 500 で対戦を作らない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [players],
        team_matches: [{ data: null, error: { message: 'fail' } }],
        matches: [{ data: [{ id: 'm1' }] }],
      },
    });
    mockApiClient.current = client;
    const res = await POST(
      buildRequest(
        URL,
        postBody({ date: '2026-04-01', matchNo: 1, pairs: [{ ...PAIR, teamIndex: 0 }], teams: [{ team1Name: 'A', team2Name: 'B' }] }),
      ),
    );
    expect(res.status).toBe(500);
    expect(client.calls.matches?.insert).toBeUndefined();
  });

  test('ペアの登録に失敗したら作った団体戦を消して 500', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [players],
        team_matches: [{ data: null }, { data: null }],
        matches: [{ data: null, error: { message: 'fail' } }],
      },
    });
    mockApiClient.current = client;
    const res = await POST(
      buildRequest(
        URL,
        postBody({ date: '2026-04-01', matchNo: 1, pairs: [{ ...PAIR, teamIndex: 0 }], teams: [{ team1Name: 'A', team2Name: 'B' }] }),
      ),
    );
    expect(res.status).toBe(500);
    const created = client.calls.team_matches.insert[0][0] as Array<{ id: string }>;
    expect(client.calls.team_matches.delete).toHaveLength(1);
    expect(client.calls.team_matches.in).toContainEqual(['id', [created[0].id]]);
    expect(client.calls.team_matches.eq).toContainEqual(['org_id', 'org-1']);
  });
});

/**
 * 仕様（SPEC_01「対戦履歴の手入力追加」）: 勝敗・枚差は対戦の作成と同じリクエスト（各ペアの winnerId・cardDiff）で
 * 保存する．未指定・null は未記録．勝者（ペアの選手のどちらか）・枚数差（0〜MAX_CARD_DIFF の整数）・
 * 対戦時の級（未指定・null は選手の今の級で補い，指定するなら RANKS）・JSON の形式は，番号の繰り下げ・
 * 書き込みより前に検証し，不正なら 400 を返して何も書き込まない．
 */
describe('POST /api/matches の結果（winnerId・cardDiff）・級・ボディの検証', () => {
  const URL = 'http://localhost/api/matches';
  const THIRD = '00000000-0000-4000-8000-00000000000c';

  /** 繰り下げで既存試合が見つかる状況を仕込んだクライアント（検証を抜けると update・insert が起きる） */
  function shiftableClient() {
    // 全員この会の選手にしておき，400 が選手の所属の検証ではなく結果・級・ボディの検証で返ることを確かめる
    return createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P_A }, { id: P_B }, { id: THIRD }, { id: P_REST })],
        matches: [
          { data: [{ match_no: 1 }] },
          { data: [{ id: 'x1', match_no: 1 }] },
          { data: null, error: null },
          { data: [{ id: 'm1' }] },
        ],
        match_rests: [{ data: null, error: null }],
      },
    });
  }

  /** 繰り下げ（matches の select・update）・作成（insert）・休みの記録が一切起きていない */
  function expectNoShiftOrWrites(client: ReturnType<typeof createAuthedMockClient>) {
    expect(client.calls.matches).toBeUndefined();
    expect(client.calls.match_rests).toBeUndefined();
    expect(client.calls.team_matches).toBeUndefined();
    // 選手の問い合わせより前に拒否する
    expect(client.calls.players).toBeUndefined();
  }

  async function postWith(client: ReturnType<typeof createAuthedMockClient>, pair: Record<string, unknown>) {
    mockApiClient.current = client;
    return POST(
      buildRequest(
        URL,
        postBody({ date: '2026-04-01', matchNo: 1, pairs: [pair], shiftExisting: true, restPlayerId: P_REST }),
      ),
    );
  }

  test.each([
    ['ペアにいない第三者の選手', THIRD],
    ['数値', 1],
    ['空文字', ''],
    ['オブジェクト', { id: P_A }],
  ])('winnerId が %s なら 400「選手の指定が不正です」で繰り下げ・作成をしない', async (_label, winnerId) => {
    const client = shiftableClient();
    const res = await postWith(client, { ...PAIR, winnerId });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('選手の指定が不正です');
    expectNoShiftOrWrites(client);
  });

  test('2 組目のペアの winnerId だけ不正でも 400 で 1 組目も作成しない', async () => {
    const client = shiftableClient();
    mockApiClient.current = client;
    const res = await POST(
      buildRequest(
        URL,
        postBody({
          date: '2026-04-01',
          matchNo: 1,
          shiftExisting: true,
          pairs: [
            { ...PAIR, winnerId: P_A, cardDiff: 3 },
            { player1Id: THIRD, player2Id: P_REST, winnerId: P_A },
          ],
        }),
      ),
    );
    expect(res.status).toBe(400);
    expectNoShiftOrWrites(client);
  });

  test.each([
    ['負数', -1],
    ['上限 + 1', 51],
    ['小数', 1.5],
    ['数字の文字列', '5'],
    ['空文字', ''],
    ['真偽値', true],
    ['NaN 相当（文字列）', 'abc'],
  ])('cardDiff が %s なら 400（枚数差のメッセージ）で繰り下げ・作成をしない', async (_label, cardDiff) => {
    const client = shiftableClient();
    const res = await postWith(client, { ...PAIR, winnerId: P_A, cardDiff });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('枚数差は0〜50の整数で入力してください');
    expectNoShiftOrWrites(client);
  });

  test.each([
    ['空文字', { player1Rank: '' }],
    ['小文字', { player1Rank: 'a' }],
    ['RANKS にない文字', { player2Rank: 'G' }],
    ['数値', { player2Rank: 1 }],
    ['級名の表示文字列', { player1Rank: 'A級' }],
  ])('級が %s なら 400「級が不正です」で繰り下げ・作成をしない', async (_label, ranks) => {
    const client = shiftableClient();
    const res = await postWith(client, { ...PAIR, ...ranks });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('級が不正です');
    expectNoShiftOrWrites(client);
  });

  test('級が null なら選手の今の級で補う', async () => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P_A, rank: 'C' }, { id: P_B, rank: 'E' })],
        matches: [{ data: [{ id: 'm1' }] }],
      },
    });
    mockApiClient.current = client;
    const res = await POST(
      buildRequest(
        URL,
        postBody({ date: '2026-04-01', matchNo: 1, pairs: [{ player1Id: P_A, player2Id: P_B, player1Rank: null, player2Rank: 'A' }] }),
      ),
    );
    expect(res.status).toBe(201);
    const inserted = client.calls.matches.insert[0][0] as Array<Record<string, unknown>>;
    expect(inserted[0]).toMatchObject({ player1_rank: 'C', player2_rank: 'A' });
  });

  test.each([
    ['壊れた JSON', '{"date": "2026-04-01",'],
    ['JSON の null', 'null'],
    ['JSON の数値', '123'],
    ['JSON の文字列', '"text"'],
    ['空のボディ', ''],
  ])('ボディが %s なら 400「リクエストの形式が不正です」で何も書き込まない', async (_label, raw) => {
    const client = shiftableClient();
    mockApiClient.current = client;
    const res = await POST(buildRequest(URL, { method: 'POST', body: raw }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('リクエストの形式が不正です');
    expectNoShiftOrWrites(client);
    expect(client.calls.players).toBeUndefined();
  });

  // Issue #307: 実在しない日付は DB で 500，小数の試合番号は書き込みの途中で失敗するため，繰り下げより前に弾く
  test.each([
    ['実在しない日付', { date: '2026-02-31' }, '日付の形式が不正です'],
    ['平年の 2 月 29 日', { date: '2027-02-29' }, '日付の形式が不正です'],
    ['スラッシュ区切りの日付', { date: '2026/04/01' }, '日付の形式が不正です'],
    ['ゼロ埋めのない日付', { date: '2026-4-1' }, '日付の形式が不正です'],
    ['時刻つきの日付', { date: '2026-04-01T00:00:00Z' }, '日付の形式が不正です'],
    ['小数の試合番号', { matchNo: 1.5 }, '試合番号が不正です'],
    ['試合番号 0', { matchNo: 0 }, '試合番号が不正です'],
    ['負数の試合番号', { matchNo: -1 }, '試合番号が不正です'],
  ])('%s なら shiftExisting でも 400 で繰り下げ・作成をしない', async (_label, slot, message) => {
    const client = shiftableClient();
    mockApiClient.current = client;
    const res = await POST(
      buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [PAIR], shiftExisting: true, ...slot })),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(message);
    expectNoShiftOrWrites(client);
  });

  test('うるう日（2028-02-29）は作成できる', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P_A }, { id: P_B })], matches: [{ data: [{ id: 'm1' }] }] },
    });
    mockApiClient.current = client;
    const res = await POST(buildRequest(URL, postBody({ date: '2028-02-29', matchNo: 1, pairs: [PAIR] })));
    expect(res.status).toBe(201);
    const inserted = client.calls.matches.insert[0][0] as Array<Record<string, unknown>>;
    expect(inserted[0]).toMatchObject({ date: '2028-02-29', match_no: 1 });
  });

  test('winnerId・cardDiff が未指定なら winner_id・card_diff を null で作成する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P_A }, { id: P_B })], matches: [{ data: [{ id: 'm1' }] }] },
    });
    mockApiClient.current = client;
    const res = await POST(buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [PAIR] })));
    expect(res.status).toBe(201);
    const inserted = client.calls.matches.insert[0][0] as Array<Record<string, unknown>>;
    expect(inserted[0].winner_id).toBeNull();
    expect(inserted[0].card_diff).toBeNull();
  });

  test('winnerId・cardDiff が null なら winner_id・card_diff を null で作成する', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P_A }, { id: P_B })], matches: [{ data: [{ id: 'm1' }] }] },
    });
    mockApiClient.current = client;
    const res = await POST(
      buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [{ ...PAIR, winnerId: null, cardDiff: null }] })),
    );
    expect(res.status).toBe(201);
    const inserted = client.calls.matches.insert[0][0] as Array<Record<string, unknown>>;
    expect(inserted[0]).toMatchObject({ winner_id: null, card_diff: null });
  });

  test.each<[string, Record<string, unknown>]>([
    ['備考が数値', { pairs: [{ ...PAIR, note: 1 }] }],
    ['備考がオブジェクト', { pairs: [{ ...PAIR, note: { text: 'メモ' } }] }],
    ["shiftExisting が文字列の 'false'", { pairs: [PAIR], shiftExisting: 'false' }],
    ['shiftExisting が数値', { pairs: [PAIR], shiftExisting: 1 }],
    ['ペアが上限より多い', { pairs: Array.from({ length: MAX_MATCHES_PER_SAVE + 1 }, () => PAIR) }],
  ])('%sなら 400「リクエストの形式が不正です」で繰り下げ・作成をしない', async (_label, input) => {
    const client = shiftableClient();
    mockApiClient.current = client;
    const res = await POST(
      buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, shiftExisting: true, ...input })),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('リクエストの形式が不正です');
    expectNoShiftOrWrites(client);
  });

  test('備考・shiftExisting が null なら未指定として作成し，繰り下げない', async () => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P_A }, { id: P_B })], matches: [{ data: [{ id: 'm1' }] }] },
    });
    mockApiClient.current = client;
    const res = await POST(
      buildRequest(
        URL,
        postBody({ date: '2026-04-01', matchNo: 1, pairs: [{ ...PAIR, note: null }], shiftExisting: null }),
      ),
    );
    expect(res.status).toBe(201);
    expect((client.calls.matches.insert[0][0] as Array<Record<string, unknown>>)[0].note).toBe('');
    expect(client.calls.matches.update).toBeUndefined();
  });

  test('ペアがちょうど上限の数なら作成できる', async () => {
    const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const pairs = Array.from({ length: MAX_MATCHES_PER_SAVE }, (_, i) => ({
      player1Id: id(i * 2),
      player2Id: id(i * 2 + 1),
    }));
    mockApiClient.current = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers(...pairs.flatMap((p) => [{ id: p.player1Id }, { id: p.player2Id }]))],
        matches: [{ data: [] }],
      },
    });
    const res = await POST(buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs })));
    expect(res.status).toBe(201);
  });

  test('指定した勝者・枚数差はペアごとに同じ insert の winner_id・card_diff に入り，結果更新（update）は行わない', async () => {
    const P_E = '00000000-0000-4000-8000-0000000000e5';
    const P_F = '00000000-0000-4000-8000-0000000000e6';
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P_A }, { id: P_B }, { id: THIRD }, { id: P_REST }, { id: P_E }, { id: P_F })],
        matches: [{ data: [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }] }],
      },
    });
    mockApiClient.current = client;
    const res = await POST(
      buildRequest(
        URL,
        postBody({
          date: '2026-04-01',
          matchNo: 1,
          pairs: [
            { ...PAIR, winnerId: P_A, cardDiff: 7 },
            { player1Id: THIRD, player2Id: P_REST, winnerId: P_REST },
            { player1Id: P_E, player2Id: P_F, cardDiff: 2 },
          ],
        }),
      ),
    );
    expect(res.status).toBe(201);
    expect(client.calls.matches.insert).toHaveLength(1);
    const inserted = client.calls.matches.insert[0][0] as Array<Record<string, unknown>>;
    expect(inserted.map((m) => [m.winner_id, m.card_diff])).toEqual([
      [P_A, 7],
      [P_REST, null],
      [null, 2],
    ]);
    expect(client.calls.matches.update).toBeUndefined();
  });

  test.each([
    ['下限 0', 0],
    ['上限 MAX_CARD_DIFF', 50],
  ])('枚数差が境界（%s）なら作成できる', async (_label, cardDiff) => {
    const client = createAuthedMockClient(USER, {
      tables: { players: [ownPlayers({ id: P_A }, { id: P_B })], matches: [{ data: [{ id: 'm1' }] }] },
    });
    mockApiClient.current = client;
    const res = await POST(
      buildRequest(URL, postBody({ date: '2026-04-01', matchNo: 1, pairs: [{ ...PAIR, winnerId: P_B, cardDiff }] })),
    );
    expect(res.status).toBe(201);
    const inserted = client.calls.matches.insert[0][0] as Array<Record<string, unknown>>;
    expect(inserted[0]).toMatchObject({ winner_id: P_B, card_diff: cardDiff });
  });

  test('有効な結果つきで shiftExisting なら，検証を通った後に繰り下げてから作成する', async () => {
    const client = shiftableClient();
    const res = await postWith(client, { ...PAIR, winnerId: P_A, cardDiff: 0 });
    expect(res.status).toBe(201);
    expect(client.calls.matches.update).toHaveLength(1);
    const inserted = client.calls.matches.insert[0][0] as Array<Record<string, unknown>>;
    expect(inserted[0]).toMatchObject({ winner_id: P_A, card_diff: 0 });
  });

  // 対戦決定画面の保存は勝者・枚数差を送らない（級は選手の級，休み・団体戦つき）．従来どおり作成できる
  test('対戦決定画面の形のボディ（勝者・枚数差なし，級・休み・団体戦つき）は従来どおり作成し，結果は未記録', async () => {
    const P_D = '00000000-0000-4000-8000-00000000000d';
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P_A }, { id: P_B }, { id: THIRD }, { id: P_D }, { id: P_REST })],
        team_matches: [{ data: null }],
        matches: [{ data: [{ id: 'm1' }, { id: 'm2' }] }],
        match_rests: [{ data: null, error: null }],
      },
    });
    mockApiClient.current = client;
    const res = await POST(
      buildRequest(
        URL,
        postBody({
          date: '2026-04-01',
          matchNo: 1,
          pairs: [
            { player1Id: P_A, player2Id: P_B, player1Rank: 'A', player2Rank: 'F', note: '', teamIndex: 0 },
            { player1Id: THIRD, player2Id: P_D, player1Rank: 'C', player2Rank: 'D', note: 'メモ' },
          ],
          restPlayerId: P_REST,
          teams: [{ team1Name: '東京', team2Name: '大阪' }],
        }),
      ),
    );
    expect(res.status).toBe(201);
    const inserted = client.calls.matches.insert[0][0] as Array<Record<string, unknown>>;
    expect(inserted).toHaveLength(2);
    expect(inserted[0]).toMatchObject({ player1_rank: 'A', player2_rank: 'F', winner_id: null, card_diff: null });
    expect(inserted[1]).toMatchObject({ player1_rank: 'C', player2_rank: 'D', note: 'メモ', winner_id: null, card_diff: null });
    expect(client.calls.match_rests.upsert).toHaveLength(1);
  });
});

/** 期待: 日付の絞り込みが実在する YYYY-MM-DD でなければ 400 で DB に問い合わせない．空文字は絞り込みなし */
/**
 * 同じ選手が 1 試合の 2 か所以上に入ると統計・参加人数が壊れるため，番号の繰り下げ・書き込みより前に拒否する
 * （対戦決定の下書き・組み合わせの編集画面と同じ基準）
 */
describe('POST /api/matches の同じ選手の重なりの検証', () => {
  const P_C = '00000000-0000-4000-8000-00000000000c';

  test.each<[string, Record<string, unknown>]>([
    ['自分自身とのペア', { pairs: [{ player1Id: P_A, player2Id: P_A }] }],
    ['大文字・小文字だけが違う自分自身とのペア', { pairs: [{ player1Id: P_A, player2Id: P_A.toUpperCase() }] }],
    ['2 つのペアに入る選手', { pairs: [PAIR, { player1Id: P_C, player2Id: P_A }] }],
    ['ペアにもいる休みの選手', { pairs: [PAIR], restPlayerId: P_B }],
  ])('%sがあれば 400 で，繰り下げ・作成をしない', async (_label, input) => {
    const client = createAuthedMockClient(USER, {
      tables: {
        players: [ownPlayers({ id: P_A }, { id: P_A.toUpperCase() }, { id: P_B }, { id: P_C })],
        matches: [{ data: [] }, { data: [{ id: 'm1' }] }],
      },
    });
    mockApiClient.current = client;
    const res = await POST(
      buildRequest(
        'http://localhost/api/matches',
        postBody({ date: '2026-04-01', matchNo: 1, shiftExisting: true, ...input }),
      ),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(EDIT_CONFLICT_MESSAGES.duplicatePlayers);
    expect(client.calls.matches).toBeUndefined();
    expect(client.calls.match_rests).toBeUndefined();
  });
});

describe('GET /api/matches の日付の絞り込みの検証', () => {
  test.each([
    ['日付の形でない date_from', 'date_from=abc'],
    ['実在しない date_from', 'date_from=2026-02-31'],
    ['0 年の date_from', 'date_from=0000-01-01'],
    ['ゼロ埋めなしの date_from', 'date_from=2026-4-1'],
    ['日付の形でない date_to', 'date_to=abc'],
    ['実在しない date_to', 'date_to=2026-02-31'],
    ['0 年の date_to', 'date_to=0000-01-01'],
    ['ゼロ埋めなしの date_to', 'date_to=2026-4-1'],
  ])('%s は 400', async (_label, query) => {
    const client = createAuthedMockClient(USER, { tables: { matches: [{ data: [] }] } });
    mockApiClient.current = client;

    const res = await GET(makeRequest(`http://localhost/api/matches?${query}`));

    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('日付の形式が不正です');
    expect(Object.keys(client.calls)).toEqual(['memberships']);
  });

  test('空文字は絞り込みなしとして扱う', async () => {
    const client = createAuthedMockClient(USER, { tables: { matches: [{ data: [] }] } });
    mockApiClient.current = client;

    const res = await GET(makeRequest('http://localhost/api/matches?date_from=&date_to='));

    expect(res.status).toBe(200);
    expect(client.calls.matches.gte ?? []).toEqual([]);
    expect(client.calls.matches.lte ?? []).toEqual([]);
  });
});
