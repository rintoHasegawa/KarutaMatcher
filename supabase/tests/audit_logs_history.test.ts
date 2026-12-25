// @vitest-environment node
/**
 * 変更履歴（audit_logs）の記録・閲覧・権限の統合テスト（ローカル Supabase の実 DB を叩く）。
 *
 * 仕様: SPEC_01「audit_logs」「変更履歴画面」，SPEC_02「変更履歴 (Audit Log)」「変更履歴の DB 関数の権限」。
 * 対象: supabase/migrations/20261216000000_audit_log_history_restore.sql
 *   - 監査トリガー（対象テーブル・値が変わらない更新・共有テンプレート・会の削除・退会）
 *   - 操作者（x-audit-actor は service role のときだけ信用）と操作 ID（x-audit-operation はヒント）
 *   - audit_logs の書き込み権限の剥奪，閲覧範囲（RLS・list_audit_operations）
 *   - 内部関数の EXECUTE 権限，purge_expired_audit_logs，grade_options.org_id の非正規化
 *
 * 前提: `supabase start` でローカルスタックが起動していること。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  addMember,
  admin,
  anonClient,
  cleanupOrgs,
  countLogs,
  createOrg,
  createTestUser,
  deleteUsers,
  logsOf,
  opClient,
  psql,
  psqlAvailable,
  serviceClient,
  userClient,
  type TestUser,
} from './audit-test-helpers';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let orgA = '';
let orgB = '';
const extraOrgs: string[] = [];
const sharedTemplates: string[] = [];

let master: TestUser;
let editor: TestUser;
let viewer: TestUser;
let outsider: TestUser; // orgB の master．orgA には所属しない
const usersToDelete: string[] = [];

beforeAll(async () => {
  orgA = await createOrg('history-a');
  orgB = await createOrg('history-b');
  [master, editor, viewer, outsider] = await Promise.all([
    createTestUser('h-master'),
    createTestUser('h-editor'),
    createTestUser('h-viewer'),
    createTestUser('h-outsider'),
  ]);
  usersToDelete.push(master.id, editor.id, viewer.id, outsider.id);
  await addMember(master.id, orgA, 'master');
  await addMember(editor.id, orgA, 'editor');
  await addMember(viewer.id, orgA, 'viewer');
  await addMember(outsider.id, orgB, 'master');
}, 60000);

afterAll(async () => {
  await cleanupOrgs([orgA, orgB, ...extraOrgs].filter(Boolean));
  if (sharedTemplates.length > 0) {
    await admin.from('grade_templates').delete().in('id', sharedTemplates);
  }
  await deleteUsers(usersToDelete);
}, 60000);

/** editor の JWT で選手を 1 人作る（1 操作） */
async function insertPlayer(
  orgId: string,
  name: string,
  client = userClient(editor),
): Promise<string> {
  const { data, error } = await client
    .from('players')
    .insert({ org_id: orgId, name })
    .select('id')
    .single();
  expect(error).toBeNull();
  return data!.id as string;
}

