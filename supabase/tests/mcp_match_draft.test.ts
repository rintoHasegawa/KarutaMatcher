// @vitest-environment node
/**
 * AI 連携（MCP）からの対戦の組み合わせの下書き（mcp_check_write・mcp_save_match_draft）の統合テスト
 * （ローカル Supabase の実 DB・Auth を叩く）。
 *
 * 対象: supabase/migrations/20261224062740_mcp_match_draft.sql
 * 仕様: docs/05_TECH/TECH_01_MCPサーバー設計.md「組み合わせの下書き」
 *   - 認可・入力・決めかけか・version をすべて関数の中で確かめ，書けないときは何も変えない
 *   - 保存した state は必ず parseDraft を通る．決めかけの判定は normalizeDraft の結果と同じ
 *   - 前の日の下書きの扱い（3 時間以内なら続き）・先の日付を戻さないことは画面と同じ
 *   - 画面の保存・確定（save_match_draft・commit_match_draft）と重なっても，後から来たほうは書かない
 * SQL と TypeScript の両方に持つ定数のずれも検出する。
 *
 * 日付の境界は，関数の now() を固定の時刻に置き換えたものを，取り消すトランザクションの中で動かして確かめる。
 * psql による検証は docker が使えないときだけスキップする。
 */
import { spawn } from 'node:child_process';

import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  CONSECUTIVE_MATCH_NOTE,
  MATCH_PREFERENCE_LABELS,
  MIN_PARTICIPANTS,
  REFERENCE_PERIOD_TYPES,
} from '@/constants/match';
import {
  MATCH_DRAFT_CARRY_OVER_MS,
  MATCH_DRAFT_FORMAT_VERSION,
  MATCH_DRAFT_MAX_PAIRS,
  MATCH_DRAFT_MAX_PARTICIPANTS,
} from '@/constants/match-draft';
import {
  type DraftState,
  emptyDraft,
  normalizeDraft,
  parseDraft,
} from '@/features/match-decision/utils/draft-state';

import {
  addMember,
  admin,
  anonClient,
  countLogs,
  createOrg,
  psql,
  psqlAvailable,
  serviceClient,
  userClient,
  type TestUser,
} from './audit-test-helpers';
import {
  Fixtures,
  SETUP_TIMEOUT_MS,
  insertPlayer,
  oauthClient,
  revokeGrant,
} from './mcp-write-test-helpers';
import { type OAuthTokens, decodeClaims } from './oauth-test-helpers';

const DB_CONTAINER = process.env.SUPABASE_TEST_DB_CONTAINER ?? 'supabase_db_KarutaMatcher';
const SAVE_SIGNATURE =
  'public.mcp_save_match_draft(uuid,bigint,uuid[],jsonb,uuid,boolean,jsonb,bigint)';
const DAY_MS = 24 * 60 * 60 * 1000;

interface SaveResponse {
  status: string;
  reason?: string;
  player_ids?: (string | null)[];
  version?: number;
  date?: string;
  state?: DraftState;
  updated_at?: string;
}

type Args = Record<string, unknown>;

const fx = new Fixtures();
let orgId = '';
let foreignOrgId = ''; // editor が所属していない会
let editor: TestUser;
let tokens: OAuthTokens; // editor の連携．書き込みを許可済み
let ai: SupabaseClient;
const p: string[] = []; // 会の選手 6 人（最後の 1 人は非アクティブ）
let deleted = ''; // 削除された選手
let foreign = ''; // 別の会の選手

beforeAll(async () => {
  orgId = await createOrg('mcp-draft');
  foreignOrgId = await createOrg('mcp-draft-foreign');
  fx.orgIds.push(orgId, foreignOrgId);
  editor = await fx.user('draft');
  await addMember(editor.id, orgId, 'editor');
  for (let i = 0; i < 6; i++) {
    p.push(await insertPlayer(orgId, { name: `下書き${i}`, is_active: i < 5 }));
  }
  deleted = await insertPlayer(orgId, { name: '削除済み', deleted_at: new Date().toISOString() });
  foreign = await insertPlayer(foreignOrgId, { name: '別の会' });
  tokens = await fx.connectWritable(editor);
  ai = oauthClient(tokens.accessToken);
}, SETUP_TIMEOUT_MS);

afterAll(() => fx.cleanup(), SETUP_TIMEOUT_MS);

/** 各テストは，下書きの行が無い状態から始める */
beforeEach(async () => {
  const { error } = await admin.from('match_drafts').delete().in('org_id', [orgId, foreignOrgId]);
  expect(error).toBeNull();
});

const pair = (a: string, b: string, extra: Args = {}) => ({
  player1_id: a,
  player2_id: b,
  ...extra,
});
const draftPair = (a: string, b: string, extra: Args = {}) => ({
  p1: a,
  p2: b,
  note: '',
  locked: false,
  ...extra,
});

/** 4 人・2 組の，そのまま通る引数 */
function validArgs(overrides: Args = {}): Args {
  return {
    p_org_id: orgId,
    p_expected_version: 0,
    p_participant_ids: p.slice(0, 4),
    p_pairs: [pair(p[0], p[1]), pair(p[2], p[3])],
    ...overrides,
  };
}

async function save(overrides: Args = {}, client = ai): Promise<SaveResponse> {
  const { data, error } = await client.rpc('mcp_save_match_draft', validArgs(overrides));
  expect(error).toBeNull();
  return data as SaveResponse;
}

async function draftRow(id = orgId) {
  const { data, error } = await admin
    .from('match_drafts')
    .select('*')
    .eq('org_id', id)
    .maybeSingle();
  expect(error).toBeNull();
  return data;
}

/** 日本時間の日付（YYYY-MM-DD） */
function tokyoDate(offsetDays = 0): string {
  return new Date(Date.now() + 9 * 60 * 60 * 1000 + offsetDays * DAY_MS).toISOString().slice(0, 10);
}

/** 下書きの行を直接作る（version 5・今日・今） */
async function seed(state: Args, row: Args = {}): Promise<void> {
  const { error } = await admin.from('match_drafts').insert({
    org_id: orgId,
    version: 5,
    date: tokyoDate(),
    state: { ...emptyDraft(), ...state },
    ...row,
  });
  expect(error).toBeNull();
}

/** 決めかけの組が 1 つある下書きの中身 */
const inProgress = () => ({
  participantIds: p.slice(0, 4),
  pairs: [draftPair(p[0], p[2])],
});

