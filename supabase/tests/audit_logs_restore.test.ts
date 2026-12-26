// @vitest-environment node
/**
 * 変更履歴からの復元（restore_audit_changes）の統合テスト（ローカル Supabase の実 DB を叩く）。
 *
 * 仕様: SPEC_02「データ復元 (Data Recovery)」「変更履歴の DB 関数の権限」，SPEC_01「audit_logs」「変更履歴画面」。
 * 対象: supabase/migrations/20261216000000_audit_log_history_restore.sql の restore_audit_changes
 *   - 権限（master / admin のみ）
 *   - 操作を選んで戻す（競合・上書き・復元の復元・プレビューの副作用なし）
 *   - 日時を指定して戻す（追加の削除・変更の巻き戻し・1 年より前の拒否）
 *   - 区分テンプレート適用の復元（organizations.grade_template_id を含む）
 *   - TOCTOU（restore_stale）と，戻せない行があるときの全体ロールバック（restore_failed）
 *   - 他の会の行に触れない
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

interface RestoreItem {
  table_name: string;
  record_id: string;
  kind: 'insert' | 'update' | 'delete' | 'none' | null;
  status: 'ok' | 'conflict' | 'noop' | 'forbidden' | 'excluded' | 'error';
  reason: string | null;
  current: Record<string, unknown> | null;
  target: Record<string, unknown> | null;
}

interface RestoreResult {
  max_seq: number;
  applied: boolean;
  applied_count: number;
  operation_id: string | null;
  items: RestoreItem[];
}

interface RestoreArgs {
  p_mode: 'operation' | 'since';
  p_operation_id?: string;
  p_operation_user_id?: string | null;
  p_since?: string;
  p_force?: boolean;
}

let orgA = '';
let orgB = '';
const orgs: string[] = [];

let master: TestUser;
let adminUser: TestUser;
let editor: TestUser;
let viewer: TestUser;
let outsider: TestUser; // orgB の master．orgA には所属しない

beforeAll(async () => {
  orgA = await createOrg('restore-a');
  orgB = await createOrg('restore-b');
  orgs.push(orgA, orgB);
  [master, adminUser, editor, viewer, outsider] = await Promise.all([
    createTestUser('r-master'),
    createTestUser('r-admin'),
    createTestUser('r-editor'),
    createTestUser('r-viewer'),
    createTestUser('r-outsider'),
  ]);
  await addMember(master.id, orgA, 'master');
  await addMember(adminUser.id, orgA, 'admin');
  await addMember(editor.id, orgA, 'editor');
  await addMember(viewer.id, orgA, 'viewer');
  await addMember(outsider.id, orgB, 'master');
}, 60000);

afterAll(async () => {
  await cleanupOrgs(orgs);
  await deleteUsers([master, adminUser, editor, viewer, outsider].filter(Boolean).map((u) => u.id));
}, 60000);

/** master の会を新しく作る（日時指定の復元は会全体が対象のため，テストごとに会を分ける） */
async function newOrg(label: string): Promise<string> {
  const id = await createOrg(label);
  orgs.push(id);
  await addMember(master.id, id, 'master');
  return id;
}

async function callRestore(
  client: SupabaseClient,
  orgId: string,
  args: RestoreArgs & { p_dry_run: boolean; p_expected_max_seq?: number },
) {
  return client.rpc('restore_audit_changes', { p_org_id: orgId, ...args });
}

async function preview(orgId: string, args: RestoreArgs, user: TestUser = master): Promise<RestoreResult> {
  const { data, error } = await callRestore(userClient(user), orgId, { ...args, p_dry_run: true });
  expect(error).toBeNull();
  return data as RestoreResult;
}

/** 確認画面 → 実行の流れ（プレビューの max_seq を渡して実行する） */
async function previewAndRun(
  orgId: string,
  args: RestoreArgs,
  user: TestUser = master,
): Promise<{ preview: RestoreResult; result: RestoreResult }> {
  const p = await preview(orgId, args, user);
  const { data, error } = await callRestore(userClient(user), orgId, {
    ...args,
    p_dry_run: false,
    p_expected_max_seq: p.max_seq,
  });
  expect(error).toBeNull();
  return { preview: p, result: data as RestoreResult };
}

