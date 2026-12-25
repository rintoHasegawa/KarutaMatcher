/**
 * DB のカタログから権限の実際の状態を読み，access-matrix.ts の一覧との違いを見つける（access_matrix.test.ts から使う）．
 */
import {
  FOREIGN_KEYS_WITHOUT_ORG,
  FUNCTIONS,
  OPERATIONS,
  SEARCH_PATH_EXCEPTIONS,
  TABLES,
  TO_PUBLIC_POLICIES,
  type Operation,
  type TableRule,
} from './access-matrix';
import { psql } from './audit-test-helpers';

type ApiRole = 'anon' | 'authenticated';

interface Relation {
  name: string;
  /** r・p = テーブル，v = ビュー，m = マテリアライズドビュー，f = 外部テーブル */
  kind: string;
  rls: boolean;
  securityInvoker: boolean;
  /** 表全体に対する権限（PUBLIC・ほかのロールを通じて得たものを含む） */
  privileges: Record<ApiRole, string[]>;
  columns: { name: string; privileges: Record<ApiRole, string[]> }[];
}

interface Policy {
  table: string;
  name: string;
  permissive: boolean;
  roles: string[];
  cmd: string;
  using: string | null;
  check: string | null;
}

interface DbFunction {
  signature: string;
  isTrigger: boolean;
  config: string[];
  /** EXECUTE を持つロール（所有者を除く．PUBLIC を含む） */
  execute: string[];
}

interface Trigger {
  table: string;
  name: string;
  enabled: string;
  definition: string;
}

interface ForeignKey {
  name: string;
  table: string;
  target: string;
  targetHasOrgId: boolean;
  /** `参照する列>参照先の列` */
  columns: string[];
}

interface Catalog {
  relations: Relation[];
  sequences: { name: string; privileges: Record<ApiRole, string[]> }[];
  policies: Policy[];
  functions: DbFunction[];
  triggers: Trigger[];
  foreignKeys: ForeignKey[];
  /** public に物を作れる（CREATE）API のロール */
  schemaCreators: string[];
}

