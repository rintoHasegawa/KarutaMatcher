// @vitest-environment node
// pre-push フックのテスト: 手元 DB のマイグレーションの照合（記録と，構造の照合の後片付け）と，食い違いの警告．
// 共通の準備（一時リポジトリ・偽のコマンド）は helpers.mjs
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { beforeEach, describe, expect, test } from 'vitest';

import {
  addMigrations,
  claudeCalled,
  CONTAINER,
  dockerExecCalled,
  dockerPsFilterCalls,
  dockerRmCalls,
  dumpCalled,
  expectSeedUntouched,
  gitOk,
  head,
  INITIAL_SEED,
  leftSchemaTmp,
  NEW_SEED_NORMAL,
  push,
  remoteHead,
  repo,
  SEED_COMMIT_MSG,
  seedAtHead,
  seedIn,
  setupHooks,
  supabaseCalled,
  supabaseWorkdir,
  registerTempRepo,
  work,
} from './helpers.mjs';

registerTempRepo();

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

  test('未追跡のマイグレーションがある: 警告して書き出さず，照合も構造の比較もしない', () => {
    addMigrations(['20240101000000_init.sql']);
    addMigrations(['20240401000000_wip.sql'], { commit: false });
    const before = head();
    const r = push(repo, { FAKE_MIGRATIONS: '20240101000000', FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expect(remoteHead()).toBe(before);
    expectSeedUntouched(before);
    expect(r.output).toContain('supabase/migrations/ に未コミットの変更があるため');
    expect(dockerExecCalled()).toBe(false);
    expect(supabaseCalled()).toBe(false);
  });

  test('ステージ済み（未コミット）のマイグレーションがある: 書き出さず，ステージは残す', () => {
    addMigrations(['20240101000000_init.sql']);
    addMigrations(['20240401000000_wip.sql'], { commit: false });
    gitOk(repo, ['add', 'supabase/migrations']);
    const before = head();
    const r = push(repo, { FAKE_MIGRATIONS: '20240101000000\n20240401000000', FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expectSeedUntouched(before);
    expect(r.output).toContain('supabase/migrations/ に未コミットの変更があるため');
    expect(gitOk(repo, ['diff', '--cached', '--name-only'])).toBe(
      'supabase/migrations/20240401000000_wip.sql',
    );
    expect(supabaseCalled()).toBe(false);
  });

  test('コミット済みのマイグレーションを作業ツリーで変更している: 書き出さない', () => {
    addMigrations(['20240101000000_init.sql']);
    writeFileSync(path.join(repo, 'supabase', 'migrations', '20240101000000_init.sql'), '-- changed\n');
    const before = head();
    const r = push(repo, { FAKE_MIGRATIONS: '20240101000000', FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expectSeedUntouched(before);
    expect(r.output).toContain('supabase/migrations/ に未コミットの変更があるため');
    expect(supabaseCalled()).toBe(false);
  });

  test('コミット済みのマイグレーションを作業ツリーで消している: 書き出さない', () => {
    addMigrations(['20240101000000_init.sql']);
    rmSync(path.join(repo, 'supabase', 'migrations', '20240101000000_init.sql'));
    const before = head();
    const r = push(repo, { FAKE_MIGRATIONS: '20240101000000', FAKE_CLAUDE_MODE: 'ok' });

    expect(r.status).toBe(0);
    expectSeedUntouched(before);
    expect(r.output).toContain('supabase/migrations/ に未コミットの変更があるため');
    expect(supabaseCalled()).toBe(false);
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
    expect(supabaseCalled()).toBe(false);
    expect(r2.output).not.toContain('一致しない');
    expect(seedIn()).toBe(INITIAL_SEED + '-- 手編集\n');
  });
});

// 構造の照合のうち「後片付け」だけ．残りは schema-check.test.mjs（所要時間を均すため，同じ名前の describe を分けている）
describe('pre-push: 構造の照合（Issue #214）', { timeout: 30000 }, () => {
  const DIFF_ONE = [
    '',
    'alter table "public"."matches" add column "team_match_id" uuid;',
    '',
  ].join('\n');

  beforeEach(() => {
    expect(setupHooks().status).toBe(0);
    addMigrations(['20240101000000_init.sql']);
  });

  const ok = { FAKE_MIGRATIONS: '20240101000000', FAKE_CLAUDE_MODE: 'ok' };

  describe('後片付け', () => {
    test.each([
      ['一致', { FAKE_SUPABASE_MODE: 'match' }],
      ['不一致', { FAKE_SUPABASE_MODE: 'diff' }],
      ['失敗', { FAKE_SUPABASE_MODE: 'fail' }],
      ['時間切れ', { FAKE_SUPABASE_MODE: 'sleep', SEED_SCHEMA_CHECK_TIMEOUT_SEC: '1' }],
    ])('%s: 一時ディレクトリを消し，この回のラベルのコンテナを docker rm -f する', (_label, env) => {
      writeFileSync(path.join(work, 'schema-diff.sql'), DIFF_ONE);
      const r = push(repo, { ...ok, ...env, FAKE_DOCKER_FILTER_IDS: 'c0ffee1\nc0ffee2' });
      expect(r.status, r.output).toBe(0);

      const wd = supabaseWorkdir();
      expect(existsSync(wd)).toBe(false);
      expect(existsSync(path.dirname(wd))).toBe(false);
      expect(leftSchemaTmp()).toEqual([]);

      const ps = dockerPsFilterCalls();
      expect(ps).toHaveLength(1);
      expect(ps[0]).toContain(`label=com.supabase.cli.workdir=${wd}`);
      expect(ps[0]).toMatch(/-a/);
      const rm = dockerRmCalls();
      expect(rm).toHaveLength(1);
      expect(rm[0].split(' ')).toEqual(['rm', '-f', 'c0ffee1', 'c0ffee2']);
    });

    test('ラベルのコンテナが見つからなければ docker rm を呼ばない', () => {
      const r = push(repo, ok);
      // 揺れたときに原因を追えるよう，失敗の表示にフックの出力を添える（Issue #250）
      expect(r.status, r.output).toBe(0);
      expect(dockerPsFilterCalls(), r.output).toHaveLength(1);
      expect(dockerRmCalls(), r.output).toEqual([]);
      expect(leftSchemaTmp(), r.output).toEqual([]);
    });

    test('比較を始める前に止まったとき（config.toml が無い）はコンテナを探さない', () => {
      gitOk(repo, ['rm', '-q', 'supabase/config.toml']);
      gitOk(repo, ['commit', '-q', '-m', 'remove config']);
      const r = push(repo, { ...ok, FAKE_DOCKER_FILTER_IDS: 'c0ffee1' });
      expect(r.status, r.output).toBe(0);
      expect(dockerPsFilterCalls()).toEqual([]);
      expect(dockerRmCalls()).toEqual([]);
      expect(leftSchemaTmp()).toEqual([]);
    });

    test('手元 DB のコンテナ（ラベルの無いもの）は消さない: rm に渡すのは --filter で見つかった ID だけ', () => {
      const r = push(repo, { ...ok, FAKE_DOCKER_FILTER_IDS: 'shadow1' });
      expect(r.status, r.output).toBe(0);
      const rm = dockerRmCalls().join('\n');
      expect(rm).not.toContain(CONTAINER);
      expect(rm).not.toContain('other');
    });
  });
});

describe('pre-push: 手元 DB の食い違いの警告に npm run db:sync を案内する（Issue #233）', { timeout: 30000 }, () => {
  beforeEach(() => {
    expect(setupHooks().status).toBe(0);
  });

  test('記録（schema_migrations）の食い違い', () => {
    const r = push(repo, { FAKE_MIGRATIONS: '20240101000000', FAKE_CLAUDE_MODE: 'ok' });
    expect(r.status).toBe(0);
    expect(r.output).toContain('手元 DB のマイグレーションがこのブランチ（main）と一致しない');
    expect(r.output).toMatch(/^\[pre-push\] .*npm run db:sync/m);
    expect(r.output.match(/npm run db:sync/g)).toHaveLength(1);
  });

  test('構造の食い違い', () => {
    addMigrations(['20240101000000_init.sql']);
    writeFileSync(path.join(work, 'schema-diff.sql'), 'alter table "public"."x" add column "y" int;\n');
    const r = push(repo, {
      FAKE_MIGRATIONS: '20240101000000',
      FAKE_CLAUDE_MODE: 'ok',
      FAKE_SUPABASE_MODE: 'diff',
    });
    expect(r.status).toBe(0);
    expect(r.output).toMatch(/^\[pre-push\] .*npm run db:sync/m);
    expect(r.output.match(/npm run db:sync/g)).toHaveLength(1);
  });

  test('一致しているときは案内しない', () => {
    addMigrations(['20240101000000_init.sql']);
    const r = push(repo, { FAKE_MIGRATIONS: '20240101000000', FAKE_CLAUDE_MODE: 'ok' });
    expect(r.status).toBe(0);
    expect(r.output).not.toContain('npm run db:sync');
  });
});
