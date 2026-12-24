// @vitest-environment node
import { spawn, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { afterEach, describe, expect, test } from 'vitest';

// ランナー（run.mjs）の staging 接続まわりの挙動を検証する．
// run.mjs はトップレベルスクリプトなので子プロセスとして起動し，
// プリロード（__fixtures__/fake-netlify.mjs）で fetch・verify-run.mjs・.env 読み込みを差し替える．
// PATH に偽の git / gh / npm を置くため，実ネットワーク・実 staging・実 Supabase には一切接続しない．

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUN = path.join(HERE, 'run.mjs');
const FIXTURES = path.join(HERE, '__fixtures__');
const PRELOAD = pathToFileURL(path.join(FIXTURES, 'fake-netlify.mjs')).href;

const STAGING_APP = 'https://staging--karuta-matcher.netlify.app';
const PROD_APP = 'https://karuta-matcher.netlify.app';
const STAGING_SUPABASE = 'https://iyqxjjopmjjnbgpsuiby.supabase.co';
const SECRET = 'test-bypass-secret-7f3a9c';
const WRONG_SECRET = 'wrong-secret-b81e04';
const DEPLOYED_SHA = '1111111111111111111111111111111111111111';
const MAIN_SHA = '2222222222222222222222222222222222222222';

const workspaces = [];

/** テストごとの作業ディレクトリ（シナリオ・出力先・各種ログ・偽コマンド） */
function createWorkspace() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'browser-verify-run-'));
  const binDir = path.join(dir, 'bin');
  mkdirSync(binDir);
  const scenario = path.join(dir, 'dummy-scenario.mjs');
  copyFileSync(path.join(FIXTURES, 'pass-scenario.mjs'), scenario);
  for (const name of ['git', 'gh', 'npm']) {
    const target = path.join(FIXTURES, `fake-${name}.mjs`);
    const shim = `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(target)} "$@"\n`;
    writeFileSync(path.join(binDir, name), shim, { mode: 0o755 });
  }
  const ws = {
    dir,
    binDir,
    scenario,
    fetchLog: path.join(dir, 'fetch.log'),
    gitLog: path.join(dir, 'git.log'),
  };
  workspaces.push(ws);
  return ws;
}

afterEach(() => {
  while (workspaces.length) {
    rmSync(workspaces.pop().dir, { recursive: true, force: true });
  }
});

