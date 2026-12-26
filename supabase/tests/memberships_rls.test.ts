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

import { signInWithMagicLink } from './audit-test-helpers';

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
      email_confirm: true,
    });
    expect(userError).toBeNull();
    attackerId = created!.user!.id;

    // public.users 行を用意する（dev seed のトリガーが無い環境でも成立させる）
    await admin.from('users').upsert({ id: attackerId }, { onConflict: 'id' });

    // パスワードのログインはフックで拒否されるため，マジックリンクの検証でログインする
    attackerToken = (await signInWithMagicLink(attackerEmail)).access_token;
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

    // INSERT の権限が無いので行が挿入できない（PostgREST は 42501 を返す）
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
    // かるた会の作成（運営用の scripts/create-org.mjs）とメンバー招待（/api/members）は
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

/**
 * 仕様（SPEC_02「memberships」）: 書き込み（INSERT・UPDATE・DELETE）の権限もポリシーも無く，authenticated からは
 * 常に拒否される．master であっても PostgREST の直叩きで他人の role を昇格させたり，別の master を
 * 降格・除名したり，所属の user_id を書き換えたりできない（権限エラーになり，行は変わらない）．
 * 正規の書き込みは service role の API ルートだけで行う．
 */
describe('memberships の RLS: master による UPDATE・DELETE の直叩き', () => {
  const suffix = crypto.randomUUID();
  const orgId = crypto.randomUUID();

  type Member = { id: string; email: string };
  const attacker: Member = { id: '', email: `rls-master-attacker-${suffix}@example.test` };
  const otherMaster: Member = { id: '', email: `rls-master-other-${suffix}@example.test` };
  const editor: Member = { id: '', email: `rls-editor-${suffix}@example.test` };
  const outsider: Member = { id: '', email: `rls-outsider-${suffix}@example.test` };

  let attackerToken = '';

  async function createMember(member: Member): Promise<void> {
    const { data, error } = await admin.auth.admin.createUser({ email: member.email, email_confirm: true });
    expect(error).toBeNull();
    member.id = data!.user!.id;
    await admin.from('users').upsert({ id: member.id }, { onConflict: 'id' });
  }

  /** org 内の所属を service role で読む（RLS の影響を受けない真の状態） */
  async function membershipsOfOrg(): Promise<{ user_id: string; role: string }[]> {
    const { data, error } = await admin
      .from('memberships')
      .select('user_id, role')
      .eq('org_id', orgId)
      .order('user_id');
    expect(error).toBeNull();
    return data ?? [];
  }

  function expectedMemberships(): { user_id: string; role: string }[] {
    return [
      { user_id: attacker.id, role: 'master' },
      { user_id: otherMaster.id, role: 'master' },
      { user_id: editor.id, role: 'editor' },
    ].sort((a, b) => (a.user_id < b.user_id ? -1 : 1));
  }

  beforeAll(async () => {
    const { error: orgError } = await admin.from('organizations').insert({ id: orgId, name: `rls-org-${suffix}` });
    expect(orgError).toBeNull();
    for (const m of [attacker, otherMaster, editor, outsider]) {
      await createMember(m);
    }
    attackerToken = (await signInWithMagicLink(attacker.email)).access_token;
  });

  // 各テストの前に所属を初期状態（attacker・otherMaster が master，editor が editor）に戻す
  beforeEach(async () => {
    await admin.from('memberships').delete().eq('org_id', orgId);
    const { error } = await admin.from('memberships').insert([
      { user_id: attacker.id, org_id: orgId, role: 'master' },
      { user_id: otherMaster.id, org_id: orgId, role: 'master' },
      { user_id: editor.id, org_id: orgId, role: 'editor' },
    ]);
    expect(error).toBeNull();
  });

  afterAll(async () => {
    await admin.from('memberships').delete().eq('org_id', orgId);
    await admin.from('organizations').delete().eq('id', orgId);
    for (const m of [attacker, otherMaster, editor, outsider]) {
      if (m.id) {
        await admin.from('memberships').delete().eq('user_id', m.id);
        await admin.auth.admin.deleteUser(m.id);
      }
    }
  });

  it('(a) master は他人の role を master に昇格できない', async () => {
    const client = createAuthedClient(attackerToken);

    const { data, error } = await client
      .from('memberships')
      .update({ role: 'master' })
      .eq('org_id', orgId)
      .eq('user_id', editor.id)
      .select('user_id');

    expect(error?.code).toBe('42501');
    expect(data).toBeNull();
    expect(await membershipsOfOrg()).toEqual(expectedMemberships());
  });

  it('(a) master は他人の role を admin に昇格できない', async () => {
    const client = createAuthedClient(attackerToken);

    const { data, error } = await client
      .from('memberships')
      .update({ role: 'admin' })
      .eq('org_id', orgId)
      .eq('user_id', editor.id)
      .select('user_id');

    expect(error?.code).toBe('42501');
    expect(data).toBeNull();
    expect(await membershipsOfOrg()).toEqual(expectedMemberships());
  });

  it('(b) master は別の master を降格できない', async () => {
    const client = createAuthedClient(attackerToken);

    const { data, error } = await client
      .from('memberships')
      .update({ role: 'viewer' })
      .eq('org_id', orgId)
      .eq('user_id', otherMaster.id)
      .select('user_id');

    expect(error?.code).toBe('42501');
    expect(data).toBeNull();
    expect(await membershipsOfOrg()).toEqual(expectedMemberships());
  });

  it('(b) master は別の master を削除できない', async () => {
    const client = createAuthedClient(attackerToken);

    const { data, error } = await client
      .from('memberships')
      .delete()
      .eq('org_id', orgId)
      .eq('user_id', otherMaster.id)
      .select('user_id');

    expect(error?.code).toBe('42501');
    expect(data).toBeNull();
    expect(await membershipsOfOrg()).toEqual(expectedMemberships());
  });

  it('(b) master は editor の所属も直叩きでは削除できない（削除は service role の API だけ）', async () => {
    const client = createAuthedClient(attackerToken);

    const { data, error } = await client
      .from('memberships')
      .delete()
      .eq('org_id', orgId)
      .eq('user_id', editor.id)
      .select('user_id');

    expect(error?.code).toBe('42501');
    expect(data).toBeNull();
    expect(await membershipsOfOrg()).toEqual(expectedMemberships());
  });

  it('(c) master は所属の user_id を書き換えられない', async () => {
    const client = createAuthedClient(attackerToken);

    const { data, error } = await client
      .from('memberships')
      .update({ user_id: outsider.id })
      .eq('org_id', orgId)
      .eq('user_id', editor.id)
      .select('user_id');

    expect(error?.code).toBe('42501');
    expect(data).toBeNull();
    expect(await membershipsOfOrg()).toEqual(expectedMemberships());
  });

  it('正規経路（service role）からの権限変更・削除は成功する', async () => {
    const { data: updated, error: updateError } = await admin
      .from('memberships')
      .update({ role: 'viewer' })
      .eq('org_id', orgId)
      .eq('user_id', editor.id)
      .select('user_id, role');
    expect(updateError).toBeNull();
    expect(updated).toEqual([{ user_id: editor.id, role: 'viewer' }]);

    const { data: deleted, error: deleteError } = await admin
      .from('memberships')
      .delete()
      .eq('org_id', orgId)
      .eq('user_id', editor.id)
      .select('user_id');
    expect(deleteError).toBeNull();
    expect(deleted).toEqual([{ user_id: editor.id }]);

    const rows = await membershipsOfOrg();
    expect(rows.map((r) => r.user_id)).not.toContain(editor.id);
  });
});