/** 期待どおりの理由で断られ，下書きの行が（無いことも含めて）まったく変わらないこと */
async function expectRejected(overrides: Args, expected: SaveResponse, client = ai) {
  const before = await draftRow();
  expect(await save(overrides, client)).toEqual(expected);
  expect(await draftRow()).toEqual(before);
}

/** 画面が読める形であること（余計な項目も無い） */
function expectParsable(state: unknown) {
  expect(parseDraft(state)).toEqual({ ok: true, draft: state });
}

/** psql の中で，その連携のトークンのリクエストとして実行するための前置き */
function asRequest(accessToken: string): string {
  return `
    SELECT set_config('request.jwt.claims', $c$${JSON.stringify(decodeClaims(accessToken))}$c$, true);
    SET LOCAL ROLE authenticated;`;
}

/** mcp_save_match_draft を呼ぶ SQL（既定は 4 人・2 組） */
function saveSql(expectedVersion: number): string {
  return `SELECT 'result:' || public.mcp_save_match_draft('${orgId}', ${expectedVersion},
    '{${p.slice(0, 4).join(',')}}', '${JSON.stringify([pair(p[0], p[1]), pair(p[2], p[3])])}')::text;`;
}

function resultOf(out: string): SaveResponse {
  const line = out.split('\n').find((l) => l.startsWith('result:'));
  return JSON.parse(line!.slice('result:'.length));
}

// ------------------------------------------------------------
// 認可
// ------------------------------------------------------------

describe('認可（mcp_check_write・mcp_save_match_draft）', () => {
  /** どちらの関数も status だけを返し，その会の下書きを作らないこと */
  async function expectDenied(client: SupabaseClient, status: string, target = orgId) {
    const check = await client.rpc('mcp_check_write', { p_org_id: target });
    expect(check).toMatchObject({ error: null, data: { status } });
    expect(check.data).toEqual({ status });
    expect(await save({ p_org_id: target }, client)).toEqual({ status });
    // 入力が誤っていても，認可の理由だけを返す（会の選手がいるかを明かさない）
    expect(await save({ p_org_id: target, p_participant_ids: [] }, client)).toEqual({ status });
    expect(await draftRow()).toBeNull();
    expect(await draftRow(foreignOrgId)).toBeNull();
  }

  it('許可した連携の editor は ok．mcp_check_write は何も書かない', async () => {
    const { data, error } = await ai.rpc('mcp_check_write', { p_org_id: orgId });
    expect(error).toBeNull();
    expect(data).toEqual({ status: 'ok' });
    expect(await draftRow()).toBeNull();
  });

  it('通常のログイン・anon・service role は 42501', async () => {
    for (const client of [userClient(editor), anonClient(), serviceClient()]) {
      const check = await client.rpc('mcp_check_write', { p_org_id: orgId });
      expect(check.error?.code).toBe('42501');
      const saved = await client.rpc('mcp_save_match_draft', validArgs());
      expect(saved.error?.code).toBe('42501');
    }
    expect(await draftRow()).toBeNull();
  });

  it('許可していない連携は，所属外の会でも write_not_allowed', async () => {
    const client = oauthClient((await fx.connect(editor)).accessToken);
    await expectDenied(client, 'write_not_allowed');
    await expectDenied(client, 'write_not_allowed', foreignOrgId);
  });

  it('解除した連携のトークンは session_revoked', async () => {
    const revoked = await fx.connectWritable(editor);
    await revokeGrant(editor, revoked.clientId);
    await expectDenied(oauthClient(revoked.accessToken), 'session_revoked');
  });

  it('所属していない会と存在しない会は，区別なく org_not_found', async () => {
    await expectDenied(ai, 'org_not_found', foreignOrgId);
    await expectDenied(ai, 'org_not_found', crypto.randomUUID());
  });

  it('viewer は role_forbidden．editor 以上は書ける', async () => {
    const member = await fx.user('draft-role');
    await addMember(member.id, orgId, 'viewer');
    const client = oauthClient((await fx.connectWritable(member)).accessToken);
    await expectDenied(client, 'role_forbidden');

    for (const [i, role] of ['editor', 'master', 'admin'].entries()) {
      const { error } = await admin
        .from('memberships')
        .update({ role })
        .eq('user_id', member.id)
        .eq('org_id', orgId);
      expect(error).toBeNull();
      expect((await client.rpc('mcp_check_write', { p_org_id: orgId })).data, role).toEqual({
        status: 'ok',
      });
      const replace = i === 0 ? null : i;
      expect(
        await save({ p_expected_version: i, p_replace_version: replace }, client),
        role,
      ).toMatchObject({ status: 'ok', version: i + 1 });
    }
    expect(await draftRow()).toMatchObject({ updated_by: member.id });
  });

  it('許可があっても，画面用の保存・確定と表への直接の書き込みはできない', async () => {
    await seed(inProgress());
    const before = await draftRow();
    const args = { p_org_id: orgId, p_expected_version: 5, p_date: tokyoDate() };
    const forbidden = { code: '42501', message: 'match_draft_forbidden' };
    expect(
      (await ai.rpc('save_match_draft', { ...args, p_state: emptyDraft() })).error,
    ).toMatchObject(forbidden);
    const commit = await ai.rpc('commit_match_draft', {
      ...args,
      p_pairs: [
        {
          ...pair(p[0], p[1]),
          player1_rank: 'A',
          player2_rank: 'A',
          note: '',
          team_match_id: null,
        },
      ],
      p_teams: [],
      p_rest_player_id: null,
      p_next_state: emptyDraft(),
    });
    expect(commit.error).toMatchObject(forbidden);
    const updated = await ai
      .from('match_drafts')
      .update({ state: {} })
      .eq('org_id', orgId)
      .select();
    expect(updated.data ?? []).toEqual([]);
    expect((await ai.from('match_drafts').delete().eq('org_id', orgId)).error?.code).toBe('42501');
    expect(await draftRow()).toEqual(before);

    await admin.from('match_drafts').delete().eq('org_id', orgId);
    const inserted = await ai
      .from('match_drafts')
      .insert({ org_id: orgId, version: 1, date: tokyoDate(), state: {} });
    expect(inserted.error?.code).toBe('42501');
    expect(await draftRow()).toBeNull();
  });
});

// ------------------------------------------------------------
// 書き込み
// ------------------------------------------------------------

