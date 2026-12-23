// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { MATCH_DRAFT_MESSAGES } from '@/constants/match-draft';
import { draftAfterCommit, type DraftState } from '@/features/match-decision/utils/draft-state';
import { draftOf, draftPair, pid } from '@/test-utils/match-draft';
import { makeRequest } from '@/test-utils/request';
import { createAuthedMockClient, createAuthUser, type QueryResult } from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));

import { POST } from './route';

const USER = createAuthUser();
const TODAY = new Date().toISOString().slice(0, 10);
const [P1, P2, P3, P4, P5] = [1, 2, 3, 4, 5].map(pid);
const G1 = { id: pid(201), team1Name: '東京', team2Name: '大阪' };
const DRAFT = draftOf({
  participantIds: [P1, P2, P3, P4, P5],
  pairs: [draftPair(P1, P2, { note: 'メモ', teamGroupId: G1.id }), draftPair(P3, P4, { locked: true })],
  restPlayerId: P5,
  teamGroups: [G1],
  preferences: { [P1]: 'even' },
});
const BODY = { expectedVersion: 3, date: TODAY };
const UPDATED_AT = '2026-12-22T00:00:00Z';

type SetupOptions = {
  role?: string;
  state?: unknown;
  row?: QueryResult;
  /** 削除された選手 */
  deleted?: string[];
  /** この会の選手（既定は全員） */
  orgPlayers?: string[];
  rpc?: QueryResult;
};

function setup({ role = 'editor', state = DRAFT, row, deleted = [], orgPlayers = [P1, P2, P3, P4, P5], rpc }: SetupOptions = {}) {
  const client = Object.assign(
    createAuthedMockClient(
      { ...USER, role },
      {
        tables: {
          match_drafts: [row ?? { data: { version: 3, date: TODAY, state } }],
          players: [
            { data: orgPlayers.map((id) => ({ id, rank: id === P1 ? 'A' : 'C', deleted_at: deleted.includes(id) ? UPDATED_AT : null })) },
          ],
        },
      },
    ),
    {
      rpc: vi
        .fn()
        .mockResolvedValue({ data: { match_no: 4, version: 4, updated_at: UPDATED_AT }, error: null, ...rpc }),
    },
  );
  mockApiClient.current = client;
  return client;
}

