// @vitest-environment node
import { AuthRetryableFetchError, createClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { createMatch } from '@/test-utils/fixtures/match';
import { createAccessToken, createSessionResult } from '@/test-utils/supabase-mock';
import type { Database } from '@/types/database';

import { loadPersonalRecords } from './load-records';

type Row = Record<string, unknown>;
type Tables = Record<string, Row[]>;

const ME = 'user-me';
const CLUB_A = 'club-a';
const CLUB_B = 'club-b';
const MY_PLAYER_A = 'me-a';
const MY_PLAYER_B = 'me-b';

const membership = (
  userId: string,
  clubId: string,
  playerId: string | null,
  name = clubId,
): Row => ({
  user_id: userId,
  org_id: clubId,
  player_id: playerId,
  created_at: clubId,
  organizations: { name },
});
const player = (id: string, clubId: string, overrides: Row = {}): Row => ({
  id,
  org_id: clubId,
  name: `${id}の名前`,
  name_kana: `${id}のよみ`,
  deleted_at: null,
  ...overrides,
});
const match = (
  id: string,
  clubId: string,
  player1: string,
  player2: string,
  overrides: Row = {},
): Row => ({
  ...createMatch({ id, org_id: clubId, player1_id: player1, player2_id: player2 }),
  ...overrides,
});
const rest = (id: string, clubId: string, playerId: string, overrides: Row = {}): Row => ({
  id,
  org_id: clubId,
  player_id: playerId,
  date: '2026-03-15',
  match_no: 2,
  ...overrides,
});

/**
 * 2 つの会に所属する本人と，同じ会の他人のデータ．
 * RLS は会の全メンバーに会の全部の行を見せるので，他人の所属・対戦・休み・選手も読める状態にする
 */
const createTables = (): Tables => ({
  memberships: [
    membership('user-other', CLUB_A, 'stranger-1', 'A会'),
    membership(ME, CLUB_A, MY_PLAYER_A, 'A会'),
    membership(ME, CLUB_B, MY_PLAYER_B, 'B会'),
    membership('user-other', CLUB_B, 'stranger-3', 'B会'),
  ],
  players: [
    player(MY_PLAYER_A, CLUB_A),
    player('rival-1', CLUB_A),
    player('rival-2', CLUB_A, { deleted_at: '2026-01-01' }),
    player('stranger-1', CLUB_A),
    player('stranger-2', CLUB_A),
    player(MY_PLAYER_B, CLUB_B),
    player('rival-3', CLUB_B),
    player('stranger-3', CLUB_B),
  ],
  matches: [
    match('m1', CLUB_A, MY_PLAYER_A, 'rival-1', { winner_id: MY_PLAYER_A, card_diff: 7 }),
    match('m2', CLUB_A, 'rival-2', MY_PLAYER_A, { winner_id: 'rival-2', date: '2026-03-16' }),
    match('m-other', CLUB_A, 'stranger-1', 'stranger-2', { note: '他人の備考' }),
    match('m3', CLUB_B, 'rival-3', MY_PLAYER_B, { date: '2026-03-17' }),
    match('m-other-b', CLUB_B, 'stranger-3', 'rival-3'),
  ],
  match_rests: [
    rest('r1', CLUB_A, MY_PLAYER_A),
    rest('r-other', CLUB_A, 'stranger-1'),
    rest('r3', CLUB_B, MY_PLAYER_B, { date: '2026-03-18' }),
  ],
  team_matches: [],
});

type FakeOptions = {
  maxRows?: number;
  /** 絞り込みの条件を無視する（問い合わせの条件を間違えたときの再現） */
  ignoreConditions?: boolean;
  /** 失敗させるリクエスト */
  fails?: (table: string, params: URLSearchParams) => boolean;
};

/** 条件（列=eq.値・gt.値，or=(列.eq.値,…)）に合う行か．知らない条件はテストの誤りとして失敗させる */
function matchesCondition(row: Row, column: string, condition: string): boolean {
  if (column === 'or') {
    return condition
      .slice(1, -1)
      .split(',')
      .some((part) => {
        const [name, ...operation] = part.split('.');
        return matchesCondition(row, name, operation.join('.'));
      });
  }
  const [operator, ...operand] = condition.split('.');
  const value = operand.join('.');
  if (operator === 'eq') return String(row[column]) === value;
  if (operator === 'gt') return String(row[column]) > value;
  throw new Error(`未対応の条件: ${column}=${condition}`);
}

/** 行数の上限で黙って切り捨てる PostgREST につないだ，本物の Supabase クライアント */
function createFakeClient(
  tables: Tables,
  { maxRows = 1000, ignoreConditions, fails }: FakeOptions = {},
) {
  const requests: { table: string; params: URLSearchParams; method: string }[] = [];
  const fakeFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const table = url.pathname.split('/').pop()!;
    requests.push({ table, params: url.searchParams, method: init?.method ?? 'GET' });
    if (fails?.(table, url.searchParams))
      return Response.json({ message: '失敗' }, { status: 400 });

    const conditions = [...url.searchParams].filter(([key]) => !['select', 'order'].includes(key));
    // 続きの取得（id の gt）は，条件を無視するときも適用する（無限に続くため）
    const applied = conditions.filter(
      ([key]) => !ignoreConditions || key === 'id' || table === 'memberships',
    );
    const [orderColumn] = (url.searchParams.get('order') ?? 'id').split('.');
    const rows = (tables[table] ?? [])
      .filter((row) =>
        applied.every(([column, condition]) => matchesCondition(row, column, condition)),
      )
      .sort((a, b) => (String(a[orderColumn]) < String(b[orderColumn]) ? -1 : 1));
    return Response.json(rows.slice(0, maxRows), {
      headers: { 'Content-Range': `0-${Math.max(rows.length - 1, 0)}/${rows.length}` },
    });
  };
  const client = createClient<Database>('http://supabase.test', 'test-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: fakeFetch },
  });
  const getSession = vi.spyOn(client.auth, 'getSession');
  const getUser = vi.spyOn(client.auth, 'getUser');
  getSession.mockResolvedValue(createSessionResult() as never);
  getUser.mockResolvedValue({ data: { user: { id: ME } }, error: null } as never);
  return { client, requests, getSession, getUser };
}