describe('保存される内容', () => {
  it('最初の下書きを version 1・今日の日付で作る．省略した項目は既定値になる', async () => {
    const result = await save();
    const state = {
      ...emptyDraft(),
      participantIds: p.slice(0, 4),
      pairs: [draftPair(p[0], p[1]), draftPair(p[2], p[3])],
      previousPairing: [
        { p1: p[0], p2: p[1] },
        { p1: p[2], p2: p[3] },
      ],
    };
    expect(result).toEqual({
      status: 'ok',
      version: 1,
      date: tokyoDate(),
      state,
      updated_at: expect.any(String),
    });
    expectParsable(result.state);

    const row = await draftRow();
    expect(row).toMatchObject({ version: 1, date: tokyoDate(), state, updated_by: editor.id });
    expect(Date.parse(row!.updated_at)).toBe(Date.parse(result.updated_at!));
    expect(Math.abs(Date.now() - Date.parse(row!.updated_at))).toBeLessThan(60_000);
  });

  it('固定・連続対戦の印・休み・希望が入り，previousPairing に固定の組は入れない．非アクティブの選手も入れられる', async () => {
    const result = await save({
      p_participant_ids: [p[5], p[4], p[2], p[0], p[1]],
      p_pairs: [
        pair(p[5], p[0], { locked: true, consecutive: true }),
        pair(p[1], p[2], { locked: false, consecutive: true }),
      ],
      p_rest_player_id: p[4],
      p_rest_locked: true,
      p_preferences: { [p[4]]: 'rest', [p[1]]: 'stronger' },
    });
    expect(result.state).toEqual({
      ...emptyDraft(),
      participantIds: [p[5], p[4], p[2], p[0], p[1]],
      pairs: [
        draftPair(p[5], p[0], { locked: true, note: CONSECUTIVE_MATCH_NOTE }),
        draftPair(p[1], p[2], { note: CONSECUTIVE_MATCH_NOTE }),
      ],
      restPlayerId: p[4],
      restLocked: true,
      preferences: { [p[4]]: 'rest', [p[1]]: 'stronger' },
      previousPairing: [{ p1: p[1], p2: p[2] }],
    });
    expectParsable(result.state);
  });

  it('すべての組が固定なら previousPairing は無し．休みが無ければ休みの固定も付けない', async () => {
    const { state } = await save({
      p_pairs: [pair(p[0], p[1], { locked: true }), pair(p[2], p[3], { locked: true })],
      p_rest_locked: true,
    });
    expect(state).toMatchObject({ previousPairing: null, restPlayerId: null, restLocked: false });
    expectParsable(state);
  });

  it.each<[string, () => Args]>([
    [
      '入れ子の配列の参加者',
      () => ({
        p_participant_ids: [
          [p[0], p[1]],
          [p[2], p[3]],
        ],
      }),
    ],
    [
      '大文字の UUID',
      () => ({
        p_participant_ids: p.slice(0, 4).map((id) => id.toUpperCase()),
        p_pairs: [pair(p[0].toUpperCase(), p[1]), pair(p[2], p[3].toUpperCase())],
        p_preferences: { [p[0].toUpperCase()]: 'even' },
      }),
    ],
    [
      'null の任意項目',
      () => ({ p_preferences: null, p_rest_locked: null, p_rest_player_id: null }),
    ],
    [
      '組の余計な項目',
      () => ({
        p_pairs: [pair(p[0], p[1], { note: 'x'.repeat(500), teamGroupId: 'x' }), pair(p[2], p[3])],
      }),
    ],
  ])('%sでも，parseDraft を通る決まった形で入る', async (_label, overrides) => {
    const { status, state } = await save(overrides());
    expect(status).toBe('ok');
    expectParsable(state);
    expect(state!.participantIds).toEqual(p.slice(0, 4));
    expect(state!.pairs).toEqual([draftPair(p[0], p[1]), draftPair(p[2], p[3])]);
    expect(Object.keys(state!.preferences).every((id) => id === p[0])).toBe(true);
  });

  it('すべての希望の値と，定数の上限の人数（500 人）を受け付ける', async () => {
    const { data, error } = await admin
      .from('players')
      .insert(
        Array.from({ length: MATCH_DRAFT_MAX_PARTICIPANTS }, (_, i) => ({
          org_id: orgId,
          name: `多数${i}`,
        })),
      )
      .select('id');
    expect(error).toBeNull();
    const ids = data!.map((row) => row.id as string);
    const values = Object.keys(MATCH_PREFERENCE_LABELS);
    const { status, state } = await save({
      p_participant_ids: ids,
      p_pairs: Array.from({ length: MATCH_DRAFT_MAX_PAIRS }, (_, i) =>
        pair(ids[2 * i], ids[2 * i + 1], { consecutive: true }),
      ),
      p_preferences: Object.fromEntries(ids.map((id, i) => [id, values[i % values.length]])),
    });
    expect(status).toBe('ok');
    expectParsable(state);
    expect(state!.pairs).toHaveLength(MATCH_DRAFT_MAX_PAIRS);
    expect(new Set(Object.values(state!.preferences))).toEqual(new Set(values));
  }, 20_000);

  it('出欠の時間帯と参照期間は引き継ぎ，団体戦・前の固定・前の希望・前の休みは残さない', async () => {
    const attendanceChoiceId = crypto.randomUUID();
    const group = { id: crypto.randomUUID(), team1Name: '東京', team2Name: '大阪' };
    const referencePeriod = { type: 'recent_days', days: 14, matches: 7 };
    await seed({
      participantIds: p.slice(0, 5),
      attendanceChoiceId,
      pairs: [draftPair(p[0], p[1], { locked: true, teamGroupId: group.id, note: '備考' })],
      restPlayerId: p[4],
      restLocked: true,
      preferences: { [p[0]]: 'coach' },
      teamGroups: [group],
      referencePeriod,
    });
    const result = await save({ p_expected_version: 5, p_replace_version: 5 });
    expect(result).toMatchObject({ status: 'ok', version: 6 });
    expect(result.state).toEqual({
      ...emptyDraft(),
      participantIds: p.slice(0, 4),
      attendanceChoiceId,
      pairs: [draftPair(p[0], p[1]), draftPair(p[2], p[3])],
      referencePeriod,
      previousPairing: [
        { p1: p[0], p2: p[1] },
        { p1: p[2], p2: p[3] },
      ],
    });
    expectParsable(result.state);
  });

  it.each<[string, unknown, unknown]>([
    ['type だけ', { type: 'recent_matches' }, { type: 'recent_matches' }],
    [
      '余計な項目',
      { type: 'recent_days', days: 30, extra: { a: 1 } },
      { type: 'recent_days', days: 30 },
    ],
    ['知らない type', { type: 'forever' }, { type: 'all' }],
    ['type が文字列でない', { type: ['all'] }, { type: 'all' }],
    ['days が文字列', { type: 'recent_days', days: '30' }, { type: 'all' }],
    ['matches が null', { type: 'recent_matches', matches: null }, { type: 'all' }],
    ['文字列', 'all', { type: 'all' }],
    ['配列', ['type', 'days'], { type: 'all' }],
    ['null', null, { type: 'all' }],
  ])('前の参照期間が %s でも parseDraft を通る形になる', async (_label, before, after) => {
    await seed({ participantIds: p.slice(0, 2), referencePeriod: before });
    const { status, state } = await save({ p_expected_version: 5 });
    expect(status).toBe('ok');
    expect(state!.referencePeriod).toEqual(after);
    expectParsable(state);
  });

  it.skipIf(!psqlAvailable)(
    'JavaScript の数値で読めない大きさの参照期間も，読める形になる',
    async () => {
      await seed({ participantIds: p.slice(0, 2) });
      psql(`UPDATE public.match_drafts
      SET state = jsonb_set(state, '{referencePeriod}', '{"type":"recent_days","days":1e400}')
      WHERE org_id = '${orgId}';`);
      const { status, state } = await save({ p_expected_version: 5 });
      expect(status).toBe('ok');
      expect(state!.referencePeriod).toEqual({ type: 'all' });
    },
  );

  it.each<[string, Args]>([
    ['空のオブジェクト', {}],
    ['v が文字列', { v: '9' }],
    [
      'すべての項目の型が違う',
      {
        v: 1,
        participantIds: 'x',
        pairs: { p1: 1 },
        restPlayerId: [1],
        attendanceChoiceId: { a: 1 },
        referencePeriod: 3,
      },
    ],
    [
      '配列の中身の型が違う',
      {
        v: 1,
        participantIds: [1, null, ['a'], {}],
        pairs: [1, null, 'a', [], { p1: 1, p2: null }],
        attendanceChoiceId: 'not-uuid',
      },
    ],
  ])(
    '前の下書きの形が崩れていても（%s），エラーにせず正しい形で上書きする',
    async (_label, state) => {
      const { error } = await admin
        .from('match_drafts')
        .insert({ org_id: orgId, version: 5, date: tokyoDate(), state });
      expect(error).toBeNull();
      const result = await save({ p_expected_version: 5 });
      expect(result).toMatchObject({
        status: 'ok',
        version: 6,
        state: { attendanceChoiceId: null },
      });
      expectParsable(result.state);
    },
  );

  it('続けて置き換えると version が 1 ずつ進む', async () => {
    expect(await save()).toMatchObject({ status: 'ok', version: 1 });
    for (const version of [1, 2, 3]) {
      expect(await save({ p_expected_version: version, p_replace_version: version })).toMatchObject(
        { status: 'ok', version: version + 1 },
      );
    }
    expect(await draftRow()).toMatchObject({ version: 4 });
  });

  it('変更履歴には残らない', async () => {
    const before = await countLogs(orgId);
    await save();
    await save({ p_expected_version: 1, p_replace_version: 1 });
    expect(await draftRow()).toMatchObject({ version: 2 });
    expect(await countLogs(orgId)).toBe(before);
  });
});

