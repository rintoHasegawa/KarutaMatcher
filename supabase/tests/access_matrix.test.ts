// @vitest-environment node
/**
 * DB の権限が一覧（access-matrix.ts）どおりかの統合テスト（ローカル Supabase の実 DB・Auth を叩く）。
 *
 * 仕様: SPEC_02「権限ごとの操作範囲」「権限を守る仕組み」．規約: .claude/rules/access-control.md
 * 対象: public の全テーブル・全関数（20261225154126_access_least_privilege.sql ほか全マイグレーション）
 *   1. カタログの検査: DB の権限・RLS・ポリシー・関数・外部キーが，一覧と完全に一致する．
 *      テーブルや関数を足して権限を決め忘れると，ここで失敗する
 *   2. 検査の自己テスト: わざと違反を作り（トランザクションの中で作って取り消す），1 の検査が見つけられる
 *   3. 総当たり: 表 × 操作 × 立場ごとに API（PostgREST）から実際に読み書きし，一覧どおりに通る・拒否される
 *
 * 前提: ローカルスタックが起動していること。1・2 は docker が使えないときだけスキップする（CI では必ず実行する）。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CHECKS, type Check, fetchCatalog, findProblems } from './access-catalog';
import { OPERATIONS, ROLES, TABLES, type Operation, type Role } from './access-matrix';
import {
  addMember,
  admin,
  anonClient,
  createOrg,
  psql,
  psqlAvailable,
  userClient,
  type TestUser,
} from './audit-test-helpers';
import { Fixtures, SETUP_TIMEOUT_MS, oauthClient } from './mcp-write-test-helpers';

const CHECK_NAMES = Object.keys(CHECKS) as Check[];

// ------------------------------------------------------------
// 1. カタログの検査
// ------------------------------------------------------------

it('CI では psql を使える（使えないと，権限の漏れの検査が黙ってスキップされる）', () => {
  if (process.env.CI) expect(psqlAvailable).toBe(true);
});

it('API に公開するスキーマは public と graphql_public だけ', () => {
  // 検査は public だけを見る．公開するスキーマを増やすなら，そのスキーマも検査の対象にする
  const config = readFileSync(path.resolve(__dirname, '../config.toml'), 'utf8');
  expect(config.match(/^schemas = (.*)$/m)?.[1]).toBe('["public", "graphql_public"]');
});

describe.skipIf(!psqlAvailable)('DB の権限と一覧の一致', () => {
  let problems: ReturnType<typeof findProblems>;
  beforeAll(() => {
    problems = findProblems(fetchCatalog());
  });

  it.each(CHECK_NAMES.map((check) => [CHECKS[check], check] as const))('%s', (_label, check) => {
    expect(problems[check]).toEqual([]);
  });
});

describe.skipIf(!psqlAvailable)('既定の権限', () => {
  it('新しく作ったテーブル・ビュー・シーケンス・関数は，anon・authenticated・PUBLIC から使えない', () => {
    const out = psql(`
      BEGIN;
      CREATE TABLE public.probe_table (id serial PRIMARY KEY);
      CREATE VIEW public.probe_view AS SELECT 1 AS id;
      CREATE FUNCTION public.probe_function() RETURNS integer LANGUAGE sql AS 'SELECT 1';
      WITH acl AS (
        SELECT c.relname::text AS name, a.grantee, a.privilege_type
        FROM pg_class c,
          aclexplode(coalesce(c.relacl, acldefault(CASE c.relkind WHEN 'S' THEN 's' ELSE 'r' END::"char", c.relowner))) a
        WHERE c.relnamespace = 'public'::regnamespace AND c.relname LIKE 'probe\\_%' AND c.relkind IN ('r', 'v', 'S')
        UNION ALL
        SELECT p.proname::text, a.grantee, a.privilege_type
        FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'probe_function'
      )
      SELECT DISTINCT 'acl:' || name || ':' || CASE WHEN grantee = 0 THEN 'PUBLIC' ELSE grantee::regrole::text END
      FROM acl;
      ROLLBACK;
    `);
    const grants = out.split('\n').filter((l) => l.startsWith('acl:'));
    // 所有者（postgres）と service_role（サーバーだけが持つ鍵）だけ
    expect(grants.sort()).toEqual(
      ['probe_function', 'probe_table', 'probe_table_id_seq', 'probe_view']
        .flatMap((name) => [`acl:${name}:postgres`, `acl:${name}:service_role`])
        .sort(),
    );
  });
});

// ------------------------------------------------------------
// 2. 検査の自己テスト（違反を見つけられる）
// ------------------------------------------------------------

describe.skipIf(!psqlAvailable)('カタログの検査は，わざと作った違反を見つける', () => {
  const FN = (name: string, options = `SET search_path = ''`) =>
    `CREATE FUNCTION public.${name}() RETURNS integer LANGUAGE sql ${options} AS 'SELECT 1';`;

  it.each<[string, string, Check, RegExp]>([
    [
      '一覧に無いテーブル',
      'CREATE TABLE public.probe (id integer);',
      'unlisted',
      /^probe が一覧に無い．access-matrix\.ts の TABLES に足して権限を決める/,
    ],
    [
      '一覧に無いビュー',
      'CREATE VIEW public.probe AS SELECT 1 AS id;',
      'unlisted',
      /^probe が一覧に無い/,
    ],
    [
      '一覧に無いマテリアライズドビュー',
      'CREATE MATERIALIZED VIEW public.probe AS SELECT 1 AS id;',
      'unlisted',
      /^probe が一覧に無い/,
    ],
    [
      '一覧に無い関数',
      FN('probe'),
      'unlisted',
      /^probe\(\) が一覧に無い．access-matrix\.ts の FUNCTIONS に足して権限を決める/,
    ],
    [
      '同じ名前で引数の違う関数',
      `CREATE FUNCTION public.keepalive(p integer) RETURNS integer LANGUAGE sql SET search_path = '' AS 'SELECT 1';`,
      'unlisted',
      /^keepalive\(integer\) が一覧に無い/,
    ],
    [
      'DB から消えた関数',
      'DROP FUNCTION public.keepalive();',
      'unlisted',
      /^keepalive\(\) は DB に無い/,
    ],
    [
      'RLS の無いテーブル',
      'CREATE TABLE public.probe (id integer);',
      'rls',
      /^probe の RLS が無効/,
    ],
    [
      '今あるテーブルの RLS の無効化',
      'ALTER TABLE public.players DISABLE ROW LEVEL SECURITY;',
      'rls',
      /^players の RLS が無効/,
    ],
    [
      'anon への GRANT',
      'GRANT SELECT ON public.players TO anon;',
      'tablePrivileges',
      /^anon に players の SELECT が付いている/,
    ],
    [
      'anon への列だけの GRANT',
      'GRANT SELECT (name) ON public.players TO anon;',
      'tablePrivileges',
      /^anon に players の列（name）の権限が付いている/,
    ],
    [
      'PUBLIC への GRANT',
      'GRANT SELECT ON public.users TO PUBLIC;',
      'tablePrivileges',
      /^anon に users の SELECT が付いている/,
    ],
    [
      '一覧に無い操作の GRANT',
      'GRANT DELETE ON public.players TO authenticated;',
      'tablePrivileges',
      /^authenticated に，一覧に無い players の DELETE が付いている/,
    ],
    [
      'RLS の効かない TRUNCATE・MAINTAIN の GRANT',
      'GRANT TRUNCATE, MAINTAIN ON public.matches TO authenticated;',
      'tablePrivileges',
      /^authenticated に，一覧に無い matches の MAINTAIN, TRUNCATE が付いている/,
    ],
    [
      '招待トークンの列の GRANT',
      'GRANT SELECT (token) ON public.invitations TO authenticated;',
      'tablePrivileges',
      /^authenticated が invitations の列（token）を SELECT できる/,
    ],
    [
      '列ごとに権限を付けた表への列の追加',
      'ALTER TABLE public.invitations ADD COLUMN probe text;',
      'tablePrivileges',
      /^authenticated が invitations の列（probe）を SELECT できない/,
    ],
    [
      '使う権限の取り上げ',
      'REVOKE DELETE ON public.matches FROM authenticated;',
      'tablePrivileges',
      /^authenticated に matches の DELETE が付いていない/,
    ],
    [
      'シーケンスの GRANT',
      'GRANT USAGE ON SEQUENCE public.audit_logs_seq_seq TO authenticated;',
      'tablePrivileges',
      /^authenticated にシーケンス audit_logs_seq_seq の USAGE が付いている/,
    ],
    [
      'security_invoker の無いビュー',
      'CREATE VIEW public.probe AS SELECT * FROM public.players;',
      'views',
      /^ビュー probe に security_invoker = true が無い/,
    ],
    [
      'security_invoker = false のビュー',
      'CREATE VIEW public.probe WITH (security_invoker = false) AS SELECT * FROM public.players;',
      'views',
      /^ビュー probe に security_invoker = true が無い/,
    ],
    [
      'PUBLIC が実行できる関数',
      `${FN('probe')} GRANT EXECUTE ON FUNCTION public.probe() TO PUBLIC;`,
      'functionPrivileges',
      /^probe\(\) を実行できるのは PUBLIC, service_role（一覧では なし）/,
    ],
    [
      '今ある内部用の関数の公開',
      'GRANT EXECUTE ON FUNCTION public.purge_expired_audit_logs() TO authenticated;',
      'functionPrivileges',
      /^purge_expired_audit_logs\(\) を実行できるのは authenticated（一覧では なし）/,
    ],
    [
      '実行できるトリガー関数',
      'GRANT EXECUTE ON FUNCTION public.reject_org_id_change() TO anon;',
      'functionPrivileges',
      /^トリガー関数 reject_org_id_change\(\) の EXECUTE が anon に付いている/,
    ],
    [
      'search_path を固定していない SECURITY DEFINER 関数',
      FN('probe', 'SECURITY DEFINER'),
      'searchPath',
      /^probe\(\) に SET search_path = '' が無い/,
    ],
    [
      'search_path が空でない SECURITY DEFINER 関数',
      FN('probe', 'SECURITY DEFINER SET search_path = public'),
      'searchPath',
      /^probe\(\) に SET search_path = '' が無い/,
    ],
    [
      '条件が true のポリシー',
      'CREATE POLICY probe ON public.players FOR SELECT TO authenticated USING (true);',
      'policies',
      /^players\.probe の USING（true）が，会への所属・ロール・本人かのどれも確かめていない/,
    ],
    [
      'WITH CHECK が true のポリシー',
      `CREATE POLICY probe ON public.players FOR UPDATE TO authenticated
         USING (public.is_org_member(org_id)) WITH CHECK (true);`,
      'policies',
      /^players\.probe の WITH CHECK（true）/,
    ],
    [
      'TO を省いた（anon にも当てはまる）ポリシー',
      'CREATE POLICY probe ON public.players FOR SELECT USING (public.is_org_member(org_id));',
      'policies',
      /^players\.probe の対象ロールが public/,
    ],
    [
      '例外の名前を付けた，許すほうのポリシー',
      `CREATE POLICY oauth_client_no_select ON public.players FOR SELECT USING (public.is_org_member(org_id));`,
      'policies',
      /^players\.oauth_client_no_select の対象ロールが public/,
    ],
    [
      '許していない操作のポリシー',
      `CREATE POLICY probe ON public.players FOR ALL TO authenticated USING (public.is_org_member(org_id));`,
      'policyCoverage',
      /^players の DELETE は許していないのに，許すポリシーがある/,
    ],
    [
      '許した操作のポリシーの削除',
      'DROP POLICY players_select ON public.players;',
      'policyCoverage',
      /^players の SELECT を許すポリシーが無い/,
    ],
    [
      'AI に読ませない表の，拒否するポリシーの削除',
      'DROP POLICY oauth_client_no_select ON public.attendance_answer_links;',
      'policyCoverage',
      /^attendance_answer_links は AI に読ませない表なのに/,
    ],
    [
      'org_id を持つ新しいテーブル',
      'CREATE TABLE public.probe (org_id uuid);',
      'orgIdGuard',
      /^probe は org_id を持つのに，付け替えの防止（orgIdGuard）が決まっていない/,
    ],
    [
      '付け替えを拒否するトリガーの停止',
      'ALTER TABLE public.players DISABLE TRIGGER reject_org_id_change;',
      'orgIdGuard',
      /^players に，org_id の変更を拒否するトリガー reject_org_id_change が無い/,
    ],
    [
      '会を含めずに選手を指す外部キー',
      'CREATE TABLE public.probe (org_id uuid, player_id uuid REFERENCES public.players (id));',
      'foreignKeys',
      /^probe の probe_player_id_fkey が，会を含めずに players を指している/,
    ],
  ])('%s', (_label, setup, check, message) => {
    const found = findProblems(fetchCatalog(setup))[check];
    expect(found).toEqual(expect.arrayContaining([expect.stringMatching(message)]));
  });

  it('決まりどおりに足したテーブル・ビュー・関数は，一覧に無いことだけが指摘される', () => {
    const problems = findProblems(
      fetchCatalog(`
        CREATE TABLE public.probe (id uuid PRIMARY KEY);
        ALTER TABLE public.probe ENABLE ROW LEVEL SECURITY;
        CREATE VIEW public.probe_view WITH (security_invoker = true) AS SELECT * FROM public.probe;
        ${FN('probe_function')}
        REVOKE EXECUTE ON FUNCTION public.probe_function() FROM service_role;
      `),
    );
    const { unlisted, ...others } = problems;
    expect(unlisted).toHaveLength(3);
    expect(Object.values(others).flat()).toEqual([]);
  });
});

// ------------------------------------------------------------
// 3. 総当たり（表 × 操作 × 立場）
// ------------------------------------------------------------

const ACTORS = ['anon', '会の外の人', ...ROLES, 'OAuth'] as const;
type Actor = (typeof ACTORS)[number];
type Row = Record<string, unknown>;

const DATE = '2026-12-25';
const fx = new Fixtures();
const clients = {} as Record<Actor, SupabaseClient>;
/** 立場ごとの本人の ID．本人の行を持つ表（users 等）では，いちばん通りやすい「自分の行」で試す */
const selfIds = {} as Record<Actor, string>;

