// @vitest-environment node
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { createMockSupabaseClient } from '@/test-utils/supabase-mock';

import {
  ORG_NAME_MAX_LENGTH,
  createOrganization,
  findOrgsByName,
  hasGoogleLogin,
  parseCliArgs,
  readTargetConfig,
} from './create-org.mjs';

// 運営がかるた会を作るスクリプト（npm run org:create）を検証する（SPEC_02「かるた会の作成」・ENV_04「かるた会の作成」）．
// 実際の Supabase（ローカルを含む）には接続しない．CLI は一時フォルダに写し，fetch を差し替えて起動する．

const HERE = path.dirname(fileURLToPath(import.meta.url));

const URLS = {
  local: 'http://127.0.0.1:54321',
  staging: 'https://iyqxjjopmjjnbgpsuiby.supabase.co',
  production: 'https://fbgoamakfiijmcjhozzu.supabase.co',
};
const EMAIL = 'sensei@example.test';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** 正しい引数．overrides で差し替え，undefined なら外す */
function argv(overrides = {}, extra = []) {
  const options = { env: 'local', name: '東京かるた会', master: EMAIL, ...overrides };
  return [
    ...Object.entries(options).flatMap(([k, v]) => (v === undefined ? [] : [`--${k}`, v])),
    ...extra,
  ];
}

function envText(url, key = 'test-key') {
  return `NEXT_PUBLIC_SUPABASE_URL=${url}\nSUPABASE_SERVICE_ROLE_KEY=${key}\n`;
}

describe('parseCliArgs', () => {
  test.each(['local', 'staging', 'production'])('--env %s を受け付け，既定では書き込まない', (env) => {
    expect(parseCliArgs(argv({ env }))).toEqual({
      env,
      name: '東京かるた会',
      email: EMAIL,
      apply: false,
    });
  });

  test('--apply を付けたときだけ apply になる', () => {
    expect(parseCliArgs(argv({}, ['--apply'])).apply).toBe(true);
  });

  test.each(['env', 'name', 'master'])('--%s が無ければエラー（既定値で動かない）', (option) => {
    expect(parseCliArgs(argv({ [option]: undefined })).error).toContain(`--${option}`);
  });

  test.each([
    ['env', 'production'],
    ['name', '別の会'],
    ['master', 'other@example.test'],
  ])('--%s を 2 回指定したらエラー', (option, value) => {
    expect(parseCliArgs(argv({}, [`--${option}`, value])).error).toContain(`--${option}`);
  });

  test.each(['prod', 'LOCAL', '', 'toString'])('知らない環境「%s」はエラー', (env) => {
    expect(parseCliArgs(argv({ env })).error).toEqual(expect.any(String));
  });

  test.each([['--dry-run'], ['余分な引数']])('知らない引数「%s」はエラー', (extra) => {
    expect(parseCliArgs(argv({}, [extra])).error).toEqual(expect.any(String));
  });

  test.each([
    ['空', ''],
    ['半角空白のみ', '   '],
    ['全角空白のみ', '\u3000\u3000'],
    ['51 文字', 'あ'.repeat(51)],
    ['verify- で始まる', 'verify-会'],
    ['空白の後が verify- で始まる', '  verify-会'],
  ])('名前が%sならエラー', (_label, name) => {
    expect(parseCliArgs(argv({ name })).error).toEqual(expect.any(String));
  });

  test('名前は 50 文字まで使える', () => {
    expect(ORG_NAME_MAX_LENGTH).toBe(50);
    const name = 'あ'.repeat(50);
    expect(parseCliArgs(argv({ name }))).toMatchObject({ name });
  });

  test('verify- を途中に含むだけの名前は使える', () => {
    expect(parseCliArgs(argv({ name: '会verify-1' }))).toMatchObject({ name: '会verify-1' });
  });

  test('名前とメールアドレスの前後の空白は除く', () => {
    expect(parseCliArgs(argv({ name: ' 東京かるた会 ', master: ` ${EMAIL} ` }))).toMatchObject({
      name: '東京かるた会',
      email: EMAIL,
    });
  });

  test.each(['sensei', 'sensei@', '@example.test', 'a b@example.test'])(
    'メールアドレスの形でない「%s」はエラー',
    (master) => {
      expect(parseCliArgs(argv({ master })).error).toEqual(expect.any(String));
    },
  );
});