// ------------------------------------------------------------
// 入力の検証
// ------------------------------------------------------------

describe('入力の検証（invalid_input）', () => {
  // [説明, 引数, reason, 当てはまる選手]
  const cases: [string, () => Args, string, () => (string | null)[]][] = [
    ['参加者が null', () => ({ p_participant_ids: null }), 'too_few_participants', () => []],
    [
      '参加者が 0 人',
      () => ({ p_participant_ids: [], p_pairs: [] }),
      'too_few_participants',
      () => [],
    ],
    [
      '参加者が 1 人',
      () => ({ p_participant_ids: [p[0]], p_pairs: [] }),
      'too_few_participants',
      () => [],
    ],
    [
      '参加者が 501 人',
      () => ({
        p_participant_ids: Array.from({ length: MATCH_DRAFT_MAX_PARTICIPANTS + 1 }, () =>
          crypto.randomUUID(),
        ),
      }),
      'too_many_participants',
      () => [],
    ],
    [
      '参加者の重複',
      () => ({ p_participant_ids: [...p.slice(0, 4), p[0]] }),
      'duplicate_participant',
      () => [p[0]],
    ],
    [
      '削除された選手',
      () => ({ p_participant_ids: [...p.slice(0, 4), deleted] }),
      'participant_not_found',
      () => [deleted],
    ],
    [
      '別の会の選手',
      () => ({ p_participant_ids: [...p.slice(0, 4), foreign] }),
      'participant_not_found',
      () => [foreign],
    ],
    [
      '参加者に null',
      () => ({ p_participant_ids: [...p.slice(0, 4), null] }),
      'participant_not_found',
      () => [null],
    ],
    ['組が null', () => ({ p_pairs: null }), 'pair_invalid', () => []],
    ['組が配列でない', () => ({ p_pairs: { a: 1 } }), 'pair_invalid', () => []],
    ['組の要素が文字列', () => ({ p_pairs: ['x'] }), 'pair_invalid', () => []],
    ['組の ID が UUID でない', () => ({ p_pairs: [pair(p[0], 'x')] }), 'pair_invalid', () => []],
    ['組の片方が無い', () => ({ p_pairs: [{ player1_id: p[0] }] }), 'pair_invalid', () => []],
    [
      'locked が真偽値でない',
      () => ({ p_pairs: [pair(p[0], p[1], { locked: 'true' })] }),
      'pair_invalid',
      () => [],
    ],
    [
      'consecutive が真偽値でない',
      () => ({ p_pairs: [pair(p[0], p[1], { consecutive: 1 })] }),
      'pair_invalid',
      () => [],
    ],
    [
      '組が 251 組',
      () => ({
        p_pairs: Array.from({ length: MATCH_DRAFT_MAX_PAIRS + 1 }, () => pair(p[0], p[1])),
      }),
      'pair_invalid',
      () => [],
    ],
    [
      '同じ選手どうしの組',
      () => ({ p_pairs: [pair(p[0], p[0].toUpperCase()), pair(p[2], p[3])] }),
      'pair_same_player',
      () => [p[0]],
    ],
    [
      '組に参加者でない選手',
      () => ({ p_pairs: [pair(p[0], p[1]), pair(p[2], p[4])] }),
      'pair_not_participant',
      () => [p[4]],
    ],
    [
      '2 つの組に同じ選手',
      () => ({ p_pairs: [pair(p[0], p[1]), pair(p[1], p[2])] }),
      'pair_duplicate_player',
      () => [p[1]],
    ],
    [
      '休みが参加者でない',
      () => ({ p_rest_player_id: p[4] }),
      'rest_not_participant',
      () => [p[4]],
    ],
    ['休みが組に入っている', () => ({ p_rest_player_id: p[0] }), 'rest_in_pair', () => [p[0]]],
    [
      '偶数なのに休みがいる',
      () => ({ p_pairs: [pair(p[0], p[1])], p_rest_player_id: p[2] }),
      'rest_with_even_participants',
      () => [p[2]],
    ],
    [
      '組も休みも無い参加者',
      () => ({ p_pairs: [pair(p[0], p[1])] }),
      'unmatched_players',
      () => [p[2], p[3]],
    ],
    [
      '奇数なのに休みがいない',
      () => ({ p_participant_ids: p.slice(0, 5) }),
      'unmatched_players',
      () => [p[4]],
    ],
    [
      '組が 1 つも無い（参加者だけを変える）',
      () => ({ p_pairs: [] }),
      'unmatched_players',
      () => p.slice(0, 4),
    ],
    [
      '希望がオブジェクトでない',
      () => ({ p_preferences: ['even'] }),
      'preference_invalid',
      () => [],
    ],
    [
      '知らない希望',
      () => ({ p_preferences: { [p[1]]: 'strongest' } }),
      'preference_invalid',
      () => [p[1]],
    ],
    [
      '希望が文字列でない',
      () => ({ p_preferences: { [p[1]]: null } }),
      'preference_invalid',
      () => [p[1]],
    ],
    [
      '参加者でない選手の希望',
      () => ({ p_preferences: { [p[4]]: 'even' } }),
      'preference_not_participant',
      () => [p[4]],
    ],
    [
      '希望のキーが UUID でない',
      () => ({ p_preferences: { x: 'even' } }),
      'preference_not_participant',
      () => [null],
    ],
  ];

  it('関数のコメントに書かれた reason を，すべて確かめている', () => {
    expect([...new Set(cases.map(([, , reason]) => reason))].sort()).toEqual([
      'duplicate_participant',
      'pair_duplicate_player',
      'pair_invalid',
      'pair_not_participant',
      'pair_same_player',
      'participant_not_found',
      'preference_invalid',
      'preference_not_participant',
      'rest_in_pair',
      'rest_not_participant',
      'rest_with_even_participants',
      'too_few_participants',
      'too_many_participants',
      'unmatched_players',
    ]);
  });

  it.each(cases)('%s', async (_label, overrides, reason, playerIds) => {
    const before = await draftRow();
    const result = await save(overrides());
    expect(result).toMatchObject({ status: 'invalid_input', reason });
    expect([...result.player_ids!].sort()).toEqual(playerIds().sort());
    expect(await draftRow()).toEqual(before);
  });

  it('置き換えの了承があっても，入力が誤っていれば今の下書きを変えない', async () => {
    await seed(inProgress());
    await expectRejected(
      { p_expected_version: 5, p_replace_version: 5, p_pairs: [pair(p[0], p[1])] },
      {
        status: 'invalid_input',
        reason: 'unmatched_players',
        player_ids: expect.any(Array) as never,
      },
    );
  });
});

