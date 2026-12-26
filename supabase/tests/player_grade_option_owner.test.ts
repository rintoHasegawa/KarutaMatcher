// @vitest-environment node
/**
 * 選手の区分の持ち主の検査の統合テスト（ローカル Supabase の実 DB・Auth を叩く）。
 *
 * 仕様: SPEC_02「マルチテナント」（Issue #421）
 *   - players.grade_option_id に設定できるのは，NULL・共有のテンプレートの区分・自分の会のテンプレートの区分だけ
 *   - 存在しない ID とほかの会の ID は同じエラーで拒否する．会のメンバーでない人には区分によらず同じエラーを返す
 *   - 区分も会も変わらない更新は確かめない
 *   - 選手の会（org_id）の付け替えは，区分によらず拒否する（20261225154126_access_least_privilege.sql）
 *   - 区分のテンプレート（grade_options.template_id）の付け替えは常に拒否する
 * 対象: supabase/migrations/20261225131457_check_player_grade_option_owner.sql
 *
 * テンプレートの適用（置き換え）の復元で選手の区分が戻ることは audit_logs_restore.test.ts
 * 「区分テンプレート適用の復元」，AI 連携の応答は grade_template_owner.test.ts・mcp_players.test.ts で確かめる。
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
import { Fixtures, SETUP_TIMEOUT_MS, insertPlayer } from './mcp-write-test-helpers';

const NOT_SELECTABLE = { code: '23503', message: 'player_grade_option_not_selectable' };
const TEMPLATE_IMMUTABLE = { code: '23514', message: 'grade_option_template_immutable' };
const ORG_IMMUTABLE = { code: '23514', message: 'org_id_immutable' };
const RLS_VIOLATION = { code: '42501' };
/** anon には表の権限が無いので，区分を確かめるトリガーより前に拒否される */
const NO_PRIVILEGE = { code: '42501', message: 'permission denied for table players' };

const fx = new Fixtures();
const sharedTemplateIds: string[] = [];

let orgA = '';
let orgB = '';
let master: TestUser; // orgA だけの master
let dualMaster: TestUser; // orgA・orgB の両方の master
let outsider: TestUser; // どちらにも所属しない

interface Template {
  id: string;
  options: string[];
}
let ownTemplate: Template; // orgA が使っているテンプレート
let unusedTemplate: Template; // orgA のものだが，会が使っていないテンプレート
let otherTemplate: Template; // orgB のテンプレート
let sharedTemplate: Template;

/** service role でテンプレートと区分 2 つを作る（orgId が null なら共有） */
async function addTemplate(orgId: string | null): Promise<Template> {
  const { data, error } = await admin
    .from('grade_templates')
    .insert({ name: `pgo-${crypto.randomUUID().slice(0, 8)}`, org_id: orgId })
    .select('id')
    .single();
  expect(error).toBeNull();
  const id = data!.id as string;
  if (orgId === null) sharedTemplateIds.push(id);
  const options = [crypto.randomUUID(), crypto.randomUUID()];
  const rows = options.map((optionId, i) => ({
    id: optionId,
    template_id: id,
    label: `区分${i + 1}`,
    sort_order: i,
  }));
  expect((await admin.from('grade_options').insert(rows)).error).toBeNull();
  return { id, options };
}

const newPlayer = (orgId: string, gradeOptionId: string | null = null) =>
  insertPlayer(orgId, { name: '区分選手', rank: 'D', grade_option_id: gradeOptionId });

async function playerRow(id: string) {
  const { data, error } = await admin.from('players').select('*').eq('id', id).single();
  expect(error).toBeNull();
  return data!;
}

function updatePlayer(client: SupabaseClient, id: string, change: Record<string, unknown>) {
  return client.from('players').update(change).eq('id', id).select('*');
}