describe('readTargetConfig', () => {
  const envs = Object.keys(URLS);

  test.each(envs)('%s の URL とキーを読む', (env) => {
    expect(readTargetConfig(env, envText(URLS[env], 'k'))).toEqual({
      url: URLS[env],
      serviceRoleKey: 'k',
    });
  });

  test.each(envs.flatMap((env) => envs.filter((o) => o !== env).map((other) => [env, other])))(
    '--env %s なのに接続先が %s なら止める',
    (env, other) => {
      expect(() => readTargetConfig(env, envText(URLS[other]))).toThrow(URLS[other]);
    },
  );

  test.each([
    ['似たホスト', `${URLS.production}.example.test`],
    ['http の URL', URLS.production.replace('https', 'http')],
    ['ユーザー情報に正しいホストを書いた URL', 'https://fbgoamakfiijmcjhozzu.supabase.co@example.test'],
    ['URL でない値', 'not-a-url'],
  ])('接続先が%sなら止める', (_label, url) => {
    expect(() => readTargetConfig('production', envText(url))).toThrow();
  });

  test('URL・キーが無ければ止め，どのファイルを見るかを知らせる', () => {
    expect(() => readTargetConfig('local', 'SUPABASE_SERVICE_ROLE_KEY=k')).toThrow('.env.local');
    expect(() => readTargetConfig('local', `NEXT_PUBLIC_SUPABASE_URL=${URLS.local}`)).toThrow(
      '.env.local',
    );
  });

  test('エラーにキーの値を出さない', () => {
    let message = '';
    try {
      readTargetConfig('production', envText(URLS.staging, 'super-secret'));
    } catch (err) {
      message = err.message;
    }
    expect(message).not.toBe('');
    expect(message).not.toContain('super-secret');
  });
});

describe('hasGoogleLogin', () => {
  test.each([
    ['Google だけ', { app_metadata: { providers: ['google'] } }, true],
    ['メールと Google', { app_metadata: { providers: ['email', 'google'] } }, true],
    ['招待されただけ（メールのみ）', { app_metadata: { providers: ['email'] } }, false],
    ['providers が無い', { app_metadata: {} }, false],
    ['app_metadata が無い', {}, false],
  ])('%s', (_label, user, expected) => {
    expect(hasGoogleLogin(user)).toBe(expected);
  });
});

describe('findOrgsByName', () => {
  test('同じ名前の会を返す', async () => {
    const admin = createMockSupabaseClient({
      tables: { organizations: [{ data: [{ id: 'o1', name: '会' }] }] },
    });
    expect(await findOrgsByName(admin, '会')).toEqual([{ id: 'o1', name: '会' }]);
    expect(admin.calls.organizations.eq).toEqual([['name', '会']]);
  });

  test('確認に失敗したら例外（同名なしとして進めない）', async () => {
    const admin = createMockSupabaseClient({
      tables: { organizations: [{ error: { message: 'db down' } }] },
    });
    await expect(findOrgsByName(admin, '会')).rejects.toThrow('db down');
  });
});

