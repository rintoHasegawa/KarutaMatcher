// @vitest-environment node
/**
 * API を直接叩くと通っていた操作の再発防止テスト（ローカル Supabase の実 DB を叩く）。
 *
 * 仕様: SPEC_02「権限ごとの操作範囲」「権限を守る仕組み」「マルチテナント」
 * 対象: supabase/migrations/20261225154126_access_least_privilege.sql
 *   - ほかの会の選手を指す対戦・休み・出欠の回答は作れない（service role でも）
 *   - editor・viewer は，ほかのメンバーの権限を読めない
 *   - list_member_player_names は，名前だけを会のメンバーにだけ返す
 *   - 共有の区分テンプレート・区分は，どの会の master も書き換えられない
 *
 * 次のものは access_matrix.test.ts の総当たりで確かめる: editor による区分テンプレートの追加・削除，
 * editor による選手の物理削除，行の会の付け替え，AI クライアントによる回答用 URL・招待の読み取り。
 *
 * 前提: ローカルスタックが起動していること。
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  addMember,
  admin,
  anonClient,
  createOrg,
  userClient,
  type TestUser,
} from './audit-test-helpers';
import { Fixtures, SETUP_TIMEOUT_MS, insertPlayer, oauthClient } from './mcp-write-test-helpers';

type Row = Record<string, unknown>;

const DATE = '2026-12-25';
const fx = new Fixtures();

let orgA = '';
let orgB = '';
let master: TestUser; // orgA の master
let editor: TestUser; // orgA の editor
let viewer: TestUser; // orgA の viewer
let dualEditor: TestUser; // orgA・orgB の両方の editor
let outsider: TestUser; // orgB の master．orgA には所属しない
let ownPlayers: string[] = []; // orgA の選手
let foreignPlayer = ''; // orgB の選手

let matchNo = 0;
const nextMatchNo = () => (matchNo += 1);

beforeAll(async () => {
  orgA = await createOrg('hardening-a');
  fx.orgIds.push(orgA);
  orgB = await createOrg('hardening-b');
  fx.orgIds.push(orgB);
  master = await fx.user('hardening-master');
  editor = await fx.user('hardening-editor');
  viewer = await fx.user('hardening-viewer');
  dualEditor = await fx.user('hardening-dual');
  outsider = await fx.user('hardening-outsider');
  await addMember(master.id, orgA, 'master');
  await addMember(editor.id, orgA, 'editor');
  await addMember(viewer.id, orgA, 'viewer');
  await addMember(dualEditor.id, orgA, 'editor');
  await addMember(dualEditor.id, orgB, 'editor');
  await addMember(outsider.id, orgB, 'master');
  ownPlayers = [
    await insertPlayer(orgA, { name: '自会一郎' }),
    await insertPlayer(orgA, { name: '自会二郎' }),
  ];
  foreignPlayer = await insertPlayer(orgB, { name: '他会太郎' });
}, SETUP_TIMEOUT_MS);

afterAll(async () => {
  await fx.cleanup();
}, SETUP_TIMEOUT_MS);

describe('ほかの会の選手を指す行', () => {
  /** 両方の会に書き込める人と，RLS を通らない service role でも拒否される */
  const writers: [string, () => SupabaseClient][] = [
    ['editor', () => userClient(editor)],
    ['両方の会の editor', () => userClient(dualEditor)],
    ['service role', () => admin],
  ];

  async function readRow(table: string, id: string): Promise<Row | null> {
    const { data, error } = await admin.from(table).select('*').eq('id', id).maybeSingle();
    expect(error).toBeNull();
    return data;
  }

  /** 正しい行は通り，column をほかの会の選手にした追加・変更は外部キー違反で拒否される */
  async function expectForeignPlayerRejected(
    client: SupabaseClient,
    table: string,
    row: () => Row,
    column: string,
  ): Promise<void> {
    const fkey = expect.stringContaining(`"${table}_${column}_fkey"`);
    const rejectedId = crypto.randomUUID();
    const inserted = await client
      .from(table)
      .insert({ ...row(), id: rejectedId, [column]: foreignPlayer });
    expect(inserted.error).toMatchObject({ code: '23503', message: fkey });
    expect(await readRow(table, rejectedId)).toBeNull();

    // 同じ形の正しい行は追加できる（拒否の理由がほかに無い）
    const id = crypto.randomUUID();
    expect((await client.from(table).insert({ ...row(), id })).error).toBeNull();
    const before = await readRow(table, id);
    const updated = await client
      .from(table)
      .update({ [column]: foreignPlayer })
      .eq('id', id);
    expect(updated.error).toMatchObject({ code: '23503', message: fkey });
    expect(await readRow(table, id)).toEqual(before);
  }

  describe.each(writers)('%s', (_label, client) => {
    it.each(['player1_id', 'player2_id', 'winner_id'])(
      '対戦の %s には指定できない',
      async (column) => {
        const row = () => ({
          org_id: orgA,
          date: DATE,
          match_no: nextMatchNo(),
          player1_id: ownPlayers[0],
          player2_id: ownPlayers[1],
        });
        await expectForeignPlayerRejected(client(), 'matches', row, column);
      },
    );

    it('休みの player_id には指定できない', async () => {
      const row = () => ({
        org_id: orgA,
        date: DATE,
        match_no: nextMatchNo(),
        player_id: ownPlayers[0],
      });
      await expectForeignPlayerRejected(client(), 'match_rests', row, 'player_id');
    });
  });

  it('出欠の回答の player_id には指定できない（書き込めるのは service role だけ）', async () => {
    const sheet = await admin
      .from('attendance_sheets')
      .insert({ org_id: orgA, source: 'app', title: '出欠' })
      .select('id')
      .single();
    expect(sheet.error).toBeNull();
    const row = () => ({
      org_id: orgA,
      sheet_id: sheet.data!.id,
      source_member_id: `app:${crypto.randomUUID()}`,
      position: 0,
      name: '回答者',
      name_key: '回答者',
      answers: [],
      player_id: ownPlayers[0],
    });
    await expectForeignPlayerRejected(admin, 'attendance_responses', row, 'player_id');
  });
});