/** 1 行 1 JSON のログを配列で読む（未作成なら空） */
function readJsonLines(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

/**
 * run.mjs を子プロセスで実行する．
 * @param ws createWorkspace() の戻り値
 * @param env 子プロセスに渡す環境変数（undefined の値は渡さない）
 * @param args run.mjs へ渡す引数（既定はシナリオ 1 件とデプロイ待ちの無効化）
 * @param target 実行対象のファイルかディレクトリ（既定は作業ディレクトリのシナリオ 1 件）
 */
function runRunner(ws, env, args = ['--no-wait-deploy'], target = ws.scenario) {
  const childEnv = Object.fromEntries(
    Object.entries(env).filter(([, value]) => value !== undefined),
  );
  const result = spawnSync(process.execPath, ['--import', PRELOAD, RUN, target, ...args], {
    cwd: HERE,
    env: childEnv,
    encoding: 'utf8',
    timeout: 30_000,
  });
  return {
    code: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    requests: readJsonLines(ws.fetchLog),
    gitCalls: readJsonLines(ws.gitLog),
  };
}

function stagingEnv(ws, overrides = {}) {
  return {
    PATH: `${ws.binDir}:${process.env.PATH}`,
    HOME: process.env.HOME,
    VERIFY_ENV: 'staging',
    VERIFY_BASE_URL: STAGING_APP,
    NEXT_PUBLIC_SUPABASE_URL: STAGING_SUPABASE,
    STAGING_BYPASS_SECRET: SECRET,
    FAKE_EXPECTED_SECRET: SECRET,
    FAKE_FETCH_LOG: ws.fetchLog,
    FAKE_GIT_LOG: ws.gitLog,
    FAKE_GIT_SHA: MAIN_SHA,
    ...overrides,
  };
}

const occurrences = (text, pattern) => text.match(pattern)?.length ?? 0;

describe('偽の staging（fake-netlify.mjs）の前提', () => {
  /** プリロードを効かせた子プロセスで fetch を 1 回呼び，ステータスを返す */
  function fetchStatus(headers) {
    const script =
      `const res = await fetch(${JSON.stringify(`${STAGING_APP}/api/health`)}, ` +
      `{ headers: ${JSON.stringify(headers)} }); console.log(res.status);`;
    const result = spawnSync(
      process.execPath,
      ['--import', PRELOAD, '--input-type=module', '-e', script],
      { cwd: HERE, env: { FAKE_EXPECTED_SECRET: SECRET }, encoding: 'utf8', timeout: 30_000 },
    );
    return Number(result.stdout.trim());
  }

  test('正しい x-staging-bypass なら 200，誤り・無しなら 401 を返す', () => {
    expect(fetchStatus({ 'x-staging-bypass': SECRET })).toBe(200);
    expect(fetchStatus({ 'x-staging-bypass': WRONG_SECRET })).toBe(401);
    expect(fetchStatus({})).toBe(401);
    // 旧 Vercel のヘッダーでは通れない
    expect(fetchStatus({ 'x-vercel-protection-bypass': SECRET })).toBe(401);
  }, 45_000);
});

describe('run.mjs: staging の保護を通り抜けるヘッダ', () => {
  test('staging では全リクエストに x-staging-bypass を付ける', () => {
    const ws = createWorkspace();

    const { code, requests } = runRunner(ws, stagingEnv(ws));

    expect(requests.length).toBeGreaterThan(0);
    for (const req of requests) {
      expect(req.headers['x-staging-bypass']).toBe(SECRET);
      expect(req.headers).not.toHaveProperty('x-vercel-protection-bypass');
      expect(req.headers).not.toHaveProperty('x-vercel-set-bypass-cookie');
    }
    expect(code).toBe(0);
  }, 45_000);

  test('旧 VERCEL_AUTOMATION_BYPASS_SECRET だけでは通り抜けのヘッダを付けない', () => {
    const ws = createWorkspace();

    const { code, requests, stderr } = runRunner(
      ws,
      stagingEnv(ws, { STAGING_BYPASS_SECRET: undefined, VERCEL_AUTOMATION_BYPASS_SECRET: SECRET }),
    );

    expect(requests.length).toBeGreaterThan(0);
    for (const req of requests) {
      expect(req.headers).not.toHaveProperty('x-staging-bypass');
      expect(req.headers).not.toHaveProperty('x-vercel-protection-bypass');
    }
    expect(stderr).toContain('/api/health が 401');
    expect(code).toBe(2);
  }, 45_000);

  test('シークレット未設定（local）では bypass ヘッダを一切付けない', () => {
    const ws = createWorkspace();

    const { code, requests } = runRunner(ws, {
      PATH: `${ws.binDir}:${process.env.PATH}`,
      HOME: process.env.HOME,
      VERIFY_ENV: 'local',
      VERIFY_BASE_URL: 'http://localhost:3000',
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
      FAKE_FETCH_LOG: ws.fetchLog,
    });

    expect(requests.length).toBeGreaterThan(0);
    for (const req of requests) {
      expect(req.headers).not.toHaveProperty('x-staging-bypass');
      expect(req.headers).not.toHaveProperty('x-vercel-protection-bypass');
    }
    expect(code).toBe(0);
  }, 45_000);
});

describe('run.mjs: 接続先ガード', () => {
  test('staging で本番（karuta-matcher.netlify.app）を指定すると接続せずに終了コード 2', () => {
    const ws = createWorkspace();

    const { code, stderr, stdout, requests } = runRunner(
      ws,
      stagingEnv(ws, { VERIFY_BASE_URL: PROD_APP }),
    );

    expect(stderr).toContain('本番環境への接続は禁止');
    expect(requests).toHaveLength(0);
    expect(stdout).not.toContain('dummy scenario finished');
    expect(code).toBe(2);
  }, 45_000);

  test('移行前の本番（karuta-matcher.vercel.app）も接続せずに終了コード 2', () => {
    const ws = createWorkspace();

    const { code, stderr, requests } = runRunner(
      ws,
      stagingEnv(ws, { VERIFY_BASE_URL: 'https://karuta-matcher.vercel.app' }),
    );

    expect(stderr).toContain('本番環境への接続は禁止');
    expect(requests).toHaveLength(0);
    expect(code).toBe(2);
  }, 45_000);

  test('下書きデプロイの URL は staging でも許可外で終了コード 2', () => {
    const ws = createWorkspace();

    const { code, stderr, requests } = runRunner(
      ws,
      stagingEnv(ws, { VERIFY_BASE_URL: 'https://abc123def456--karuta-matcher.netlify.app' }),
    );

    expect(stderr).toContain('VERIFY_ENV=staging で許可されていない接続先');
    expect(requests).toHaveLength(0);
    expect(code).toBe(2);
  }, 45_000);

  test('local で staging（Netlify）の URL を指定すると終了コード 2', () => {
    const ws = createWorkspace();

    const { code, stderr, requests } = runRunner(ws, {
      PATH: `${ws.binDir}:${process.env.PATH}`,
      HOME: process.env.HOME,
      VERIFY_ENV: 'local',
      VERIFY_BASE_URL: STAGING_APP,
      NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
      FAKE_FETCH_LOG: ws.fetchLog,
    });

    expect(stderr).toContain('VERIFY_ENV=local で許可されていない接続先');
    expect(requests).toHaveLength(0);
    expect(code).toBe(2);
  }, 45_000);
});

describe('run.mjs: staging の前提チェック（/api/health）', () => {
  test('シークレットが誤っていると 401 を理由に失敗し，シナリオは実行されない', () => {
    const ws = createWorkspace();

    const { code, stderr, stdout } = runRunner(
      ws,
      stagingEnv(ws, { STAGING_BYPASS_SECRET: WRONG_SECRET }),
    );

    expect(stderr).toContain('⚠ /api/health が 401 を返しました');
    expect(stderr).toContain(`対象 URL に接続できません: ${STAGING_APP}`);
    expect(stderr).toContain('STAGING_BYPASS_SECRET');
    expect(stderr).not.toContain('VERCEL_AUTOMATION_BYPASS_SECRET');
    expect(stdout).not.toContain('dummy scenario finished');
    expect(code).toBe(2);
  }, 45_000);

  test('シークレット未設定でも 401 を理由に失敗し，STAGING_BYPASS_SECRET を案内する', () => {
    const ws = createWorkspace();

    const { code, stderr, requests } = runRunner(
      ws,
      stagingEnv(ws, { STAGING_BYPASS_SECRET: undefined }),
    );

    for (const req of requests) {
      expect(req.headers).not.toHaveProperty('x-staging-bypass');
    }
    expect(stderr).toContain('⚠ /api/health が 401 を返しました');
    expect(stderr).toContain('STAGING_BYPASS_SECRET');
    expect(code).toBe(2);
  }, 45_000);

  test('/api/health が 503 ならステータス付きで失敗する', () => {
    const ws = createWorkspace();

    const { code, stderr, stdout } = runRunner(ws, stagingEnv(ws, { FAKE_HEALTH_SEQUENCE: '503' }));

    expect(stderr).toContain('⚠ /api/health が 503 を返しました');
    expect(stderr).toContain('対象 URL に接続できません');
    expect(stdout).not.toContain('dummy scenario finished');
    expect(code).toBe(2);
  }, 45_000);

  test('接続自体に失敗した場合は cause まで理由に出す', () => {
    const ws = createWorkspace();

    const { code, stderr } = runRunner(ws, stagingEnv(ws, { FAKE_HEALTH_SEQUENCE: 'neterr' }));

    expect(stderr).toContain('⚠ /api/health を取得できません: fetch failed（getaddrinfo ENOTFOUND');
    expect(code).toBe(2);
  }, 45_000);

  test('/api/health が JSON を返せば前提チェックを通過してシナリオを実行する', () => {
    const ws = createWorkspace();

    const { code, stderr, stdout } = runRunner(
      ws,
      stagingEnv(ws, { FAKE_HEALTH_SEQUENCE: `json:${MAIN_SHA}` }),
    );

    expect(stderr).not.toContain('対象 URL に接続できません');
    expect(stderr).not.toContain('⚠');
    expect(stdout).toContain('dummy scenario finished');
    expect(stderr).toContain('PASS');
    expect(code).toBe(0);
  }, 45_000);
});

describe('run.mjs: staging のデプロイ反映待ち', () => {
  test('反映済みなら待たずに確認できる（現在の staging のコミットを表示する）', () => {
    const ws = createWorkspace();

    const { code, stderr } = runRunner(
      ws,
      stagingEnv(ws, { FAKE_HEALTH_SEQUENCE: `json:${MAIN_SHA}` }),
      [],
    );

    expect(stderr).toContain(
      `staging への反映を待ちます: origin/main=${MAIN_SHA.slice(0, 7)}` +
        `（現在の staging=${MAIN_SHA.slice(0, 7)}）`,
    );
    expect(stderr).toContain('staging への反映を確認しました');
    expect(code).toBe(0);
  }, 45_000);

  test('マイグレーションの有無はデプロイ済みコミットとの差分で判定する', () => {
    const ws = createWorkspace();

    const { code, stderr, gitCalls } = runRunner(
      ws,
      stagingEnv(ws, {
        // 1 回目（比較元の取得）は旧コミット，2 回目以降は反映後のコミット
        FAKE_HEALTH_SEQUENCE: `json:${DEPLOYED_SHA},json:${MAIN_SHA}`,
        FAKE_GIT_DIFF: 'supabase/migrations/20260101000000_add_table.sql',
      }),
      [],
    );

    const firstDiff = gitCalls.find(([command]) => command === 'diff');
    expect(firstDiff).toEqual(['diff', '--name-only', `${DEPLOYED_SHA}..${MAIN_SHA}`]);
    expect(stderr).toContain(`現在の staging=${DEPLOYED_SHA.slice(0, 7)}`);
    expect(stderr).toContain('マイグレーション適用の完了も待つ');
    expect(stderr).toContain('staging への反映を確認しました');
    expect(code).toBe(0);
  }, 45_000);

  test('同じ理由の警告はポーリング中も 1 回しか出さない', () => {
    const ws = createWorkspace();

    const { code, stderr, requests } = runRunner(
      ws,
      stagingEnv(ws, {
        // 2 回失敗してから反映される（待ち時間はプリロードで短縮する）
        FAKE_HEALTH_SEQUENCE: `401,401,json:${MAIN_SHA}`,
        FAKE_FAST_TIMERS: '1',
      }),
      [],
    );

    const healthCalls = requests.filter((r) => r.url.endsWith('/api/health')).length;
    expect(healthCalls).toBeGreaterThanOrEqual(3);
    expect(occurrences(stderr, /⚠ \/api\/health が 401 を返しました/g)).toBe(1);
    expect(stderr).toContain('staging への反映を確認しました');
    expect(code).toBe(0);
  }, 45_000);
});

describe('run.mjs: --dry-run', () => {
  test('接続せずに設定だけを出して正常終了する', () => {
    const ws = createWorkspace();

    const { code, stderr, requests } = runRunner(ws, stagingEnv(ws), ['--dry-run']);

    expect(requests).toHaveLength(0);
    expect(stderr).toContain('"protectionBypass": true');
    expect(stderr).toContain(`"baseUrl": "${STAGING_APP}"`);
    expect(code).toBe(0);
  }, 45_000);

  test('シークレット未設定なら protectionBypass は false', () => {
    const ws = createWorkspace();

    const { code, stderr } = runRunner(ws, stagingEnv(ws, { STAGING_BYPASS_SECRET: undefined }), [
      '--dry-run',
    ]);

    expect(stderr).toContain('"protectionBypass": false');
    expect(code).toBe(0);
  }, 45_000);
});

describe('run.mjs: --shard（Issue #330）', () => {
  const SMOKE_DIR = path.join(HERE, 'smoke');
  const smokeScenarios = readdirSync(SMOKE_DIR)
    .filter((file) => file.endsWith('.mjs'))
    .sort()
    .map((file) => `scripts/browser-verify/smoke/${file}`);

  /** --dry-run が出す設定（JSON）の scenarios */
  const scenariosOf = (stderr) => JSON.parse(stderr.slice(stderr.indexOf('{'))).scenarios;

  /** シナリオを count 件置いたディレクトリ */
  function createSuite(ws, count) {
    const suite = path.join(ws.dir, 'suite');
    mkdirSync(suite);
    for (let i = 1; i <= count; i++) {
      copyFileSync(path.join(FIXTURES, 'pass-scenario.mjs'), path.join(suite, `s${i}.mjs`));
    }
    return suite;
  }

  test('スモークの全シナリオが，2 台のどちらか 1 台だけに入る', () => {
    const ws = createWorkspace();

    const selected = [1, 2].map((index) => {
      const { code, stderr, requests } = runRunner(
        ws,
        stagingEnv(ws),
        ['--all', '--dry-run', `--shard=${index}/2`],
        SMOKE_DIR,
      );
      expect(code).toBe(0);
      expect(requests).toHaveLength(0);
      return scenariosOf(stderr);
    });

    expect(smokeScenarios.length).toBeGreaterThanOrEqual(6);
    for (const scenarios of selected) expect(scenarios.length).toBeGreaterThan(0);
    // 重複があれば件数が増え，漏れがあれば減る
    expect(selected.flat().sort()).toEqual(smokeScenarios);
  }, 45_000);

  test('--shard が無ければ，これまでどおり全シナリオを名前順に実行する', () => {
    const ws = createWorkspace();

    const { code, stderr } = runRunner(ws, stagingEnv(ws), ['--all', '--dry-run'], SMOKE_DIR);

    expect(code).toBe(0);
    expect(scenariosOf(stderr)).toEqual(smokeScenarios);
    expect(stderr).not.toContain('--shard');
  }, 45_000);

  test('dry run でないときも，受け持ちのシナリオだけを実行する', () => {
    const ws = createWorkspace();
    const suite = createSuite(ws, 3);

    const ran = [1, 2].map((index) => {
      const { code, stderr } = runRunner(
        ws,
        stagingEnv(ws),
        ['--all', '--no-wait-deploy', `--shard=${index}/2`],
        suite,
      );
      expect(code).toBe(0);
      return [...stderr.matchAll(/^PASS \S*\/(s\d)\.mjs:/gm)].map((match) => match[1]);
    });

    expect(ran).toEqual([['s1'], ['s2', 's3']]);
  }, 60_000);

  test('当たるシナリオが 0 件なら，成功扱いにせず終了コード 2', () => {
    const ws = createWorkspace();

    const { code, stderr, requests } = runRunner(
      ws,
      stagingEnv(ws),
      ['--all', '--no-wait-deploy', '--shard=2/2'],
      createSuite(ws, 1),
    );

    expect(stderr).toContain('--shard=2/2 に当たるシナリオがありません');
    expect(requests).toHaveLength(0);
    expect(code).toBe(2);
  }, 45_000);

  test.each([
    ['台数を超える番号', ['--shard=3/2']],
    ['0 台目', ['--shard=0/2']],
    ['値なし', ['--shard']],
    ['空白区切り', ['--shard', '1/2']],
    ['2 回の指定', ['--shard=1/2', '--shard=2/2']],
  ])(
    '不正な指定（%s）は，全シナリオを流さず終了コード 2',
    (_label, shardArgs) => {
      const ws = createWorkspace();

      const { code, stderr, stdout, requests } = runRunner(
        ws,
        stagingEnv(ws),
        ['--all', '--no-wait-deploy', ...shardArgs],
        createSuite(ws, 2),
      );

      expect(stderr).toContain('--shard');
      expect(stdout).not.toContain('dummy scenario finished');
      expect(requests).toHaveLength(0);
      expect(code).toBe(2);
    },
    45_000,
  );

  test('ファイル 1 つの指定とは併用できず，終了コード 2', () => {
    const ws = createWorkspace();

    const { code, stderr, stdout } = runRunner(ws, stagingEnv(ws), [
      '--no-wait-deploy',
      '--shard=1/2',
    ]);

    expect(stderr).toContain('--shard はディレクトリを指定したときだけ使えます');
    expect(stdout).not.toContain('dummy scenario finished');
    expect(code).toBe(2);
  }, 45_000);
});

describe('run.mjs: 実行ごとの会の用意と後始末（Issue #333・#334）', () => {
  // スタブ（verify-run-stub.mjs）の newRunId・ensureRunOrg が返す値
  const RUN_ID = '260101000000-abcdef';
  const ORG_ID = 'stub-org-id';
  const children = [];
  const runs = [];

  afterEach(() => {
    // 途中で失敗したテストのランナーと偽の dev サーバーを残さない（止めるのは自分が起動したものだけ）
    for (const child of children.splice(0)) {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
    for (const pid of runs.splice(0).flatMap(devServerPids)) {
      if (isAlive(pid)) process.kill(pid, 'SIGKILL');
    }
  });

  /** シナリオを 2 件置いた作業ディレクトリと，その実行に渡す環境変数 */
  function createRun(overrides = {}) {
    const ws = createWorkspace();
    const suite = path.join(ws.dir, 'suite');
    mkdirSync(suite);
    for (const name of ['s1.mjs', 's2.mjs']) {
      copyFileSync(path.join(FIXTURES, 'run-scenario.mjs'), path.join(suite, name));
    }
    const runLog = path.join(ws.dir, 'run.log');
    const env = stagingEnv(ws, { FAKE_RUN_LOG: runLog, ...overrides });
    const readEvents = () => readJsonLines(runLog);
    const run = { ws, suite, env, readEvents, eventNames: () => readEvents().map((e) => e.event) };
    runs.push(run);
    return run;
  }

  const runSuite = ({ ws, env, suite }) => runRunner(ws, env, ['--all', '--no-wait-deploy'], suite);

  /** ランナーを起動し，指定の出来事が記録される（関数を渡したときは真を返す）まで待つ */
  async function startUntil({ suite, env, eventNames }, event, args = ['--no-wait-deploy']) {
    const isReached = typeof event === 'function' ? event : () => eventNames().includes(event);
    const child = spawn(process.execPath, ['--import', PRELOAD, RUN, suite, '--all', ...args], {
      cwd: HERE,
      env,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    children.push(child);
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
    const closed = new Promise((resolve) => {
      child.on('close', (code, signal) => resolve({ code, signal, stderr }));
    });
    const deadline = Date.now() + 15_000;
    while (!isReached()) {
      if (Date.now() > deadline) throw new Error(`${event} が始まりません: ${stderr}`);
      await sleep(20);
    }
    return { child, closed };
  }

  /** 動いているか（親が先に終わり，回収されずに残ったゾンビは終わったものとみなす） */
  function isAlive(pid) {
    const { stdout } = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' });
    return stdout.trim() !== '' && !stdout.trim().startsWith('Z');
  }

  /** 偽の dev サーバー（fake-npm.mjs）とその子の pid */
  function devServerPids({ readEvents }) {
    return readEvents()
      .filter((e) => e.event === 'dev-server')
      .flatMap((e) => [e.pid, e.childPid]);
  }

  test('全シナリオに同じ実行 ID と会を渡し，すべて終わってからその ID で後始末する', () => {
    const run = createRun();

    const { code } = runSuite(run);

    expect(code).toBe(0);
    const scenario = { event: 'scenario', pid: expect.any(Number), runId: RUN_ID, orgId: ORG_ID };
    expect(run.readEvents()).toEqual([
      { event: 'ensure', runId: RUN_ID },
      { event: 'ensure-done', runId: RUN_ID },
      scenario,
      scenario,
      { event: 'cleanup', runId: RUN_ID },
      { event: 'cleanup-done', runId: RUN_ID },
    ]);
  }, 45_000);

  test.each([
    ['判定に失敗', 'fail'],
    ['途中で異常終了', 'crash'],
  ])(
    'シナリオが%sしても，その ID で後始末して終了コード 1',
    (_label, mode) => {
      const run = createRun({ FAKE_SCENARIO: mode });

      const { code } = runSuite(run);

      expect(code).toBe(1);
      expect(run.readEvents().at(-1)).toEqual({ event: 'cleanup-done', runId: RUN_ID });
    },
    45_000,
  );

  test('シナリオが成功しても，後始末に失敗したら消し方を案内して終了コード 1', () => {
    const run = createRun({ FAKE_CLEANUP: 'fail' });

    const { code, stderr } = runSuite(run);

    expect(code).toBe(1);
    expect(stderr).toContain('fake cleanup failure');
    expect(stderr).toContain(`node scripts/browser-verify/cleanup.mjs ${RUN_ID}`);
  }, 45_000);

  test.each([
    ['後始末は成功', undefined],
    ['後始末も失敗', 'fail'],
  ])(
    '会の用意に失敗したら，シナリオを実行せず後始末を試みて終了コード 2（%s）',
    (_label, cleanup) => {
      const run = createRun({ FAKE_ENSURE: 'fail', FAKE_CLEANUP: cleanup });

      const { code, stderr } = runSuite(run);

      expect(code).toBe(2);
      expect(stderr).toContain('fake ensure failure');
      expect(run.eventNames()).not.toContain('scenario');
      expect(run.readEvents()).toContainEqual({ event: 'cleanup', runId: RUN_ID });
    },
    45_000,
  );

  test.each([
    ['SIGINT', 130],
    ['SIGTERM', 143],
    ['SIGHUP', 129],
  ])(
    '%s で中断すると，シナリオを止めて後始末をし，残りを実行せず終了コード %i',
    async (signal, exitCode) => {
      const run = createRun({ FAKE_SCENARIO: 'hang' });
      const { child, closed } = await startUntil(run, 'scenario');

      child.kill(signal);
      const { code } = await closed;

      expect(code).toBe(exitCode);
      expect(run.eventNames()).toEqual([
        'ensure',
        'ensure-done',
        'scenario',
        'cleanup',
        'cleanup-done',
      ]);
      expect(run.readEvents().at(-1).runId).toBe(RUN_ID);
      expect(isAlive(run.readEvents()[2].pid)).toBe(false);
    },
    45_000,
  );

  test('SIGTERM を無視するシナリオも，止めてから後始末をする', async () => {
    const run = createRun({ FAKE_SCENARIO: 'stubborn', FAKE_FAST_TIMERS: '1' });
    const { child, closed } = await startUntil(run, 'scenario');

    child.kill('SIGINT');
    const { code } = await closed;

    expect(code).toBe(130);
    expect(isAlive(run.readEvents()[2].pid)).toBe(false);
    expect(run.eventNames()).toEqual([
      'ensure',
      'ensure-done',
      'scenario',
      'cleanup',
      'cleanup-done',
    ]);
  }, 45_000);

  test('シナリオの停止を待つ間に 2 回目の Ctrl-C であきらめても，シナリオを残さない', async () => {
    const run = createRun({ FAKE_SCENARIO: 'stubborn' });
    const { child, closed } = await startUntil(run, 'scenario');

    child.kill('SIGINT');
    await sleep(1200);
    child.kill('SIGINT');
    const { code } = await closed;

    expect(code).toBe(130);
    await expect.poll(() => isAlive(run.readEvents()[2].pid), { timeout: 3000 }).toBe(false);
    expect(run.eventNames()).not.toContain('scenario-expired');
  }, 45_000);

  test('会の用意の途中で中断しても，用意した会を後始末し，シナリオは実行しない', async () => {
    const run = createRun({ FAKE_ENSURE: 'slow' });
    const { child, closed } = await startUntil(run, 'ensure');

    child.kill('SIGINT');
    const { code } = await closed;

    expect(code).toBe(130);
    expect(run.eventNames()).toEqual(['ensure', 'ensure-done', 'cleanup', 'cleanup-done']);
  }, 45_000);

  test('後始末の途中で中断されても，後始末を最後まで終える（続けて届いた分も無視する）', async () => {
    const run = createRun({ FAKE_CLEANUP: 'slow' });
    const { child, closed } = await startUntil(run, 'cleanup');

    child.kill('SIGINT');
    await sleep(50);
    child.kill('SIGINT');
    const { code } = await closed;

    expect(code).toBe(130);
    expect(run.eventNames().at(-1)).toBe('cleanup-done');
  }, 45_000);

  test('後始末の途中で間をおいてもう一度 Ctrl-C すると，消し方を案内してあきらめる', async () => {
    const run = createRun({ FAKE_CLEANUP: 'hang' });
    const { child, closed } = await startUntil(run, 'cleanup');

    child.kill('SIGINT');
    await sleep(1200);
    child.kill('SIGINT');
    const { code, stderr } = await closed;

    expect(code).toBe(130);
    expect(run.eventNames()).not.toContain('cleanup-done');
    expect(stderr).toContain(`node scripts/browser-verify/cleanup.mjs ${RUN_ID}`);
  }, 45_000);

  describe('準備中の中断と dev サーバーの停止（Issue #343）', () => {
    const servers = [];

    afterEach(() => {
      for (const server of servers.splice(0)) {
        server.closeAllConnections();
        server.close();
      }
    });

    /** 127.0.0.1 の空いているポートで，何にでも 200 を返すサーバーを立てて URL を返す */
    async function listen() {
      const server = createServer((_req, res) => res.end('ok'));
      servers.push(server);
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      return `http://127.0.0.1:${server.address().port}`;
    }

    /** 偽のローカル Supabase だけが動いていて，アプリの URL は空いている状態の実行 */
    async function createLocalRun(overrides) {
      const supabaseUrl = await listen();
      const appUrl = await listen();
      await new Promise((resolve) => servers.pop().close(resolve));
      return createRun({
        VERIFY_ENV: 'local',
        VERIFY_BASE_URL: appUrl,
        NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
        STAGING_BYPASS_SECRET: undefined,
        FAKE_FETCH: 'off',
        ...overrides,
      });
    }

    /** 偽の dev サーバーが子プロセスごと止まったことを確かめる */
    async function expectDevServerStopped(run) {
      const pids = devServerPids(run);
      expect(pids).toHaveLength(2);
      await expect.poll(() => pids.filter(isAlive), { timeout: 5000 }).toEqual([]);
    }

    const SIGNALS = [
      ['SIGINT', 130],
      ['SIGTERM', 143],
      ['SIGHUP', 129],
    ];

    test.each(SIGNALS)(
      'dev サーバーの起動待ちに %s を受けると，それを止め，会に触れず終了コード %i',
      async (signal, exitCode) => {
        const run = await createLocalRun();
        const { child, closed } = await startUntil(run, 'dev-server');

        child.kill(signal);
        const { code } = await closed;

        expect(code).toBe(exitCode);
        await expectDevServerStopped(run);
        expect(run.eventNames()).toEqual(['dev-server']);
      },
      45_000,
    );

    // 止めるものが無いので，シグナルの既定の動きで終わる（シェルからは 128 + シグナル番号の終了コードに見える）
    test.each(['SIGINT', 'SIGTERM', 'SIGHUP'])(
      'staging の反映待ちに %s を受けると，会に触れずそのシグナルですぐに終わる',
      async (signal) => {
        const run = createRun({ FAKE_HEALTH_SEQUENCE: `json:${DEPLOYED_SHA}` });
        // 2 回目の確認の後は，次の確認まで 15 秒待つ
        const isWaiting = () => readJsonLines(run.ws.fetchLog).length >= 2;
        const { child, closed } = await startUntil(run, isWaiting, []);

        const signaledAt = Date.now();
        child.kill(signal);
        const result = await closed;

        expect(result.signal).toBe(signal);
        expect(Date.now() - signaledAt).toBeLessThan(5000);
        expect(run.eventNames()).toEqual([]);
      },
      45_000,
    );

    test('staging の反映待ちで git fetch が終わらないときも，中断するとすぐに終わる', async () => {
      const run = createRun({ FAKE_GIT_HANG: '1' });
      const { child, closed } = await startUntil(run, 'git-fetch', []);

      const signaledAt = Date.now();
      child.kill('SIGINT');
      const { signal } = await closed;

      expect(signal).toBe('SIGINT');
      expect(Date.now() - signaledAt).toBeLessThan(3000);
      expect(run.eventNames()).toEqual(['git-fetch']);
    }, 45_000);

    test('既に動いていたサーバーは，準備中に中断しても止めない', async () => {
      // /login に応答しない間（動いているかの確認の途中）に中断する
      const run = await createLocalRun({ FAKE_DEV_SERVER: 'stuck' });
      children.push(
        spawn(process.execPath, [path.join(FIXTURES, 'fake-npm.mjs')], {
          env: run.env,
          stdio: 'ignore',
        }),
      );
      await expect.poll(run.eventNames, { timeout: 15_000 }).toEqual(['dev-server']);
      const { child, closed } = await startUntil(run, 'login');

      child.kill('SIGINT');
      const { code } = await closed;

      expect(code).toBe(130);
      expect(run.eventNames()).toEqual(['dev-server', 'login']);
      await sleep(300);
      expect(devServerPids(run).map(isAlive)).toEqual([true, true]);
    }, 45_000);

    test.each([
      ['会の用意', 'ensure', { FAKE_ENSURE: 'hang' }],
      ['後始末', 'cleanup', { FAKE_CLEANUP: 'hang' }],
    ])(
      '%sの途中に 2 回目の Ctrl-C であきらめても，起動した dev サーバーを残さない',
      async (_label, event, overrides) => {
        const run = await createLocalRun({ FAKE_DEV_SERVER: 'up', ...overrides });
        const { child, closed } = await startUntil(run, event);

        child.kill('SIGINT');
        await sleep(1200);
        child.kill('SIGINT');
        const { code, stderr } = await closed;

        expect(code).toBe(130);
        expect(stderr).toContain(`node scripts/browser-verify/cleanup.mjs ${RUN_ID}`);
        await expectDevServerStopped(run);
        expect(run.eventNames()).not.toContain(`${event}-done`);
      },
      45_000,
    );
  });
});

describe('run.mjs: シークレットの値を出力しない', () => {
  test.each([
    ['正常終了', {}, ['--no-wait-deploy']],
    ['--dry-run', {}, ['--dry-run']],
    ['デプロイ待ち', { FAKE_HEALTH_SEQUENCE: `json:${MAIN_SHA}` }, []],
    ['シークレット誤り', { STAGING_BYPASS_SECRET: WRONG_SECRET }, ['--no-wait-deploy']],
    ['接続失敗', { FAKE_HEALTH_SEQUENCE: 'neterr' }, ['--no-wait-deploy']],
    ['本番の指定', { VERIFY_BASE_URL: PROD_APP }, ['--no-wait-deploy']],
  ])(
    '%s のとき stdout・stderr にシークレットが含まれない',
    (_label, overrides, args) => {
      const ws = createWorkspace();

      const { stdout, stderr } = runRunner(ws, stagingEnv(ws, overrides), args);
      const secret = overrides.STAGING_BYPASS_SECRET ?? SECRET;

      expect(stdout).not.toContain(secret);
      expect(stderr).not.toContain(secret);
    },
    45_000,
  );
});
