// @vitest-environment node
/**
 * organizations テーブルの RLS 統合テスト（ローカル Supabase の実 DB を叩く）。
 *
 * 仕様（SPEC_02「かるた会の作成」/ Issue #318）: organizations に INSERT のポリシーは無く，
 * anon・authenticated が PostgREST を直叩きしてもかるた会を作れない（既存の会の master でも同じ）。
 * 作れるのは service role のキーを持つ運営（scripts/create-org.mjs）だけ。
 * memberships への INSERT の拒否は memberships_rls.test.ts で確かめる。
 *
 * 前提: `supabase start` でローカルスタックが起動していること。
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  addMember,
  admin,
  anonClient,
  cleanupOrgs,
  createOrg,
  createTestUser,
  deleteUsers,
  userClient,
  type TestUser,
} from './audit-test-helpers';

describe('organizations の RLS: かるた会の直接の作成', () => {
  // 作成を試みた ID はすべて後始末の対象にする（拒否されずに作られた場合にも残さない）
  const orgIds: string[] = [];
  const userIds: string[] = [];
  let master: TestUser;
  let outsider: TestUser;

  function newOrg() {
    const id = crypto.randomUUID();
    orgIds.push(id);
    return { id, name: `org-rls-${id}` };
  }

  async function orgExists(id: string): Promise<boolean> {
    const { data, error } = await admin.from('organizations').select('id').eq('id', id);
    expect(error).toBeNull();
    return data!.length > 0;
  }

  beforeAll(async () => {
    const existingOrgId = await createOrg('org-rls');
    orgIds.push(existingOrgId);
    master = await createTestUser('org-rls-master');
    userIds.push(master.id);
    outsider = await createTestUser('org-rls-outsider');
    userIds.push(outsider.id);
    await addMember(master.id, existingOrgId, 'master');
  });

  afterAll(async () => {
    await cleanupOrgs(orgIds);
    await deleteUsers(userIds);
  });

  const roles: [string, () => SupabaseClient][] = [
    ['未ログイン（anon）', () => anonClient()],
    ['ログイン済みの一般ユーザー', () => userClient(outsider)],
    ['既存の会の master', () => userClient(master)],
  ];

  it.each(roles)('%s の INSERT は拒否され，行は作られない', async (_label, client) => {
    const org = newOrg();

    const { error } = await client().from('organizations').insert(org);

    expect(error?.code).toBe('42501');
    expect(await orgExists(org.id)).toBe(false);
  });

  it.each(roles)('%s の upsert でも新しい会は作れない', async (_label, client) => {
    const org = newOrg();

    const { error } = await client().from('organizations').upsert(org, { onConflict: 'id' });

    expect(error?.code).toBe('42501');
    expect(await orgExists(org.id)).toBe(false);
  });

  it('正規経路（service role）からの作成は成功する', async () => {
    const org = newOrg();

    const { error } = await admin.from('organizations').insert(org);

    expect(error).toBeNull();
    expect(await orgExists(org.id)).toBe(true);
  });
});
