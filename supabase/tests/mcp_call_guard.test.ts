// @vitest-environment node
/**
 * AI 連携（MCP）の呼び出しごとの確認の統合テスト（ローカル Supabase の実 DB・Auth を叩く）。
 *
 * 対象: supabase/migrations/20261224024952_mcp_call_guard.sql
 * 仕様: docs/05_TECH/TECH_01_MCPサーバー設計.md「呼び出しごとの確認」（Issue #297）
 *   - 利用者ごとに 60 回/分・1,000 回/日．断った呼び出しは数えない
 *   - 連携を解除すると，発行済みのアクセストークンもすぐに使えなくなる
 *   - 回数の表・上限は利用者（AI クライアントを含む）から直接触れない
 *
 * 上限の手前・時間帯の切り替わりは，service role で検証用ユーザーの行を書き換えて作る。
 * 今の分・日を前提にするテストは，途中で分が変わらないよう useCurrentMinute() で始める。
 *
 * 前提: `supabase start` でローカルスタックが起動していること。
 * psql による検証は docker が使えないときだけスキップする。
 */
import { type SupabaseClient, createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  ANON_KEY,
  SUPABASE_URL,
  admin,
  anonClient,
  createTestUser,
  deleteUsers,
  psql,
  psqlAvailable,
  userClient,
  type TestUser,
} from './audit-test-helpers';
import { AUTH_URL, type OAuthTokens, decodeClaims, obtainOAuthToken } from './oauth-test-helpers';

const PER_MINUTE = 60;
const PER_DAY = 1000;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const JST_OFFSET_MS = 9 * 60 * MINUTE_MS;
/** 分の残りがこれより短ければ，次の分まで待ってから始める */
const MIN_REMAINING_MS = 10_000;
/** 待ち（最大 MIN_REMAINING_MS）と，ユーザー・連携の作成を含めた制限時間 */
const TIMEOUT_MS = 30_000;

interface CallResult {
  status: 'ok' | 'session_revoked' | 'rate_limited';
  scope?: 'minute' | 'day';
  limit?: number;
  retry_after?: number;
}

interface CountRow {
  minute_start: string;
  minute_count: number;
  day: string;
  day_count: number;
}

const usersToDelete: string[] = [];
const clientsToDelete: string[] = [];

async function newUser(label: string): Promise<TestUser> {
  const user = await createTestUser(`mcp-guard-${label}`);
  usersToDelete.push(user.id);
  return user;
}

/** AI クライアントを 1 つつなぐ */
function connect(user: TestUser): Promise<OAuthTokens> {
  return obtainOAuthToken(user, clientsToDelete);
}

