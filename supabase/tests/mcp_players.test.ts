// @vitest-environment node
/**
 * AI 連携（MCP）からの選手の登録・編集（mcp_create_player・mcp_update_player）の統合テスト
 * （ローカル Supabase の実 DB・Auth を叩く）。
 *
 * 対象: supabase/migrations/20261224052204_mcp_write_tools.sql
 * 仕様: docs/05_TECH/TECH_01_MCPサーバー設計.md「ツールの振る舞い」．検証は /api/players と同じ
 * SQL と TypeScript の両方に書いている規則（文字数の上限・名前の正規化・ひらがな化・空白の除去）のずれも検出する。
 * 認可は mcp_write_permissions.test.ts で確かめる。
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  GUEST_ORG_NAME_MAX_LENGTH,
  PLAYER_NAME_KANA_MAX_LENGTH,
  PLAYER_NAME_MAX_LENGTH,
} from '@/constants/player';
import { normalizeAttendanceName } from '@/utils/attendance-name';
import { toHiragana } from '@/utils/kana';

import {
  addMember,
  admin,
  countLogs,
  createOrg,
  logsOf,
  psql,
  psqlAvailable,
  type TestUser,
} from './audit-test-helpers';
import {
  Fixtures,
  SETUP_TIMEOUT_MS,
  insertPlayer,
  oauthClient,
} from './mcp-write-test-helpers';

type Input = Record<string, unknown>;

interface PlayerResponse {
  status: string;
  changed?: boolean;
  player?: Record<string, unknown> & { id: string };
  previous?: Record<string, unknown>;
  players?: { id: string }[];
  problems?: { field: string; reason: string; available_grades?: string[] }[];
}

const fx = new Fixtures();
let orgId = '';
let otherOrgId = ''; // editor が両方に所属する別の会
let noTemplateOrgId = ''; // 区分のテンプレートが未設定の会（editor が所属）
let editor: TestUser;
let token = '';
let gradeOne = '';
let sheetId = '';
let otherSheetId = '';
let position = 0;

async function rpc(name: string, args: Record<string, unknown>): Promise<PlayerResponse> {
  const { data, error } = await oauthClient(token).rpc(name, args);
  expect(error).toBeNull();
  return data as PlayerResponse;
}

/** 選手を登録する（名前以外の必須項目は既定値で補う） */
function create(input: Input, options: { allowSame?: boolean; org?: string } = {}) {
  return rpc('mcp_create_player', {
    p_org_id: options.org ?? orgId,
    p_player: { name_kana: 'てすと', rank: 'C', ...input },
    ...(options.allowSame === undefined ? {} : { p_allow_same_name: options.allowSame }),
  });
}

function update(playerId: string, changes: unknown) {
  return rpc('mcp_update_player', {
    p_org_id: orgId,
    p_player_id: playerId,
    p_changes: changes,
  });
}

async function rowOf(playerId: string): Promise<Record<string, unknown>> {
  const { data, error } = await admin.from('players').select('*').eq('id', playerId).single();
  expect(error).toBeNull();
  return data!;
}

async function countPlayers(org = orgId): Promise<number> {
  const { count } = await admin
    .from('players')
    .select('id', { count: 'exact', head: true })
    .eq('org_id', org);
  return count!;
}

const reasons = (res: PlayerResponse) => res.problems?.map((p) => [p.field, p.reason]);

async function addTemplate(org: string, labels: string[], current: boolean): Promise<string[]> {
  const { data, error } = await admin
    .from('grade_templates')
    .insert({ name: 'mcp-test', org_id: org })
    .select('id')
    .single();
  expect(error).toBeNull();
  const options = labels.map((label, i) => ({
    id: crypto.randomUUID(),
    template_id: data!.id,
    label,
    sort_order: i,
  }));
  expect((await admin.from('grade_options').insert(options)).error).toBeNull();
  if (current) {
    const { error: e } = await admin
      .from('organizations')
      .update({ grade_template_id: data!.id })
      .eq('id', org);
    expect(e).toBeNull();
  }
  return options.map((o) => o.id);
}

async function addSheet(org: string): Promise<string> {
  const { data, error } = await admin
    .from('attendance_sheets')
    .insert({ org_id: org, source: 'app', title: 'mcp-test' })
    .select('id')
    .single();
  expect(error).toBeNull();
  return data!.id;
}

