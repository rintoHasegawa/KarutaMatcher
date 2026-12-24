// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, test } from 'vitest';

import {
  DEMO_ORG_ID,
  STAGING_SUPABASE_HOST,
  TABLE_COLUMNS,
  assertStagingUrl,
  parseArgs,
  parseSeed,
  parseValues,
  pickOrgRows,
  readStagingConfig,
  writableRow,
} from './staging-seed.mjs';

// staging へのデモデータ投入スクリプト（npm run staging:seed）を検証する．
// staging（実 Supabase）には接続しない．CLI を起動するのは，接続より前に終わる経路（引数の不備・--dry-run）だけ．

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, 'staging-seed.mjs');
const REPO_ROOT = path.resolve(HERE, '..');
const SEED_SQL = readFileSync(path.join(REPO_ROOT, 'supabase/seed.sql'), 'utf8');

const STAGING_URL = `https://${STAGING_SUPABASE_HOST}`;
const PROD_HOST = 'fbgoamakfiijmcjhozzu.supabase.co';

function runCli(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 20000,
  });
}

describe('定数', () => {
  test('staging のホストとテストかるた会の id', () => {
    expect(STAGING_SUPABASE_HOST).toBe('iyqxjjopmjjnbgpsuiby.supabase.co');
    expect(DEMO_ORG_ID).toBe('c0000000-0000-0000-0000-000000000001');
  });
});

describe('parseValues', () => {
  test('文字列・NULL・真偽値・数値を読む', () => {
    expect(parseValues("'a', NULL, true, false, 3, -1, 2.5")).toEqual([
      'a',
      null,
      true,
      false,
      3,
      -1,
      2.5,
    ]);
  });

  test("文字列中の '' は ' 1 文字，カンマや括弧は文字列の一部", () => {
    expect(parseValues("'O''Brien', 'a, b', '(x)'")).toEqual(["O'Brien", 'a, b', '(x)']);
  });

  test('空文字列を読む', () => {
    expect(parseValues("'', NULL")).toEqual(['', null]);
  });

  test('jsonb 風の文字列はそのまま文字列として読む', () => {
    expect(parseValues(`'["rank", "grade"]'`)).toEqual(['["rank", "grade"]']);
  });

  test("E'...' 等の想定外の書き方は例外", () => {
    expect(() => parseValues("E'a\\nb', NULL")).toThrow();
  });

  test('閉じていない引用符は例外', () => {
    expect(() => parseValues("'abc")).toThrow();
  });

  test('読めない素の値は例外', () => {
    expect(() => parseValues('now()')).toThrow();
  });
});

