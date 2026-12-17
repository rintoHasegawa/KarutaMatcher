// @vitest-environment node
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

// scripts/db-sync.sh（npm run db:sync．Issue #233）を仕様に基づいて検証する．
// 本物の docker / supabase / DB には触れない．一時ディレクトリに Git リポジトリを作り，PATH の先頭に偽物を置く．
// - docker ps: FAKE_DOCKER_NAMES を出す
// - docker exec ... psql -c "SELECT version FROM supabase_migrations.schema_migrations ...":
//     作り直す前は FAKE_MIGRATIONS，作り直した後（偽の supabase db reset が呼ばれた後）は FAKE_MIGRATIONS_AFTER を出す
// - docker exec ... psql（標準入力の SQL．テーブルごとの件数）: FAKE_COUNTS（「テーブル<TAB>件数」の行）を出す
// - supabase: 引数を FAKE_SUPABASE_LOG に記録し，作り直した印（FAKE_RESET_MARK）を作る
// - scripts/dump-seed.sh: 一時リポジトリでは差し替え（引数の書き出し先に FAKE_SNAPSHOT_SRC の内容を書く）

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONTAINER = 'supabase_db_KarutaMatcher';

const FAKE_DOCKER = `#!/bin/bash
case "$1" in
  ps) printf '%s\\n' "\${FAKE_DOCKER_NAMES:-}" ;;
  exec)
    printf '%s\\n' "$*" >> "$FAKE_DOCKER_EXEC_LOG"
    if [ -n "\${FAKE_PSQL_FAIL:-}" ]; then echo 'psql: error' >&2; exit 2; fi
    if [[ "$*" == *"schema_migrations"* ]]; then
      if [ -f "$FAKE_RESET_MARK" ]; then v="\${FAKE_MIGRATIONS_AFTER-}"; else v="\${FAKE_MIGRATIONS-}"; fi
      if [ -n "$v" ]; then printf '%s\\n' "$v"; fi
      exit 0
    fi
    cat > /dev/null
    if [ -n "\${FAKE_COUNTS:-}" ]; then printf '%b\\n' "$FAKE_COUNTS"; fi
    ;;
esac
exit 0
`;

const FAKE_SUPABASE = `#!/bin/bash
printf '%s\\n' "$*" >> "$FAKE_SUPABASE_LOG"
if [ -n "\${FAKE_SUPABASE_FAIL:-}" ]; then echo 'reset failed' >&2; exit 1; fi
touch "$FAKE_RESET_MARK"
exit 0
`;

const STUB_DUMP = `#!/bin/bash
set -euo pipefail
printf '%s\\n' "$*" >> "$FAKE_DUMP_LOG"
if [ -n "\${FAKE_DUMP_FAIL:-}" ]; then echo 'dump failed: container' >&2; exit 1; fi
cat "$FAKE_SNAPSHOT_SRC" > "\${1:-supabase/seed.sql}"
`;

const SEED = [
  '-- seed',
  "INSERT INTO public.players VALUES ('p1', 'o1', '葵');",
  "INSERT INTO public.matches VALUES ('m1', 'o1');",
  '',
].join('\n');
const SNAPSHOT_SAME = SEED;
const SNAPSHOT_MORE = [
  '-- seed',
  "INSERT INTO public.players VALUES ('p1', 'o1', '葵');",
  "INSERT INTO public.players VALUES ('p2', 'o1', '花音');",
  "INSERT INTO public.players VALUES ('p3', 'o1', '山田');",
  "INSERT INTO public.matches VALUES ('m1', 'o1');",
  "INSERT INTO public.matches VALUES ('m2', 'o1');",
  '',
].join('\n');

const FILE_VERSIONS = ['20260101000000', '20260201000000'];

let work;
let repo;
let env;