/** 出欠の回答を足す（アプリと同じ正規化で name_key を付ける） */
async function addResponse(
  name: string,
  playerId: string | null = null,
  other = false,
): Promise<string> {
  position += 1;
  const { data, error } = await admin
    .from('attendance_responses')
    .insert({
      org_id: other ? otherOrgId : orgId,
      sheet_id: other ? otherSheetId : sheetId,
      source_member_id: `m${position}`,
      position,
      name,
      name_key: normalizeAttendanceName(name),
      answers: [],
      player_id: playerId,
    })
    .select('id')
    .single();
  expect(error).toBeNull();
  return data!.id;
}

async function matchedPlayer(responseId: string): Promise<string | null> {
  const { data, error } = await admin
    .from('attendance_responses')
    .select('player_id')
    .eq('id', responseId)
    .single();
  expect(error).toBeNull();
  return data!.player_id;
}

beforeAll(async () => {
  orgId = await createOrg('mcp-ply');
  otherOrgId = await createOrg('mcp-ply-other');
  noTemplateOrgId = await createOrg('mcp-ply-nogrd');
  fx.orgIds.push(orgId, otherOrgId, noTemplateOrgId);
  editor = await fx.user('ply');
  for (const org of fx.orgIds) await addMember(editor.id, org, 'editor');
  [gradeOne] = await addTemplate(orgId, ['一年', '二年'], true);
  await addTemplate(orgId, ['旧区分'], false);
  await addTemplate(otherOrgId, ['他会区分'], true);
  sheetId = await addSheet(orgId);
  otherSheetId = await addSheet(otherOrgId);
  token = (await fx.connectWritable(editor)).accessToken;
}, SETUP_TIMEOUT_MS);

afterAll(() => fx.cleanup(), SETUP_TIMEOUT_MS);

/** 登録・編集に共通の，誤りになる入力（/api/players の検証と同じ） */
const INVALID_INPUTS: [Input, string, string][] = [
  [{ name: '' }, 'name', 'required'],
  [{ name: ' 　' }, 'name', 'required'],
  [{ name: null }, 'name', 'required'],
  [{ name: 5 }, 'name', 'required'],
  [{ name: 'あ'.repeat(9) }, 'name', 'too_long'],
  [{ name: '𠮷'.repeat(4) + 'a' }, 'name', 'too_long'],
  [{ name_kana: '' }, 'name_kana', 'required'],
  [{ name_kana: null }, 'name_kana', 'required'],
  [{ name_kana: 'あ'.repeat(21) }, 'name_kana', 'too_long'],
  [{ name_kana: '山田' }, 'name_kana', 'not_hiragana'],
  [{ name_kana: 'yamada' }, 'name_kana', 'not_hiragana'],
  [{ name_kana: 'やま だ' }, 'name_kana', 'not_hiragana'],
  [{ name_kana: 'ﾔﾏﾀﾞ' }, 'name_kana', 'not_hiragana'],
  [{ name_kana: 'ヷ' }, 'name_kana', 'not_hiragana'],
  [{ rank: 'G' }, 'rank', 'invalid'],
  [{ rank: 'a' }, 'rank', 'invalid'],
  [{ rank: '' }, 'rank', 'invalid'],
  [{ rank: null }, 'rank', 'invalid'],
  [{ is_active: 'true' }, 'is_active', 'invalid'],
  [{ is_active: null }, 'is_active', 'invalid'],
  [{ is_guest: 1 }, 'is_guest', 'invalid'],
  [{ is_guest: true, guest_org_name: 'あ'.repeat(7) }, 'guest_org_name', 'too_long'],
  [{ is_guest: true, guest_org_name: 5 }, 'guest_org_name', 'invalid'],
  [{ guest_org_name: '他会' }, 'guest_org_name', 'requires_guest'],
  [{ is_guest: false, guest_org_name: '他会' }, 'guest_org_name', 'requires_guest'],
];

