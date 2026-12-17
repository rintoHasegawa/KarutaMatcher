// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import {
  checkMigrations,
  compareVersions,
  findDuplicateVersions,
  findOutdatedMigrations,
  formatReport,
  formatVersion,
  listMigrations,
  parseArgs,
  parseMigrationVersion,
  suggestVersions,
} from './check-migrations.mjs';

// scripts/check-migrations.mjs（Issue #234）を仕様に基づいて検証する．
// - 版（ファイル名の先頭の数字）の重なりは head と base を合わせた一覧（マージ結果）で見る
// - head で足した（base に無い）ファイルの版が base の最新の版以前なら逆転
// - 問題があれば理由と直し方を表示して終了コード 1．問題なしは 0．head が読めない・引数の誤りは 2．
//   base が読めないときは警告して重なりだけ確かめる．--github で ::error 注釈
// - 改名先の版の提案は UTC の YYYYMMDDHHMMSS で，既存の最新以前にならない
// CLI は一時ディレクトリの Git リポジトリで実行する（実リポジトリには触れない）．

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, 'check-migrations.mjs');
const M = (name) => `supabase/migrations/${name}`;

describe('parseMigrationVersion: ファイル名から版を取り出す', () => {
  test.each([
    ['20260101000000_init.sql', '20260101000000'],
    ['supabase/migrations/20261217010000_team_matches.sql', '20261217010000'],
    ['1_a.sql', '1'],
    ['20260101000000_a_b_c.sql', '20260101000000'],
  ])('%s → %s', (file, version) => {
    expect(parseMigrationVersion(file)).toBe(version);
  });

  test.each([
    'README.md',
    '20260101000000_init.txt',
    '20260101000000.sql',
    'init_20260101000000.sql',
    'abc_init.sql',
    '.gitkeep',
    'supabase/migrations/',
  ])('%s はマイグレーションではない（null）', (file) => {
    expect(parseMigrationVersion(file)).toBeNull();
  });
});

describe('compareVersions: 版を数として比べる', () => {
  test('桁数が違っても数として比べる', () => {
    expect(compareVersions('9', '10')).toBe(-1);
    expect(compareVersions('10', '9')).toBe(1);
  });

  test('同じ版は 0', () => {
    expect(compareVersions('20260101000000', '20260101000000')).toBe(0);
  });

  test('14 桁の版どうし', () => {
    expect(compareVersions('20260101000000', '20260101000001')).toBe(-1);
  });
});

describe('listMigrations: マイグレーションだけを版の昇順に並べる', () => {
  test('マイグレーション以外を除き，版の昇順に並べる', () => {
    expect(
      listMigrations([M('300_c.sql'), M('README.md'), M('100_a.sql'), M('200_b.sql')]),
    ).toEqual([
      { file: M('100_a.sql'), version: '100' },
      { file: M('200_b.sql'), version: '200' },
      { file: M('300_c.sql'), version: '300' },
    ]);
  });

  test('同じファイルは 1 つにまとめる', () => {
    expect(listMigrations([M('100_a.sql'), M('100_a.sql')])).toHaveLength(1);
  });
});

describe('findDuplicateVersions: 版の重なり', () => {
  test('同じ版のファイルが 2 つあれば重なり', () => {
    const dups = findDuplicateVersions(listMigrations([M('100_a.sql'), M('100_b.sql'), M('200_c.sql')]));
    expect(dups).toHaveLength(1);
    expect(dups[0].version).toBe('100');
    expect(dups[0].files).toEqual(expect.arrayContaining([M('100_a.sql'), M('100_b.sql')]));
  });

  test('重なりが無ければ空', () => {
    expect(findDuplicateVersions(listMigrations([M('100_a.sql'), M('200_b.sql')]))).toEqual([]);
  });
});

