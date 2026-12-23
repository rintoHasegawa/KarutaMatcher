// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import {
  affectsDbTest,
  affectsHooksTest,
  affectsSmoke,
  decideJobs,
  formatOutputs,
  isDocOnly,
  parseFileList,
  unquoteGitPath,
} from './ci-changes.mjs';

// CI の変更ファイル判定（Issue #205）を仕様に沿って検証する．
//   test:    ドキュメントだけの変更（docs/**・ルートの *.md・.claude/**/*.md・LICENSE）ならスキップ
//   db-test: supabase/**・package.json・package-lock.json・vitest.config.ts・tsconfig.json・
//            src/test-utils/**・.github/workflows/ci.yml・判定スクリプト・
//            イメージの先読みスクリプト（Issue #327）・.devcontainer/post-create.sh
//            が変わったときだけ実行
//   フックのテスト（hooks_test．Issue #315）: scripts/**・src/test-utils/**・package.json・package-lock.json・
//            vitest.config.ts・tsconfig.json・.github/workflows/ci.yml が変わったときだけ実行．
//            hooks-test ジョブで実行する（Issue #330）．ドキュメントは対象に含まれないため，hooks_test が true なら test も必ず true
//   smoke（ブラウザのスモーク．Issue #319）: 画面の動作に影響しうる変更（src/**・public/**・supabase/**・
//            scripts/browser-verify/**・依存・ビルドの設定・ci.yml・判定スクリプト・
//            イメージの先読みスクリプト・.devcontainer/post-create.sh）
//            のときだけ実行．テストだけの変更（*.test.*・src/test-utils/**・supabase/tests/**）ではスキップ
//   判定できない（差分が空・--all）ときは全ジョブを実行する

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, 'ci-changes.mjs');

describe('isDocOnly: ドキュメントだけの変更か', () => {
  test.each([
    'docs/04_SPEC/SPEC_01_アーキテクチャ設計.md',
    'docs/PROGRESS.md',
    'docs/images/diagram.png',
    'README.md',
    'CLAUDE.md',
    'PRIVACY.md',
    '.claude/rules/testing.md',
    '.claude/skills/implement/SKILL.md',
    '.claude/agents/tester.md',
    'LICENSE',
  ])('%s はドキュメント', (file) => {
    expect(isDocOnly(file)).toBe(true);
  });

  test.each([
    // アプリが読む .md はドキュメント扱いしない
    'src/features/help/content/guide.md',
    'src/app/page.tsx',
    'supabase/migrations/20260101000000_init.sql',
    'supabase/README.md',
    'scripts/README.md',
    // .claude/ 配下の .md 以外（hooks 等）は lint・テストの対象
    '.claude/hooks/guard.mjs',
    '.claude/hooks/guard.test.mjs',
    '.claude/settings.json',
    '.claude/repo-access.json',
    'package.json',
    '.github/workflows/ci.yml',
    'LICENSE.txt',
    'README.mdx',
    'notes.txt',
  ])('%s はドキュメントではない', (file) => {
    expect(isDocOnly(file)).toBe(false);
  });
});

describe('affectsDbTest: db-test に影響する変更か', () => {
  test.each([
    'supabase/migrations/20260101000000_init.sql',
    'supabase/seed.sql',
    'supabase/config.toml',
    'supabase/tests/rls.test.ts',
    'package.json',
    'package-lock.json',
    'vitest.config.ts',
    'tsconfig.json',
    'src/test-utils/setup.ts',
    'src/test-utils/nested/helper.ts',
    '.github/workflows/ci.yml',
    'scripts/ci-changes.mjs',
    'scripts/check-migrations.mjs',
    'scripts/ci-prefetch-images.mjs',
    '.devcontainer/post-create.sh',
  ])('%s は db-test に影響する', (file) => {
    expect(affectsDbTest(file)).toBe(true);
  });

  test.each([
    'src/app/page.tsx',
    'src/features/help/content/guide.md',
    'docs/PROGRESS.md',
    'README.md',
    '.claude/hooks/guard.mjs',
    '.github/workflows/release.yml',
    '.github/workflows/ci.test.ts',
    'scripts/check-seed-diff.mjs',
    'scripts/check-migrations.test.mjs',
    'scripts/ci-prefetch-images.test.mjs',
    '.devcontainer/devcontainer.json',
    // 前方一致の取り違え（似た名前のファイル・ディレクトリ）
    'src/package.json',
    'packages/package.json',
    'tsconfig.build.json',
    'src/test-utils-extra/foo.ts',
    'supabase-old/seed.sql',
  ])('%s は db-test に影響しない', (file) => {
    expect(affectsDbTest(file)).toBe(false);
  });
});

