// @vitest-environment node
/**
 * かるた会が使う区分テンプレートの持ち主の検査の統合テスト（ローカル Supabase の実 DB・Auth を叩く）。
 *
 * 仕様: SPEC_02「マルチテナント」（Issue #411）
 *   - organizations.grade_template_id に設定できるのは，NULL・共有・自分の会のテンプレートだけ
 *   - 存在しない ID とほかの会の ID は同じエラーで拒否する．値が変わらない更新は確かめない
 *   - テンプレートの会（grade_templates.org_id）の付け替えは常に拒否する
 *   - AI 連携の選手の登録・編集は，参照先がほかの会のテンプレートなら未設定と同じに扱う．
 *     選手の区分がほかの会のものなら，応答の区分は null にする
 * 対象: supabase/migrations/20261225075056_check_grade_template_owner.sql
 *
 * プリセットの適用と同じ順の操作と，その復元は audit_logs_restore.test.ts「区分テンプレート適用の復元」で確かめる。
 */
import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  addMember,
  admin,
  anonClient,
  createOrg,
  opClient,
  psql,
  psqlAvailable,
  userClient,
  type TestUser,
} from './audit-test-helpers';
import { Fixtures, SETUP_TIMEOUT_MS, insertPlayer, oauthClient } from './mcp-write-test-helpers';

const NOT_SELECTABLE = {
  code: '23503',
  message: 'organization_grade_template_not_selectable',
};
const ORG_IMMUTABLE = { code: '23514', message: 'grade_template_org_immutable' };
/** 利用者には grade_templates の UPDATE の権限が無い（トリガーより前に拒否される） */
const NO_PRIVILEGE = { code: '42501', message: 'permission denied for table grade_templates' };

const OWN_LABELS = ['自会一年', '自会二年'];
const OTHER_LABELS = ['他会甲', '他会乙'];
const SHARED_LABELS = ['共有初級', '共有上級'];

const fx = new Fixtures();
const sharedTemplateIds: string[] = [];

let orgA = '';
let orgB = '';
let master: TestUser; // orgA だけの master
let dualMaster: TestUser; // orgA・orgB の両方の master
let outsider: TestUser; // どちらにも所属しない
let ownTemplate = '';
let otherTemplate = '';
let sharedTemplate = '';

/** 会を作り，master と dualMaster を master として所属させる */
async function newOrg(label: string): Promise<string> {
  const id = await createOrg(`gto-${label}`);
  fx.orgIds.push(id);
  await addMember(master.id, id, 'master');
  await addMember(dualMaster.id, id, 'master');
  return id;
}

/** service role でテンプレートと選択肢を作る（orgId が null なら共有） */
async function addTemplate(orgId: string | null, labels: string[]): Promise<string> {
  const { data, error } = await admin
    .from('grade_templates')
    .insert({ name: `gto-${crypto.randomUUID().slice(0, 8)}`, org_id: orgId })
    .select('id')
    .single();
  expect(error).toBeNull();
  const id = data!.id as string;
  if (orgId === null) sharedTemplateIds.push(id);
  const options = labels.map((label, i) => ({ template_id: id, label, sort_order: i }));
  expect((await admin.from('grade_options').insert(options)).error).toBeNull();
  return id;
}

function setTemplate(client: SupabaseClient, orgId: string, templateId: string | null) {
  return client
    .from('organizations')
    .update({ grade_template_id: templateId })
    .eq('id', orgId)
    .select('grade_template_id');
}

async function templateOf(orgId: string): Promise<string | null> {
  const { data, error } = await admin
    .from('organizations')
    .select('grade_template_id')
    .eq('id', orgId)
    .single();
  expect(error).toBeNull();
  return data!.grade_template_id;
}

/** 検査が入る前からある「ほかの会のテンプレートを参照している会」を作る（トリガーを止めて書き込む） */
function forceTemplate(orgId: string, templateId: string): void {
  psql(`
    BEGIN;
    SET LOCAL session_replication_role = 'replica';
    UPDATE public.organizations SET grade_template_id = '${templateId}' WHERE id = '${orgId}';
    COMMIT;
  `);
}

async function newViolatingOrg(label: string): Promise<string> {
  const id = await newOrg(label);
  forceTemplate(id, otherTemplate);
  expect(await templateOf(id)).toBe(otherTemplate);
  return id;
}

/** 応答のうち，利用者に見えるエラーの内容 */
const visible = (error: PostgrestError | null) =>
  error && {
    code: error.code,
    message: error.message,
    details: error.details,
    hint: error.hint,
  };