describe('findOutdatedMigrations: 版の逆転', () => {
  const base = [M('100_a.sql'), M('200_b.sql')];

  test('base に無いファイルの版が base の最新より古ければ逆転', () => {
    const r = findOutdatedMigrations([...base, M('150_x.sql')], base);
    expect(r.latest?.version).toBe('200');
    expect(r.outdated.map((m) => m.file)).toEqual([M('150_x.sql')]);
  });

  test('base の最新と同じ版（別名）も逆転（「以前」は最新を含む）', () => {
    const r = findOutdatedMigrations([...base, M('200_x.sql')], base);
    expect(r.outdated.map((m) => m.file)).toEqual([M('200_x.sql')]);
  });

  test('base の最新より新しければ逆転ではない', () => {
    const r = findOutdatedMigrations([...base, M('201_x.sql')], base);
    expect(r.outdated).toEqual([]);
    expect(r.added.map((m) => m.file)).toEqual([M('201_x.sql')]);
  });

  test('base にあるファイルは足したものとみなさない（古くても逆転ではない）', () => {
    const r = findOutdatedMigrations(base, base);
    expect(r.added).toEqual([]);
    expect(r.outdated).toEqual([]);
  });

  test('base にマイグレーションが無ければ逆転は無い', () => {
    const r = findOutdatedMigrations([M('1_x.sql')], []);
    expect(r.latest).toBeNull();
    expect(r.outdated).toEqual([]);
  });
});

describe('checkMigrations: 重なりと逆転', () => {
  const base = [M('100_a.sql'), M('200_b.sql')];

  test('問題が無ければ ok', () => {
    const r = checkMigrations({ headFiles: [...base, M('300_c.sql')], baseFiles: base });
    expect(r.ok).toBe(true);
    expect(r.duplicates).toEqual([]);
    expect(r.outdated).toEqual([]);
  });

  test('head と base を合わせた一覧で重なりを見る（head にだけ無いファイルとの重なりも見つける）', () => {
    // head は base の 300_main を取り込んでいないが，マージすると 300 が重なる
    const r = checkMigrations({
      headFiles: [...base, M('300_mine.sql')],
      baseFiles: [...base, M('300_main.sql')],
    });
    expect(r.ok).toBe(false);
    expect(r.duplicates.map((d) => d.version)).toEqual(['300']);
    const files = r.duplicates[0].files;
    expect(files).toEqual(
      expect.arrayContaining([
        { file: M('300_mine.sql'), inBase: false },
        { file: M('300_main.sql'), inBase: true },
      ]),
    );
  });

  test('head と base の両方にある同じファイルは重なりとみなさない', () => {
    const r = checkMigrations({ headFiles: base, baseFiles: base });
    expect(r.ok).toBe(true);
  });

  test('逆転だけでも ok ではない', () => {
    const r = checkMigrations({ headFiles: [...base, M('150_x.sql')], baseFiles: base });
    expect(r.ok).toBe(false);
    expect(r.duplicates).toEqual([]);
    expect(r.outdated.map((m) => m.file)).toEqual([M('150_x.sql')]);
  });

  test('base が無い（null）ときは重なりだけを確かめ，逆転は見ない', () => {
    expect(checkMigrations({ headFiles: [M('100_a.sql'), M('50_x.sql')] }).ok).toBe(true);
    const r = checkMigrations({ headFiles: [M('100_a.sql'), M('100_b.sql')], baseFiles: null });
    expect(r.ok).toBe(false);
    expect(r.checkedBase).toBe(false);
    expect(r.duplicates.map((d) => d.version)).toEqual(['100']);
  });

  test('マイグレーションが 1 つも無ければ ok', () => {
    expect(checkMigrations({ headFiles: [], baseFiles: [] }).ok).toBe(true);
  });
});