describe('メンバーの権限（memberships）の読み取り', () => {
  const roleRows = (rows: { user_id: string; role: string }[] | null) =>
    (rows ?? []).map((r) => `${r.user_id}:${r.role}`).sort();

  it('master は会の全員分を読める', async () => {
    const { data, error } = await userClient(master)
      .from('memberships')
      .select('user_id, role')
      .eq('org_id', orgA);
    expect(error).toBeNull();
    expect(roleRows(data)).toEqual(
      [
        `${master.id}:master`,
        `${editor.id}:editor`,
        `${viewer.id}:viewer`,
        `${dualEditor.id}:editor`,
      ].sort(),
    );
  });

  it.each<[string, () => TestUser, string]>([
    ['editor', () => editor, 'editor'],
    ['viewer', () => viewer, 'viewer'],
  ])('%s は自分の行だけを読め，ロールで絞り込んでもほかの人は出ない', async (_l, user, role) => {
    const from = () => userClient(user()).from('memberships');
    const own = [`${user().id}:${role}`];
    const all = await from().select('user_id, role').eq('org_id', orgA);
    expect(all.error).toBeNull();
    expect(roleRows(all.data)).toEqual(own);

    const masters = await from().select('id').eq('org_id', orgA).eq('role', 'master');
    expect(masters.error).toBeNull();
    expect(masters.data).toEqual([]);

    // かるた会から埋め込みで読んでも同じ
    const embedded = await userClient(user())
      .from('organizations')
      .select('memberships(user_id, role)')
      .eq('id', orgA)
      .single();
    expect(embedded.error).toBeNull();
    expect(roleRows(embedded.data!.memberships)).toEqual(own);
  });

  it('会の外の人には 1 行も見えない', async () => {
    const { data, error } = await userClient(outsider)
      .from('memberships')
      .select('user_id')
      .eq('org_id', orgA);
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });
});

describe('list_member_player_names（メンバーの選手名）', () => {
  const names = (client: SupabaseClient, orgId = orgA) =>
    client.rpc('list_member_player_names', { p_org_id: orgId });

  beforeAll(async () => {
    const { error } = await admin
      .from('memberships')
      .update({ player_id: ownPlayers[0] })
      .eq('org_id', orgA)
      .eq('user_id', editor.id);
    expect(error).toBeNull();
  });

  it.each<[string, () => TestUser]>([
    ['viewer', () => viewer],
    ['editor', () => editor],
    ['master', () => master],
  ])('%s は全員分の ID と選手名だけを得る（権限は返らない）', async (_label, user) => {
    const { data, error } = await names(userClient(user()));
    expect(error).toBeNull();
    const byId = (a: { user_id: string }, b: { user_id: string }) =>
      a.user_id < b.user_id ? -1 : 1;
    // 行全体を比べる（ほかの項目があれば落ちる）
    expect([...data].sort(byId)).toEqual(
      [
        { user_id: master.id, player_name: null },
        { user_id: editor.id, player_name: '自会一郎' },
        { user_id: viewer.id, player_name: null },
        { user_id: dualEditor.id, player_name: null },
      ].sort(byId),
    );
  });

  it('会の外の人は 0 行になる', async () => {
    const { data, error } = await names(userClient(outsider));
    expect(error).toBeNull();
    expect(data).toEqual([]);
    // 自分の会のものは得られる（0 行なのは，会の外の人だから）
    expect((await names(userClient(outsider), orgB)).data).toHaveLength(2);
  });

  it('未ログイン（anon）は権限エラーになる', async () => {
    const { data, error } = await names(anonClient());
    expect(error?.code).toBe('42501');
    expect(data).toBeNull();
  });
});