let orgA = '';
let orgB = '';
let target: TestUser; // orgA の editor．どの立場の本人でもない人（memberships の対象）
let dualMaster: TestUser; // orgA・orgB の両方の master
let templateId = '';
let playerIds: string[] = [];

let serial = 0;
/** 一意の番号（match_no 等の重なりを避ける） */
const next = () => (serial += 1);
const hex = (length: number) =>
  Array.from({ length: Math.ceil(length / 32) }, () => crypto.randomUUID().replaceAll('-', ''))
    .join('')
    .slice(0, length);

async function insertRow(table: string, row: Row): Promise<Row> {
  const { data, error } = await admin.from(table).insert(row).select('*').single();
  expect(error, `${table} のテストデータ`).toBeNull();
  return data as Row;
}

const newSheet = async (): Promise<string> => {
  const row = await insertRow('attendance_sheets', {
    org_id: orgA,
    source: 'app',
    title: '総当たり',
  });
  return row.id as string;
};

interface Fixture {
  /** 行を特定する列 */
  key: string[];
  /** 正しい 1 行（self は試す本人の ID）．service role での用意と，INSERT の試行の両方に使う */
  row: (self: string) => Row | Promise<Row>;
  /** UPDATE の試行で書き込む値 */
  patch: () => Row;
  /** 行を作り直さず，今ある行で SELECT・UPDATE・DELETE を試す表 */
  existing?: () => Row;
}

