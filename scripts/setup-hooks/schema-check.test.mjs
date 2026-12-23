// @vitest-environment node
// pre-push フックのテスト: 手元 DB の構造の照合（supabase db diff．Issue #214）．後片付けは migration-check.test.mjs．
// 共通の準備（一時リポジトリ・偽のコマンド）は helpers.mjs
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { beforeEach, describe, expect, test } from 'vitest';

import {
  addMigrations,
  baseEnv,
  claudeCalled,
  CONFIG_TOML,
  dumpCalled,
  expectSeedUntouched,
  gitOk,
  head,
  INITIAL_SEED,
  leftSchemaTmp,
  NEW_SEED_NORMAL,
  NEW_SEED_VERIFY,
  push,
  pushArgs,
  remoteHead,
  repo,
  SEED_COMMIT_MSG,
  seedAtHead,
  seedIn,
  setupHooks,
  supabaseCalled,
  supabaseCalls,
  supabaseWorkdir,
  registerTempRepo,
  work,
  workdirCopy,
} from './helpers.mjs';

registerTempRepo();

/** PATH から supabase を外す（supabase がある PATH 上のディレクトリは，supabase 以外へのリンクで置き換える） */
function pathWithoutSupabase() {
  const shadowRoot = path.join(work, 'shadow');
  const dirs = [path.join(work, 'bin')];
  for (const d of (process.env.PATH || '').split(':')) {
    if (!d) continue;
    if (existsSync(path.join(d, 'supabase'))) {
      const s = path.join(shadowRoot, String(dirs.length));
      mkdirSync(s, { recursive: true });
      for (const name of readdirSync(d)) {
        if (name !== 'supabase') symlinkSync(path.join(d, name), path.join(s, name));
      }
      dirs.push(s);
    } else {
      dirs.push(d);
    }
  }
  return dirs.join(':');
}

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

  test('記録は一致するが構造が違う: seed のコミットを作らず，警告と差分を出して push を通す', () => {
    writeFileSync(path.join(work, 'schema-diff.sql'), DIFF_ONE);
    const before = head();
    const r = push(repo, { ...ok, FAKE_SUPABASE_MODE: 'diff' });

    expect(r.status).toBe(0);
    expect(remoteHead()).toBe(before);
    expectSeedUntouched(before);
    expect(supabaseCalled()).toBe(true);
    expect(r.output).toContain('警告');
    expect(r.output).toContain('手元 DB の構造がこのブランチ（main）のマイグレーションと一致しない');
    expect(r.output).toContain('alter table "public"."matches" add column "team_match_id" uuid;');
    expect(r.output).toContain('supabase db reset');
    expect(r.output).not.toContain('ほか');
  });

  test('差分が 11 件以上: 先頭 10 件と「ほか N 件」を出す', () => {
    const stmts = Array.from({ length: 13 }, (_, i) => `create table "public"."t${String(i + 1).padStart(2, '0')}" ();`);
    writeFileSync(path.join(work, 'schema-diff.sql'), stmts.join('\n\n') + '\n');
    const before = head();
    const r = push(repo, { ...ok, FAKE_SUPABASE_MODE: 'diff' });

    expect(r.status).toBe(0);
    expectSeedUntouched(before);
    for (let i = 1; i <= 10; i++) expect(r.output).toContain(`"t${String(i).padStart(2, '0')}"`);
    for (let i = 11; i <= 13; i++) expect(r.output).not.toContain(`"t${i}"`);
    expect(r.output).toContain('ほか 3 件');
  });

  test('構造が一致（空の出力）: 従来どおり書き出し・判定・コミットする', () => {
    writeFileSync(path.join(work, 'schema-diff.sql'), '\n  \n');
    const before = head();
    const r = push(repo, { ...ok, FAKE_SUPABASE_MODE: 'diff' });

    expect(r.status).toBe(0);
    expect(r.output).not.toContain('一致しない');
    expect(head()).not.toBe(before);
    expect(gitOk(repo, ['log', '-1', '--format=%s'])).toBe(SEED_COMMIT_MSG);
    expect(gitOk(repo, ['show', '--name-only', '--format=', 'HEAD'])).toBe('supabase/seed.sql');
    expect(seedAtHead()).toBe(NEW_SEED_NORMAL);
    expect(dumpCalled()).toBe(true);
    expect(claudeCalled()).toBe(true);
    expect(supabaseCalls()).toHaveLength(1);
  });

  test('構造が一致しても検証データがあれば従来どおり NG で push を中止する', () => {
    writeFileSync(path.join(work, 'new-seed.sql'), NEW_SEED_VERIFY);
    const before = head();
    const r = push(repo, ok);

    expect(r.status).not.toBe(0);
    expect(remoteHead()).toBeNull();
    expect(head()).toBe(before);
    expect(seedIn()).toBe(INITIAL_SEED);
    expect(claudeCalled()).toBe(false);
  });

  test('db diff が失敗（非 0）: 書き出さず，警告と CLI の出力を出して push を通す', () => {
    const before = head();
    const r = push(repo, { ...ok, FAKE_SUPABASE_MODE: 'fail' });

    expect(r.status).toBe(0);
    expect(remoteHead()).toBe(before);
    expectSeedUntouched(before);
    expect(r.output).toContain('supabase db diff が失敗');
    expect(r.output).toContain('failed to start shadow database');
  });

  test('時間切れ（SEED_SCHEMA_CHECK_TIMEOUT_SEC）: 比較を止め，書き出さずに push を通す', () => {
    const before = head();
    const t0 = Date.now();
    const r = push(repo, { ...ok, FAKE_SUPABASE_MODE: 'sleep', SEED_SCHEMA_CHECK_TIMEOUT_SEC: '1' });
    const elapsed = Date.now() - t0;

    expect(r.status).toBe(0);
    expect(remoteHead()).toBe(before);
    expectSeedUntouched(before);
    expect(r.output).toContain('1 秒で終わらなかった');
    expect(r.output).toContain('SEED_SCHEMA_CHECK_TIMEOUT_SEC');
    // 偽の CLI は 30 秒眠るので，止めていなければここまで来ない
    expect(elapsed).toBeLessThan(15000);
    expect(leftSchemaTmp()).toEqual([]);
  });

  test('時間切れで SIGTERM に応じない CLI も強制終了して push を通す', { timeout: 60000 }, () => {
    const before = head();
    const t0 = Date.now();
    const r = push(repo, { ...ok, FAKE_SUPABASE_MODE: 'stubborn', SEED_SCHEMA_CHECK_TIMEOUT_SEC: '1' });
    const elapsed = Date.now() - t0;

    expect(r.status).toBe(0);
    expectSeedUntouched(before);
    expect(r.output).toContain('1 秒で終わらなかった');
    expect(elapsed).toBeLessThan(30000);
    expect(leftSchemaTmp()).toEqual([]);
  });

  test.each([
    ['abc', '120'],
    ['0', '120'],
    ['-5', '120'],
    ['', '120'],
    ['7', '7'],
  ])('SEED_SCHEMA_CHECK_TIMEOUT_SEC=%j の上限は %s 秒', (value, expected) => {
    const r = push(repo, { ...ok, SEED_SCHEMA_CHECK_TIMEOUT_SEC: value });
    expect(r.status).toBe(0);
    expect(r.output).toContain(`上限 ${expected} 秒`);
    expect(gitOk(repo, ['log', '-1', '--format=%s'])).toBe(SEED_COMMIT_MSG);
  });

  test('SEED_SCHEMA_CHECK_TIMEOUT_SEC が無ければ上限は 120 秒', () => {
    const r = push(repo, ok);
    expect(r.output).toContain('上限 120 秒');
  });

  test('supabase CLI が無い: 書き出さず，警告して push を通す', () => {
    const p = pathWithoutSupabase();
    expect(spawnSync('bash', ['-c', 'command -v supabase'], { env: { ...baseEnv, PATH: p } }).status).not.toBe(0);
    const before = head();
    const r = push(repo, { ...ok, PATH: p });

    expect(r.status).toBe(0);
    expect(remoteHead()).toBe(before);
    expectSeedUntouched(before);
    expect(r.output).toContain('supabase CLI が見つからず');
    expect(supabaseCalled()).toBe(false);
    expect(leftSchemaTmp()).toEqual([]);
  });

  test('HEAD に supabase/config.toml が無い: 書き出さず，supabase を呼ばずに push を通す', () => {
    gitOk(repo, ['rm', '-q', 'supabase/config.toml']);
    gitOk(repo, ['commit', '-q', '-m', 'remove config']);
    const before = head();
    const r = push(repo, ok);

    expect(r.status).toBe(0);
    expectSeedUntouched(before);
    expect(r.output).toContain('HEAD に supabase/config.toml が無く');
    expect(supabaseCalled()).toBe(false);
    expect(leftSchemaTmp()).toEqual([]);
  });

  test('作業ツリーにだけ config.toml がある（未コミット）ときも比べない', () => {
    gitOk(repo, ['rm', '-q', '--cached', 'supabase/config.toml']);
    gitOk(repo, ['commit', '-q', '-m', 'untrack config']);
    expect(existsSync(path.join(repo, 'supabase', 'config.toml'))).toBe(true);
    const before = head();
    const r = push(repo, ok);

    expect(r.status).toBe(0);
    expectSeedUntouched(before);
    expect(supabaseCalled()).toBe(false);
  });

  test('記録が一致しない・確認できないときは supabase を呼ばない', () => {
    const r1 = push(repo, { FAKE_MIGRATIONS: '', FAKE_CLAUDE_MODE: 'ok' });
    expect(r1.status).toBe(0);
    expect(r1.output).toContain('手元 DB のマイグレーションがこのブランチ（main）と一致しない');
    expect(supabaseCalled()).toBe(false);

    const r2 = push(repo, { FAKE_DOCKER_EXEC_FAIL: '1', FAKE_CLAUDE_MODE: 'ok' });
    expect(r2.status).toBe(0);
    expect(supabaseCalled()).toBe(false);
  });

  test('DB 未起動・seed.sql 手編集中なら supabase を呼ばない', () => {
    const r1 = push(repo, { ...ok, FAKE_DOCKER_NAMES: 'other' });
    expect(r1.status).toBe(0);
    expect(supabaseCalled()).toBe(false);

    writeFileSync(path.join(repo, 'supabase', 'seed.sql'), INITIAL_SEED + '-- 手編集\n');
    const r2 = push(repo, ok);
    expect(r2.status).toBe(0);
    expect(supabaseCalled()).toBe(false);
  });

  test('今いるブランチを push しないときは supabase を呼ばない', () => {
    gitOk(repo, ['branch', 'other']);
    const r = pushArgs(['other'], repo, ok);
    expect(r.status).toBe(0);
    expect(supabaseCalled()).toBe(false);
  });

  test('db diff の引数: 一時ディレクトリの --workdir，--local，--use-migra，--schema public，--agent no，--output-format text', () => {
    push(repo, ok);
    const calls = supabaseCalls();
    expect(calls).toHaveLength(1);
    const args = calls[0].split(' ');
    expect(args.slice(0, 2)).toEqual(['db', 'diff']);
    expect(args).toContain('--local');
    expect(args).toContain('--use-migra');
    expect(calls[0]).toContain('--schema public');
    expect(calls[0]).toContain('--agent no');
    expect(calls[0]).toContain('--output-format text');
    // 手元 DB 以外（リモート等）と比べる指定は無い
    expect(args).not.toContain('--linked');
    expect(args).not.toContain('--db-url');
    const wd = supabaseWorkdir();
    expect(calls[0]).toContain(`--workdir ${wd}`);
    // 一時ディレクトリ（TMPDIR 配下）であり，リポジトリそのものではない
    expect(wd.startsWith(path.join(work, 'tmp') + path.sep)).toBe(true);
    expect(wd.startsWith(repo)).toBe(false);
  });

  test('--workdir の中身: HEAD のマイグレーションの末尾に seeds/*.sql が 99999999999901_seed_* の名前で入り，作業ツリーの未コミットの変更は入らない', () => {
    mkdirSync(path.join(repo, 'supabase', 'seeds'));
    writeFileSync(path.join(repo, 'supabase', 'seeds', 'a_first.sql'), '-- a_first HEAD\n');
    writeFileSync(path.join(repo, 'supabase', 'seeds', 'dev_autojoin.sql'), '-- dev_autojoin HEAD\n');
    writeFileSync(path.join(repo, 'supabase', 'seeds', 'notes.txt'), 'not sql\n');
    addMigrations(['20240301000000_add_players.sql']);
    gitOk(repo, ['add', 'supabase']);
    gitOk(repo, ['commit', '-q', '-m', 'seeds']);
    // 作業ツリーだけの変更（migrations 以外．migrations の変更があると比較の前に止まる）
    writeFileSync(path.join(repo, 'supabase', 'seeds', 'dev_autojoin.sql'), '-- dev_autojoin WORKTREE\n');
    writeFileSync(path.join(repo, 'supabase', 'seeds', 'untracked.sql'), '-- untracked\n');
    writeFileSync(path.join(repo, 'supabase', 'config.toml'), 'project_id = "WORKTREE"\n');

    const r = push(repo, { FAKE_MIGRATIONS: '20240101000000\n20240301000000', FAKE_CLAUDE_MODE: 'ok' });
    expect(r.status).toBe(0);
    expect(supabaseCalled()).toBe(true);

    const copy = path.join(workdirCopy(), 'supabase');
    const migs = readdirSync(path.join(copy, 'migrations')).sort();
    expect(migs).toEqual([
      '20240101000000_init.sql',
      '20240301000000_add_players.sql',
      '99999999999901_seed_a_first.sql',
      '99999999999902_seed_dev_autojoin.sql',
    ]);
    expect(readFileSync(path.join(copy, 'migrations', '99999999999901_seed_a_first.sql'), 'utf8')).toBe(
      '-- a_first HEAD\n',
    );
    // 作業ツリーの変更ではなく HEAD の内容
    expect(readFileSync(path.join(copy, 'migrations', '99999999999902_seed_dev_autojoin.sql'), 'utf8')).toBe(
      '-- dev_autojoin HEAD\n',
    );
    expect(readFileSync(path.join(copy, 'config.toml'), 'utf8')).toBe(CONFIG_TOML);
    expect(existsSync(path.join(copy, 'seeds', 'untracked.sql'))).toBe(false);
    // seed.sql（データ）はマイグレーションに足さない
    expect(migs.some((m) => m.includes('seed.sql') && !m.startsWith('9999'))).toBe(false);
    expect(migs.filter((m) => m.startsWith('9999'))).toHaveLength(2);
    // 作業ツリーのファイルは変えない
    expect(readFileSync(path.join(repo, 'supabase', 'seeds', 'dev_autojoin.sql'), 'utf8')).toBe(
      '-- dev_autojoin WORKTREE\n',
    );
    expect(readdirSync(path.join(repo, 'supabase', 'migrations')).sort()).toEqual([
      '20240101000000_init.sql',
      '20240301000000_add_players.sql',
    ]);
  });

  test('seeds/ が無ければ HEAD のマイグレーションだけで比べる', () => {
    push(repo, ok);
    expect(readdirSync(path.join(workdirCopy(), 'supabase', 'migrations'))).toEqual(['20240101000000_init.sql']);
  });

  test('マイグレーションが無いブランチでも migrations/ を作って seeds を入れる', () => {
    // beforeEach で足したマイグレーションを消す
    gitOk(repo, ['rm', '-q', '-r', 'supabase/migrations']);
    mkdirSync(path.join(repo, 'supabase', 'seeds'), { recursive: true });
    writeFileSync(path.join(repo, 'supabase', 'seeds', 'dev_autojoin.sql'), '-- s\n');
    gitOk(repo, ['add', 'supabase']);
    gitOk(repo, ['commit', '-q', '-m', 'no migrations']);
    const r = push(repo, { FAKE_MIGRATIONS: '', FAKE_CLAUDE_MODE: 'ok' });
    expect(r.status).toBe(0);
    expect(readdirSync(path.join(workdirCopy(), 'supabase', 'migrations'))).toEqual([
      '99999999999901_seed_dev_autojoin.sql',
    ]);
  });
});