async function insertPlayer(
  client: SupabaseClient,
  orgId: string,
  values: Record<string, unknown> = {},
): Promise<string> {
  const { data, error } = await client
    .from('players')
    .insert({ org_id: orgId, name: `選手-${crypto.randomUUID().slice(0, 6)}`, ...values })
    .select('id')
    .single();
  expect(error).toBeNull();
  return data!.id as string;
}

/**
 * 選手を物理削除する．利用者には物理削除の権限が無いので，user を操作者とするサーバーの処理として消す
 * （削除の操作の復元を確かめる準備用）
 */
async function deletePlayer(user: TestUser, id: string, operationId = crypto.randomUUID()): Promise<void> {
  const { data, error } = await serviceClient({
    'x-audit-actor': user.id,
    'x-audit-operation': operationId,
  })
    .from('players')
    .delete()
    .eq('id', id)
    .select('id');
  expect(error).toBeNull();
  expect(data).toEqual([{ id }]);
}

async function getPlayer(id: string): Promise<Record<string, unknown> | null> {
  const { data } = await admin.from('players').select('*').eq('id', id).maybeSingle();
  return data;
}

/** 復元とは無関係な比較のため，会の主要テーブルの全行をまとめて取る */
async function snapshot(orgId: string) {
  const [players, matches, templates, options, org] = await Promise.all([
    admin.from('players').select('*').eq('org_id', orgId).order('id'),
    admin.from('matches').select('*').eq('org_id', orgId).order('id'),
    admin.from('grade_templates').select('*').eq('org_id', orgId).order('id'),
    admin.from('grade_options').select('*').eq('org_id', orgId).order('id'),
    admin.from('organizations').select('*').eq('id', orgId).single(),
  ]);
  return {
    players: players.data,
    matches: matches.data,
    templates: templates.data,
    options: options.data,
    org: org.data,
  };
}

describe('復元の権限', () => {
  let opId = '';

  beforeAll(async () => {
    opId = crypto.randomUUID();
    await insertPlayer(opClient(master, opId), orgA);
  });

  it.each([
    ['viewer', () => viewer],
    ['editor', () => editor],
    ['他の会の master', () => outsider],
  ])('%s は restore_forbidden で拒否される（プレビュー・実行とも）', async (_label, getUser) => {
    const client = userClient(getUser());
    const before = await snapshot(orgA);
    const args = { p_mode: 'operation' as const, p_operation_id: opId, p_operation_user_id: master.id };

    const pv = await callRestore(client, orgA, { ...args, p_dry_run: true });
    expect(pv.error).not.toBeNull();
    expect(pv.error!.message).toContain('restore_forbidden');
    expect(pv.error!.code).toBe('42501');

    const run = await callRestore(client, orgA, { ...args, p_dry_run: false, p_expected_max_seq: 1e12 });
    expect(run.error).not.toBeNull();
    expect(run.error!.message).toContain('restore_forbidden');

    expect(await snapshot(orgA)).toEqual(before);
  });

  it('anon は関数を実行できない（permission denied）', async () => {
    const before = await snapshot(orgA);
    const { error } = await callRestore(anonClient(), orgA, {
      p_mode: 'operation',
      p_operation_id: opId,
      p_operation_user_id: master.id,
      p_dry_run: false,
      p_expected_max_seq: 1e12,
    });
    expect(error).not.toBeNull();
    expect(error!.code).toBe('42501');
    expect(error!.message).toMatch(/permission denied/);
    expect(await snapshot(orgA)).toEqual(before);
  });

  it.each([
    ['master', () => master],
    ['admin', () => adminUser],
  ])('%s はプレビューできる', async (_label, getUser) => {
    const p = await preview(
      orgA,
      { p_mode: 'operation', p_operation_id: opId, p_operation_user_id: master.id },
      getUser(),
    );
    expect(p.applied).toBe(false);
    expect(p.items).toHaveLength(1);
    expect(p.items[0]).toMatchObject({ table_name: 'players', kind: 'delete', status: 'ok' });
  });

  it('引数が不正なら restore_invalid_argument（モード不明・操作 ID なし・実行時の max_seq なし）', async () => {
    const client = userClient(master);
    const bad: (RestoreArgs & { p_dry_run: boolean; p_expected_max_seq?: number })[] = [
      { p_mode: 'bogus' as 'operation', p_dry_run: true },
      { p_mode: 'operation', p_dry_run: true },
      { p_mode: 'since', p_dry_run: true },
      { p_mode: 'operation', p_operation_id: opId, p_operation_user_id: master.id, p_dry_run: false },
    ];
    for (const args of bad) {
      const { error } = await callRestore(client, orgA, args);
      expect(error, JSON.stringify(args)).not.toBeNull();
      expect(error!.message).toContain('restore_invalid_argument');
    }
  });
});