describe('parseSeed', () => {
  test('列数が TABLE_COLUMNS と合う行を，列名つきのオブジェクトにする', () => {
    const rows = parseSeed("INSERT INTO public.grade_templates VALUES ('t1', '中高生用', 'o1');\n");
    expect(rows.grade_templates).toEqual([{ id: 't1', name: '中高生用', org_id: 'o1' }]);
  });

  test('organizations.sort_order（jsonb）は JSON に戻す', () => {
    const rows = parseSeed(
      `INSERT INTO public.organizations VALUES ('o1', '会', NULL, '["rank", "grade", "name"]');`,
    );
    expect(rows.organizations[0].sort_order).toEqual(['rank', 'grade', 'name']);
  });

  test('列数が合わない行があれば例外', () => {
    expect(() =>
      parseSeed("INSERT INTO public.grade_templates VALUES ('t1', '中高生用', 'o1', 'extra');"),
    ).toThrow(/列の数/);
    expect(() =>
      parseSeed("INSERT INTO public.grade_templates VALUES ('t1', '中高生用');"),
    ).toThrow(/列の数/);
  });

  test.each([
    ['値に改行を含む', "INSERT INTO public.grade_templates VALUES ('t1', '中高生\n用', 'o1');"],
    ['行末が ); で終わらない', "INSERT INTO public.grade_templates VALUES ('t1', '中高生用', 'o1')"],
    ['列名の並びがある', "INSERT INTO public.grade_templates (id, name, org_id) VALUES ('t1', '中高生用', 'o1');"],
    ['スキーマ名が無い', "INSERT INTO grade_templates VALUES ('t1', '中高生用', 'o1');"],
  ])('1 行 1 レコードの形でない INSERT（%s）は読み飛ばさず例外', (_label, sql) => {
    expect(() => parseSeed(sql)).toThrow(/grade_templates/);
  });

  test('TABLE_COLUMNS に無い表・INSERT 以外の行は無視する', () => {
    const rows = parseSeed(
      [
        '-- comment',
        "INSERT INTO public.memberships VALUES ('u', 'o', 'master');",
        'UPDATE grade_templates SET org_id = NULL;',
      ].join('\n'),
    );
    for (const t of Object.keys(TABLE_COLUMNS)) expect(rows[t]).toEqual([]);
  });

  test('実際の supabase/seed.sql を例外なしで読める（列数が TABLE_COLUMNS と一致）', () => {
    const rows = parseSeed(SEED_SQL);
    for (const [table, columns] of Object.entries(TABLE_COLUMNS)) {
      for (const row of rows[table]) expect(Object.keys(row)).toEqual(columns);
    }
    // seed.sql にある INSERT の行が全部読まれている
    for (const table of Object.keys(TABLE_COLUMNS)) {
      const count = SEED_SQL.split('\n').filter((l) =>
        l.startsWith(`INSERT INTO public.${table} VALUES`),
      ).length;
      expect(rows[table].length, table).toBe(count);
    }
  });
});

describe('pickOrgRows（実際の seed.sql）', () => {
  const data = pickOrgRows(parseSeed(SEED_SQL), DEMO_ORG_ID);

  test('テストかるた会の件数: 区分テンプレート 1・選択肢 7・選手 13・対戦 36', () => {
    expect(data.organization.id).toBe(DEMO_ORG_ID);
    expect(data.organization.name).toBe('テストかるた会');
    expect(data.gradeTemplates).toHaveLength(1);
    expect(data.gradeOptions).toHaveLength(7);
    expect(data.players).toHaveLength(13);
    expect(data.matches).toHaveLength(36);
  });

  test('他のかるた会の行を含まない', () => {
    for (const t of data.gradeTemplates) expect(t.org_id).toBe(DEMO_ORG_ID);
    for (const p of data.players) expect(p.org_id).toBe(DEMO_ORG_ID);
    for (const m of data.matches) expect(m.org_id).toBe(DEMO_ORG_ID);
    const templateIds = new Set(data.gradeTemplates.map((t) => t.id));
    for (const o of data.gradeOptions) expect(templateIds.has(o.template_id)).toBe(true);
    // 他のかるた会の選手（seed.sql に 1 件ある）が混ざっていない
    expect(data.players.map((p) => p.org_id)).not.toContain('29d44aee-1d0f-4c3c-b86a-b470d8c79514');
  });

  test('かるた会の名前は verify- で始まらない', () => {
    expect(data.organization.name.startsWith('verify-')).toBe(false);
  });

  test('かるた会の区分テンプレートが取り出した区分テンプレートにある', () => {
    expect(data.gradeTemplates.map((t) => t.id)).toContain(data.organization.grade_template_id);
  });
});