describe('formatVersion: UTC の YYYYMMDDHHMMSS', () => {
  test('UTC で 14 桁にする（0 埋め）', () => {
    expect(formatVersion(new Date(Date.UTC(2026, 0, 2, 3, 4, 5)))).toBe('20260102030405');
  });

  test('ローカルの時刻帯ではなく UTC を使う（日本時間 9 時は UTC 0 時）', () => {
    expect(formatVersion(new Date('2026-12-17T09:00:00+09:00'))).toBe('20261217000000');
  });
});

describe('suggestVersions: 改名先の版の提案', () => {
  const now = new Date(Date.UTC(2026, 11, 17, 12, 34, 56));

  test('既定は今の時刻（UTC）の版', () => {
    expect(suggestVersions(1, { now })).toEqual(['20261217123456']);
  });

  test('今の時刻が既存の最新以前なら，最新より新しい版にする', () => {
    const [v] = suggestVersions(1, { after: '20261231000000', now });
    expect(compareVersions(v, '20261231000000')).toBe(1);
    expect(v).toMatch(/^\d{14}$/);
  });

  test('今の時刻が既存の最新と同じでも，最新より新しい版にする', () => {
    const [v] = suggestVersions(1, { after: '20261217123456', now });
    expect(compareVersions(v, '20261217123456')).toBe(1);
  });

  test('複数の候補は互いに重ならず，すべて最新より新しい', () => {
    const vs = suggestVersions(3, { after: '20261231000000', now });
    expect(new Set(vs).size).toBe(3);
    for (const v of vs) expect(compareVersions(v, '20261231000000')).toBe(1);
  });

  test('0 個なら空', () => {
    expect(suggestVersions(0, { now })).toEqual([]);
  });
});

