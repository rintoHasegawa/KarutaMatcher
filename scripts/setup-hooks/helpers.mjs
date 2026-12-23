import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, expect, vi } from 'vitest';

// scripts/setup-hooks.sh が置く pre-push の入り口と，フックの本体 scripts/hooks/pre-push
// （Issue #180・#200・#206）を検証する．
// 一時ディレクトリに Git リポジトリと bare リモートを作り，本体をコミットした上で入り口を配置して push する
// （実リポジトリの .git/hooks には配置しない）．
// - docker: 偽物（ps でコンテナ名を返し，exec で schema_migrations の一覧を返す）．本物の docker / DB には触れない
// - supabase: 偽物（db diff の出力・失敗・時間切れを真似る．Issue #214）．PATH の先頭に置き，本物の CLI は呼ばない
// - scripts/dump-seed.sh: 一時リポジトリでは差し替え（FAKE_NEW_SEED の内容を seed.sql に書くだけ）
// - scripts/check-seed-diff.mjs: 本物をコピーし，claude は SEED_CHECK_CLAUDE_BIN で偽物を使う
//
// scripts/setup-hooks/*.test.mjs の共通の準備．1 ファイルでは遅いため，テストを分けて並列に動かす（Issue #315）．
// 一時ディレクトリはテストごとに mkdtemp で作り，HOME の Git 設定・本物の docker・DB も使わないため，並列でも取り合わない

/** 実リポジトリの scripts/（コピー元．このファイルは scripts/setup-hooks/ にある） */
export const SCRIPTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const BODY_REL = path.join('scripts', 'hooks', 'pre-push');
export const CONTAINER = 'supabase_db_KarutaMatcher';

// - ps: FAKE_DOCKER_NAMES を出す．ただし --filter 付き（後片付けで shadow DB のコンテナを探す呼び出し）は
//   引数を FAKE_DOCKER_PS_FILTER_LOG に記録し，FAKE_DOCKER_FILTER_IDS（コンテナ ID．空なら何も出さない）を出す
// - exec: 引数を FAKE_DOCKER_EXEC_LOG に記録し，FAKE_MIGRATIONS（schema_migrations の version 一覧．
//   1 行 1 version）を出す．FAKE_DOCKER_EXEC_FAIL があれば何も出さず非 0 で終わる
// - rm: 引数を FAKE_DOCKER_RM_LOG に記録する
const FAKE_DOCKER = `#!/bin/bash
if [ "$1" = ps ]; then
  for a in "$@"; do
    if [ "$a" = --filter ]; then
      printf '%s\\n' "$*" >> "$FAKE_DOCKER_PS_FILTER_LOG"
      if [ -n "\${FAKE_DOCKER_FILTER_IDS:-}" ]; then printf '%s\\n' "$FAKE_DOCKER_FILTER_IDS"; fi
      exit 0
    fi
  done
  printf '%s\\n' "\${FAKE_DOCKER_NAMES:-}"
fi
if [ "$1" = exec ]; then
  if [ -n "\${FAKE_DOCKER_EXEC_LOG:-}" ]; then printf '%s\\n' "$*" >> "$FAKE_DOCKER_EXEC_LOG"; fi
  if [ -n "\${FAKE_DOCKER_EXEC_FAIL:-}" ]; then echo 'psql: error' >&2; exit 2; fi
  if [ -n "\${FAKE_MIGRATIONS:-}" ]; then printf '%s\\n' "$FAKE_MIGRATIONS"; fi
fi
if [ "$1" = rm ]; then printf '%s\\n' "$*" >> "$FAKE_DOCKER_RM_LOG"; fi
`;