async function loadOk(tables: Tables, options?: FakeOptions) {
  const result = await loadPersonalRecords(createFakeClient(tables, options).client);
  if (result.status !== 'ok') throw new Error(`読み込みに失敗: ${result.status}`);
  return result.records;
}

const ids = (rows: { id: string }[]) => rows.map((row) => row.id);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('loadPersonalRecords: 自分の記録だけを返す', () => {
  test('memberships で自分に結びついた選手の対戦・休みを，すべての会から新しい順に集める', async () => {
    const records = await loadOk(createTables());

    expect(records.userId).toBe(ME);
    expect(records.clubs).toEqual([
      { id: CLUB_A, name: 'A会', playerName: 'me-aの名前' },
      { id: CLUB_B, name: 'B会', playerName: 'me-bの名前' },
    ]);
    expect(ids(records.matches)).toEqual(['m3', 'm2', 'm1']);
    expect(records.matches.map((m) => m.result)).toEqual(['unrecorded', 'loss', 'win']);
    expect(ids(records.rests)).toEqual(['r3', 'r1']);
  });

  test('相手は，対戦したことのある人だけを返す（削除済みの人も名前を出す）', async () => {
    const { opponents } = await loadOk(createTables());

    expect(ids(opponents).sort()).toEqual(['rival-1', 'rival-2', 'rival-3']);
    expect(opponents.find((o) => o.id === 'rival-2')).toEqual({
      id: 'rival-2',
      clubId: CLUB_A,
      name: 'rival-2の名前',
      kana: 'rival-2のよみ',
      deleted: true,
    });
  });

  test.each([
    ['条件どおりの行が返るとき', false],
    ['問い合わせの条件が効かず，他人の対戦が混ざって返るとき', true],
  ])('%s，他人同士の対戦と対戦していない選手を含まない', async (_label, ignoreConditions) => {
    const tables = createTables();
    // 会の条件も効かなくなるため，1 つの会だけで確かめる
    tables.memberships = tables.memberships.filter((row) => row.org_id === CLUB_A);
    for (const table of ['matches', 'players']) {
      tables[table] = tables[table].filter((row) => row.org_id === CLUB_A);
    }
    const { matches, opponents } = await loadOk(tables, { ignoreConditions });

    expect(ids(matches)).toEqual(['m2', 'm1']);
    expect(ids(opponents).sort()).toEqual(['rival-1', 'rival-2']);
    expect(JSON.stringify({ matches, opponents })).not.toMatch(/stranger|他人/);
  });

  test('対戦と休みは，会と自分の選手で絞って問い合わせる（他人の行を取り寄せない）', async () => {
    const { client, requests } = createFakeClient(createTables());
    await loadPersonalRecords(client);

    const paramsOf = (table: string) =>
      requests.filter((r) => r.table === table).map((r) => Object.fromEntries(r.params));
    expect(paramsOf('memberships')).toEqual([expect.objectContaining({ user_id: `eq.${ME}` })]);
    expect(paramsOf('matches')).toEqual([
      expect.objectContaining({
        org_id: `eq.${CLUB_A}`,
        or: `(player1_id.eq.${MY_PLAYER_A},player2_id.eq.${MY_PLAYER_A})`,
      }),
      expect.objectContaining({
        org_id: `eq.${CLUB_B}`,
        or: `(player1_id.eq.${MY_PLAYER_B},player2_id.eq.${MY_PLAYER_B})`,
      }),
    ]);
    expect(paramsOf('match_rests')).toEqual([
      expect.objectContaining({ org_id: `eq.${CLUB_A}`, player_id: `eq.${MY_PLAYER_A}` }),
      expect.objectContaining({ org_id: `eq.${CLUB_B}`, player_id: `eq.${MY_PLAYER_B}` }),
    ]);
    // 閲覧専用（書き込みの経路は無い）
    expect(new Set(requests.map((r) => r.method))).toEqual(new Set(['GET']));
  });

  test('団体戦の対戦名・級・備考を，自分から見た形で返す', async () => {
    const tables = createTables();
    tables.team_matches = [{ id: 't1', org_id: CLUB_A, team1_name: '赤', team2_name: '白' }];
    tables.matches = [
      match('m1', CLUB_A, 'rival-1', MY_PLAYER_A, {
        player1_rank: 'A',
        player2_rank: 'C',
        winner_id: MY_PLAYER_A,
        card_diff: 3,
        note: '備考',
        team_match_id: 't1',
      }),
    ];
    const { matches } = await loadOk(tables);

    expect(matches).toEqual([
      {
        id: 'm1',
        clubId: CLUB_A,
        date: '2026-03-15',
        matchNo: 1,
        result: 'win',
        cardDiff: 3,
        myRank: 'C',
        opponentId: 'rival-1',
        opponentRank: 'A',
        teamMatchLabel: '赤 vs 白',
        note: '備考',
      },
    ]);
  });

  test('1 回の応答の上限（1,000 件）を超えても，対戦・休み・相手の名前が欠けない', async () => {
    const no = (i: number) => String(i).padStart(4, '0');
    const range = Array.from({ length: 2345 }, (_, i) => i);
    const tables = createTables();
    tables.memberships = [membership(ME, CLUB_A, MY_PLAYER_A)];
    tables.players = [
      player(MY_PLAYER_A, CLUB_A),
      ...range.map((i) => player(`p${no(i)}`, CLUB_A, { name: `相手${i}` })),
    ];
    tables.matches = range.map((i) => match(`m${no(i)}`, CLUB_A, MY_PLAYER_A, `p${no(i)}`));
    tables.match_rests = range.map((i) => rest(`r${no(i)}`, CLUB_A, MY_PLAYER_A));

    const records = await loadOk(tables);

    expect(new Set(ids(records.matches)).size).toBe(2345);
    expect(records.matches).toHaveLength(2345);
    expect(records.rests).toHaveLength(2345);
    expect(records.opponents.map((o) => o.name).sort()).toEqual(
      range.map((i) => `相手${i}`).sort(),
    );
  });

  test('今日は日本時間の日付', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-31T15:00:00Z') });
    expect((await loadOk(createTables())).today).toBe('2026-04-01');
    vi.setSystemTime(new Date('2026-03-31T14:59:59Z'));
    expect((await loadOk(createTables())).today).toBe('2026-03-31');
  });
});