describe('操作を選んで戻す', () => {
  it('プレビューは何も書き込まず（データ・audit_logs の件数とも不変），実行で操作の直前の状態に戻る', async () => {
    const pid = await insertPlayer(userClient(master), orgA, { name: '元の名前', rank: 'F' });
    const op = crypto.randomUUID();
    expect(
      (await opClient(editor, op).from('players').update({ name: '変更後', rank: 'A' }).eq('id', pid)).error,
    ).toBeNull();

    const args: RestoreArgs = { p_mode: 'operation', p_operation_id: op, p_operation_user_id: editor.id };
    const logCount = await countLogs(orgA);
    const before = await snapshot(orgA);
    const p = await preview(orgA, args);
    expect(p.applied).toBe(false);
    expect(p.applied_count).toBe(0);
    expect(p.operation_id).toBeNull();
    expect(p.items).toHaveLength(1);
    expect(p.items[0]).toMatchObject({ record_id: pid, kind: 'update', status: 'ok' });
    expect(p.items[0].target).toMatchObject({ name: '元の名前', rank: 'F' });
    expect(await countLogs(orgA)).toBe(logCount);
    expect(await snapshot(orgA)).toEqual(before);

    const { data, error } = await callRestore(userClient(master), orgA, {
      ...args,
      p_dry_run: false,
      p_expected_max_seq: p.max_seq,
    });
    expect(error).toBeNull();
    const result = data as RestoreResult;
    expect(result.applied).toBe(true);
    expect(result.applied_count).toBe(1);
    expect(result.operation_id).toMatch(/^[0-9a-f-]{36}$/);

    const player = await getPlayer(pid);
    expect(player).toMatchObject({ name: '元の名前', rank: 'F', updated_by: master.id });

    // 復元も 1 つの操作として，復元した人・restore_of 付きで記録される
    const logs = await logsOf(orgA, { recordId: pid });
    const last = logs[logs.length - 1];
    expect(last).toMatchObject({
      action: 'UPDATE',
      user_id: master.id,
      actor_type: 'user',
      operation_id: result.operation_id,
    });
    expect(last.restore_of).toEqual({ mode: 'operation', operation_id: op, user_id: editor.id });

    const { data: list } = await userClient(viewer).rpc('list_audit_operations', { p_org_id: orgA });
    const group = (list as { operation_id: string; restore_of: unknown }[]).find(
      (g) => g.operation_id === result.operation_id,
    );
    expect(group?.restore_of).toEqual({ mode: 'operation', operation_id: op, user_id: editor.id });
  });

  it('復元した操作をさらに戻すと復元を取り消せる（復元の復元）', async () => {
    const pid = await insertPlayer(userClient(master), orgA, { rank: 'F' });
    const op = crypto.randomUUID();
    await opClient(master, op).from('players').update({ rank: 'B' }).eq('id', pid);

    const { result: first } = await previewAndRun(orgA, {
      p_mode: 'operation',
      p_operation_id: op,
      p_operation_user_id: master.id,
    });
    expect((await getPlayer(pid))!.rank).toBe('F');

    const { result: second } = await previewAndRun(orgA, {
      p_mode: 'operation',
      p_operation_id: first.operation_id!,
      p_operation_user_id: master.id,
    });
    expect(second.applied_count).toBe(1);
    expect((await getPlayer(pid))!.rank).toBe('B');
  });

  it('作成の操作を戻すと行が消え，削除の操作を戻すと同じ ID・値で作り直される', async () => {
    const opInsert = crypto.randomUUID();
    const created = await insertPlayer(opClient(master, opInsert), orgA, { name: '作成取消' });
    await previewAndRun(orgA, { p_mode: 'operation', p_operation_id: opInsert, p_operation_user_id: master.id });
    expect(await getPlayer(created)).toBeNull();

    const victim = await insertPlayer(userClient(master), orgA, { name: '削除取消', rank: 'C', name_kana: 'さくじょ' });
    const original = await getPlayer(victim);
    const opDelete = crypto.randomUUID();
    await deletePlayer(editor, victim, opDelete);
    const { preview: p } = await previewAndRun(orgA, {
      p_mode: 'operation',
      p_operation_id: opDelete,
      p_operation_user_id: editor.id,
    });
    expect(p.items[0]).toMatchObject({ kind: 'insert', status: 'ok' });
    const restored = await getPlayer(victim);
    expect({ ...restored, updated_by: null }).toEqual({ ...original, updated_by: null });
  });

  it('操作の後に別の変更があった行は競合として既定でスキップし，上書き（force）を選んだときだけ戻す', async () => {
    const pid = await insertPlayer(userClient(master), orgA, { name: '競合前', rank: 'F' });
    const op1 = crypto.randomUUID();
    await opClient(editor, op1).from('players').update({ rank: 'A' }).eq('id', pid);
    await opClient(master, crypto.randomUUID()).from('players').update({ name: '後からの変更' }).eq('id', pid);
    const args: RestoreArgs = { p_mode: 'operation', p_operation_id: op1, p_operation_user_id: editor.id };

    const { preview: p, result } = await previewAndRun(orgA, args);
    expect(p.items[0]).toMatchObject({ status: 'conflict', reason: 'changed_after_operation' });
    expect(result.applied_count).toBe(0);
    expect(await getPlayer(pid)).toMatchObject({ name: '後からの変更', rank: 'A' });

    const { result: forced } = await previewAndRun(orgA, { ...args, p_force: true });
    expect(forced.applied_count).toBe(1);
    // 戻す先は操作の直前の行全体
    expect(await getPlayer(pid)).toMatchObject({ name: '競合前', rank: 'F' });
  });

  it('既に戻っている行は noop で何もしない', async () => {
    const pid = await insertPlayer(userClient(master), orgA, { rank: 'F' });
    const op = crypto.randomUUID();
    await opClient(master, op).from('players').update({ rank: 'A' }).eq('id', pid);
    await userClient(master).from('players').update({ rank: 'F' }).eq('id', pid);

    const { preview: p, result } = await previewAndRun(orgA, {
      p_mode: 'operation',
      p_operation_id: op,
      p_operation_user_id: master.id,
      p_force: true,
    });
    expect(p.items[0].status).toBe('noop');
    expect(result.applied_count).toBe(0);
  });

  it('同じ operation_id でも操作者が違う変更は戻さない（まとまりは操作者ごと）', async () => {
    const op = crypto.randomUUID();
    const mine = await insertPlayer(opClient(master, op), orgA);
    const others = await insertPlayer(opClient(editor, op), orgA);

    const { preview: p } = await previewAndRun(orgA, {
      p_mode: 'operation',
      p_operation_id: op,
      p_operation_user_id: master.id,
    });
    expect(p.items.map((i) => i.record_id)).toEqual([mine]);
    expect(await getPlayer(mine)).toBeNull();
    expect(await getPlayer(others)).not.toBeNull();
  });

  it('操作者なし（system）の操作は p_operation_user_id = NULL で戻せる', async () => {
    const op = crypto.randomUUID();
    const pid = await insertPlayer(serviceClient({ 'x-audit-operation': op }), orgA);
    const { result } = await previewAndRun(orgA, {
      p_mode: 'operation',
      p_operation_id: op,
      p_operation_user_id: null,
    });
    expect(result.applied_count).toBe(1);
    expect(await getPlayer(pid)).toBeNull();
  });

  it('メンバー（memberships）の変更は excluded で戻さない', async () => {
    const orgM = await newOrg('restore-members');
    await addMember(viewer.id, orgM, 'viewer');
    const op = crypto.randomUUID();
    const svc = serviceClient({ 'x-audit-actor': master.id, 'x-audit-operation': op });
    expect(
      (await svc.from('memberships').update({ role: 'editor' }).eq('org_id', orgM).eq('user_id', viewer.id)).error,
    ).toBeNull();
    const pid = await insertPlayer(svc, orgM);

    const { preview: p, result } = await previewAndRun(orgM, {
      p_mode: 'operation',
      p_operation_id: op,
      p_operation_user_id: master.id,
    });
    const member = p.items.find((i) => i.table_name === 'memberships');
    expect(member).toMatchObject({ status: 'excluded', reason: 'not_restorable_table' });
    expect(result.applied_count).toBe(1);
    expect(await getPlayer(pid)).toBeNull();
    const { data: m } = await admin
      .from('memberships')
      .select('role')
      .eq('org_id', orgM)
      .eq('user_id', viewer.id)
      .single();
    expect(m!.role).toBe('editor');
  });

  it('かるた会の名前・並び順の変更は戻さない（excluded: org_settings_not_restorable）', async () => {
    const orgS = await newOrg('restore-sort');
    const op = crypto.randomUUID();
    expect(
      (
        await opClient(master, op)
          .from('organizations')
          .update({ sort_order: ['rank', 'name', 'grade'], name: `renamed-${orgS}` })
          .eq('id', orgS)
      ).error,
    ).toBeNull();

    const { preview: p, result } = await previewAndRun(orgS, {
      p_mode: 'operation',
      p_operation_id: op,
      p_operation_user_id: master.id,
    });
    expect(p.items).toHaveLength(1);
    expect(p.items[0]).toMatchObject({
      table_name: 'organizations',
      status: 'excluded',
      reason: 'org_settings_not_restorable',
    });
    expect(result.applied_count).toBe(0);
    const { data: org } = await admin.from('organizations').select('*').eq('id', orgS).single();
    expect(org!.sort_order).toEqual(['rank', 'name', 'grade']);
    expect(org!.name).toBe(`renamed-${orgS}`);
  });
});