const withId = (row: () => Row | Promise<Row>) => async () => ({
  id: crypto.randomUUID(),
  ...(await row()),
});
const now = () => new Date().toISOString();

/** 表ごとのテストデータ．一覧（TABLES）に表を足したら，ここにも足す */
const FIXTURES: Record<string, Fixture> = {
  attendance_answer_links: {
    key: ['sheet_id'],
    row: async () => ({
      sheet_id: await newSheet(),
      org_id: orgA,
      token: hex(43),
      token_hash: hex(64),
    }),
    patch: () => ({ token: hex(43), token_hash: hex(64) }),
  },
  attendance_choices: {
    key: ['id'],
    row: withId(async () => ({
      sheet_id: await newSheet(),
      org_id: orgA,
      position: 0,
      label: '候補',
    })),
    patch: () => ({ label: '変更後' }),
  },
  attendance_responses: {
    key: ['id'],
    row: withId(async () => ({
      sheet_id: await newSheet(),
      org_id: orgA,
      source_member_id: `app:${hex(16)}`,
      position: 0,
      name: '回答者',
      name_key: '回答者',
      answers: [],
    })),
    patch: () => ({ name: '変更後' }),
  },
  attendance_sheets: {
    key: ['id'],
    row: withId(() => ({ org_id: orgA, source: 'app', title: '総当たり' })),
    patch: () => ({ title: '変更後' }),
  },
  audit_logs: {
    key: ['id'],
    row: withId(() => ({
      org_id: orgA,
      action: 'INSERT',
      table_name: 'players',
      record_id: crypto.randomUUID(),
      operation_id: crypto.randomUUID(),
    })),
    patch: () => ({ action: 'DELETE' }),
  },
  grade_options: {
    key: ['id'],
    row: withId(() => ({ template_id: templateId, label: '区分', sort_order: next() })),
    patch: () => ({ label: '変更後' }),
  },
  grade_templates: {
    key: ['id'],
    row: withId(() => ({ org_id: orgA, name: '総当たり' })),
    patch: () => ({ name: '変更後' }),
  },
  invitations: {
    key: ['id'],
    row: async (self) => ({
      id: crypto.randomUUID(),
      org_id: orgA,
      email: `matrix-${hex(12)}@example.test`,
      role: 'viewer',
      invited_by: self,
    }),
    patch: () => ({ role: 'editor' }),
  },
  match_drafts: {
    key: ['org_id'],
    row: () => ({ org_id: orgA, version: 1, date: DATE, state: {} }),
    patch: () => ({ version: 2 }),
  },
  match_rests: {
    key: ['id'],
    row: withId(() => ({ org_id: orgA, date: DATE, match_no: next(), player_id: playerIds[0] })),
    patch: () => ({ player_id: playerIds[1] }),
  },
  matches: {
    key: ['id'],
    row: withId(() => ({
      org_id: orgA,
      date: DATE,
      match_no: next(),
      player1_id: playerIds[0],
      player2_id: playerIds[1],
    })),
    patch: () => ({ winner_id: playerIds[0], card_diff: 5 }),
  },
  mcp_call_counts: {
    key: ['user_id'],
    row: (self) => ({
      user_id: self,
      minute_start: now(),
      minute_count: 1,
      day: DATE,
      day_count: 1,
    }),
    patch: () => ({ day_count: 99 }),
  },
  mcp_write_permissions: {
    key: ['user_id', 'client_id'],
    row: (self) => ({ user_id: self, client_id: crypto.randomUUID(), consent_granted_at: now() }),
    patch: () => ({ consent_granted_at: '2099-01-01T00:00:00Z' }),
  },
  // 自分の行は誰でも読めるため，ほかの人（target）の所属で試す（自分の行は access_hardening.test.ts）
  memberships: {
    key: ['user_id', 'org_id'],
    row: () => ({ user_id: target.id, org_id: orgA, role: 'editor' }),
    patch: () => ({ role: 'master' }),
  },
  // 所属している会でないと何も許されないため，作り直さずに orgA で試す
  organizations: {
    key: ['id'],
    row: () => {
      const id = crypto.randomUUID();
      fx.orgIds.push(id); // 万一 INSERT が通ったときも後始末する
      return { id, name: '総当たり' };
    },
    patch: () => ({ name: `変更後-${next()}` }),
    existing: () => ({ id: orgA }),
  },
  players: {
    key: ['id'],
    row: withId(() => ({ org_id: orgA, name: '総当たり' })),
    patch: () => ({ name: '変更後' }),
  },
  team_matches: {
    key: ['id'],
    row: withId(() => ({ org_id: orgA, date: DATE, team1_name: '東', team2_name: '西' })),
    patch: () => ({ team1_name: '北' }),
  },
  users: {
    key: ['id'],
    row: (self) => ({ id: self }),
    patch: () => ({ created_at: '2020-01-01T00:00:00Z' }),
  },
};