beforeAll(async () => {
  master = await fx.user('gto-master');
  dualMaster = await fx.user('gto-dual');
  outsider = await fx.user('gto-outsider');
  orgA = await newOrg('a');
  orgB = await createOrg('gto-b');
  fx.orgIds.push(orgB);
  await addMember(dualMaster.id, orgB, 'master');
  ownTemplate = await addTemplate(orgA, OWN_LABELS);
  otherTemplate = await addTemplate(orgB, OTHER_LABELS);
  sharedTemplate = await addTemplate(null, SHARED_LABELS);
}, SETUP_TIMEOUT_MS);

afterAll(async () => {
  await fx.cleanup();
  if (sharedTemplateIds.length > 0) {
    const { error } = await admin.from('grade_templates').delete().in('id', sharedTemplateIds);
    expect(error).toBeNull();
  }
}, SETUP_TIMEOUT_MS);

describe('会が使うテンプレートの設定（UPDATE）', () => {
  const clients: [string, () => SupabaseClient][] = [
    ['master', () => userClient(master)],
    ['両方の会の master', () => userClient(dualMaster)],
    ['service role', () => admin],
  ];

  it.each(clients)('%s は，自分の会・共有のテンプレートと NULL を設定できる', async (_l, client) => {
    for (const templateId of [ownTemplate, sharedTemplate, null]) {
      const { data, error } = await setTemplate(client(), orgA, templateId);
      expect(error).toBeNull();
      expect(data).toEqual([{ grade_template_id: templateId }]);
    }
  });

  it.each(clients)(
    '%s でも，ほかの会のテンプレートと存在しない ID は同じエラーで拒否され，元の設定のまま',
    async (_l, client) => {
      expect((await setTemplate(admin, orgA, ownTemplate)).error).toBeNull();

      const other = await setTemplate(client(), orgA, otherTemplate);
      const missing = await setTemplate(client(), orgA, crypto.randomUUID());

      expect(other.error).toMatchObject(NOT_SELECTABLE);
      expect(visible(other.error)).toEqual(visible(missing.error));
      expect(other.status).toBe(missing.status);
      expect(await templateOf(orgA)).toBe(ownTemplate);
    },
  );

  it('会の ID も同時に変える更新で，ほかの会のテンプレートを自分の会のものに見せかけられない', async () => {
    const org = await newOrg('id-swap');
    const { error } = await admin
      .from('organizations')
      .update({ id: orgB, grade_template_id: otherTemplate })
      .eq('id', org);
    expect(error).toMatchObject(NOT_SELECTABLE);
    expect(await templateOf(org)).toBeNull();
  });
});

describe('会の作成（INSERT）', () => {
  function insertOrg(client: SupabaseClient, templateId: string | null, id?: string) {
    const orgId = id ?? crypto.randomUUID();
    // 拒否されずに作られた場合にも残さない
    if (!id) fx.orgIds.push(orgId);
    return client
      .from('organizations')
      .insert({ id: orgId, name: `gto-new-${orgId.slice(0, 8)}`, grade_template_id: templateId });
  }

  it('service role は，NULL と共有のテンプレートで作れる', async () => {
    for (const templateId of [null, sharedTemplate]) {
      expect((await insertOrg(admin, templateId)).error).toBeNull();
      expect(await templateOf(fx.orgIds.at(-1)!)).toBe(templateId);
    }
  });

  it('service role でも，ほかの会のテンプレートと存在しない ID は同じエラーで拒否され，会は作られない', async () => {
    const other = await insertOrg(admin, otherTemplate);
    const otherId = fx.orgIds.at(-1)!;
    const missing = await insertOrg(admin, crypto.randomUUID());

    expect(other.error).toMatchObject(NOT_SELECTABLE);
    expect(visible(other.error)).toEqual(visible(missing.error));
    const { data } = await admin.from('organizations').select('id').eq('id', otherId);
    expect(data).toEqual([]);
  });

  it.each<[string, () => SupabaseClient]>([
    ['未ログイン（anon）', () => anonClient()],
    ['その会に所属しない利用者', () => userClient(outsider)],
    ['その会の master', () => userClient(master)],
  ])(
    '%s が既存の会の ID を付けて作ろうとしても，その会の・ほかの会の・存在しないテンプレートを区別できない',
    async (_l, client) => {
      const results = [];
      for (const templateId of [ownTemplate, otherTemplate, crypto.randomUUID()]) {
        const { error, status } = await insertOrg(client(), templateId, orgA);
        expect(error).not.toBeNull();
        results.push({ status, ...visible(error) });
      }
      expect(results[1]).toEqual(results[0]);
      expect(results[2]).toEqual(results[0]);
    },
  );
});

