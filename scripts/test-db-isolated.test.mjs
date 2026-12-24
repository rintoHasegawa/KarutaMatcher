// @vitest-environment node
import { spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import {
  assertOwnProjectId,
  createProjectId,
  manualCleanupCommand,
  parseStatus,
  portsForSlot,
  redactSecrets,
  reserveSlot,
  rewriteConfig,
  withoutSupabaseEnv,
} from './test-db-isolated.mjs';

// scripts/test-db-isolated.mjs（npm run test:db:isolated．Issue #371）を仕様（ENV_04「独立した DB での DB テスト」）に基づいて検証する．
// 本物の supabase / docker には触れない．全体の流れは，一時リポジトリにスクリプトを置き，
// PATH を偽物のディレクトリ「だけ」にして動かす（本物のコマンドは見つからないので，呼ばれることがない）．

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONFIG = readFileSync(path.join(HERE, '../supabase/config.toml'), 'utf8');
const SHARED_ID = 'KarutaMatcher';
const OWN_ID = 'KarutaDbTest_25400_0a1b2c';
const ANON_KEY = 'eyJhbGciOi.eyJhbm9u.c2lnbmF0dXJl';
const SERVICE_ROLE_KEY = 'sb_secret_FakeServiceRole123';

/** 有効な行（コメント以外）の「テーブル.名前」と値 */
function readSettings(toml) {
  const settings = {};
  let table = '';
  for (const line of toml.split('\n')) {
    const header = line.match(/^\[([\w.]+)\]/);
    if (header) table = `${header[1]}.`;
    const entry = line.match(/^(\w+) = ([^#]*)/);
    if (entry) settings[table + entry[1]] = entry[2].trim();
  }
  return settings;
}

describe('rewriteConfig', () => {
  const ports = portsForSlot(25400);
  const rewrite = (toml) => rewriteConfig(toml, { projectId: OWN_ID, ports });

  test('実際の config.toml の project_id とすべてのポートだけを置き換える', () => {
    const result = rewrite(CONFIG);

    const before = readSettings(CONFIG);
    const after = readSettings(result);
    const portKeys = Object.keys(before).filter((key) => /port$/.test(key));
    expect(before.project_id).toBe(`"${SHARED_ID}"`);
    expect(portKeys.toSorted()).toEqual(Object.keys(ports).toSorted());
    expect(new Set(Object.values(ports)).size).toBe(portKeys.length);
    const newPorts = Object.fromEntries(portKeys.map((key) => [key, String(ports[key])]));
    expect(after).toEqual({ ...before, ...newPorts, project_id: `"${OWN_ID}"` });
    for (const key of portKeys) expect(after[key]).not.toBe(before[key]);

    const lines = result.split('\n');
    const changed = CONFIG.split('\n').filter((line, i) => line !== lines[i]);
    expect(lines).toHaveLength(CONFIG.split('\n').length);
    expect(changed).toHaveLength(portKeys.length + 1);

    const active = lines.filter((line) => !line.startsWith('#')).join('\n');
    expect(active).not.toMatch(/\b(?:543\d\d|8083)\b/);
    expect(active).not.toContain(`"${SHARED_ID}"`);
  });

  test.each([
    ['project_id が無い', (t) => t.replace(/^project_id = .*$/m, '')],
    ['project_id が文字列でない', (t) => t.replace(/^project_id = .*$/m, 'project_id = 1')],
    ['project_id の引用符が違う', (t) => t.replace(/^project_id = .*$/m, "project_id = 'a'")],
    ['project_id が重複', (t) => `project_id = "a"\n${t}`],
    ['ポートが無い', (t) => t.replace(/^shadow_port = .*$/m, '')],
    ['ポートが数値でない', (t) => t.replace(/^shadow_port = .*$/m, 'shadow_port = "54320"')],
    ['ポートが重複', (t) => t.replace(/^(shadow_port = .*)$/m, '$1\n$1')],
    ['知らないテーブルのポート', (t) => `${t}\n[new_service]\nport = 54399\n`],
    ['コメントだったポートが有効', (t) => t.replace(/^# smtp_port/m, 'smtp_port')],
    ['複数行の文字列（"""）', (t) => `${t}\n[x]\na = """\nb\n"""\n`],
    ["複数行の文字列（'''）", (t) => `${t}\n[x]\na = '''\nb\n'''\n`],
  ])('想定外の形なら例外にする: %s', (_name, breakConfig) => {
    const broken = breakConfig(CONFIG);
    expect(broken).not.toBe(CONFIG);
    expect(() => rewrite(broken)).toThrow(/config\.toml/);
  });

  test('自分で作った形でない project_id には書き換えない', () => {
    expect(() => rewriteConfig(CONFIG, { projectId: SHARED_ID, ports })).toThrow();
  });
});

describe('project_id', () => {
  test('createProjectId はポートと乱数を含む，自分のものと認められる名前を作る', () => {
    const id = createProjectId(25410);
    expect(id).toMatch(/^KarutaDbTest_25410_\w+$/);
    expect(() => assertOwnProjectId(id)).not.toThrow();
    expect(createProjectId(25410)).not.toBe(id);
  });

  test.each([
    SHARED_ID,
    '',
    'KarutaDbTest',
    `${SHARED_ID}_25400_0a1b2c`,
    `${OWN_ID} --all`,
    `${OWN_ID}\n`,
    `x${OWN_ID}`,
    undefined,
  ])('assertOwnProjectId は %j を拒否する', (id) => {
    expect(() => assertOwnProjectId(id)).toThrow();
  });

  test('manualCleanupCommand は project_id を指定し，--all を使わない', () => {
    expect(manualCleanupCommand(OWN_ID)).toBe(`supabase stop --no-backup --project-id ${OWN_ID}`);
  });
});

describe('環境変数・CLI の出力', () => {
  test('withoutSupabaseEnv は SUPABASE_* を除く（SUPABASE_INTERNAL_* と他は残す）', () => {
    const kept = { PATH: '/bin', SUPABASE_INTERNAL_IMAGE_REGISTRY: 'r', MY_SUPABASE_X: '1' };
    const env = { ...kept, SUPABASE_PROJECT_ID: SHARED_ID, SUPABASE_DB_PORT: '54322' };
    expect(withoutSupabaseEnv(env)).toEqual(kept);
  });

  test('parseStatus は接続先と鍵を取り出し，足りなければ例外にする', () => {
    const url = 'API_URL="http://127.0.0.1:25401"';
    const keys = `ANON_KEY="${ANON_KEY}"\nSERVICE_ROLE_KEY="${SERVICE_ROLE_KEY}"`;
    expect(parseStatus(`Stopped services: []\n${url}\n${keys}\n`)).toEqual({
      apiUrl: 'http://127.0.0.1:25401',
      anonKey: ANON_KEY,
      serviceRoleKey: SERVICE_ROLE_KEY,
    });
    expect(() => parseStatus(keys)).toThrow();
    expect(() => parseStatus(`${url}\nANON_KEY="a"`)).toThrow();
  });

  test('redactSecrets は鍵を伏せ，ほかの文は残す', () => {
    const hex = '0123456789abcdef'.repeat(4);
    const secrets = [ANON_KEY, SERVICE_ROLE_KEY, 'sb_publishable_Abc-1', hex];
    const result = redactSecrets(`port is already allocated: ${secrets.join(' , ')} end`);
    for (const secret of secrets) expect(result).not.toContain(secret);
    expect(result).toMatch(/^port is already allocated: .* end$/);
  });
});

describe('reserveSlot', () => {
  const cleanups = [];
  const reserve = async () => {
    const slot = await reserveSlot();
    cleanups.push(slot.release);
    return slot;
  };
  afterEach(async () => {
    await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
  });

  test('同時に確保すると別の枠になり，ポートは 25400〜25599 で重ならない', async () => {
    const slots = await Promise.all([reserve(), reserve()]);
    const ports = slots.flatMap((slot) => Object.values(portsForSlot(slot.basePort)));
    expect(new Set(ports).size).toBe(ports.length);
    for (const port of ports) {
      expect(port).toBeGreaterThanOrEqual(25400);
      expect(port).toBeLessThanOrEqual(25599);
    }
  });

  test('ポートが 1 つでも使用中の枠は避ける', async () => {
    // 枠を確保したままポートを使い，それから枠を手放す（ほかのプロセスに割り込まれない）
    const { basePort, release } = await reserveSlot();
    const server = net.createServer();
    cleanups.push(() => new Promise((resolve) => server.close(resolve)));
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(portsForSlot(basePort)['db.port'], '127.0.0.1', resolve);
    });
    await release();

    expect((await reserve()).basePort).not.toBe(basePort);
  });
});

// 偽の supabase・docker・vitest（中身は同じ．ファイル名で役割を決める）．呼び出しを 1 行ずつ JSON で記録する．
// FAKE_FAIL: 失敗させる supabase のサブコマンド / FAKE_HANG: 終わらせない処理（vitest か supabase のサブコマンド）
// 起動中の project_id を状態ファイルに持ち，stop が成功すると消す．docker はそれを残っているものとして返す
const FAKE = `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const { env } = process;
const name = path.basename(process.argv[1]).replace('.mjs', '');
const args = process.argv.slice(2);
const step = name === 'supabase' ? args[0] : name;
const call = { name, step, args, cwd: process.cwd() };
call.env = Object.fromEntries(Object.entries(env).filter(([k]) => k.startsWith('SUPABASE_')));
let apiPort;
if (args.includes('--workdir')) {
  const dir = path.join(args[args.indexOf('--workdir') + 1], 'supabase');
  const toml = fs.readFileSync(path.join(dir, 'config.toml'), 'utf8');
  call.files = fs.readdirSync(dir, { recursive: true });
  call.projectId = toml.match(/^project_id = "(.*)"/m)[1];
  apiPort = toml.match(/^\\[api\\][^[]*?^port = (\\d+)/m)[1];
}
if (step === 'start') fs.writeFileSync(env.FAKE_STATE, call.projectId);
fs.appendFileSync(env.FAKE_LOG, JSON.stringify(call) + '\\n');
const keys = 'ANON_KEY="${ANON_KEY}"\\nSERVICE_ROLE_KEY="${SERVICE_ROLE_KEY}"';
if (env.FAKE_HANG === step) {
  setTimeout(() => {}, 60000);
} else if (env.FAKE_FAIL === step) {
  console.log(keys);
  console.error('fake failure: ' + step);
  process.exitCode = 1;
} else if (step === 'status') {
  console.log('API_URL="http://127.0.0.1:' + (env.FAKE_API_PORT || apiPort) + '"\\n' + keys);
} else if (step === 'stop') {
  fs.rmSync(env.FAKE_STATE, { force: true });
} else if (name === 'docker' && args.includes('--filter') && fs.existsSync(env.FAKE_STATE)) {
  console.log('supabase_db_' + fs.readFileSync(env.FAKE_STATE, 'utf8'));
} else if (name === 'vitest') {
  process.exitCode = Number(env.FAKE_VITEST_EXIT || 0);
}
`;

describe('全体の流れ（偽の CLI）', { timeout: 60_000 }, () => {
  let work;
  let repo;
  let env;
  let child;

  beforeEach(() => {
    work = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'test-db-isolated-')));
    repo = path.join(work, 'repo');
    const files = {
      'bin/supabase': FAKE,
      'bin/docker': FAKE,
      'repo/node_modules/vitest/vitest.mjs': `import { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);\n${FAKE.replace(/^#!.*\n/, '')}`,
      'repo/supabase/config.toml': CONFIG,
      'repo/supabase/seed.sql': '-- seed\n',
      'repo/supabase/migrations/20260101000000_a.sql': '-- a\n',
      'repo/supabase/.temp/project-ref': 'linked-project',
      'repo/supabase/.env': 'SUPABASE_PROJECT_ID=KarutaMatcher\n',
      'tmp/.keep': '',
    };
    for (const [name, content] of Object.entries(files)) {
      const file = path.join(work, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, content, { mode: 0o755 });
    }
    cpSync(
      path.join(HERE, 'test-db-isolated.mjs'),
      path.join(repo, 'scripts/test-db-isolated.mjs'),
    );
    env = {
      PATH: path.join(work, 'bin'),
      HOME: work,
      TMPDIR: path.join(work, 'tmp'),
      FAKE_LOG: path.join(work, 'calls.log'),
      FAKE_STATE: path.join(work, 'running'),
      // 共有の Supabase を指す環境変数があっても，CLI にもテストにも効かない
      SUPABASE_PROJECT_ID: SHARED_ID,
      SUPABASE_WORKDIR: '/nonexistent',
      SUPABASE_TEST_URL: 'http://127.0.0.1:54321',
      SUPABASE_TEST_DB_CONTAINER: `supabase_db_${SHARED_ID}`,
    };
  });

  afterEach(() => {
    if (child?.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    rmSync(work, { recursive: true, force: true });
  });

  const readCalls = () =>
    existsSync(env.FAKE_LOG)
      ? readFileSync(env.FAKE_LOG, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((l) => JSON.parse(l))
      : [];

  const snapshot = () =>
    readdirSync(path.join(repo, 'supabase'), { recursive: true })
      .toSorted()
      .map((name) => {
        const file = path.join(repo, 'supabase', name);
        return [name, statSync(file).isFile() ? readFileSync(file, 'utf8') : null];
      });

  /** 実行し，どの場合でも守ること（共有に触れない・一時ディレクトリが残らない・鍵を出さない）を確かめる */
  async function run({ args = [], extraEnv = {}, signal, node } = {}) {
    const before = snapshot();
    // 場所はスクリプトの位置から決まるので，リポジトリの外から実行する
    child = spawn(
      process.execPath,
      node ?? [path.join(repo, 'scripts/test-db-isolated.mjs'), ...args],
      { cwd: work, env: { ...env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let output = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', (chunk) => (output += chunk));
    }
    const closed = new Promise((resolve) => child.on('close', resolve));
    if (signal) {
      await vi.waitFor(() => expect(readCalls().map((c) => c.step)).toContain(extraEnv.FAKE_HANG), {
        timeout: 30_000,
        interval: 20,
      });
      child.kill(signal);
    }
    const code = await closed;

    const calls = readCalls();
    const steps = calls.filter((c) => c.name !== 'docker').map((c) => c.step);
    const projectId = calls.find((c) => c.step === 'start')?.projectId;
    for (const call of calls.filter((c) => c.name !== 'vitest')) {
      expect(call.env).toEqual({});
      expect(call.args).not.toContain('--all');
      expect(call.args).not.toContain(SHARED_ID);
    }
    for (const call of calls.filter((c) => c.step === 'stop')) {
      expect(call.args).toEqual(['stop', '--no-backup', '--project-id', projectId]);
    }
    expect(readdirSync(env.TMPDIR)).toEqual(['.keep']);
    expect(snapshot()).toEqual(before);
    expect(output).not.toContain(ANON_KEY);
    expect(output).not.toContain(SERVICE_ROLE_KEY);
    return { code, output, calls, steps, projectId };
  }

  const ALL_STEPS = ['--version', 'start', 'status', 'vitest', 'stop'];

  test('成功: 専用の Supabase を起動し，その接続先と引数を vitest に渡し，片付けて 0 で終わる', async () => {
    const r = await run({ args: ['keepalive', '-t', 'a b'] });

    expect(r.output).toContain('片付けました');
    expect(r.code).toBe(0);
    expect(r.steps).toEqual(ALL_STEPS);
    expect(() => assertOwnProjectId(r.projectId)).not.toThrow();
    expect(existsSync(env.FAKE_STATE)).toBe(false);

    const start = r.calls.find((c) => c.step === 'start');
    expect(start.files).toEqual(
      expect.arrayContaining(['config.toml', 'seed.sql', 'migrations/20260101000000_a.sql']),
    );
    expect(start.files).not.toContain('.temp');
    expect(start.files).not.toContain('.env');

    const vitest = r.calls.find((c) => c.step === 'vitest');
    const apiPort = portsForSlot(Number(r.projectId.split('_')[1]))['api.port'];
    expect(vitest.cwd).toBe(repo);
    expect(vitest.args).toEqual(['run', '--dir', 'supabase/tests', 'keepalive', '-t', 'a b']);
    expect(vitest.env).toMatchObject({
      SUPABASE_TEST_URL: `http://127.0.0.1:${apiPort}`,
      SUPABASE_TEST_ANON_KEY: ANON_KEY,
      SUPABASE_TEST_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY,
      SUPABASE_TEST_DB_CONTAINER: `supabase_db_${r.projectId}`,
    });
  });

  test('テストの失敗: 片付けて，vitest の終了コードで終わる', async () => {
    const r = await run({ extraEnv: { FAKE_VITEST_EXIT: '7' } });
    expect(r.code).toBe(7);
    expect(r.steps).toEqual(ALL_STEPS);
  });

  test.each([
    ['start が失敗', { FAKE_FAIL: 'start' }, ['--version', 'start', 'stop']],
    ['status が失敗', { FAKE_FAIL: 'status' }, ['--version', 'start', 'status', 'stop']],
    [
      '接続先が共有の Supabase',
      { FAKE_API_PORT: '54321' },
      ['--version', 'start', 'status', 'stop'],
    ],
  ])('起動の失敗（%s）: テストを実行せずに片付けて 1 で終わる', async (_name, extraEnv, steps) => {
    const r = await run({ extraEnv });
    expect(r.code).toBe(1);
    expect(r.steps).toEqual(steps);
    if (extraEnv.FAKE_FAIL) expect(r.output).toContain(`fake failure: ${extraEnv.FAKE_FAIL}`);
  });

  test.each([
    ['SIGINT', 'vitest', 130],
    ['SIGTERM', 'vitest', 143],
    ['SIGHUP', 'vitest', 129],
    ['SIGINT', 'start', 130],
  ])('中断（%s．%s の途中）: 片付けて %i で終わる', async (signal, hang, code) => {
    const r = await run({ signal, extraEnv: { FAKE_HANG: hang } });
    expect(r.code).toBe(code);
    expect(r.steps).toEqual([...ALL_STEPS.slice(0, ALL_STEPS.indexOf(hang) + 1), 'stop']);
  });

  test('片付けの失敗: 3 回試し，手で片付けるコマンドを表示する．終了コードはテストの結果のまま', async () => {
    const r = await run({ extraEnv: { FAKE_FAIL: 'stop', FAKE_VITEST_EXIT: '7' } });
    expect(r.code).toBe(7);
    expect(r.steps.filter((step) => step === 'stop')).toHaveLength(3);
    expect(r.output).toContain(manualCleanupCommand(r.projectId));
  });

  test.each([
    [
      'config.toml が想定外',
      () => writeFileSync(path.join(repo, 'supabase/config.toml'), `${CONFIG}\n[new]\nport = 1\n`),
    ],
    ['依存が無い', () => rmSync(path.join(repo, 'node_modules'), { recursive: true })],
    ['docker が無い', () => rmSync(path.join(work, 'bin/docker'))],
  ])('前提の不備（%s）: 起動も停止もせずに 2 で終わる', async (_name, arrange) => {
    arrange();
    const r = await run();
    expect(r.code).toBe(2);
    expect(r.steps.filter((step) => step !== '--version')).toEqual([]);
  });

  test('import しただけでは何も起動しない', async () => {
    const script = path.join(repo, 'scripts/test-db-isolated.mjs');
    const r = await run({
      node: ['--input-type=module', '-e', `await import(${JSON.stringify(script)})`],
    });
    expect(r).toMatchObject({ code: 0, output: '', calls: [] });
  });
});

test('package.json では，SIGTERM がスクリプトに届くよう exec を付けて実行する', () => {
  const pkg = JSON.parse(readFileSync(path.join(HERE, '../package.json'), 'utf8'));
  expect(pkg.scripts['test:db:isolated']).toBe('exec node scripts/test-db-isolated.mjs');
});