// ------------------------------------------------------------
// 決めかけの下書き・version
// ------------------------------------------------------------

describe('決めかけの下書きの確認', () => {
  // [説明, state, 止めるか]
  const states: [string, () => Args, boolean][] = [
    ['組がある', inProgress, true],
    ['休みだけがある（奇数）', () => ({ participantIds: p.slice(0, 3), restPlayerId: p[0] }), true],
    [
      '休みだけがある（偶数．画面では外れる）',
      () => ({ participantIds: p.slice(0, 4), restPlayerId: p[0] }),
      false,
    ],
    [
      '参加者だけ',
      () => ({ participantIds: p.slice(0, 4), preferences: { [p[0]]: 'even' } }),
      false,
    ],
    ['空', () => ({}), false],
    [
      '組の片方が削除された選手',
      () => ({ participantIds: [p[0], deleted], pairs: [draftPair(p[0], deleted)] }),
      false,
    ],
    [
      '組の片方が参加者でない',
      () => ({ participantIds: [p[0], p[1]], pairs: [draftPair(p[0], p[2])] }),
      false,
    ],
    [
      '休みが削除された選手',
      () => ({ participantIds: [p[0], p[1], deleted], restPlayerId: deleted }),
      false,
    ],
    [
      '削除された選手を除くと奇数になる休み',
      () => ({ participantIds: [p[0], p[1], p[2], deleted], restPlayerId: p[0] }),
      true,
    ],
    [
      '削除された選手を除くと偶数になる休み',
      () => ({ participantIds: [p[0], p[1], deleted], restPlayerId: p[0] }),
      false,
    ],
    [
      '同じ選手どうしの組',
      () => ({ participantIds: [p[0], p[1]], pairs: [draftPair(p[0], p[0])] }),
      false,
    ],
    [
      '参加者の重複で偶数に見える休み',
      () => ({ participantIds: [p[0], p[1], p[2], p[2]], restPlayerId: p[0] }),
      true,
    ],
  ];

  it.each(states)('%s', async (_label, state, stops) => {
    await seed(state());
    // 画面に出る内容（normalizeDraft）での判定と同じこと
    const shown = normalizeDraft({ ...emptyDraft(), ...state() } as DraftState, new Set(p));
    expect(shown.pairs.length > 0 || shown.restPlayerId !== null).toBe(stops);

    if (stops) await expectRejected({ p_expected_version: 5 }, { status: 'needs_confirmation' });
    else expect(await save({ p_expected_version: 5 })).toMatchObject({ status: 'ok', version: 6 });
  });

  it.skipIf(!psqlAvailable)(
    '判定は，ばらばらに作った 500 通りの下書きで normalizeDraft の結果と一致する',
    () => {
      let s = 12345;
      const random = (n: number) => {
        s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
        return (s >>> 8) % n;
      };
      // 会の選手を多めにして，止める・止めないのどちらも十分に出るようにする
      const pool = [...p.slice(0, 4), ...p.slice(0, 4), deleted, foreign, crypto.randomUUID()];
      const pick = () => pool[random(pool.length)];
      const drafts = Array.from({ length: 500 }, () => ({
        ...emptyDraft(),
        participantIds: Array.from({ length: random(8) }, pick),
        pairs: Array.from({ length: random(3) }, () => draftPair(pick(), pick())),
        restPlayerId: random(3) === 0 ? null : pick(),
      })) as DraftState[];
      const expected = drafts.map((draft) => {
        const shown = normalizeDraft(draft, new Set(p));
        return shown.pairs.length > 0 || shown.restPlayerId !== null;
      });
      // どちらの結果も十分に含まれている
      expect(expected.filter(Boolean).length).toBeGreaterThan(50);
      expect(expected.filter((x) => !x).length).toBeGreaterThan(50);

      const actual = JSON.parse(
        psql(`SELECT jsonb_agg(public.mcp_match_draft_in_progress('${orgId}', e) ORDER BY n)
        FROM jsonb_array_elements('${JSON.stringify(drafts)}'::jsonb) WITH ORDINALITY AS x(e, n);`),
      );
      expect(actual).toEqual(expected);
    },
  );

  it('見せた version と今の version が同じときだけ置き換える．古い・先の値では書かない', async () => {
    await seed(inProgress());
    for (const version of [0, 4, 6]) {
      await expectRejected(
        { p_expected_version: 5, p_replace_version: version },
        { status: 'changed_since_confirmation' },
      );
    }
    expect(await save({ p_expected_version: 5, p_replace_version: 5 })).toMatchObject({
      status: 'ok',
      version: 6,
    });
    // 同じ了承をもう一度使っても，次の下書きは置き換わらない
    await expectRejected(
      { p_expected_version: 6, p_replace_version: 5 },
      { status: 'changed_since_confirmation' },
    );
  });

  it('決めかけでなくても，見せた version と違えば書かない．行が無いときも同じ', async () => {
    await expectRejected({ p_replace_version: 3 }, { status: 'changed_since_confirmation' });
    await seed({ participantIds: p.slice(0, 4) });
    await expectRejected(
      { p_expected_version: 5, p_replace_version: 4 },
      { status: 'changed_since_confirmation' },
    );
  });

  it('計算の前に読んだ version と違えば changed で，了承があっても書かない', async () => {
    await expectRejected({ p_expected_version: 1 }, { status: 'changed' });
    await expectRejected({ p_expected_version: null }, { status: 'changed' });
    await seed(inProgress());
    // 0 は「読んだときは行が無かったが，書く前に画面が最初の下書きを作った」とき
    for (const version of [0, 4, 6, null]) {
      await expectRejected({ p_expected_version: version }, { status: 'changed' });
      await expectRejected(
        { p_expected_version: version, p_replace_version: 5 },
        { status: 'changed' },
      );
    }
  });

  it('参加者だけの下書きでも，読んだ後に画面が作っていれば changed で書かない', async () => {
    await seed({ participantIds: p.slice(0, 2) }, { version: 1 });
    await expectRejected({ p_expected_version: 0 }, { status: 'changed' });
  });

  it('知らない新しい形式の下書きは，了承があっても・前の日のものでも上書きしない', async () => {
    await seed({ v: MATCH_DRAFT_FORMAT_VERSION + 1 });
    await expectRejected({ p_expected_version: 5 }, { status: 'unsupported_format' });
    await expectRejected(
      { p_expected_version: 5, p_replace_version: 5 },
      { status: 'unsupported_format' },
    );

    await admin
      .from('match_drafts')
      .update({ date: '2026-01-01', updated_at: '2026-01-01T00:00:00Z' })
      .eq('org_id', orgId);
    await expectRejected({ p_expected_version: 5 }, { status: 'unsupported_format' });
  });
});