const pick = (row: Row, columns: string[]): Record<string, string> =>
  Object.fromEntries(columns.map((c) => [c, row[c] as string]));

/** service role で今の行を読む（RLS の影響を受けない真の状態）．無ければ null */
async function readRow(table: string, key: Record<string, string>): Promise<Row | null> {
  const { data, error } = await admin.from(table).select('*').match(key).maybeSingle();
  expect(error, table).toBeNull();
  return data as Row | null;
}

/** 試行の前に，正しい 1 行を service role で用意し，その行を特定する値を返す */
async function seedRow(table: string, self: string): Promise<Record<string, string>> {
  const { key, row, existing } = FIXTURES[table];
  if (existing) return pick(existing(), key);
  const values = await row(self);
  await admin.from(table).delete().match(pick(values, key));
  return pick(await insertRow(table, values), key);
}

/** 拒否のされ方として正しいもの: 権限・RLS のエラー（42501）か，0 行（エラーなし） */
const isDenial = (error: PostgrestError | null) => error === null || error.code === '42501';

type Outcome = '許可' | '拒否' | string;

/** actor として 1 つの操作を試し，service role で読み直した結果から，通ったか拒否されたかを返す */
async function attempt(table: string, operation: Operation, actor: Actor): Promise<Outcome> {
  const { key, row, patch } = FIXTURES[table];
  const client = clients[actor];
  const self = selfIds[actor];

  if (operation === 'INSERT') {
    const values = await row(self);
    const rowKey = pick(values, key);
    await admin.from(table).delete().match(rowKey);
    // 書いた行を読み返す（RETURNING）と SELECT の権限も要るため，読み返さない
    const { error } = await client.from(table).insert(values);
    const after = await readRow(table, rowKey);
    if (after && error === null) return '許可';
    if (!after && error?.code === '42501') return '拒否';
    return `想定外: ${after ? '行がある' : '行が無い'} ${error?.code} ${error?.message}`;
  }

  const rowKey = await seedRow(table, self);
  const before = await readRow(table, rowKey);
  expect(before, `${table} の試す行`).not.toBeNull();

  if (operation === 'SELECT') {
    const hidden = Object.keys(TABLES[table].hiddenColumns ?? {});
    const columns = Object.keys(before!).filter((c) => !hidden.includes(c));
    const { data, error } = await client.from(table).select(columns.join(',')).match(rowKey);
    if (error === null && data.length === 1) {
      expect(data[0], `${table} の読めた値`).toEqual(
        Object.fromEntries(columns.map((c) => [c, before![c]])),
      );
      return '許可';
    }
    if (isDenial(error) && (data ?? []).length === 0) return '拒否';
    return `想定外: ${error?.code} ${error?.message}`;
  }

  const { error } =
    operation === 'UPDATE'
      ? await client.from(table).update(patch()).match(rowKey)
      : await client.from(table).delete().match(rowKey);
  const after = await readRow(table, rowKey);
  const unchanged = JSON.stringify(after) === JSON.stringify(before);
  const done = operation === 'UPDATE' ? after !== null && !unchanged : after === null;
  if (done && error === null) return '許可';
  if (unchanged && isDenial(error)) return '拒否';
  return `想定外: ${unchanged ? '変わらない' : '変わった'} ${error?.code} ${error?.message}`;
}