describe('loadPersonalRecords: 選手が未設定', () => {
  test('一部の会だけ未設定なら，設定済みの会の記録と，未設定の会の名前を返す', async () => {
    const tables = createTables();
    tables.memberships = [
      membership(ME, CLUB_A, MY_PLAYER_A, 'A会'),
      membership(ME, CLUB_B, null, 'B会'),
    ];
    const records = await loadOk(tables);

    expect(ids(records.clubs)).toEqual([CLUB_A]);
    expect(records.unlinkedClubNames).toEqual(['B会']);
    expect(ids(records.matches)).toEqual(['m2', 'm1']);
  });

  test.each([
    [
      'どの会でも未設定',
      [membership(ME, CLUB_A, null, 'A会'), membership(ME, CLUB_B, null, 'B会')],
      ['A会', 'B会'],
    ],
    ['どの会にも所属していない', [membership('user-other', CLUB_A, 'stranger-1')], []],
  ])('%sなら not-linked（対戦は読まない）', async (_label, memberships, clubNames) => {
    const { client, requests } = createFakeClient({ ...createTables(), memberships });

    expect(await loadPersonalRecords(client)).toEqual({ status: 'not-linked', clubNames });
    expect(requests.map((r) => r.table)).toEqual(['memberships']);
  });
});

