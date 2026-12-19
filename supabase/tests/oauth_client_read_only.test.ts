// @vitest-environment node
/**
 * AI クライアント（OAuth のトークン）からの書き込み拒否の統合テスト（ローカル Supabase の実 DB・Auth を叩く）。
 *
 * 対象: supabase/migrations/20261218054913_oauth_client_read_only.sql
 *   - public の全テーブルの INSERT・UPDATE・DELETE を，client_id 付きのトークンなら RESTRICTIVE ポリシーで拒否する
 *   - 書き込む SECURITY DEFINER 関数（restore_audit_changes）は先頭で拒否する
 *   - realtime.messages の INSERT（Presence の送信）を拒否する
 *   - 読み取り（SELECT）と，通常のログインのトークンでの書き込みは今までどおり
 *   - 今後テーブル・関数を足したときの拒否の足し忘れを検出する
 *
 * OAuth のトークンは本物のフローで Supabase Auth から取得する（oauth-test-helpers.ts の obtainOAuthToken）．
 *
 * 前提: `supabase start` でローカルスタックが起動していること。
 * psql による検証は docker が使えないときだけスキップする。
 */
import { type SupabaseClient, createClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  ANON_KEY,
  SUPABASE_URL,
  addMember,
  admin,
  cleanupOrgs,
  createOrg,
  createTestUser,
  deleteUsers,
  psql,
  psqlAvailable,
  userClient,
  type TestUser,
} from './audit-test-helpers';
import { type OAuthTokens, decodeClaims, obtainOAuthToken } from './oauth-test-helpers';