describe('監査トリガーの記録', () => {
  it('players の INSERT / UPDATE / DELETE が操作者・変更前後の行全体つきで記録される', async () => {
    const op1 = crypto.randomUUID();
    const op2 = crypto.randomUUID();
    const op3 = crypto.randomUUID();

    const id = await insertPlayer(orgA, '記録太郎', opClient(editor, op1));
    const { error: upErr } = await opClient(editor, op2)
      .from('players')
      .update({ rank: 'A' })
      .eq('id', id);
    expect(upErr).toBeNull();
    // 選手の物理削除の権限は利用者に無いので，サーバーの処理（操作者のヘッダー付き）として消す
    const { error: delErr } = await serviceClient({
      'x-audit-actor': editor.id,
      'x-audit-operation': op3,
    })
      .from('players')
      .delete()
      .eq('id', id);
    expect(delErr).toBeNull();

    const logs = await logsOf(orgA, { recordId: id });
    expect(logs.map((l) => l.action)).toEqual(['INSERT', 'UPDATE', 'DELETE']);
    expect(logs.map((l) => l.operation_id)).toEqual([op1, op2, op3]);
    for (const l of logs) {
      expect(l.table_name).toBe('players');
      expect(l.user_id).toBe(editor.id);
      expect(l.actor_type).toBe('user');
      expect(l.restore_of).toBeNull();
    }
    // INSERT: old なし・new あり．UPDATE: 両方．DELETE: old のみ
    expect(logs[0].old_data).toBeNull();
    expect(logs[0].new_data).toMatchObject({ id, org_id: orgA, name: '記録太郎', rank: 'F' });
    expect(logs[1].old_data).toMatchObject({ rank: 'F' });
    expect(logs[1].new_data).toMatchObject({ rank: 'A' });
    expect(logs[2].old_data).toMatchObject({ id, rank: 'A' });
    expect(logs[2].new_data).toBeNull();
    // seq は記録順に増える
    expect(logs[0].seq).toBeLessThan(logs[1].seq);
    expect(logs[1].seq).toBeLessThan(logs[2].seq);
  });

  it('matches と match_rests の INSERT / UPDATE / DELETE が記録される', async () => {
    const client = userClient(master);
    const p1 = await insertPlayer(orgA, '対戦一郎');
    const p2 = await insertPlayer(orgA, '対戦二郎');

    const { data: m, error: mErr } = await client
      .from('matches')
      .insert({ org_id: orgA, date: '2026-12-01', match_no: 1, player1_id: p1, player2_id: p2 })
      .select('id')
      .single();
    expect(mErr).toBeNull();
    expect((await client.from('matches').update({ winner_id: p1, card_diff: 3 }).eq('id', m!.id)).error).toBeNull();
    expect((await client.from('matches').delete().eq('id', m!.id)).error).toBeNull();

    const { data: r, error: rErr } = await client
      .from('match_rests')
      .insert({ org_id: orgA, date: '2026-12-01', match_no: 1, player_id: p1 })
      .select('id')
      .single();
    expect(rErr).toBeNull();
    expect((await client.from('match_rests').update({ player_id: p2 }).eq('id', r!.id)).error).toBeNull();
    expect((await client.from('match_rests').delete().eq('id', r!.id)).error).toBeNull();

    const mLogs = await logsOf(orgA, { recordId: m!.id });
    expect(mLogs.map((l) => [l.table_name, l.action])).toEqual([
      ['matches', 'INSERT'],
      ['matches', 'UPDATE'],
      ['matches', 'DELETE'],
    ]);
    expect(mLogs[1].new_data).toMatchObject({ winner_id: p1, card_diff: 3 });
    expect(mLogs.every((l) => l.user_id === master.id)).toBe(true);

    const rLogs = await logsOf(orgA, { recordId: r!.id });
    expect(rLogs.map((l) => [l.table_name, l.action])).toEqual([
      ['match_rests', 'INSERT'],
      ['match_rests', 'UPDATE'],
      ['match_rests', 'DELETE'],
    ]);
  });

  it('grade_templates と grade_options の変更が記録され，テンプレート削除の CASCADE で消えた区分も記録される', async () => {
    const client = userClient(master);
    const { data: t, error: tErr } = await client
      .from('grade_templates')
      .insert({ name: '記録用テンプレート', org_id: orgA })
      .select('id')
      .single();
    expect(tErr).toBeNull();
    const { data: o, error: oErr } = await client
      .from('grade_options')
      .insert({ template_id: t!.id, label: '一般', sort_order: 1 })
      .select('id')
      .single();
    expect(oErr).toBeNull();
    expect((await client.from('grade_options').update({ label: '社会人' }).eq('id', o!.id)).error).toBeNull();
    // テンプレートの改名は利用者に権限が無い（使う機能が無い）ので，サーバーの処理として行う
    const renamed = await serviceClient({ 'x-audit-actor': master.id })
      .from('grade_templates')
      .update({ name: '改名テンプレート' })
      .eq('id', t!.id);
    expect(renamed.error).toBeNull();
    // テンプレートを消すと区分は CASCADE で消える（AFTER トリガーの時点で親は無い）
    expect((await client.from('grade_templates').delete().eq('id', t!.id)).error).toBeNull();

    const tLogs = await logsOf(orgA, { recordId: t!.id });
    expect(tLogs.map((l) => l.action)).toEqual(['INSERT', 'UPDATE', 'DELETE']);
    expect(tLogs.every((l) => l.table_name === 'grade_templates')).toBe(true);

    const oLogs = await logsOf(orgA, { recordId: o!.id });
    expect(oLogs.map((l) => l.action)).toEqual(['INSERT', 'UPDATE', 'DELETE']);
    expect(oLogs.every((l) => l.table_name === 'grade_options' && l.org_id === orgA)).toBe(true);
    expect(oLogs[2].old_data).toMatchObject({ label: '社会人', org_id: orgA });
  });

  it('memberships の INSERT / UPDATE / DELETE が記録される', async () => {
    const orgM = await createOrg('history-members');
    extraOrgs.push(orgM);
    await addMember(viewer.id, orgM, 'viewer');
    const { error: upErr } = await admin
      .from('memberships')
      .update({ role: 'editor' })
      .eq('org_id', orgM)
      .eq('user_id', viewer.id);
    expect(upErr).toBeNull();
    const { error: delErr } = await admin
      .from('memberships')
      .delete()
      .eq('org_id', orgM)
      .eq('user_id', viewer.id);
    expect(delErr).toBeNull();

    const logs = await logsOf(orgM, { table: 'memberships' });
    expect(logs.map((l) => l.action)).toEqual(['INSERT', 'UPDATE', 'DELETE']);
    expect(logs[1].old_data).toMatchObject({ role: 'viewer' });
    expect(logs[1].new_data).toMatchObject({ role: 'editor' });
  });

  it('organizations は作成を記録せず，設定の更新（UPDATE）だけを記録する', async () => {
    const orgO = await createOrg('history-org');
    extraOrgs.push(orgO);
    expect(await countLogs(orgO)).toBe(0);

    const { error } = await admin
      .from('organizations')
      .update({ sort_order: ['rank', 'name', 'grade'] })
      .eq('id', orgO);
    expect(error).toBeNull();

    const logs = await logsOf(orgO);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ table_name: 'organizations', action: 'UPDATE', record_id: orgO });
    expect(logs[0].old_data).toMatchObject({ sort_order: ['name', 'rank', 'grade'] });
    expect(logs[0].new_data).toMatchObject({ sort_order: ['rank', 'name', 'grade'] });
  });

  it('値が変わらない更新と updated_by だけの更新は記録しない', async () => {
    const id = await insertPlayer(orgA, '不変花子');
    const before = (await logsOf(orgA, { recordId: id })).length;
    expect(before).toBe(1);

    // 同じ値での更新
    expect((await userClient(editor).from('players').update({ name: '不変花子' }).eq('id', id)).error).toBeNull();
    // updated_by だけの更新
    expect((await userClient(master).from('players').update({ updated_by: master.id }).eq('id', id)).error).toBeNull();
    // organizations も同じ値の更新は記録しない
    const orgBefore = (await logsOf(orgA, { table: 'organizations' })).length;
    const { data: org } = await admin.from('organizations').select('name').eq('id', orgA).single();
    expect((await admin.from('organizations').update({ name: org!.name }).eq('id', orgA)).error).toBeNull();

    expect((await logsOf(orgA, { recordId: id })).length).toBe(1);
    expect((await logsOf(orgA, { table: 'organizations' })).length).toBe(orgBefore);
  });

  it('共有の区分テンプレート（org_id なし）とその区分は記録しない', async () => {
    const { data: t, error } = await admin
      .from('grade_templates')
      .insert({ name: `共有テンプレート-${crypto.randomUUID().slice(0, 8)}`, org_id: null })
      .select('id')
      .single();
    expect(error).toBeNull();
    sharedTemplates.push(t!.id);
    const { data: o, error: oErr } = await admin
      .from('grade_options')
      .insert({ template_id: t!.id, label: '共有区分', sort_order: 1 })
      .select('id')
      .single();
    expect(oErr).toBeNull();
    expect((await admin.from('grade_options').update({ label: '共有区分2' }).eq('id', o!.id)).error).toBeNull();
    expect((await admin.from('grade_options').delete().eq('id', o!.id)).error).toBeNull();

    const { data: logs, error: logErr } = await admin
      .from('audit_logs')
      .select('id')
      .in('record_id', [t!.id, o!.id]);
    expect(logErr).toBeNull();
    expect(logs).toEqual([]);
  });

  it('かるた会の削除（memberships の CASCADE を含む）がエラーにならず，その会のログも消える', async () => {
    const orgC = await createOrg('history-cascade');
    await addMember(viewer.id, orgC, 'viewer');
    expect((await admin.from('organizations').update({ name: `renamed-${orgC}` }).eq('id', orgC)).error).toBeNull();
    expect(await countLogs(orgC)).toBe(2);

    const { error } = await admin.from('organizations').delete().eq('id', orgC);
    expect(error).toBeNull();

    const { data: org } = await admin.from('organizations').select('id').eq('id', orgC);
    expect(org).toEqual([]);
    expect(await countLogs(orgC)).toBe(0);
  });

  it('退会（auth ユーザーの削除）で user_id は NULL になるが，ログ自体と actor_type=user は残る', async () => {
    const leaver = await createTestUser('h-leaver');
    usersToDelete.push(leaver.id);
    await addMember(leaver.id, orgA, 'editor');
    const id = await insertPlayer(orgA, '退会者が作った選手', userClient(leaver));
    const [logBefore] = await logsOf(orgA, { recordId: id });
    expect(logBefore.user_id).toBe(leaver.id);

    const { error } = await admin.auth.admin.deleteUser(leaver.id);
    expect(error).toBeNull();

    const [logAfter] = await logsOf(orgA, { recordId: id });
    expect(logAfter.id).toBe(logBefore.id);
    expect(logAfter.user_id).toBeNull();
    expect(logAfter.actor_type).toBe('user');
  });
});

