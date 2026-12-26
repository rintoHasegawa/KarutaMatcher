// @vitest-environment node
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, test } from 'vitest';

import { createFakePostgrestClient } from '@/test-utils/fake-postgrest';
import { createMockSupabaseClient } from '@/test-utils/supabase-mock';
import type { Database } from '@/types/database';

import { fetchOrgStatistics } from './statistics';

/**
 * 仕様（TECH_01「ファイル配置」fetchOrgStatistics，SPEC_02「マルチテナント」）:
 * 統計 API と MCP の get_statistics で同じ結果にする．対戦・選手とも対象かるた会の org_id で絞り込む．
 * 期間（日付の開始・終了．どちらも含む），選手の状態（active / inactive / それ以外は全員．既定は全員）で絞り込む．
 */
function asClient(mock: ReturnType<typeof createMockSupabaseClient>) {
  return mock as unknown as SupabaseClient<Database>;
}

const players = [
  { id: 'p1', name: 'A', name_kana: 'えー', rank: 'A', is_active: true, deleted_at: null, grade_options: null },
  { id: 'p2', name: 'B', name_kana: 'びー', rank: 'B', is_active: true, deleted_at: null, grade_options: null },
];
const matches = [
  { id: 'm1', date: '2026-04-01', match_no: 1, player1_id: 'p1', player2_id: 'p2', winner_id: 'p1', player1_rank: 'A', player2_rank: 'B' },
  { id: 'm2', date: '2026-04-02', match_no: 1, player1_id: 'p1', player2_id: 'p2', winner_id: null, player1_rank: 'A', player2_rank: 'B' },
];

describe('fetchOrgStatistics', () => {
  test('対戦・選手をかるた会で絞り込み，選手ごとの統計を計算する', async () => {
    const mock = createMockSupabaseClient({ tables: { matches: [{ data: matches }], players: [{ data: players }] } });

    const { statistics, error } = await fetchOrgStatistics(asClient(mock), 'org-A');

    expect(error).toBeNull();
    const p1 = statistics!.find((s) => s.playerId === 'p1')!;
    expect(p1).toMatchObject({ matchesPlayed: 2, wins: 1, losses: 0, unrecorded: 1 });
    expect(mock.calls.matches.eq).toContainEqual(['org_id', 'org-A']);
    expect(mock.calls.players.eq).toContainEqual(['org_id', 'org-A']);
  });

  test('既定は全員（is_active で絞り込まない）', async () => {
    const mock = createMockSupabaseClient({ tables: { matches: [{ data: [] }], players: [{ data: [] }] } });

    await fetchOrgStatistics(asClient(mock), 'org-A');

    expect((mock.calls.players.eq ?? []).filter((c) => c[0] === 'is_active')).toEqual([]);
  });

  test('期間を指定すると対戦を開始日以上・終了日以下で絞り込む', async () => {
    const mock = createMockSupabaseClient({ tables: { matches: [{ data: [] }], players: [{ data: [] }] } });

    await fetchOrgStatistics(asClient(mock), 'org-A', { dateFrom: '2026-04-01', dateTo: '2026-04-30' });

    expect(mock.calls.matches.gte).toContainEqual(['date', '2026-04-01']);
    expect(mock.calls.matches.lte).toContainEqual(['date', '2026-04-30']);
  });

  test('期間を指定しなければ日付で絞り込まない', async () => {
    const mock = createMockSupabaseClient({ tables: { matches: [{ data: [] }], players: [{ data: [] }] } });

    await fetchOrgStatistics(asClient(mock), 'org-A');

    expect(mock.calls.matches.gte).toBeUndefined();
    expect(mock.calls.matches.lte).toBeUndefined();
  });

  test('対戦の取得に失敗したら選手を読まずにエラーを返す', async () => {
    const mock = createMockSupabaseClient({ tables: { matches: [{ data: null, error: { message: 'fail' } }] } });

    const result = await fetchOrgStatistics(asClient(mock), 'org-A');

    expect(result.statistics).toBeNull();
    expect(result.error).toEqual({ message: 'fail' });
    expect(mock.from.mock.calls.map((c) => c[0])).not.toContain('players');
  });

  test('選手の取得に失敗したらエラーを返す', async () => {
    const mock = createMockSupabaseClient({
      tables: { matches: [{ data: [] }], players: [{ data: null, error: { message: 'fail2' } }] },
    });

    const result = await fetchOrgStatistics(asClient(mock), 'org-A');

    expect(result).toEqual({ statistics: null, error: { message: 'fail2' } });
  });
});

/**
 * 仕様: 選手の状態（active / inactive）の絞り込みは，統計に出す選手だけに掛かる．
 * 直接対決の相手は，状態に関わらず名前と削除済みかどうかを返す（SPEC_01「統計画面」）．
 */