/** 検査が入る前からある「ほかの会の区分を指す選手」を作る（トリガーを止めて書き込む） */
async function newViolatingPlayer(): Promise<string> {
  const id = await newPlayer(orgA);
  psql(`
    BEGIN;
    SET LOCAL session_replication_role = 'replica';
    UPDATE public.players SET grade_option_id = '${otherTemplate.options[0]}' WHERE id = '${id}';
    COMMIT;
  `);
  expect((await playerRow(id)).grade_option_id).toBe(otherTemplate.options[0]);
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

const WRITERS: [string, () => SupabaseClient][] = [
  ['master', () => userClient(master)],
  ['両方の会の master', () => userClient(dualMaster)],
  ['service role', () => admin],
];
/** 両方の会に書き込める人 */
const DUAL_WRITERS = WRITERS.slice(1);

beforeAll(async () => {
  master = await fx.user('pgo-master');
  dualMaster = await fx.user('pgo-dual');
  outsider = await fx.user('pgo-outsider');
  orgA = await createOrg('pgo-a');
  fx.orgIds.push(orgA);
  orgB = await createOrg('pgo-b');
  fx.orgIds.push(orgB);
  await addMember(master.id, orgA, 'master');
  await addMember(dualMaster.id, orgA, 'master');
  await addMember(dualMaster.id, orgB, 'master');
  ownTemplate = await addTemplate(orgA);
  unusedTemplate = await addTemplate(orgA);
  otherTemplate = await addTemplate(orgB);
  sharedTemplate = await addTemplate(null);
  const { error } = await admin
    .from('organizations')
    .update({ grade_template_id: ownTemplate.id })
    .eq('id', orgA);
  expect(error).toBeNull();
}, SETUP_TIMEOUT_MS);

afterAll(async () => {
  await fx.cleanup();
  if (sharedTemplateIds.length > 0) {
    const { error } = await admin.from('grade_templates').delete().in('id', sharedTemplateIds);
    expect(error).toBeNull();
  }
}, SETUP_TIMEOUT_MS);

describe('選手の区分の設定', () => {
  const selectable = () => [
    ownTemplate.options[0],
    unusedTemplate.options[0],
    sharedTemplate.options[0],
    null,
  ];

  it.each(WRITERS)(
    '%s は，自分の会（使っていないテンプレートを含む）・共有の区分と NULL で登録・更新できる',
    async (_l, client) => {
      const id = await newPlayer(orgA);
      for (const optionId of selectable()) {
        const inserted = await client()
          .from('players')
          .insert({ org_id: orgA, name: '登録', rank: 'C', grade_option_id: optionId })
          .select('grade_option_id');
        expect(inserted.error).toBeNull();
        expect(inserted.data).toEqual([{ grade_option_id: optionId }]);

        const updated = await updatePlayer(client(), id, { grade_option_id: optionId });
        expect(updated.error).toBeNull();
        expect(updated.data).toEqual([expect.objectContaining({ id, grade_option_id: optionId })]);
      }
    },
  );

  it.each(WRITERS)(
    '%s でも，ほかの会の区分と存在しない ID での登録は同じエラーで拒否され，選手は作られない',
    async (_l, client) => {
      const ids = [crypto.randomUUID(), crypto.randomUUID()];
      const insert = (id: string, optionId: string) =>
        client()
          .from('players')
          .insert({ id, org_id: orgA, name: '拒否', rank: 'C', grade_option_id: optionId });

      const other = await insert(ids[0], otherTemplate.options[0]);
      const missing = await insert(ids[1], crypto.randomUUID());

      expect(other.error).toMatchObject(NOT_SELECTABLE);
      expect(visible(other.error)).toEqual(visible(missing.error));
      expect(other.status).toBe(missing.status);
      expect((await admin.from('players').select('id').in('id', ids)).data).toEqual([]);
    },
  );

  it.each(WRITERS)(
    '%s でも，ほかの会の区分と存在しない ID への更新は同じエラーで拒否され，行は変わらない',
    async (_l, client) => {
      const id = await newPlayer(orgA, ownTemplate.options[0]);
      const before = await playerRow(id);

      // 級も同時に変える更新は，級も変わらない
      const change = (optionId: string) => ({ grade_option_id: optionId, rank: 'A' });
      const other = await updatePlayer(client(), id, change(otherTemplate.options[0]));
      const missing = await updatePlayer(client(), id, change(crypto.randomUUID()));

      expect(other.error).toMatchObject(NOT_SELECTABLE);
      expect(visible(other.error)).toEqual(visible(missing.error));
      expect(other.status).toBe(missing.status);
      expect(await playerRow(id)).toEqual(before);
    },
  );

  it('まとめての登録に 1 人でもほかの会の区分があれば，全員登録されない', async () => {
    const ids = [crypto.randomUUID(), crypto.randomUUID()];
    const { error } = await userClient(master)
      .from('players')
      .insert([
        {
          id: ids[0],
          org_id: orgA,
          name: '一',
          rank: 'C',
          grade_option_id: ownTemplate.options[0],
        },
        {
          id: ids[1],
          org_id: orgA,
          name: '二',
          rank: 'C',
          grade_option_id: otherTemplate.options[0],
        },
      ]);
    expect(error).toMatchObject(NOT_SELECTABLE);
    expect((await admin.from('players').select('id').in('id', ids)).data).toEqual([]);
  });
});

describe('会のメンバーでない人の書き込み', () => {
  const NON_MEMBERS: [string, () => SupabaseClient, { code: string; message: string }][] = [
    ['未ログイン（anon）', () => anonClient(), NO_PRIVILEGE],
    ['所属しない利用者', () => userClient(outsider), NOT_SELECTABLE],
  ];
  const insert = (client: SupabaseClient, id: string, optionId: string | null) =>
    client
      .from('players')
      .insert({ id, org_id: orgA, name: '部外者', rank: 'C', grade_option_id: optionId });

  it.each(NON_MEMBERS)(
    '%s の区分付きの登録は，その会の・共有の・別の会の・存在しない区分のどれでも同じエラーになる',
    async (_l, client, expected) => {
      const ids: string[] = [];
      const results = [];
      for (const optionId of [
        ownTemplate.options[0],
        unusedTemplate.options[0],
        sharedTemplate.options[0],
        otherTemplate.options[0],
        crypto.randomUUID(),
      ]) {
        ids.push(crypto.randomUUID());
        const { error, status } = await insert(client(), ids.at(-1)!, optionId);
        expect(error).toMatchObject(expected);
        results.push({ status, ...visible(error) });
      }
      for (const result of results) expect(result).toEqual(results[0]);
      expect((await admin.from('players').select('id').in('id', ids)).data).toEqual([]);
    },
  );

  it.each(NON_MEMBERS)('%s の区分なしの登録も拒否される', async (_l, client) => {
    const id = crypto.randomUUID();
    const { error } = await insert(client(), id, null);
    expect(error).toMatchObject(RLS_VIOLATION);
    expect((await admin.from('players').select('id').eq('id', id)).data).toEqual([]);
  });

  it('自分の会の選手を，所属しない会へ区分付きで移そうとしても，移す先の会の区分かは分からない', async () => {
    const id = await newPlayer(orgA);
    const before = await playerRow(id);
    const results = [];
    for (const optionId of [
      otherTemplate.options[0],
      sharedTemplate.options[0],
      ownTemplate.options[0],
      crypto.randomUUID(),
    ]) {
      const { error, status } = await updatePlayer(userClient(master), id, {
        org_id: orgB,
        grade_option_id: optionId,
      });
      expect(error).toMatchObject(NOT_SELECTABLE);
      results.push({ status, ...visible(error) });
    }
    for (const result of results) expect(result).toEqual(results[0]);
    expect(await playerRow(id)).toEqual(before);
  });
});

describe('選手の会（org_id）の変更', () => {
  it.each(DUAL_WRITERS)(
    '%s でも，元の会の区分を保ったまま別の会へは移せず，行は変わらない',
    async (_l, client) => {
      const id = await newPlayer(orgA, ownTemplate.options[0]);
      const before = await playerRow(id);
      for (const change of [
        { org_id: orgB },
        { org_id: orgB, grade_option_id: ownTemplate.options[0] },
      ]) {
        const { error } = await updatePlayer(client(), id, change);
        expect(error).toMatchObject(NOT_SELECTABLE);
      }
      expect(await playerRow(id)).toEqual(before);
    },
  );

  it.each(DUAL_WRITERS)(
    '%s が，区分を未設定・移す先の会の区分・共有の区分にしても，会は変えられない',
    async (_l, client) => {
      for (const optionId of [null, otherTemplate.options[0], sharedTemplate.options[0]]) {
        const id = await newPlayer(orgA, ownTemplate.options[0]);
        const before = await playerRow(id);
        const { error } = await updatePlayer(client(), id, {
          org_id: orgB,
          grade_option_id: optionId,
        });
        expect(error).toMatchObject(ORG_IMMUTABLE);
        expect(await playerRow(id)).toEqual(before);
      }
    },
  );
});

describe.skipIf(!psqlAvailable)('既にほかの会の区分を指している選手', () => {
  it.each(WRITERS)(
    '%s は，区分を変えない更新と，同じ値の区分を含む更新ができる',
    async (_l, client) => {
      const id = await newViolatingPlayer();
      const foreign = otherTemplate.options[0];
      for (const change of [
        { rank: 'A' },
        { grade_option_id: foreign },
        { rank: 'B', grade_option_id: foreign },
        { rank: 'C', grade_option_id: foreign, org_id: orgA },
      ]) {
        const { data, error } = await updatePlayer(client(), id, change);
        expect(error, JSON.stringify(change)).toBeNull();
        expect(data, JSON.stringify(change)).toEqual([
          expect.objectContaining({ ...change, id, grade_option_id: foreign }),
        ]);
      }
    },
  );

  it('未設定・自分の会の区分・共有の区分へ直せる', async () => {
    for (const optionId of [null, ownTemplate.options[0], sharedTemplate.options[0]]) {
      const id = await newViolatingPlayer();
      const { data, error } = await updatePlayer(userClient(master), id, {
        grade_option_id: optionId,
      });
      expect(error).toBeNull();
      expect(data).toEqual([expect.objectContaining({ id, grade_option_id: optionId })]);
    }
  });

  it.each(WRITERS)('%s でも，別の，ほかの会の区分へは変えられない', async (_l, client) => {
    const id = await newViolatingPlayer();
    const before = await playerRow(id);
    const { error } = await updatePlayer(client(), id, {
      grade_option_id: otherTemplate.options[1],
    });
    expect(error).toMatchObject(NOT_SELECTABLE);
    expect(await playerRow(id)).toEqual(before);
  });
});

describe('区分のテンプレート（template_id）の付け替え', () => {
  async function optionRow(id: string) {
    const { data, error } = await admin.from('grade_options').select('*').eq('id', id).single();
    expect(error).toBeNull();
    return data!;
  }

  it.each<[string, () => SupabaseClient, () => string | null, () => Template]>([
    ['自分の会の中（master）', () => userClient(master), () => orgA, () => unusedTemplate],
    ['自分の会の中（service role）', () => admin, () => orgA, () => unusedTemplate],
    [
      'ほかの会（両方の会の master）',
      () => userClient(dualMaster),
      () => orgA,
      () => otherTemplate,
    ],
    ['ほかの会（service role）', () => admin, () => orgA, () => otherTemplate],
    ['会 → 共有（service role）', () => admin, () => orgA, () => sharedTemplate],
    ['共有 → 会（service role）', () => admin, () => null, () => ownTemplate],
  ])('%s への付け替えは拒否され，区分は元のまま', async (_l, client, from, to) => {
    const { options } = await addTemplate(from());
    const before = await optionRow(options[0]);
    // 名前も同時に変える更新は，名前も変わらない
    for (const change of [{ template_id: to().id }, { template_id: to().id, label: '変更後' }]) {
      const { error } = await client().from('grade_options').update(change).eq('id', options[0]);
      expect(error).toMatchObject(TEMPLATE_IMMUTABLE);
    }
    expect(await optionRow(options[0])).toEqual(before);
  });

  it.each(WRITERS)(
    '%s は，名前・並び順の変更と，同じ template_id を含む更新ができる',
    async (_l, client) => {
      const { id: templateId, options } = await addTemplate(orgA);
      for (const change of [
        { label: '改名' },
        { sort_order: 9 },
        { template_id: templateId },
        { template_id: templateId, label: '再改名', sort_order: 5 },
      ]) {
        const { data, error } = await client()
          .from('grade_options')
          .update(change)
          .eq('id', options[0])
          .select('*');
        expect(error, JSON.stringify(change)).toBeNull();
        expect(data, JSON.stringify(change)).toEqual([expect.objectContaining(change)]);
      }
    },
  );
});

describe('区分・テンプレートの削除と復元', () => {
  it.each(WRITERS)(
    '%s が区分・テンプレートを削除すると，選手の区分は NULL になる',
    async (_l, client) => {
      const template = await addTemplate(orgA);
      const players = [
        await newPlayer(orgA, template.options[0]),
        await newPlayer(orgA, template.options[1]),
      ];

      const option = await client()
        .from('grade_options')
        .delete()
        .eq('id', template.options[0])
        .select('id');
      expect(option.error).toBeNull();
      expect(option.data).toHaveLength(1);
      expect((await playerRow(players[0])).grade_option_id).toBeNull();
      expect((await playerRow(players[1])).grade_option_id).toBe(template.options[1]);

      const deleted = await client()
        .from('grade_templates')
        .delete()
        .eq('id', template.id)
        .select('id');
      expect(deleted.error).toBeNull();
      expect(deleted.data).toHaveLength(1);
      expect((await playerRow(players[1])).grade_option_id).toBeNull();
    },
  );

  function restore(operationId: string, args: Record<string, unknown>) {
    return userClient(master).rpc('restore_audit_changes', {
      p_org_id: orgA,
      p_mode: 'operation',
      p_operation_id: operationId,
      p_operation_user_id: master.id,
      ...args,
    });
  }

  it('区分だけを削除した操作を変更履歴から戻すと，区分と選手の区分が戻る', async () => {
    const { options } = await addTemplate(orgA);
    const id = await newPlayer(orgA, options[0]);
    const op = crypto.randomUUID();
    const deleted = await opClient(master, op).from('grade_options').delete().eq('id', options[0]);
    expect(deleted.error).toBeNull();
    expect((await playerRow(id)).grade_option_id).toBeNull();

    const preview = await restore(op, { p_dry_run: true });
    expect(preview.error).toBeNull();
    const run = await restore(op, {
      p_dry_run: false,
      p_expected_max_seq: preview.data.max_seq,
    });
    expect(run.error).toBeNull();

    const { data } = await admin.from('grade_options').select('id').eq('id', options[0]);
    expect(data).toEqual([{ id: options[0] }]);
    expect((await playerRow(id)).grade_option_id).toBe(options[0]);
  });

  it.skipIf(!psqlAvailable)(
    'ほかの会の区分を未設定へ直した操作を変更履歴から戻しても，ほかの会の区分には戻らない',
    async () => {
      const id = await newViolatingPlayer();
      const op = crypto.randomUUID();
      const fixed = await updatePlayer(opClient(master, op), id, { grade_option_id: null });
      expect(fixed.error).toBeNull();

      const preview = await restore(op, { p_dry_run: true });
      expect(preview.error).toBeNull();
      expect(preview.data.items).toEqual([
        expect.objectContaining({
          table_name: 'players',
          status: 'error',
          reason: 'foreign_key_violation',
        }),
      ]);
      const run = await restore(op, {
        p_dry_run: false,
        p_expected_max_seq: preview.data.max_seq,
      });
      expect(run.error?.message).toContain('restore_failed');
      expect((await playerRow(id)).grade_option_id).toBeNull();
    },
  );
});

describe('トリガー関数の実行権限', () => {
  const FUNCTIONS = ['players_check_grade_option', 'grade_options_reject_template_change'];

  it.each(FUNCTIONS)('%s は RPC で呼べない', async (fn) => {
    for (const client of [anonClient(), userClient(master), admin]) {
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