describe('操作者（x-audit-actor）と操作 ID（x-audit-operation）', () => {
  it('利用者の JWT で x-audit-actor に他人の ID を付けても，操作者は本人になる', async () => {
    const client = userClient(editor, { 'x-audit-actor': master.id });
    const id = await insertPlayer(orgA, '詐称チェック', client);
    const [log] = await logsOf(orgA, { recordId: id });
    expect(log.user_id).toBe(editor.id);
    expect(log.actor_type).toBe('user');
  });

  it('service role では x-audit-actor を操作者として採用する', async () => {
    const id = await insertPlayer(orgA, 'サーバー経由', serviceClient({ 'x-audit-actor': master.id }));
    const [log] = await logsOf(orgA, { recordId: id });
    expect(log.user_id).toBe(master.id);
    expect(log.actor_type).toBe('user');
  });

  it('service role でヘッダーが無い・UUID でない・存在しないユーザーなら操作者なし（system）で，書き込みは成功する', async () => {
    const cases: Record<string, string>[] = [
      {},
      { 'x-audit-actor': 'not-a-uuid' },
      { 'x-audit-actor': "'; DROP TABLE public.audit_logs; --" },
      { 'x-audit-actor': crypto.randomUUID() },
    ];
    for (const headers of cases) {
      const id = await insertPlayer(orgA, 'システム経由', serviceClient(headers));
      const [log] = await logsOf(orgA, { recordId: id });
      expect(log.user_id, JSON.stringify(headers)).toBeNull();
      expect(log.actor_type, JSON.stringify(headers)).toBe('system');
    }
  });

  it('x-audit-operation が UUID でなくても書き込みは失敗せず，UUID の操作 ID が付く', async () => {
    const id = await insertPlayer(
      orgA,
      '不正な操作ID',
      userClient(editor, { 'x-audit-operation': 'not-a-uuid' }),
    );
    const [log] = await logsOf(orgA, { recordId: id });
    expect(log.operation_id).toMatch(UUID_RE);
  });

  it('同じ x-audit-operation の複数リクエストは 1 操作にまとまり，ヘッダーが無いリクエストは別々の操作になる', async () => {
    const op = crypto.randomUUID();
    const a = await insertPlayer(orgA, '同一操作1', opClient(editor, op));
    const b = await insertPlayer(orgA, '同一操作2', opClient(editor, op));
    const c = await insertPlayer(orgA, '別操作1');
    const d = await insertPlayer(orgA, '別操作2');
    const [la] = await logsOf(orgA, { recordId: a });
    const [lb] = await logsOf(orgA, { recordId: b });
    const [lc] = await logsOf(orgA, { recordId: c });
    const [ld] = await logsOf(orgA, { recordId: d });
    expect(la.operation_id).toBe(op);
    expect(lb.operation_id).toBe(op);
    expect(lc.operation_id).not.toBe(ld.operation_id);

    const { data, error } = await userClient(viewer).rpc('list_audit_operations', {
      p_org_id: orgA,
      p_limit: 100,
      p_user_id: editor.id,
    });
    expect(error).toBeNull();
    const group = (data as { operation_id: string; change_count: number }[]).find(
      (g) => g.operation_id === op,
    );
    expect(group?.change_count).toBe(2);
  });

  it('他人と同じ operation_id を付けても，一覧では別の操作（操作者ごと）として出る', async () => {
    const orgL = await createOrg('history-sameop');
    extraOrgs.push(orgL);
    await addMember(master.id, orgL, 'master');
    await addMember(editor.id, orgL, 'editor');
    const op = crypto.randomUUID();
    await insertPlayer(orgL, 'master の選手', opClient(master, op));
    await insertPlayer(orgL, 'editor の選手', opClient(editor, op));

    const { data, error } = await userClient(master).rpc('list_audit_operations', { p_org_id: orgL });
    expect(error).toBeNull();
    const groups = (data as { operation_id: string; user_id: string; change_count: number }[]).filter(
      (g) => g.operation_id === op,
    );
    expect(groups).toHaveLength(2);
    expect(groups.map((g) => g.user_id).sort()).toEqual([master.id, editor.id].sort());
    expect(groups.every((g) => g.change_count === 1)).toBe(true);
  });
});