describe('共有の区分テンプレート（org_id が NULL）', () => {
  let templateId = '';
  let optionId = '';

  beforeAll(async () => {
    const template = await admin
      .from('grade_templates')
      .insert({ org_id: null, name: `hardening-${crypto.randomUUID().slice(0, 8)}` })
      .select('id')
      .single();
    expect(template.error).toBeNull();
    templateId = template.data!.id;
    const option = await admin
      .from('grade_options')
      .insert({ template_id: templateId, label: '共有区分', sort_order: 0 })
      .select('id')
      .single();
    expect(option.error).toBeNull();
    optionId = option.data!.id;
  });

  afterAll(async () => {
    await admin.from('grade_templates').delete().eq('id', templateId);
  });

  const snapshot = async () =>
    (
      await admin
        .from('grade_templates')
        .select('*, grade_options(*)')
        .eq('id', templateId)
        .single()
    ).data;

  it('master は読めるが，追加・変更・削除はできない', async () => {
    const client = userClient(master);
    const before = await snapshot();
    const read = await client.from('grade_options').select('label').eq('template_id', templateId);
    expect(read.data).toEqual([{ label: '共有区分' }]);

    const name = `hardening-shared-${crypto.randomUUID()}`;
    const added = await client.from('grade_templates').insert({ org_id: null, name });
    expect(added.error?.code).toBe('42501');
    expect((await admin.from('grade_templates').select('id').eq('name', name)).data).toEqual([]);

    const option = await client
      .from('grade_options')
      .insert({ template_id: templateId, label: '追加', sort_order: 1 });
    expect(option.error?.code).toBe('42501');
    const updated = await client
      .from('grade_options')
      .update({ label: '変更後' })
      .eq('id', optionId)
      .select('id');
    expect(updated.data).toEqual([]);
    const deletedOption = await client
      .from('grade_options')
      .delete()
      .eq('id', optionId)
      .select('id');
    expect(deletedOption.data).toEqual([]);
    const deleted = await client.from('grade_templates').delete().eq('id', templateId).select('id');
    expect(deleted.data).toEqual([]);

    expect(await snapshot()).toEqual(before);
  });

  it('未ログイン（anon）は読めない', async () => {
    const { data, error } = await anonClient().from('grade_templates').select('id');
    expect(error?.code).toBe('42501');
    expect(data).toBeNull();
  });
});

describe('AI クライアント（OAuth のトークン）が読めないもの', () => {
  it('master の同意があっても，回答用 URL のトークンと招待は，絞り込みなしでも 0 行になる', async () => {
    const sheet = await admin
      .from('attendance_sheets')
      .insert({ org_id: orgA, source: 'app', title: '回答用 URL' })
      .select('id')
      .single();
    const link = await admin.from('attendance_answer_links').insert({
      sheet_id: sheet.data!.id,
      org_id: orgA,
      token: 'a'.repeat(43),
      token_hash: crypto.randomUUID().replaceAll('-', '').repeat(2),
    });
    expect(link.error).toBeNull();
    const invitation = await admin.from('invitations').insert({
      org_id: orgA,
      email: `hardening-${crypto.randomUUID()}@example.test`,
      invited_by: master.id,
    });
    expect(invitation.error).toBeNull();

    const read = async (client: SupabaseClient) => ({
      token: (await client.from('attendance_answer_links').select('token')).data,
      email: (await client.from('invitations').select('email')).data,
      // 出欠表から埋め込みで読む
      embedded: (
        await client
          .from('attendance_sheets')
          .select('attendance_answer_links(token)')
          .eq('id', sheet.data!.id)
          .single()
      ).data,
    });
    const { accessToken } = await fx.connect(master);
    const byAi = await read(oauthClient(accessToken));
    expect(byAi.token).toEqual([]);
    expect(byAi.email).toEqual([]);
    expect(byAi.embedded).toEqual({ attendance_answer_links: [] });

    // 本人のログインでは読める（0 行なのは，行が無いからではない）
    const byLogin = await read(userClient(master));
    expect(byLogin.token).toHaveLength(1);
    expect(byLogin.email).toHaveLength(1);
    expect(byLogin.embedded).toEqual({ attendance_answer_links: [{ token: 'a'.repeat(43) }] });
  });
});
