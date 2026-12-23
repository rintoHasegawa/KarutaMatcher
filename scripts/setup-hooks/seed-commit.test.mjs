// @vitest-environment node
// pre-push フックのテスト: seed.sql の書き出し・判定・コミットと，マイグレーションの版の確認．
// 共通の準備（一時リポジトリ・偽のコマンド）は helpers.mjs
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { beforeEach, describe, expect, test } from 'vitest';

import {
  addMigrations,
  claudeCalled,
  dumpCalled,
  git,
  gitOk,
  head,
  INITIAL_SEED,
  NEW_SEED_NORMAL,
  NEW_SEED_VERIFY,
  push,
  pushArgs,
  remoteHead,
  repo,
  SCRIPTS_DIR,
  SEED_COMMIT_MSG,
  seedAtHead,
  seedDirty,
  seedIn,
  setupHooks,
  registerTempRepo,
  work,
} from './helpers.mjs';

registerTempRepo();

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

describe('pre-push: マイグレーションの版の確認（Issue #234）', { timeout: 30000 }, () => {
  // 一時リポジトリに本物の scripts/check-migrations.mjs をコピーし，bare リモートに main を送って
  // 手元の origin/main（refs/remotes/origin/main）を作る．DB は起動していない扱いにして seed の処理は飛ばす
  const noDb = { FAKE_DOCKER_NAMES: 'other', FAKE_CLAUDE_MODE: 'ok' };
  const PROBLEM = 'マイグレーションの版に問題があります';

  beforeEach(() => {
    expect(setupHooks().status).toBe(0);
    copyFileSync(path.join(SCRIPTS_DIR, 'check-migrations.mjs'), path.join(repo, 'scripts', 'check-migrations.mjs'));
    gitOk(repo, ['add', 'scripts/check-migrations.mjs']);
    gitOk(repo, ['commit', '-q', '-m', 'add check-migrations']);
    addMigrations(['20260101000000_a.sql', '20260201000000_b.sql']);
    gitOk(repo, ['push', '-q', '--no-verify', 'origin', 'main']);
    expect(git(repo, ['rev-parse', '--verify', '-q', 'refs/remotes/origin/main']).status).toBe(0);
    gitOk(repo, ['switch', '-q', '-c', 'feature/x']);
  });

  const pushBranch = (extraEnv = noDb, branch = 'feature/x') => push(repo, extraEnv, branch);

  test('origin/main と版が重なる: [pre-push] 付きで警告し，push は続ける（終了コード 0）', () => {
    addMigrations(['20260201000000_mine.sql']);
    const sha = head();
    const r = pushBranch();

    expect(r.status).toBe(0);
    expect(remoteHead('feature/x')).toBe(sha);
    expect(r.output).toContain(`[pre-push] 警告: push するコミット（${sha.slice(0, 12)}）の${PROBLEM}`);
    expect(r.output).toMatch(/\[pre-push\] .*20260201000000_mine\.sql/);
    expect(r.output).toMatch(/\[pre-push\] .*git mv supabase\/migrations\/20260201000000_mine\.sql/);
    expect(r.output).toContain('origin/main');
    expect(r.output).toContain('npm run db:sync');
  });

  test('確認スクリプトの出力の行はすべて [pre-push] で始まる', () => {
    addMigrations(['20260201000000_mine.sql']);
    const r = pushBranch();
    const lines = r.output.split('\n').filter((l) => l.trim() !== '');
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) expect(l.startsWith('[pre-push]')).toBe(true);
  });

  test('origin/main の最新より古い版を足している（逆転）: 警告し，push は続ける', () => {
    // main に新しい版が入った後で，ブランチが古い版を足す
    gitOk(repo, ['switch', '-q', 'main']);
    addMigrations(['20260301000000_main.sql']);
    gitOk(repo, ['push', '-q', '--no-verify', 'origin', 'main']);
    gitOk(repo, ['switch', '-q', 'feature/x']);
    addMigrations(['20260215000000_mine.sql']);
    const sha = head();

    const r = pushBranch();

    expect(r.status).toBe(0);
    expect(remoteHead('feature/x')).toBe(sha);
    expect(r.output).toContain(PROBLEM);
    expect(r.output).toContain('20260301000000');
    expect(r.output).toMatch(/git mv supabase\/migrations\/20260215000000_mine\.sql/);
  });

  test('問題が無ければ何も出さない（問題なしの 1 行の報告も出さない）', () => {
    addMigrations(['20260301000000_new.sql']);
    const r = pushBranch();
    expect(r.status).toBe(0);
    expect(r.output).not.toContain(PROBLEM);
    expect(r.output).not.toContain('check-migrations');
    expect(r.output).not.toContain('版の重なりはありません');
  });

  test('seed の処理より前に確認する', () => {
    addMigrations(['20260201000000_mine.sql']);
    const r = pushBranch();
    const warn = r.output.indexOf(PROBLEM);
    const seed = r.output.indexOf('Supabase DB が起動していないため seed.sql の更新をスキップします');
    expect(warn).toBeGreaterThanOrEqual(0);
    expect(seed).toBeGreaterThan(warn);
  });

  test('タグの push は確かめない', () => {
    addMigrations(['20260201000000_mine.sql']);
    gitOk(repo, ['tag', 'v9.9.9']);
    const r = pushArgs(['v9.9.9'], repo, noDb);
    expect(r.status).toBe(0);
    expect(r.output).not.toContain(PROBLEM);
  });

  test('ブランチの削除の push は確かめない', () => {
    addMigrations(['20260201000000_mine.sql']);
    gitOk(repo, ['push', '-q', '--no-verify', 'origin', 'HEAD:refs/heads/x']);
    const r = pushArgs(['--delete', 'x'], repo, noDb);
    expect(r.status).toBe(0);
    expect(remoteHead('x')).toBeNull();
    expect(r.output).not.toContain(PROBLEM);
  });

  test('今いるブランチ以外のブランチの push も確かめる', () => {
    gitOk(repo, ['branch', 'other']);
    gitOk(repo, ['switch', '-q', 'other']);
    addMigrations(['20260201000000_other.sql']);
    const otherSha = head();
    gitOk(repo, ['switch', '-q', 'feature/x']);

    const r = pushArgs(['other'], repo, noDb);

    expect(r.status).toBe(0);
    expect(remoteHead('other')).toBe(otherSha);
    expect(r.output).toContain(`（${otherSha.slice(0, 12)}）の${PROBLEM}`);
    expect(r.output).toContain('20260201000000_other.sql');
  });

  test('複数のブランチの push: 問題のあるコミットだけを警告する', () => {
    gitOk(repo, ['branch', 'bad']);
    gitOk(repo, ['switch', '-q', 'bad']);
    addMigrations(['20260201000000_bad.sql']);
    const badSha = head();
    gitOk(repo, ['switch', '-q', 'feature/x']);
    addMigrations(['20260301000000_ok.sql']);
    const okSha = head();

    const r = pushArgs(['feature/x', 'bad'], repo, noDb);

    expect(r.status).toBe(0);
    expect(remoteHead('bad')).toBe(badSha);
    expect(r.output).toContain(`（${badSha.slice(0, 12)}）`);
    expect(r.output).not.toContain(`（${okSha.slice(0, 12)}）`);
  });

  test('HEAD:refs/heads/<名前> の push（detached HEAD を含む）も確かめる', () => {
    addMigrations(['20260201000000_mine.sql']);
    gitOk(repo, ['switch', '-q', '--detach']);
    const r = push(repo, noDb, 'y');
    expect(r.status).toBe(0);
    expect(r.output).toContain(PROBLEM);
  });

  test('origin/main が無い: 重なりだけを確かめる（逆転は確かめず，push は続ける）', () => {
    gitOk(repo, ['update-ref', '-d', 'refs/remotes/origin/main']);
    // origin/main と比べれば逆転だが，比べる相手が無いので問題にしない
    addMigrations(['20250101000000_old.sql']);
    const r1 = pushBranch();
    expect(r1.status).toBe(0);
    expect(r1.output).not.toContain(PROBLEM);

    // ブランチの中の重なりは見つける
    addMigrations(['20250101000000_dup.sql']);
    const r2 = pushBranch();
    expect(r2.status).toBe(0);
    expect(r2.output).toContain(PROBLEM);
    expect(r2.output).toContain('20250101000000_dup.sql');
  });

  test('確認スクリプトが無いコミットでは確認を飛ばす（push は続ける）', () => {
    addMigrations(['20260201000000_mine.sql'], { commit: false });
    rmSync(path.join(repo, 'scripts', 'check-migrations.mjs'));
    gitOk(repo, ['add', '-A']);
    gitOk(repo, ['commit', '-q', '-m', 'remove check']);
    const r = pushBranch();
    expect(r.status).toBe(0);
    expect(remoteHead('feature/x')).toBe(head());
    expect(r.output).not.toContain(PROBLEM);
  });

  test('node が無いときは確認を飛ばし，その旨を出して push は続ける', () => {
    addMigrations(['20260201000000_mine.sql']);
    // node を含まない PATH（偽の docker・supabase と git だけを足す）
    const gitOnly = path.join(work, 'gitonly');
    mkdirSync(gitOnly);
    const gitPath = spawnSync('bash', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
    symlinkSync(gitPath, path.join(gitOnly, 'git'));
    const pathNoNode = `${path.join(work, 'bin')}:${path.join(work, 'sbbin')}:${gitOnly}:/usr/bin:/bin`;
    expect(spawnSync('bash', ['-c', 'command -v node'], { env: { PATH: pathNoNode } }).status).not.toBe(0);

    const r = pushBranch({ ...noDb, PATH: pathNoNode });
    expect(r.status).toBe(0);
    expect(remoteHead('feature/x')).toBe(head());
    expect(r.output).toContain('[pre-push] node が見つからないため');
    expect(r.output).not.toContain(PROBLEM);
  });

  test('確認できない（--head が読めない等．終了コード 2）ときも警告して push は続ける', () => {
    // 壊れたスクリプトに差し替える（終了コード 2 を返す）
    writeFileSync(
      path.join(repo, 'scripts', 'check-migrations.mjs'),
      "console.error('cannot read'); process.exit(2);\n",
    );
    gitOk(repo, ['add', '-A']);
    gitOk(repo, ['commit', '-q', '-m', 'broken check']);
    const r = pushBranch();
    expect(r.status).toBe(0);
    expect(r.output).toContain('[pre-push] 警告: マイグレーションの版を確認できませんでした');
  });
});