// フックのテスト（npm run test:hooks）に影響するファイル（Issue #315）
const HOOKS_FILES = [
  'scripts/hooks/pre-push',
  'scripts/setup-hooks.sh',
  'scripts/setup-hooks/helpers.mjs',
  'scripts/setup-hooks/entry.test.mjs',
  'scripts/check-seed-diff.mjs',
  'scripts/check-migrations.mjs',
  'scripts/ci-changes.mjs',
  'scripts/README.md',
  'src/test-utils/setup.ts',
  'src/test-utils/nested/helper.ts',
  'package.json',
  'package-lock.json',
  'vitest.config.ts',
  'tsconfig.json',
  '.github/workflows/ci.yml',
];

describe('affectsHooksTest: フックのテストに影響する変更か（Issue #315）', () => {
  test.each(HOOKS_FILES)('%s はフックのテストに影響する', (file) => {
    expect(affectsHooksTest(file)).toBe(true);
  });

  test.each([
    'src/app/page.tsx',
    'src/lib/scripts/foo.ts',
    'supabase/migrations/20260101000000_init.sql',
    'supabase/seed.sql',
    'docs/PROGRESS.md',
    'docs/scripts/foo.md',
    'README.md',
    '.claude/hooks/guard.mjs',
    '.github/workflows/release.yml',
    '.github/workflows/ci.test.ts',
    '.devcontainer/post-create.sh',
    // 前方一致の取り違え（似た名前のファイル・ディレクトリ）
    'scripts',
    'scripts-old/foo.mjs',
    'src/test-utils-extra/foo.ts',
    'src/package.json',
    'packages/package.json',
    'tsconfig.build.json',
    'vitest.tz-tokyo.config.ts',
  ])('%s はフックのテストに影響しない', (file) => {
    expect(affectsHooksTest(file)).toBe(false);
  });
});

// ブラウザのスモーク（smoke ジョブ）に影響するファイル（Issue #319）
const SMOKE_FILES = [
  'src/app/page.tsx',
  'src/app/api/health/route.ts',
  'src/app/globals.css',
  'src/features/help/content/guide.md',
  'public/logo.png',
  'supabase/migrations/20260101000000_init.sql',
  'supabase/seed.sql',
  'supabase/config.toml',
  'scripts/browser-verify/run.mjs',
  'scripts/browser-verify/session.mjs',
  'scripts/browser-verify/smoke/01-auth.mjs',
  'package.json',
  'package-lock.json',
  'next.config.ts',
  'postcss.config.mjs',
  'tsconfig.json',
  '.github/workflows/ci.yml',
  'scripts/ci-changes.mjs',
  'scripts/ci-prefetch-images.mjs',
  '.devcontainer/post-create.sh',
  // テストのファイル名・置き場所に似ているが，アプリに含まれるもの
  'src/lib/test.ts',
  'src/lib/latest.ts',
  'src/test-utils-extra/foo.ts',
  'src/app/contest.test-data.ts',
];

// Vitest のテストだけに使うファイル（変わっても画面の動作は変わらない）
const TEST_ONLY_FILES = [
  'src/lib/foo.test.ts',
  'src/components/Foo.test.tsx',
  'src/utils/date.tokyo.test.ts',
  'src/test-utils/setup.ts',
  'src/test-utils/nested/helper.ts',
  'supabase/tests/rls.test.ts',
  'supabase/tests/audit-test-helpers.ts',
  'supabase/config.test.ts',
  'scripts/browser-verify/run.test.mjs',
  'scripts/ci-changes.test.mjs',
  'scripts/ci-prefetch-images.test.mjs',
];