describe('audit_logs の書き込み保護', () => {
  it('authenticated（master）は audit_logs に INSERT できない', async () => {
    const before = await countLogs(orgA);
    const { error } = await userClient(master).from('audit_logs').insert({
      org_id: orgA,
      user_id: master.id,
      action: 'INSERT',
      table_name: 'players',
      record_id: crypto.randomUUID(),
      operation_id: crypto.randomUUID(),
      new_data: { id: crypto.randomUUID(), org_id: orgB },
    });
    expect(error).not.toBeNull();
    expect(error!.code).toBe('42501');
    expect(await countLogs(orgA)).toBe(before);
  });

  it('authenticated（master）は audit_logs を UPDATE / DELETE できない', async () => {
    const logs = await logsOf(orgA);
    expect(logs.length).toBeGreaterThan(0);
    const target = logs[0];

    const { error: upErr } = await userClient(master)
      .from('audit_logs')
      .update({ new_data: { forged: true } })
      .eq('id', target.id);
    expect(upErr).not.toBeNull();
    expect(upErr!.code).toBe('42501');

    const { error: delErr } = await userClient(master).from('audit_logs').delete().eq('org_id', orgA);
    expect(delErr).not.toBeNull();
    expect(delErr!.code).toBe('42501');

    const after = await logsOf(orgA);
    expect(after).toHaveLength(logs.length);
    expect(after[0].new_data).toEqual(target.new_data);
  });

  it('anon は audit_logs に INSERT / DELETE できない', async () => {
    const before = await countLogs(orgA);
    const { error: insErr } = await anonClient().from('audit_logs').insert({
      org_id: orgA,
      action: 'INSERT',
      table_name: 'players',
      record_id: crypto.randomUUID(),
      operation_id: crypto.randomUUID(),
    });
    expect(insErr).not.toBeNull();
    const { error: delErr } = await anonClient().from('audit_logs').delete().eq('org_id', orgA);
    expect(delErr).not.toBeNull();
    expect(await countLogs(orgA)).toBe(before);
  });

  it.skipIf(!psqlAvailable)(
    'audit_logs の権限は authenticated の SELECT だけで，anon は SELECT も持たない',
    () => {
      const out = psql(`
        SELECT r || ':' || p || ':' || has_table_privilege(r, 'public.audit_logs', p)
        FROM unnest(ARRAY['anon', 'authenticated']) r,
             unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
        ORDER BY 1;
      `);
      const lines = out.split('\n');
      for (const role of ['anon', 'authenticated']) {
        expect(lines).toContain(`${role}:SELECT:${role === 'authenticated'}`);
        for (const p of ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) {
          expect(lines).toContain(`${role}:${p}:false`);
        }
      }
    },
  );

  it.skipIf(!psqlAvailable)('authenticated で TRUNCATE を実行すると権限エラーになる', () => {
    expect(() =>
      psql(`
        BEGIN;
        SET LOCAL ROLE authenticated;
        TRUNCATE public.audit_logs;
        ROLLBACK;
      `),
    ).toThrow(/permission denied/);
  });
});