// ------------------------------------------------------------
// 日付
// ------------------------------------------------------------

describe('日付', () => {
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  const carried = () => ({
    ...inProgress(),
    attendanceChoiceId: p[0],
    referencePeriod: { type: 'recent_days', days: 7 },
  });

  it('前の日の下書きは，3 時間以上前なら空として扱い，確認せずに今日の下書きにする', async () => {
    await seed(carried(), {
      date: tokyoDate(-1),
      updated_at: ago(MATCH_DRAFT_CARRY_OVER_MS + 60_000),
    });
    const result = await save({ p_expected_version: 5 });
    expect(result).toMatchObject({
      status: 'ok',
      version: 6,
      date: tokyoDate(),
      state: { attendanceChoiceId: null, referencePeriod: { type: 'all' } },
    });
    expect(result.state!.referencePeriod).toEqual({ type: 'all' });
  });

  it('前の日の下書きでも，3 時間以内なら続きとして確認し，置き換えると引き継いで今日の日付になる', async () => {
    await seed(carried(), {
      date: tokyoDate(-1),
      updated_at: ago(MATCH_DRAFT_CARRY_OVER_MS - 60_000),
    });
    await expectRejected({ p_expected_version: 5 }, { status: 'needs_confirmation' });
    expect(await save({ p_expected_version: 5, p_replace_version: 5 })).toMatchObject({
      status: 'ok',
      date: tokyoDate(),
      state: { attendanceChoiceId: p[0], referencePeriod: { type: 'recent_days', days: 7 } },
    });
  });

  it('今日の下書きは，最後の操作が 3 時間より前でも今の下書きとして扱う', async () => {
    await seed(carried(), { updated_at: ago(MATCH_DRAFT_CARRY_OVER_MS + 60_000) });
    await expectRejected({ p_expected_version: 5 }, { status: 'needs_confirmation' });
  });

  it('先の日付の下書きは今の下書きとして扱い，日付を戻さない', async () => {
    const date = tokyoDate(3);
    await seed(carried(), { date, updated_at: ago(2 * DAY_MS) });
    await expectRejected({ p_expected_version: 5 }, { status: 'needs_confirmation' });
    expect(await save({ p_expected_version: 5, p_replace_version: 5 })).toMatchObject({
      status: 'ok',
      date,
    });
    expect(await draftRow()).toMatchObject({ date, version: 6 });
  });

  describe.skipIf(!psqlAvailable)('時刻を固定した境界', () => {
    /** 関数の now() を固定の時刻に置き換えて呼ぶ（取り消すので何も残らない） */
    function saveAt(now: string, row: { date: string; updatedAt: string } | null): SaveResponse {
      const state = JSON.stringify({ ...emptyDraft(), ...inProgress() });
      const insert = row
        ? `INSERT INTO public.match_drafts (org_id, version, date, state, updated_at)
           VALUES ('${orgId}', 5, '${row.date}', '${state}', '${row.updatedAt}');`
        : '';
      return resultOf(
        psql(`
          BEGIN;
          DO $do$
          DECLARE v_source text := pg_get_functiondef('${SAVE_SIGNATURE}'::regprocedure);
          BEGIN
            IF v_source NOT LIKE '%now()%' OR v_source ~* 'current_date|current_timestamp|clock_timestamp' THEN
              RAISE EXCEPTION '時刻を固定できない';
            END IF;
            EXECUTE replace(v_source, 'now()', quote_literal('${now}') || '::timestamptz');
          END $do$;
          ${insert}
          ${asRequest(tokens.accessToken)}
          ${saveSql(row ? 5 : 0)}
          ROLLBACK;`),
      );
    }

    it.each([
      ['2026-07-01T14:59:59Z', '2026-07-01'],
      ['2026-07-01T15:00:00Z', '2026-07-02'],
      ['2026-07-01T23:59:59Z', '2026-07-02'],
    ])('%s の下書きは，日本時間の %s になる', (now, date) => {
      expect(saveAt(now, null)).toMatchObject({ status: 'ok', version: 1, date });
    });

    it('日付が変わる前（日本時間 23:59:59）は今日の下書き，変わった後は前の日の下書き', () => {
      const row = { date: '2026-07-01', updatedAt: '2026-07-01T01:00:00Z' };
      expect(saveAt('2026-07-01T14:59:59Z', row)).toEqual({ status: 'needs_confirmation' });
      expect(saveAt('2026-07-01T15:00:00Z', row)).toMatchObject({
        status: 'ok',
        version: 6,
        date: '2026-07-02',
      });
    });

    it('続きとして扱うのは，最後の操作から 3 時間に満たないとき（ちょうど 3 時間は含まない）', () => {
      const now = Date.parse('2026-07-01T17:00:00Z'); // 日本時間の 2 時
      const at = (ms: number) => ({
        date: '2026-07-01',
        updatedAt: new Date(now - ms).toISOString(),
      });
      const iso = new Date(now).toISOString();
      expect(saveAt(iso, at(MATCH_DRAFT_CARRY_OVER_MS - 1))).toEqual({
        status: 'needs_confirmation',
      });
      expect(saveAt(iso, at(MATCH_DRAFT_CARRY_OVER_MS))).toMatchObject({
        status: 'ok',
        date: '2026-07-02',
      });
    });
  });
});