describe('affectsSmoke: ブラウザのスモークに影響する変更か（Issue #319）', () => {
  test.each(SMOKE_FILES)('%s はスモークに影響する', (file) => {
    expect(affectsSmoke(file)).toBe(true);
  });

  test.each(TEST_ONLY_FILES)('%s（テストだけに使う）はスモークに影響しない', (file) => {
    expect(affectsSmoke(file)).toBe(false);
  });

  test.each([
    'docs/PROGRESS.md',
    'README.md',
    '.claude/hooks/guard.mjs',
    '.github/workflows/release.yml',
    '.github/workflows/ci.test.ts',
    '.devcontainer/devcontainer.json',
    'scripts/hooks/pre-push',
    'scripts/check-migrations.mjs',
    'vitest.config.ts',
    'eslint.config.mjs',
    // 前方一致の取り違え（似た名前のファイル・ディレクトリ）
    'src-old/page.tsx',
    'supabase-old/seed.sql',
    'scripts/browser-verify-old/run.mjs',
    'packages/package.json',
    'tsconfig.build.json',
  ])('%s はスモークに影響しない', (file) => {
    expect(affectsSmoke(file)).toBe(false);
  });
});

describe('parseFileList: ファイル一覧の読み取り', () => {
  test('1 行 1 件で読み取る', () => {
    expect(parseFileList('a.ts\nb/c.md\n')).toEqual(['a.ts', 'b/c.md']);
  });

  test('空行・前後の空白・CR を除く', () => {
    expect(parseFileList('\n  a.ts  \r\n\r\nb.md\r\n\n')).toEqual(['a.ts', 'b.md']);
  });

  test('空文字列・空白だけなら空配列', () => {
    expect(parseFileList('')).toEqual([]);
    expect(parseFileList('\n \n\r\n')).toEqual([]);
  });
});

describe('unquoteGitPath: git の C スタイルの引用の復号（Issue #216）', () => {
  test.each([
    'docs/PROGRESS.md',
    'docs/02_ENV/ENV_04_開発コマンド.md',
    'src/app/page.tsx',
    '',
  ])('引用されていないパス %j はそのまま返す', (file) => {
    expect(unquoteGitPath(file)).toBe(file);
  });

  test('日本語（3 バイト文字）の 8 進エスケープを UTF-8 として復号する', () => {
    expect(
      unquoteGitPath(
        '"docs/02_ENV/ENV_04_\\351\\226\\213\\347\\231\\272\\343\\202\\263\\343\\203\\236\\343\\203\\263\\343\\203\\211.md"',
      ),
    ).toBe('docs/02_ENV/ENV_04_開発コマンド.md');
  });

  test('4 バイト文字（絵文字）の 8 進エスケープを復号する', () => {
    expect(unquoteGitPath('"docs/\\360\\237\\230\\200.md"')).toBe('docs/\u{1F600}.md');
  });

  test('\\" と \\\\ を復号する', () => {
    expect(unquoteGitPath('"docs/a\\"b.md"')).toBe('docs/a"b.md');
    expect(unquoteGitPath('"docs/a\\\\b.md"')).toBe('docs/a\\b.md');
  });

  test('制御文字のエスケープ（\\t \\n 等）を復号する', () => {
    expect(unquoteGitPath('"docs/a\\tb.md"')).toBe('docs/a\tb.md');
    expect(unquoteGitPath('"docs/a\\nb.md"')).toBe('docs/a\nb.md');
    expect(unquoteGitPath('"a\\a\\b\\v\\f\\r"')).toBe('a\x07\x08\x0b\x0c\r');
  });

  test('未知のエスケープ・末尾の \\ は \\ を残す', () => {
    expect(unquoteGitPath('"docs/a\\qb.md"')).toBe('docs/a\\qb.md');
    expect(unquoteGitPath('"docs/a\\"')).toBe('docs/a\\');
  });

  test('" 1 文字・片側だけの " はそのまま返す', () => {
    expect(unquoteGitPath('"')).toBe('"');
    expect(unquoteGitPath('"docs/a.md')).toBe('"docs/a.md');
    expect(unquoteGitPath('docs/a.md"')).toBe('docs/a.md"');
  });

  test('引用された ASCII だけのパスは引用を外す', () => {
    expect(unquoteGitPath('"docs/a b.md"')).toBe('docs/a b.md');
  });
});