describe('日時を指定して戻す', () => {
  /** 会の最新 seq（これより後の最初のログの時刻を p_since にする） */
  async function lastSeq(orgId: string): Promise<number> {
    const logs = await logsOf(orgId);
    return logs.length ? logs[logs.length - 1].seq : 0;
  }
  async function firstCreatedAtAfter(orgId: string, seq: number): Promise<string> {
    const logs = (await logsOf(orgId)).filter((l) => l.seq > seq);
    expect(logs.length).toBeGreaterThan(0);
    return logs[0].created_at;
  }

  it('指定日時以降に追加された行は削除・変更された行は元に戻り，削除された行は作り直される', async () => {
    const org = await newOrg('restore-since');
    const client = userClient(master);
    const kept = await insertPlayer(client, org, { name: '既存選手', rank: 'C' });
    const removed = await insertPlayer(client, org, { name: '消される選手' });
    const untouched = await insertPlayer(client, org, { name: '触らない選手' });
    const base = await lastSeq(org);

    const added = await insertPlayer(client, org, { name: '後から追加' });
    await client.from('players').update({ name: '既存選手（改）', rank: 'A' }).eq('id', kept);
    await deletePlayer(master, removed);
    // 後から追加した選手を使う対戦（復元では対戦 → 選手の順に消す必要がある）
    const { data: match, error: mErr } = await client
      .from('matches')
      .insert({ org_id: org, date: '2026-12-10', match_no: 1, player1_id: kept, player2_id: added })
      .select('id')
      .single();
    expect(mErr).toBeNull();
    const since = await firstCreatedAtAfter(org, base);

    const { preview: p, result } = await previewAndRun(org, { p_mode: 'since', p_since: since });
    expect(p.items.every((i) => i.status === 'ok')).toBe(true);
    expect(result.applied_count).toBe(4);

    expect(await getPlayer(added)).toBeNull();
    const { data: m } = await admin.from('matches').select('id').eq('id', match!.id);
    expect(m).toEqual([]);
    expect(await getPlayer(kept)).toMatchObject({ name: '既存選手', rank: 'C' });
    expect(await getPlayer(removed)).toMatchObject({ name: '消される選手' });
    expect(await getPlayer(untouched)).toMatchObject({ name: '触らない選手' });

    const restoreLogs = (await logsOf(org)).filter((l) => l.operation_id === result.operation_id);
    expect(restoreLogs).toHaveLength(4);
    expect(restoreLogs.every((l) => (l.restore_of as { mode?: string })?.mode === 'since')).toBe(true);
  });

  it('同じ行が何度も変わっていても，指定日時の時点の状態に戻る', async () => {
    const org = await newOrg('restore-since-multi');
    const pid = await insertPlayer(userClient(master), org, { rank: 'F' });
    const base = await lastSeq(org);
    for (const rank of ['E', 'D', 'C']) {
      await userClient(master).from('players').update({ rank }).eq('id', pid);
    }
    const since = await firstCreatedAtAfter(org, base);
    const { result } = await previewAndRun(org, { p_mode: 'since', p_since: since });
    expect(result.applied_count).toBe(1);
    expect((await getPlayer(pid))!.rank).toBe('F');
  });

  it('保存期間（1 年）より前の日時は restore_too_old で拒否される', async () => {
    const tooOld = new Date(Date.now() - 366 * 24 * 60 * 60 * 1000).toISOString();
    const { error } = await callRestore(userClient(master), orgA, {
      p_mode: 'since',
      p_since: tooOld,
      p_dry_run: true,
    });
    expect(error).not.toBeNull();
    expect(error!.message).toContain('restore_too_old');

    const withinYear = new Date(Date.now() - 364 * 24 * 60 * 60 * 1000).toISOString();
    const ok = await callRestore(userClient(master), orgA, {
      p_mode: 'since',
      p_since: withinYear,
      p_dry_run: true,
    });
    expect(ok.error).toBeNull();
  });

  it('プレビュー後に会のどこかで変更があれば restore_stale で中止し，何も変えない', async () => {
    const org = await newOrg('restore-since-stale');
    const base = await lastSeq(org);
    const pid = await insertPlayer(userClient(master), org);
    const since = await firstCreatedAtAfter(org, base);
    const p = await preview(org, { p_mode: 'since', p_since: since });

    const other = await insertPlayer(userClient(master), org);
    const logCount = await countLogs(org);

    const { error } = await callRestore(userClient(master), org, {
      p_mode: 'since',
      p_since: since,
      p_dry_run: false,
      p_expected_max_seq: p.max_seq,
    });
    expect(error).not.toBeNull();
    expect(error!.message).toContain('restore_stale');
    expect(await getPlayer(pid)).not.toBeNull();
    expect(await getPlayer(other)).not.toBeNull();
    expect(await countLogs(org)).toBe(logCount);
  });
});