const post = (body: unknown = BODY) =>
  POST(makeRequest('http://localhost/api/match-draft/commit', { method: 'POST', body: JSON.stringify(body) }));

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('POST /api/match-draft/commit', () => {
  test('viewer は 403 で，何も読まない', async () => {
    const client = setup({ role: 'viewer' });
    expect((await post()).status).toBe(403);
    expect(client.calls.match_drafts).toBeUndefined();
    expect(client.rpc).not.toHaveBeenCalled();
  });

  test('サーバーの下書きから対戦・団体戦・休みを組み立てて確定し，次の試合用の下書きを返す', async () => {
    const client = setup();
    const res = await post();

    expect(res.status).toBe(201);
    const next = draftAfterCommit(DRAFT);
    expect(await res.json()).toEqual({ matchNo: 4, version: 4, date: TODAY, state: next, updatedAt: UPDATED_AT });

    expect(client.rpc).toHaveBeenCalledTimes(1);
    const [name, args] = client.rpc.mock.calls[0];
    expect(name).toBe('commit_match_draft');
    const teamId = args.p_teams[0].id;
    expect(args).toEqual({
      p_org_id: USER.orgId,
      p_expected_version: 3,
      p_date: TODAY,
      p_pairs: [
        { player1_id: P1, player2_id: P2, player1_rank: 'A', player2_rank: 'C', note: 'メモ', team_match_id: teamId },
        { player1_id: P3, player2_id: P4, player1_rank: 'C', player2_rank: 'C', note: '', team_match_id: null },
      ],
      p_teams: [{ id: teamId, team1_name: '東京', team2_name: '大阪' }],
      p_rest_player_id: P5,
      p_next_state: next,
    });
    // 団体戦の ID は端末が決めた値を使わず，サーバーで付け直す
    expect(teamId).toMatch(/^[0-9a-f-]{36}$/);
    expect(teamId).not.toBe(G1.id);
    expect(client.calls.match_drafts.eq).toEqual([['org_id', USER.orgId]]);
    expect(client.calls.players.eq).toEqual([['org_id', USER.orgId]]);
  });

  test('リクエストに組み合わせが入っていても使わない', async () => {
    const client = setup();
    await post({ ...BODY, pairs: [{ p1: P1, p2: P5 }], state: draftOf(), restPlayerId: P1 });
    const args = client.rpc.mock.calls[0][1];
    expect(args.p_pairs.map((p: { player1_id: string; player2_id: string }) => [p.player1_id, p.player2_id])).toEqual([
      [P1, P2],
      [P3, P4],
    ]);
    expect(args.p_rest_player_id).toBe(P5);
  });

  test.each<[string, SetupOptions]>([
    ['下書きが無い', { row: { data: null } }],
    ['version が進んでいる', { row: { data: { version: 4, date: TODAY, state: DRAFT } } }],
    ['下書きの日付のほうが新しい', { row: { data: { version: 3, date: '9999-12-31', state: DRAFT } } }],
    ['確かめた後に他の人が書いた', { rpc: { data: null, error: { message: 'match_draft_conflict' } } }],
  ])('%sなら 409', async (_label, options) => {
    setup(options);
    const res = await post();
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: MATCH_DRAFT_MESSAGES.changedByOthers });
  });

  test('日付をまたいで決めていた前の日の下書きは，画面に表示している日付で確定できる', async () => {
    const client = setup({ row: { data: { version: 3, date: '2020-01-01', state: DRAFT } } });
    expect((await post()).status).toBe(201);
    expect(client.rpc.mock.calls[0][1].p_date).toBe(TODAY);
  });

  const EVEN: DraftState = { ...DRAFT, participantIds: [P1, P2, P3, P4], restPlayerId: null };
  test.each<[string, SetupOptions, string]>([
    ['ペアが無い', { state: draftOf({ participantIds: [P1, P2] }) }, MATCH_DRAFT_MESSAGES.noPairs],
    ['未対戦の選手がいる', { state: { ...EVEN, pairs: [EVEN.pairs[0]] } }, MATCH_DRAFT_MESSAGES.unmatchedPlayers],
    ['ペアの選手が削除されて相手が余った', { state: EVEN, deleted: [P1] }, MATCH_DRAFT_MESSAGES.unmatchedPlayers],
    ['ペアの選手がこの会の選手でない', { state: EVEN, orgPlayers: [P2, P3, P4] }, MATCH_DRAFT_MESSAGES.unmatchedPlayers],
    ['全員が削除されている', { state: EVEN, deleted: [P1, P2, P3, P4] }, MATCH_DRAFT_MESSAGES.noPairs],
    ['下書きが壊れている', { state: { v: 1 } }, MATCH_DRAFT_MESSAGES.invalidState],
    ['知らない形式の版', { state: { ...DRAFT, v: 2 } }, MATCH_DRAFT_MESSAGES.invalidState],
  ])('%sなら 400 で，何も作らない', async (_label, options, error) => {
    const client = setup(options);
    const res = await post();
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error });
    expect(client.rpc).not.toHaveBeenCalled();
  });

  test('休みの選手だけが削除されていれば，休み無しで確定する', async () => {
    const client = setup({ deleted: [P5] });
    expect((await post()).status).toBe(201);
    expect(client.rpc.mock.calls[0][1]).toMatchObject({
      p_rest_player_id: null,
      p_next_state: { participantIds: [P1, P2, P3, P4] },
    });
  });

  test.each([{ date: TODAY }, { expectedVersion: 3 }, { ...BODY, date: '9999-12-31' }])(
    'ボディが不正（%o）なら 400',
    async (body) => {
      const client = setup();
      expect((await post(body)).status).toBe(400);
      expect(client.rpc).not.toHaveBeenCalled();
    },
  );

  test.each<[string, SetupOptions]>([
    ['下書きの取得', { row: { error: { message: 'secret' } } }],
    ['確定の DB 関数', { rpc: { data: null, error: { message: 'secret' } } }],
  ])('%sの DB エラーは 500 で，内部の情報を返さない', async (_label, options) => {
    setup(options);
    const res = await post();
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain('secret');
  });
});
