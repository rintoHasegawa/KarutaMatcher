// @vitest-environment node
/**
 * audit_logs と Undo（POST /api/audit-logs/undo）のテナント分離統合テスト。
 * ローカル Supabase の実 DB と，実際の route ハンドラを組み合わせて検証する。
 *
 * 目的:
 *   Undo は service role（RLS バイパス）で audit_logs の table_name / record_id /
 *   old_data の内容をそのまま実行する。したがって
 *     1. audit_logs の中身をクライアントが偽造できないこと
 *     2. 万一他 org の行を指すログがあっても Undo が実行しないこと
 *     3. 使用済みログが実際に削除され Undo が 1 回限りであること
 *   の 3 点が揃わないと，他 org のデータを改竄・窃取できてしまう。
 *
 * 前提: `supabase start` でローカルスタックが起動していること。
 * ここで使う anon key / service role key はローカル固定のデモキーであり、秘密情報ではない。
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { setActiveOrgHeader } from '@/test-utils/active-org';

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

// route ハンドラの Supabase クライアントを「実 DB を叩く本物」に差し替える。
// createApiClient は Cookie からセッションを復元するが，テストではサインイン済みの
// anon クライアントを直接与えることで同じ立場（authenticated + RLS 適用）を再現する。
const clients = vi.hoisted(() => ({
  api: null as unknown,
  admin: null as unknown,
}));

vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => clients.api),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => clients.admin),
}));

import { POST } from '@/app/api/audit-logs/undo/route';

describe('audit_logs / Undo のテナント分離', () => {
  // ファイル並列実行でも衝突しないよう、テストごとに一意な org / user を作る
  const suffix = crypto.randomUUID();
  const attackerOrgId = crypto.randomUUID();
  const victimOrgId = crypto.randomUUID();
  const attackerEmail = `undo-attacker-${suffix}@example.test`;
  const password = 'attacker-password-1234';

  let attackerId = '';
  let attacker: SupabaseClient;
  let victimPlayerId = '';
  let ownPlayerId = '';

  beforeAll(async () => {
    const { error: orgError } = await admin.from('organizations').insert([
      { id: attackerOrgId, name: `attacker-org-${suffix}` },
      { id: victimOrgId, name: `victim-org-${suffix}` },
    ]);
    expect(orgError).toBeNull();

    const { data: created, error: userError } = await admin.auth.admin.createUser({
      email: attackerEmail,
      password,
      email_confirm: true,
    });
    expect(userError).toBeNull();
    attackerId = created!.user!.id;
    await admin.from('users').upsert({ id: attackerId }, { onConflict: 'id' });

    // 攻撃者は自分の org では editor（Undo を叩ける）。被害 org では viewer（読み取りのみ）。
    // viewer でも被害 org の選手 UUID は SELECT できる点が攻撃の起点になる。
    const { error: membershipError } = await admin.from('memberships').insert([
      { user_id: attackerId, org_id: attackerOrgId, role: 'editor' },
      { user_id: attackerId, org_id: victimOrgId, role: 'viewer' },
    ]);
    expect(membershipError).toBeNull();

    const { data: players, error: playerError } = await admin
      .from('players')
      .insert([
        { org_id: victimOrgId, name: '被害org選手' },
        { org_id: attackerOrgId, name: '自org選手' },
      ])
      .select('id, org_id');
    expect(playerError).toBeNull();
    victimPlayerId = players!.find((p) => p.org_id === victimOrgId)!.id;
    ownPlayerId = players!.find((p) => p.org_id === attackerOrgId)!.id;

    const authed = createClient(SUPABASE_URL, ANON_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { error: signInError } = await authed.auth.signInWithPassword({
      email: attackerEmail,
      password,
    });
    expect(signInError).toBeNull();
    attacker = authed;

    clients.api = authed;
    clients.admin = admin;
  });

  // 直近 1 件のログを見るルートなので、テスト間でログが残っていると結果が混ざる
  beforeEach(async () => {
    await admin.from('audit_logs').delete().in('org_id', [attackerOrgId, victimOrgId]);
    await admin.from('players').update({ name: '被害org選手' }).eq('id', victimPlayerId);
    await admin.from('players').update({ name: '自org選手' }).eq('id', ownPlayerId);
    // 攻撃者はブラウザで自分の org をアクティブにしている状態
    setActiveOrgHeader(attackerOrgId);
  });

  afterAll(async () => {
    await admin.from('audit_logs').delete().in('org_id', [attackerOrgId, victimOrgId]);
    await admin.from('players').delete().in('org_id', [attackerOrgId, victimOrgId]);
    await admin.from('memberships').delete().eq('user_id', attackerId);
    if (attackerId) await admin.auth.admin.deleteUser(attackerId);
    await admin.from('organizations').delete().in('id', [attackerOrgId, victimOrgId]);
  });

  it('攻撃者は被害 org の選手 UUID を viewer として読める（攻撃の前提）', async () => {
    const { data, error } = await attacker.from('players').select('id').eq('id', victimPlayerId);
    expect(error).toBeNull();
    expect(data).toEqual([{ id: victimPlayerId }]);
  });

  it('クライアントからの audit_logs への直接 INSERT は RLS で拒否される', async () => {
    const { error } = await attacker.from('audit_logs').insert({
      org_id: attackerOrgId,
      user_id: attackerId,
      action: 'UPDATE',
      table_name: 'players',
      record_id: victimPlayerId,
      old_data: { name: 'HACKED' },
    });

    expect(error).not.toBeNull();
    expect(error!.code).toBe('42501');

    const { data } = await admin.from('audit_logs').select('id').eq('org_id', attackerOrgId);
    expect(data).toEqual([]);
  });

  it('他 org の行を指す audit_log があっても Undo は実行されない（多層防御）', async () => {
    // RLS を突破された場合や将来の実装ミスに備え，route 側でも org を検証すること
    await admin.from('audit_logs').insert({
      org_id: attackerOrgId,
      user_id: attackerId,
      action: 'UPDATE',
      table_name: 'players',
      record_id: victimPlayerId,
      old_data: { name: 'HACKED', org_id: attackerOrgId },
    });

    const res = await POST();
    expect(res.status).not.toBe(200);

    const { data: victim } = await admin
      .from('players')
      .select('name, org_id')
      .eq('id', victimPlayerId)
      .single();
    expect(victim).toEqual({ name: '被害org選手', org_id: victimOrgId });
  });

  it('他 org の行を削除する audit_log（INSERT の取り消し）も実行されない', async () => {
    await admin.from('audit_logs').insert({
      org_id: attackerOrgId,
      user_id: attackerId,
      action: 'INSERT',
      table_name: 'players',
      record_id: victimPlayerId,
      old_data: null,
    });

    const res = await POST();
    expect(res.status).not.toBe(200);

    const { data } = await admin.from('players').select('id').eq('id', victimPlayerId);
    expect(data).toEqual([{ id: victimPlayerId }]);
  });

  it('old_data の org_id で自 org の行を他 org へ移送できない', async () => {
    await admin.from('audit_logs').insert({
      org_id: attackerOrgId,
      user_id: attackerId,
      action: 'UPDATE',
      table_name: 'players',
      record_id: ownPlayerId,
      old_data: { name: '自org選手', org_id: victimOrgId },
    });

    const res = await POST();
    expect(res.status).not.toBe(200);

    const { data } = await admin.from('players').select('org_id').eq('id', ownPlayerId).single();
    expect(data).toEqual({ org_id: attackerOrgId });
  });

  it('DELETE の取り消しで他 org に行を注入できない', async () => {
    const injectedId = crypto.randomUUID();
    await admin.from('audit_logs').insert({
      org_id: attackerOrgId,
      user_id: attackerId,
      action: 'DELETE',
      table_name: 'players',
      record_id: injectedId,
      old_data: { id: injectedId, name: '注入選手', org_id: victimOrgId },
    });

    await POST();

    const { data } = await admin.from('players').select('id').eq('org_id', victimOrgId);
    expect(data).toEqual([{ id: victimPlayerId }]);
  });

  it('自 org の行に対する正規の Undo は成功する', async () => {
    await admin.from('players').update({ name: '変更後' }).eq('id', ownPlayerId);
    await admin.from('audit_logs').insert({
      org_id: attackerOrgId,
      user_id: attackerId,
      action: 'UPDATE',
      table_name: 'players',
      record_id: ownPlayerId,
      old_data: { name: '自org選手' },
    });

    const res = await POST();
    expect(res.status).toBe(200);

    const { data } = await admin.from('players').select('name').eq('id', ownPlayerId).single();
    expect(data).toEqual({ name: '自org選手' });
  });

  it('使用済みログは実際に削除され、同じ Undo を 2 回実行できない', async () => {
    await admin.from('players').update({ name: '変更後' }).eq('id', ownPlayerId);
    await admin.from('audit_logs').insert({
      org_id: attackerOrgId,
      user_id: attackerId,
      action: 'UPDATE',
      table_name: 'players',
      record_id: ownPlayerId,
      old_data: { name: '自org選手' },
    });

    expect((await POST()).status).toBe(200);

    const { data: remaining } = await admin
      .from('audit_logs')
      .select('id')
      .eq('org_id', attackerOrgId);
    expect(remaining).toEqual([]);

    // 2 回目は取り消し可能な変更が無い
    expect((await POST()).status).toBe(404);
  });
});