describe('mcp_create_player', () => {
  it('必須項目だけで登録でき，省いた項目は既定値になる．保存した選手を返す', async () => {
    const res = await create({ name: '既定値', name_kana: 'きていち', rank: 'F' });
    expect(res).toEqual({
      status: 'ok',
      player: {
        id: expect.any(String),
        name: '既定値',
        name_kana: 'きていち',
        rank: 'F',
        grade: null,
        is_guest: false,
        guest_org_name: null,
        is_active: true,
      },
    });
    expect(await rowOf(res.player!.id)).toMatchObject({
      org_id: orgId,
      name: '既定値',
      deleted_at: null,
      updated_by: editor.id,
    });
  });

  it('全ての項目を指定して登録でき，前後の空白を除き，カタカナのよみはひらがなに直す', async () => {
    const res = await create({
      name: '　全部 子\t',
      name_kana: ' ゼンブコヴヶヽー　',
      rank: 'A',
      grade: ' 一年　',
      is_guest: true,
      guest_org_name: ' 他会 ',
      is_active: false,
    });
    expect(res.status).toBe('ok');
    expect(res.player).toMatchObject({
      name: '全部 子',
      name_kana: 'ぜんぶこゔゖゝー',
      rank: 'A',
      grade: '一年',
      is_guest: true,
      guest_org_name: '他会',
      is_active: false,
    });
    expect((await rowOf(res.player!.id)).grade_option_id).toBe(gradeOne);
  });

  it('仕様の上限（名前 8・よみ 20・所属会名 6）が，アプリの定数と同じ．ちょうどの長さは通る', async () => {
    expect([
      PLAYER_NAME_MAX_LENGTH,
      PLAYER_NAME_KANA_MAX_LENGTH,
      GUEST_ORG_NAME_MAX_LENGTH,
    ]).toEqual([8, 20, 6]);
    const res = await create({
      name: '境'.repeat(8),
      name_kana: 'き'.repeat(20),
      is_guest: true,
      guest_org_name: '会'.repeat(6),
    });
    expect(res.status).toBe('ok');
    // 画面と同じ UTF-16 の数え方（𠮷 は 2 文字）
    expect((await create({ name: '𠮷'.repeat(4) })).status).toBe('ok');
  });

  it('誤った入力は，項目と理由を返して登録しない', async () => {
    const before = await countPlayers();
    for (const [input, field, reason] of INVALID_INPUTS) {
      const res = await create({ name: '誤り', ...input });
      expect(res.status, JSON.stringify(input)).toBe('invalid_input');
      expect(reasons(res), JSON.stringify(input)).toEqual([[field, reason]]);
    }
    // 必須項目を省いたとき・複数の誤りは，まとめて返す
    const empty = await rpc('mcp_create_player', { p_org_id: orgId, p_player: {} });
    expect(reasons(empty)).toEqual([
      ['name', 'required'],
      ['name_kana', 'required'],
      ['rank', 'invalid'],
    ]);
    for (const input of [null, [], 'x', 1]) {
      const res = await rpc('mcp_create_player', { p_org_id: orgId, p_player: input });
      expect(res).toEqual({ status: 'invalid_input', problems: [] });
    }
    expect(await countPlayers()).toBe(before);
  });

  it('区分は今のテンプレートの名前だけで指定でき，合わなければ選択肢を返す（別の会の区分は出さない）', async () => {
    for (const grade of ['三年', '旧区分', '他会区分', gradeOne]) {
      const res = await create({ name: '区分違い', grade });
      expect(res.status, grade).toBe('invalid_input');
      expect(res.problems, grade).toEqual([
        { field: 'grade', reason: 'not_found', available_grades: ['一年', '二年'] },
      ]);
    }
    const none = await create({ name: '区分違い', grade: '一年' }, { org: noTemplateOrgId });
    expect(none.problems).toEqual([{ field: 'grade', reason: 'not_found', available_grades: [] }]);

    // null・空は未設定
    for (const [i, grade] of [null, '', ' '].entries()) {
      expect((await create({ name: `無区分${i}`, grade })).player?.grade).toBeNull();
    }
  });

  it('余計なキー（org_id・id・deleted_at 等）は効かない', async () => {
    const id = crypto.randomUUID();
    const before = await countPlayers(otherOrgId);
    const res = await create({
      name: '余計',
      id,
      org_id: otherOrgId,
      deleted_at: '2020-01-01T00:00:00Z',
      updated_by: null,
      grade_option_id: gradeOne,
    });
    expect(res.status).toBe('ok');
    expect(res.player!.id).not.toBe(id);
    expect(await rowOf(res.player!.id)).toMatchObject({
      org_id: orgId,
      deleted_at: null,
      updated_by: editor.id,
      grade_option_id: null,
    });
    expect(await countPlayers(otherOrgId)).toBe(before);
  });

  it('同じ名前（全角半角・空白・大文字小文字・かなの違いは無視）がいれば止まり，明示すれば登録する', async () => {
    const first = await create({ name: 'ヤマダ Ab' });
    expect(first.status).toBe('ok');
    const id = first.player!.id;
    const before = await countPlayers();
    for (const name of ['ヤマダ Ab', 'やまだab', 'ﾔﾏﾀﾞ AB', 'ヤマダ　ＡＢ', 'ヤマダ・ａｂ']) {
      for (const allowSame of [undefined, false]) {
        const res = await create({ name }, { allowSame });
        expect(res.status, name).toBe('same_name_exists');
        expect(res.players, name).toEqual([first.player]);
      }
    }
    expect(await countPlayers()).toBe(before);

    const second = await create({ name: 'やまだab' }, { allowSame: true });
    expect(second.status).toBe('ok');
    expect(second.player!.id).not.toBe(id);
    // 以後は 2 人とも返す
    const third = await create({ name: 'ヤマダAB' });
    expect(third.players!.map((p) => p.id).sort()).toEqual([id, second.player!.id].sort());
  });

  it('削除済み・別の会の同じ名前，名前の一部だけの一致では止まらない．非アクティブとは一致する', async () => {
    await insertPlayer(orgId, { name: '同名済', deleted_at: new Date().toISOString() });
    await insertPlayer(otherOrgId, { name: '同名済' });
    await insertPlayer(orgId, { name: '同名済み子' });
    expect((await create({ name: '同名済' })).status).toBe('ok');

    await insertPlayer(orgId, { name: '休会中', is_active: false });
    expect((await create({ name: '休会中' })).status).toBe('same_name_exists');
  });

  it('同じ登録を同時に送っても 1 人だけ登録する', async () => {
    const results = await Promise.all(
      Array.from({ length: 6 }, () => create({ name: '同時登録' })),
    );
    expect(results.map((r) => r.status).sort()).toEqual([
      'ok',
      ...Array(5).fill('same_name_exists'),
    ]);
    const { data } = await admin
      .from('players')
      .select('id')
      .eq('org_id', orgId)
      .eq('name', '同時登録');
    expect(data).toHaveLength(1);
  });
});

