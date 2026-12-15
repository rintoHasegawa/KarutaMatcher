// @vitest-environment node
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

// scripts/setup-hooks.sh と，それが生成する pre-push フック（Issue #180）を検証する．
// 一時ディレクトリに Git リポジトリと bare リモートを作り，そこでフックを配置して push する
// （実リポジトリの .git/hooks には配置しない）．
// - docker: 偽物（ps でコンテナ名を返すだけ）．本物の docker / DB には触れない
// - scripts/dump-seed.sh: 一時リポジトリでは差し替え（FAKE_NEW_SEED の内容を seed.sql に書くだけ）
// - scripts/check-seed-diff.mjs: 本物をコピーし，claude は SEED_CHECK_CLAUDE_BIN で偽物を使う

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONTAINER = 'supabase_db_KarutaMatcher';

const FAKE_DOCKER = `#!/bin/bash
if [ "$1" = ps ]; then printf '%s\\n' "\${FAKE_DOCKER_NAMES:-}"; fi
`;

// 呼ばれたことを FAKE_DUMP_LOG に記録し，FAKE_NEW_SEED を seed.sql に書く
const STUB_DUMP = `#!/bin/bash
set -euo pipefail
echo called >> "$FAKE_DUMP_LOG"
if [ -n "\${FAKE_DUMP_FAIL:-}" ]; then exit 1; fi
cat "$FAKE_NEW_SEED" > supabase/seed.sql
`;

const FAKE_CLAUDE = `#!/usr/bin/env node
const fs = require('node:fs');
let input = '';
process.stdin.on('data', (c) => (input += c));
process.stdin.on('end', () => {
  fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, 'called\\n');
  const mode = process.env.FAKE_CLAUDE_MODE || 'ok';
  const out = (o) => process.stdout.write(JSON.stringify(o));
  if (mode === 'ok') out({ is_error: false, structured_output: { verdict: 'OK', reasons: ['通常の更新'] } });
  else if (mode === 'ng') out({ is_error: false, structured_output: { verdict: 'NG', reasons: ['公開できない行がある'] } });
  else if (mode === 'garbage') process.stdout.write('???');
  else if (mode === 'fail') process.exit(1);
  else if (mode === 'sleep') setTimeout(() => {}, 20000);
});
`;

const INITIAL_SEED = [
  '-- seed',
  "INSERT INTO public.players VALUES ('p1', 'o1', '葵');",
  '',
].join('\n');
const NEW_SEED_NORMAL = INITIAL_SEED + "INSERT INTO public.players VALUES ('p2', 'o1', '山田太郎');\n";
const NEW_SEED_VERIFY = INITIAL_SEED + "INSERT INTO public.players VALUES ('p3', 'o1', 'verify-a');\n";
const SEED_COMMIT_MSG = '[update] seed.sql を最新のDBデータで更新';

let work;
let repo;
let remote;
let baseEnv;

/** 実行環境の Git 設定・GIT_* 変数の影響を受けないようにした環境変数 */
function cleanEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('GIT_')) env[k] = v;
  return {
    ...env,
    GIT_CONFIG_GLOBAL: path.join(work, 'gitconfig'),
    GIT_CONFIG_NOSYSTEM: '1',
    ...extra,
  };
}

function git(cwd, args, extraEnv = {}) {
  const r = spawnSync('git', args, {
    cwd,
    env: { ...baseEnv, ...extraEnv },
    encoding: 'utf8',
    timeout: 60000,
  });
  return r;
}

function gitOk(cwd, args) {
  const r = git(cwd, args);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout.trim();
}

function writeExec(file, content) {
  writeFileSync(file, content);
  chmodSync(file, 0o755);
}

