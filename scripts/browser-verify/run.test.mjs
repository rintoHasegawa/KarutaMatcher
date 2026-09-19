import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { afterEach, describe, expect, test } from 'vitest';

// ランナー（run.mjs）の staging 接続まわりの挙動を検証する．
// run.mjs はトップレベルスクリプトなので子プロセスとして起動し，
// プリロード（__fixtures__/fake-vercel.mjs）で fetch・session.mjs・.env 読み込みを差し替える．
// PATH に偽の git / gh を置くため，実ネットワーク・実 staging・実 Supabase には一切接続しない．

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUN = path.join(HERE, 'run.mjs');
const FIXTURES = path.join(HERE, '__fixtures__');
const PRELOAD = pathToFileURL(path.join(FIXTURES, 'fake-vercel.mjs')).href;

const STAGING_APP = 'https://karuta-matcher-git-main-rintohasegawas-projects.vercel.app';
const STAGING_SUPABASE = 'https://iyqxjjopmjjnbgpsuiby.supabase.co';
const SECRET = 'test-bypass-secret';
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
  for (const name of ['git', 'gh']) {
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
 */
function runRunner(ws, env, args = ['--no-wait-deploy']) {
  const childEnv = Object.fromEntries(
    Object.entries(env).filter(([, value]) => value !== undefined),
  );
  const result = spawnSync(process.execPath, ['--import', PRELOAD, RUN, ws.scenario, ...args], {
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
    VERCEL_AUTOMATION_BYPASS_SECRET: SECRET,
    FAKE_EXPECTED_SECRET: SECRET,
    FAKE_FETCH_LOG: ws.fetchLog,
    FAKE_GIT_LOG: ws.gitLog,
    FAKE_GIT_SHA: MAIN_SHA,
    ...overrides,
  };
}

const occurrences = (text, pattern) => text.match(pattern)?.length ?? 0;

describe('run.mjs: Deployment Protection のヘッダ', () => {
  test('staging では x-vercel-protection-bypass だけを付ける（cookie 発行ヘッダは付けない）', () => {
    const ws = createWorkspace();

    const { code, requests } = runRunner(ws, stagingEnv(ws));

    expect(requests.length).toBeGreaterThan(0);
    for (const req of requests) {
      expect(req.headers['x-vercel-protection-bypass']).toBe(SECRET);
      // cookie を保持しない素の fetch に付けると 307 ループになるため付けてはいけない
      expect(req.headers).not.toHaveProperty('x-vercel-set-bypass-cookie');
    }
    expect(code).toBe(0);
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
      expect(req.headers).not.toHaveProperty('x-vercel-protection-bypass');
      expect(req.headers).not.toHaveProperty('x-vercel-set-bypass-cookie');
    }
    expect(code).toBe(0);
  }, 45_000);
});

describe('run.mjs: staging の前提チェック（/api/health）', () => {
  test('SSO ログイン画面（HTML 200）なら理由付きで失敗し，シナリオは実行されない', () => {
    const ws = createWorkspace();

    // シークレットが違うと Vercel はログイン画面を HTTP 200 で返す
    const { code, stderr, stdout } = runRunner(
      ws,
      stagingEnv(ws, { VERCEL_AUTOMATION_BYPASS_SECRET: 'wrong-secret' }),
    );

    expect(stderr).toContain('⚠ /api/health を取得できません');
    expect(stderr).toContain(`対象 URL に接続できません: ${STAGING_APP}`);
    expect(stderr).toContain('VERCEL_AUTOMATION_BYPASS_SECRET');
    expect(stdout).not.toContain('dummy scenario finished');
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
        FAKE_HEALTH_SEQUENCE: `html,html,json:${MAIN_SHA}`,
        FAKE_FAST_TIMERS: '1',
      }),
      [],
    );

    const healthCalls = requests.filter((r) => r.url.endsWith('/api/health')).length;
    expect(healthCalls).toBeGreaterThanOrEqual(3);
    expect(occurrences(stderr, /⚠ \/api\/health を取得できません/g)).toBe(1);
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
});
