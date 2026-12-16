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

// scripts/setup-hooks.sh が置く pre-push の入り口と，フックの本体 scripts/hooks/pre-push
// （Issue #180・#200・#206）を検証する．
// 一時ディレクトリに Git リポジトリと bare リモートを作り，本体をコミットした上で入り口を配置して push する
// （実リポジトリの .git/hooks には配置しない）．
// - docker: 偽物（ps でコンテナ名を返し，exec で schema_migrations の一覧を返す）．本物の docker / DB には触れない
// - scripts/dump-seed.sh: 一時リポジトリでは差し替え（FAKE_NEW_SEED の内容を seed.sql に書くだけ）
// - scripts/check-seed-diff.mjs: 本物をコピーし，claude は SEED_CHECK_CLAUDE_BIN で偽物を使う

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BODY_REL = path.join('scripts', 'hooks', 'pre-push');
const CONTAINER = 'supabase_db_KarutaMatcher';

// - ps: FAKE_DOCKER_NAMES を出す
// - exec: 引数を FAKE_DOCKER_EXEC_LOG に記録し，FAKE_MIGRATIONS（schema_migrations の version 一覧．
//   1 行 1 version）を出す．FAKE_DOCKER_EXEC_FAIL があれば何も出さず非 0 で終わる
const FAKE_DOCKER = `#!/bin/bash
if [ "$1" = ps ]; then printf '%s\\n' "\${FAKE_DOCKER_NAMES:-}"; fi
if [ "$1" = exec ]; then
  if [ -n "\${FAKE_DOCKER_EXEC_LOG:-}" ]; then printf '%s\\n' "$*" >> "$FAKE_DOCKER_EXEC_LOG"; fi
  if [ -n "\${FAKE_DOCKER_EXEC_FAIL:-}" ]; then echo 'psql: error' >&2; exit 2; fi
  if [ -n "\${FAKE_MIGRATIONS:-}" ]; then printf '%s\\n' "$FAKE_MIGRATIONS"; fi
fi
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
    FAKE_DOCKER_EXEC_LOG: path.join(work, 'docker-exec.log'),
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
  // フックの本体（git で管理するファイル）もコミットしておく
  mkdirSync(path.join(repo, 'scripts', 'hooks'));
  writeExec(path.join(repo, BODY_REL), readFileSync(path.join(HERE, 'hooks', 'pre-push'), 'utf8'));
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
const dockerExecCalled = () => existsSync(path.join(work, 'docker-exec.log'));

/** 任意の引数で git push する（フックは通す） */
function pushArgs(args, cwd = repo, extraEnv = {}) {
  const r = git(cwd, ['push', '-q', 'origin', ...args], extraEnv);
  return { ...r, output: r.stdout + r.stderr };
}

/** supabase/migrations/ にファイルを置く（commit が真ならコミットまでする） */
function addMigrations(names, { commit = true, cwd = repo } = {}) {
  mkdirSync(path.join(cwd, 'supabase', 'migrations'), { recursive: true });
  for (const name of names) {
    writeFileSync(path.join(cwd, 'supabase', 'migrations', name), `-- ${name}\n`);
  }
  if (commit) {
    gitOk(cwd, ['add', 'supabase/migrations']);
    gitOk(cwd, ['commit', '-q', '-m', 'add migrations']);
  }
}

/** seed のコミットが作られず，seed.sql も書き出されていないことを確かめる */
function expectSeedUntouched(before, cwd = repo) {
  expect(head(cwd)).toBe(before);
  expect(gitOk(cwd, ['log', '-1', '--format=%s'])).not.toBe(SEED_COMMIT_MSG);
  expect(seedIn(cwd)).toBe(INITIAL_SEED);
  expect(seedDirty(cwd)).toBe(false);
  expect(dumpCalled()).toBe(false);
  expect(claudeCalled()).toBe(false);
}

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

describe('pre-push: 今いるブランチの更新を含まない push は何もしない（Issue #200）', { timeout: 30000 }, () => {
  beforeEach(() => {
    expect(setupHooks().status).toBe(0);
  });

  test('ブランチの削除だけの push: seed のコミットを作らず，削除は成功する', () => {
    gitOk(repo, ['push', '-q', '--no-verify', 'origin', 'HEAD:refs/heads/x']);
    expect(remoteHead('x')).not.toBeNull();
    const before = head();

    const r = pushArgs(['--delete', 'x'], repo, { FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(remoteHead('x')).toBeNull();
    expectSeedUntouched(before);
    expect(dockerExecCalled()).toBe(false);
    expect(r.output).toContain('push の対象に今いるブランチ（main）の更新が含まれないため');
  });

  test('別ブランチの push: 今いるブランチにも push したブランチにも seed のコミットを作らない', () => {
    gitOk(repo, ['branch', 'other']);
    const before = head();
    const otherBefore = gitOk(repo, ['rev-parse', 'other']);

    const r = pushArgs(['other'], repo, { FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(remoteHead('other')).toBe(otherBefore);
    expect(gitOk(repo, ['rev-parse', 'other'])).toBe(otherBefore);
    expectSeedUntouched(before);
    expect(dockerExecCalled()).toBe(false);
    expect(r.output).toContain('seed.sql の更新をスキップします');
  });

  test('ワークツリーから別のワークツリーのブランチ（main）を push しても，どちらにもコミットを作らない', () => {
    const wt = path.join(work, 'wt');
    gitOk(repo, ['worktree', 'add', '-q', '-b', 'feature/x', wt]);
    const mainBefore = head(repo);
    const wtBefore = head(wt);

    const r = pushArgs(['main'], wt, { FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(remoteHead('main')).toBe(mainBefore);
    expect(head(repo)).toBe(mainBefore);
    expectSeedUntouched(wtBefore, wt);
    expect(seedIn(repo)).toBe(INITIAL_SEED);
  });

  test('タグだけの push: seed のコミットを作らない', () => {
    gitOk(repo, ['tag', 'v1.0.0']);
    const before = head();

    const r = pushArgs(['v1.0.0'], repo, { FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(git(remote, ['rev-parse', '--verify', '-q', 'refs/tags/v1.0.0']).status).toBe(0);
    expectSeedUntouched(before);
  });

  test('HEAD が detached: HEAD を push しても seed のコミットを作らない', () => {
    gitOk(repo, ['switch', '-q', '--detach']);
    const before = head();

    const r = push(repo, { FAKE_CLAUDE_MODE: 'ok' }, 'y');

    expect(r.status).toBe(0);
    expect(remoteHead('y')).toBe(before);
    expectSeedUntouched(before);
    expect(dockerExecCalled()).toBe(false);
    expect(r.output).toContain('HEAD がブランチを指していないため seed.sql の更新をスキップします');
  });

  test('送るものが無い push（リモートが最新）: seed のコミットを作らない', () => {
    gitOk(repo, ['push', '-q', '--no-verify', 'origin', 'HEAD:refs/heads/main']);
    const before = head();

    const r = push(repo, { FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expectSeedUntouched(before);
    expect(dockerExecCalled()).toBe(false);
  });

  test('標準入力が空（ref 行が 0 行）でフックを直接呼んでも何もせず 0 で終わる', () => {
    const before = head();
    const r = spawnSync(path.join(repo, '.git', 'hooks', 'pre-push'), ['origin', remote], {
      cwd: repo,
      env: { ...baseEnv, FAKE_CLAUDE_MODE: 'ok' },
      input: '',
      encoding: 'utf8',
      timeout: 30000,
    });

    expect(r.status).toBe(0);
    expectSeedUntouched(before);
  });

  test('local sha が 0（削除）の行は，local ref が今いるブランチでも数えない（フックを直接呼ぶ）', () => {
    const before = head();
    const zero = '0'.repeat(40);
    const r = spawnSync(path.join(repo, '.git', 'hooks', 'pre-push'), ['origin', remote], {
      cwd: repo,
      env: { ...baseEnv, FAKE_CLAUDE_MODE: 'ok' },
      input: `refs/heads/main ${zero} refs/heads/main ${before}\nHEAD ${zero} refs/heads/y ${before}\n`,
      encoding: 'utf8',
      timeout: 30000,
    });

    expect(r.status).toBe(0);
    expectSeedUntouched(before);
    expect(r.stdout + r.stderr).toContain('push の対象に今いるブランチ（main）の更新が含まれないため');
  });

  test('今いるブランチを含む複数 ref の push: 従来どおり seed.sql をコミットする', () => {
    gitOk(repo, ['branch', 'other']);
    const before = head();
    const otherBefore = gitOk(repo, ['rev-parse', 'other']);

    const r = pushArgs(['other', 'main'], repo, { FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(head()).not.toBe(before);
    expect(gitOk(repo, ['log', '-1', '--format=%s'])).toBe(SEED_COMMIT_MSG);
    expect(seedAtHead()).toBe(NEW_SEED_NORMAL);
    // seed のコミットは今いるブランチにだけ作られる
    expect(gitOk(repo, ['rev-parse', 'other'])).toBe(otherBefore);
    expect(remoteHead('other')).toBe(otherBefore);
    expect(remoteHead('main')).toBe(before);
  });

  test('今いるブランチを refs/heads/<名前> で push しても従来どおりコミットする', () => {
    const before = head();
    const r = pushArgs(['refs/heads/main:refs/heads/main'], repo, { FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(head()).not.toBe(before);
    expect(gitOk(repo, ['log', '-1', '--format=%s'])).toBe(SEED_COMMIT_MSG);
  });

  test('今いるブランチの更新と別ブランチの削除を同時に push: 従来どおりコミットする', () => {
    gitOk(repo, ['push', '-q', '--no-verify', 'origin', 'HEAD:refs/heads/x']);
    const before = head();

    const r = pushArgs(['main', ':x'], repo, { FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(remoteHead('x')).toBeNull();
    expect(head()).not.toBe(before);
    expect(gitOk(repo, ['log', '-1', '--format=%s'])).toBe(SEED_COMMIT_MSG);
  });
});

describe('pre-push: マイグレーションの照合（Issue #200）', { timeout: 30000 }, () => {
  beforeEach(() => {
    expect(setupHooks().status).toBe(0);
  });

  test('DB にだけ当たっている version がある: 警告してスキップし，seed.sql は変えない', () => {
    const before = head();
    const r = push(repo, { FAKE_MIGRATIONS: '20240101000000', FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(remoteHead()).toBe(before);
    expectSeedUntouched(before);
    expect(r.output).toContain('手元 DB のマイグレーションがこのブランチ（main）と一致しない');
    expect(r.output).toMatch(/DB にだけ当たっている: *20240101000000/);
    expect(r.output).not.toContain('DB に当たっていない:');
    expect(r.output).toContain('supabase db reset');
  });

  test('ブランチにだけ version がある: 警告してスキップし，seed.sql は変えない', () => {
    addMigrations(['20240101000000_init.sql']);
    const before = head();
    const r = push(repo, { FAKE_MIGRATIONS: '', FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(remoteHead()).toBe(before);
    expectSeedUntouched(before);
    expect(r.output).toContain('手元 DB のマイグレーションがこのブランチ（main）と一致しない');
    expect(r.output).toMatch(/DB に当たっていない: *20240101000000/);
    expect(r.output).not.toContain('DB にだけ当たっている:');
    expect(r.output).toContain('supabase db reset');
  });

  test('両方に食い違いがある: 両方の version を表示してスキップする', () => {
    addMigrations(['20240101000000_init.sql', '20240301000000_add_players.sql']);
    const before = head();
    const r = push(repo, {
      FAKE_MIGRATIONS: '20240101000000\n20240201000000',
      FAKE_CLAUDE_MODE: 'ok',
    });

    expect(r.status).toBe(0);
    expectSeedUntouched(before);
    expect(r.output).toMatch(/DB にだけ当たっている: *20240201000000/);
    expect(r.output).toMatch(/DB に当たっていない: *20240301000000/);
    // 共通の version は食い違いとして出さない
    expect(r.output).not.toMatch(/(当たっている|当たっていない):[^\n]*20240101000000/);
  });

  test('一致する（同じ version が両方にある）: 従来どおり書き出し・判定・コミットする', () => {
    addMigrations(['20240101000000_init.sql', '20240301000000_add_players_table.sql']);
    const before = head();
    const r = push(repo, {
      FAKE_MIGRATIONS: '20240101000000\n20240301000000',
      FAKE_CLAUDE_MODE: 'ok',
    });

    expect(r.status).toBe(0);
    expect(r.output).not.toContain('一致しない');
    expect(head()).not.toBe(before);
    expect(gitOk(repo, ['log', '-1', '--format=%s'])).toBe(SEED_COMMIT_MSG);
    expect(seedAtHead()).toBe(NEW_SEED_NORMAL);
    expect(dumpCalled()).toBe(true);
    expect(claudeCalled()).toBe(true);
  });

  test('照合は手元 DB の supabase_migrations.schema_migrations を DB コンテナで問い合わせる', () => {
    push(repo, { FAKE_CLAUDE_MODE: 'ok' });
    const log = readFileSync(path.join(work, 'docker-exec.log'), 'utf8');
    expect(log).toContain(CONTAINER);
    expect(log).toContain('supabase_migrations.schema_migrations');
  });

  test('一致していても NG の判定なら従来どおり push を中止する', () => {
    addMigrations(['20240101000000_init.sql']);
    const before = head();
    const r = push(repo, { FAKE_MIGRATIONS: '20240101000000', FAKE_CLAUDE_MODE: 'ng' });

    expect(r.status).not.toBe(0);
    expect(head()).toBe(before);
    expect(seedIn()).toBe(INITIAL_SEED);
  });

  test('psql が失敗: 確認できない旨を警告してスキップし，push は通す', () => {
    const before = head();
    const r = push(repo, { FAKE_DOCKER_EXEC_FAIL: '1', FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(remoteHead()).toBe(before);
    expectSeedUntouched(before);
    expect(r.output).toContain('手元 DB のマイグレーションを確認できない');
  });

  test('未コミット（未追跡）のマイグレーションは数えない: DB とコミット済みが一致していれば進む', () => {
    addMigrations(['20240101000000_init.sql']);
    addMigrations(['20240401000000_wip.sql'], { commit: false });
    const before = head();
    const r = push(repo, { FAKE_MIGRATIONS: '20240101000000', FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(head()).not.toBe(before);
    expect(gitOk(repo, ['log', '-1', '--format=%s'])).toBe(SEED_COMMIT_MSG);
    // 自動コミットに未コミットのマイグレーションは入らない
    expect(gitOk(repo, ['show', '--name-only', '--format=', 'HEAD'])).toBe('supabase/seed.sql');
  });

  test('ステージ済み（未コミット）のマイグレーションも数えない', () => {
    addMigrations(['20240101000000_init.sql']);
    addMigrations(['20240401000000_wip.sql'], { commit: false });
    gitOk(repo, ['add', 'supabase/migrations']);
    const before = head();
    const r = push(repo, { FAKE_MIGRATIONS: '20240101000000', FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(head()).not.toBe(before);
    expect(gitOk(repo, ['log', '-1', '--format=%s'])).toBe(SEED_COMMIT_MSG);
    expect(gitOk(repo, ['diff', '--cached', '--name-only'])).toBe(
      'supabase/migrations/20240401000000_wip.sql',
    );
  });

  test('未コミットのファイルが DB にだけある version に当たっていても不一致として扱う', () => {
    addMigrations(['20240101000000_init.sql']);
    addMigrations(['20240401000000_wip.sql'], { commit: false });
    const before = head();
    const r = push(repo, {
      FAKE_MIGRATIONS: '20240101000000\n20240401000000',
      FAKE_CLAUDE_MODE: 'ok',
    });

    expect(r.status).toBe(0);
    expectSeedUntouched(before);
    expect(r.output).toMatch(/DB にだけ当たっている: *20240401000000/);
  });

  test('作業ツリーで消したがコミット済みのマイグレーションは数える（HEAD を基準にする）', () => {
    addMigrations(['20240101000000_init.sql']);
    rmSync(path.join(repo, 'supabase', 'migrations', '20240101000000_init.sql'));
    const before = head();
    const r = push(repo, { FAKE_MIGRATIONS: '20240101000000', FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(head()).not.toBe(before);
    expect(gitOk(repo, ['log', '-1', '--format=%s'])).toBe(SEED_COMMIT_MSG);
  });

  test('.sql 以外のファイルは version として数えない', () => {
    addMigrations(['20240101000000_init.sql', '.gitkeep', 'README.md']);
    const before = head();
    const r = push(repo, { FAKE_MIGRATIONS: '20240101000000', FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(r.output).not.toContain('一致しない');
    expect(head()).not.toBe(before);
  });

  test('ワークツリーでは，そのワークツリーの HEAD のマイグレーションと照合する', () => {
    const wt = path.join(work, 'wt');
    gitOk(repo, ['worktree', 'add', '-q', '-b', 'feature/x', wt]);
    // feature/x にだけマイグレーションがある．DB は main 相当（空）
    addMigrations(['20240501000000_feature.sql'], { cwd: wt });
    const wtBefore = head(wt);
    const r = push(wt, { FAKE_MIGRATIONS: '', FAKE_CLAUDE_MODE: 'ok' }, 'feature/x');

    expect(r.status).toBe(0);
    expectSeedUntouched(wtBefore, wt);
    expect(r.output).toContain('このブランチ（feature/x）と一致しない');
    expect(r.output).toMatch(/DB に当たっていない: *20240501000000/);
  });

  test('DB 未起動・手編集中なら照合の前に止まる（DB に問い合わせない）', () => {
    const r1 = push(repo, { FAKE_DOCKER_NAMES: 'other', FAKE_CLAUDE_MODE: 'ok' });
    expect(r1.status).toBe(0);
    expect(dockerExecCalled()).toBe(false);

    writeFileSync(path.join(repo, 'supabase', 'seed.sql'), INITIAL_SEED + '-- 手編集\n');
    const r2 = push(repo, { FAKE_MIGRATIONS: '20240101000000', FAKE_CLAUDE_MODE: 'ok' });
    expect(r2.status).toBe(0);
    expect(dockerExecCalled()).toBe(false);
    expect(r2.output).not.toContain('一致しない');
    expect(seedIn()).toBe(INITIAL_SEED + '-- 手編集\n');
  });
});

describe('入り口と本体（Issue #206）', { timeout: 30000 }, () => {
  const entry = () => path.join(repo, '.git', 'hooks', 'pre-push');

  /** 本体の先頭（shebang の次）に目印の echo を足す（引数も表示する） */
  function markBody(cwd, mark) {
    const file = path.join(cwd, BODY_REL);
    const lines = readFileSync(file, 'utf8').split('\n');
    lines.splice(1, 0, `echo "${mark} args=$*"`);
    writeFileSync(file, lines.join('\n'));
  }

  function commitAll(cwd, msg) {
    gitOk(cwd, ['add', '-A']);
    gitOk(cwd, ['commit', '-q', '-m', msg]);
  }

  /** 入り口を直接呼ぶ（標準入力に input を渡す） */
  function runEntry(input, cwd = repo, extraEnv = {}) {
    return spawnSync(entry(), ['origin', remote], {
      cwd,
      env: { ...baseEnv, ...extraEnv },
      input,
      encoding: 'utf8',
      timeout: 30000,
    });
  }

  beforeEach(() => {
    expect(setupHooks().status).toBe(0);
  });

  test('.git/hooks/pre-push は本体を呼ぶだけの入り口で，seed の処理を自分では持たない', () => {
    const content = readFileSync(entry(), 'utf8');
    expect(content.startsWith('#!/bin/bash\n')).toBe(true);
    expect(content).toContain('scripts/hooks/pre-push');
    expect(content).toMatch(/exec bash "\$BODY" "\$@"/);
    for (const word of ['dump-seed', 'check-seed-diff', 'seed.sql', 'docker', 'schema_migrations', 'git commit']) {
      expect(content).not.toContain(word);
    }
    expect(content.trim().split('\n').length).toBeLessThan(20);
    // 本体と同じ内容を写していない
    expect(content).not.toBe(readFileSync(path.join(HERE, 'hooks', 'pre-push'), 'utf8'));
  });

  test('setup-hooks.sh を再実行せずに本体を変えてコミットすると，次の push で新しい本体が動く', () => {
    const hookBefore = readFileSync(entry(), 'utf8');
    markBody(repo, 'BODY-V2-MARKER');
    commitAll(repo, 'update hook body');

    const r = push(repo, { FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(r.output).toContain('BODY-V2-MARKER');
    // 引数（リモート名・URL）もそのまま本体に渡る
    expect(r.output).toContain(`args=origin ${remote}`);
    // 入り口は変わっていない
    expect(readFileSync(entry(), 'utf8')).toBe(hookBefore);
    // 本体の処理（seed のコミット）も従来どおり動く
    expect(gitOk(repo, ['log', '-1', '--format=%s'])).toBe(SEED_COMMIT_MSG);
  });

  test('本体を削除したコミットでは何もせず push を通す（seed.sql に触れず，コミットも作らない）', () => {
    gitOk(repo, ['rm', '-q', BODY_REL]);
    gitOk(repo, ['commit', '-q', '-m', 'remove body']);
    const before = head();

    const r = push(repo, { FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(remoteHead()).toBe(before);
    expectSeedUntouched(before);
    expect(dockerExecCalled()).toBe(false);
  });

  test('本体が無いとき，入り口は標準入力を読み捨てて 0 で終わる（送り手が SIGPIPE で落ちない）', () => {
    rmSync(path.join(repo, BODY_REL));
    const big = path.join(work, 'big-input');
    const line = `refs/heads/main ${'a'.repeat(40)} refs/heads/main ${'0'.repeat(40)}\n`;
    writeFileSync(big, line.repeat(40000)); // パイプのバッファ（64KB）より十分大きい
    const r = spawnSync(
      'bash',
      ['-c', 'cat "$1" | "$2" origin x; echo "rc=${PIPESTATUS[0]},${PIPESTATUS[1]}"', '_', big, entry()],
      { cwd: repo, env: baseEnv, encoding: 'utf8', timeout: 30000 },
    );

    expect(r.stdout).toContain('rc=0,0');
    expect(seedIn()).toBe(INITIAL_SEED);
    expect(dumpCalled()).toBe(false);
  });

  test('Git の作業ツリーの外で入り口を呼んでも，標準入力を読み捨てて 0 で終わる', () => {
    const outside = path.join(work, 'outside');
    mkdirSync(outside);
    const big = path.join(work, 'big-input');
    writeFileSync(big, 'x\n'.repeat(200000));
    const r = spawnSync(
      'bash',
      ['-c', 'cat "$1" | "$2" origin x; echo "rc=${PIPESTATUS[0]},${PIPESTATUS[1]}"', '_', big, entry()],
      { cwd: outside, env: { ...baseEnv, GIT_CEILING_DIRECTORIES: work }, encoding: 'utf8', timeout: 30000 },
    );
    expect(r.stdout).toContain('rc=0,0');
  });

  test('ワークツリーから push すると，そのワークツリーの本体が動く', () => {
    const wt = path.join(work, 'wt');
    gitOk(repo, ['worktree', 'add', '-q', '-b', 'feature/x', wt]);
    markBody(wt, 'WT-BODY-MARKER');
    commitAll(wt, 'update hook body in wt');

    const rWt = push(wt, { FAKE_CLAUDE_MODE: 'ok' }, 'feature/x');
    expect(rWt.status).toBe(0);
    expect(rWt.output).toContain('WT-BODY-MARKER');
    expect(seedAtHead(wt)).toBe(NEW_SEED_NORMAL);

    // 元の作業ディレクトリ（main）の本体は変えていないので目印は出ない
    const rMain = push(repo, { FAKE_CLAUDE_MODE: 'ok' });
    expect(rMain.status).toBe(0);
    expect(rMain.output).not.toContain('WT-BODY-MARKER');
  });

  test('ワークツリーで本体を変えても，未コミットのままでもそのワークツリーの本体が動く（作業ツリーのファイルを使う）', () => {
    const wt = path.join(work, 'wt');
    gitOk(repo, ['worktree', 'add', '-q', '-b', 'feature/x', wt]);
    markBody(wt, 'WT-UNCOMMITTED-MARKER');

    const r = push(wt, { FAKE_CLAUDE_MODE: 'ok' }, 'feature/x');
    expect(r.status).toBe(0);
    expect(r.output).toContain('WT-UNCOMMITTED-MARKER');
  });

  test('本体の実行権限を外しても動く', () => {
    chmodSync(path.join(repo, BODY_REL), 0o644);
    gitOk(repo, ['update-index', '--chmod=-x', BODY_REL]);
    gitOk(repo, ['commit', '-q', '-m', 'drop exec bit']);
    expect(statSync(path.join(repo, BODY_REL)).mode & 0o111).toBe(0);
    const before = head();

    const r = push(repo, { FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(head()).not.toBe(before);
    expect(gitOk(repo, ['log', '-1', '--format=%s'])).toBe(SEED_COMMIT_MSG);
  });

  test('入り口は標準入力を本体に渡す: 今いるブランチの行ならコミットし，別ブランチの行なら何もしない', () => {
    const before = head();
    const other = runEntry(`refs/heads/other ${before} refs/heads/other ${'0'.repeat(40)}\n`, repo, {
      FAKE_CLAUDE_MODE: 'ok',
    });
    expect(other.status).toBe(0);
    expectSeedUntouched(before);
    expect(other.stdout + other.stderr).toContain('push の対象に今いるブランチ（main）の更新が含まれないため');

    const cur = runEntry(`refs/heads/main ${before} refs/heads/main ${'0'.repeat(40)}\n`, repo, {
      FAKE_CLAUDE_MODE: 'ok',
    });
    expect(cur.status).toBe(0);
    expect(head()).not.toBe(before);
    expect(gitOk(repo, ['log', '-1', '--format=%s'])).toBe(SEED_COMMIT_MSG);
  });

  test('入り口は本体の終了コードを返す（NG なら非 0）', () => {
    const before = head();
    const r = runEntry(`refs/heads/main ${before} refs/heads/main ${'0'.repeat(40)}\n`, repo, {
      FAKE_CLAUDE_MODE: 'ng',
    });
    expect(r.status).not.toBe(0);
    expect(head()).toBe(before);
  });

  test('サブディレクトリから push しても本体が動く', () => {
    markBody(repo, 'SUBDIR-MARKER');
    commitAll(repo, 'mark');
    const before = head();
    const r = push(path.join(repo, 'scripts'), { FAKE_CLAUDE_MODE: 'ok' });
    expect(r.status).toBe(0);
    expect(r.output).toContain('SUBDIR-MARKER');
    expect(head()).not.toBe(before);
  });
});

describe('setup-hooks.sh: 旧来のフックからの置き換え（Issue #206）', { timeout: 30000 }, () => {
  test('本体の全文が写された旧来の pre-push を，再実行で入り口に置き換える', () => {
    const hook = path.join(repo, '.git', 'hooks', 'pre-push');
    mkdirSync(path.dirname(hook), { recursive: true });
    // 旧来: 本体の全文が .git/hooks/pre-push に書かれている（目印付き）
    const legacy = readFileSync(path.join(HERE, 'hooks', 'pre-push'), 'utf8').replace(
      '#!/bin/bash\n',
      '#!/bin/bash\necho LEGACY-FULL-HOOK\n',
    );
    writeExec(hook, legacy);

    expect(setupHooks().status).toBe(0);
    const content = readFileSync(hook, 'utf8');
    expect(content).not.toContain('LEGACY-FULL-HOOK');
    expect(content).not.toContain('dump-seed');
    expect(content).toContain('scripts/hooks/pre-push');
    expect(statSync(hook).mode & 0o111).not.toBe(0);

    const r = push(repo, { FAKE_CLAUDE_MODE: 'ok' });
    expect(r.status).toBe(0);
    expect(r.output).not.toContain('LEGACY-FULL-HOOK');
    expect(gitOk(repo, ['log', '-1', '--format=%s'])).toBe(SEED_COMMIT_MSG);
  });
});

describe('実リポジトリの本体（読み取りのみ）', () => {
  test('git が記録している scripts/hooks/pre-push のモードは 100755 である', () => {
    const r = spawnSync('git', ['ls-files', '-s', '--', 'scripts/hooks/pre-push'], {
      cwd: path.join(HERE, '..'),
      env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))),
      encoding: 'utf8',
    });
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/^100755 [0-9a-f]+ 0\tscripts\/hooks\/pre-push\n$/);
  });

  test('本体は bash の shebang で始まる', () => {
    expect(readFileSync(path.join(HERE, 'hooks', 'pre-push'), 'utf8').startsWith('#!/bin/bash\n')).toBe(true);
  });
});
