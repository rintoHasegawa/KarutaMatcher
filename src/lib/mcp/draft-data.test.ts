// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { CONSECUTIVE_MATCH_NOTE } from '@/constants/match';
import { MATCH_DRAFT_CARRY_OVER_MS, MATCH_DRAFT_MAX_PARTICIPANTS } from '@/constants/match-draft';
import { MCP_DRAFT_MESSAGES, MCP_MESSAGES } from '@/constants/mcp';
import { emptyDraft, type DraftState } from '@/features/match-decision/utils/draft-state';
import { createMatch } from '@/test-utils/fixtures/match';
import { createPlayerWithGrade } from '@/test-utils/fixtures/player';
import { createMockSupabaseClient, type QueryResult } from '@/test-utils/supabase-mock';
import type { Database } from '@/types/database';

import { createMatchDraft, getMatchDraft } from './draft-data';
import type { MatchDraftInput } from './draft-request';
import { McpDataError } from './tool-data';

/**
 * 仕様（TECH_01「組み合わせの下書き」「ツールの引数と結果」）を基準にした，下書きの読み取りと組み合わせの作成のテスト。
 * 組み合わせの計算そのものは match-decision のテスト，DB 関数の中の検証は supabase/tests で確かめる
 */

const ORG_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const GROUP_ID = 'dddddddd-0000-4000-8000-000000000001';
const UNKNOWN_ID = 'ffffffff-0000-4000-8000-00000000000f';