function expectedOutcome(table: string, operation: Operation, actor: Actor): Outcome {
  const rules = TABLES[table].authenticated;
  if (actor === 'anon' || actor === '会の外の人') return '拒否';
  if (actor === 'OAuth') {
    // master が同意した AI クライアント．読み取りだけを，本人のロールの範囲で許す
    const select = rules.SELECT;
    return operation === 'SELECT' && select?.oauth && select.roles.includes('master')
      ? '許可'
      : '拒否';
  }
  return rules[operation]?.roles.includes(actor satisfies Role) ? '許可' : '拒否';
}

beforeAll(async () => {
  orgA = await createOrg('matrix-a');
  fx.orgIds.push(orgA);
  orgB = await createOrg('matrix-b');
  fx.orgIds.push(orgB);

  clients.anon = anonClient();
  for (const role of ROLES) {
    const user = await fx.user(`matrix-${role}`);
    await addMember(user.id, orgA, role);
    clients[role] = userClient(user);
    selfIds[role] = user.id;
    if (role === 'master') {
      clients.OAuth = oauthClient((await fx.connect(user)).accessToken);
      selfIds.OAuth = user.id;
    }
  }
  // 会の外の人は，別の会では master（所属の判定が会を取り違えると通ってしまう人）
  const outsider = await fx.user('matrix-outsider');
  await addMember(outsider.id, orgB, 'master');
  clients['会の外の人'] = userClient(outsider);
  selfIds['会の外の人'] = outsider.id;

  target = await fx.user('matrix-target');
  selfIds.anon = target.id;
  dualMaster = await fx.user('matrix-dual');
  await addMember(dualMaster.id, orgA, 'master');
  await addMember(dualMaster.id, orgB, 'master');

  templateId = (await insertRow('grade_templates', { org_id: orgA, name: '総当たり' }))
    .id as string;
  playerIds = [];
  for (const name of ['選手1', '選手2']) {
    playerIds.push((await insertRow('players', { org_id: orgA, name })).id as string);
  }
}, SETUP_TIMEOUT_MS);