describe('formatReport: 理由と直し方', () => {
  const now = new Date(Date.UTC(2026, 11, 17, 12, 34, 56));
  const base = [M('20261201000000_a.sql'), M('20261210000000_b.sql')];

  /** レポートの git mv の行から改名先の版を取り出す */
  const renamedVersions = (lines) =>
    lines
      .filter((l) => l.includes('git mv'))
      .map((l) => l.trim().split(/\s+/).pop())
      .map((f) => parseMigrationVersion(f));

  test('問題が無ければ空', () => {
    expect(formatReport(checkMigrations({ headFiles: base, baseFiles: base }), { now })).toEqual([]);
  });

  test('重なり: 版・ファイル・直し方（git mv・supabase migration new・npm run db:sync）を表示する', () => {
    const result = checkMigrations({
      headFiles: [...base, M('20261210000000_mine.sql')],
      baseFiles: base,
    });
    const lines = formatReport(result, { baseLabel: 'origin/main', now });
    const text = lines.join('\n');
    expect(text).toContain('20261210000000');
    expect(text).toContain('schema_migrations_pkey');
    expect(text).toContain(M('20261210000000_mine.sql'));
    expect(text).toContain('origin/main');
    expect(text).toContain('supabase migration new');
    expect(text).toContain('npm run db:sync');
    // base にある方ではなく，足した方を改名する
    const mv = lines.filter((l) => l.includes('git mv'));
    expect(mv).toHaveLength(1);
    expect(mv[0]).toContain(`git mv ${M('20261210000000_mine.sql')} supabase/migrations/`);
    expect(mv[0]).toMatch(/_mine\.sql$/);
    expect(mv[0]).not.toContain('_b.sql');
  });

  test('逆転: base の最新の版と，改名すべきファイルを表示する', () => {
    const result = checkMigrations({
      headFiles: [...base, M('20261205000000_old.sql')],
      baseFiles: base,
    });
    const lines = formatReport(result, { baseLabel: 'origin/main', now });
    const text = lines.join('\n');
    expect(text).toContain('20261210000000');
    expect(text).toContain(M('20261205000000_old.sql'));
    expect(text).toMatch(new RegExp(`git mv ${M('20261205000000_old.sql')} supabase/migrations/\\d{14}_old\\.sql`));
    expect(text).toContain('supabase migration new');
    expect(text).toContain('npm run db:sync');
  });

  test('改名先の版は UTC の今の時刻（14 桁）で，既存の最新より新しい', () => {
    const result = checkMigrations({
      headFiles: [...base, M('20261205000000_old.sql')],
      baseFiles: base,
    });
    expect(renamedVersions(formatReport(result, { now }))).toEqual(['20261217123456']);
  });

  test('now が既存の最新以前でも，改名先は既存の最新より新しい（base の最新）', () => {
    const result = checkMigrations({
      headFiles: [...base, M('20261205000000_old.sql')],
      baseFiles: base,
    });
    const past = new Date(Date.UTC(2026, 0, 1));
    const [v] = renamedVersions(formatReport(result, { now: past }));
    expect(compareVersions(v, '20261210000000')).toBe(1);
  });

  test('now が既存の最新以前でも，改名先は既存のどの版（head で足した新しい版を含む）より新しい', () => {
    // head が base より新しい版のファイルも足しているとき，改名先がそれ以前・同じにならない
    const result = checkMigrations({
      headFiles: [...base, M('20261205000000_old.sql'), M('20261220000000_newer.sql')],
      baseFiles: base,
    });
    const past = new Date(Date.UTC(2026, 0, 1));
    const vs = renamedVersions(formatReport(result, { now: past }));
    expect(vs).toHaveLength(1);
    expect(compareVersions(vs[0], '20261220000000')).toBe(1);
  });

  test('改名先の版が head の既存のファイルの版と重ならない', () => {
    // base の最新 + 1 の版のファイルを head が既に足しているとき，それと同じ版を提案しない
    const result = checkMigrations({
      headFiles: [...base, M('20261205000000_old.sql'), M('20261210000001_next.sql')],
      baseFiles: base,
    });
    const past = new Date(Date.UTC(2026, 0, 1));
    const vs = renamedVersions(formatReport(result, { now: past }));
    expect(vs).toHaveLength(1);
    expect(vs[0]).not.toBe('20261210000001');
  });

  test('base が無いときの重なり: 改名先は既存のどの版より新しい', () => {
    const result = checkMigrations({
      headFiles: [M('100_a.sql'), M('100_b.sql'), M('20261220000000_c.sql')],
    });
    const past = new Date(Date.UTC(2026, 0, 1));
    const lines = formatReport(result, { now: past });
    const vs = renamedVersions(lines);
    expect(vs).toHaveLength(1);
    expect(compareVersions(vs[0], '20261220000000')).toBe(1);
  });

  test('重なりと逆転を兼ねるファイルは 1 回だけ改名を案内し，複数の改名先は重ならない', () => {
    const result = checkMigrations({
      headFiles: [...base, M('20261210000000_dup.sql'), M('20261205000000_old.sql')],
      baseFiles: base,
    });
    const lines = formatReport(result, { now });
    const mv = lines.filter((l) => l.includes('git mv'));
    expect(mv).toHaveLength(2);
    expect(mv.filter((l) => l.includes('_dup.sql'))).toHaveLength(1);
    const vs = renamedVersions(lines);
    expect(new Set(vs).size).toBe(2);
    for (const v of vs) expect(compareVersions(v, '20261210000000')).toBe(1);
  });

  test('now を渡すと決定的', () => {
    const result = checkMigrations({
      headFiles: [...base, M('20261205000000_old.sql')],
      baseFiles: base,
    });
    expect(formatReport(result, { now })).toEqual(formatReport(result, { now }));
  });
});

describe('parseArgs: 引数', () => {
  test('引数なし', () => {
    expect(parseArgs([])).toEqual({ head: null, base: null, github: false });
  });

  test('--head・--base・--github', () => {
    expect(parseArgs(['--head', 'HEAD', '--base', 'HEAD^1', '--github'])).toEqual({
      head: 'HEAD',
      base: 'HEAD^1',
      github: true,
    });
  });

  test.each([[['--head']], [['--base']], [['--head', '--github']], [['--head', '']], [['--foo']], [['x']]])(
    '%j は誤り',
    (argv) => {
      expect(parseArgs(argv).error).toBeTruthy();
    },
  );
});

