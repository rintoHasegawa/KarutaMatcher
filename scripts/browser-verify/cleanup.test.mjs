// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { addOrg, addUser, createDb } from './__fixtures__/fake-db.mjs';

// 残っている検証データの確認と削除（cleanup.mjs）を検証する．
// 子プロセスとして起動し，プリロード（fake-supabase.mjs）で Supabase をファイル上の偽の DB に差し替える．
// 終了後にファイルに残った行を見る（実際の DB・staging には接続しない）．

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLEANUP = path.join(HERE, 'cleanup.mjs');
const PRELOAD = pathToFileURL(path.join(HERE, '__fixtures__/fake-supabase.mjs')).href;

const RUN_ID = '260101000000-abcdef';
const OTHER_RUN_ID = '260101000000-abcdee';
const LEGACY_ORG_ID = 'a0000000-0000-0000-0000-000000000001';
const FIXTURE_ORG_ID = 'a0000000-0000-0000-0000-000000000002';
const NORMAL_ORG_ID = 'a0000000-0000-0000-0000-000000000003';
const MISSING_ORG_ID = 'a0000000-0000-0000-0000-00000000ffff';

let dir;
let dbFile;

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'browser-verify-cleanup-'));
  dbFile = path.join(dir, 'db.json');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function addRun(db, runId) {
  const user = addUser(db, `browser-verify-master@run-${runId}.example.test`);
  addOrg(db, `verify-run-${runId}`, user.id);
}

/** 2 つの実行・実行 ID の無い会 2 つ・普通の会が入った DB */
function createLeftovers() {
  const db = createDb();
  const member = addUser(db, 'member@example.com');
  addOrg(db, 'verify-共同編集', member.id, LEGACY_ORG_ID);
  addOrg(db, 'verify-fixture', member.id, FIXTURE_ORG_ID);
  addOrg(db, '東京かるた会', member.id, NORMAL_ORG_ID);
  addRun(db, RUN_ID);
  addRun(db, OTHER_RUN_ID);
  return db;
}

function runCleanup(db, args, env = {}) {
  writeFileSync(dbFile, JSON.stringify(db));
  const result = spawnSync(process.execPath, ['--import', PRELOAD, CLEANUP, ...args], {
    cwd: HERE,
    env: {
      PATH: process.env.PATH,
      VERIFY_ENV: 'local',
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
      SUPABASE_SERVICE_ROLE_KEY: 'dummy-service-role-key',
      FAKE_DB_FILE: dbFile,
      ...env,
    },
    encoding: 'utf8',
    timeout: 30_000,
  });
  const after = JSON.parse(readFileSync(dbFile, 'utf8'));
  return {
    code: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    tables: after.tables,
    ops: after.ops,
    orgNames: after.tables.organizations.map((o) => o.name).sort(),
    emails: after.tables.auth_users.map((u) => u.email).sort(),
  };
}

describe('cleanup.mjs: 引数なし', () => {
  test('残っている検証データを一覧し，何も消さない', () => {
    const db = createLeftovers();

    const { code, stdout, tables } = runCleanup(db, []);

    expect(code).toBe(0);
    expect(tables).toEqual(db.tables);
    expect(stdout).toContain(RUN_ID);
    expect(stdout).toContain(OTHER_RUN_ID);
    expect(stdout).toContain(`実行 ID の無い会 ${LEGACY_ORG_ID}: verify-共同編集`);
    expect(stdout).toContain(`実行 ID の無い会 ${FIXTURE_ORG_ID}: verify-fixture`);
    expect(stdout).not.toContain('東京かるた会');
  });

  test('会が消えてユーザーだけが残った実行も一覧に出す', () => {
    const db = createDb({ tables: { organizations: [] } });
    addUser(db, `browser-verify-viewer@run-${RUN_ID}.example.test`);

    const { code, stdout } = runCleanup(db, []);

    expect(code).toBe(0);
    expect(stdout).toContain(RUN_ID);
  });
});

describe('cleanup.mjs: 削除の指定', () => {
  test('実行 ID を渡すと，その実行の会とユーザーだけを消す', () => {
    const { code, orgNames, emails } = runCleanup(createLeftovers(), [RUN_ID]);

    expect(code).toBe(0);
    expect(orgNames).toEqual(
      ['verify-fixture', `verify-run-${OTHER_RUN_ID}`, 'verify-共同編集', '東京かるた会'].sort(),
    );
    expect(emails).toEqual(
      [`browser-verify-master@run-${OTHER_RUN_ID}.example.test`, 'member@example.com'].sort(),
    );
  });

  test.each([
    ['verify-共同編集', LEGACY_ORG_ID],
    ['verify-fixture', FIXTURE_ORG_ID],
  ])('会（%s）の id を渡すと，その会だけを消す', (name, orgId) => {
    const db = createLeftovers();

    const { code, orgNames, tables } = runCleanup(db, [orgId]);

    expect(code).toBe(0);
    expect(orgNames).toEqual(
      db.tables.organizations
        .map((o) => o.name)
        .filter((n) => n !== name)
        .sort(),
    );
    expect(tables.auth_users).toEqual(db.tables.auth_users);
  });

  test('実行 ID と会の id を並べると，どちらも消す', () => {
    const { code, orgNames } = runCleanup(createLeftovers(), [RUN_ID, LEGACY_ORG_ID]);

    expect(code).toBe(0);
    expect(orgNames).toEqual(
      ['verify-fixture', `verify-run-${OTHER_RUN_ID}`, '東京かるた会'].sort(),
    );
  });

  test.each([
    '',
    '%',
    '--all',
    '260101000000',
    `${RUN_ID}%`,
    `verify-run-${RUN_ID}`,
    'verify-共同編集',
    `${LEGACY_ORG_ID}0`,
  ])('不正な引数（%j）が 1 つでもあれば，正しい引数の分も消さず終了コード 2', (invalid) => {
    const db = createLeftovers();

    const { code, stderr, tables, ops } = runCleanup(db, [RUN_ID, LEGACY_ORG_ID, invalid]);

    expect(code).toBe(2);
    expect(stderr).toContain('指定が不正です');
    expect(ops).toEqual([]);
    expect(tables).toEqual(db.tables);
  });
});

describe('cleanup.mjs: 失敗', () => {
  test.each([
    ['普通の会', NORMAL_ORG_ID],
    ['存在しない会', MISSING_ORG_ID],
  ])('%sの id は何も消さず終了コード 1', (_label, orgId) => {
    const db = createLeftovers();

    const { code, stderr, tables } = runCleanup(db, [orgId]);

    expect(code).toBe(1);
    expect(stderr).toContain(orgId);
    expect(tables).toEqual(db.tables);
  });

  test('削除に失敗し続けたら，理由を出して終了コード 1', () => {
    const db = createLeftovers();
    db.failures = [{ table: 'players', op: 'delete', times: 100 }];

    const { code, stdout, stderr } = runCleanup(db, [RUN_ID]);

    expect(code).toBe(1);
    expect(stderr).toContain('fake failure: delete players');
    expect(stdout).not.toContain('削除しました');
  });

  test('許可されていない接続先なら，何も消さず終了コード 1', () => {
    const db = createLeftovers();

    const { code, stderr, ops, tables } = runCleanup(db, [RUN_ID], {
      NEXT_PUBLIC_SUPABASE_URL: 'https://fbgoamakfiijmcjhozzu.supabase.co',
    });

    expect(code).toBe(1);
    expect(stderr).toContain('本番環境への接続は禁止');
    expect(ops).toEqual([]);
    expect(tables).toEqual(db.tables);
  });
});