describe('fetchOrgStatistics の選手の状態の絞り込み', () => {
  const statusPlayers = [
    { id: 'pa', name: '活動', name_kana: 'かつどう', rank: 'A', is_active: true, deleted_at: null, grade_options: null },
    { id: 'pi', name: '休会', name_kana: 'きゅうかい', rank: 'B', is_active: false, deleted_at: null, grade_options: null },
    { id: 'pd', name: '退会', name_kana: 'たいかい', rank: 'C', is_active: false, deleted_at: '2026-05-01T00:00:00Z', grade_options: null },
  ];
  const statusMatches = [
    { id: 'm1', date: '2026-04-01', match_no: 1, player1_id: 'pa', player2_id: 'pi', winner_id: 'pa', player1_rank: 'A', player2_rank: 'B' },
    { id: 'm2', date: '2026-04-02', match_no: 1, player1_id: 'pd', player2_id: 'pa', winner_id: 'pd', player1_rank: 'C', player2_rank: 'A' },
  ];

  /** 共通モックは絞り込みを適用しないため，is_active の条件を実際に適用して返す通信を差し込む */
  function createFilteringClient() {
    const fakeFetch = async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const condition = url.searchParams.get('is_active');
      const rows = url.pathname.endsWith('/players')
        ? statusPlayers.filter((p) => condition === null || condition === `eq.${p.is_active}`)
        : statusMatches;
      return Response.json(rows);
    };
    return createClient<Database>('http://supabase.test', 'test-key', { global: { fetch: fakeFetch } });
  }

  test.each([
    ['active', ['pa']],
    ['inactive', ['pd', 'pi']],
    ['all', ['pa', 'pd', 'pi']],
  ])('activeFilter=%s なら統計に出す選手は %j', async (activeFilter, expected) => {
    const { statistics } = await fetchOrgStatistics(createFilteringClient(), 'org-A', { activeFilter });

    expect(statistics!.map((s) => s.playerId).sort()).toEqual(expected);
  });

  test('active で絞り込んでも，非アクティブの相手の名前と削除済みの表記が分かる', async () => {
    const { statistics } = await fetchOrgStatistics(createFilteringClient(), 'org-A', { activeFilter: 'active' });

    const h2h = statistics!.find((s) => s.playerId === 'pa')!.headToHead;
    expect(h2h).toHaveLength(2);
    expect(h2h).toContainEqual({ opponentId: 'pi', opponentName: '休会', opponentDeleted: false, matches: 1, wins: 1, losses: 0 });
    expect(h2h).toContainEqual({ opponentId: 'pd', opponentName: '退会', opponentDeleted: true, matches: 1, wins: 0, losses: 1 });
  });

  test('inactive で絞り込んでも，アクティブの相手の名前が分かる', async () => {
    const { statistics } = await fetchOrgStatistics(createFilteringClient(), 'org-A', { activeFilter: 'inactive' });

    expect(statistics!.find((s) => s.playerId === 'pi')!.headToHead).toEqual([
      { opponentId: 'pa', opponentName: '活動', opponentDeleted: false, matches: 1, wins: 0, losses: 1 },
    ]);
  });
});

/**
 * 仕様: 期間の指定が無ければ全期間の成績を返す．PostgREST は 1 回の応答を max_rows 行で黙って切り捨てるため，
 * 超えた分も続けて取得して集計する．
 */
describe('fetchOrgStatistics の 1 回の取得の上限を超える件数', () => {
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const player = (n: number, name: string) => ({
    id: id(n), org_id: 'org-A', name, name_kana: name, rank: 'A', is_active: true, deleted_at: null, grade_options: null,
  });
  const match = (n: number, date: string, player1: number, player2: number, winner: number) => ({
    id: id(n), org_id: 'org-A', date, match_no: 1, player1_id: id(player1), player2_id: id(player2),
    winner_id: id(winner), player1_rank: 'A', player2_rank: 'A',
  });

  test('対戦が上限を超えても，全ての対戦で対戦数・勝率・直接対決を計算する', async () => {
    // 新しい 1,000 件は選手 1 の勝ち，それより古い 1,001 件は負け
    const rows = Array.from({ length: 2001 }, (_, i) =>
      match(i, i < 1000 ? '2026-05-01' : '2025-05-01', 1, 2, i < 1000 ? 1 : 2),
    );
    const client = createFakePostgrestClient({
      tables: { matches: rows, players: [player(1, 'A'), player(2, 'B')] },
      maxRows: 1000,
    });

    const { statistics, error } = await fetchOrgStatistics(client, 'org-A');

    expect(error).toBeNull();
    const p1 = statistics!.find((s) => s.playerId === id(1))!;
    expect(p1).toMatchObject({ matchesPlayed: 2001, wins: 1000, losses: 1001, winRate: 50 });
    expect(p1.headToHead).toMatchObject([{ opponentId: id(2), matches: 2001, wins: 1000, losses: 1001 }]);
  });

  test('選手が上限を超えても，全ての選手の成績と相手の名前を返す', async () => {
    const client = createFakePostgrestClient({
      tables: {
        matches: [match(1, '2026-05-01', 1, 5, 1), match(2, '2026-05-01', 3, 4, 3)],
        players: [1, 2, 3, 4, 5].map((n) => player(n, `選手${n}`)),
      },
      maxRows: 2,
    });

    const { statistics } = await fetchOrgStatistics(client, 'org-A');

    expect(statistics!.map((s) => s.playerId).sort()).toEqual([id(1), id(3), id(4), id(5)]);
    expect(statistics!.find((s) => s.playerId === id(1))!.headToHead[0].opponentName).toBe('選手5');
  });
});