// 偽の supabase CLI（Issue #214）．引数を FAKE_SUPABASE_LOG に 1 行で記録し，--workdir の値を
// FAKE_SUPABASE_WORKDIR_LOG に書き，--workdir の中身を FAKE_SUPABASE_COPY に写す．
// FAKE_SUPABASE_MODE:
//   match（既定）: 何も出さず 0（構造が一致）
//   diff: FAKE_SUPABASE_DIFF の内容（差分の SQL）を出して 0
//   fail: 標準エラーに出して 1
//   sleep: 30 秒眠る（SIGTERM で終わる）
//   stubborn: SIGTERM を無視して眠り続ける（SIGKILL でしか止まらない）
const FAKE_SUPABASE = `#!/bin/bash
printf '%s\\n' "$*" >> "$FAKE_SUPABASE_LOG"
prev=""
for a in "$@"; do
  if [ "$prev" = --workdir ]; then
    printf '%s\\n' "$a" > "$FAKE_SUPABASE_WORKDIR_LOG"
    rm -rf "$FAKE_SUPABASE_COPY"
    cp -r "$a" "$FAKE_SUPABASE_COPY"
  fi
  prev=$a
done
case "\${FAKE_SUPABASE_MODE:-match}" in
  match) ;;
  diff) cat "$FAKE_SUPABASE_DIFF" ;;
  fail) echo 'connecting to local database...' >&2; echo 'error: failed to start shadow database' >&2; exit 1 ;;
  sleep) exec sleep 30 ;;
  stubborn) trap '' TERM; while :; do sleep 1; done ;;
esac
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

export const INITIAL_SEED = [
  '-- seed',
  "INSERT INTO public.players VALUES ('p1', 'o1', '葵');",
  '',
].join('\n');
export const NEW_SEED_NORMAL = INITIAL_SEED + "INSERT INTO public.players VALUES ('p2', 'o1', '山田太郎');\n";
export const NEW_SEED_VERIFY = INITIAL_SEED + "INSERT INTO public.players VALUES ('p3', 'o1', 'verify-a');\n";
export const SEED_COMMIT_MSG = '[update] seed.sql を最新のDBデータで更新';
export const CONFIG_TOML = 'project_id = "KarutaMatcher"\n';

export let work;
export let repo;
export let remote;
export let baseEnv;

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

export function git(cwd, args, extraEnv = {}) {
  const r = spawnSync('git', args, {
    cwd,
    env: { ...baseEnv, ...extraEnv },
    encoding: 'utf8',
    timeout: 60000,
  });
  return r;
}

export function gitOk(cwd, args) {
  const r = git(cwd, args);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout.trim();
}

export function writeExec(file, content) {
  writeFileSync(file, content);
  chmodSync(file, 0o755);
}

/**
 * 各テストの前に一時リポジトリ・偽のコマンドを用意し，後で消す．各テストファイルの先頭（describe の外）で 1 回呼ぶ．
 * work・repo・remote・baseEnv はここで書き換わる（import した側からは常に今のテストの値が見える）
 */
export function registerTempRepo() {
  // beforeEach・afterEach は Git のリポジトリを作る・消すために git を何度も起動する．既定の hookTimeout
  // （10 秒）は describe に渡す timeout（30 秒）の対象外で，高負荷時（vitest の全体実行で多数のファイルが
  // 並列に動くとき）に足りなくなりうるため，テストと同じ 30 秒に揃える（Issue #250）
  vi.setConfig({ hookTimeout: 30000 });

  beforeEach(() => {
    work = mkdtempSync(path.join(os.tmpdir(), 'setup-hooks-'));
    writeFileSync(
      path.join(work, 'gitconfig'),
      '[user]\n\tname = Test\n\temail = test@example.invalid\n[commit]\n\tgpgsign = false\n[init]\n\tdefaultBranch = main\n',
    );
    const bin = path.join(work, 'bin');
    mkdirSync(bin);
    writeExec(path.join(bin, 'docker'), FAKE_DOCKER);
    // 偽の supabase は別のディレクトリに置く（「CLI が無い」ときは PATH から外す）
    const sbBin = path.join(work, 'sbbin');
    mkdirSync(sbBin);
    writeExec(path.join(sbBin, 'supabase'), FAKE_SUPABASE);
    mkdirSync(path.join(work, 'tmp'));
    writeExec(path.join(work, 'fake-claude'), FAKE_CLAUDE);
    writeFileSync(path.join(work, 'new-seed.sql'), NEW_SEED_NORMAL);

    baseEnv = cleanEnv({
      PATH: `${bin}:${sbBin}:${process.env.PATH}`,
      // フックの一時ディレクトリ（pre-push-schema.*）が消えたかを確かめられるようにする
      TMPDIR: path.join(work, 'tmp'),
      FAKE_DOCKER_NAMES: `other\n${CONTAINER}`,
      FAKE_DUMP_LOG: path.join(work, 'dump.log'),
      FAKE_NEW_SEED: path.join(work, 'new-seed.sql'),
      FAKE_CLAUDE_LOG: path.join(work, 'claude.log'),
      FAKE_DOCKER_EXEC_LOG: path.join(work, 'docker-exec.log'),
      FAKE_DOCKER_PS_FILTER_LOG: path.join(work, 'docker-ps-filter.log'),
      FAKE_DOCKER_RM_LOG: path.join(work, 'docker-rm.log'),
      FAKE_SUPABASE_LOG: path.join(work, 'supabase.log'),
      FAKE_SUPABASE_WORKDIR_LOG: path.join(work, 'supabase-workdir.log'),
      FAKE_SUPABASE_COPY: path.join(work, 'supabase-workdir-copy'),
      FAKE_SUPABASE_DIFF: path.join(work, 'schema-diff.sql'),
      SEED_CHECK_CLAUDE_BIN: path.join(work, 'fake-claude'),
      // 偽の claude はすぐ答えるが，node の起動は高負荷時（vitest の全体実行）に数秒かかることがある．
      // 短くすると OK の判定が時間切れ（判定不能）に変わり，結果が負荷で揺れるため，テストの上限（30 秒）より
      // 短い範囲で余裕を持たせる．時間切れそのものは「判定不能」のテストで個別に短くして確かめる（Issue #250）
      SEED_CHECK_TIMEOUT_MS: '20000',
    });

    remote = path.join(work, 'remote.git');
    gitOk(work, ['init', '-q', '--bare', remote]);

    repo = path.join(work, 'repo');
    mkdirSync(path.join(repo, 'scripts'), { recursive: true });
    mkdirSync(path.join(repo, 'supabase'));
    gitOk(repo, ['init', '-q', '-b', 'main']);
    copyFileSync(path.join(SCRIPTS_DIR, 'setup-hooks.sh'), path.join(repo, 'scripts', 'setup-hooks.sh'));
    copyFileSync(
      path.join(SCRIPTS_DIR, 'check-seed-diff.mjs'),
      path.join(repo, 'scripts', 'check-seed-diff.mjs'),
    );
    // フックの本体（git で管理するファイル）もコミットしておく
    mkdirSync(path.join(repo, 'scripts', 'hooks'));
    writeExec(path.join(repo, BODY_REL), readFileSync(path.join(SCRIPTS_DIR, 'hooks', 'pre-push'), 'utf8'));
    writeExec(path.join(repo, 'scripts', 'dump-seed.sh'), STUB_DUMP);
    writeFileSync(path.join(repo, 'supabase', 'seed.sql'), INITIAL_SEED);
    // 構造の照合（Issue #214）は HEAD の supabase/config.toml が無いと比べない
    writeFileSync(path.join(repo, 'supabase', 'config.toml'), CONFIG_TOML);
    writeFileSync(path.join(repo, 'README.md'), 'readme\n');
    gitOk(repo, ['add', '.']);
    gitOk(repo, ['commit', '-q', '-m', 'init']);
    gitOk(repo, ['remote', 'add', 'origin', remote]);
  });

  afterEach(() => {
    // push の後にも，フックや git が切り離して動かすプロセス（git commit が起動する
    // git maintenance run --auto --detach，時間切れで止めた偽の supabase の子の cp 等）が
    // 少しの間 work の中を触ることがある．消している最中にファイルが増減すると ENOTEMPTY 等で
    // 失敗しうるため，少し待って消し直す（Issue #250）
    rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
}

export function setupHooks(cwd = repo) {
  return spawnSync('bash', ['scripts/setup-hooks.sh'], {
    cwd,
    env: baseEnv,
    encoding: 'utf8',
    timeout: 30000,
  });
}

export function push(cwd = repo, extraEnv = {}, branch = 'main') {
  const r = git(cwd, ['push', '-q', 'origin', `HEAD:refs/heads/${branch}`], extraEnv);
  return { ...r, output: r.stdout + r.stderr };
}

export const head = (cwd = repo) => gitOk(cwd, ['rev-parse', 'HEAD']);
export const remoteHead = (branch = 'main') => {
  const r = git(remote, ['rev-parse', '--verify', '-q', `refs/heads/${branch}`]);
  return r.status === 0 ? r.stdout.trim() : null;
};
export const seedIn = (dir = repo) => readFileSync(path.join(dir, 'supabase', 'seed.sql'), 'utf8');
export const seedAtHead = (cwd = repo) => gitOk(cwd, ['show', 'HEAD:supabase/seed.sql']) + '\n';
export const dumpCalled = () => existsSync(path.join(work, 'dump.log'));
export const claudeCalled = () => existsSync(path.join(work, 'claude.log'));
export const seedDirty = (cwd = repo) => git(cwd, ['diff', '--quiet', 'HEAD', '--', 'supabase/seed.sql']).status !== 0;
export const dockerExecCalled = () => existsSync(path.join(work, 'docker-exec.log'));
export const supabaseCalled = () => existsSync(path.join(work, 'supabase.log'));
export const supabaseCalls = () =>
  supabaseCalled() ? readFileSync(path.join(work, 'supabase.log'), 'utf8').trim().split('\n') : [];
/** 偽の supabase に渡された --workdir の値 */
export const supabaseWorkdir = () => readFileSync(path.join(work, 'supabase-workdir.log'), 'utf8').trim();
/** 偽の supabase が呼ばれた時点の --workdir の中身（の写し） */
export const workdirCopy = () => path.join(work, 'supabase-workdir-copy');
/** フックが TMPDIR に残した一時ディレクトリ（pre-push-schema.*） */
export const leftSchemaTmp = () => readdirSync(path.join(work, 'tmp')).filter((n) => n.startsWith('pre-push-schema.'));
export const dockerRmCalls = () =>
  existsSync(path.join(work, 'docker-rm.log'))
    ? readFileSync(path.join(work, 'docker-rm.log'), 'utf8').trim().split('\n')
    : [];
export const dockerPsFilterCalls = () =>
  existsSync(path.join(work, 'docker-ps-filter.log'))
    ? readFileSync(path.join(work, 'docker-ps-filter.log'), 'utf8').trim().split('\n')
    : [];

/** 任意の引数で git push する（フックは通す） */
export function pushArgs(args, cwd = repo, extraEnv = {}) {
  const r = git(cwd, ['push', '-q', 'origin', ...args], extraEnv);
  return { ...r, output: r.stdout + r.stderr };
}

/** supabase/migrations/ にファイルを置く（commit が真ならコミットまでする） */
export function addMigrations(names, { commit = true, cwd = repo } = {}) {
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
export function expectSeedUntouched(before, cwd = repo) {
  expect(head(cwd)).toBe(before);
  expect(gitOk(cwd, ['log', '-1', '--format=%s'])).not.toBe(SEED_COMMIT_MSG);
  expect(seedIn(cwd)).toBe(INITIAL_SEED);
  expect(seedDirty(cwd)).toBe(false);
  expect(dumpCalled()).toBe(false);
  expect(claudeCalled()).toBe(false);
}