describe('createOrganization', () => {
  const input = { name: '会', userId: 'user-1' };
  const ok = { data: null, error: null };
  const fail = (message) => ({ data: null, error: { message } });

  test('会を作り，指定した人を master として所属させて ID を返す', async () => {
    const admin = createMockSupabaseClient();

    const orgId = await createOrganization(admin, input);

    expect(orgId).toMatch(UUID);
    expect(admin.calls.organizations.insert).toEqual([[{ id: orgId, name: '会' }]]);
    expect(admin.calls.users.upsert[0][0]).toEqual({ id: 'user-1' });
    expect(admin.calls.memberships.insert).toEqual([
      [{ user_id: 'user-1', org_id: orgId, role: 'master' }],
    ]);
    expect(admin.calls.organizations.delete).toBeUndefined();
  });

  test.each([
    ['会の作成', { organizations: [fail('boom'), ok] }],
    ['users 行の作成', { organizations: [ok, ok], users: [fail('boom')] }],
    ['マスターの登録', { organizations: [ok, ok], memberships: [fail('boom')] }],
  ])('%sに失敗したら，作った会だけを消して例外を投げる', async (_label, tables) => {
    const admin = createMockSupabaseClient({ tables });

    await expect(createOrganization(admin, input)).rejects.toThrow('boom');

    const orgId = admin.calls.organizations.insert[0][0].id;
    expect(admin.calls.organizations.delete).toHaveLength(1);
    expect(admin.calls.organizations.eq).toEqual([['id', orgId]]);
    // 前からいる人の users 行・ほかの所属には触れない
    expect(admin.calls.users?.delete).toBeUndefined();
    expect(admin.calls.memberships?.delete).toBeUndefined();
  });

  test('作った会を消せなければ，元の失敗と残った会の ID を知らせる', async () => {
    const admin = createMockSupabaseClient({
      tables: { organizations: [ok, fail('delete failed')], memberships: [fail('boom')] },
    });

    const err = await createOrganization(admin, input).catch((e) => e);

    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain('boom');
    expect(err.message).toContain('delete failed');
    expect(err.message).toContain(admin.calls.organizations.insert[0][0].id);
  });
});

/**
 * CLI 全体の流れ．スクリプトを一時フォルダに写すと，環境変数ファイルもその直下から読まれる．
 * fetch は最初に差し替え，要求を記録して決めた応答を返す（ネットワークには出ない）．
 */