/**
 * 仕様（SPEC_01「統計画面」）: 参加日数・休みは統計 API だけが集計する（includeRests）．
 * 期間・状態・会の絞り込みは休みにも効き，件数が多くても欠けない．休みの取得に失敗したら全体をエラーにする
 */
describe('fetchOrgStatistics の休みの集計（includeRests）', () => {
  const orgPlayer = (id: string, overrides = {}) => ({
    id, org_id: 'org-A', name: id, name_kana: id, rank: 'A', is_active: true, deleted_at: null, grade_options: null, ...overrides,
  });
  const orgRest = (id: string, player_id: string, date: string, org_id = 'org-A') => ({ id, org_id, player_id, date, match_no: 1 });
  const orgMatches = [
    { id: 'm1', org_id: 'org-A', date: '2026-04-01', match_no: 2, player1_id: 'p1', player2_id: 'p2', winner_id: 'p1', player1_rank: 'A', player2_rank: 'A' },
  ];
  const tables = {
    matches: orgMatches,
    players: [orgPlayer('p1'), orgPlayer('p2'), orgPlayer('p3'), orgPlayer('p4', { is_active: false })],
    match_rests: [
      orgRest('r1', 'p1', '2026-03-31'),
      orgRest('r2', 'p1', '2026-04-01'),
      orgRest('r3', 'p3', '2026-04-30'),
      orgRest('r4', 'p1', '2026-05-01'),
      orgRest('r5', 'p4', '2026-04-10'),
      orgRest('r6', 'p1', '2026-04-15', 'org-B'),
    ],
  };
  const attendance = async (options: Parameters<typeof fetchOrgStatistics>[2]) => {
    const { statistics } = await fetchOrgStatistics(createFakePostgrestClient({ tables, maxRows: 1000 }), 'org-A', options);
    return Object.fromEntries(statistics!.map((s) => [s.playerId, [s.matchesPlayed, s.attendanceDays, s.rests]]));
  };

  test('期間が無ければその会の全部の休みを数え，ほかの会の休みは数えない', async () => {
    expect(await attendance({ includeRests: true })).toEqual({
      p1: [1, 3, 3], p2: [1, 1, 0], p3: [0, 1, 1], p4: [0, 1, 1],
    });
  });

  test('休みも開始日・終了日を含む期間で絞り込む', async () => {
    expect(await attendance({ includeRests: true, dateFrom: '2026-04-01', dateTo: '2026-04-30' })).toEqual({
      p1: [1, 1, 1], p2: [1, 1, 0], p3: [0, 1, 1], p4: [0, 1, 1],
    });
  });

  test.each([
    ['active', ['p1', 'p2', 'p3']],
    ['inactive', ['p4']],
  ])('状態 %s の絞り込みは，休みだけの選手にも効く', async (activeFilter, expected) => {
    expect(Object.keys(await attendance({ includeRests: true, activeFilter })).sort()).toEqual(expected);
  });

  test('休みが 1 回の取得の上限（1,000 件）を超えても，全て数える', async () => {
    const match_rests = Array.from({ length: 2001 }, (_, i) =>
      orgRest(`r${String(i).padStart(5, '0')}`, 'p3', i < 2000 ? '2026-04-01' : '2026-04-02'),
    );
    const client = createFakePostgrestClient({ tables: { ...tables, match_rests }, maxRows: 1000 });

    const { statistics } = await fetchOrgStatistics(client, 'org-A', { includeRests: true });

    expect(statistics!.find((s) => s.playerId === 'p3')).toMatchObject({ rests: 2001, attendanceDays: 2 });
  });

  test('休みの取得に失敗したら，対戦が取れていても統計を返さずエラーを返す', async () => {
    const mock = createMockSupabaseClient({
      tables: { matches: [{ data: matches }], players: [{ data: players }], match_rests: [{ data: null, error: { message: 'rest-fail' } }] },
    });

    expect(await fetchOrgStatistics(asClient(mock), 'org-A', { includeRests: true })).toEqual({
      statistics: null, error: { message: 'rest-fail' },
    });
  });

  test('指定しなければ休みを読まず，休みだけの選手も出さない', async () => {
    const mock = createMockSupabaseClient({
      tables: {
        matches: [{ data: matches }],
        players: [{ data: [...players, orgPlayer('p3')] }],
        match_rests: [{ data: [{ player_id: 'p3', date: '2026-04-01', match_no: 1 }] }],
      },
    });

    const { statistics } = await fetchOrgStatistics(asClient(mock), 'org-A');

    expect(statistics!.map((s) => s.playerId).sort()).toEqual(['p1', 'p2']);
    expect(mock.from.mock.calls.map((c) => c[0])).not.toContain('match_rests');
  });
});