describe('閲覧範囲（RLS と list_audit_operations）', () => {
  it.each([
    ['master', () => master],
    ['editor', () => editor],
    ['viewer', () => viewer],
  ])('%s は自分の会の操作一覧と audit_logs を読める', async (_label, getUser) => {
    const client = userClient(getUser());
    const { data, error } = await client.rpc('list_audit_operations', { p_org_id: orgA });
    expect(error).toBeNull();
    const ops = data as { operation_id: string; changes: unknown[]; change_count: number }[];
    expect(ops.length).toBeGreaterThan(0);
    expect(ops[0].changes.length).toBeGreaterThan(0);

    const { data: rows, error: selErr } = await client
      .from('audit_logs')
      .select('id, org_id')
      .eq('org_id', orgA);
    expect(selErr).toBeNull();
    expect(rows!.length).toBe(await countLogs(orgA));
  });

  it('他の会のメンバーは list_audit_operations で audit_forbidden になり，audit_logs も 0 件', async () => {
    const client = userClient(outsider);
    const { data, error } = await client.rpc('list_audit_operations', { p_org_id: orgA });
    expect(data).toBeNull();
    expect(error).not.toBeNull();
    expect(error!.message).toContain('audit_forbidden');
    expect(error!.code).toBe('42501');

    const { data: rows, error: selErr } = await client.from('audit_logs').select('id').eq('org_id', orgA);
    expect(selErr).toBeNull();
    expect(rows).toEqual([]);
  });

  it('anon は list_audit_operations を実行できず，audit_logs も 0 件', async () => {
    const { error } = await anonClient().rpc('list_audit_operations', { p_org_id: orgA });
    expect(error).not.toBeNull();

    const { data: rows } = await anonClient().from('audit_logs').select('id').eq('org_id', orgA);
    expect(rows ?? []).toEqual([]);
  });

  it('list_audit_operations は新しい順に返し，件数・before・table・user で絞り込める', async () => {
    const orgP = await createOrg('history-paging');
    extraOrgs.push(orgP);
    await addMember(master.id, orgP, 'master');
    await addMember(editor.id, orgP, 'editor');
    const ops = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
    const p1 = await insertPlayer(orgP, 'ページ1', opClient(editor, ops[0]));
    await insertPlayer(orgP, 'ページ2', opClient(master, ops[1]));
    const { data: t } = await opClient(master, ops[2])
      .from('grade_templates')
      .insert({ name: 'ページ3', org_id: orgP })
      .select('id')
      .single();
    expect(t).not.toBeNull();

    const client = userClient(master);
    // memberships の INSERT（system の操作）も含まれるため，テスト用の 3 操作で確かめる
    const { data: page1 } = await client.rpc('list_audit_operations', { p_org_id: orgP, p_limit: 2 });
    const first = page1 as { operation_id: string; last_seq: number }[];
    expect(first.map((g) => g.operation_id)).toEqual([ops[2], ops[1]]);

    const { data: page2 } = await client.rpc('list_audit_operations', {
      p_org_id: orgP,
      p_limit: 1,
      p_before_seq: first[1].last_seq,
    });
    expect((page2 as { operation_id: string }[]).map((g) => g.operation_id)).toEqual([ops[0]]);

    const { data: byTable } = await client.rpc('list_audit_operations', {
      p_org_id: orgP,
      p_table: 'grade_templates',
    });
    expect((byTable as { operation_id: string; tables: string[] }[]).map((g) => g.operation_id)).toEqual([
      ops[2],
    ]);

    const { data: byUser } = await client.rpc('list_audit_operations', {
      p_org_id: orgP,
      p_user_id: editor.id,
    });
    const userOps = byUser as { operation_id: string; changes: { record_id: string }[] }[];
    expect(userOps.map((g) => g.operation_id)).toEqual([ops[0]]);
    expect(userOps[0].changes.map((c) => c.record_id)).toEqual([p1]);
  });
});