describe('CLI', () => {
  const FETCH_STUB = `
import fs from 'node:fs';
const { users, orgs, failOn } = JSON.parse(process.env.STUB);
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  const method = init.method ?? 'GET';
  const body = init.body ? JSON.parse(init.body) : null;
  fs.appendFileSync(process.env.STUB_LOG, JSON.stringify({ method, origin: url.origin, path: url.pathname, query: url.search, body }) + '\\n');
  const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
  if (failOn === method + ' ' + url.pathname) return json({ message: 'stub failure', code: 'XX000' }, 400);
  if (url.pathname === '/auth/v1/admin/users') return json({ users, aud: 'authenticated' });
  if (method === 'GET' && url.pathname === '/rest/v1/organizations') return json(orgs);
  return new Response(null, { status: method === 'POST' ? 201 : 204 });
};
`;
  const googleUser = { id: 'user-1', email: EMAIL, app_metadata: { providers: ['google'] } };
  let root;

  beforeEach(() => {
    root = mkdtempSync(path.join(os.tmpdir(), 'create-org-test-'));
    mkdirSync(path.join(root, 'scripts'));
    for (const file of ['create-org.mjs', 'staging-seed.mjs']) {
      copyFileSync(path.join(HERE, file), path.join(root, 'scripts', file));
    }
    symlinkSync(path.resolve(HERE, '../node_modules'), path.join(root, 'node_modules'));
    writeFileSync(path.join(root, 'stub.mjs'), FETCH_STUB);
    writeFileSync(path.join(root, '.env.local'), envText(URLS.local));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  function runCli(args, { users = [googleUser], orgs = [], failOn = '', env = {} } = {}) {
    const log = path.join(root, 'requests.log');
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        pathToFileURL(path.join(root, 'stub.mjs')).href,
        path.join(root, 'scripts/create-org.mjs'),
        ...args,
      ],
      {
        cwd: root,
        encoding: 'utf8',
        timeout: 20000,
        env: { ...process.env, ...env, STUB: JSON.stringify({ users, orgs, failOn }), STUB_LOG: log },
      },
    );
    const requests = existsSync(log)
      ? readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line))
      : [];
    return { ...result, requests, writes: requests.filter((r) => r.method !== 'GET') };
  }

  test('--apply が無ければ，内容を表示するだけで何も書き込まない', () => {
    const { status, stdout, requests, writes } = runCli(argv());

    expect(status).toBe(0);
    expect(stdout).toContain('local');
    expect(stdout).toContain('東京かるた会');
    expect(stdout).toContain(EMAIL);
    expect(stdout).toContain('--apply');
    expect(requests.length).toBeGreaterThan(0);
    expect(writes).toEqual([]);
  });

  test('--apply で会を作り，指定した人を master にする', () => {
    const { status, stdout, writes } = runCli(argv({}, ['--apply']));

    expect(status).toBe(0);
    const org = writes.find((r) => r.path === '/rest/v1/organizations').body;
    expect(org).toEqual({ id: expect.stringMatching(UUID), name: '東京かるた会' });
    expect(writes.find((r) => r.path === '/rest/v1/memberships').body).toEqual({
      user_id: 'user-1',
      org_id: org.id,
      role: 'master',
    });
    expect(writes.every((r) => r.method === 'POST')).toBe(true);
    expect(stdout).toContain(org.id);
  });

  test.each([
    ['アカウントが無い', []],
    ['招待されただけで Google ログインしていない', [{ ...googleUser, app_metadata: { providers: ['email'] } }]],
    ['別の人しかいない', [{ ...googleUser, email: 'other@example.test' }]],
  ])('マスターになる人が%sなら，--apply でも書き込まずに 1 で終わる', (_label, users) => {
    const { status, stderr, writes } = runCli(argv({}, ['--apply']), { users });

    expect(status).toBe(1);
    expect(stderr).toContain('Google');
    expect(writes).toEqual([]);
  });

  test('同じ名前の会が既にあれば，--apply でも書き込まずに 1 で終わる', () => {
    const { status, stderr, requests, writes } = runCli(argv({}, ['--apply']), {
      orgs: [{ id: 'existing-org', name: '東京かるた会' }],
    });

    expect(status).toBe(1);
    expect(stderr).toContain('existing-org');
    expect(writes).toEqual([]);
    const lookup = requests.find((r) => r.path === '/rest/v1/organizations');
    expect(new URLSearchParams(lookup.query).get('name')).toBe('eq.東京かるた会');
  });

  test('マスターの登録に失敗したら，作った会だけを消して 1 で終わる', () => {
    const { status, stderr, writes } = runCli(argv({}, ['--apply']), {
      failOn: 'POST /rest/v1/memberships',
    });

    expect(status).toBe(1);
    expect(stderr).toContain('stub failure');
    const orgId = writes.find((r) => r.path === '/rest/v1/organizations').body.id;
    const deletes = writes.filter((r) => r.method === 'DELETE');
    expect(deletes).toHaveLength(1);
    expect(deletes[0].path).toBe('/rest/v1/organizations');
    expect(new URLSearchParams(deletes[0].query).get('id')).toBe(`eq.${orgId}`);
  });

  test.each([
    ['引数の不備', argv({ name: 'verify-会' }, ['--apply'])],
    ['環境変数ファイルが無い', argv({ env: 'production' }, ['--apply'])],
  ])('%sなら，接続せずに 2 で終わる', (_label, args) => {
    const { status, stderr, requests } = runCli(args);

    expect(status).toBe(2);
    expect(stderr).not.toBe('');
    expect(requests).toEqual([]);
  });

  test('接続先が指定した環境と違えば，接続せずに 2 で終わる', () => {
    writeFileSync(path.join(root, '.env.local'), envText(URLS.production));

    const { status, requests } = runCli(argv({}, ['--apply']));

    expect(status).toBe(2);
    expect(requests).toEqual([]);
  });

  test('シェルの環境変数に別の環境の値があっても，環境変数ファイルの接続先を使う', () => {
    const { status, requests } = runCli(argv(), {
      env: { NEXT_PUBLIC_SUPABASE_URL: URLS.production, SUPABASE_SERVICE_ROLE_KEY: 'shell-key' },
    });

    expect(status).toBe(0);
    expect(new Set(requests.map((r) => r.origin))).toEqual(new Set([URLS.local]));
  });
});