describe('区分テンプレート適用の復元', () => {
  /** /api/grade-templates/apply と同じ書き込みを 1 操作として行う */
  async function applyTemplate(orgId: string, op: string, oldTemplateId: string | null) {
    const c = opClient(master, op);
    if (oldTemplateId) {
      expect((await c.from('organizations').update({ grade_template_id: null }).eq('id', orgId)).error).toBeNull();
      expect((await c.from('grade_templates').delete().eq('id', oldTemplateId)).error).toBeNull();
    }
    const { data: t, error } = await c
      .from('grade_templates')
      .insert({ name: '新テンプレート', org_id: orgId })
      .select('id')
      .single();
    expect(error).toBeNull();
    const { data: opts, error: oErr } = await c
      .from('grade_options')
      .insert([
        { template_id: t!.id, label: '新区分1', sort_order: 1 },
        { template_id: t!.id, label: '新区分2', sort_order: 2 },
      ])
      .select('id');
    expect(oErr).toBeNull();
    expect((await c.from('organizations').update({ grade_template_id: t!.id }).eq('id', orgId)).error).toBeNull();
    expect((await c.from('players').update({ grade_option_id: null }).eq('org_id', orgId)).error).toBeNull();
    return { templateId: t!.id as string, optionIds: (opts ?? []).map((o) => o.id as string) };
  }

  it('置き換えの適用を戻すと，元のテンプレート・区分・かるた会の参照・選手の区分が戻り，新しいテンプレートは消える', async () => {
    const org = await newOrg('restore-template-replace');
    // 適用前の状態（service role で用意）
    const { data: t1 } = await admin
      .from('grade_templates')
      .insert({ name: '元テンプレート', org_id: org })
      .select('*')
      .single();
    const { data: o1 } = await admin
      .from('grade_options')
      .insert([
        { template_id: t1!.id, label: '元区分A', sort_order: 1 },
        { template_id: t1!.id, label: '元区分B', sort_order: 2 },
      ])
      .select('*');
    expect(o1).toHaveLength(2);
    expect((await admin.from('organizations').update({ grade_template_id: t1!.id }).eq('id', org)).error).toBeNull();
    const pid = await insertPlayer(admin, org, { grade_option_id: o1![0].id });
    const before = await snapshot(org);

    const op = crypto.randomUUID();
    const applied = await applyTemplate(org, op, t1!.id);
    expect((await getPlayer(pid))!.grade_option_id).toBeNull();

    const { preview: p, result } = await previewAndRun(org, {
      p_mode: 'operation',
      p_operation_id: op,
      p_operation_user_id: master.id,
    });
    expect(p.items.filter((i) => i.status !== 'ok')).toEqual([]);
    expect(result.applied).toBe(true);

    const after = await snapshot(org);
    expect(after.org!.grade_template_id).toBe(t1!.id);
    expect(after.templates).toEqual(before.templates);
    expect(after.options).toEqual(before.options);
    expect((await getPlayer(pid))!.grade_option_id).toBe(o1![0].id);
    const { data: gone } = await admin.from('grade_templates').select('id').eq('id', applied.templateId);
    expect(gone).toEqual([]);
    const { data: goneOpts } = await admin.from('grade_options').select('id').in('id', applied.optionIds);
    expect(goneOpts).toEqual([]);
  });

  it('新規の適用（元はテンプレートなし）を戻すと，テンプレートの参照が外れて適用時のテンプレートと区分が消える', async () => {
    const org = await newOrg('restore-template-new');
    const op = crypto.randomUUID();
    const applied = await applyTemplate(org, op, null);

    await previewAndRun(org, { p_mode: 'operation', p_operation_id: op, p_operation_user_id: master.id });

    const after = await snapshot(org);
    expect(after.org!.grade_template_id).toBeNull();
    expect(after.templates).toEqual([]);
    const { data: goneOpts } = await admin.from('grade_options').select('id').in('id', applied.optionIds);
    expect(goneOpts).toEqual([]);
  });

  it('並び順の変更は適用の復元と一緒でも戻らない', async () => {
    const org = await newOrg('restore-template-sort');
    const op = crypto.randomUUID();
    await opClient(master, op)
      .from('organizations')
      .update({ sort_order: ['grade', 'rank', 'name'] })
      .eq('id', org);
    await applyTemplate(org, op, null);

    const { preview: p } = await previewAndRun(org, {
      p_mode: 'operation',
      p_operation_id: op,
      p_operation_user_id: master.id,
    });
    const orgItem = p.items.find((i) => i.table_name === 'organizations');
    expect(orgItem?.reason).toBe('org_other_settings_kept');
    const { data } = await admin.from('organizations').select('*').eq('id', org).single();
    expect(data!.grade_template_id).toBeNull();
    expect(data!.sort_order).toEqual(['grade', 'rank', 'name']);
  });
});

