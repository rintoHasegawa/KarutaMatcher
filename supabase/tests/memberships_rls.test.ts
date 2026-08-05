// @vitest-environment node
/**
 * memberships テーブルの RLS 統合テスト（ローカル Supabase の実 DB を叩く）。
 *
 * 目的: 認証済みユーザーが PostgREST を直叩きして「自分が所属していない
 * かるた会」に master として勝手に参加できないこと（テナント分離）を保証する。
 *
 * 前提: `supabase start` でローカルスタックが起動していること。
 * ここで使う anon key / service role key はローカル固定のデモキーであり、秘密情報ではない。
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const SUPABASE_URL = process.env.SUPABASE_TEST_URL ?? 'http://127.0.0.1:54321';
const ANON_KEY =
  process.env.SUPABASE_TEST_ANON_KEY ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const SERVICE_ROLE_KEY =
  process.env.SUPABASE_TEST_SERVICE_ROLE_KEY ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';

/** RLS をバイパスする service role クライアント（本番の API ルートと同じ立場） */
const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { autoRefreshToken: false, persistSession: false },
});

/** 攻撃者ユーザーの JWT を載せた anon クライアント（ブラウザからの直叩き相当） */
function createAuthedClient(accessToken: string): SupabaseClient {
  return createClient(SUPABASE_URL, ANON_KEY, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

describe('memberships の RLS: 未所属 org への自己参加', () => {
  // ファイル並列実行でも衝突しないよう、テストごとに一意な org / user を作る
  const suffix = crypto.randomUUID();
  const victimOrgId = crypto.randomUUID();
  const attackerEmail = `attacker-${suffix}@example.test`;

  let attackerId = '';
  let attackerToken = '';

  beforeAll(async () => {
    // 被害者となるかるた会。攻撃者はここに一切所属していない
    const { error: orgError } = await admin
      .from('organizations')
      .insert({ id: victimOrgId, name: `victim-org-${suffix}` });
    expect(orgError).toBeNull();

    const { data: created, error: userError } = await admin.auth.admin.createUser({
      email: attackerEmail,
      password: 'attacker-password-1234',
      email_confirm: true,
    });
    expect(userError).toBeNull();
    attackerId = created!.user!.id;

    // public.users 行を用意する（dev seed のトリガーが無い環境でも成立させる）
    await admin.from('users').upsert({ id: attackerId }, { onConflict: 'id' });

    const anon = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data: signIn, error: signInError } = await anon.auth.signInWithPassword({
      email: attackerEmail,
      password: 'attacker-password-1234',
    });
    expect(signInError).toBeNull();
    attackerToken = signIn!.session!.access_token;
  });

  // UNIQUE(user_id, org_id) があるため、前のテストが残した行があると
  // 「RLS で弾かれた」のか「重複で弾かれた」のか区別できなくなる。毎回まっさらにする。
  beforeEach(async () => {
    await admin.from('memberships').delete().eq('user_id', attackerId).eq('org_id', victimOrgId);
  });

  afterAll(async () => {
    await admin.from('memberships').delete().eq('org_id', victimOrgId);
    await admin.from('organizations').delete().eq('id', victimOrgId);
    if (attackerId) {
      await admin.from('memberships').delete().eq('user_id', attackerId);
      await admin.auth.admin.deleteUser(attackerId);
    }
  });

  it('攻撃者は被害 org に所属していない', async () => {
    const { data, error } = await admin
      .from('memberships')
      .select('id')
      .eq('user_id', attackerId)
      .eq('org_id', victimOrgId);
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it('未所属 org への master としての自己参加 INSERT は拒否される', async () => {
    const attacker = createAuthedClient(attackerToken);

    const { error } = await attacker.from('memberships').insert({
      user_id: attackerId,
      org_id: victimOrgId,
      role: 'master',
    });

    // RLS により行が挿入できない（PostgREST は 42501 を返す）
    expect(error).not.toBeNull();
    expect(error!.code).toBe('42501');

    // 実際に行が作られていないことを service role で確認する
    const { data } = await admin
      .from('memberships')
      .select('id')
      .eq('user_id', attackerId)
      .eq('org_id', victimOrgId);
    expect(data).toEqual([]);
  });

  it('viewer など権限の低いロールでも未所属 org への自己参加はできない', async () => {
    const attacker = createAuthedClient(attackerToken);

    const { error } = await attacker.from('memberships').insert({
      user_id: attackerId,
      org_id: victimOrgId,
      role: 'viewer',
    });

    expect(error).not.toBeNull();

    const { data } = await admin
      .from('memberships')
      .select('id')
      .eq('user_id', attackerId)
      .eq('org_id', victimOrgId);
    expect(data).toEqual([]);
  });

  it('正規経路（service role）からの membership 作成は引き続き成功する', async () => {
    // かるた会作成（/api/organizations）とメンバー招待（/api/members）は
    // どちらも service role で INSERT するため、RLS 変更の影響を受けない
    const { error } = await admin.from('memberships').insert({
      user_id: attackerId,
      org_id: victimOrgId,
      role: 'master',
    });
    expect(error).toBeNull();

    const { data } = await admin
      .from('memberships')
      .select('role')
      .eq('user_id', attackerId)
      .eq('org_id', victimOrgId);
    expect(data).toEqual([{ role: 'master' }]);
  });
});
