// @vitest-environment node
// pre-push フックのテスト: フックの配置・入り口と本体と，今いるブランチの更新を含まない push．
// 共通の準備（一時リポジトリ・偽のコマンド）は helpers.mjs
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { beforeEach, describe, expect, test } from 'vitest';

import {
  baseEnv,
  BODY_REL,
  dockerExecCalled,
  dumpCalled,
  expectSeedUntouched,
  git,
  gitOk,
  head,
  INITIAL_SEED,
  NEW_SEED_NORMAL,
  push,
  pushArgs,
  remote,
  remoteHead,
  repo,
  SCRIPTS_DIR,
  SEED_COMMIT_MSG,
  seedAtHead,
  seedIn,
  setupHooks,
  registerTempRepo,
  work,
  writeExec,
} from './helpers.mjs';

registerTempRepo();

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
    copyFileSync(path.join(SCRIPTS_DIR, 'setup-hooks.sh'), path.join(outside, 'scripts', 'setup-hooks.sh'));
    const r = spawnSync('bash', ['scripts/setup-hooks.sh'], {
      cwd: outside,
      env: { ...baseEnv, GIT_CEILING_DIRECTORIES: work },
      encoding: 'utf8',
    });
    expect(r.status).toBe(0);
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
    expect(content).not.toBe(readFileSync(path.join(SCRIPTS_DIR, 'hooks', 'pre-push'), 'utf8'));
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
    const legacy = readFileSync(path.join(SCRIPTS_DIR, 'hooks', 'pre-push'), 'utf8').replace(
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
      cwd: path.join(SCRIPTS_DIR, '..'),
      env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))),
      encoding: 'utf8',
    });
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/^100755 [0-9a-f]+ 0\tscripts\/hooks\/pre-push\n$/);
  });

  test('本体は bash の shebang で始まる', () => {
    expect(readFileSync(path.join(SCRIPTS_DIR, 'hooks', 'pre-push'), 'utf8').startsWith('#!/bin/bash\n')).toBe(true);
  });
});