// ---- CLI ----

let work;
let repo;
let env;

function git(args) {
  const r = spawnSync('git', args, { cwd: repo, env, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
}

function addFiles(names) {
  mkdirSync(path.join(repo, 'supabase', 'migrations'), { recursive: true });
  for (const n of names) writeFileSync(path.join(repo, 'supabase', 'migrations', n), `-- ${n}\n`);
}

function commit(names, msg = 'c') {
  addFiles(names);
  git(['add', '-A']);
  git(['commit', '-q', '--allow-empty', '-m', msg]);
  return git(['rev-parse', 'HEAD']);
}

function run(args, cwd = repo) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd, env, encoding: 'utf8', timeout: 30000 });
  return { ...r, output: r.stdout + r.stderr };
}

describe('CLI', () => {
  beforeEach(() => {
    work = mkdtempSync(path.join(os.tmpdir(), 'check-migrations-'));
    repo = path.join(work, 'repo');
    mkdirSync(repo);
    writeFileSync(
      path.join(work, 'gitconfig'),
      '[user]\n\tname = Test\n\temail = test@example.invalid\n[commit]\n\tgpgsign = false\n[init]\n\tdefaultBranch = main\n',
    );
    env = {};
    for (const [k, v] of Object.entries(process.env)) if (!k.startsWith('GIT_')) env[k] = v;
    env.GIT_CONFIG_GLOBAL = path.join(work, 'gitconfig');
    env.GIT_CONFIG_NOSYSTEM = '1';
    git(['init', '-q', '-b', 'main']);
  });

  afterEach(() => {
    rmSync(work, { recursive: true, force: true });
  });

  test('問題なし（--head/--base）: 終了コード 0', () => {
    const base = commit(['100_a.sql', '200_b.sql']);
    const head = commit(['300_c.sql']);
    const r = run(['--head', head, '--base', base]);
    expect(r.status).toBe(0);
    expect(r.stdout).not.toContain('::error');
  });

  test('重なり（--head/--base）: 理由と直し方を表示して終了コード 1', () => {
    const base = commit(['100_a.sql', '200_b.sql']);
    const head = commit(['200_mine.sql']);
    const r = run(['--head', head, '--base', base]);
    expect(r.status).toBe(1);
    expect(r.output).toContain('200');
    expect(r.output).toContain('supabase/migrations/200_mine.sql');
    expect(r.output).toContain('git mv supabase/migrations/200_mine.sql');
    expect(r.output).toContain('supabase migration new');
    expect(r.output).toContain('npm run db:sync');
  });

  test('base 側にだけあるファイルとの重なり（マージすると重なる）も見つける', () => {
    const root = commit(['100_a.sql']);
    git(['switch', '-q', '-c', 'feature']);
    const head = commit(['300_mine.sql']);
    git(['switch', '-q', 'main']);
    const base = commit(['300_main.sql']);
    expect(root).toBeTruthy();
    const r = run(['--head', head, '--base', base]);
    expect(r.status).toBe(1);
    expect(r.output).toContain('300_mine.sql');
    expect(r.output).toContain('300_main.sql');
  });

  test('逆転（--head/--base）: 終了コード 1', () => {
    const root = commit(['100_a.sql']);
    git(['switch', '-q', '-c', 'feature']);
    const head = commit(['150_mine.sql']);
    git(['switch', '-q', 'main']);
    const base = commit(['200_main.sql']);
    expect(root).toBeTruthy();
    const r = run(['--head', head, '--base', base]);
    expect(r.status).toBe(1);
    expect(r.output).toContain('150_mine.sql');
    expect(r.output).toContain('git mv supabase/migrations/150_mine.sql');
  });

  test('--github: 重なり・逆転に ::error 注釈を出す', () => {
    const root = commit(['100_a.sql']);
    git(['switch', '-q', '-c', 'feature']);
    const head = commit(['150_mine.sql', '100_dup.sql']);
    git(['switch', '-q', 'main']);
    const base = commit(['200_main.sql']);
    expect(root).toBeTruthy();
    const r = run(['--head', head, '--base', base, '--github']);
    expect(r.status).toBe(1);
    const errors = r.stdout.split('\n').filter((l) => l.startsWith('::error'));
    expect(errors.length).toBeGreaterThanOrEqual(2);
    expect(errors.some((l) => l.includes('100'))).toBe(true);
    expect(errors.some((l) => l.includes('150_mine.sql'))).toBe(true);
  });

  test('--github なしでは注釈を出さない', () => {
    const base = commit(['100_a.sql']);
    const head = commit(['100_b.sql']);
    const r = run(['--head', head, '--base', base]);
    expect(r.status).toBe(1);
    expect(r.output).not.toContain('::error');
  });

  test('HEAD と HEAD^1 を rev として使える（CI と同じ指定）', () => {
    commit(['100_a.sql']);
    commit(['50_old.sql']);
    const r = run(['--head', 'HEAD', '--base', 'HEAD^1', '--github']);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('::error');
  });

  test('base が読めない（HEAD^1 が無い等）: 警告して重なりだけを確かめる（問題なしなら 0）', () => {
    commit(['200_a.sql', '100_b.sql']); // 根のコミット．逆転は確かめようがない
    const r = run(['--head', 'HEAD', '--base', 'HEAD^1', '--github']);
    expect(r.status).toBe(0);
    expect(r.output).toContain('警告');
    expect(r.stdout).toContain('::warning');
  });

  test('base が読めないときも重なりは見つける（終了コード 1）', () => {
    commit(['100_a.sql', '100_b.sql']);
    const r = run(['--head', 'HEAD', '--base', 'origin/main']);
    expect(r.status).toBe(1);
    expect(r.output).toContain('警告');
    expect(r.output).toContain('100_b.sql');
  });

  test('head が読めない: 終了コード 2', () => {
    commit(['100_a.sql']);
    const r = run(['--head', 'no-such-rev', '--base', 'HEAD']);
    expect(r.status).toBe(2);
  });

  test.each([[['--head']], [['--bogus']], [['--base', '--github']]])('引数の誤り %j: 終了コード 2', (args) => {
    commit(['100_a.sql']);
    expect(run(args).status).toBe(2);
  });

  test('引数なし: 作業ツリーの重なりを確かめる（未コミットのファイルも対象）', () => {
    commit(['100_a.sql']);
    expect(run([]).status).toBe(0);
    addFiles(['100_b.sql']);
    const r = run([]);
    expect(r.status).toBe(1);
    expect(r.output).toContain('100_b.sql');
  });

  test('引数なし: supabase/migrations/ が無ければ 0', () => {
    commit([]);
    expect(run([]).status).toBe(0);
  });

  test('--head のコミットのファイル一覧を使い，作業ツリーの変更は見ない', () => {
    const base = commit(['100_a.sql']);
    const head = commit(['200_b.sql']);
    addFiles(['200_c.sql']); // 未コミットの重なり
    expect(run(['--head', head, '--base', base]).status).toBe(0);
  });

  test('base にあるファイルを head が残しているだけなら問題なし（古い版でも逆転ではない）', () => {
    const base = commit(['100_a.sql', '200_b.sql']);
    const head = commit([]);
    expect(run(['--head', head, '--base', base]).status).toBe(0);
  });

  test('import しただけでは実行されない', () => {
    const r = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', `import(${JSON.stringify(SCRIPT)}).then(() => console.log('imported'))`],
      { cwd: repo, env, encoding: 'utf8', timeout: 30000 },
    );
    expect(r.status).toBe(0);
    expect(r.stdout.trim()).toBe('imported');
  });
});