describe('mcp_update_player', () => {
  it('渡した項目だけを変え，変更前と変更後を返す', async () => {
    const base = {
      name: '編集前',
      name_kana: 'へんしゅう',
      rank: 'D',
      grade_option_id: gradeOne,
      is_guest: true,
      guest_org_name: '他会',
      is_active: false,
    };
    const id = await insertPlayer(orgId, base);
    const cases: [Input, Input][] = [
      [{ rank: 'B' }, { rank: 'B' }],
      [{ name: ' 編集後 ' }, { name: '編集後' }],
      [{ name_kana: 'ヘンコウ' }, { name_kana: 'へんこう' }],
      [{ is_active: true }, { is_active: true }],
      [{ guest_org_name: '別会' }, { guest_org_name: '別会' }],
      [{ grade: null }, { grade_option_id: null }],
      [{ grade: '一年' }, { grade_option_id: gradeOne }],
      [{ guest_org_name: null }, { guest_org_name: null }],
    ];
    let expected = await rowOf(id);
    for (const [changes, saved] of cases) {
      const before = expected;
      const res = await update(id, changes);
      expect(res, JSON.stringify(changes)).toMatchObject({
        status: 'ok',
        changed: true,
        previous: { id, name: before.name, name_kana: before.name_kana, rank: before.rank },
      });
      expected = { ...before, ...saved, updated_by: editor.id };
      expect(await rowOf(id), JSON.stringify(changes)).toEqual(expected);
      expect(res.player).toMatchObject({
        name: expected.name,
        name_kana: expected.name_kana,
        rank: expected.rank,
        grade: expected.grade_option_id ? '一年' : null,
        is_active: expected.is_active,
        guest_org_name: expected.guest_org_name,
      });
    }
  });

  it('同じ値なら changed: false で，変更履歴も増えない', async () => {
    const id = await insertPlayer(orgId, { name: '同値', name_kana: 'どうち', rank: 'D' });
    const before = await countLogs(orgId);
    const res = await update(id, { name: ' 同値 ', name_kana: 'ドウチ', rank: 'D' });
    expect(res).toMatchObject({ status: 'ok', changed: false });
    expect(res.previous).toEqual(res.player);
    expect(await countLogs(orgId)).toBe(before);
  });

  it('誤った入力は，項目と理由を返して変えない．変える項目が無いときも invalid_input', async () => {
    const id = await insertPlayer(orgId, { name: '不変', name_kana: 'ふへん', rank: 'D' });
    const before = await rowOf(id);
    for (const [input, field, reason] of INVALID_INPUTS) {
      const res = await update(id, input);
      expect(res.status, JSON.stringify(input)).toBe('invalid_input');
      expect(reasons(res), JSON.stringify(input)).toEqual([[field, reason]]);
    }
    // 一部だけ正しくても，正しい項目だけを保存することはない
    expect((await update(id, { name: '変更', rank: 'Z' })).status).toBe('invalid_input');
    expect((await update(id, { grade: '他会区分' })).problems).toEqual([
      { field: 'grade', reason: 'not_found', available_grades: ['一年', '二年'] },
    ]);
    for (const input of [{}, null, [], 'x']) {
      expect(await update(id, input)).toEqual({ status: 'invalid_input', problems: [] });
    }
    expect(await rowOf(id)).toEqual(before);
  });

  it('余計なキー（org_id・deleted_at 等）は効かない', async () => {
    const id = await insertPlayer(orgId, { name: '余計編集', rank: 'D' });
    const before = await rowOf(id);
    const extra = {
      id: crypto.randomUUID(),
      org_id: otherOrgId,
      deleted_at: '2020-01-01T00:00:00Z',
      grade_option_id: gradeOne,
      updated_by: null,
    };
    expect(await update(id, extra)).toEqual({ status: 'invalid_input', problems: [] });
    expect((await update(id, { ...extra, rank: 'E' })).status).toBe('ok');
    expect(await rowOf(id)).toEqual({ ...before, rank: 'E', updated_by: editor.id });
  });

  it('ゲストにするときは所属会名を付けられ，ゲストでなくすと所属会名も消える', async () => {
    const id = await insertPlayer(orgId, { name: 'ゲスト規則' });
    const toGuest = await update(id, { is_guest: true, guest_org_name: '他会' });
    expect(toGuest.player).toMatchObject({ is_guest: true, guest_org_name: '他会' });

    // 所属会名の付いたゲストを，会名を付けたままゲストでなくす指定は誤り
    const invalid = await update(id, { is_guest: false, guest_org_name: '他会' });
    expect(reasons(invalid)).toEqual([['guest_org_name', 'requires_guest']]);

    const toRegular = await update(id, { is_guest: false });
    expect(toRegular.player).toMatchObject({ is_guest: false, guest_org_name: null });
    expect(await rowOf(id)).toMatchObject({ is_guest: false, guest_org_name: null });
  });

  it('ゲストにすると，メンバーとの対応が外れる（画面と同じ）', async () => {
    const id = await insertPlayer(orgId, { name: '本人対応' });
    const membership = () => admin.from('memberships');
    const { error } = await membership()
      .update({ player_id: id })
      .eq('user_id', editor.id)
      .eq('org_id', orgId);
    expect(error).toBeNull();
    const linked = async () =>
      (
        await membership()
          .select('player_id')
          .eq('user_id', editor.id)
          .eq('org_id', orgId)
          .single()
      ).data!.player_id;

    await update(id, { rank: 'B' });
    expect(await linked()).toBe(id);
    expect((await update(id, { is_guest: true })).status).toBe('ok');
    expect(await linked()).toBeNull();
  });

  it('削除済み・別の会・存在しない選手は，区別なく player_not_found', async () => {
    const deleted = await insertPlayer(orgId, {
      name: '削除済',
      rank: 'D',
      deleted_at: new Date().toISOString(),
    });
    const other = await insertPlayer(otherOrgId, { name: '他会選手', rank: 'D' });
    for (const id of [deleted, other, crypto.randomUUID()]) {
      expect(await update(id, { rank: 'A' })).toEqual({ status: 'player_not_found' });
    }
    expect((await rowOf(deleted)).rank).toBe('D');
    expect((await rowOf(other)).rank).toBe('D');
  });
});