describe('loadPersonalRecords: 失敗', () => {
  const inClubB = (params: URLSearchParams) => params.get('org_id') === `eq.${CLUB_B}`;

  test('所属の取得に失敗したら error', async () => {
    const { client } = createFakeClient(createTables(), {
      fails: (table) => table === 'memberships',
    });
    expect(await loadPersonalRecords(client)).toEqual({ status: 'error' });
  });

  test.each(['matches', 'match_rests', 'players', 'team_matches'])(
    '1 つの会の %s の取得だけに失敗しても，欠けた数字を出さず全体を error にする',
    async (failed) => {
      const { client } = createFakeClient(createTables(), {
        fails: (table, params) => table === failed && inClubB(params),
      });
      expect(await loadPersonalRecords(client)).toEqual({ status: 'error' });
    },
  );

  test('続きの取得に失敗しても error（読めた分だけを返さない）', async () => {
    const { client } = createFakeClient(createTables(), {
      maxRows: 1,
      fails: (table, params) => table === 'matches' && params.has('id'),
    });
    expect(await loadPersonalRecords(client)).toEqual({ status: 'error' });
  });
});

describe('loadPersonalRecords: ログイン', () => {
  test('未ログインなら signed-out で，何も読まない', async () => {
    const { client, requests, getSession } = createFakeClient(createTables());
    getSession.mockResolvedValue({ data: { session: null }, error: null });

    expect(await loadPersonalRecords(client)).toEqual({ status: 'signed-out' });
    expect(requests).toEqual([]);
  });

  test('AI クライアント（OAuth）のトークンは signed-out で，何も読まない', async () => {
    const { client, requests, getSession } = createFakeClient(createTables());
    getSession.mockResolvedValue(
      createSessionResult(createAccessToken({ client_id: 'ai' })) as never,
    );

    expect(await loadPersonalRecords(client)).toEqual({ status: 'signed-out' });
    expect(requests).toEqual([]);
  });

  test('認証サーバーにつながらなければ，ログアウト扱いにせず error', async () => {
    const { client, requests, getUser } = createFakeClient(createTables());
    getUser.mockResolvedValue({
      data: { user: null },
      error: new AuthRetryableFetchError('fetch failed', 0),
    });

    expect(await loadPersonalRecords(client)).toEqual({ status: 'error' });
    expect(requests).toEqual([]);
  });
});
