// @vitest-environment node
/**
 * アプリの出欠表（回答用 URL・ログインしない回答）の統合テスト（ローカル Supabase の実 DB を叩く）。
 *
 * 仕様: Issue #274．SPEC_01「アプリの出欠表」「attendance_answer_links」「attendance_choices」「audit_logs」，
 *       SPEC_02「出欠の回答用 URL（ログインしない回答）」「出欠表」・権限表．
 *   - attendance_answer_links: SELECT は editor 以上（viewer・未ログインには見せない）．INSERT・UPDATE は master 以上．DELETE は誰にも許さない．
 *     他のかるた会からは読めない．変更履歴（audit_logs）には記録しない（viewer も読めるため）
 *   - save_app_attendance_choices / save_attendance_response: service role だけが呼べる（anon・authenticated からは呼べない）
 *   - save_attendance_response: 同じ名前（name_key）の回答は上書き．出欠表の候補でない ID は attendance_choices_changed．
 *     回答者 ID は 'app:' + 乱数．回答は変更履歴に操作者無し（システム）で残る
 *   - save_app_attendance_choices: 候補の position は付けた後に変えない．消した候補の添字の回答は未回答（0）に戻す．
 *     新しい候補は今ある最後の position の後ろに足す
 *   - 同時編集（Issue #415）: p_expected（編集を始めたときの名前・候補）が今の内容と違えば，何も変えずに
 *     attendance_sheet_changed．回答は比べない．省略・NULL なら比べない
 *   - 回答の指定（Issue #415）: p_response_id の回答がその出欠表・かるた会のものでなければ attendance_response_not_found，
 *     変えた名前（name_key）の回答がほかにあれば attendance_name_taken
 *
 * 前提: `supabase start` でローカルスタックが起動し，20261218075833_in_app_attendance.sql と
 *       20261225160903_attendance_edit_conflict.sql が適用済みであること。
 */
import { createHash, randomBytes } from 'node:crypto';

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import {
  addMember,
  admin,
  anonClient,
  cleanupOrgs,
  createOrg,
  createTestUser,
  deleteUsers,
  logsOf,
  psql,
  psqlAvailable,
  userClient,
  type TestUser,
} from './audit-test-helpers';

const MAX_RESPONDENTS = 300;

let orgA = '';
let orgB = '';
const orgs: string[] = [];

let admin_: TestUser;
let master: TestUser;
let editor: TestUser;
let viewer: TestUser;
let outsider: TestUser; // orgB の master．orgA には所属しない

let appSheet = '';
let chouseisanSheet = '';
let otherOrgSheet = '';
let choice0 = '';
let choice1 = '';
let playerA = '';
let playerB = '';

function newToken(): { token: string; token_hash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, token_hash: createHash('sha256').update(token).digest('hex') };
}

async function createAppSheet(orgId: string, title: string): Promise<string> {
  const { data, error } = await admin
    .from('attendance_sheets')
    .insert({ org_id: orgId, source: 'app', source_hash: null, title })
    .select('id')
    .single();
  expect(error).toBeNull();
  return data!.id as string;
}

async function createPlayer(orgId: string, name: string): Promise<string> {
  const { data, error } = await admin.from('players').insert({ org_id: orgId, name }).select('id').single();
  expect(error).toBeNull();
  return data!.id as string;
}

type ChoiceArg = { id: string | null; label: string; date: string; time_label: string | null };

type ExpectedArg = { title: string; choices: { id: string; date: string; time_label: string | null }[] };

/** expected を省略すると p_expected を付けずに呼ぶ（4 引数の呼び出し） */
function saveChoices(
  orgId: string,
  sheetId: string,
  title: string,
  choices: ChoiceArg[],
  client = admin,
  expected?: ExpectedArg | null,
) {
  return client.rpc('save_app_attendance_choices', {
    p_org_id: orgId,
    p_sheet_id: sheetId,
    p_title: title,
    p_choices: choices,
    ...(expected !== undefined && { p_expected: expected }),
  });
}

function saveResponse(
  args: {
    orgId: string;
    sheetId: string;
    responseId?: string | null;
    name: string;
    nameKey?: string;
    comment?: string | null;
    answers: Record<string, number>;
    playerId?: string | null;
    max?: number;
  },
  client = admin,
) {
  return client.rpc('save_attendance_response', {
    p_org_id: args.orgId,
    p_sheet_id: args.sheetId,
    p_response_id: args.responseId ?? null,
    p_name: args.name,
    p_name_key: args.nameKey ?? args.name,
    p_comment: args.comment ?? null,
    p_answers: args.answers,
    p_player_id: args.playerId ?? null,
    p_max_respondents: args.max ?? MAX_RESPONDENTS,
  });
}

async function choicesOf(sheetId: string) {
  const { data, error } = await admin
    .from('attendance_choices')
    .select('id, position, label, date, time_label')
    .eq('sheet_id', sheetId)
    .order('position');
  expect(error).toBeNull();
  return data ?? [];
}

async function responsesOf(sheetId: string) {
  const { data, error } = await admin
    .from('attendance_responses')
    .select('id, source_member_id, position, name, name_key, comment, answers, player_id')
    .eq('sheet_id', sheetId)
    .order('position');
  expect(error).toBeNull();
  return data ?? [];
}