describe('parseFileList: git の引用つきの行', () => {
  test('引用された行を復号し，引用されていない行はそのまま', () => {
    expect(
      parseFileList('.claude/rules/git-conventions.md\n"docs/\\346\\227\\245.md"\n'),
    ).toEqual(['.claude/rules/git-conventions.md', 'docs/日.md']);
  });
});

describe('実際の git の出力から判定する（Issue #216）', () => {
  let repo;

  beforeEach(() => {
    repo = mkdtempSync(path.join(os.tmpdir(), 'ci-changes-git-'));
  });

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true });
  });

  function git(args) {
    const result = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8' });
    if (result.status !== 0) throw new Error(result.stderr);
    return result.stdout;
  }

  /** #241 と同じ構成の変更（日本語名のドキュメントを含む）を持つ 2 コミットのリポジトリを作る */
  function makeRepo() {
    git(['init', '-q']);
    git(['config', 'user.email', 'test@example.test']);
    git(['config', 'user.name', 'test']);
    git(['config', 'core.quotePath', 'true']);
    writeFileSync(path.join(repo, 'README.md'), 'a\n');
    git(['add', '.']);
    git(['commit', '-q', '-m', 'init']);
    for (const file of [
      '.claude/rules/git-conventions.md',
      '.claude/template-overrides.md',
      'docs/02_ENV/ENV_04_開発コマンド.md',
    ]) {
      const full = path.join(repo, file);
      mkdirSync(path.dirname(full), { recursive: true });
      writeFileSync(full, 'x\n');
    }
    git(['add', '.']);
    git(['commit', '-q', '-m', 'docs']);
  }

  test('既定（quotePath=true）の引用つきの出力でもドキュメントだけと判定する', () => {
    makeRepo();
    const out = git(['diff', '--name-only', '--no-renames', 'HEAD^1', 'HEAD']);
    expect(out).toMatch(/^"docs\/02_ENV\/ENV_04_\\/m); // 前提: 引用されている
    expect(parseFileList(out)).toContain('docs/02_ENV/ENV_04_開発コマンド.md');
    expect(decideJobs(parseFileList(out))).toEqual({ test: false, dbTest: false, hooksTest: false, smoke: false });
  });

  test('ci.yml と同じ quotePath=false の出力でもドキュメントだけと判定する', () => {
    makeRepo();
    const out = git(['-c', 'core.quotePath=false', 'diff', '--name-only', '--no-renames', 'HEAD^1', 'HEAD']);
    expect(out).not.toMatch(/"/);
    expect(decideJobs(parseFileList(out))).toEqual({ test: false, dbTest: false, hooksTest: false, smoke: false });
  });
});