// ------------------------------------------------------------
// 同時の書き込み
// ------------------------------------------------------------

describe('同時の書き込み', () => {
  it.each([
    ['行が無い', false],
    ['行がある', true],
  ])('%s状態から同時に書いても，1 つだけ成功する', async (_label, exists) => {
    if (exists) await seed(inProgress());
    const version = exists ? 5 : 0;
    const results = await Promise.all(
      [1, 2, 3, 1, 2, 3].map((i) => {
        const others = [1, 2, 3].filter((n) => n !== i);
        return save({
          p_expected_version: version,
          p_replace_version: exists ? version : null,
          p_pairs: [pair(p[0], p[i]), pair(p[others[0]], p[others[1]])],
        });
      }),
    );
    const winners = results.filter((r) => r.status === 'ok');
    expect(winners).toHaveLength(1);
    const lost = exists ? 'changed_since_confirmation' : 'changed';
    expect(results.filter((r) => r.status === lost)).toHaveLength(5);
    expect(await draftRow()).toMatchObject({ version: version + 1, state: winners[0].state });
  });

  describe.skipIf(!psqlAvailable)('片方のトランザクションが終わるのを待つ場合', () => {
    /** 別の接続でトランザクションを開いて sql を実行し，end を呼ぶまで開いたままにする */
    async function openTransaction(sql: string) {
      const child = spawn('docker', [
        'exec',
        '-i',
        DB_CONTAINER,
        'psql',
        '-U',
        'postgres',
        '-d',
        'postgres',
        '-qAt',
        '-v',
        'ON_ERROR_STOP=1',
      ]);
      let out = '';
      let err = '';
      child.stderr.on('data', (chunk) => (err += String(chunk)));
      const closed = new Promise<void>((resolve) => child.on('close', () => resolve()));
      const ready = new Promise<void>((resolve, reject) => {
        child.on('error', reject);
        child.on('close', () => reject(new Error(`psql が先に終了した: ${err}`)));
        child.stdout.on('data', (chunk) => {
          out += String(chunk);
          if (out.includes('ready')) resolve();
        });
      });
      child.stdin.write(`BEGIN;\n${sql}\nSELECT 'ready';\n`);
      await ready;
      return {
        out,
        end: async (command: 'COMMIT' | 'ROLLBACK') => {
          child.stdin.end(`${command};\n`);
          await closed;
        },
      };
    }

    /** 1 つ目を開いたまま second を始め，second がロックを待っていることを確かめてから 1 つ目を終える */
    async function whileOpen<T>(
      firstSql: string,
      waitingFunction: string,
      second: () => Promise<T>,
      command: 'COMMIT' | 'ROLLBACK' = 'COMMIT',
    ): Promise<{ first: string; second: T }> {
      const tx = await openTransaction(firstSql);
      let ended = false;
      try {
        const pending = second();
        await expect
          .poll(
            () =>
              Number(
                psql(`SELECT count(*) FROM pg_stat_activity
                      WHERE wait_event_type = 'Lock' AND query LIKE '%${waitingFunction}%'
                        AND pid <> pg_backend_pid()`),
              ),
            { timeout: 5000, interval: 100 },
          )
          .toBe(1);
        ended = true;
        await tx.end(command);
        return { first: tx.out, second: await pending };
      } finally {
        if (!ended) await tx.end('ROLLBACK');
      }
    }

    /** 画面からの保存（通常のログインの editor）の SQL */
    const screenState = () => ({ ...emptyDraft(), participantIds: p.slice(0, 2) });
    const screenSaveSql = (version: number) => `
      ${asRequest(editor.token)}
      SELECT 'result:' || public.save_match_draft('${orgId}', ${version}, '${tokyoDate()}',
        '${JSON.stringify(screenState())}')::text;`;
    const aiSaveSql = (version: number) => `${asRequest(tokens.accessToken)}\n${saveSql(version)}`;

    it.each([
      ['行が無い（INSERT どうしが待ち合う）', false],
      ['行がある', true],
    ])(
      '画面の保存が先なら，AI は待ってから changed になり，画面の内容が残る（%s）',
      async (_label, exists) => {
        if (exists) await seed({ participantIds: p.slice(0, 4) });
        const version = exists ? 5 : 0;
        const { first, second } = await whileOpen(
          screenSaveSql(version),
          'mcp_save_match_draft',
          () => save({ p_expected_version: version }),
        );
        expect(resultOf(first)).toMatchObject({ ok: true, version: version + 1 });
        expect(second).toEqual({ status: 'changed' });
        expect(await draftRow()).toMatchObject({ version: version + 1, state: screenState() });
      },
      15_000,
    );

    it('画面の最初の保存が取り消されたら，待っていた AI が書ける', async () => {
      const { second } = await whileOpen(
        screenSaveSql(0),
        'mcp_save_match_draft',
        () => save(),
        'ROLLBACK',
      );
      expect(second).toMatchObject({ status: 'ok', version: 1 });
      expect(await draftRow()).toMatchObject({ version: 1, state: second.state });
    }, 15_000);

    it.each([
      ['行が無い', false],
      ['行がある', true],
    ])(
      'AI の保存が先なら，画面の保存は待ってから AI の内容を受け取る（%s）',
      async (_label, exists) => {
        if (exists) await seed({ participantIds: p.slice(0, 4) });
        const version = exists ? 5 : 0;
        const { first, second } = await whileOpen(
          aiSaveSql(version),
          'save_match_draft',
          async () =>
            userClient(editor).rpc('save_match_draft', {
              p_org_id: orgId,
              p_expected_version: version,
              p_date: tokyoDate(),
              p_state: screenState(),
            }),
        );
        const saved = resultOf(first);
        expect(saved).toMatchObject({ status: 'ok', version: version + 1 });
        expect(second.error).toBeNull();
        expect(second.data).toMatchObject({ ok: false, version: version + 1, state: saved.state });
        expect(await draftRow()).toMatchObject({ version: version + 1, state: saved.state });
      },
      15_000,
    );

    it('AI の保存が先なら，画面の確定は conflict になり，対戦を作らない', async () => {
      await seed({ participantIds: p.slice(0, 4) });
      const { second } = await whileOpen(aiSaveSql(5), 'commit_match_draft', async () =>
        userClient(editor).rpc('commit_match_draft', {
          p_org_id: orgId,
          p_expected_version: 5,
          p_date: tokyoDate(),
          p_pairs: [
            {
              ...pair(p[0], p[1]),
              player1_rank: 'A',
              player2_rank: 'A',
              note: '',
              team_match_id: null,
            },
          ],
          p_teams: [],
          p_rest_player_id: null,
          p_next_state: emptyDraft(),
        }),
      );
      expect(second.error?.message).toBe('match_draft_conflict');
      const { data } = await admin.from('matches').select('id').eq('org_id', orgId);
      expect(data).toEqual([]);
      expect(await draftRow()).toMatchObject({ version: 6 });
    }, 15_000);
  });
});