beforeAll(async () => {
  orgA = await createOrg('app-att-a');
  orgB = await createOrg('app-att-b');
  orgs.push(orgA, orgB);
  [admin_, master, editor, viewer, outsider] = await Promise.all([
    createTestUser('app-att-admin'),
    createTestUser('app-att-master'),
    createTestUser('app-att-editor'),
    createTestUser('app-att-viewer'),
    createTestUser('app-att-outsider'),
  ]);
  await addMember(admin_.id, orgA, 'admin');
  await addMember(master.id, orgA, 'master');
  await addMember(editor.id, orgA, 'editor');
  await addMember(viewer.id, orgA, 'viewer');
  await addMember(outsider.id, orgB, 'master');

  appSheet = await createAppSheet(orgA, '2027年1月の練習');
  otherOrgSheet = await createAppSheet(orgB, '他の会の練習');
  const { data: cs, error: csError } = await admin
    .from('attendance_sheets')
    .insert({ org_id: orgA, source: 'chouseisan', source_hash: 'abcdefabcdefabcdefabcdefabcdefab', title: '調整さん' })
    .select('id')
    .single();
  expect(csError).toBeNull();
  chouseisanSheet = cs!.id as string;

  expect(
    (
      await saveChoices(orgA, appSheet, '2027年1月の練習', [
        { id: null, label: '1/6(水) 18:00-21:00', date: '2027-01-06', time_label: '18:00-21:00' },
        { id: null, label: '1/13(水)', date: '2027-01-13', time_label: null },
      ])
    ).error,
  ).toBeNull();
  const choices = await choicesOf(appSheet);
  choice0 = choices.find((c) => c.position === 0)!.id as string;
  choice1 = choices.find((c) => c.position === 1)!.id as string;

  playerA = await createPlayer(orgA, `出欠アプリ選手A-${crypto.randomUUID().slice(0, 6)}`);
  playerB = await createPlayer(orgB, `出欠アプリ選手B-${crypto.randomUUID().slice(0, 6)}`);

  const linkA = newToken();
  const linkB = newToken();
  expect(
    (await admin.from('attendance_answer_links').insert({ sheet_id: appSheet, org_id: orgA, ...linkA })).error,
  ).toBeNull();
  expect(
    (await admin.from('attendance_answer_links').insert({ sheet_id: otherOrgSheet, org_id: orgB, ...linkB })).error,
  ).toBeNull();
}, 60000);

afterAll(async () => {
  // 出欠表を消すと候補・回答・回答用 URL も CASCADE で消える
  await cleanupOrgs(orgs);
  await deleteUsers([admin_, master, editor, viewer, outsider].filter(Boolean).map((u) => u.id));
}, 60000);