describe.skipIf(!psqlAvailable)('既にほかの会のテンプレートを参照している会', () => {
  it('名前・並び順の変更と，同じ値の設定し直しは通る', async () => {
    const org = await newViolatingOrg('v-keep');
    const changes = [
      { name: `gto-renamed-${org.slice(0, 8)}` },
      { sort_order: ['grade', 'rank', 'name'] },
      { grade_template_id: otherTemplate },
      { name: `gto-both-${org.slice(0, 8)}`, grade_template_id: otherTemplate },
    ];
    for (const client of [userClient(master), admin]) {
      for (const change of changes) {
        const { data, error } = await client
          .from('organizations')
          .update(change)
          .eq('id', org)
          .select('*');
        expect(error, JSON.stringify(change)).toBeNull();
        expect(data, JSON.stringify(change)).toEqual([expect.objectContaining(change)]);
      }
    }
    expect(await templateOf(org)).toBe(otherTemplate);
  });

  it('master が，未設定・自分の会のテンプレート・共有のテンプレートへ直せる', async () => {
    const org = await newViolatingOrg('v-fix');
    const own = await addTemplate(org, ['直した区分']);
    for (const templateId of [null, own, sharedTemplate]) {
      forceTemplate(org, otherTemplate);
      const { data, error } = await setTemplate(userClient(master), org, templateId);
      expect(error).toBeNull();
      expect(data).toEqual([{ grade_template_id: templateId }]);
    }
  });

  it('別の，ほかの会のテンプレートへは変えられない', async () => {
    const org = await newViolatingOrg('v-other');
    const { error } = await setTemplate(userClient(dualMaster), org, ownTemplate);
    expect(error).toMatchObject(NOT_SELECTABLE);
    expect(await templateOf(org)).toBe(otherTemplate);
  });

  it('未設定へ直した操作を変更履歴から戻しても，ほかの会のテンプレートの参照には戻らない', async () => {
    const org = await newViolatingOrg('v-restore');
    const op = crypto.randomUUID();
    expect((await setTemplate(opClient(master, op), org, null)).error).toBeNull();
    const args = {
      p_org_id: org,
      p_mode: 'operation',
      p_operation_id: op,
      p_operation_user_id: master.id,
    };

    const preview = await userClient(master).rpc('restore_audit_changes', {
      ...args,
      p_dry_run: true,
    });
    expect(preview.error).toBeNull();
    expect(preview.data.items).toEqual([
      expect.objectContaining({
        table_name: 'organizations',
        status: 'error',
        reason: 'foreign_key_violation',
      }),
    ]);

    const run = await userClient(master).rpc('restore_audit_changes', {
      ...args,
      p_dry_run: false,
      p_expected_max_seq: preview.data.max_seq,
    });
    expect(run.error?.message).toContain('restore_failed');
    expect(await templateOf(org)).toBeNull();
  });
});

describe('テンプレートの会（org_id）の付け替え', () => {
  async function templateRow(id: string) {
    const { data, error } = await admin
      .from('grade_templates')
      .select('name, org_id, grade_options(label, org_id)')
      .eq('id', id)
      .single();
    expect(error).toBeNull();
    return data!;
  }

  it.each<
    [string, () => SupabaseClient, () => string | null, () => string | null, Partial<PostgrestError>]
  >([
    ['会 → 別の会（service role）', () => admin, () => orgA, () => orgB, ORG_IMMUTABLE],
    [
      '会 → 別の会（両方の会の master）',
      () => userClient(dualMaster),
      () => orgA,
      () => orgB,
      NO_PRIVILEGE,
    ],
    ['共有 → 会', () => admin, () => null, () => orgA, ORG_IMMUTABLE],
    ['会 → 共有', () => admin, () => orgA, () => null, ORG_IMMUTABLE],
  ])('%s は拒否され，テンプレートも区分も元のまま', async (_l, client, from, to, expected) => {
    const id = await addTemplate(from(), ['付け替え']);
    const before = await templateRow(id);

    // 名前も同時に変える更新は，名前も変わらない
    for (const change of [{ org_id: to() }, { org_id: to(), name: '付け替え後' }]) {
      const { error } = await client().from('grade_templates').update(change).eq('id', id);
      expect(error).toMatchObject(expected);
    }

    expect(before.org_id).toBe(from());
    expect(await templateRow(id)).toEqual(before);
  });

  it('名前の変更と，同じ org_id を含む更新は通る（service role）', async () => {
    const own = await addTemplate(orgA, ['改名']);
    const shared = await addTemplate(null, ['改名']);
    const cases: [string, string | null][] = [
      [own, orgA],
      [shared, null],
    ];
    for (const [id, orgId] of cases) {
      for (const change of [
        { name: `gto-${crypto.randomUUID().slice(0, 8)}` },
        { name: `gto-${crypto.randomUUID().slice(0, 8)}`, org_id: orgId },
      ]) {
        const { data, error } = await admin
          .from('grade_templates')
          .update(change)
          .eq('id', id)
          .select('name, org_id');
        expect(error).toBeNull();
        expect(data).toEqual([{ name: change.name, org_id: orgId }]);
      }
    }
  });
});