beforeEach(() => {
  work = mkdtempSync(path.join(os.tmpdir(), 'setup-hooks-'));
  writeFileSync(
    path.join(work, 'gitconfig'),
    '[user]\n\tname = Test\n\temail = test@example.invalid\n[commit]\n\tgpgsign = false\n[init]\n\tdefaultBranch = main\n',
  );
  const bin = path.join(work, 'bin');
  mkdirSync(bin);
  writeExec(path.join(bin, 'docker'), FAKE_DOCKER);
  writeExec(path.join(work, 'fake-claude'), FAKE_CLAUDE);
  writeFileSync(path.join(work, 'new-seed.sql'), NEW_SEED_NORMAL);

  baseEnv = cleanEnv({
    PATH: `${bin}:${process.env.PATH}`,
    FAKE_DOCKER_NAMES: `other\n${CONTAINER}`,
    FAKE_DUMP_LOG: path.join(work, 'dump.log'),
    FAKE_NEW_SEED: path.join(work, 'new-seed.sql'),
    FAKE_CLAUDE_LOG: path.join(work, 'claude.log'),
    SEED_CHECK_CLAUDE_BIN: path.join(work, 'fake-claude'),
    SEED_CHECK_TIMEOUT_MS: '5000',
  });

  remote = path.join(work, 'remote.git');
  gitOk(work, ['init', '-q', '--bare', remote]);

  repo = path.join(work, 'repo');
  mkdirSync(path.join(repo, 'scripts'), { recursive: true });
  mkdirSync(path.join(repo, 'supabase'));
  gitOk(repo, ['init', '-q', '-b', 'main']);
  copyFileSync(path.join(HERE, 'setup-hooks.sh'), path.join(repo, 'scripts', 'setup-hooks.sh'));
  copyFileSync(
    path.join(HERE, 'check-seed-diff.mjs'),
    path.join(repo, 'scripts', 'check-seed-diff.mjs'),
  );
  writeExec(path.join(repo, 'scripts', 'dump-seed.sh'), STUB_DUMP);
  writeFileSync(path.join(repo, 'supabase', 'seed.sql'), INITIAL_SEED);
  writeFileSync(path.join(repo, 'README.md'), 'readme\n');
  gitOk(repo, ['add', '.']);
  gitOk(repo, ['commit', '-q', '-m', 'init']);
  gitOk(repo, ['remote', 'add', 'origin', remote]);
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

function setupHooks(cwd = repo) {
  return spawnSync('bash', ['scripts/setup-hooks.sh'], {
    cwd,
    env: baseEnv,
    encoding: 'utf8',
    timeout: 30000,
  });
}

function push(cwd = repo, extraEnv = {}, branch = 'main') {
  const r = git(cwd, ['push', '-q', 'origin', `HEAD:refs/heads/${branch}`], extraEnv);
  return { ...r, output: r.stdout + r.stderr };
}

const head = (cwd = repo) => gitOk(cwd, ['rev-parse', 'HEAD']);
const remoteHead = (branch = 'main') => {
  const r = git(remote, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`]);
  return r.status === 0 ? r.stdout.trim() : null;
};
const seedIn = (dir = repo) => readFileSync(path.join(dir, 'supabase', 'seed.sql'), 'utf8');
const seedAtHead = (cwd = repo) => gitOk(cwd, ['show', 'HEAD:supabase/seed.sql']) + '\n';
const dumpCalled = () => existsSync(path.join(work, 'dump.log'));
const claudeCalled = () => existsSync(path.join(work, 'claude.log'));
const seedDirty = (cwd = repo) => git(cwd, ['diff', '--quiet', 'HEAD', '--', 'supabase/seed.sql']).status !== 0;

describe('setup-hooks.sh: フックの配置', { timeout: 30000 }, () => {
  test('リポジトリの hooks に実行可能な pre-push を配置する', () => {
    const r = setupHooks();
    expect(r.status).toBe(0);
    const hook = path.join(repo, '.git', 'hooks', 'pre-push');
    expect(existsSync(hook)).toBe(true);
    expect(statSync(hook).mode & 0o111).not.toBe(0);
  });

  test('再実行すると既存の pre-push を置き換える', () => {
    const hook = path.join(repo, '.git', 'hooks', 'pre-push');
    mkdirSync(path.dirname(hook), { recursive: true });
    writeExec(hook, '#!/bin/bash\necho OLD-HOOK\nexit 0\n');

    expect(setupHooks().status).toBe(0);
    const first = readFileSync(hook, 'utf8');
    expect(first).not.toContain('OLD-HOOK');

    expect(setupHooks().status).toBe(0);
    expect(readFileSync(hook, 'utf8')).toBe(first);
  });

  test('ワークツリーから実行しても共通の hooks ディレクトリに配置する', () => {
    const wt = path.join(work, 'wt');
    gitOk(repo, ['worktree', 'add', '-q', '-b', 'feature/x', wt]);

    const r = setupHooks(wt);
    expect(r.status).toBe(0);
    expect(existsSync(path.join(repo, '.git', 'hooks', 'pre-push'))).toBe(true);
    expect(existsSync(path.join(repo, '.git', 'worktrees', 'wt', 'hooks', 'pre-push'))).toBe(false);
  });

  test('Git リポジトリの外では何もせず正常終了する', () => {
    const outside = path.join(work, 'not-a-repo');
    mkdirSync(path.join(outside, 'scripts'), { recursive: true });
    copyFileSync(path.join(HERE, 'setup-hooks.sh'), path.join(outside, 'scripts', 'setup-hooks.sh'));
    const r = spawnSync('bash', ['scripts/setup-hooks.sh'], {
      cwd: outside,
      env: { ...baseEnv, GIT_CEILING_DIRECTORIES: work },
      encoding: 'utf8',
    });
    expect(r.status).toBe(0);
  });
});

describe('pre-push: 判定 OK', { timeout: 30000 }, () => {
  beforeEach(() => {
    expect(setupHooks().status).toBe(0);
  });

  test('seed.sql をコミットして push を続ける', () => {
    const before = head();
    const r = push(repo, { FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(remoteHead()).not.toBeNull();
    expect(head()).not.toBe(before);
    expect(gitOk(repo, ['log', '-1', '--format=%s'])).toBe(SEED_COMMIT_MSG);
    expect(seedAtHead()).toBe(NEW_SEED_NORMAL);
    expect(seedDirty()).toBe(false);
  });

  test('自動コミットには seed.sql だけが入る（ステージ済み・未ステージの他の変更を巻き込まない）', () => {
    writeFileSync(path.join(repo, 'README.md'), 'staged change\n');
    gitOk(repo, ['add', 'README.md']);
    writeFileSync(path.join(repo, 'other.txt'), 'untracked\n');

    const r = push(repo, { FAKE_CLAUDE_MODE: 'ok' });
    expect(r.status).toBe(0);
    expect(gitOk(repo, ['show', '--name-only', '--format=', 'HEAD'])).toBe('supabase/seed.sql');
    // ステージ済みの変更はそのまま残る
    expect(gitOk(repo, ['diff', '--cached', '--name-only'])).toBe('README.md');
  });

  test('書き出し結果に差分が無ければコミットせず，claude も呼ばない', () => {
    writeFileSync(path.join(work, 'new-seed.sql'), INITIAL_SEED);
    const before = head();
    const r = push(repo, { FAKE_CLAUDE_MODE: 'ok' });
    expect(r.status).toBe(0);
    expect(head()).toBe(before);
    expect(claudeCalled()).toBe(false);
  });
});

describe('pre-push: 判定 NG', { timeout: 30000 }, () => {
  beforeEach(() => {
    expect(setupHooks().status).toBe(0);
  });

  test('claude の NG: seed.sql を HEAD に戻し，理由を表示して push を中止する', () => {
    const before = head();
    const r = push(repo, { FAKE_CLAUDE_MODE: 'ng' });

    expect(r.status).not.toBe(0);
    expect(remoteHead()).toBeNull();
    expect(head()).toBe(before);
    expect(seedIn()).toBe(INITIAL_SEED);
    expect(seedDirty()).toBe(false);
    expect(r.output).toContain('公開できない行がある');
  });

  test('verify- を含む書き出し: claude を呼ばずに NG で push を中止する', () => {
    writeFileSync(path.join(work, 'new-seed.sql'), NEW_SEED_VERIFY);
    const before = head();
    const r = push(repo, { FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).not.toBe(0);
    expect(remoteHead()).toBeNull();
    expect(head()).toBe(before);
    expect(seedIn()).toBe(INITIAL_SEED);
    expect(claudeCalled()).toBe(false);
  });
});

describe('pre-push: 判定不能はコミットせず push は通す', { timeout: 30000 }, () => {
  beforeEach(() => {
    expect(setupHooks().status).toBe(0);
  });

  test.each([
    ['claude が未インストール', { SEED_CHECK_CLAUDE_BIN: '/nonexistent/claude' }],
    ['claude が異常終了', { FAKE_CLAUDE_MODE: 'fail' }],
    ['解釈不能な応答', { FAKE_CLAUDE_MODE: 'garbage' }],
    ['タイムアウト', { FAKE_CLAUDE_MODE: 'sleep', SEED_CHECK_TIMEOUT_MS: '500' }],
  ])('%s', (_label, extraEnv) => {
    const before = head();
    const r = push(repo, extraEnv);

    expect(r.status).toBe(0);
    expect(remoteHead()).toBe(before);
    expect(head()).toBe(before);
    expect(seedIn()).toBe(INITIAL_SEED);
    expect(seedDirty()).toBe(false);
    expect(r.output).toContain('警告');
  });
});

describe('pre-push: スキップ', { timeout: 30000 }, () => {
  beforeEach(() => {
    expect(setupHooks().status).toBe(0);
  });

  test('seed.sql に未コミットの手編集があれば書き出さず，編集を残して push を通す', () => {
    const edited = INITIAL_SEED + '-- 手で編集中\n';
    writeFileSync(path.join(repo, 'supabase', 'seed.sql'), edited);
    const before = head();
    const r = push(repo, { FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(head()).toBe(before);
    expect(seedIn()).toBe(edited);
    expect(dumpCalled()).toBe(false);
    expect(claudeCalled()).toBe(false);
  });

  test('seed.sql の手編集がステージ済みでもスキップし，編集を残す', () => {
    const edited = INITIAL_SEED + '-- 手で編集中（ステージ済み）\n';
    writeFileSync(path.join(repo, 'supabase', 'seed.sql'), edited);
    gitOk(repo, ['add', 'supabase/seed.sql']);
    const before = head();
    const r = push(repo, { FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(head()).toBe(before);
    expect(seedIn()).toBe(edited);
    expect(dumpCalled()).toBe(false);
  });

  test('DB コンテナが無ければスキップして push を通す', () => {
    const before = head();
    const r = push(repo, { FAKE_DOCKER_NAMES: 'other', FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(remoteHead()).toBe(before);
    expect(head()).toBe(before);
    expect(dumpCalled()).toBe(false);
  });

  test('書き出しに失敗したら seed.sql を戻して push を通す', () => {
    const before = head();
    const r = push(repo, { FAKE_DUMP_FAIL: '1', FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(head()).toBe(before);
    expect(seedIn()).toBe(INITIAL_SEED);
    expect(claudeCalled()).toBe(false);
  });
});

describe('pre-push: ワークツリーからの push', { timeout: 30000 }, () => {
  test('そのワークツリーの seed.sql を書き出し・コミットし，元の作業ディレクトリは変えない', () => {
    const wt = path.join(work, 'wt');
    gitOk(repo, ['worktree', 'add', '-q', '-b', 'feature/x', wt]);
    expect(setupHooks(wt).status).toBe(0);
    const mainHead = head(repo);
    const wtBefore = head(wt);

    const r = push(wt, { FAKE_CLAUDE_MODE: 'ok' }, 'feature/x');

    expect(r.status).toBe(0);
    expect(head(wt)).not.toBe(wtBefore);
    expect(seedAtHead(wt)).toBe(NEW_SEED_NORMAL);
    expect(gitOk(wt, ['branch', '--show-current'])).toBe('feature/x');
    // 元の作業ディレクトリ（main）は変わらない
    expect(head(repo)).toBe(mainHead);
    expect(seedIn(repo)).toBe(INITIAL_SEED);
    expect(seedDirty(repo)).toBe(false);
  });

  test('NG のときはそのワークツリーの seed.sql を HEAD に戻す', () => {
    const wt = path.join(work, 'wt');
    gitOk(repo, ['worktree', 'add', '-q', '-b', 'feature/x', wt]);
    expect(setupHooks(wt).status).toBe(0);

    const r = push(wt, { FAKE_CLAUDE_MODE: 'ng' }, 'feature/x');

    expect(r.status).not.toBe(0);
    expect(seedIn(wt)).toBe(INITIAL_SEED);
    expect(seedDirty(wt)).toBe(false);
    expect(remoteHead('feature/x')).toBeNull();
  });
});