function oauthClient(accessToken: string): SupabaseClient {
  return createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

async function call(accessToken: string): Promise<CallResult> {
  const { data, error } = await oauthClient(accessToken).rpc('register_mcp_call');
  expect(error).toBeNull();
  return data as CallResult;
}

async function readRow(userId: string): Promise<CountRow | null> {
  const { data, error } = await admin
    .from('mcp_call_counts')
    .select('minute_start, minute_count, day, day_count')
    .eq('user_id', userId)
    .maybeSingle();
  expect(error).toBeNull();
  return data as CountRow | null;
}

async function counts(userId: string): Promise<{ minute: number; day: number } | null> {
  const row = await readRow(userId);
  return row && { minute: row.minute_count, day: row.day_count };
}

/** 今の分の始まり（offset で前後の分） */
function minuteStart(offset = 0): Date {
  return new Date((Math.floor(Date.now() / MINUTE_MS) + offset) * MINUTE_MS);
}

/** 日本時間の今日（offset で前後の日）．YYYY-MM-DD */
function jstDay(offset = 0): string {
  return new Date(Date.now() + JST_OFFSET_MS + offset * DAY_MS).toISOString().slice(0, 10);
}

/** 次の日本時間 0 時 */
function nextJstMidnight(): number {
  return Date.parse(`${jstDay(1)}T00:00:00+09:00`);
}

/** 回数の行を指定の状態にする（既定は今の分・今日） */
async function setCounts(
  userId: string,
  state: { minute: number; day: number; minuteOffset?: number; dayOffset?: number },
): Promise<void> {
  const { error } = await admin.from('mcp_call_counts').upsert({
    user_id: userId,
    minute_start: minuteStart(state.minuteOffset).toISOString(),
    minute_count: state.minute,
    day: jstDay(state.dayOffset),
    day_count: state.day,
  });
  expect(error).toBeNull();
}

/** 分の残りが少なければ次の分まで待つ（日の変わり目も分の変わり目なので一緒に避けられる） */
async function useCurrentMinute(): Promise<void> {
  const remaining = MINUTE_MS - (Date.now() % MINUTE_MS);
  if (remaining < MIN_REMAINING_MS) {
    await new Promise((resolve) => setTimeout(resolve, remaining + 200));
  }
}

/** 断られ，retry_after が resetsAt までの秒数（通信と時計のずれで前後 2 秒まで許す）であること */
async function expectLimited(
  accessToken: string,
  expected: { scope: 'minute' | 'day'; limit: number; resetsAt: number },
): Promise<void> {
  const before = Date.now();
  const result = await call(accessToken);
  const after = Date.now();
  expect(result).toEqual({
    status: 'rate_limited',
    scope: expected.scope,
    limit: expected.limit,
    retry_after: expect.any(Number),
  });
  expect(Number.isInteger(result.retry_after)).toBe(true);
  expect(result.retry_after).toBeGreaterThanOrEqual(1);
  expect(result.retry_after).toBeGreaterThanOrEqual((expected.resetsAt - after) / 1000 - 2);
  expect(result.retry_after).toBeLessThanOrEqual((expected.resetsAt - before) / 1000 + 2);
}

async function revoke(user: TestUser, clientId: string): Promise<void> {
  // 「AI 連携」画面の auth.oauth.revokeGrant と同じ API
  const res = await fetch(`${AUTH_URL}/user/oauth/grants?client_id=${clientId}`, {
    method: 'DELETE',
    headers: { apikey: ANON_KEY, Authorization: `Bearer ${user.token}` },
  });
  expect(res.ok).toBe(true);
}

let user: TestUser;
let connectionA: OAuthTokens;
let connectionB: OAuthTokens;
let otherUser: TestUser;
let otherConnection: OAuthTokens;

beforeAll(async () => {
  user = await newUser('main');
  otherUser = await newUser('other');
  connectionA = await connect(user);
  connectionB = await connect(user);
  otherConnection = await connect(otherUser);
}, TIMEOUT_MS);

afterAll(async () => {
  for (const id of clientsToDelete) await admin.auth.admin.oauth.deleteClient(id);
  await deleteUsers(usersToDelete);
}, TIMEOUT_MS);

describe('回数の制限', () => {
  beforeEach(async () => {
    await useCurrentMinute();
    const { error } = await admin
      .from('mcp_call_counts')
      .delete()
      .in('user_id', [user.id, otherUser.id]);
    expect(error).toBeNull();
  }, TIMEOUT_MS);

  it('初回は今の分・日本時間の今日の 1 回目として数え，以後は 1 ずつ増える', async () => {
    expect(await call(connectionA.accessToken)).toEqual({ status: 'ok' });
    const row = await readRow(user.id);
    expect(row).toMatchObject({ minute_count: 1, day: jstDay(), day_count: 1 });
    expect(new Date(row!.minute_start)).toEqual(minuteStart());

    expect(await call(connectionA.accessToken)).toEqual({ status: 'ok' });
    expect(await counts(user.id)).toEqual({ minute: 2, day: 2 });
  });

  it('複数の連携の呼び出しは，利用者の回数として合計する', async () => {
    await setCounts(user.id, { minute: PER_MINUTE - 2, day: 100 });
    expect(await call(connectionA.accessToken)).toEqual({ status: 'ok' });
    expect(await call(connectionB.accessToken)).toEqual({ status: 'ok' });
    expect((await call(connectionA.accessToken)).status).toBe('rate_limited');
    expect((await call(connectionB.accessToken)).status).toBe('rate_limited');
  });

  it('ほかの利用者が上限に達していても影響を受けない', async () => {
    await setCounts(user.id, { minute: PER_MINUTE, day: PER_DAY });
    expect(await call(otherConnection.accessToken)).toEqual({ status: 'ok' });
    expect(await counts(otherUser.id)).toEqual({ minute: 1, day: 1 });
    expect(await counts(user.id)).toEqual({ minute: PER_MINUTE, day: PER_DAY });
  });

  it('1 分の 60 回目は通り，61 回目は次の分まで断る．断った分は数えない', async () => {
    await setCounts(user.id, { minute: PER_MINUTE - 1, day: 100 });
    expect(await call(connectionA.accessToken)).toEqual({ status: 'ok' });
    const limited = {
      scope: 'minute',
      limit: PER_MINUTE,
      resetsAt: minuteStart(1).getTime(),
    } as const;
    await expectLimited(connectionA.accessToken, limited);
    await expectLimited(connectionA.accessToken, limited);
    expect(await counts(user.id)).toEqual({ minute: PER_MINUTE, day: 101 });
  });

  it('1 日の 1,000 回目は通り，1,001 回目は日本時間の 0 時まで断る．断った分は数えない', async () => {
    await setCounts(user.id, { minute: 1, day: PER_DAY - 1 });
    expect(await call(connectionA.accessToken)).toEqual({ status: 'ok' });
    const limited = { scope: 'day', limit: PER_DAY, resetsAt: nextJstMidnight() } as const;
    await expectLimited(connectionA.accessToken, limited);
    await expectLimited(connectionA.accessToken, limited);
    expect(await counts(user.id)).toEqual({ minute: 2, day: PER_DAY });
  });

  it('両方の上限に達しているときは，待つ時間の長い 1 日の方を返す', async () => {
    await setCounts(user.id, { minute: PER_MINUTE, day: PER_DAY });
    await expectLimited(connectionA.accessToken, {
      scope: 'day',
      limit: PER_DAY,
      resetsAt: nextJstMidnight(),
    });
  });

  it('分が変わると 1 分の回数だけを数え直す', async () => {
    await setCounts(user.id, { minute: PER_MINUTE, day: 100, minuteOffset: -1 });
    expect(await call(connectionA.accessToken)).toEqual({ status: 'ok' });
    expect(await counts(user.id)).toEqual({ minute: 1, day: 101 });
    expect(new Date((await readRow(user.id))!.minute_start)).toEqual(minuteStart());
  });

  it('分が変わっても，1 日の上限に達していれば断る', async () => {
    await setCounts(user.id, { minute: 1, day: PER_DAY, minuteOffset: -1 });
    await expectLimited(connectionA.accessToken, {
      scope: 'day',
      limit: PER_DAY,
      resetsAt: nextJstMidnight(),
    });
  });

  it('日が変わると両方を数え直す', async () => {
    await setCounts(user.id, {
      minute: PER_MINUTE,
      day: PER_DAY,
      minuteOffset: -1,
      dayOffset: -1,
    });
    expect(await call(connectionA.accessToken)).toEqual({ status: 'ok' });
    expect(await readRow(user.id)).toMatchObject({ minute_count: 1, day: jstDay(), day_count: 1 });
  });

  it('同時に呼ばれても，残りの回数ちょうどだけ通す（分・日）', async () => {
    const scenarios = [
      { scope: 'minute', start: { minute: PER_MINUTE - 10, day: 100 } },
      { scope: 'day', start: { minute: 1, day: PER_DAY - 10 } },
    ] as const;
    for (const { scope, start } of scenarios) {
      await setCounts(user.id, start);
      const results = await Promise.all(
        Array.from({ length: 30 }, (_, i) =>
          call(i % 2 === 0 ? connectionA.accessToken : connectionB.accessToken),
        ),
      );
      expect(results.filter((r) => r.status === 'ok')).toHaveLength(10);
      expect(results.filter((r) => r.scope === scope)).toHaveLength(20);
      expect(await counts(user.id)).toEqual({ minute: start.minute + 10, day: start.day + 10 });
    }
  });

  it('行がまだ無い状態で同時に呼ばれても，数え漏れない', async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => call(connectionA.accessToken)),
    );
    expect(results.every((r) => r.status === 'ok')).toBe(true);
    expect(await counts(user.id)).toEqual({ minute: 20, day: 20 });
  });
});