describe('pickOrgRows（合成データ）', () => {
  const ORG = 'org-1';
  const OTHER = 'org-2';
  function base() {
    return {
      organizations: [
        { id: ORG, name: '会', grade_template_id: 't1', sort_order: [] },
        { id: OTHER, name: '他', grade_template_id: 't2', sort_order: [] },
      ],
      grade_templates: [
        { id: 't1', name: 'A', org_id: ORG },
        { id: 't2', name: 'B', org_id: OTHER },
      ],
      grade_options: [
        { id: 'g1', template_id: 't1', label: '高1', sort_order: 1, org_id: ORG },
        { id: 'g2', template_id: 't2', label: '高2', sort_order: 1, org_id: OTHER },
      ],
      players: [
        { id: 'p1', org_id: ORG, grade_option_id: 'g1' },
        { id: 'p2', org_id: ORG, grade_option_id: null },
        { id: 'p3', org_id: OTHER, grade_option_id: 'g2' },
      ],
      matches: [
        {
          id: 'm1',
          org_id: ORG,
          player1_id: 'p1',
          player2_id: 'p2',
          winner_id: 'p1',
          team_match_id: null,
        },
        {
          id: 'm2',
          org_id: OTHER,
          player1_id: 'p3',
          player2_id: null,
          winner_id: null,
          team_match_id: null,
        },
      ],
    };
  }

  test('指定したかるた会の行だけを返す', () => {
    const data = pickOrgRows(base(), ORG);
    expect(data.organization.id).toBe(ORG);
    expect(data.gradeTemplates.map((t) => t.id)).toEqual(['t1']);
    expect(data.gradeOptions.map((o) => o.id)).toEqual(['g1']);
    expect(data.players.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(data.matches.map((m) => m.id)).toEqual(['m1']);
  });

  test('かるた会が無ければ例外', () => {
    expect(() => pickOrgRows(base(), 'missing')).toThrow();
  });

  test('名前が verify- で始まるかるた会は例外', () => {
    const rows = base();
    rows.organizations[0].name = 'verify-demo';
    expect(() => pickOrgRows(rows, ORG)).toThrow(/verify-/);
  });

  test('選手の区分が他のかるた会の区分なら例外', () => {
    const rows = base();
    rows.players[0].grade_option_id = 'g2';
    expect(() => pickOrgRows(rows, ORG)).toThrow();
  });

  test('対戦の選手が他のかるた会の選手なら例外', () => {
    const rows = base();
    rows.matches[0].player2_id = 'p3';
    expect(() => pickOrgRows(rows, ORG)).toThrow();
  });

  test('対戦の勝者が他のかるた会の選手なら例外', () => {
    const rows = base();
    rows.matches[0].winner_id = 'p3';
    expect(() => pickOrgRows(rows, ORG)).toThrow();
  });

  test('かるた会の区分テンプレートが取り出せなければ例外', () => {
    const rows = base();
    rows.organizations[0].grade_template_id = 't2';
    expect(() => pickOrgRows(rows, ORG)).toThrow();
  });
});

describe('writableRow', () => {
  test('grade_options.org_id は書かない（トリガーが設定する）', () => {
    expect(
      writableRow('grade_options', {
        id: 'g1',
        template_id: 't1',
        label: '高1',
        sort_order: 1,
        org_id: 'o1',
      }),
    ).toEqual({ id: 'g1', template_id: 't1', label: '高1', sort_order: 1 });
  });

  test('他の表は列をそのまま残す', () => {
    const row = { id: 'p1', org_id: 'o1', name: 'a' };
    expect(writableRow('players', row)).toEqual(row);
  });
});

describe('parseArgs', () => {
  test('メールアドレスだけ', () => {
    expect(parseArgs(['a@example.com'])).toEqual({
      email: 'a@example.com',
      reset: false,
      dryRun: false,
    });
  });

  test('--reset（前後どちらでもよい）', () => {
    expect(parseArgs(['a@example.com', '--reset'])).toMatchObject({
      email: 'a@example.com',
      reset: true,
    });
    expect(parseArgs(['--reset', 'a@example.com'])).toMatchObject({
      email: 'a@example.com',
      reset: true,
    });
  });

  test('--dry-run のときだけメールアドレスを省略できる', () => {
    expect(parseArgs(['--dry-run'])).toMatchObject({ dryRun: true });
    expect(parseArgs(['--dry-run']).error).toBeUndefined();
  });

  test('メールアドレスが無ければエラー（--reset のみも含む）', () => {
    expect(parseArgs([]).error).toBeTruthy();
    expect(parseArgs(['--reset']).error).toBeTruthy();
  });

  test('メールアドレスでない値・複数指定・知らないオプションはエラー', () => {
    expect(parseArgs(['not-an-email']).error).toBeTruthy();
    expect(parseArgs(['a@example.com', 'b@example.com']).error).toBeTruthy();
    expect(parseArgs(['a@example.com', '--force']).error).toBeTruthy();
  });
});

describe('assertStagingUrl', () => {
  test('staging の https URL は通す（末尾のスラッシュも可）', () => {
    expect(() => assertStagingUrl(STAGING_URL)).not.toThrow();
    expect(() => assertStagingUrl(`${STAGING_URL}/`)).not.toThrow();
  });

  test.each([
    ['本番', `https://${PROD_HOST}`],
    ['ローカル', 'http://127.0.0.1:54321'],
    ['localhost', 'http://localhost:54321'],
    ['http の staging', `http://${STAGING_SUPABASE_HOST}`],
    ['staging を接頭辞に含む別ホスト', `https://${STAGING_SUPABASE_HOST}.evil.example`],
    ['staging をサブドメインに含む別ホスト', `https://x.${STAGING_SUPABASE_HOST}`],
    ['不正な URL', 'not a url'],
    ['空', ''],
    ['未設定', undefined],
  ])('%s は拒否する', (_label, url) => {
    expect(() => assertStagingUrl(url)).toThrow();
  });
});

describe('readStagingConfig', () => {
  const savedEnv = { ...process.env };
  afterEach(() => {
    process.env = { ...savedEnv };
  });

  test('staging の URL とキーを返す', () => {
    expect(
      readStagingConfig(
        `NEXT_PUBLIC_SUPABASE_URL=${STAGING_URL}\nSUPABASE_SERVICE_ROLE_KEY=secret\nSTAGING_BYPASS_SECRET=x\n`,
      ),
    ).toEqual({ url: STAGING_URL, serviceRoleKey: 'secret' });
  });

  test('service role key が無ければエラー', () => {
    expect(() => readStagingConfig(`NEXT_PUBLIC_SUPABASE_URL=${STAGING_URL}\n`)).toThrow(
      /SUPABASE_SERVICE_ROLE_KEY/,
    );
    expect(() =>
      readStagingConfig(`NEXT_PUBLIC_SUPABASE_URL=${STAGING_URL}\nSUPABASE_SERVICE_ROLE_KEY=\n`),
    ).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
  });

  test('URL が無ければエラー', () => {
    expect(() => readStagingConfig('SUPABASE_SERVICE_ROLE_KEY=secret\n')).toThrow(
      /NEXT_PUBLIC_SUPABASE_URL/,
    );
  });

  test('URL が本番ならエラー', () => {
    expect(() =>
      readStagingConfig(
        `NEXT_PUBLIC_SUPABASE_URL=https://${PROD_HOST}\nSUPABASE_SERVICE_ROLE_KEY=secret\n`,
      ),
    ).toThrow();
  });

  test('シェルの環境変数は見ない（ファイルの本文だけで決まる）', () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = STAGING_URL;
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'from-shell';
    expect(() => readStagingConfig('')).toThrow();
    expect(
      readStagingConfig(`NEXT_PUBLIC_SUPABASE_URL=${STAGING_URL}\nSUPABASE_SERVICE_ROLE_KEY=file\n`)
        .serviceRoleKey,
    ).toBe('file');
  });
});

describe('CLI（接続より前に終わる経路だけ）', () => {
  test('--dry-run は件数を表示して終了コード 0', () => {
    const r = runCli(['--dry-run']);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('テストかるた会');
    expect(r.stdout).toMatch(/区分テンプレート 1/);
    expect(r.stdout).toMatch(/区分の選択肢 7/);
    expect(r.stdout).toMatch(/選手 13/);
    expect(r.stdout).toMatch(/対戦 36/);
    expect(r.stdout).not.toContain('接続先');
  });

  test('メールアドレスなしは終了コード 2', () => {
    const r = runCli([]);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('メールアドレス');
  });

  test('--reset だけ（メールアドレスなし）は終了コード 2', () => {
    expect(runCli(['--reset']).status).toBe(2);
  });

  test('知らないオプションは終了コード 2', () => {
    expect(runCli(['a@example.com', '--force']).status).toBe(2);
  });
});