describe('出欠の回答の照合し直し', () => {
  it('登録すると，名前・よみが同じ回答（表記の違いは無視）に当たる．別の会の回答には触れない', async () => {
    const byName = await addResponse('照合　花子');
    const byKana = await addResponse('ショウゴウ・ハナコ');
    const unrelated = await addResponse('照合花');
    const otherOrg = await addResponse('照合花子', null, true);
    const res = await create({ name: '照合花子', name_kana: 'しょうごうはなこ' });
    expect(res.status).toBe('ok');
    expect(await matchedPlayer(byName)).toBe(res.player!.id);
    expect(await matchedPlayer(byKana)).toBe(res.player!.id);
    expect(await matchedPlayer(unrelated)).toBeNull();
    expect(await matchedPlayer(otherOrg)).toBeNull();

    // 同じ名前の 2 人目を登録すると，どちらか決められないので外れる（よみが違えばよみでは当たる）
    const second = await create(
      { name: '照合花子', name_kana: 'べつのよみ' },
      { allowSame: true },
    );
    expect(second.status).toBe('ok');
    expect(await matchedPlayer(byName)).toBeNull();
    expect(await matchedPlayer(byKana)).toBe(res.player!.id);
  });

  it('名前を変えると，前の名前の回答から外れ，新しい名前の回答に当たる', async () => {
    const id = await insertPlayer(orgId, { name: '旧姓太郎', name_kana: 'きゅうせい' });
    const oldName = await addResponse('旧姓太郎', id);
    const newName = await addResponse('新姓太郎');
    expect((await update(id, { rank: 'B' })).status).toBe('ok');
    expect(await matchedPlayer(oldName)).toBe(id);

    expect((await update(id, { name: '新姓太郎' })).status).toBe('ok');
    expect(await matchedPlayer(oldName)).toBeNull();
    expect(await matchedPlayer(newName)).toBe(id);
  });

  it('同じ名前の 2 人のうち 1 人の名前を変えると，残った 1 人に当たる', async () => {
    const stay = await insertPlayer(orgId, { name: '重複次郎', name_kana: 'のこる' });
    const leave = await insertPlayer(orgId, { name: '重複次郎', name_kana: 'かわる' });
    const response = await addResponse('重複次郎');
    expect((await update(leave, { name: '改名次郎' })).status).toBe('ok');
    expect(await matchedPlayer(response)).toBe(stay);
  });
});