describe('関数の実行権限', () => {
  const internal: [string, Record<string, unknown>][] = [
    ['purge_expired_audit_logs', {}],
    ['audit_log_retention', {}],
    ['audit_try_uuid', { p_value: '00000000-0000-0000-0000-000000000000' }],
    ['audit_request_header', { p_name: 'x-audit-actor' }],
    ['audit_project', { p_data: {}, p_keys: [] }],
    ['audit_table_columns', { p_table: 'players' }],
  ];

  it.each(internal)('%s は anon / authenticated から呼べない', async (fn, args) => {
    const r1 = await anonClient().rpc(fn, args);
    expect(r1.error, `anon ${fn}`).not.toBeNull();
    const r2 = await userClient(master).rpc(fn, args);
    expect(r2.error, `authenticated ${fn}`).not.toBeNull();
  });

  it('purge_expired_audit_logs は service role からも呼べない', async () => {
    const { error } = await admin.rpc('purge_expired_audit_logs');
    expect(error).not.toBeNull();
  });

  it('audit_restore_apply_row を authenticated が直接呼んでも行は消えない', async () => {
    const id = await insertPlayer(orgA, '直叩き対象');
    const { error } = await userClient(master).rpc('audit_restore_apply_row', {
      p_table: 'players',
      p_id: id,
      p_org_id: orgA,
      p_target: null,
      p_cols: null,
    });
    expect(error).not.toBeNull();
    const { data } = await admin.from('players').select('id').eq('id', id);
    expect(data).toHaveLength(1);
  });

  it.skipIf(!psqlAvailable)(
    '画面から使う 2 関数だけが authenticated に付き，内部関数は anon / authenticated / service_role から実行できない',
    () => {
      const out = psql(`
        SELECT p.proname || ':' || r || ':' || has_function_privilege(r, p.oid, 'EXECUTE')
        FROM pg_proc p, unnest(ARRAY['anon', 'authenticated', 'service_role']) r
        WHERE p.pronamespace = 'public'::regnamespace
          AND p.proname IN (
            'grade_options_set_org_id', 'grade_templates_sync_option_org_id', 'audit_log_retention',
            'audit_try_uuid', 'audit_request_header', 'audit_log_row_change', 'purge_expired_audit_logs',
            'audit_project', 'audit_table_columns', 'audit_restore_apply_row',
            'list_audit_operations', 'restore_audit_changes'
          )
        ORDER BY 1;
      `);
      const lines = out.split('\n');
      expect(lines).toHaveLength(12 * 3);
      for (const line of lines) {
        const [fn, role, granted] = line.split(':');
        const expected =
          role === 'authenticated' && (fn === 'list_audit_operations' || fn === 'restore_audit_changes');
        expect(granted, line).toBe(String(expected));
      }
    },
  );
});