describe('decideJobs: 実行するジョブの判定', () => {
  test('#241 相当（日本語名を含むドキュメントだけ．git の引用つき）なら test・db-test・フックのテスト・smoke をすべてスキップ', () => {
    const files = parseFileList(
      [
        '.claude/rules/git-conventions.md',
        '.claude/template-overrides.md',
        '"docs/02_ENV/ENV_04_\\351\\226\\213\\347\\231\\272\\343\\202\\263\\343\\203\\236\\343\\203\\263\\343\\203\\211.md"',
        '',
      ].join('\n'),
    );
    expect(decideJobs(files)).toEqual({ test: false, dbTest: false, hooksTest: false, smoke: false });
  });

  test('引用つきでも supabase/ の日本語名ファイルなら test・db-test・smoke を実行する', () => {
    const files = parseFileList('"supabase/\\346\\227\\245.sql"\n');
    expect(files).toEqual(['supabase/日.sql']);
    expect(decideJobs(files)).toEqual({ test: true, dbTest: true, hooksTest: false, smoke: true });
  });

  test('ドキュメントだけの変更なら test・db-test・フックのテスト・smoke をすべてスキップ', () => {
    expect(decideJobs(['docs/PROGRESS.md', 'README.md', '.claude/rules/testing.md', 'LICENSE'])).toEqual(
      { test: false, dbTest: false, hooksTest: false, smoke: false },
    );
  });

  test('アプリが読む .md（src/ 配下）の変更では test と smoke を実行する', () => {
    expect(decideJobs(['src/features/help/content/guide.md'])).toEqual({
      test: true,
      dbTest: false,
      hooksTest: false,
      smoke: true,
    });
  });

  test('.claude/ の hooks の変更では test を実行する', () => {
    expect(decideJobs(['.claude/hooks/guard.mjs']).test).toBe(true);
  });

  test('アプリのコードだけの変更では test と smoke だけを実行する（フックのテストも動かさない）', () => {
    expect(decideJobs(['src/app/page.tsx', 'docs/PROGRESS.md'])).toEqual({
      test: true,
      dbTest: false,
      hooksTest: false,
      smoke: true,
    });
  });

  test('supabase/ の変更では test・db-test・smoke を実行する（フックのテストは動かさない）', () => {
    expect(decideJobs(['supabase/migrations/20260101000000_init.sql'])).toEqual({
      test: true,
      dbTest: true,
      hooksTest: false,
      smoke: true,
    });
  });

  test('ドキュメントと DB の変更が混ざっていれば test・db-test・smoke を実行する', () => {
    expect(decideJobs(['docs/PROGRESS.md', 'supabase/seed.sql'])).toEqual({
      test: true,
      dbTest: true,
      hooksTest: false,
      smoke: true,
    });
  });

  test.each([
    'package.json',
    'package-lock.json',
    'vitest.config.ts',
    'tsconfig.json',
    'src/test-utils/setup.ts',
    '.github/workflows/ci.yml',
    'scripts/ci-changes.mjs',
    'scripts/check-migrations.mjs',
    'scripts/ci-prefetch-images.mjs',
    '.devcontainer/post-create.sh',
  ])('%s の変更では db-test を実行する', (file) => {
    expect(decideJobs([file]).dbTest).toBe(true);
  });

  test.each(HOOKS_FILES)(
    '%s の変更ではフックのテストと，test（lint・ユニットテスト）を実行する（ドキュメントと混ざっていても）',
    (file) => {
      // フックに関係する変更はコードの変更なので，lint・ユニットテストだけがスキップされることは無い
      expect(decideJobs([file])).toMatchObject({ test: true, hooksTest: true });
      expect(decideJobs(['docs/PROGRESS.md', file, 'README.md'])).toMatchObject({
        test: true,
        hooksTest: true,
      });
    },
  );

  test('フックのスクリプトだけの変更では db-test・smoke は実行しない', () => {
    expect(decideJobs(['scripts/hooks/pre-push'])).toEqual({
      test: true,
      dbTest: false,
      hooksTest: true,
      smoke: false,
    });
  });

  test('アプリの変更にフックの変更が 1 件混ざればフックのテストも実行する', () => {
    expect(decideJobs(['src/app/page.tsx', 'scripts/setup-hooks.sh', 'docs/PROGRESS.md'])).toEqual({
      test: true,
      dbTest: false,
      hooksTest: true,
      smoke: true,
    });
  });

  test.each(SMOKE_FILES)(
    '%s の変更では，ドキュメント・テストの変更と混ざっていても smoke を実行する',
    (file) => {
      expect(decideJobs(['docs/PROGRESS.md', 'src/lib/foo.test.ts', file]).smoke).toBe(true);
    },
  );

  test('テストだけの変更では test は実行し，smoke はスキップする', () => {
    expect(decideJobs(TEST_ONLY_FILES)).toMatchObject({ test: true, smoke: false });
  });

  test('変更ファイルが空（差分が取れなかった可能性）なら全ジョブを実行する', () => {
    expect(decideJobs([])).toEqual({ test: true, dbTest: true, hooksTest: true, smoke: true });
  });
});

describe('formatOutputs: GITHUB_OUTPUT 形式', () => {
  test('test → db_test → hooks_test → smoke の順に 1 行ずつ書く', () => {
    const none = { test: false, dbTest: false, hooksTest: false, smoke: false };
    expect(formatOutputs({ ...none, test: true })).toBe(
      'test=true\ndb_test=false\nhooks_test=false\nsmoke=false\n',
    );
    expect(formatOutputs({ ...none, dbTest: true })).toBe(
      'test=false\ndb_test=true\nhooks_test=false\nsmoke=false\n',
    );
    expect(formatOutputs({ ...none, hooksTest: true })).toBe(
      'test=false\ndb_test=false\nhooks_test=true\nsmoke=false\n',
    );
    expect(formatOutputs({ ...none, smoke: true })).toBe(
      'test=false\ndb_test=false\nhooks_test=false\nsmoke=true\n',
    );
  });
});