describe('attendance_answer_links の RLS（閲覧）', () => {
  it('未ログイン（anon）は読めない', async () => {
    const { data, error } = await anonClient().from('attendance_answer_links').select('token');
    // 権限を取り上げているので 42501．エラーにならない場合でも 0 行であること
    if (error) expect(error.code).toBe('42501');
    else expect(data).toEqual([]);
  });

  it('viewer は自分の会の回答用 URL も読めない', async () => {
    const { data, error } = await userClient(viewer).from('attendance_answer_links').select('token').eq('org_id', orgA);
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it.each([
    ['editor', () => editor],
    ['master', () => master],
    ['admin', () => admin_],
  ] as const)('%s は自分の会の回答用 URL を読める', async (_label, getUser) => {
    const { data, error } = await userClient(getUser())
      .from('attendance_answer_links')
      .select('sheet_id, token, token_hash')
      .eq('org_id', orgA);
    expect(error).toBeNull();
    expect(data).toHaveLength(1);
    expect(data![0].sheet_id).toBe(appSheet);
    expect(data![0].token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('他のかるた会の回答用 URL は読めない（master でも）', async () => {
    // dev seed のトリガーで共有のテストかるた会にも自動参加するため，このテストの会に絞る
    const { data, error } = await userClient(outsider)
      .from('attendance_answer_links')
      .select('sheet_id')
      .in('org_id', [orgA, orgB]);
    expect(error).toBeNull();
    expect(data!.map((r) => r.sheet_id)).toEqual([otherOrgSheet]);

    const { data: fromA } = await userClient(master).from('attendance_answer_links').select('sheet_id').eq('org_id', orgB);
    expect(fromA).toEqual([]);
  });
});

describe('attendance_answer_links の RLS（書き込み）', () => {
  it('editor は作れない・作り直せない・消せない', async () => {
    const sheet = await createAppSheet(orgA, 'editor 書き込み');
    const ed = userClient(editor);

    const ins = await ed.from('attendance_answer_links').insert({ sheet_id: sheet, org_id: orgA, ...newToken() });
    expect(ins.error).not.toBeNull();

    // 既存の行（admin で作る）を editor が書き換え・削除しようとしても変わらない
    const original = newToken();
    expect((await admin.from('attendance_answer_links').insert({ sheet_id: sheet, org_id: orgA, ...original })).error).toBeNull();
    await ed.from('attendance_answer_links').update(newToken()).eq('sheet_id', sheet);
    await ed.from('attendance_answer_links').delete().eq('sheet_id', sheet);

    const { data } = await admin.from('attendance_answer_links').select('token').eq('sheet_id', sheet);
    expect(data).toEqual([{ token: original.token }]);
    await admin.from('attendance_sheets').delete().eq('id', sheet);
  });

  it('viewer・未ログインは作れない', async () => {
    const sheet = await createAppSheet(orgA, 'viewer 書き込み');
    expect(
      (await userClient(viewer).from('attendance_answer_links').insert({ sheet_id: sheet, org_id: orgA, ...newToken() }))
        .error,
    ).not.toBeNull();
    expect(
      (await anonClient().from('attendance_answer_links').insert({ sheet_id: sheet, org_id: orgA, ...newToken() })).error,
    ).not.toBeNull();
    const { count } = await admin
      .from('attendance_answer_links')
      .select('sheet_id', { count: 'exact', head: true })
      .eq('sheet_id', sheet);
    expect(count).toBe(0);
    await admin.from('attendance_sheets').delete().eq('id', sheet);
  });

  it('master は作る・作り直すことができる．URL だけを消す権限は無い（出欠表の削除で消える）', async () => {
    const sheet = await createAppSheet(orgA, 'master 書き込み');
    const m = userClient(master);
    const first = newToken();
    const second = newToken();

    expect((await m.from('attendance_answer_links').insert({ sheet_id: sheet, org_id: orgA, ...first })).error).toBeNull();
    expect((await m.from('attendance_answer_links').update(second).eq('sheet_id', sheet)).error).toBeNull();
    const { data } = await admin.from('attendance_answer_links').select('token').eq('sheet_id', sheet);
    expect(data).toEqual([{ token: second.token }]);

    const deleted = await m.from('attendance_answer_links').delete().eq('sheet_id', sheet);
    expect(deleted.error?.code).toBe('42501');
    const links = () => admin.from('attendance_answer_links').select('token').eq('sheet_id', sheet);
    expect((await links()).data).toEqual([{ token: second.token }]);

    expect((await m.from('attendance_sheets').delete().eq('id', sheet)).error).toBeNull();
    expect((await links()).data).toEqual([]);
  });

  it('master でも他のかるた会の出欠表の回答用 URL は作れない', async () => {
    const { error } = await userClient(outsider)
      .from('attendance_answer_links')
      .insert({ sheet_id: appSheet, org_id: orgA, ...newToken() });
    expect(error).not.toBeNull();
  });

  it('トークン・ハッシュの形が違えば保存できない（CHECK 制約）', async () => {
    const sheet = await createAppSheet(orgA, '形の検査');
    const good = newToken();
    const badToken = await admin
      .from('attendance_answer_links')
      .insert({ sheet_id: sheet, org_id: orgA, token: 'short', token_hash: good.token_hash });
    expect(badToken.error?.code).toBe('23514');
    const badHash = await admin
      .from('attendance_answer_links')
      .insert({ sheet_id: sheet, org_id: orgA, token: good.token, token_hash: 'XYZ' });
    expect(badHash.error?.code).toBe('23514');
    await admin.from('attendance_sheets').delete().eq('id', sheet);
  });

  it('出欠表を消すと回答用 URL も消える', async () => {
    const sheet = await createAppSheet(orgA, '削除で消える');
    expect((await admin.from('attendance_answer_links').insert({ sheet_id: sheet, org_id: orgA, ...newToken() })).error).toBeNull();
    await admin.from('attendance_sheets').delete().eq('id', sheet);
    const { count } = await admin
      .from('attendance_answer_links')
      .select('sheet_id', { count: 'exact', head: true })
      .eq('sheet_id', sheet);
    expect(count).toBe(0);
  });
});

describe('保存の DB 関数の実行権限', () => {
  const callers = [
    ['未ログイン（anon）', () => anonClient()],
    ['viewer', () => userClient(viewer)],
    ['editor', () => userClient(editor)],
    ['master', () => userClient(master)],
    ['admin', () => userClient(admin_)],
  ] as const;

  it.each(callers)('%s は save_attendance_response を呼べない', async (_label, getClient) => {
    const { error } = await saveResponse(
      { orgId: orgA, sheetId: appSheet, name: '乗っ取り', answers: { [choice0]: 1 } },
      getClient(),
    );
    expect(error).not.toBeNull();
    expect(error!.code).toBe('42501');
  });

  it.each(callers)('%s は save_app_attendance_choices を呼べない', async (_label, getClient) => {
    const { error } = await saveChoices(orgA, appSheet, '乗っ取り', [], getClient());
    expect(error).not.toBeNull();
    expect(error!.code).toBe('42501');
  });

  it.each(callers)('%s は p_expected を付けても save_app_attendance_choices を呼べない', async (_label, getClient) => {
    const { error } = await saveChoices(orgA, appSheet, '乗っ取り', [], getClient(), {
      title: '2027年1月の練習',
      choices: [
        { id: choice0, date: '2027-01-06', time_label: '18:00-21:00' },
        { id: choice1, date: '2027-01-13', time_label: null },
      ],
    });
    expect(error?.code).toBe('42501');
  });

  it('呼べなかった呼び出しでは何も変わらない', async () => {
    const { data } = await admin.from('attendance_sheets').select('title').eq('id', appSheet).single();
    expect(data!.title).toBe('2027年1月の練習');
    expect((await choicesOf(appSheet)).map((c) => c.id).sort()).toEqual([choice0, choice1].sort());
    expect((await responsesOf(appSheet)).filter((r) => r.name === '乗っ取り')).toEqual([]);
  });

  it.skipIf(!psqlAvailable)('EXECUTE 権限は service_role だけにある（PUBLIC・anon・authenticated に無い）', () => {
    for (const sig of [
      'public.save_attendance_response(uuid, uuid, uuid, text, text, text, jsonb, uuid, integer)',
      'public.save_app_attendance_choices(uuid, uuid, text, jsonb, jsonb)',
    ]) {
      const out = psql(
        `select has_function_privilege('anon', '${sig}', 'EXECUTE'),
                has_function_privilege('authenticated', '${sig}', 'EXECUTE'),
                has_function_privilege('service_role', '${sig}', 'EXECUTE');`,
      );
      expect(out).toBe('f|f|t');
      const acl = psql(`select proacl::text from pg_proc where oid = '${sig}'::regprocedure;`);
      expect(acl).not.toMatch(/[{,]=X/);
    }
  });

  it.skipIf(!psqlAvailable)('save_app_attendance_choices は 1 つだけ（引数の違う古い関数が残っていない）', () => {
    expect(psql(`select count(*) from pg_proc where proname = 'save_app_attendance_choices';`)).toBe('1');
  });

  it.skipIf(!psqlAvailable)('attendance_answer_links の権限が anon に無い', () => {
    const out = psql(
      `select has_table_privilege('anon', 'public.attendance_answer_links', 'SELECT'),
              has_table_privilege('anon', 'public.attendance_answer_links', 'INSERT');`,
    );
    expect(out).toBe('f|f');
  });
});

describe('save_attendance_response（service role）', () => {
  it('回答を足し，回答者 ID は app: + 乱数，回答は候補の position を添字にした配列になる', async () => {
    const sheet = await createAppSheet(orgA, '回答の形');
    await saveChoices(orgA, sheet, '回答の形', [
      { id: null, label: 'a', date: '2027-01-06', time_label: null },
      { id: null, label: 'b', date: '2027-01-13', time_label: null },
    ]);
    const [c0, c1] = await choicesOf(sheet);

    const { data: id, error } = await saveResponse({
      orgId: orgA,
      sheetId: sheet,
      name: '山田 太郎',
      nameKey: '山田太郎',
      comment: '遅れます',
      answers: { [c1.id as string]: 2 },
      playerId: playerA,
    });
    expect(error).toBeNull();

    const rows = await responsesOf(sheet);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(id);
    expect(rows[0].source_member_id).toMatch(/^app:.+/);
    expect(rows[0].position).toBe(0);
    expect(rows[0]).toMatchObject({ name: '山田 太郎', name_key: '山田太郎', comment: '遅れます', player_id: playerA });
    // c0（position 0）は未回答，c1（position 1）は △
    expect(c0.position).toBe(0);
    expect(rows[0].answers).toEqual([0, 2]);
    await admin.from('attendance_sheets').delete().eq('id', sheet);
  });

  it('同じ名前（name_key）の回答は上書きし，行は増やさない', async () => {
    const sheet = await createAppSheet(orgA, '上書き');
    await saveChoices(orgA, sheet, '上書き', [{ id: null, label: 'a', date: '2027-01-06', time_label: null }]);
    const [c0] = await choicesOf(sheet);

    const first = await saveResponse({ orgId: orgA, sheetId: sheet, name: '佐藤', nameKey: 'さとう', answers: { [c0.id as string]: 1 } });
    const second = await saveResponse({
      orgId: orgA,
      sheetId: sheet,
      name: 'サトウ',
      nameKey: 'さとう',
      comment: '行けなくなりました',
      answers: { [c0.id as string]: 3 },
    });
    expect(first.error).toBeNull();
    expect(second.error).toBeNull();
    expect(second.data).toBe(first.data);

    const rows = await responsesOf(sheet);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: 'サトウ', comment: '行けなくなりました', answers: [3] });
    await admin.from('attendance_sheets').delete().eq('id', sheet);
  });

  it('別の名前なら別の回答として足し，position は最初に回答した順になる', async () => {
    const sheet = await createAppSheet(orgA, '順番');
    await saveChoices(orgA, sheet, '順番', [{ id: null, label: 'a', date: '2027-01-06', time_label: null }]);
    const [c0] = await choicesOf(sheet);

    await saveResponse({ orgId: orgA, sheetId: sheet, name: '一番', answers: { [c0.id as string]: 1 } });
    await saveResponse({ orgId: orgA, sheetId: sheet, name: '二番', answers: {} });
    // 一番が回答し直しても順番は変わらない
    await saveResponse({ orgId: orgA, sheetId: sheet, name: '一番', answers: { [c0.id as string]: 2 } });

    const rows = await responsesOf(sheet);
    expect(rows.map((r) => [r.name, r.position])).toEqual([
      ['一番', 0],
      ['二番', 1],
    ]);
    // 書かれていない候補は未回答
    expect(rows[1].answers).toEqual([0]);
    await admin.from('attendance_sheets').delete().eq('id', sheet);
  });

  it('出欠表の候補でない ID があれば attendance_choices_changed で失敗し，保存しない', async () => {
    const before = await responsesOf(appSheet);
    const { error } = await saveResponse({
      orgId: orgA,
      sheetId: appSheet,
      name: '候補が変わった人',
      answers: { [choice0]: 1, [crypto.randomUUID()]: 1 },
    });
    expect(error?.message).toContain('attendance_choices_changed');
    expect(await responsesOf(appSheet)).toEqual(before);
  });

  it('他の出欠表の候補 ID も attendance_choices_changed になる', async () => {
    const [otherChoice] = await choicesOf(chouseisanSheet).then(async (cs) => {
      if (cs.length > 0) return cs;
      await admin
        .from('attendance_choices')
        .insert({ org_id: orgA, sheet_id: chouseisanSheet, position: 0, label: 'x', date: '2027-01-06' });
      return choicesOf(chouseisanSheet);
    });
    const { error } = await saveResponse({
      orgId: orgA,
      sheetId: appSheet,
      name: '他の表の候補',
      answers: { [otherChoice.id as string]: 1 },
    });
    expect(error?.message).toContain('attendance_choices_changed');
  });

  it('調整さんの出欠表には保存できない（attendance_sheet_not_app）', async () => {
    const { error } = await saveResponse({ orgId: orgA, sheetId: chouseisanSheet, name: '紛れ込み', answers: {} });
    expect(error?.message).toContain('attendance_sheet_not_app');
    expect((await responsesOf(chouseisanSheet)).filter((r) => r.name === '紛れ込み')).toEqual([]);
  });

  it('引数のかるた会と出欠表の会が違えば失敗する（attendance_sheet_not_found）', async () => {
    const { error } = await saveResponse({ orgId: orgB, sheetId: appSheet, name: '他の会から', answers: {} });
    expect(error?.message).toContain('attendance_sheet_not_found');
    expect((await responsesOf(appSheet)).filter((r) => r.name === '他の会から')).toEqual([]);
  });

  it('他の会の選手 ID は NULL にして保存する', async () => {
    const sheet = await createAppSheet(orgA, '他の会の選手');
    const { error } = await saveResponse({ orgId: orgA, sheetId: sheet, name: '他の会の人', answers: {}, playerId: playerB });
    expect(error).toBeNull();
    expect((await responsesOf(sheet))[0].player_id).toBeNull();
    await admin.from('attendance_sheets').delete().eq('id', sheet);
  });

  it('回答者の上限に達していれば新しい回答は足せないが，既存の回答の上書きはできる', async () => {
    const sheet = await createAppSheet(orgA, '上限');
    await saveResponse({ orgId: orgA, sheetId: sheet, name: '一人目', answers: {}, max: 1 });

    const add = await saveResponse({ orgId: orgA, sheetId: sheet, name: '二人目', answers: {}, max: 1 });
    expect(add.error?.message).toContain('attendance_too_many_responses');

    const overwrite = await saveResponse({ orgId: orgA, sheetId: sheet, name: '一人目', comment: '直した', answers: {}, max: 1 });
    expect(overwrite.error).toBeNull();
    expect((await responsesOf(sheet)).map((r) => r.comment)).toEqual(['直した']);
    await admin.from('attendance_sheets').delete().eq('id', sheet);
  });

  it('回答 ID を指定すると（master の修正）その回答を書き換え，別の回答と同じ名前にはできない', async () => {
    const sheet = await createAppSheet(orgA, '修正');
    const a = await saveResponse({ orgId: orgA, sheetId: sheet, name: 'A さん', nameKey: 'aさん', answers: {} });
    await saveResponse({ orgId: orgA, sheetId: sheet, name: 'B さん', nameKey: 'bさん', answers: {} });

    const rename = await saveResponse({
      orgId: orgA,
      sheetId: sheet,
      responseId: a.data as string,
      name: 'A さん（改）',
      nameKey: 'aさん改',
      answers: {},
    });
    expect(rename.error).toBeNull();
    expect(rename.data).toBe(a.data);

    const taken = await saveResponse({
      orgId: orgA,
      sheetId: sheet,
      responseId: a.data as string,
      name: 'B さん',
      nameKey: 'bさん',
      answers: {},
    });
    expect(taken.error?.message).toContain('attendance_name_taken');

    const missing = await saveResponse({
      orgId: orgA,
      sheetId: sheet,
      responseId: crypto.randomUUID(),
      name: 'C さん',
      answers: {},
    });
    expect(missing.error?.message).toContain('attendance_response_not_found');

    expect((await responsesOf(sheet)).map((r) => r.name)).toEqual(['A さん（改）', 'B さん']);
    await admin.from('attendance_sheets').delete().eq('id', sheet);
  });
});

describe('save_app_attendance_choices（service role）', () => {
  it('候補を消すと，その添字の回答を未回答（0）に戻し，他の添字はそのまま', async () => {
    const sheet = await createAppSheet(orgA, '候補の削除');
    await saveChoices(orgA, sheet, '候補の削除', [
      { id: null, label: 'a', date: '2027-01-06', time_label: null },
      { id: null, label: 'b', date: '2027-01-13', time_label: null },
      { id: null, label: 'c', date: '2027-01-20', time_label: null },
    ]);
    const [c0, c1, c2] = await choicesOf(sheet);
    await saveResponse({
      orgId: orgA,
      sheetId: sheet,
      name: '回答者',
      answers: { [c0.id as string]: 1, [c1.id as string]: 2, [c2.id as string]: 3 },
    });

    const { error } = await saveChoices(orgA, sheet, '候補の削除', [
      { id: c0.id as string, label: 'a', date: '2027-01-06', time_label: null },
      { id: c2.id as string, label: 'c', date: '2027-01-20', time_label: null },
    ]);
    expect(error).toBeNull();

    const choices = await choicesOf(sheet);
    // 残った候補の position は変えない（添字の空きができる）
    expect(choices.map((c) => [c.id, c.position])).toEqual([
      [c0.id, 0],
      [c2.id, 2],
    ]);
    expect((await responsesOf(sheet))[0].answers).toEqual([1, 0, 3]);

    // 後から足した候補は最後の position の後ろに付き，消した添字の古い回答は出ない
    await saveChoices(orgA, sheet, '候補の削除', [
      { id: c0.id as string, label: 'a', date: '2027-01-06', time_label: null },
      { id: c2.id as string, label: 'c', date: '2027-01-20', time_label: null },
      { id: null, label: 'd', date: '2027-01-08', time_label: '18:00-21:00' },
    ]);
    const after = await choicesOf(sheet);
    expect(after.find((c) => c.label === 'd')?.position).toBe(3);
    await admin.from('attendance_sheets').delete().eq('id', sheet);
  });

  it('最後の候補を消した後に足しても，古い回答は新しい候補に出ない', async () => {
    const sheet = await createAppSheet(orgA, '同じ添字');
    await saveChoices(orgA, sheet, '同じ添字', [
      { id: null, label: 'a', date: '2027-01-06', time_label: null },
      { id: null, label: 'b', date: '2027-01-13', time_label: null },
    ]);
    const [c0, c1] = await choicesOf(sheet);
    await saveResponse({ orgId: orgA, sheetId: sheet, name: '回答者', answers: { [c0.id as string]: 1, [c1.id as string]: 1 } });

    // b（position 1）を消して，新しい候補 e を足す（同じ添字 1 になる）
    await saveChoices(orgA, sheet, '同じ添字', [{ id: c0.id as string, label: 'a', date: '2027-01-06', time_label: null }]);
    await saveChoices(orgA, sheet, '同じ添字', [
      { id: c0.id as string, label: 'a', date: '2027-01-06', time_label: null },
      { id: null, label: 'e', date: '2027-01-27', time_label: null },
    ]);

    const choices = await choicesOf(sheet);
    const e = choices.find((c) => c.label === 'e')!;
    const answers = (await responsesOf(sheet))[0].answers as number[];
    expect(answers[e.position] ?? 0).toBe(0);
    expect(answers[0]).toBe(1);
    await admin.from('attendance_sheets').delete().eq('id', sheet);
  });

  it('id のある候補は内容を変え，position は変えない．名前も変える', async () => {
    const sheet = await createAppSheet(orgA, '旧名');
    await saveChoices(orgA, sheet, '旧名', [
      { id: null, label: 'a', date: '2027-01-06', time_label: null },
      { id: null, label: 'b', date: '2027-01-13', time_label: null },
    ]);
    const [c0, c1] = await choicesOf(sheet);

    // 並びを入れ替えて渡しても position は変わらない
    const { error } = await saveChoices(orgA, sheet, '新名', [
      { id: c1.id as string, label: 'b2', date: '2027-01-14', time_label: '13:00-17:00' },
      { id: c0.id as string, label: 'a', date: '2027-01-06', time_label: null },
    ]);
    expect(error).toBeNull();

    const choices = await choicesOf(sheet);
    expect(choices).toEqual([
      { id: c0.id, position: 0, label: 'a', date: '2027-01-06', time_label: null },
      { id: c1.id, position: 1, label: 'b2', date: '2027-01-14', time_label: '13:00-17:00' },
    ]);
    const { data } = await admin.from('attendance_sheets').select('title').eq('id', sheet).single();
    expect(data!.title).toBe('新名');
    await admin.from('attendance_sheets').delete().eq('id', sheet);
  });

  it('調整さんの出欠表は編集できない（attendance_sheet_not_app）', async () => {
    const { error } = await saveChoices(orgA, chouseisanSheet, '書き換え', []);
    expect(error?.message).toContain('attendance_sheet_not_app');
    const { data } = await admin.from('attendance_sheets').select('title').eq('id', chouseisanSheet).single();
    expect(data!.title).toBe('調整さん');
  });

  it('別の出欠表の候補 ID を渡すと attendance_choice_not_found で失敗し，何も変えない', async () => {
    const before = await choicesOf(appSheet);
    const { data: otherChoices } = await admin.from('attendance_choices').select('id').eq('sheet_id', chouseisanSheet).limit(1);
    const foreignId = otherChoices?.[0]?.id ?? crypto.randomUUID();
    const { error } = await saveChoices(orgA, appSheet, '乗っ取り', [
      { id: foreignId as string, label: 'x', date: '2027-01-06', time_label: null },
    ]);
    expect(error?.message).toContain('attendance_choice_not_found');
    expect(await choicesOf(appSheet)).toEqual(before);
  });

  it('引数のかるた会と出欠表の会が違えば失敗する（attendance_sheet_not_found）', async () => {
    const { error } = await saveChoices(orgB, appSheet, '他の会から', []);
    expect(error?.message).toContain('attendance_sheet_not_found');
    expect((await choicesOf(appSheet)).length).toBe(2);
  });
});

describe('save_app_attendance_choices の p_expected（同時編集の検知．Issue #415）', () => {
  const TITLE = '同時編集';
  let sheet = '';
  let c0 = '';
  let c1 = '';
  /** 編集を開いたときの内容 */
  let opened: ExpectedArg;

  beforeEach(async () => {
    sheet = await createAppSheet(orgA, TITLE);
    const { error } = await saveChoices(orgA, sheet, TITLE, [
      { id: null, label: 'a', date: '2027-01-06', time_label: '18:00-21:00' },
      { id: null, label: 'b', date: '2027-01-13', time_label: null },
    ]);
    expect(error).toBeNull();
    [c0, c1] = (await choicesOf(sheet)).map((c) => c.id as string);
    expect((await saveResponse({ orgId: orgA, sheetId: sheet, name: '回答者', answers: { [c0]: 1, [c1]: 2 } })).error).toBeNull();
    opened = {
      title: TITLE,
      choices: [
        { id: c0, date: '2027-01-06', time_label: '18:00-21:00' },
        { id: c1, date: '2027-01-13', time_label: null },
      ],
    };
  });

  afterEach(async () => {
    await admin.from('attendance_sheets').delete().eq('id', sheet);
  });

  /** 名前・候補・回答の今の内容 */
  async function snapshot() {
    const { data, error } = await admin.from('attendance_sheets').select('title').eq('id', sheet).single();
    expect(error).toBeNull();
    return { title: data!.title, choices: await choicesOf(sheet), responses: await responsesOf(sheet) };
  }

  /** 自分の編集: 名前を変え，b を消し，c を足す */
  const myEdit = (): ChoiceArg[] => [
    { id: c0, label: 'a2', date: '2027-01-07', time_label: null },
    { id: null, label: 'c', date: '2027-01-20', time_label: null },
  ];
  const saveMine = (expected?: ExpectedArg | null) => saveChoices(orgA, sheet, '自分の名前', myEdit(), admin, expected);

  async function expectSaved() {
    const after = await snapshot();
    expect(after.title).toBe('自分の名前');
    expect(after.choices.map((c) => [c.label, c.date, c.time_label])).toEqual([
      ['a2', '2027-01-07', null],
      ['c', '2027-01-20', null],
    ]);
    return after;
  }

  it('今の内容と一致すれば保存する', async () => {
    expect((await saveMine(opened)).error).toBeNull();
    await expectSaved();
  });

  it('候補の順番が違うだけなら一致とみなす', async () => {
    expect((await saveMine({ ...opened, choices: [...opened.choices].reverse() })).error).toBeNull();
    await expectSaved();
  });

  it('候補の無い出欠表とも比べられる', async () => {
    const empty = await createAppSheet(orgA, '候補なし');
    const add: ChoiceArg[] = [{ id: null, label: 'x', date: '2027-01-06', time_label: null }];
    expect((await saveChoices(orgA, empty, '候補なし', add, admin, { title: '候補なし', choices: [] })).error).toBeNull();
    // 今は候補が 1 件あるので，空のままの expected は違う内容になる
    const again = await saveChoices(orgA, empty, '候補なし', add, admin, { title: '候補なし', choices: [] });
    expect(again.error?.message).toBe('attendance_sheet_changed');
    expect(await choicesOf(empty)).toHaveLength(1);
    await admin.from('attendance_sheets').delete().eq('id', empty);
  });

  const a = (): ChoiceArg => ({ id: c0, label: 'a', date: '2027-01-06', time_label: '18:00-21:00' });
  const b = (): ChoiceArg => ({ id: c1, label: 'b', date: '2027-01-13', time_label: null });
  const others: [string, () => { title?: string; choices: ChoiceArg[] }][] = [
    ['名前を変えた', () => ({ title: 'ほかの人の名前', choices: [a(), b()] })],
    ['候補を足した', () => ({ choices: [a(), b(), { id: null, label: 'z', date: '2027-01-27', time_label: null }] })],
    ['候補を消した', () => ({ choices: [a()] })],
    ['候補の日付を変えた', () => ({ choices: [{ ...a(), date: '2027-01-08' }, b()] })],
    ['候補の時間帯を変えた', () => ({ choices: [{ ...a(), time_label: '13:00-17:00' }, b()] })],
    ['候補の時間帯を消した（null にした）', () => ({ choices: [{ ...a(), time_label: null }, b()] })],
    ['時間帯の無い候補に時間帯を付けた', () => ({ choices: [a(), { ...b(), time_label: '9:00' }] })],
    [
      '候補を消して同じ日付・時間帯で足し直した（別の候補）',
      () => ({ choices: [a(), { ...b(), id: null }] }),
    ],
  ];

  it.each(others)('ほかの人が%sなら attendance_sheet_changed で，名前・候補・回答を何も変えない', async (_label, edit) => {
    const { title = TITLE, choices } = edit();
    expect((await saveChoices(orgA, sheet, title, choices, admin, opened)).error).toBeNull();
    const before = await snapshot();

    const { error } = await saveMine(opened);

    expect(error?.message).toBe('attendance_sheet_changed');
    expect(await snapshot()).toEqual(before);
  });

  it('ほかの人が足した候補に集まった回答も，衝突で止まれば残る', async () => {
    await saveChoices(orgA, sheet, TITLE, [a(), b(), { id: null, label: 'z', date: '2027-01-27', time_label: null }]);
    const z = (await choicesOf(sheet)).find((c) => c.label === 'z')!;
    await saveResponse({ orgId: orgA, sheetId: sheet, name: '二人目', answers: { [z.id as string]: 1 } });

    expect((await saveMine(opened)).error?.message).toBe('attendance_sheet_changed');

    const after = await snapshot();
    expect(after.choices.map((c) => c.id)).toContain(z.id);
    expect(after.responses.find((r) => r.name === '二人目')?.answers).toEqual([0, 0, 1]);
  });

  it('止まった後，今の内容を expected にすれば保存できる', async () => {
    await saveChoices(orgA, sheet, 'ほかの人の名前', [a(), b()]);
    expect((await saveMine(opened)).error?.message).toBe('attendance_sheet_changed');

    expect((await saveMine({ ...opened, title: 'ほかの人の名前' })).error).toBeNull();
    await expectSaved();
  });

  it('回答が増えた・変わっただけなら保存できる', async () => {
    await saveResponse({ orgId: orgA, sheetId: sheet, name: '後から来た人', answers: { [c0]: 3, [c1]: 1 } });
    await saveResponse({ orgId: orgA, sheetId: sheet, name: '回答者', answers: { [c0]: 2, [c1]: 1 } });

    expect((await saveMine(opened)).error).toBeNull();

    const after = await expectSaved();
    // 残した候補への回答はそのまま，消した候補への回答は未回答に戻る
    expect(after.responses.map((r) => [r.name, r.answers[0], r.answers[1] ?? 0])).toEqual([
      ['回答者', 2, 0],
      ['後から来た人', 3, 0],
    ]);
  });

  it.each([
    ['省略する', undefined],
    ['NULL を渡す', null],
  ])('p_expected を%sと比べずに保存する', async (_label, expected) => {
    await saveChoices(orgA, sheet, 'ほかの人の名前', [a(), b()]);
    expect((await saveMine(expected)).error).toBeNull();
    await expectSaved();
  });

  it('同じ内容から始めた 2 人が同時に保存すると，1 人だけが保存できる', async () => {
    const save = (title: string) =>
      saveChoices(orgA, sheet, title, [a(), b(), { id: null, label: title, date: '2027-01-27', time_label: null }], admin, opened);

    const results = await Promise.all([save('一人目'), save('二人目')]);

    expect(results.map((r) => r.error?.message ?? 'ok').sort()).toEqual(['attendance_sheet_changed', 'ok']);
    const winner = results[0].error ? '二人目' : '一人目';
    const after = await snapshot();
    expect(after.title).toBe(winner);
    expect(after.choices.map((c) => c.label)).toEqual(['a', 'b', winner]);
  });

  it('別の会の出欠表は，内容が一致していても attendance_sheet_not_found で変えない', async () => {
    const before = await snapshot();
    const { error } = await saveChoices(orgB, sheet, '他の会から', myEdit(), admin, opened);
    expect(error?.message).toBe('attendance_sheet_not_found');
    expect(await snapshot()).toEqual(before);
  });

  it('調整さんの出欠表は attendance_sheet_not_app（衝突より先に判定する）', async () => {
    const { error } = await saveChoices(orgA, chouseisanSheet, '書き換え', [], admin, { title: '違う名前', choices: [] });
    expect(error?.message).toBe('attendance_sheet_not_app');
  });
});

describe('save_attendance_response の回答の指定（回答用ページで名前を押して直す．Issue #415）', () => {
  let sheet = '';
  let c0 = '';
  let first = '';

  beforeEach(async () => {
    sheet = await createAppSheet(orgA, '回答の指定');
    await saveChoices(orgA, sheet, '回答の指定', [{ id: null, label: 'a', date: '2027-01-06', time_label: null }]);
    c0 = (await choicesOf(sheet))[0].id as string;
    const { data, error } = await saveResponse({ orgId: orgA, sheetId: sheet, name: '山田', nameKey: 'やまだ', answers: { [c0]: 1 } });
    expect(error).toBeNull();
    first = data as string;
  });

  afterEach(async () => {
    await admin.from('attendance_sheets').delete().eq('id', sheet);
  });

  it('名前を変えて直しても 1 人分のままで，元の名前の回答は残らない（回答者 ID・順番も変わらない）', async () => {
    const [before] = await responsesOf(sheet);

    const { data, error } = await saveResponse({
      orgId: orgA,
      sheetId: sheet,
      responseId: first,
      name: '山田太郎',
      nameKey: 'やまだたろう',
      comment: '名前を直した',
      answers: { [c0]: 3 },
    });

    expect(error).toBeNull();
    expect(data).toBe(first);
    expect(await responsesOf(sheet)).toEqual([
      { ...before, name: '山田太郎', name_key: 'やまだたろう', comment: '名前を直した', answers: [3] },
    ]);
  });

  it('名前を変えない・表記だけ変えるのは，自分自身とは重ならないので保存できる', async () => {
    const { error } = await saveResponse({
      orgId: orgA, sheetId: sheet, responseId: first, name: 'ヤマダ', nameKey: 'やまだ', answers: { [c0]: 2 },
    });
    expect(error).toBeNull();
    expect((await responsesOf(sheet)).map((r) => [r.name, r.answers])).toEqual([['ヤマダ', [2]]]);
  });

  it('同じ名前（name_key）の回答がほかにあれば attendance_name_taken で，どちらの回答も変えない', async () => {
    await saveResponse({ orgId: orgA, sheetId: sheet, name: '佐藤', nameKey: 'さとう', comment: '佐藤の回答', answers: { [c0]: 2 } });
    const before = await responsesOf(sheet);

    const { error } = await saveResponse({
      orgId: orgA, sheetId: sheet, responseId: first, name: 'サトウ', nameKey: 'さとう', answers: { [c0]: 3 },
    });

    expect(error?.message).toBe('attendance_name_taken');
    expect(await responsesOf(sheet)).toEqual(before);
  });

  it('消された回答を指定すると attendance_response_not_found で，新しい回答も足さない', async () => {
    await admin.from('attendance_responses').delete().eq('id', first);
    const { error } = await saveResponse({ orgId: orgA, sheetId: sheet, responseId: first, name: '山田', nameKey: 'やまだ', answers: {} });
    expect(error?.message).toBe('attendance_response_not_found');
    expect(await responsesOf(sheet)).toEqual([]);
  });

  it.each([
    ['同じ会の別の出欠表', () => orgA],
    ['別の会の出欠表', () => orgB],
  ])('%sの回答は直せない（attendance_response_not_found）', async (_label, getOrg) => {
    const other = await createAppSheet(getOrg(), '別の出欠表');
    const { data: foreign, error: addError } = await saveResponse({
      orgId: getOrg(), sheetId: other, name: '別の表の人', answers: {},
    });
    expect(addError).toBeNull();
    const before = await responsesOf(other);

    const { error } = await saveResponse({
      orgId: orgA, sheetId: sheet, responseId: foreign as string, name: '乗っ取り', answers: { [c0]: 1 },
    });

    expect(error?.message).toBe('attendance_response_not_found');
    expect(await responsesOf(other)).toEqual(before);
    expect((await responsesOf(sheet)).map((r) => r.name)).toEqual(['山田']);
    await admin.from('attendance_sheets').delete().eq('id', other);
  });
});

describe('変更履歴（audit_logs）', () => {
  it('回答用 URL からの回答は操作者無し（システム）で記録され，回答者 ID は app: で始まる', async () => {
    const sheet = await createAppSheet(orgA, '履歴');
    await saveChoices(orgA, sheet, '履歴', [{ id: null, label: 'a', date: '2027-01-06', time_label: null }]);
    const [c0] = await choicesOf(sheet);

    const { data: id, error } = await saveResponse({ orgId: orgA, sheetId: sheet, name: '履歴の人', answers: { [c0.id as string]: 1 } });
    expect(error).toBeNull();

    const logs = await logsOf(orgA, { recordId: id as string });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ action: 'INSERT', table_name: 'attendance_responses', user_id: null, actor_type: 'system' });
    expect(String(logs[0].new_data?.source_member_id)).toMatch(/^app:/);
    expect(logs[0].new_data?.name).toBe('履歴の人');

    // 回答し直すと UPDATE が記録される
    await saveResponse({ orgId: orgA, sheetId: sheet, name: '履歴の人', answers: { [c0.id as string]: 3 } });
    const after = await logsOf(orgA, { recordId: id as string });
    expect(after.map((l) => l.action)).toEqual(['INSERT', 'UPDATE']);
    await admin.from('attendance_sheets').delete().eq('id', sheet);
  });

  it('内容の変わらない回答・候補の保存は記録しない', async () => {
    const sheet = await createAppSheet(orgA, '変わらない');
    await saveChoices(orgA, sheet, '変わらない', [{ id: null, label: 'a', date: '2027-01-06', time_label: null }]);
    const [c0] = await choicesOf(sheet);
    await saveResponse({ orgId: orgA, sheetId: sheet, name: '同じ人', comment: 'c', answers: { [c0.id as string]: 1 } });
    const before = (await logsOf(orgA)).length;

    await saveResponse({ orgId: orgA, sheetId: sheet, name: '同じ人', comment: 'c', answers: { [c0.id as string]: 1 } });
    await saveChoices(orgA, sheet, '変わらない', [{ id: c0.id as string, label: 'a', date: '2027-01-06', time_label: null }]);

    expect((await logsOf(orgA)).length).toBe(before);
    await admin.from('attendance_sheets').delete().eq('id', sheet);
  });

  it('attendance_answer_links の作成・作り直し・削除は記録しない（トークンを viewer に見せない）', async () => {
    const sheet = await createAppSheet(orgA, 'URL の履歴');
    const m = userClient(master);
    const first = newToken();
    await m.from('attendance_answer_links').insert({ sheet_id: sheet, org_id: orgA, ...first });
    await m.from('attendance_answer_links').update(newToken()).eq('sheet_id', sheet);
    await m.from('attendance_answer_links').delete().eq('sheet_id', sheet);

    expect(await logsOf(orgA, { table: 'attendance_answer_links' })).toEqual([]);
    expect(await logsOf(orgA, { recordId: sheet }).then((ls) => ls.filter((l) => l.table_name !== 'attendance_sheets'))).toEqual([]);
    // 他のテーブルのログにもトークンが入っていない
    const all = await logsOf(orgA);
    expect(JSON.stringify(all)).not.toContain(first.token);
    await admin.from('attendance_sheets').delete().eq('id', sheet);
  });

  it('viewer は回答の変更履歴を読めるが，回答用 URL のトークンは読めない', async () => {
    const { data: links } = await admin.from('attendance_answer_links').select('token').eq('sheet_id', appSheet).single();
    const { data, error } = await userClient(viewer).from('audit_logs').select('new_data, old_data').eq('org_id', orgA);
    expect(error).toBeNull();
    expect(JSON.stringify(data)).not.toContain(links!.token as string);
  });
});