describe('確認後の変更（TOCTOU）と失敗時の全体ロールバック', () => {
  it('プレビュー後に対象の行へ変更があれば restore_stale で中止する', async () => {
    const pid = await insertPlayer(userClient(master), orgA, { rank: 'F' });
    const op = crypto.randomUUID();
    await opClient(master, op).from('players').update({ rank: 'A' }).eq('id', pid);
    const args: RestoreArgs = { p_mode: 'operation', p_operation_id: op, p_operation_user_id: master.id };
    const p = await preview(orgA, args);

    await userClient(editor).from('players').update({ rank: 'B' }).eq('id', pid);

    const { error } = await callRestore(userClient(master), orgA, {
      ...args,
      p_force: true,
      p_dry_run: false,
      p_expected_max_seq: p.max_seq,
    });
    expect(error).not.toBeNull();
    expect(error!.message).toContain('restore_stale');
    expect((await getPlayer(pid))!.rank).toBe('B');
  });

  it('操作を選ぶ復元では，対象と無関係な行の変更があっても実行できる', async () => {
    const pid = await insertPlayer(userClient(master), orgA, { rank: 'F' });
    const op = crypto.randomUUID();
    await opClient(master, op).from('players').update({ rank: 'A' }).eq('id', pid);
    const args: RestoreArgs = { p_mode: 'operation', p_operation_id: op, p_operation_user_id: master.id };
    const p = await preview(orgA, args);

    await insertPlayer(userClient(editor), orgA);

    const { data, error } = await callRestore(userClient(master), orgA, {
      ...args,
      p_dry_run: false,
      p_expected_max_seq: p.max_seq,
    });
    expect(error).toBeNull();
    expect((data as RestoreResult).applied_count).toBe(1);
    expect((await getPlayer(pid))!.rank).toBe('F');
  });

  it('戻せない行（外部キー違反）があればプレビューで error を示し，実行は restore_failed で何も変えない', async () => {
    const op = crypto.randomUUID();
    const referenced = await insertPlayer(opClient(master, op), orgA, { name: '対戦あり' });
    const free = await insertPlayer(opClient(master, op), orgA, { name: '対戦なし' });
    const other = await insertPlayer(userClient(master), orgA);
    const { error: mErr } = await userClient(master)
      .from('matches')
      .insert({ org_id: orgA, date: '2026-12-11', match_no: 1, player1_id: referenced, player2_id: other });
    expect(mErr).toBeNull();
    const args: RestoreArgs = { p_mode: 'operation', p_operation_id: op, p_operation_user_id: master.id };

    const p = await preview(orgA, args);
    const byId = Object.fromEntries(p.items.map((i) => [i.record_id, i]));
    expect(byId[referenced]).toMatchObject({ status: 'error', reason: 'foreign_key_violation' });
    expect(byId[free]).toMatchObject({ status: 'ok' });

    const logCount = await countLogs(orgA);
    const before = await snapshot(orgA);
    const { error } = await callRestore(userClient(master), orgA, {
      ...args,
      p_dry_run: false,
      p_expected_max_seq: p.max_seq,
    });
    expect(error).not.toBeNull();
    expect(error!.message).toContain('restore_failed');
    expect(await getPlayer(free)).not.toBeNull();
    expect(await getPlayer(referenced)).not.toBeNull();
    expect(await snapshot(orgA)).toEqual(before);
    expect(await countLogs(orgA)).toBe(logCount);
  });
});