afterAll(async () => {
  await fx.cleanup();
}, SETUP_TIMEOUT_MS);

it('一覧のすべての表に，総当たりのテストデータがある', () => {
  // 足りなければ，このファイルの FIXTURES に表のテストデータを足す
  expect(Object.keys(FIXTURES).sort()).toEqual(Object.keys(TABLES).sort());
});

describe('立場ごとに API から読み書きした結果が一覧どおり', () => {
  const cases = Object.keys(TABLES).flatMap((table) =>
    OPERATIONS.map((operation) => [table, operation] as const),
  );

  it.each(cases)('%s の %s', async (table, operation) => {
    const actual: Partial<Record<Actor, Outcome>> = {};
    const expected: Partial<Record<Actor, Outcome>> = {};
    for (const actor of ACTORS) {
      actual[actor] = await attempt(table, operation, actor);
      expected[actor] = expectedOutcome(table, operation, actor);
    }
    expect(actual).toEqual(expected);
  });
});

describe('行の会（org_id）の付け替え', () => {
  const guarded = Object.entries(TABLES).flatMap(([table, rule]) =>
    rule.orgIdGuard && 'trigger' in rule.orgIdGuard ? [table] : [],
  );

  it.each(guarded)(
    '%s は，両方の会の master でも service role でも別の会へ移せない',
    async (table) => {
      const rowKey = await seedRow(table, dualMaster.id);
      const before = await readRow(table, rowKey);
      expect(before!.org_id).toBe(orgA);

      const byUser = await userClient(dualMaster)
        .from(table)
        .update({ org_id: orgB })
        .match(rowKey);
      // UPDATE の権限がある表はトリガーが，無い表は権限が拒否する
      expect(byUser.error?.code).toBe('UPDATE' in TABLES[table].authenticated ? '23514' : '42501');
      expect(await readRow(table, rowKey)).toEqual(before);

      const byService = await admin.from(table).update({ org_id: orgB }).match(rowKey);
      expect(byService.error?.code).toBe('23514');
      expect(await readRow(table, rowKey)).toEqual(before);
    },
  );
});