describe.skipIf(!psqlAvailable)('保存期間（1 年）を過ぎたログの削除', () => {
  it('purge_expired_audit_logs は 1 年より古いログだけを消し，件数を返す（トランザクション内で検証して巻き戻す）', () => {
    const oldId = crypto.randomUUID();
    const recentId = crypto.randomUUID();
    const out = psql(`
      BEGIN;
      INSERT INTO public.audit_logs (id, org_id, action, table_name, record_id, operation_id, created_at)
      VALUES
        ('${oldId}', '${orgA}', 'INSERT', 'players', gen_random_uuid(), gen_random_uuid(), now() - interval '1 year 1 day'),
        ('${recentId}', '${orgA}', 'INSERT', 'players', gen_random_uuid(), gen_random_uuid(), now() - interval '364 days');
      SELECT 'purged:' || (public.purge_expired_audit_logs() >= 1);
      SELECT 'old:' || count(*) FROM public.audit_logs WHERE id = '${oldId}';
      SELECT 'recent:' || count(*) FROM public.audit_logs WHERE id = '${recentId}';
      ROLLBACK;
    `);
    const lines = out.split('\n');
    expect(lines).toContain('purged:true');
    expect(lines).toContain('old:0');
    expect(lines).toContain('recent:1');
  });

  it('pg_cron に毎日の削除ジョブが登録されている', () => {
    const out = psql(
      `SELECT schedule || '|' || command FROM cron.job WHERE jobname = 'purge-expired-audit-logs';`,
    );
    expect(out).toBe('30 18 * * *|SELECT public.purge_expired_audit_logs()');
  });
});