// ------------------------------------------------------------
// 通知・定数
// ------------------------------------------------------------

describe.skipIf(!psqlAvailable)('変更の通知（draft_change）', () => {
  /** AI として保存し，その中で送られた通知を返す（取り消して残さない） */
  function sentBy(version: number) {
    const out = psql(`
      BEGIN;
      CREATE TEMP TABLE _before ON COMMIT DROP AS SELECT id FROM realtime.messages;
      ${asRequest(tokens.accessToken)}
      ${saveSql(version)}
      RESET ROLE;
      SELECT 'msg=' || jsonb_build_object('topic', topic, 'private', private, 'payload', payload)::text
      FROM realtime.messages
      WHERE event = 'draft_change' AND topic = 'org:${orgId}' AND id NOT IN (SELECT id FROM _before);
      ROLLBACK;`);
    const messages = out
      .split('\n')
      .filter((l) => l.startsWith('msg='))
      .map((l) => JSON.parse(l.slice(4)));
    return { status: resultOf(out).status, messages };
  }

  it('AI が書くと，画面が書いたときと同じ通知（version だけ）を 1 通送る．最初の作成も同じ', async () => {
    const message = (version: number) => ({
      topic: `org:${orgId}`,
      private: true,
      payload: { id: expect.any(String), version },
    });
    expect(sentBy(0)).toEqual({ status: 'ok', messages: [message(1)] });
    await seed({ participantIds: p.slice(0, 2) });
    expect(sentBy(5)).toEqual({ status: 'ok', messages: [message(6)] });
  });

  it('書かなかったときは送らない', async () => {
    await seed(inProgress());
    expect(sentBy(5)).toEqual({ status: 'needs_confirmation', messages: [] });
  });
});

describe.skipIf(!psqlAvailable)('SQL と TypeScript の定数の一致（二重管理のずれの検出）', () => {
  /** 関数の DECLARE にある定数の値を，SQL として評価して返す */
  function constantOf(name: string): string {
    const source = psql(
      `SELECT prosrc FROM pg_proc WHERE oid = '${SAVE_SIGNATURE}'::regprocedure;`,
    );
    const match = source.match(new RegExp(`\\b${name} constant [a-z]+(?:\\[\\])? := (.+);`));
    expect(match, name).not.toBeNull();
    const value = match![1];
    if (name === 'c_carry_over') return psql(`SELECT extract(epoch FROM ${value}) * 1000;`);
    // 文字列の定数は，型を付けないと to_jsonb に渡せない
    return psql(`SELECT to_jsonb(${value.startsWith("'") ? `${value}::text` : value});`);
  }

  it.each<[string, unknown]>([
    ['c_format_version', MATCH_DRAFT_FORMAT_VERSION],
    ['c_max_participants', MATCH_DRAFT_MAX_PARTICIPANTS],
    ['c_carry_over', MATCH_DRAFT_CARRY_OVER_MS],
    ['c_min_participants', MIN_PARTICIPANTS],
    ['c_consecutive_note', CONSECUTIVE_MATCH_NOTE],
  ])('%s', (name, expected) => {
    expect(JSON.parse(constantOf(name))).toBe(expected);
  });

  it('c_preferences', () => {
    expect(JSON.parse(constantOf('c_preferences')).sort()).toEqual(
      Object.keys(MATCH_PREFERENCE_LABELS).sort(),
    );
  });

  it('組の上限は，参加者の上限の半分', () => {
    // SQL は c_max_participants / 2 で確かめている
    expect(MATCH_DRAFT_MAX_PAIRS).toBe(MATCH_DRAFT_MAX_PARTICIPANTS / 2);
  });

  it('参照期間は，画面のすべての種類をそのまま残す', () => {
    for (const type of Object.values(REFERENCE_PERIOD_TYPES)) {
      const period = { type, days: 30, matches: 10 };
      const out = psql(
        `SELECT public.mcp_match_draft_reference_period('${JSON.stringify({ referencePeriod: period })}');`,
      );
      expect(JSON.parse(out)).toEqual(period);
    }
  });
});