function cleanEnv(extra = {}) {
  const e = {};
  for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('GIT_')) e[k] = v;
  return { ...e, GIT_CONFIG_GLOBAL: path.join(work, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', ...extra };
}

function git(cwd, args) {
  const r = spawnSync('git', args, { cwd, env, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

function writeExec(file, content) {
  writeFileSync(file, content);
  chmodSync(file, 0o755);
}

function addMigrations(dir, names) {
  mkdirSync(path.join(dir, 'supabase', 'migrations'), { recursive: true });
  for (const n of names) writeFileSync(path.join(dir, 'supabase', 'migrations', n), `-- ${n}\n`);
}

beforeEach(() => {
  work = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'db-sync-')));
  writeFileSync(
    path.join(work, 'gitconfig'),
    '[user]\n\tname = Test\n\temail = test@example.invalid\n[commit]\n\tgpgsign = false\n[init]\n\tdefaultBranch = main\n',
  );
  const bin = path.join(work, 'bin');
  mkdirSync(bin);
  writeExec(path.join(bin, 'docker'), FAKE_DOCKER);
  writeExec(path.join(bin, 'supabase'), FAKE_SUPABASE);
  mkdirSync(path.join(work, 'tmp'));
  writeFileSync(path.join(work, 'snapshot-src.sql'), SNAPSHOT_SAME);

  env = cleanEnv({
    PATH: `${bin}:${process.env.PATH}`,
    TMPDIR: path.join(work, 'tmp'),
    FAKE_DOCKER_NAMES: `other\n${CONTAINER}`,
    FAKE_DOCKER_EXEC_LOG: path.join(work, 'docker-exec.log'),
    FAKE_SUPABASE_LOG: path.join(work, 'supabase.log'),
    FAKE_RESET_MARK: path.join(work, 'reset.mark'),
    FAKE_DUMP_LOG: path.join(work, 'dump.log'),
    FAKE_SNAPSHOT_SRC: path.join(work, 'snapshot-src.sql'),
    FAKE_MIGRATIONS: FILE_VERSIONS.join('\n'),
    FAKE_MIGRATIONS_AFTER: FILE_VERSIONS.join('\n'),
    FAKE_COUNTS: 'public.players\\t3\\npublic.matches\\t2\\npublic.audit_logs\\t0\\nauth.users\\t4',
  });

  repo = path.join(work, 'repo');
  mkdirSync(path.join(repo, 'scripts'), { recursive: true });
  git(work, ['init', '-q', '-b', 'main', repo]);
  copyFileSync(path.join(HERE, 'db-sync.sh'), path.join(repo, 'scripts', 'db-sync.sh'));
  writeExec(path.join(repo, 'scripts', 'dump-seed.sh'), STUB_DUMP);
  addMigrations(repo, FILE_VERSIONS.map((v, i) => `${v}_m${i}.sql`));
  writeFileSync(path.join(repo, 'supabase', 'seed.sql'), SEED);
  git(repo, ['add', '.']);
  git(repo, ['commit', '-q', '-m', 'init']);
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

function sync({ args = [], input = '', extraEnv = {}, cwd = repo } = {}) {
  const r = spawnSync('bash', [path.join(cwd, 'scripts', 'db-sync.sh'), ...args], {
    cwd,
    env: { ...env, ...extraEnv },
    input,
    encoding: 'utf8',
    timeout: 30000,
  });
  return { ...r, output: r.stdout + r.stderr };
}

const resetCalls = () =>
  existsSync(path.join(work, 'supabase.log'))
    ? readFileSync(path.join(work, 'supabase.log'), 'utf8').trim().split('\n')
    : [];
const resetCalled = () => resetCalls().some((l) => /^db reset\b/.test(l));

describe('db-sync.sh: 確認', { timeout: 30000 }, () => {
  test('y と答えたときだけ supabase db reset を呼び，終了コード 0', () => {
    const r = sync({ input: 'y\n' });
    expect(r.status).toBe(0);
    expect(resetCalled()).toBe(true);
  });

  test('n と答えると中止し，db reset を呼ばずに終了コード 1', () => {
    const r = sync({ input: 'n\n' });
    expect(r.status).toBe(1);
    expect(resetCalled()).toBe(false);
    expect(r.output).toContain('中止しました（DB は変更していません）');
  });

  test('入力なし（標準入力が空）なら中止し，db reset を呼ばない', () => {
    const r = sync({ input: '' });
    expect(r.status).toBe(1);
    expect(resetCalled()).toBe(false);
    expect(r.output).toContain('中止しました（DB は変更していません）');
  });

  test('空行（Enter だけ）は中止（既定は N）', () => {
    const r = sync({ input: '\n' });
    expect(r.status).toBe(1);
    expect(resetCalled()).toBe(false);
  });

  test.each(['yy', 'no', 'はい', 'yes please', 'n y'])('y 以外（%s）は中止する', (answer) => {
    const r = sync({ input: `${answer}\n` });
    expect(r.status).toBe(1);
    expect(resetCalled()).toBe(false);
    expect(r.output).toContain('中止しました（DB は変更していません）');
  });

  test('--yes なら確認を飛ばして作り直す（標準入力を読まない）', () => {
    const r = sync({ args: ['--yes'], input: 'n\n' });
    expect(r.status).toBe(0);
    expect(resetCalled()).toBe(true);
    expect(r.output).not.toContain('中止しました');
  });

  test('npm run db:sync -- --yes で確認を飛ばせる（package.json の db:sync が scripts/db-sync.sh を呼ぶ）', () => {
    const pkg = JSON.parse(readFileSync(path.join(HERE, '..', 'package.json'), 'utf8'));
    expect(pkg.scripts['db:sync']).toMatch(/scripts\/db-sync\.sh/);
  });

  test('知らない引数ではエラーにし，db reset を呼ばない', () => {
    const r = sync({ args: ['--force'], input: 'y\n' });
    expect(r.status).not.toBe(0);
    expect(resetCalled()).toBe(false);
  });

  test('db reset は引数 db reset で呼ぶ（--linked 等でリモートに向けない）', () => {
    sync({ input: 'y\n' });
    const calls = resetCalls();
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatch(/^db reset/);
    expect(calls[0]).not.toMatch(/--linked|--db-url/);
  });

  test('DB コンテナが起動していないときは何もせず失敗する', () => {
    const r = sync({ input: 'y\n', extraEnv: { FAKE_DOCKER_NAMES: 'other' } });
    expect(r.status).not.toBe(0);
    expect(resetCalled()).toBe(false);
  });

  test('db reset が失敗したら終了コード 1', () => {
    const r = sync({ input: 'y\n', extraEnv: { FAKE_SUPABASE_FAIL: '1' } });
    expect(r.status).toBe(1);
  });
});

describe('db-sync.sh: 作り直す前の表示', { timeout: 30000 }, () => {
  test('ワークツリー・ブランチ・マイグレーションの件数を表示する', () => {
    git(repo, ['switch', '-q', '-c', 'feature/abc']);
    const r = sync({ input: 'n\n' });
    expect(r.output).toContain(repo);
    expect(r.output).toContain('feature/abc');
    expect(r.output).toMatch(/マイグレーション 2 件/);
  });

  test('supabase/ の未コミットの変更を表示する（未追跡を含む）', () => {
    addMigrations(repo, ['20260301000000_new.sql']);
    const r = sync({ input: 'n\n' });
    expect(r.output).toContain('未コミットの変更');
    expect(r.output).toContain('20260301000000_new.sql');
  });

  test('supabase/ に未コミットの変更が無ければ注意を出さない', () => {
    const r = sync({ input: 'n\n' });
    expect(r.output).not.toContain('未コミットの変更');
  });

  test('[1/3] 手元 DB と一致していれば，その旨を表示する', () => {
    const r = sync({ input: 'n\n' });
    expect(r.output).toContain('[1/3]');
    expect(r.output).toContain('一致しています');
    expect(r.output).not.toContain('食い違っています');
  });

  test('[1/3] DB にだけ当たっている版・DB に無い版を表示する', () => {
    const r = sync({
      input: 'n\n',
      extraEnv: { FAKE_MIGRATIONS: `${FILE_VERSIONS[0]}\n20251231000000` },
    });
    expect(r.output).toContain('食い違っています');
    expect(r.output).toMatch(/DB にだけ当たっている[^\n]*20251231000000/);
    expect(r.output).toMatch(/DB に当たっていない[^\n]*20260201000000/);
    expect(r.output).not.toMatch(/DB にだけ当たっている[^\n]*20260101000000/);
  });

  test('[1/3] schema_migrations が読めなくても止まらず，確認できない旨を出す', () => {
    const r = sync({ input: 'n\n', extraEnv: { FAKE_PSQL_FAIL: '1' } });
    expect(r.output).toContain('[1/3]');
    expect(r.output).toContain('確認できませんでした');
    expect(r.output).toContain('中止しました（DB は変更していません）');
  });

  test('[2/3] seed.sql に無い行の数をテーブルごとに表示し，書き出した一時ファイルの場所を示す', () => {
    writeFileSync(path.join(work, 'snapshot-src.sql'), SNAPSHOT_MORE);
    const r = sync({ input: 'n\n' });
    expect(r.output).toContain('[2/3]');
    expect(r.output).toMatch(/players 2 行/);
    expect(r.output).toMatch(/matches 1 行/);
    const m = r.output.match(/書き出したもの: (\S+)/);
    expect(m).not.toBeNull();
    const snapshot = m[1];
    expect(existsSync(snapshot)).toBe(true);
    expect(readFileSync(snapshot, 'utf8')).toBe(SNAPSHOT_MORE);
    // 書き出しは seed.sql ではなく一時ファイルに（seed.sql は変えない）
    expect(readFileSync(path.join(repo, 'supabase', 'seed.sql'), 'utf8')).toBe(SEED);
    expect(readFileSync(path.join(work, 'dump.log'), 'utf8').trim()).toBe(snapshot);
    expect(snapshot.startsWith(path.join(work, 'tmp'))).toBe(true);
  });

  test('[2/3] seed.sql と同じなら差分なしの旨を表示する', () => {
    const r = sync({ input: 'n\n' });
    expect(r.output).toContain('seed.sql と同じです');
    expect(r.output).not.toMatch(/\d+ 行/);
  });

  test('[2/3] テーブルごとの件数（0 件は除く）とログインし直しの案内を表示する', () => {
    const r = sync({ input: 'n\n' });
    expect(r.output).toMatch(/public\.players 3/);
    expect(r.output).toMatch(/public\.matches 2/);
    expect(r.output).toMatch(/auth\.users 4/);
    expect(r.output).not.toContain('audit_logs');
    expect(r.output).toContain('ログインし直して');
  });

  test('[2/3] 書き出しに失敗しても止まらず，比較できない旨を出す', () => {
    const r = sync({ input: 'n\n', extraEnv: { FAKE_DUMP_FAIL: '1' } });
    expect(r.output).toContain('比較はできませんでした');
    expect(r.output).toContain('中止しました（DB は変更していません）');
  });

  test('[3/3] 他のワークツリーが無ければ，その旨を表示する', () => {
    const r = sync({ input: 'n\n' });
    expect(r.output).toContain('[3/3]');
    expect(r.output).toContain('他のワークツリーはありません');
  });

  test('[3/3] 他のワークツリーごとにマイグレーションの食い違いを表示する', () => {
    const wtSame = path.join(work, 'wt-same');
    const wtDiff = path.join(work, 'wt-diff');
    git(repo, ['worktree', 'add', '-q', '-b', 'feature/same', wtSame]);
    git(repo, ['worktree', 'add', '-q', '-b', 'feature/diff', wtDiff]);
    addMigrations(wtDiff, ['20260301000000_there.sql']);
    rmSync(path.join(wtDiff, 'supabase', 'migrations', `${FILE_VERSIONS[1]}_m1.sql`));

    const r = sync({ input: 'n\n' });
    const section = r.output.slice(r.output.indexOf('[3/3]'));
    expect(section).toMatch(new RegExp(`${wtSame}（feature/same）: マイグレーションは同じ`));
    expect(section).toMatch(new RegExp(`${wtDiff}（feature/diff）: マイグレーションが食い違います`));
    expect(section).toMatch(/こちらにだけある[^\n]*20260201000000/);
    expect(section).toMatch(/そちらにだけある[^\n]*20260301000000/);
    // 自分自身（作り直すワークツリー）は他のワークツリーとして出さない
    expect(section).not.toContain(`${repo}（`);
  });

  test('[3/3] ワークツリーから実行すると，元の作業ディレクトリを他のワークツリーとして表示する', () => {
    const wt = path.join(work, 'wt');
    git(repo, ['worktree', 'add', '-q', '-b', 'feature/wt', wt]);
    addMigrations(wt, ['20260301000000_wt.sql']);
    const r = sync({ input: 'n\n', cwd: wt });
    expect(r.output).toMatch(/マイグレーション 3 件/);
    const section = r.output.slice(r.output.indexOf('[3/3]'));
    expect(section).toContain(`${repo}（main）`);
    expect(section).toMatch(/こちらにだけある[^\n]*20260301000000/);
  });

  test('表示は [1/3] → [2/3] → [3/3] → 確認の順', () => {
    const r = sync({ input: 'n\n' });
    const idx = ['[1/3]', '[2/3]', '[3/3]', '中止しました'].map((s) => r.output.indexOf(s));
    expect(idx.every((i) => i >= 0)).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
  });

  test('中止したときは DB に書き込む psql を実行しない（版の一覧と件数の読み取りだけ）', () => {
    sync({ input: 'n\n' });
    const log = readFileSync(path.join(work, 'docker-exec.log'), 'utf8');
    expect(log).not.toMatch(/\b(DELETE|DROP|TRUNCATE|INSERT|UPDATE)\b/i);
  });
});

describe('db-sync.sh: 作り直した後の表示', { timeout: 30000 }, () => {
  test('DB の版の一覧がこのワークツリーと一致したら，その旨を表示する', () => {
    // 作り直す前は食い違っている
    const r = sync({ input: 'y\n', extraEnv: { FAKE_MIGRATIONS: '20251231000000' } });
    expect(r.status).toBe(0);
    const after = r.output.slice(r.output.indexOf('db reset を実行'));
    expect(after).toMatch(/一致しています/);
    expect(after).not.toContain('一致しません');
  });

  test('作り直した後も一致しなければ警告する', () => {
    const r = sync({ input: 'y\n', extraEnv: { FAKE_MIGRATIONS_AFTER: FILE_VERSIONS[0] } });
    const after = r.output.slice(r.output.indexOf('db reset を実行'));
    expect(after).toContain('一致しません');
  });

  test('作り直した後も一時ファイルの場所を再掲する', () => {
    writeFileSync(path.join(work, 'snapshot-src.sql'), SNAPSHOT_MORE);
    const r = sync({ args: ['--yes'] });
    const after = r.output.slice(r.output.indexOf('db reset を実行'));
    const m = after.match(/書き出したもの: (\S+)/);
    expect(m).not.toBeNull();
    expect(existsSync(m[1])).toBe(true);
  });
});