describe('grade_options.org_id の非正規化', () => {
  it('区分の org_id は親テンプレートの会になり，クライアントの指定は無視される', async () => {
    const { data: t } = await userClient(master)
      .from('grade_templates')
      .insert({ name: '非正規化テンプレート', org_id: orgA })
      .select('id')
      .single();
    const { data: o1, error: e1 } = await userClient(editor)
      .from('grade_options')
      .insert({ template_id: t!.id, label: '指定なし', sort_order: 1 })
      .select('id, org_id')
      .single();
    expect(e1).toBeNull();
    expect(o1!.org_id).toBe(orgA);

    // service role で他の会の org_id を指定しても親テンプレートの会になる
    const { data: o2, error: e2 } = await admin
      .from('grade_options')
      .insert({ template_id: t!.id, label: '他会を指定', sort_order: 2, org_id: orgB })
      .select('id, org_id')
      .single();
    expect(e2).toBeNull();
    expect(o2!.org_id).toBe(orgA);

    // UPDATE で org_id を書き換えようとしても親から取り直される
    const { error: e3 } = await admin.from('grade_options').update({ org_id: orgB }).eq('id', o1!.id);
    expect(e3).toBeNull();
    const { data: o1After } = await admin.from('grade_options').select('org_id').eq('id', o1!.id).single();
    expect(o1After!.org_id).toBe(orgA);
    // 他の会に区分のログが出ない
    expect(await logsOf(orgB, { recordId: o1!.id })).toEqual([]);
  });

  it('共有テンプレートの区分は org_id が NULL になる', async () => {
    const { data: t } = await admin
      .from('grade_templates')
      .insert({ name: `共有-${crypto.randomUUID().slice(0, 8)}`, org_id: null })
      .select('id')
      .single();
    sharedTemplates.push(t!.id);
    const { data: o, error } = await admin
      .from('grade_options')
      .insert({ template_id: t!.id, label: '共有', sort_order: 1, org_id: orgA })
      .select('org_id')
      .single();
    expect(error).toBeNull();
    expect(o!.org_id).toBeNull();
  });

  it('テンプレートの org_id の付け替えは拒否され，テンプレートも区分も元の会のまま', async () => {
    const orgX = await createOrg('history-move-x');
    const orgY = await createOrg('history-move-y');
    extraOrgs.push(orgX, orgY);
    const { data: t } = await admin
      .from('grade_templates')
      .insert({ name: '移動テンプレート', org_id: orgX })
      .select('id')
      .single();
    const { data: o } = await admin
      .from('grade_options')
      .insert({ template_id: t!.id, label: '移動区分', sort_order: 1 })
      .select('id, org_id')
      .single();
    expect(o!.org_id).toBe(orgX);

    const { error } = await admin.from('grade_templates').update({ org_id: orgY }).eq('id', t!.id);
    expect(error).toMatchObject({ code: '23514', message: 'grade_template_org_immutable' });
    const { data: template } = await admin.from('grade_templates').select('org_id').eq('id', t!.id).single();
    expect(template!.org_id).toBe(orgX);
    const { data: after } = await admin.from('grade_options').select('org_id').eq('id', o!.id).single();
    expect(after!.org_id).toBe(orgX);

    // 拒否された付け替えは，どちらの会の変更履歴にも残らない
    expect((await logsOf(orgX, { recordId: t!.id })).map((l) => l.action)).toEqual(['INSERT']);
    expect(await logsOf(orgY, { recordId: t!.id })).toEqual([]);
  });
});