describe('CLI', () => {
  let tmp;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(os.tmpdir(), 'ci-changes-'));
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  /** スクリプトを実行する．githubOutput を渡すと GITHUB_OUTPUT を設定する */
  function run({ args = [], input = '', githubOutput } = {}) {
    const env = { ...process.env };
    delete env.GITHUB_OUTPUT;
    if (githubOutput) env.GITHUB_OUTPUT = githubOutput;
    return spawnSync(process.execPath, [SCRIPT, ...args], { input, env, encoding: 'utf8' });
  }

  /** GITHUB_OUTPUT の内容を key=value の対応にする */
  function readOutputs(file) {
    return Object.fromEntries(
      readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => line.split('=')),
    );
  }

  test('標準入力の変更ファイルから判定し GITHUB_OUTPUT に書く（ドキュメントだけ → すべて false）', () => {
    const out = path.join(tmp, 'output');
    writeFileSync(out, '');
    const result = run({ input: 'docs/PROGRESS.md\nREADME.md\n', githubOutput: out });
    expect(result.status).toBe(0);
    expect(readOutputs(out)).toEqual({
      test: 'false',
      db_test: 'false',
      hooks_test: 'false',
      smoke: 'false',
    });
  });

  test('GITHUB_OUTPUT の既存の内容を消さずに追記する', () => {
    const out = path.join(tmp, 'output');
    writeFileSync(out, 'other=1\n');
    const result = run({ input: 'supabase/seed.sql\n', githubOutput: out });
    expect(result.status).toBe(0);
    expect(readOutputs(out)).toEqual({
      other: '1',
      test: 'true',
      db_test: 'true',
      hooks_test: 'false',
      smoke: 'true',
    });
  });

  test('GITHUB_OUTPUT が無ければ標準出力に書く', () => {
    const result = run({ input: 'src/app/page.tsx\n' });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('test=true\ndb_test=false\nhooks_test=false\nsmoke=true\n');
  });

  test('フックのスクリプトの変更なら hooks_test=true を書く（Issue #315）', () => {
    const result = run({ input: 'docs/PROGRESS.md\nscripts/hooks/pre-push\n' });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('test=true\ndb_test=false\nhooks_test=true\nsmoke=false\n');
  });

  test('--all なら標準入力に関係なく全ジョブを実行する', () => {
    const out = path.join(tmp, 'output');
    writeFileSync(out, '');
    const result = run({ args: ['--all'], input: 'docs/PROGRESS.md\n', githubOutput: out });
    expect(result.status).toBe(0);
    expect(readOutputs(out)).toEqual({
      test: 'true',
      db_test: 'true',
      hooks_test: 'true',
      smoke: 'true',
    });
  });

  test('引用つきの日本語名ドキュメントだけならすべて false（Issue #216）', () => {
    const result = run({
      input: '.claude/template-overrides.md\n"docs/\\346\\227\\245.md"\n',
    });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('test=false\ndb_test=false\nhooks_test=false\nsmoke=false\n');
  });

  test('標準入力が空なら全ジョブを実行する（安全側）', () => {
    const result = run({ input: '' });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('test=true\ndb_test=true\nhooks_test=true\nsmoke=true\n');
  });

  test('GITHUB_OUTPUT に書けないときは終了コード 0 以外で失敗する（ジョブを失敗させる）', () => {
    const result = run({
      input: 'docs/PROGRESS.md\n',
      githubOutput: path.join(tmp, 'no-such-dir', 'output'),
    });
    expect(result.status).not.toBe(0);
  });

  test('import しただけでは実行されない（標準入力を待たない）', () => {
    const result = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', `await import(${JSON.stringify(SCRIPT)}); console.log('ok');`],
      { input: '', encoding: 'utf8', timeout: 10000 },
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toBe('ok\n');
  });
});