describe('連携の解除', () => {
  it(
    '解除した連携のトークンだけがすぐに止まり，数えない．別の連携・別の利用者は使える',
    async () => {
      const revoker = await newUser('revoke');
      const revoked = await connect(revoker);
      const kept = await connect(revoker);
      await useCurrentMinute();
      expect(await call(revoked.accessToken)).toEqual({ status: 'ok' });

      await revoke(revoker, revoked.clientId);

      // トークン自体はまだ期限内（期限切れで止まったのではない）
      expect(decodeClaims(revoked.accessToken).exp as number).toBeGreaterThan(Date.now() / 1000);
      expect(await call(revoked.accessToken)).toEqual({ status: 'session_revoked' });
      expect(await counts(revoker.id)).toEqual({ minute: 1, day: 1 });

      expect(await call(kept.accessToken)).toEqual({ status: 'ok' });
      expect(await counts(revoker.id)).toEqual({ minute: 2, day: 2 });
      expect((await call(otherConnection.accessToken)).status).not.toBe('session_revoked');

      // 上限に達していても，解除済みなら 401 にするため session_revoked を返す
      await setCounts(revoker.id, { minute: PER_MINUTE, day: PER_DAY });
      expect(await call(revoked.accessToken)).toEqual({ status: 'session_revoked' });

      // つなぎ直せばまた使える
      await setCounts(revoker.id, { minute: 1, day: 1 });
      const again = await connect(revoker);
      expect(await call(again.accessToken)).toEqual({ status: 'ok' });
    },
    TIMEOUT_MS,
  );

  it(
    'トークンの更新や，アプリのその端末だけのログアウト（scope=local）では止まらない',
    async () => {
      const leaver = await newUser('logout');
      const connection = await connect(leaver);

      const refreshed = await fetch(`${AUTH_URL}/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          refresh_token: connection.refreshToken,
          client_id: connection.clientId,
        }),
      });
      expect(refreshed.status).toBe(200);
      const { access_token: newToken } = (await refreshed.json()) as { access_token: string };
      expect(await call(newToken)).toEqual({ status: 'ok' });

      const logout = await fetch(`${AUTH_URL}/logout?scope=local`, {
        method: 'POST',
        headers: { apikey: ANON_KEY, Authorization: `Bearer ${leaver.token}` },
      });
      expect(logout.ok).toBe(true);
      expect(await call(newToken)).toEqual({ status: 'ok' });
    },
    TIMEOUT_MS,
  );

  it(
    '利用者を削除すると回数の行も消え，残ったトークンは使えない',
    async () => {
      const leaving = await newUser('delete');
      const connection = await connect(leaving);
      expect(await call(connection.accessToken)).toEqual({ status: 'ok' });
      expect(await readRow(leaving.id)).not.toBeNull();

      await deleteUsers([leaving.id]);

      expect(await readRow(leaving.id)).toBeNull();
      expect(await call(connection.accessToken)).toEqual({ status: 'session_revoked' });
      expect(await readRow(leaving.id)).toBeNull();
    },
    TIMEOUT_MS,
  );

  it.skipIf(!psqlAvailable)(
    'session_id が無い・ほかの利用者のセッションのトークンは通さず，数えない',
    async () => {
      const callAs = (claims: Record<string, unknown>) => {
        const out = psql(`
          BEGIN;
          SET LOCAL ROLE authenticated;
          SELECT set_config('request.jwt.claims', '${JSON.stringify(claims)}', true);
          SELECT 'result:' || (public.register_mcp_call() ->> 'status');
          ROLLBACK;
        `);
        return out.split('\n').find((line) => line.startsWith('result:'));
      };
      await setCounts(user.id, { minute: 1, day: 1 });
      const claims = decodeClaims(connectionA.accessToken);
      const otherSession = decodeClaims(otherConnection.accessToken).session_id;

      // 対照: 本物のクレームなら通る
      expect(callAs(claims)).toBe('result:ok');
      expect(callAs({ ...claims, session_id: undefined })).toBe('result:session_revoked');
      expect(callAs({ ...claims, session_id: '' })).toBe('result:session_revoked');
      expect(callAs({ ...claims, session_id: otherSession })).toBe('result:session_revoked');
    },
  );
});

describe('権限', () => {
  /** 利用者として REST API に触れる 3 通り */
  const clients = (): [string, SupabaseClient][] => [
    ['AI クライアント', oauthClient(connectionA.accessToken)],
    ['通常のログイン', userClient(user)],
    ['anon', anonClient()],
  ];

  beforeEach(async () => {
    await setCounts(user.id, { minute: 5, day: 5 });
  });

  it('register_mcp_call は，通常のログイン・anon・service role では 42501 になり，数えない', async () => {
    for (const client of [userClient(user), anonClient(), admin]) {
      const { data, error } = await client.rpc('register_mcp_call');
      expect(data).toBeNull();
      expect(error?.code).toBe('42501');
    }
    expect(await counts(user.id)).toEqual({ minute: 5, day: 5 });
  });

  it('mcp_call_limits は利用者から実行できない', async () => {
    for (const [name, client] of clients()) {
      const { error } = await client.rpc('mcp_call_limits');
      expect(error?.code, name).toBe('42501');
    }
  });

  it('mcp_call_counts は，自分の行でも直接の読み取り・追加・更新・削除ができない', async () => {
    const before = await readRow(user.id);
    for (const [name, client] of clients()) {
      const table = () => client.from('mcp_call_counts');
      const results = {
        select: await table().select('*').eq('user_id', user.id),
        insert: await table().insert({ user_id: otherUser.id, ...before }),
        update: await table().update({ minute_count: 1, day_count: 1 }).eq('user_id', user.id),
        delete: await table().delete().eq('user_id', user.id),
      };
      for (const [operation, { error }] of Object.entries(results)) {
        expect(error?.code, `${name}: ${operation}`).toBe('42501');
      }
    }
    expect(await readRow(user.id)).toEqual(before);
  });
});