describe('他の会の行には触れない', () => {
  it.skipIf(!psqlAvailable)('会をまたいで移された行は，移動先・移動元のどちらの会から戻そうとしても forbidden で変わらない', async () => {
    const pid = await insertPlayer(userClient(master), orgA, { name: '移籍選手' });
    const op = crypto.randomUUID();
    // 付け替えを拒否するトリガー（reject_org_id_change）が入る前の履歴を再現する．トリガーを動かさずに移し，
    // 当時の監査トリガーと同じく，両方の会にログ（操作者なし）を残す
    psql(`
      BEGIN;
      SET LOCAL session_replication_role = 'replica';
      WITH old AS (
        SELECT to_jsonb(p) AS data FROM public.players p WHERE p.id = '${pid}'
      ), moved AS (
        UPDATE public.players p SET org_id = '${orgB}' WHERE p.id = '${pid}' RETURNING to_jsonb(p) AS data
      )
      INSERT INTO public.audit_logs (org_id, action, table_name, record_id, old_data, new_data, operation_id, actor_type)
      SELECT org.id, 'UPDATE', 'players', '${pid}', old.data, moved.data, '${op}', 'system'
      FROM old, moved, unnest(ARRAY['${orgA}', '${orgB}']::uuid[]) AS org(id);
      COMMIT;
    `);
    expect((await logsOf(orgA, { recordId: pid })).map((l) => l.action)).toEqual(['INSERT', 'UPDATE']);
    expect((await logsOf(orgB, { recordId: pid })).map((l) => l.action)).toEqual(['UPDATE']);

    const args: RestoreArgs = { p_mode: 'operation', p_operation_id: op, p_operation_user_id: null };
    // 移動先（orgB）の master: 戻す先（old_data）の org_id が他の会
    const { preview: pB, result: rB } = await previewAndRun(orgB, args, outsider);
    expect(pB.items[0]).toMatchObject({ record_id: pid, status: 'forbidden', reason: 'other_org' });
    expect(rB.applied_count).toBe(0);
    // 移動元（orgA）の master: 現在の行の org_id が他の会
    const { preview: pA, result: rA } = await previewAndRun(orgA, args, master);
    expect(pA.items[0]).toMatchObject({ record_id: pid, status: 'forbidden', reason: 'other_org' });
    expect(rA.applied_count).toBe(0);

    expect(await getPlayer(pid)).toMatchObject({ org_id: orgB, name: '移籍選手' });
  });

  it('他の会の操作 ID を指定しても，自分の会のログしか対象にならない', async () => {
    const op = crypto.randomUUID();
    const pid = await insertPlayer(opClient(master, op), orgA);
    const p = await preview(orgB, { p_mode: 'operation', p_operation_id: op, p_operation_user_id: master.id }, outsider);
    expect(p.items).toEqual([]);
    expect(await getPlayer(pid)).not.toBeNull();
  });
});