const TABLE_PRIVILEGES = [...OPERATIONS, 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'];
const COLUMN_PRIVILEGES = ['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'];

/** anon・authenticated それぞれが実際に使える権限の一覧を作る SQL の式 */
function privilegesSql(privileges: string[], check: (role: string) => string): string {
  const list = privileges.map((p) => `'${p}'`).join(', ');
  const of = (role: ApiRole) =>
    `(SELECT coalesce(jsonb_agg(priv), '[]') FROM unnest(ARRAY[${list}]) priv WHERE ${check(`'${role}'`)})`;
  return `jsonb_build_object('anon', ${of('anon')}, 'authenticated', ${of('authenticated')})`;
}

const LOCK_RETRY_LIMIT_MS = 20_000;

/**
 * 並行して動くテストが使う表への DDL を含む SQL を実行する．
 * DDL は強いロックを取り，待っている間も，後から来た書き込みを止める・ほかのテストが数えるロック待ちに混ざる．
 * そのため，すぐに取れなければ待たずにやめて（lock_timeout の最小値），やり直す
 */
function psqlWithShortLocks(sql: string): string {
  const deadline = Date.now() + LOCK_RETRY_LIMIT_MS;
  for (;;) {
    try {
      return psql(`SET lock_timeout = '1ms';\n${sql}`);
    } catch (e) {
      const isLockTimeout = String((e as Error).message).includes('due to lock timeout');
      if (!isLockTimeout || Date.now() > deadline) throw e;
    }
  }
}

/**
 * カタログを読む
 * @param setup - 読む前に同じトランザクションで実行する SQL（最後に取り消すので DB には残らない）
 */
export function fetchCatalog(setup = ''): Catalog {
  const out = psqlWithShortLocks(`
    BEGIN;
    ${setup}
    SET LOCAL search_path = public;
    SELECT 'result:' || jsonb_build_object(
      'relations', (
        SELECT jsonb_agg(jsonb_build_object(
          'name', c.relname,
          'kind', c.relkind::text,
          'rls', c.relrowsecurity,
          'securityInvoker',
            coalesce(c.reloptions && ARRAY['security_invoker=true', 'security_invoker=on', 'security_invoker=1'], false),
          'privileges', ${privilegesSql(TABLE_PRIVILEGES, (r) => `has_table_privilege(${r}, c.oid, priv)`)},
          'columns', (
            SELECT jsonb_agg(jsonb_build_object(
              'name', a.attname,
              'privileges', ${privilegesSql(COLUMN_PRIVILEGES, (r) => `has_column_privilege(${r}, c.oid, a.attnum, priv)`)}
            ))
            FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
          )
        ) ORDER BY c.relname)
        FROM pg_class c
        WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm', 'f')
      ),
      'sequences', (
        SELECT coalesce(jsonb_agg(jsonb_build_object(
          'name', c.relname,
          'privileges', ${privilegesSql(['USAGE', 'SELECT', 'UPDATE'], (r) => `has_sequence_privilege(${r}, c.oid, priv)`)}
        )), '[]')
        FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'S'
      ),
      'policies', (
        SELECT jsonb_agg(jsonb_build_object(
          'table', tablename, 'name', policyname, 'permissive', permissive = 'PERMISSIVE',
          'roles', to_jsonb(roles), 'cmd', cmd, 'using', qual, 'check', with_check
        ))
        FROM pg_policies WHERE schemaname = 'public'
      ),
      'functions', (
        SELECT jsonb_agg(jsonb_build_object(
          'signature', p.oid::regprocedure::text,
          'isTrigger', p.prorettype IN ('trigger'::regtype, 'event_trigger'::regtype),
          'config', to_jsonb(coalesce(p.proconfig, '{}')),
          'execute', (
            SELECT coalesce(jsonb_agg(DISTINCT CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END), '[]')
            FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
            WHERE a.grantee <> p.proowner
          )
        ))
        FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace
      ),
      'triggers', (
        SELECT jsonb_agg(jsonb_build_object(
          'table', c.relname, 'name', t.tgname, 'enabled', t.tgenabled::text,
          'definition', pg_get_triggerdef(t.oid)
        ))
        FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
        WHERE c.relnamespace = 'public'::regnamespace AND NOT t.tgisinternal
      ),
      'foreignKeys', (
        SELECT jsonb_agg(jsonb_build_object(
          'name', k.conname, 'table', k.conrelid::regclass::text, 'target', k.confrelid::regclass::text,
          'targetHasOrgId', EXISTS (
            SELECT 1 FROM pg_attribute a
            WHERE a.attrelid = k.confrelid AND a.attname = 'org_id' AND NOT a.attisdropped
          ),
          'columns', (
            SELECT jsonb_agg(f.attname || '>' || t.attname)
            FROM unnest(k.conkey, k.confkey) AS u(f, t)
            JOIN pg_attribute f ON f.attrelid = k.conrelid AND f.attnum = u.f
            JOIN pg_attribute t ON t.attrelid = k.confrelid AND t.attnum = u.t
          )
        ))
        FROM pg_constraint k WHERE k.connamespace = 'public'::regnamespace AND k.contype = 'f'
      ),
      'schemaCreators', (
        SELECT coalesce(jsonb_agg(r), '[]') FROM unnest(ARRAY['anon', 'authenticated']) r
        WHERE has_schema_privilege(r, 'public', 'CREATE')
      )
    )::text;
    ROLLBACK;
  `);
  const line = out.split('\n').find((l) => l.startsWith('result:'));
  if (!line) throw new Error(`カタログを読めませんでした: ${out}`);
  return JSON.parse(line.slice('result:'.length)) as Catalog;
}

export const CHECKS = {
  unlisted: 'すべてのテーブル・ビュー・関数が一覧にあり，一覧にだけあるものが無い',
  rls: 'すべてのテーブルで RLS が有効',
  tablePrivileges: 'テーブル・列・シーケンスの権限が一覧どおり',
  views: 'ビューは security_invoker（読む人の RLS が効く）',
  functionPrivileges: '関数の EXECUTE が一覧どおり',
  searchPath: '関数の search_path が空に固定されている',
  policies: 'ポリシーの対象ロール・条件が決まりどおり',
  policyCoverage: '許した操作にだけポリシーがある',
  orgIdGuard: 'org_id を持つ表に付け替えの防止がある',
  foreignKeys: 'ほかの表を指す外部キーが会（org_id）を含む',
} as const;
export type Check = keyof typeof CHECKS;

const isTable = (relation: Relation) => relation.kind === 'r' || relation.kind === 'p';
const sorted = (values: Iterable<string>) => [...new Set(values)].sort();
const same = (a: Iterable<string>, b: Iterable<string>) =>
  JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
const show = (values: Iterable<string>) => sorted(values).join(', ') || 'なし';

/** 条件に，誰の・どの会かの判定が入っているか（単なる true や，会を見ない条件を見つける） */
const checksCaller = (expression: string | null) =>
  expression !== null && /\b(is_org_member|current_user_role_in|auth\.uid)\(/.test(expression);

/** その操作で，利用者が読み書きできるはずの列 */
function expectedColumns(relation: Relation, rule: TableRule, operation: string): string[] {
  if (!(operation in rule.authenticated)) return [];
  const names = relation.columns.map((c) => c.name);
  if (operation !== 'SELECT') return names;
  return names.filter((name) => !(name in (rule.hiddenColumns ?? {})));
}

/** カタログと一覧の違いを，直し方の分かる文で返す（検査ごと．違いが無ければ空） */
export function findProblems(catalog: Catalog): Record<Check, string[]> {
  const problems = Object.fromEntries(
    Object.keys(CHECKS).map((check) => [check, [] as string[]]),
  ) as Record<Check, string[]>;

  // --- 一覧に無いもの・一覧にだけあるもの ---
  const functions = catalog.functions.filter((f) => !f.isTrigger);
  for (const { name } of catalog.relations) {
    if (!(name in TABLES)) {
      problems.unlisted.push(
        `${name} が一覧に無い．access-matrix.ts の TABLES に足して権限を決める（手順は .claude/rules/access-control.md）`,
      );
    }
  }
  for (const { signature } of functions) {
    if (!(signature in FUNCTIONS)) {
      problems.unlisted.push(
        `${signature} が一覧に無い．access-matrix.ts の FUNCTIONS に足して権限を決める（手順は .claude/rules/access-control.md）`,
      );
    }
  }
  const relationNames = catalog.relations.map((r) => r.name);
  const signatures = functions.map((f) => f.signature);
  for (const name of Object.keys(TABLES)) {
    if (!relationNames.includes(name)) problems.unlisted.push(`${name} は DB に無い．一覧から消す`);
  }
  for (const signature of Object.keys(FUNCTIONS)) {
    if (!signatures.includes(signature)) {
      problems.unlisted.push(`${signature} は DB に無い．一覧から消す`);
    }
  }

  // --- テーブル・列・シーケンス ---
  for (const relation of catalog.relations) {
    const { name } = relation;
    // 一覧に無い表は「何も許さない」とみなして調べる
    const rule: TableRule = TABLES[name] ?? { authenticated: {} };
    if (isTable(relation) && !relation.rls) problems.rls.push(`${name} の RLS が無効`);
    if (relation.kind === 'v' && !relation.securityInvoker) {
      problems.views.push(
        `ビュー ${name} に security_invoker = true が無い（所有者の権限で読まれ，RLS が効かない）`,
      );
    }
    if ((relation.kind === 'm' || relation.kind === 'f') && name in TABLES) {
      if (Object.keys(rule.authenticated).length > 0) {
        problems.views.push(`${name} は RLS を付けられないので，利用者に権限を付けない`);
      }
    }

    if (relation.privileges.anon.length > 0) {
      problems.tablePrivileges.push(
        `anon に ${name} の ${show(relation.privileges.anon)} が付いている（anon には何も付けない）`,
      );
    }
    // 列ごとに付いた権限は表全体の権限には出ないため，列も調べる
    const anonColumns = relation.columns.filter((c) => c.privileges.anon.length > 0);
    if (anonColumns.length > 0 && relation.privileges.anon.length === 0) {
      problems.tablePrivileges.push(
        `anon に ${name} の列（${show(anonColumns.map((c) => c.name))}）の権限が付いている`,
      );
    }
    const extra = relation.privileges.authenticated.filter((p) => !(p in rule.authenticated));
    if (extra.length > 0) {
      problems.tablePrivileges.push(
        `authenticated に，一覧に無い ${name} の ${show(extra)} が付いている`,
      );
    }
    if ('DELETE' in rule.authenticated && !relation.privileges.authenticated.includes('DELETE')) {
      problems.tablePrivileges.push(`authenticated に ${name} の DELETE が付いていない`);
    }
    for (const privilege of COLUMN_PRIVILEGES) {
      const expected = expectedColumns(relation, rule, privilege);
      const actual = relation.columns
        .filter((c) => c.privileges.authenticated.includes(privilege))
        .map((c) => c.name);
      const over = actual.filter((c) => !expected.includes(c));
      const missing = expected.filter((c) => !actual.includes(c));
      if (over.length > 0) {
        problems.tablePrivileges.push(
          `authenticated が ${name} の列（${show(over)}）を ${privilege} できる（一覧では許していない）`,
        );
      }
      if (missing.length > 0) {
        problems.tablePrivileges.push(
          `authenticated が ${name} の列（${show(missing)}）を ${privilege} できない（読ませない列なら hiddenColumns に書く）`,
        );
      }
    }
    for (const column of Object.keys(rule.hiddenColumns ?? {})) {
      if (!relation.columns.some((c) => c.name === column)) {
        problems.tablePrivileges.push(`hiddenColumns の ${name}.${column} は DB に無い`);
      }
    }
  }
  for (const { name, privileges } of catalog.sequences) {
    for (const role of ['anon', 'authenticated'] as const) {
      if (privileges[role].length > 0) {
        problems.tablePrivileges.push(
          `${role} にシーケンス ${name} の ${show(privileges[role])} が付いている`,
        );
      }
    }
  }
  for (const role of catalog.schemaCreators) {
    problems.tablePrivileges.push(`${role} が public スキーマに物を作れる（CREATE）`);
  }

  // --- 関数 ---
  for (const { signature, isTrigger, execute, config } of catalog.functions) {
    if (isTrigger) {
      const callable = execute.filter((r) => r !== 'service_role');
      if (callable.length > 0) {
        problems.functionPrivileges.push(
          `トリガー関数 ${signature} の EXECUTE が ${show(callable)} に付いている（誰にも要らない）`,
        );
      }
    } else {
      const expected = FUNCTIONS[signature]?.execute ?? [];
      if (!same(execute, expected)) {
        problems.functionPrivileges.push(
          `${signature} を実行できるのは ${show(execute)}（一覧では ${show(expected)}）`,
        );
      }
    }
    if (!config.includes('search_path=""') && !(signature in SEARCH_PATH_EXCEPTIONS)) {
      problems.searchPath.push(`${signature} に SET search_path = '' が無い`);
    }
  }

  // --- ポリシー ---
  for (const policy of catalog.policies) {
    const label = `${policy.table}.${policy.name}`;
    if (!same(policy.roles, ['authenticated'])) {
      const excepted =
        !policy.permissive && same(policy.roles, ['public']) && policy.name in TO_PUBLIC_POLICIES;
      if (!excepted) {
        problems.policies.push(
          `${label} の対象ロールが ${show(policy.roles)}（TO authenticated を付ける）`,
        );
      }
    }
    if (!policy.permissive) continue;
    const expressions: [string, string | null][] =
      policy.cmd === 'INSERT'
        ? [['WITH CHECK', policy.check]]
        : [
            ['USING', policy.using],
            // 省いた WITH CHECK は USING と同じになる
            ...(policy.check === null ? [] : [['WITH CHECK', policy.check] as [string, string]]),
          ];
    for (const [clause, expression] of expressions) {
      if (!checksCaller(expression)) {
        problems.policies.push(
          `${label} の ${clause}（${expression ?? '無し'}）が，会への所属・ロール・本人かのどれも確かめていない`,
        );
      }
    }
  }
  for (const relation of catalog.relations.filter(isTable)) {
    const rule = TABLES[relation.name] ?? { authenticated: {} };
    const allowed = Object.keys(rule.authenticated) as Operation[];
    const policies = catalog.policies.filter((p) => p.table === relation.name);
    const covered = policies
      .filter((p) => p.permissive)
      .flatMap((p) => (p.cmd === 'ALL' ? [...OPERATIONS] : [p.cmd as Operation]));
    for (const operation of OPERATIONS) {
      if (allowed.includes(operation) && !covered.includes(operation)) {
        problems.policyCoverage.push(`${relation.name} の ${operation} を許すポリシーが無い`);
      }
      if (!allowed.includes(operation) && covered.includes(operation)) {
        problems.policyCoverage.push(
          `${relation.name} の ${operation} は許していないのに，許すポリシーがある`,
        );
      }
    }
    // AI クライアントに読ませない表には，拒否する RESTRICTIVE ポリシーが要る
    // （書き込みの拒否は全テーブルに要る．oauth_client_read_only.test.ts が検査する）
    const deniesOAuth = policies.some(
      (p) =>
        !p.permissive &&
        ['SELECT', 'ALL'].includes(p.cmd) &&
        /NOT .*is_oauth_client_request\(\)/.test(p.using ?? ''),
    );
    const select = rule.authenticated.SELECT;
    if (select && select.oauth === deniesOAuth) {
      problems.policyCoverage.push(
        deniesOAuth
          ? `${relation.name} は AI に読ませる表なのに，拒否する oauth_client_no_select がある`
          : `${relation.name} は AI に読ませない表なのに，拒否する oauth_client_no_select が無い`,
      );
    }
  }

  // --- org_id の付け替え ---
  for (const relation of catalog.relations.filter(isTable)) {
    const hasOrgId = relation.columns.some((c) => c.name === 'org_id');
    const guard = TABLES[relation.name]?.orgIdGuard;
    if (!hasOrgId) {
      if (guard) problems.orgIdGuard.push(`${relation.name} に org_id は無い．orgIdGuard を消す`);
      continue;
    }
    if (!guard) {
      problems.orgIdGuard.push(
        `${relation.name} は org_id を持つのに，付け替えの防止（orgIdGuard）が決まっていない．reject_org_id_change トリガーを付ける`,
      );
    } else if ('trigger' in guard) {
      const trigger = catalog.triggers.find(
        (t) => t.table === relation.name && t.name === guard.trigger,
      );
      const works =
        trigger !== undefined &&
        ['O', 'A'].includes(trigger.enabled) &&
        /BEFORE UPDATE OF org_id ON .* FOR EACH ROW WHEN \(\(old\.org_id IS DISTINCT FROM new\.org_id\)\)/.test(
          trigger.definition,
        );
      if (!works) {
        problems.orgIdGuard.push(
          `${relation.name} に，org_id の変更を拒否するトリガー ${guard.trigger} が無い（または止まっている・条件が違う）`,
        );
      }
    }
  }

  // --- 外部キー ---
  for (const key of catalog.foreignKeys) {
    if (!key.targetHasOrgId || key.columns.includes('org_id>org_id')) continue;
    if (key.name in FOREIGN_KEYS_WITHOUT_ORG) continue;
    problems.foreignKeys.push(
      `${key.table} の ${key.name} が，会を含めずに ${key.target} を指している（ほかの会の行も指せる）．(xxx_id, org_id) の複合外部キーにする`,
    );
  }
  for (const name of Object.keys(FOREIGN_KEYS_WITHOUT_ORG)) {
    if (!catalog.foreignKeys.some((k) => k.name === name)) {
      problems.foreignKeys.push(`FOREIGN_KEYS_WITHOUT_ORG の ${name} は DB に無い`);
    }
  }
  return problems;
}