describe('AI 連携の選手の登録・編集', () => {
  let token = '';

  beforeAll(async () => {
    token = (await fx.connectWritable(master)).accessToken;
  }, SETUP_TIMEOUT_MS);

  async function rpc(name: string, args: Record<string, unknown>) {
    const { data, error } = await oauthClient(token).rpc(name, args);
    expect(error).toBeNull();
    return data;
  }

  const create = (orgId: string, player: Record<string, unknown>) =>
    rpc('mcp_create_player', {
      p_org_id: orgId,
      p_player: { name_kana: 'てすと', rank: 'C', ...player },
    });

  const update = (orgId: string, playerId: string, changes: Record<string, unknown>) =>
    rpc('mcp_update_player', { p_org_id: orgId, p_player_id: playerId, p_changes: changes });

  async function playersOf(orgId: string) {
    const { data, error } = await admin
      .from('players')
      .select('*')
      .eq('org_id', orgId)
      .order('id');
    expect(error).toBeNull();
    return data!;
  }

  const gradeNotFound = (available: string[]) => ({
    status: 'invalid_input',
    problems: [{ field: 'grade', reason: 'not_found', available_grades: available }],
  });

  it.skipIf(!psqlAvailable)(
    'ほかの会のテンプレートを参照する会では，どの区分名を渡しても保存されず，ほかの会の区分名を返さない',
    async () => {
      const org = await newViolatingOrg('v-mcp');
      await addTemplate(org, OWN_LABELS); // 使う設定になっていない自分の会のテンプレート
      const playerId = await insertPlayer(org, { name: '既存', name_kana: 'きぞん', rank: 'D' });
      const before = await playersOf(org);

      for (const grade of [...OTHER_LABELS, '存在しない', ...OWN_LABELS]) {
        // 応答の全体を比べる（ほかの会の区分名がどの項目にも無い）
        expect(await create(org, { name: '新規', grade }), grade).toEqual(gradeNotFound([]));
        expect(await update(org, playerId, { grade, rank: 'A' }), grade).toEqual(gradeNotFound([]));
      }
      expect(await playersOf(org)).toEqual(before);

      // 区分を使わない登録・編集は，未設定の会と同じようにできる
      expect(await create(org, { name: '区分なし' })).toMatchObject({
        status: 'ok',
        player: { name: '区分なし', grade: null },
      });
      expect(await update(org, playerId, { grade: null, rank: 'B' })).toMatchObject({
        status: 'ok',
        player: { rank: 'B', grade: null },
      });
    },
  );

  it.each<[string, () => Promise<[string, string]>, string[]]>([
    [
      '自分の会',
      async () => {
        const org = await newOrg('mcp-own');
        return [org, await addTemplate(org, OWN_LABELS)];
      },
      OWN_LABELS,
    ],
    ['共有', async () => [await newOrg('mcp-shared'), sharedTemplate], SHARED_LABELS],
  ])('%sのテンプレートでは，区分を保存でき，合わなければ選択肢を返す', async (_l, setup, labels) => {
    const [org, templateId] = await setup();
    expect((await setTemplate(admin, org, templateId)).error).toBeNull();

    const created = await create(org, { name: '区分あり', grade: labels[0] });
    expect(created).toMatchObject({ status: 'ok', player: { grade: labels[0] } });
    const id = created.player.id as string;
    expect(await update(org, id, { grade: labels[1] })).toMatchObject({
      status: 'ok',
      changed: true,
      previous: { grade: labels[0] },
      player: { grade: labels[1] },
    });

    const before = await playersOf(org);
    const { data: option } = await admin
      .from('grade_options')
      .select('id')
      .eq('template_id', templateId)
      .eq('label', labels[1])
      .single();
    expect(before).toEqual([expect.objectContaining({ id, grade_option_id: option!.id })]);
    expect(await create(org, { name: '区分違い', grade: OTHER_LABELS[0] })).toEqual(
      gradeNotFound(labels),
    );
    expect(await update(org, id, { grade: OTHER_LABELS[0] })).toEqual(gradeNotFound(labels));
    expect(await playersOf(org)).toEqual(before);
  });

  describe('選手の区分がほかの会のものを指しているとき', () => {
    async function optionOf(templateId: string, label: string): Promise<string> {
      const { data, error } = await admin
        .from('grade_options')
        .select('id')
        .eq('template_id', templateId)
        .eq('label', label)
        .single();
      expect(error).toBeNull();
      return data!.id;
    }

    /**
     * ほかの会の区分を指す選手がいる会を作る（会の設定は自分の会のテンプレート）．
     * 今は設定できないため（Issue #421），検査が入る前からある行として，トリガーを止めて書き込む
     */
    async function orgWithForeignGrade(label: string, name: string) {
      const org = await newOrg(label);
      const own = await addTemplate(org, OWN_LABELS);
      expect((await setTemplate(admin, org, own)).error).toBeNull();
      const foreignOption = await optionOf(otherTemplate, OTHER_LABELS[0]);
      const playerId = await insertPlayer(org, {
        name,
        name_kana: 'たかい',
        rank: 'D',
      });
      psql(`
        BEGIN;
        SET LOCAL session_replication_role = 'replica';
        UPDATE public.players SET grade_option_id = '${foreignOption}' WHERE id = '${playerId}';
        COMMIT;
      `);
      expect(await playersOf(org)).toEqual([
        expect.objectContaining({ id: playerId, grade_option_id: foreignOption }),
      ]);
      return { org, playerId, foreignOption };
    }

    function expectNoOtherLabels(res: unknown) {
      for (const label of OTHER_LABELS) expect(JSON.stringify(res)).not.toContain(label);
    }

    it.skipIf(!psqlAvailable)(
      '級だけの編集では，変更前・変更後とも区分は null で，ほかの会の区分名を返さない',
      async () => {
        const { org, playerId, foreignOption } = await orgWithForeignGrade('p-update', '他会区分');

        const res = await update(org, playerId, { rank: 'A' });

        expect(res).toMatchObject({
          status: 'ok',
          changed: true,
          previous: { id: playerId, rank: 'D', grade: null },
          player: { id: playerId, rank: 'A', grade: null },
        });
        expectNoOtherLabels(res);
        // 返し方だけの違いで，渡していない区分は書き換えない
        expect(await playersOf(org)).toEqual([
          expect.objectContaining({ id: playerId, rank: 'A', grade_option_id: foreignOption }),
        ]);
      },
    );

    it.skipIf(!psqlAvailable)(
      '同じ名前の登録で返す選手にも，ほかの会の区分名を出さない',
      async () => {
        const { org, playerId } = await orgWithForeignGrade('p-same', '同名');

        const res = await create(org, { name: '同名' });

        expect(res).toMatchObject({
          status: 'same_name_exists',
          players: [{ id: playerId, name: '同名', grade: null }],
        });
        expectNoOtherLabels(res);
        expect(await playersOf(org)).toHaveLength(1);
      },
    );

    it('自分の会の区分なら，会が今使っていないテンプレートのものでも名前を返す', async () => {
      const org = await newOrg('p-own-old');
      const old = await addTemplate(org, ['旧区分']);
      const playerId = await insertPlayer(org, {
        name: '旧区分者',
        rank: 'D',
        grade_option_id: await optionOf(old, '旧区分'),
      });
      expect(await update(org, playerId, { rank: 'A' })).toMatchObject({
        status: 'ok',
        previous: { grade: '旧区分' },
        player: { grade: '旧区分' },
      });
    });
  });
});

describe('トリガー関数の実行権限', () => {
  const FUNCTIONS = ['organizations_check_grade_template', 'grade_templates_reject_org_change'];

  it.each(FUNCTIONS)('%s は RPC で呼べない', async (fn) => {
    for (const client of [anonClient(), userClient(master)]) {
      const { data, error } = await client.rpc(fn);
      expect(error).not.toBeNull();
      expect(data).toBeNull();
    }
  });

  it.skipIf(!psqlAvailable).each(FUNCTIONS)('%s の EXECUTE は誰にも付いていない', (fn) => {
    const out = psql(`
      SELECT r || ':' || has_function_privilege(r, 'public.${fn}()', 'EXECUTE')
      FROM unnest(ARRAY['anon', 'authenticated', 'service_role']) r ORDER BY r;
    `);
    expect(out.split('\n')).toEqual(['anon:false', 'authenticated:false', 'service_role:false']);
  });
});