describe('変更履歴', () => {
  it('本人の操作として，照合し直した回答も含めて 1 回の呼び出しが 1 つの操作に記録される', async () => {
    const response = await addResponse('履歴三郎');
    const created = await create({ name: '履歴三郎' });
    const id = created.player!.id;
    await update(id, { name: '履歴四郎' });

    const playerLogs = await logsOf(orgId, { recordId: id });
    expect(playerLogs.map((l) => l.action)).toEqual(['INSERT', 'UPDATE']);
    const responseLogs = (await logsOf(orgId, { recordId: response })).filter(
      (l) => l.action === 'UPDATE',
    );
    // 登録で当たり，改名で外れる
    expect(responseLogs.map((l) => l.new_data!.player_id)).toEqual([id, null]);
    for (const log of [...playerLogs, ...responseLogs]) {
      expect(log).toMatchObject({ user_id: editor.id, actor_type: 'user' });
    }
    expect(responseLogs.map((l) => l.operation_id)).toEqual(playerLogs.map((l) => l.operation_id));
    expect(playerLogs[0].operation_id).not.toBe(playerLogs[1].operation_id);
  });
});

describe.skipIf(!psqlAvailable)('SQL と TypeScript の規則の一致（二重管理のずれの検出）', () => {
  const HEX = (s: string) => Buffer.from(s, 'utf8').toString('hex');

  /** 1 回の psql で確かめる件数（出力が execFileSync の上限の 1MB に収まるようにする） */
  const CHUNK = 16_000;

  /** 関数を各入力に適用した結果 */
  function applySql(fn: string, inputs: string[]): string[] {
    if (inputs.length > CHUNK) {
      return [...applySql(fn, inputs.slice(0, CHUNK)), ...applySql(fn, inputs.slice(CHUNK))];
    }
    // 文字の取り違えを避けるため，16 進で渡して 16 進で受け取る．
    // convert_from の結果は照合順序が C になり lower() が英字にしか効かないため，表の列と同じ既定の照合順序に直す
    const values = inputs.map((s, i) => `(${i}, '${HEX(s)}')`).join(',');
    return psql(`
      SELECT 'r:' || encode(convert_to(public.${fn}(convert_from(decode(v.h, 'hex'), 'UTF8') COLLATE "default")::text, 'UTF8'), 'hex')
      FROM (VALUES ${values}) AS v(i, h) ORDER BY v.i;
    `)
      .split('\n')
      .map((line) => Buffer.from(line.slice(2), 'hex').toString('utf8'));
  }

  /** 基本多言語面の全ての文字（NUL とサロゲートを除く） */
  const BMP = Array.from({ length: 0xffff }, (_, i) => i + 1)
    .filter((c) => c < 0xd800 || c > 0xdfff)
    .map((c) => String.fromCharCode(c));

  /** 1 文字ずつ包んで SQL と TS の結果を比べ，違う文字のコードを返す */
  function differences(
    fn: string,
    wrap: (ch: string) => string,
    ts: (s: string) => string,
  ): string[] {
    const inputs = BMP.map(wrap);
    const actual = applySql(fn, inputs);
    expect(actual).toHaveLength(inputs.length);
    return BMP.filter((_, i) => actual[i] !== ts(inputs[i])).map((ch) =>
      ch.charCodeAt(0).toString(16).padStart(4, '0'),
    );
  }

  it('mcp_trim は trim と同じ', () => {
    expect(differences('mcp_trim', (ch) => `${ch}あ${ch}い${ch}`, (s) => s.trim())).toEqual([]);
    const samples = ['', ' ', '　 \t\n', ' 山田　太郎 \n', '\uFEFF　a\u00A0'];
    expect(applySql('mcp_trim', samples)).toEqual(samples.map((s) => s.trim()));
  });

  it('mcp_to_hiragana は toHiragana と同じ', () => {
    expect(differences('mcp_to_hiragana', (ch) => ch, toHiragana)).toEqual([]);
  });

  it('mcp_normalize_name は normalizeAttendanceName と同じ', () => {
    // 仕様に書かれた例外: Unicode の版の違いで，ごく新しい文字（ラテン文字拡張 D・キリル文字拡張 C）だけは異なりうる
    const recent = /^(a7[c-f].|1c8.)$/;
    const diff = differences('mcp_normalize_name', (ch) => ch, normalizeAttendanceName);
    expect(diff.filter((code) => !recent.test(code))).toEqual([]);

    const samples = [
      '',
      ' 　・',
      '山田　太郎',
      'ﾔﾏﾀﾞ ﾀﾛｳ',
      'ヤマダ・タロウ',
      'パピプﾊﾟﾋﾟﾌﾟ',
      'か\u3099き\u3099', // 結合文字の濁点
      'ＡＢＣ１２３ abc',
      'Smith, John-Paul Jr.',
      '髙橋 﨑山 神\uFA19',
      '𠮷野家',
      '葛\u{E0100}城', // 異体字セレクタ
      '㈱①Ⅳ㌔',
      'ヴヵヶヽヾー〜～',
      'ÀÉÎ ΑΣ İ ß',
      'a_b‐c－d―e-f，g、h､i｡j｡',
      'あ'.repeat(120),
    ];
    expect(applySql('mcp_normalize_name', samples)).toEqual(samples.map(normalizeAttendanceName));
  });

  it('mcp_text_length は文字列の length と同じ', () => {
    const samples = ['', 'a', 'あいう', '𠮷野家', '👨‍👩‍👧', 'か\u3099', '\uFFFF\u{10000}\u{10FFFF}'];
    expect(applySql('mcp_text_length', samples)).toEqual(samples.map((s) => String(s.length)));
  });
});