/** OAuth のアクセストークンを載せたクライアント（AI クライアントが REST API を直接呼ぶ相当） */
function oauthClient(accessToken: string): SupabaseClient {
  return createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

let orgId = '';
let master: TestUser; // orgId の master．OAuth で AI クライアントに同意する本人
let oauth: OAuthTokens;
let playerId = '';
const usersToDelete: string[] = [];
const clientsToDelete: string[] = [];

beforeAll(async () => {
  orgId = await createOrg('oauth-ro');
  master = await createTestUser('oauth-ro-master');
  usersToDelete.push(master.id);
  await addMember(master.id, orgId, 'master');

  const { data: player, error } = await admin
    .from('players')
    .insert({ org_id: orgId, name: 'oauth-ro-player' })
    .select('id')
    .single();
  expect(error).toBeNull();
  playerId = player!.id;

  oauth = await obtainOAuthToken(master, clientsToDelete);
});

afterAll(async () => {
  for (const id of clientsToDelete) await admin.auth.admin.oauth.deleteClient(id);
  await cleanupOrgs([orgId]);
  await deleteUsers(usersToDelete);
});

describe('前提: OAuth のトークン', () => {
  it('client_id クレームが入り，本人（sub）・authenticated として発行される', () => {
    const claims = decodeClaims(oauth.accessToken);
    expect(claims.client_id).toBe(oauth.clientId);
    expect(claims.sub).toBe(master.id);
    expect(claims.role).toBe('authenticated');
    expect(claims.aud).toBe('authenticated');
  });

  it('通常のログインのトークンには client_id が無い', () => {
    expect(decodeClaims(master.token).client_id).toBeUndefined();
  });
});

describe('OAuth のトークン（AI クライアント）', () => {
  it('読み取り（SELECT）は今までどおり RLS の範囲で通る', async () => {
    const client = oauthClient(oauth.accessToken);
    const players = await client.from('players').select('id, name').eq('org_id', orgId);
    expect(players.error).toBeNull();
    expect(players.data).toEqual([{ id: playerId, name: 'oauth-ro-player' }]);

    const memberships = await client.from('memberships').select('role').eq('org_id', orgId);
    expect(memberships.error).toBeNull();
    expect(memberships.data).toEqual([{ role: 'master' }]);
  });

  it('INSERT は RLS 違反（42501）で拒否され，行は作られない', async () => {
    const name = `oauth-ro-insert-${crypto.randomUUID().slice(0, 8)}`;
    const { error } = await oauthClient(oauth.accessToken)
      .from('players')
      .insert({ org_id: orgId, name });
    expect(error).not.toBeNull();
    expect(error!.code).toBe('42501');

    const { data } = await admin.from('players').select('id').eq('org_id', orgId).eq('name', name);
    expect(data).toEqual([]);
  });

  it('UPDATE は 0 行になり，値は変わらない（選手・かるた会の設定）', async () => {
    const client = oauthClient(oauth.accessToken);
    const players = await client
      .from('players')
      .update({ name: 'oauth-ro-renamed' })
      .eq('id', playerId)
      .select('id');
    expect(players.error).toBeNull();
    expect(players.data).toEqual([]);

    const orgs = await client
      .from('organizations')
      .update({ name: 'oauth-ro-renamed-org' })
      .eq('id', orgId)
      .select('id');
    expect(orgs.error).toBeNull();
    expect(orgs.data).toEqual([]);

    const player = await admin.from('players').select('name').eq('id', playerId).single();
    expect(player.data!.name).toBe('oauth-ro-player');
    const org = await admin.from('organizations').select('name').eq('id', orgId).single();
    expect(org.data!.name).not.toBe('oauth-ro-renamed-org');
  });

  it('DELETE は 0 行になり，行は消えない（選手・自分の所属）', async () => {
    const client = oauthClient(oauth.accessToken);
    const players = await client.from('players').delete().eq('id', playerId).select('id');
    expect(players.error).toBeNull();
    expect(players.data).toEqual([]);

    const memberships = await client
      .from('memberships')
      .delete()
      .eq('org_id', orgId)
      .eq('user_id', master.id)
      .select('id');
    expect(memberships.error).toBeNull();
    expect(memberships.data).toEqual([]);

    const player = await admin.from('players').select('id').eq('id', playerId);
    expect(player.data).toHaveLength(1);
    const membership = await admin
      .from('memberships')
      .select('id')
      .eq('org_id', orgId)
      .eq('user_id', master.id);
    expect(membership.data).toHaveLength(1);
  });

  it('変更履歴からの復元（restore_audit_changes）はプレビューも実行も拒否される', async () => {
    const client = oauthClient(oauth.accessToken);
    for (const dryRun of [true, false]) {
      const { error } = await client.rpc('restore_audit_changes', {
        p_org_id: orgId,
        p_mode: 'since',
        p_since: new Date(Date.now() - 60_000).toISOString(),
        p_dry_run: dryRun,
      });
      expect(error).not.toBeNull();
      expect(error!.code).toBe('42501');
      expect(error!.message).toBe('oauth_client_read_only');
    }
  });
});

describe('通常のログインのトークン（client_id なし）は今までどおり', () => {
  it('master は選手の登録・更新・削除ができる', async () => {
    const client = userClient(master);
    const inserted = await client
      .from('players')
      .insert({ org_id: orgId, name: 'oauth-ro-normal' })
      .select('id')
      .single();
    expect(inserted.error).toBeNull();
    const id = inserted.data!.id as string;

    const updated = await client
      .from('players')
      .update({ name: 'oauth-ro-normal-renamed' })
      .eq('id', id)
      .select('name');
    expect(updated.error).toBeNull();
    expect(updated.data).toEqual([{ name: 'oauth-ro-normal-renamed' }]);

    const deleted = await client.from('players').delete().eq('id', id).select('id');
    expect(deleted.error).toBeNull();
    expect(deleted.data).toEqual([{ id }]);
  });

  it('master は変更履歴からの復元のプレビューを呼べる', async () => {
    const { data, error } = await userClient(master).rpc('restore_audit_changes', {
      p_org_id: orgId,
      p_mode: 'since',
      p_since: new Date(Date.now() - 60_000).toISOString(),
      p_dry_run: true,
    });
    expect(error).toBeNull();
    expect((data as { applied: boolean }).applied).toBe(false);
  });
});

// ------------------------------------------------------------
// PostgREST を通らない経路・足し忘れの検出（psql）
// ------------------------------------------------------------

/** 利用者（authenticated）として JWT のクレームを設定する SQL（トランザクション内で使う） */
function asClaims(claims: Record<string, unknown>, topic = ''): string {
  return `
    SET LOCAL ROLE authenticated;
    SELECT set_config('request.jwt.claims', '${JSON.stringify(claims)}', true);
    SELECT set_config('realtime.topic', '${topic}', true);
  `;
}

describe.skipIf(!psqlAvailable)('is_oauth_client_request（判定のヘルパー）', () => {
  it('client_id があれば true，無い・空・JWT が無ければ false', () => {
    const out = psql(`
      BEGIN;
      SELECT set_config('request.jwt.claims', '{"role":"authenticated","client_id":"c1"}', true);
      SELECT 'with:' || public.is_oauth_client_request();
      SELECT set_config('request.jwt.claims', '{"role":"authenticated","client_id":""}', true);
      SELECT 'empty:' || public.is_oauth_client_request();
      SELECT set_config('request.jwt.claims', '{"role":"authenticated"}', true);
      SELECT 'without:' || public.is_oauth_client_request();
      SELECT set_config('request.jwt.claims', '', true);
      SELECT 'nojwt:' || public.is_oauth_client_request();
      ROLLBACK;
    `);
    const results = out.split('\n').filter((l) => /^(with|empty|without|nojwt):/.test(l));
    expect(results).toEqual(['with:true', 'empty:false', 'without:false', 'nojwt:false']);
  });

  it('anon・authenticated・service_role が実行できる（RESTRICTIVE ポリシーの評価で使う）', () => {
    const out = psql(`
      SELECT r || ':' || has_function_privilege(r, 'public.is_oauth_client_request()', 'EXECUTE')
      FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r ORDER BY r;
    `);
    expect(out.split('\n')).toEqual(['anon:true', 'authenticated:true', 'service_role:true']);
  });
});

describe.skipIf(!psqlAvailable)('realtime.messages（Presence の送信）', () => {
  function canSendPresence(claims: Record<string, unknown>): boolean {
    try {
      psql(`
        BEGIN;
        ${asClaims(claims, `org:${orgId}`)}
        INSERT INTO realtime.messages (topic, extension, event, payload, private)
        VALUES ('org:${orgId}', 'presence', 'test', '{}'::jsonb, true);
        ROLLBACK;
      `);
      return true;
    } catch (e) {
      expect(String((e as Error).message)).toMatch(/row-level security/);
      return false;
    }
  }

  it('OAuth のトークンでは，その会のメンバーでも Presence を送信できない', () => {
    expect(
      canSendPresence({ sub: master.id, role: 'authenticated', client_id: oauth.clientId }),
    ).toBe(false);
  });

  it('通常のログインでは今までどおり送信できる', () => {
    expect(canSendPresence({ sub: master.id, role: 'authenticated' })).toBe(true);
  });
});

describe.skipIf(!psqlAvailable)('拒否の足し忘れの検出', () => {
  it('public の全テーブルで RLS が有効で，INSERT・UPDATE・DELETE の RESTRICTIVE ポリシーがある', () => {
    // テーブルごとに，is_oauth_client_request を使う RESTRICTIVE ポリシーが覆う操作を並べる
    const out = psql(`
      SELECT c.relname || '|' || c.relrowsecurity || '|' || COALESCE((
        SELECT string_agg(p.cmd, ',' ORDER BY p.cmd)
        FROM pg_policies p
        WHERE p.schemaname = 'public' AND p.tablename = c.relname
          AND p.permissive = 'RESTRICTIVE'
          AND p.cmd IN ('INSERT', 'UPDATE', 'DELETE')
          AND 'public' = ANY (p.roles)
          AND (
            COALESCE(p.qual, '') || COALESCE(p.with_check, '')
          ) LIKE '%is_oauth_client_request()%'
      ), '')
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
      ORDER BY c.relname;
    `);
    const rows = out.split('\n').filter(Boolean);
    expect(rows.length).toBeGreaterThan(0);
    const missing = rows.filter((row) => !row.endsWith('|true|DELETE,INSERT,UPDATE'));
    // 足りないテーブルがあれば，20261218054913_oauth_client_read_only.sql と同じ 3 つのポリシーを足す
    expect(missing).toEqual([]);
  });

  it('UPDATE のポリシーは USING と WITH CHECK の両方で拒否する', () => {
    const out = psql(`
      SELECT tablename FROM pg_policies
      WHERE schemaname = 'public' AND policyname = 'oauth_client_no_update'
        AND (qual IS NULL OR with_check IS NULL);
    `);
    expect(out).toBe('');
  });

  it('realtime.messages に INSERT の RESTRICTIVE ポリシーがある', () => {
    const out = psql(`
      SELECT count(*) FROM pg_policies
      WHERE schemaname = 'realtime' AND tablename = 'messages'
        AND permissive = 'RESTRICTIVE' AND cmd = 'INSERT'
        AND with_check LIKE '%is_oauth_client_request()%';
    `);
    expect(out).toBe('1');
  });

  it('anon・authenticated が実行できる書き込みうる SECURITY DEFINER 関数は，先頭で OAuth のトークンを拒否する', () => {
    // RLS を通らない関数（SECURITY DEFINER）のうち，書き込みうる VOLATILE のもの．
    // STABLE・IMMUTABLE の関数は書き込めず，トリガー関数は RPC で呼べない
    const out = psql(`
      SELECT p.proname || '|' || (p.prosrc LIKE '%is_oauth_client_request()%')
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.prosecdef
        AND p.provolatile = 'v'
        AND p.prorettype <> 'trigger'::regtype
        AND (
          has_function_privilege('anon', p.oid, 'EXECUTE')
          OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
        )
      ORDER BY p.proname;
    `);
    const rows = out.split('\n').filter(Boolean);
    expect(rows).toContain('restore_audit_changes|true');
    expect(rows.filter((row) => !row.endsWith('|true'))).toEqual([]);
  });
});