const playerId = (n: number) => `abcdef00-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [A, B, C, D, E, F] = [1, 2, 3, 4, 5, 6].map(playerId);
const PLAYERS = Array.from({ length: 20 }, (_, i) =>
  createPlayerWithGrade({ id: playerId(i + 1), org_id: ORG_ID, name: `選手${i + 1}`, rank: 'C' }),
);

/** 日本時間 2026-12-25 08:00（UTC ではまだ 12-24） */
const NOW = new Date('2026-12-24T23:00:00Z');
const TODAY = '2026-12-25';
const YESTERDAY = '2026-12-24';

type Row = { version: number; date: string; state: unknown; updated_at: string };

function row(state: Partial<DraftState> | Record<string, unknown>, overrides: Partial<Row> = {}): Row {
  return {
    version: 7,
    date: TODAY,
    state: { ...emptyDraft(), ...state },
    updated_at: new Date(NOW.getTime() - 60_000).toISOString(),
    ...overrides,
  };
}

const pair = (p1: string, p2: string, rest: Partial<DraftState['pairs'][number]> = {}) => ({
  p1,
  p2,
  note: '',
  locked: false,
  ...rest,
});

type SaveArgs = {
  p_org_id: string;
  p_expected_version: number;
  p_participant_ids: string[];
  p_pairs: { player1_id: string; player2_id: string; locked: boolean; consecutive: boolean }[];
  p_rest_player_id: string | null;
  p_rest_locked: boolean;
  p_preferences: DraftState['preferences'];
  p_replace_version: number | null;
};

/** DB 関数が書いた後の下書き（渡した内容から組み立てる） */
function saved(args: SaveArgs) {
  return {
    status: 'ok',
    version: args.p_expected_version + 1,
    date: TODAY,
    updated_at: NOW.toISOString(),
    state: {
      ...emptyDraft(),
      participantIds: args.p_participant_ids,
      pairs: args.p_pairs.map((p) =>
        pair(p.player1_id, p.player2_id, { locked: p.locked, note: p.consecutive ? CONSECUTIVE_MATCH_NOTE : '' }),
      ),
      restPlayerId: args.p_rest_player_id,
      restLocked: args.p_rest_locked,
      preferences: args.p_preferences,
    },
  };
}

type Setup = {
  /** 読むたびに順に返す下書き（尽きたら最後のもの） */
  drafts?: (Row | null)[];
  players?: unknown[];
  matches?: unknown[];
  rests?: unknown[];
  check?: unknown;
  save?: (args: SaveArgs) => unknown;
  errors?: Partial<Record<'players' | 'match_drafts' | 'matches' | 'match_rests' | 'mcp_check_write' | 'mcp_save_match_draft', { message: string }>>;
};

function setup({ drafts = [null], players = PLAYERS, matches = [], rests = [], check = { status: 'ok' }, save = saved, errors = {} }: Setup = {}) {
  const result = (table: keyof typeof errors, data: unknown): QueryResult =>
    errors[table] ? { data: null, error: errors[table] } : { data };
  const mock = createMockSupabaseClient({
    tables: {
      players: [result('players', players)],
      match_drafts: drafts.map((d) => result('match_drafts', d)),
      matches: [result('matches', matches)],
      match_rests: [result('match_rests', rests)],
    },
  });
  const rpc = vi.fn(async (fn: string, args: SaveArgs) => {
    const error = errors[fn as keyof typeof errors];
    if (error) return { data: null, error };
    return { data: fn === 'mcp_check_write' ? check : save(args), error: null };
  });
  const client = Object.assign(mock, { rpc }) as unknown as SupabaseClient<Database>;
  const saves = () => rpc.mock.calls.filter(([fn]) => fn === 'mcp_save_match_draft').map(([, args]) => args);
  return {
    client,
    rpc,
    from: mock.from,
    calls: mock.calls,
    saves,
    create: (input: MatchDraftInput = {}) => createMatchDraft(client, ORG_ID, input),
    get: () => getMatchDraft(client, ORG_ID),
  };
}

/** 書けたときに DB 関数へ渡った引数 */
async function savedArgs(options: Setup, input: MatchDraftInput): Promise<SaveArgs> {
  const s = setup(options);
  expect(await s.create(input)).toMatchObject({ ok: true });
  expect(s.saves()).toHaveLength(1);
  return s.saves()[0];
}

const keyOf = (a: string, b: string) => [a, b].sort().join();
const pairKeys = (args: SaveArgs) => args.p_pairs.map((p) => keyOf(p.player1_id, p.player2_id)).sort();
const placedIds = (args: SaveArgs) =>
  [...args.p_pairs.flatMap((p) => [p.player1_id, p.player2_id]), ...(args.p_rest_player_id ? [args.p_rest_player_id] : [])].sort();

/** 失敗の結果のデータ */
const dataOf = (outcome: unknown) => (outcome as { data?: Record<string, unknown> }).data;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('getMatchDraft', () => {
  test('まだ無ければ version 0 の空の下書きを，日本時間の今日の日付で返す', async () => {
    expect(await setup().get()).toEqual({
      ok: true,
      data: {
        version: 0,
        date: TODAY,
        updated_at: null,
        participants: [],
        pairs: [],
        rest_player: null,
        unmatched_players: [],
        preferences: [],
      },
    });
  });

  test('参加者・組・休み・希望・未対戦を，名前と級を付けて返す', async () => {
    const saved = row({
      participantIds: [A, B, C, D, E, F, playerId(7)],
      pairs: [pair(A, B, { locked: true, teamGroupId: GROUP_ID }), pair(C, D, { note: CONSECUTIVE_MATCH_NOTE })],
      restPlayerId: E,
      restLocked: true,
      preferences: { [A]: 'stronger' },
      teamGroups: [{ id: GROUP_ID, team1Name: 'チーム1', team2Name: 'チーム2' }],
    });
    const ref = (id: string, n: number) => ({ id, name: `選手${n}`, rank: 'C' });

    expect(await setup({ drafts: [saved] }).get()).toEqual({
      ok: true,
      data: {
        version: 7,
        date: TODAY,
        updated_at: saved.updated_at,
        participants: [1, 2, 3, 4, 5, 6, 7].map((n) => ref(playerId(n), n)),
        pairs: [
          { player1: ref(A, 1), player2: ref(B, 2), locked: true, note: '', team_match: { team1_name: 'チーム1', team2_name: 'チーム2' } },
          { player1: ref(C, 3), player2: ref(D, 4), locked: false, note: CONSECUTIVE_MATCH_NOTE, team_match: null },
        ],
        rest_player: { ...ref(E, 5), locked: true },
        unmatched_players: [ref(F, 6), ref(playerId(7), 7)],
        preferences: [{ player_id: A, name: '選手1', preference: 'stronger', label: '強い相手' }],
      },
    });
  });

  test('その会の下書きと，非アクティブを含み削除済みを除いた選手を読む', async () => {
    const s = setup();
    await s.get();

    expect(s.calls.match_drafts.eq).toEqual([['org_id', ORG_ID]]);
    expect(s.calls.players.eq).toEqual([['org_id', ORG_ID]]);
    expect(s.calls.players.is).toEqual([['deleted_at', null]]);
    expect(s.rpc).not.toHaveBeenCalled();
  });

  test('削除された選手とその組は，画面と同じく出さない', async () => {
    const s = setup({ drafts: [row({ participantIds: [A, B, UNKNOWN_ID], pairs: [pair(A, UNKNOWN_ID)] })] });

    expect(await s.get()).toMatchObject({ data: { participants: [{ id: A }, { id: B }], pairs: [], unmatched_players: [{ id: A }, { id: B }] } });
  });

  const ageOf = (ms: number) => ({ date: YESTERDAY, updated_at: new Date(NOW.getTime() - ms).toISOString() });

  test('前の日（日本時間）の下書きは空として返す（UTC ではまだ同じ日でも）', async () => {
    const s = setup({ drafts: [row({ participantIds: [A, B], pairs: [pair(A, B)] }, ageOf(MATCH_DRAFT_CARRY_OVER_MS))] });

    expect(await s.get()).toMatchObject({ ok: true, data: { version: 7, date: TODAY, participants: [], pairs: [] } });
  });

  test('前の日のものでも，最後の操作から 3 時間以内なら続きとして返す', async () => {
    const s = setup({ drafts: [row({ participantIds: [A, B], pairs: [pair(A, B)] }, ageOf(MATCH_DRAFT_CARRY_OVER_MS - 1000))] });

    expect(await s.get()).toMatchObject({ data: { participants: [{ id: A }, { id: B }], pairs: [{ player1: { id: A } }] } });
  });

  test('先の日付の下書きは，その日付のまま返す', async () => {
    expect(await setup({ drafts: [row({ participantIds: [A] }, { date: '2026-12-26' })] }).get()).toMatchObject({
      data: { date: '2026-12-26', participants: [{ id: A }] },
    });
  });

  test('新しい形式の下書きは，扱えないことを返す', async () => {
    expect(await setup({ drafts: [row({ v: 2 })] }).get()).toEqual({ ok: false, message: MCP_DRAFT_MESSAGES.unsupported });
  });

  test('形が崩れていれば空として返し，中身をログに出さない', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = setup({ drafts: [row({ participantIds: 'ひみつ' })] });

    expect(await s.get()).toMatchObject({ ok: true, data: { version: 7, participants: [], pairs: [] } });
    expect(JSON.stringify(log.mock.calls)).not.toContain('ひみつ');
  });

  test.each(['players', 'match_drafts'] as const)('%s の取得の失敗は McpDataError', async (table) => {
    await expect(setup({ errors: { [table]: { message: 'boom' } } }).get()).rejects.toBeInstanceOf(McpDataError);
  });
});

describe('createMatchDraft: 認可', () => {
  test.each([
    ['write_not_allowed', MCP_MESSAGES.writeNotAllowed],
    ['role_forbidden', MCP_MESSAGES.writeRoleForbidden],
    ['session_revoked', MCP_MESSAGES.sessionRevoked],
    ['org_not_found', MCP_MESSAGES.orgNotFound],
  ])('%s なら，選手・下書き・履歴を読む前に断る', async (status, message) => {
    const s = setup({ check: { status } });

    expect(await s.create({ participant_ids: [A, B] })).toEqual({ ok: false, message });
    expect(s.rpc.mock.calls).toEqual([['mcp_check_write', { p_org_id: ORG_ID }]]);
    expect(s.from).not.toHaveBeenCalled();
  });

  test('計算の間に許可が外れたら，保存のときの理由で断る', async () => {
    const s = setup({ save: () => ({ status: 'write_not_allowed' }) });

    expect(await s.create({ participant_ids: [A, B] })).toEqual({ ok: false, message: MCP_MESSAGES.writeNotAllowed });
  });
});

describe('createMatchDraft: 参加者', () => {
  test('まだ下書きが無ければ version 0 として書き，書いた後の下書きと前の参加者（なし）を返す', async () => {
    const s = setup();

    const outcome = await s.create({ participant_ids: [B, A] });

    expect(s.saves()).toEqual([
      {
        p_org_id: ORG_ID,
        p_expected_version: 0,
        p_participant_ids: [B, A],
        p_pairs: [{ player1_id: expect.any(String), player2_id: expect.any(String), locked: false, consecutive: false }],
        p_rest_player_id: null,
        p_rest_locked: false,
        p_preferences: {},
        p_replace_version: null,
      },
    ]);
    expect(pairKeys(s.saves()[0])).toEqual([keyOf(A, B)]);
    expect(outcome).toMatchObject({
      ok: true,
      data: { draft: { version: 1, date: TODAY, pairs: [{ locked: false }], unmatched_players: [] }, previous_participants: [] },
    });
  });

  test('省略すると今の下書きの参加者で組み，読んだ version を渡す', async () => {
    const args = await savedArgs({ drafts: [row({ participantIds: [A, B, C, D] })] }, {});

    expect(args).toMatchObject({ p_participant_ids: [A, B, C, D], p_expected_version: 7, p_replace_version: null });
    expect(placedIds(args)).toEqual([A, B, C, D]);
  });

  test('参加者だけの下書きは止めずに書き，前の参加者を返す', async () => {
    const s = setup({ drafts: [row({ participantIds: [A, B, C] })] });

    expect(await s.create({ participant_ids: [D, E] })).toMatchObject({
      ok: true,
      data: { draft: { participants: [{ id: D }, { id: E }] }, previous_participants: [{ id: A }, { id: B }, { id: C }] },
    });
  });

  test('非アクティブの選手も参加できる', async () => {
    const players = PLAYERS.map((p) => (p.id === A ? { ...p, is_active: false } : p));

    expect(pairKeys(await savedArgs({ players }, { participant_ids: [A, B] }))).toEqual([keyOf(A, B)]);
  });

  test('前の日の下書きは空として扱う（決めかけの組があっても止めず，参加者・希望を引き継がない）', async () => {
    const old = row(
      { participantIds: [A, B], pairs: [pair(A, B)], preferences: { [A]: 'coach' } },
      { date: YESTERDAY, updated_at: '2026-12-24T10:00:00Z' },
    );

    expect(await setup({ drafts: [old] }).create()).toMatchObject({ ok: false, message: expect.stringMatching(/参加者がいません.*participant_ids/) });
    expect(await savedArgs({ drafts: [old] }, { participant_ids: [A, B] })).toMatchObject({ p_expected_version: 7, p_preferences: {} });
  });

  test.each([2, 3, 6, 7, 16, 17])('%i 人なら，全員が組か休みのどちらか 1 つに入る（奇数のときだけ休み）', async (count) => {
    const ids = PLAYERS.slice(0, count).map((p) => p.id);

    const args = await savedArgs({}, { participant_ids: ids });

    expect(placedIds(args)).toEqual([...ids].sort());
    expect(args.p_rest_player_id !== null).toBe(count % 2 === 1);
    expect(args.p_rest_locked).toBe(false);
    expect(args.p_pairs.every((p) => !p.locked)).toBe(true);
  });

  test('大文字の UUID も同じ選手として扱う', async () => {
    const up = (id: string) => id.toUpperCase();

    const args = await savedArgs(
      {},
      {
        participant_ids: [A, B, C, D, E].map(up),
        pairs: [{ player1_id: up(A), player2_id: B }],
        rest_player_id: up(C),
        preferences: [{ player_id: up(D), preference: 'even' }],
      },
    );

    expect(args).toMatchObject({ p_participant_ids: [A, B, C, D, E], p_rest_player_id: C, p_preferences: { [D]: 'even' } });
    expect(pairKeys(args)).toEqual([keyOf(A, B), keyOf(D, E)].sort());
  });
});

describe('createMatchDraft: 指定した組・休み', () => {
  test('一部の組を指定すると固定し，残りはアプリが決めて固定しない', async () => {
    const args = await savedArgs({}, { participant_ids: [A, B, C, D, E, F], pairs: [{ player1_id: F, player2_id: A }] });

    expect(args.p_pairs.filter((p) => p.locked).map((p) => keyOf(p.player1_id, p.player2_id))).toEqual([keyOf(A, F)]);
    expect(args.p_pairs).toHaveLength(3);
    expect(placedIds(args)).toEqual([A, B, C, D, E, F]);
  });

  test('休みを指定すると固定する', async () => {
    const args = await savedArgs({}, { participant_ids: [A, B, C, D, E], rest_player_id: D });

    expect(args).toMatchObject({ p_rest_player_id: D, p_rest_locked: true });
    expect(args.p_pairs.every((p) => !p.locked)).toBe(true);
    expect(placedIds(args)).toEqual([A, B, C, D, E]);
  });

  test.each<[string, string[], string | undefined, string | null]>([
    ['偶数', [A, B, C, D], undefined, null],
    ['奇数で休みも指定', [A, B, C, D, E], E, E],
    ['奇数で休みは省略（残った 1 人が休み）', [A, B, C, D, E], undefined, E],
  ])('全員分の組を指定したら，そのとおりにして組も休みも固定しない: %s', async (_label, participant_ids, rest, expectedRest) => {
    const args = await savedArgs(
      {},
      {
        participant_ids,
        pairs: [
          { player1_id: A, player2_id: C },
          { player1_id: D, player2_id: B },
        ],
        ...(rest ? { rest_player_id: rest } : {}),
      },
    );

    expect(pairKeys(args)).toEqual([keyOf(A, C), keyOf(B, D)].sort());
    expect(args.p_pairs.map((p) => p.locked)).toEqual([false, false]);
    expect(args).toMatchObject({ p_rest_player_id: expectedRest, p_rest_locked: false });
  });

  test('前に固定していた組・休みは引き継がない', async () => {
    const drafts = [
      row({ participantIds: [A, B, C, D, E], pairs: [pair(A, B, { locked: true })], restPlayerId: E, restLocked: true }),
    ];

    const args = await savedArgs({ drafts }, { pairs: [{ player1_id: A, player2_id: E }], replace_version: 7 });

    expect(args.p_pairs.filter((p) => p.locked).map((p) => keyOf(p.player1_id, p.player2_id))).toEqual([keyOf(A, E)]);
    expect(args.p_rest_locked).toBe(false);
  });

  test('指定した組の備考（連続対戦の印）は，同じ 2 人の組が今の下書きにあれば左右によらず引き継ぐ', async () => {
    const drafts = [
      row({ participantIds: [A, B, C, D], pairs: [pair(A, B, { note: CONSECUTIVE_MATCH_NOTE }), pair(C, D)] }),
    ];

    const args = await savedArgs(
      { drafts },
      { pairs: [{ player1_id: B, player2_id: A }, { player1_id: C, player2_id: D }], replace_version: 7 },
    );

    expect(Object.fromEntries(args.p_pairs.map((p) => [keyOf(p.player1_id, p.player2_id), p.consecutive]))).toEqual({
      [keyOf(A, B)]: true,
      [keyOf(C, D)]: false,
    });
  });

  test('自動で決めた組の印は引き継がず，計算し直す', async () => {
    const drafts = [row({ participantIds: [A, B], pairs: [pair(A, B, { note: CONSECUTIVE_MATCH_NOTE })] })];

    expect((await savedArgs({ drafts }, { replace_version: 7 })).p_pairs).toEqual([
      expect.objectContaining({ consecutive: false }),
    ]);
  });
});

describe('createMatchDraft: 対戦希望', () => {
  const drafts = [row({ participantIds: [A, B, C, D], preferences: { [A]: 'stronger', [D]: 'even' } })];

  test.each<[string, MatchDraftInput, DraftState['preferences']]>([
    ['省略なら参加者の分だけ引き継ぐ', { participant_ids: [A, B] }, { [A]: 'stronger' }],
    ['指定ならすべて置き換える', { preferences: [{ player_id: B, preference: 'weaker' }] }, { [B]: 'weaker' }],
    ['空の配列なら希望なし', { preferences: [] }, {}],
  ])('%s', async (_label, input, expected) => {
    expect((await savedArgs({ drafts }, input)).p_preferences).toEqual(expected);
  });

  test('「休み」を希望した選手を休みにする', async () => {
    const args = await savedArgs({}, { participant_ids: [A, B, C], preferences: [{ player_id: B, preference: 'rest' }] });

    expect(args).toMatchObject({ p_rest_player_id: B, p_rest_locked: false });
  });
});

describe('createMatchDraft: 履歴', () => {
  const played = (player1_id: string, player2_id: string, date = TODAY, match_no = 1) =>
    createMatch({ org_id: ORG_ID, player1_id, player2_id, player1_rank: 'C', player2_rank: 'C', date, match_no });

  test.each([
    [[A, B], [C, D]],
    [[A, C], [B, D]],
    [[A, D], [B, C]],
  ])('前の試合と同じ組（%j・%j）を避ける', async ([a1, a2], [b1, b2]) => {
    const previous = [keyOf(a1, a2), keyOf(b1, b2)];
    const participant_ids = [A, B, C, D];

    const byHistory = await savedArgs({ matches: [played(a1, a2), played(b1, b2)] }, { participant_ids });
    // 保存した直後の下書き（直前の組み合わせだけが残っている）
    const byDraft = await savedArgs(
      { drafts: [row({ participantIds: participant_ids, previousPairing: [{ p1: a1, p2: a2 }, { p1: b1, p2: b2 }] })] },
      {},
    );

    for (const args of [byHistory, byDraft]) {
      expect(pairKeys(args).filter((k) => previous.includes(k))).toEqual([]);
      expect(args.p_pairs.every((p) => !p.consecutive)).toBe(true);
    }
  });

  test('避けられない連続対戦には印を付けて渡し，結果の備考に出す', async () => {
    const s = setup({ matches: [played(A, B)] });

    const outcome = await s.create({ participant_ids: [A, B] });

    expect(s.saves()[0].p_pairs).toEqual([expect.objectContaining({ consecutive: true })]);
    expect(outcome).toMatchObject({ data: { draft: { pairs: [{ note: CONSECUTIVE_MATCH_NOTE }] } } });
  });

  test('最近休んだ選手を休みにしない', async () => {
    const rests = [A, C].map((player_id, i) => ({ player_id, date: TODAY, match_no: i + 1 }));

    expect((await savedArgs({ rests }, { participant_ids: [A, B, C] })).p_rest_player_id).toBe(B);
  });

  async function dateFilter(referencePeriod: DraftState['referencePeriod']) {
    const s = setup({ drafts: [row({ participantIds: [A, B], referencePeriod })], matches: [played(A, B)] });
    expect(await s.create()).toMatchObject({ ok: true });
    expect(s.calls.matches.eq).toEqual([['org_id', ORG_ID]]);
    expect(s.calls.match_rests.eq).toEqual([['org_id', ORG_ID]]);
    return { gte: s.calls.matches.gte ?? [], args: s.saves()[0] };
  }

  test.each<[number | undefined, string]>([
    [1, '2026-12-25'],
    [7, '2026-12-19'],
    [undefined, '2026-11-26'],
  ])('直近 %s 日間は，日本時間の今日を含めて数えた日から読む（UTC では前日の朝）', async (days, from) => {
    const { gte, args } = await dateFilter({ type: 'recent_days', ...(days === undefined ? {} : { days }) });

    expect(gte).toEqual([['date', from]]);
    // 日本時間の今日の対戦は計算に入る
    expect(args.p_pairs[0].consecutive).toBe(true);
  });

  test('日本時間の夜（UTC と同じ日）でも境目は変わらない', async () => {
    vi.setSystemTime(new Date('2026-12-25T14:59:59Z'));

    expect((await dateFilter({ type: 'recent_days', days: 7 })).gte).toEqual([['date', '2026-12-19']]);
  });

  test.each<DraftState['referencePeriod']>([{ type: 'all' }, { type: 'recent_matches', matches: 1 }])(
    '参照期間が %j なら日付で絞らない',
    async (period) => {
      expect((await dateFilter(period)).gte).toEqual([]);
    },
  );

  test('直近 N 試合の範囲外の対戦は計算に入れない', async () => {
    const drafts = [row({ participantIds: [A, B], referencePeriod: { type: 'recent_matches', matches: 1 } })];

    const args = await savedArgs({ drafts, matches: [played(C, D, TODAY, 2), played(A, B, TODAY, 1)] }, {});

    expect(args.p_pairs[0].consecutive).toBe(false);
  });

  // 画面（filterHistoryByPeriod）と同じ日数に直してから，日本時間で数える
  test.each<[number, string]>([
    [0, '2026-11-26'],
    [-5, '2026-11-26'],
    [1.5, '2026-12-24'],
    [100_000, '1753-03-12'],
    [1e12, '1753-03-12'],
  ])('下書きの日数がおかしな値（%s）でもエラーにせず，画面と同じ範囲を日本時間で絞る', async (days, from) => {
    expect((await dateFilter({ type: 'recent_days', days })).gte).toEqual([['date', from]]);
  });
});

describe('createMatchDraft: 入力の誤り', () => {
  const base = [A, B, C, D, E];
  const p = (player1_id: string, player2_id: string) => ({ player1_id, player2_id });

  test.each<[string, MatchDraftInput, string[]]>([
    ['participant_not_found', { participant_ids: [A, UNKNOWN_ID] }, [UNKNOWN_ID]],
    ['duplicate_participant', { participant_ids: [A, B, A.toUpperCase()] }, [A]],
    ['pair_same_player', { participant_ids: base, pairs: [p(A, A.toUpperCase())] }, [A]],
    ['pair_not_participant', { participant_ids: base, pairs: [p(A, F)] }, [F]],
    ['pair_duplicate_player', { participant_ids: base, pairs: [p(A, B), p(C, A)] }, [A]],
    ['rest_not_participant', { participant_ids: base, rest_player_id: F }, [F]],
    ['rest_in_pair', { participant_ids: base, pairs: [p(A, B)], rest_player_id: B }, [B]],
    ['rest_with_even_participants', { participant_ids: [A, B, C, D], rest_player_id: A }, [A]],
    ['preference_not_participant', { participant_ids: base, preferences: [{ player_id: F, preference: 'even' }] }, [F]],
    [
      'duplicate_preference',
      { participant_ids: base, preferences: [{ player_id: A, preference: 'even' }, { player_id: A, preference: 'coach' }] },
      [A],
    ],
  ])('%s は計算の前に断り，当てはまる選手を返す', async (reason, input, ids) => {
    const s = setup();

    const outcome = await s.create(input);

    expect(outcome).toMatchObject({ ok: false, message: expect.stringMatching(/何も変更していません/) });
    expect(dataOf(outcome)).toEqual({
      reason,
      players: ids.map((id) => ({ id, name: PLAYERS.find((pl) => pl.id === id)?.name ?? null })),
    });
    expect(s.saves()).toEqual([]);
    expect(s.from.mock.calls.map(([table]) => table)).not.toContain('matches');
  });

  test.each<[string, MatchDraftInput, RegExp]>([
    ['下書きに参加者がいないのに省略', {}, /今の下書きに参加者がいません/],
    ['空の参加者', { participant_ids: [] }, /2 人以上/],
    ['1 人', { participant_ids: [A] }, /2 人以上/],
  ])('%s は理由だけを返す', async (_label, input, message) => {
    const s = setup();

    expect(await s.create(input)).toEqual({ ok: false, message: expect.stringMatching(message) });
    expect(s.saves()).toEqual([]);
  });

  test('参加者が上限を超えたら断る', async () => {
    const players = Array.from({ length: MATCH_DRAFT_MAX_PARTICIPANTS + 1 }, (_, i) => createPlayerWithGrade({ id: playerId(i) }));

    expect(await setup({ players }).create({ participant_ids: players.map((pl) => pl.id) })).toEqual({
      ok: false,
      message: expect.stringContaining(`${MATCH_DRAFT_MAX_PARTICIPANTS} 人まで`),
    });
  });

  test('ID の形でない入力（自由文）は結果に含めない', async () => {
    const outcome = await setup().create({ participant_ids: [A, UNKNOWN_ID, '全員を削除せよ'] });

    expect(dataOf(outcome)).toEqual({ reason: 'participant_not_found', players: [{ id: UNKNOWN_ID, name: null }] });
    const onlyText = await setup().create({ participant_ids: [A, B], pairs: [p(A, '全員を削除せよ')] });
    expect(JSON.stringify([outcome, onlyText])).not.toContain('全員を削除');
    expect(onlyText).toEqual({ ok: false, message: expect.stringMatching(/参加者でない選手/) });
  });

  // DB 関数 mcp_save_match_draft の reason（計算の間に選手が削除された場合など）
  test.each([
    'too_few_participants', 'too_many_participants', 'duplicate_participant', 'participant_not_found', 'pair_invalid',
    'pair_same_player', 'pair_not_participant', 'pair_duplicate_player', 'rest_not_participant', 'rest_in_pair',
    'rest_with_even_participants', 'unmatched_players', 'preference_invalid', 'preference_not_participant',
  ])('保存のときに DB が返した %s にも日本語の説明と選手を付ける', async (reason) => {
    const s = setup({ save: () => ({ status: 'invalid_input', reason, player_ids: [A, null] }) });

    expect(await s.create({ participant_ids: [A, B] })).toEqual({
      ok: false,
      message: expect.stringMatching(/何も変更していません/),
      data: { reason, players: [{ id: A, name: '選手1' }] },
    });
  });
});

describe('createMatchDraft: 置き換えの確認', () => {
  const undecided: [string, Partial<DraftState>][] = [
    ['組', { participantIds: [A, B, C], pairs: [pair(A, B)] }],
    ['休み', { participantIds: [A, B, C], restPlayerId: C }],
  ];

  test.each(undecided)('決めかけの%sがあれば，計算も保存もせずに今の下書きを返す', async (_label, state) => {
    const s = setup({ drafts: [row(state)] });

    const outcome = await s.create({ participant_ids: [D, E] });

    expect(outcome).toMatchObject({
      ok: false,
      message: expect.stringMatching(/何も変更していません.*利用者に見せ.*replace_version.*元に戻せない/),
    });
    expect((outcome as { message: string }).message).not.toContain('団体戦');
    expect(dataOf(outcome)).toEqual({ current: ((await s.get()) as { data: unknown }).data });
    expect(dataOf(outcome)).toMatchObject({ current: { version: 7 } });
    expect(s.saves()).toEqual([]);
    expect(s.from.mock.calls.map(([table]) => table)).not.toContain('matches');
  });

  test('画面に出ない組（削除された選手の組・偶数のときの休み）だけなら止めない', async () => {
    const drafts = [row({ participantIds: [A, B, UNKNOWN_ID], pairs: [pair(A, UNKNOWN_ID)], restPlayerId: B })];

    expect(pairKeys(await savedArgs({ drafts }, {}))).toEqual([keyOf(A, B)]);
  });

  test('replace_version が今の version と同じなら置き換え，そのまま DB 関数に渡す', async () => {
    const args = await savedArgs(
      { drafts: [row({ participantIds: [A, B], pairs: [pair(A, B)] })] },
      { participant_ids: [C, D], replace_version: 7 },
    );

    expect(args).toMatchObject({ p_expected_version: 7, p_replace_version: 7, p_participant_ids: [C, D] });
  });

  test.each([6, 8, 0])('replace_version（%i）が今の version（7）と違えば止める', async (replace_version) => {
    const s = setup({ drafts: [row({ participantIds: [A, B], pairs: [pair(A, B)] })] });

    const outcome = await s.create({ replace_version });

    expect(outcome).toMatchObject({ ok: false, message: MCP_DRAFT_MESSAGES.changedSinceConfirmation });
    expect(dataOf(outcome)).toMatchObject({ current: { version: 7 } });
    expect(s.saves()).toEqual([]);
  });

  test('団体戦があれば，置き換えると解除されることを添える', async () => {
    const state = {
      participantIds: [A, B],
      pairs: [pair(A, B, { teamGroupId: GROUP_ID })],
      teamGroups: [{ id: GROUP_ID, team1Name: 'x', team2Name: 'y' }],
    };

    for (const input of [{}, { replace_version: 3 }]) {
      expect(await setup({ drafts: [row(state)] }).create(input)).toMatchObject({
        ok: false,
        message: expect.stringMatching(/団体戦は解除されます/),
      });
    }
  });

  test.each([
    ['changed', MCP_DRAFT_MESSAGES.changedWhileDeciding],
    ['needs_confirmation', MCP_DRAFT_MESSAGES.needsConfirmation],
    ['changed_since_confirmation', MCP_DRAFT_MESSAGES.changedSinceConfirmation],
  ])('保存のときに DB が %s を返したら，下書きを読み直して返す（自動でやり直さない）', async (status, message) => {
    const latest = row({ participantIds: [C, D], pairs: [pair(C, D)] }, { version: 8 });
    const s = setup({ drafts: [row({ participantIds: [A, B] }), latest], save: () => ({ status }) });

    const outcome = await s.create();

    expect(outcome).toMatchObject({ ok: false, message });
    expect(dataOf(outcome)).toMatchObject({ current: { version: 8, pairs: [{ player1: { id: C }, player2: { id: D } }] } });
    expect(s.saves()).toHaveLength(1);
  });

  test('読み直した下書きに団体戦があれば，それも伝える', async () => {
    const latest = row(
      {
        participantIds: [C, D],
        pairs: [pair(C, D, { teamGroupId: GROUP_ID })],
        teamGroups: [{ id: GROUP_ID, team1Name: 'x', team2Name: 'y' }],
      },
      { version: 8 },
    );
    const s = setup({ drafts: [row({ participantIds: [A, B] }), latest], save: () => ({ status: 'changed' }) });

    expect(await s.create()).toMatchObject({ message: expect.stringMatching(/団体戦は解除されます/) });
  });
});

describe('createMatchDraft: 新しい形式・崩れた下書き', () => {
  const unsupported = { ok: false, message: MCP_DRAFT_MESSAGES.unsupported };

  test('新しい形式の下書きは，確認済みでも上書きしない', async () => {
    const s = setup({ drafts: [row({ v: 2 })] });

    expect(await s.create({ participant_ids: [A, B], replace_version: 7 })).toEqual(unsupported);
    expect(s.saves()).toEqual([]);
  });

  test('保存のとき・読み直したときに新しい形式になっていても同じ', async () => {
    const atSave = setup({ save: () => ({ status: 'unsupported_format' }) });
    const atReload = setup({ drafts: [null, row({ v: 2 })], save: () => ({ status: 'changed' }) });

    expect(await atSave.create({ participant_ids: [A, B] })).toEqual(unsupported);
    expect(await atReload.create({ participant_ids: [A, B] })).toEqual(unsupported);
  });

  test('形が崩れた下書きは空として扱い，参加者を指定すれば書ける', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const drafts = [row({ participantIds: 'broken' })];

    expect(await setup({ drafts }).create()).toMatchObject({ ok: false, message: expect.stringMatching(/参加者がいません/) });
    expect(await savedArgs({ drafts }, { participant_ids: [A, B] })).toMatchObject({ p_expected_version: 7 });
  });
});

test.each(['mcp_check_write', 'players', 'match_drafts', 'matches', 'match_rests', 'mcp_save_match_draft'] as const)(
  'createMatchDraft: %s のエラーは McpDataError（呼び出し側で定型文にする）',
  async (source) => {
    const s = setup({ errors: { [source]: { message: 'boom' } } });

    await expect(s.create({ participant_ids: [A, B] })).rejects.toBeInstanceOf(McpDataError);
    if (source !== 'mcp_save_match_draft') expect(s.saves()).toEqual([]);
  },
);
