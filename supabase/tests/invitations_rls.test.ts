// @vitest-environment node
/**
 * 招待の記録（invitations）の書き込みの RLS の統合テスト（ローカル Supabase の実 DB を叩く）。
 *
 * 仕様: SPEC_02「メンバーの招待」，SPEC_01「invitations」（Issue #367）。
 *   - 追加できるのは，その会の admin / master が invited_by を本人の ID にしたときだけ
 *   - UPDATE・DELETE は招待した本人を含め，authenticated からは常に拒否される
 * 退会で invited_by が NULL になることは user_delete.test.ts で確かめる。
 *
 * 前提: `supabase start` でローカルスタックが起動していること。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  addMember,
  admin,
  cleanupOrgs,
  createOrg,
  createTestUser,
  deleteUsers,
  userClient,
  type TestUser,
} from './audit-test-helpers';

const MANAGERS = ['admin', 'master'] as const;
const OTHERS = ['editor', 'viewer', '会の外の人', '別の会の master'] as const;
type Actor = (typeof MANAGERS)[number] | (typeof OTHERS)[number];

let orgA = '';
let orgB = '';
const users = {} as Record<Actor, TestUser>;

const uniqueEmail = () => `invite-rls-${crypto.randomUUID()}@example.test`;

/** service role で招待の行を読む（RLS の影響を受けない確認用） */
async function rowsByEmail(email: string) {
  const { data, error } = await admin.from('invitations').select('*').eq('email', email);
  expect(error).toBeNull();
  return data ?? [];
}

/** actor 本人の JWT で，本人の ID の招待を orgA に追加する */
async function invite(actor: Actor) {
  const email = uniqueEmail();
  const { error } = await userClient(users[actor])
    .from('invitations')
    .insert({ org_id: orgA, email, role: 'viewer', invited_by: users[actor].id });
  expect(error).toBeNull();
  const rows = await rowsByEmail(email);
  expect(rows).toHaveLength(1);
  return rows[0];
}

beforeAll(async () => {
  orgA = await createOrg('invite-a');
  orgB = await createOrg('invite-b');
  for (const [i, actor] of [...MANAGERS, ...OTHERS].entries()) {
    users[actor] = await createTestUser(`invite-${i}`);
  }
  for (const role of ['admin', 'master', 'editor', 'viewer'] as const) {
    await addMember(users[role].id, orgA, role);
  }
  await addMember(users['別の会の master'].id, orgB, 'master');
}, 60000);

afterAll(async () => {
  await cleanupOrgs([orgA, orgB].filter(Boolean));
  await deleteUsers(Object.values(users).map((u) => u.id));
}, 60000);

describe('invitations の INSERT', () => {
  it.each(MANAGERS)('%s は，invited_by を本人の ID にした招待を追加できる', async (actor) => {
    const row = await invite(actor);
    expect(row).toMatchObject({ org_id: orgA, role: 'viewer', invited_by: users[actor].id });
  });

  it.each(
    MANAGERS.flatMap((actor) =>
      (['他人の ID', 'NULL', '省略'] as const).map((invitedBy) => ({ actor, invitedBy })),
    ),
  )('$actor でも，invited_by が $invitedBy なら拒否される', async ({ actor, invitedBy }) => {
    const email = uniqueEmail();
    // 他人は同じ会のもう 1 人の管理者（その人自身なら追加できる ID）にする
    const other = users[actor === 'admin' ? 'master' : 'admin'].id;
    const value = {
      '他人の ID': { invited_by: other },
      NULL: { invited_by: null },
      省略: {},
    }[invitedBy];

    const { error } = await userClient(users[actor])
      .from('invitations')
      .insert({ org_id: orgA, email, ...value });

    expect(error?.code).toBe('42501');
    expect(await rowsByEmail(email)).toEqual([]);
  });

  it.each(OTHERS)('%s は，本人の ID でも追加できない', async (actor) => {
    const email = uniqueEmail();
    const { error } = await userClient(users[actor])
      .from('invitations')
      .insert({ org_id: orgA, email, invited_by: users[actor].id });

    expect(error?.code).toBe('42501');
    expect(await rowsByEmail(email)).toEqual([]);
  });
});

describe('invitations の UPDATE・DELETE', () => {
  // 招待した本人と，同じ会の別の管理者の両方を試す
  const cases = MANAGERS.flatMap((inviter) => MANAGERS.map((actor) => ({ inviter, actor })));

  it.each(cases)('$inviter の招待を $actor は更新できない', async ({ inviter, actor }) => {
    const before = await invite(inviter);
    const client = userClient(users[actor]);
    // 前提: 行は見えている（更新が 0 行になるのは，見えないからではない）
    const visible = await client.from('invitations').select('id').eq('id', before.id);
    expect(visible.data).toEqual([{ id: before.id }]);

    const patches = [
      { invited_by: users[inviter === 'admin' ? 'master' : 'admin'].id },
      { invited_by: null },
      { role: 'editor' },
      { accepted_at: '2026-01-01T00:00:00Z' },
      { expires_at: '2099-01-01T00:00:00Z' },
      { email: uniqueEmail() },
    ];
    for (const patch of patches) {
      // RLS で対象が 0 行になる更新は，エラーにならず空の結果が返る
      const { data, error } = await client
        .from('invitations')
        .update(patch)
        .eq('id', before.id)
        .select('id');
      expect(error, JSON.stringify(patch)).toBeNull();
      expect(data, JSON.stringify(patch)).toEqual([]);
    }

    expect(await rowsByEmail(before.email)).toEqual([before]);
  });

  it.each(MANAGERS)('招待した本人（%s）も削除できない', async (actor) => {
    const before = await invite(actor);
    const { data, error } = await userClient(users[actor])
      .from('invitations')
      .delete()
      .eq('id', before.id)
      .select('id');

    expect(error).toBeNull();
    expect(data).toEqual([]);
    expect(await rowsByEmail(before.email)).toEqual([before]);
  });
});
