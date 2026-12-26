// @vitest-environment node
/**
 * CI ワークフロー（.github/workflows/ci.yml）の回帰テスト
 *
 * フォークからの PR でシークレットが渡らない構成と，PR・main への push で
 * lint・型チェック（lint ジョブ）・ユニットテスト（unit-test ジョブ）・フックのテスト（hooks-test ジョブ）・
 * 個人アプリの確認（personal ジョブ）を並列に実行し，
 * 必須チェックの test ジョブがその結果をまとめる構成，ローカル Supabase での RLS テスト（db-test ジョブ）を
 * 実行する構成，ブラウザのスモーク（smoke ジョブ）をローカル Supabase だけで動かす構成が将来崩れないことを守る．
 * あわせて，.github/workflows/ 配下で supabase/setup-cli を使う全ワークフローの CLI の版が
 * devcontainer（post-create.sh の SUPABASE_VERSION）と揃っていることを守る．
 * YAML パーサーは依存に無いため，コメントを除いたテキストとして検査する．
 */
import { spawnSync } from 'child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs';
import os from 'os';
import path from 'path';

const ciPath = path.resolve(__dirname, 'ci.yml');
const packageJsonPath = path.resolve(__dirname, '../../package.json');
const postCreatePath = path.resolve(__dirname, '../../.devcontainer/post-create.sh');

/** 行コメント（行頭の # と，空白に続く #）を取り除く */
function stripComments(yaml: string): string[] {
  return yaml.split('\n').map((line) => line.replace(/(^|\s)#.*$/, '').replace(/\s+$/, ''));
}

/** トップレベルのキー（インデント 0）の配下の行を返す */
function topLevelBlock(lines: string[], key: string): string[] {
  const start = lines.findIndex((line) => line === `${key}:` || line.startsWith(`${key}: `));
  if (start === -1) return [];
  const block: string[] = [lines[start]];
  for (const line of lines.slice(start + 1)) {
    if (line !== '' && !/^\s/.test(line)) break;
    if (line.trim() !== '') block.push(line);
  }
  return block;
}

/** jobs 配下のジョブ（インデント 2）の行を返す */
function jobBlock(lines: string[], job: string): string[] {
  const jobs = topLevelBlock(lines, 'jobs');
  const start = jobs.findIndex((line) => line === `  ${job}:`);
  if (start === -1) return [];
  const block: string[] = [jobs[start]];
  for (const line of jobs.slice(start + 1)) {
    if (/^ {0,2}\S/.test(line)) break;
    block.push(line);
  }
  return block;
}

/** ジョブ内の steps を 1 ステップずつ（`- ` で始まる行から次の `- ` の前まで）に分けて返す */
function jobSteps(job: string[]): string[][] {
  const start = job.findIndex((line) => /^\s+steps:$/.test(line));
  if (start === -1) return [];
  const stepIndent = job[start + 1]?.match(/^(\s*)-\s/)?.[1];
  if (stepIndent === undefined) return [];
  const steps: string[][] = [];
  for (const line of job.slice(start + 1)) {
    if (line.startsWith(`${stepIndent}- `)) steps.push([line]);
    else if (steps.length > 0) steps[steps.length - 1].push(line);
  }
  return steps;
}

/** ステップのキーの値（`- key: value` または `  key: value`）を返す */
function stepValue(step: string[], key: string): string | undefined {
  for (const line of step) {
    const match = line.match(new RegExp(`^\\s+(?:-\\s+)?${key}:\\s*(.*)$`));
    if (match) return match[1];
  }
  return undefined;
}

/** ジョブ内で，条件を満たす最初のステップの位置（無ければ -1） */
function stepIndex(steps: string[][], predicate: (step: string[]) => boolean): number {
  return steps.findIndex(predicate);
}

const runIs = (command: string) => (step: string[]) => stepValue(step, 'run') === command;
const runStartsWith = (prefix: string) => (step: string[]) =>
  (stepValue(step, 'run') ?? '').startsWith(prefix);
const usesAction = (action: string) => (step: string[]) =>
  (stepValue(step, 'uses') ?? '').startsWith(`${action}@`);

/** 複数行の run（`run: |`）の 1 行として command を実行するステップか（後ろのリダイレクト・|| 等は問わない） */
const runsLine = (command: string) => (step: string[]) =>
  step.some((line) => line.trim() === command || line.trim().startsWith(`${command} `));
/** Supabase のイメージの先読み（Issue #327）を動かすステップか */
const isPrefetch = (step: string[]) => step.join('\n').includes('scripts/ci-prefetch-images.mjs');

/** ステップの run の中身（シェルスクリプト）を返す．1 行の run と `run: |` に対応する */
function runScript(step: string[]): string {
  const start = step.findIndex((line) => /^\s+(?:-\s+)?run:/.test(line));
  if (start === -1) throw new Error('run の無いステップです');
  const value = step[start].replace(/^\s+(?:-\s+)?run:\s*/, '');
  if (value !== '|') return value;
  const keyIndent = step[start].indexOf('run:');
  const body: string[] = [];
  for (const line of step.slice(start + 1)) {
    if (line.trim() !== '' && line.search(/\S/) <= keyIndent) break;
    body.push(line);
  }
  const indent = body[0]?.search(/\S/) ?? 0;
  return `${body.map((line) => line.slice(indent)).join('\n')}\n`;
}

/** ステップの run の各行（前後の空白を除く）．run が無ければ空 */
const commandLines = (step: string[]): string[] =>
  stepValue(step, 'run') === undefined
    ? []
    : runScript(step)
        .split('\n')
        .map((line) => line.trim());
/** supabase start を実行する行（終了コードを受ける `|| ...` は除く） */
const supabaseStartCommand = (step: string[]): string | undefined =>
  commandLines(step)
    .find((line) => /^supabase start\b/.test(line))
    ?.replace(/\s*\|\|.*$/, '');
const startsSupabase = (step: string[]) => supabaseStartCommand(step) !== undefined;

/** ステップの with: / env: の中の「キー: 値」を返す */
function stepMap(step: string[], key: 'with' | 'env'): Record<string, string> {
  const start = step.findIndex((line) => new RegExp(`^\\s+(?:-\\s+)?${key}:$`).test(line));
  if (start === -1) return {};
  const keyIndent = step[start].indexOf(`${key}:`);
  const entries: [string, string][] = [];
  for (const line of step.slice(start + 1)) {
    if (line.trim() === '') continue;
    if (line.search(/\S/) <= keyIndent) break;
    const match = line.match(/^\s+([\w-]+):\s*(.*)$/);
    if (match) entries.push([match[1], match[2]]);
  }
  return Object.fromEntries(entries);
}

/** 値の中の ${{ 式 }} を置き換える．知らない式は，黙って通さず例外にする */
function renderExpressions(value: string, resolve: (expression: string) => string): string {
  return value.replace(/\$\{\{\s*(.*?)\s*\}\}/g, (_, expression: string) => resolve(expression));
}

/** matrix の shard の一覧．台数の計算が狂うため，shard 以外の軸・include・exclude は認めない */
function matrixShards(job: string[]): number[] {
  const start = job.findIndex((line) => /^ {6}matrix:$/.test(line));
  if (start === -1) throw new Error('matrix の無いジョブです');
  const body: string[] = [];
  for (const line of job.slice(start + 1)) {
    if (line.trim() !== '' && line.search(/\S/) <= 6) break;
    if (line.trim() !== '') body.push(line);
  }
  const list = body.length === 1 ? body[0].match(/^ {8}shard:\s*\[([\d,\s]+)\]$/)?.[1] : undefined;
  if (list === undefined) throw new Error(`matrix が shard の一覧だけではありません: ${body.join(' ')}`);
  return list.split(',').map(Number);
}

/** matrix の 1 台分として ${{ 式 }} を置き換える */
function renderForShard(value: string, shard: number, total: number): string {
  return renderExpressions(value, (expression) => {
    const resolved = expression
      .replace(/\bmatrix\.shard\b/g, String(shard))
      .replace(/\bstrategy\.job-total\b/g, String(total));
    const comparison = resolved.match(/^(\d+) == (\d+)$/);
    if (comparison) return String(comparison[1] === comparison[2]);
    if (/^\d+$/.test(resolved)) return resolved;
    throw new Error(`解釈できない式です: ${expression}`);
  });
}

/** run を GitHub Actions の既定と同じ `bash -e` で動かす．PATH の先頭に偽のコマンドを置く */
function runStep(step: string[], cwd: string, env: Record<string, string> = {}) {
  return spawnSync('/bin/bash', ['-e', '-c', runScript(step)], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, PATH: `${path.join(cwd, 'bin')}:${process.env.PATH}`, ...env },
  });
}

/** 偽のコマンドを cwd/bin に置く */
function installFake(cwd: string, name: string, script: string): void {
  mkdirSync(path.join(cwd, 'bin'), { recursive: true });
  const file = path.join(cwd, 'bin', name);
  writeFileSync(file, script);
  chmodSync(file, 0o755);
}

/** 位置がすべて見つかり，昇順に並んでいることを検査する */
function expectInOrder(indices: number[]): void {
  expect(indices.every((index) => index >= 0)).toBe(true);
  expect([...indices].sort((a, b) => a - b)).toEqual(indices);
}

const raw = readFileSync(ciPath, 'utf-8');
const lines = stripComments(raw);
const code = lines.join('\n');
const jobNames = topLevelBlock(lines, 'jobs')
  .filter((line) => /^ {2}\S/.test(line))
  .map((line) => line.trim().replace(/:$/, ''));
const changesSteps = jobSteps(jobBlock(lines, 'changes'));
const lintSteps = jobSteps(jobBlock(lines, 'lint'));
const unitTestSteps = jobSteps(jobBlock(lines, 'unit-test'));
const hooksTestSteps = jobSteps(jobBlock(lines, 'hooks-test'));
const personalSteps = jobSteps(jobBlock(lines, 'personal'));
const testSteps = jobSteps(jobBlock(lines, 'test'));
const dbTestSteps = jobSteps(jobBlock(lines, 'db-test'));
const smokeSteps = jobSteps(jobBlock(lines, 'smoke'));
const allSteps = jobNames.flatMap((job) => jobSteps(jobBlock(lines, job)));
/** 必須チェックの test がまとめるジョブ（Issue #330） */
const GATED_JOBS = ['lint', 'unit-test', 'hooks-test', 'personal'];

describe('ci.yml: トリガー', () => {
  test('pull_request でトリガーされる', () => {
    const on = topLevelBlock(lines, 'on');
    expect(on.some((line) => /^\s+pull_request:/.test(line))).toBe(true);
  });

  test('main への push でトリガーされる', () => {
    const on = topLevelBlock(lines, 'on').join('\n');
    expect(on).toMatch(/^\s+push:\s*\n\s+branches:\s*\n\s+-\s+['"]?main['"]?\s*$/m);
  });

  test('pull_request_target を使わない（フォークの PR にシークレット・書き込み権限が渡るため）', () => {
    expect(code).not.toMatch(/pull_request_target/);
  });

  test('workflow_run を使わない（フォーク由来の実行に特権が渡りうるため）', () => {
    expect(code).not.toMatch(/workflow_run/);
  });
});

describe('ci.yml: シークレット・権限', () => {
  test('secrets を参照しない', () => {
    expect(code).not.toMatch(/secrets\s*\./);
    expect(code).not.toMatch(/secrets\s*\[/);
    expect(code).not.toMatch(/secrets:\s*inherit/);
  });

  test('トップレベルの permissions は contents: read のみ', () => {
    const permissions = topLevelBlock(lines, 'permissions');
    expect(permissions).toEqual(['permissions:', '  contents: read']);
  });

  test('permissions の指定はトップレベルの 1 箇所だけ（ジョブ単位で権限を広げない）', () => {
    const occurrences = lines.filter((line) => /^\s*permissions:/.test(line));
    expect(occurrences).toEqual(['permissions:']);
  });

  test('write 権限・write-all を付与しない', () => {
    expect(code).not.toMatch(/:\s*write\b/);
    expect(code).not.toMatch(/write-all/);
  });

  test('ジョブは changes・lint・unit-test・hooks-test・personal・test・db-test・smoke の 8 本', () => {
    expect(jobNames).toEqual([
      'changes',
      'lint',
      'unit-test',
      'hooks-test',
      'personal',
      'test',
      'db-test',
      'smoke',
    ]);
  });

  test.each([
    ['changes', changesSteps],
    ['lint', lintSteps],
    ['unit-test', unitTestSteps],
    ['hooks-test', hooksTestSteps],
    ['personal', personalSteps],
    ['db-test', dbTestSteps],
    ['smoke', smokeSteps],
  ] as const)('%s に checkout がある', (_job, steps) => {
    expect(steps.filter(usesAction('actions/checkout')).length).toBeGreaterThan(0);
  });

  test('すべての checkout が persist-credentials: false で GITHUB_TOKEN を作業ツリーに残さない', () => {
    const checkoutLines = lines.filter((line) => /uses:\s*actions\/checkout@/.test(line));
    const checkouts = allSteps.filter(usesAction('actions/checkout'));
    // jobSteps の取りこぼしが無いこと（ファイル中の checkout の数とステップの数が一致する）
    expect(checkouts.length).toBe(checkoutLines.length);
    for (const step of checkouts) {
      expect(stepValue(step, 'persist-credentials')).toBe('false');
    }
    const persistFalse = lines.filter((line) => /persist-credentials:\s*false\s*$/.test(line));
    expect(persistFalse.length).toBe(checkoutLines.length);
  });
});

describe('ci.yml: lint・unit-test・hooks-test ジョブ（Issue #330）', () => {
  const UNIT = 'npm run test:unit:main';
  const TOKYO = 'npm run test:tz';

  test.each([
    ['lint', lintSteps, 'npm run lint'],
    ['lint', lintSteps, 'npm run typecheck'],
    ['unit-test', unitTestSteps, UNIT],
    ['unit-test', unitTestSteps, TOKYO],
    ['hooks-test', hooksTestSteps, 'npm run test:hooks'],
    ['personal', personalSteps, 'npm run personal:lint'],
    ['personal', personalSteps, 'npm run personal:typecheck'],
    ['personal', personalSteps, 'npm run personal:test'],
    ['personal', personalSteps, 'npm run personal:build'],
  ] as const)('%s は依存のインストールの後に %3$s を実行する', (_job, steps, command) => {
    const runs = (step: string[]) =>
      commandLines(step).some((line) => line === command || line.startsWith(`${command} `));
    expectInOrder([stepIndex(steps, runIs('npm ci')), stepIndex(steps, runs)]);
  });

  test.each(['npm run lint', 'npm run typecheck'])('%s を条件なしで 1 回だけ実行する', (command) => {
    const steps = lintSteps.filter(runsLine(command));
    expect(steps).toHaveLength(1);
    expect(stepValue(steps[0], 'if')).toBeUndefined();
    expect(code.split('\n').filter((line) => line.includes(command))).toHaveLength(1);
  });

  test('ユニットテストは条件なしで，ワークフロー全体で 1 つのステップだけが実行する', () => {
    const steps = unitTestSteps.filter(runStartsWith(UNIT));
    expect(steps).toHaveLength(1);
    expect(stepValue(steps[0], 'if')).toBeUndefined();
    expect(code.match(/test:unit/g)).toHaveLength(1);
  });

  test('全テスト（npm run test）はどのジョブでも実行しない（RLS テストは db-test で実行する）', () => {
    expect(allSteps.flatMap(commandLines).filter((line) => /^npm (run )?test(\s|$)/.test(line))).toEqual(
      [],
    );
  });

  test('日本時間のテストは，全台のうち 1 台だけで 1 回実行する', () => {
    const steps = unitTestSteps.filter(runIs(TOKYO));
    expect(steps).toHaveLength(1);
    expect(code.match(/test:tz/g)).toHaveLength(1);
    const shards = matrixShards(jobBlock(lines, 'unit-test'));
    const condition = stepValue(steps[0], 'if') ?? 'true';
    const runsOn = shards.filter(
      (shard) => renderForShard(condition, shard, shards.length) === 'true',
    );
    expect(runsOn).toHaveLength(1);
  });

  test.each([...GATED_JOBS, 'test'])('%s とそのステップは continue-on-error・|| true で失敗を隠さない', (job) => {
    expect(jobBlock(lines, job).join('\n')).not.toMatch(/continue-on-error|\|\|\s*true\b/);
  });
});

describe.each([
  ['unit-test', unitTestSteps, 'npm run test:unit:main -- '],
  ['smoke', smokeSteps, 'node scripts/browser-verify/run.mjs --all scripts/browser-verify/smoke '],
] as const)('ci.yml: %s の台の分け方（Issue #330）', (job, steps, command) => {
  const block = jobBlock(lines, job);

  test('2 台以上に分け，片方が失敗してももう片方を止めない（fail-fast: false）', () => {
    expect(matrixShards(block).length).toBeGreaterThanOrEqual(2);
    expect(block.filter((line) => /^ {6}fail-fast:/.test(line))).toEqual(['      fail-fast: false']);
  });

  test('--shard の分母が台数と一致し，1 台目から最後の台までが 1 回ずつ揃う', () => {
    const shards = matrixShards(block);
    const run = stepValue(steps.find(runStartsWith(command)) ?? [], 'run') ?? '';
    const total = shards.length;
    expect(shards.map((shard) => renderForShard(run, shard, total))).toEqual(
      shards.map((_, i) => `${command}--shard=${i + 1}/${total}`),
    );
  });
});

describe('ci.yml: 結果をまとめる必須チェックの test ジョブ（Issue #330）', () => {
  const testJob = jobBlock(lines, 'test');
  const needs = (jobValue(testJob, 'needs') ?? '')
    .replace(/[[\]\s]/g, '')
    .split(',')
    .filter((job) => job !== '');
  const judge = testSteps.find((step) => stepMap(step, 'env').CHANGES_RESULT !== undefined) ?? [];

  type Result = 'success' | 'failure' | 'cancelled' | 'skipped';
  type Context = {
    changes?: Result;
    /** changes の出力（test・hooks_test） */
    outputs?: { test: string; hooks_test: string };
    /** changes 以外のジョブの結果（書かないジョブは success） */
    results?: Record<string, Result>;
  };

  /** env の ${{ needs.* }} を GitHub Actions と同じように埋め，判定のシェルを動かす */
  function judgeWith({
    changes = 'success',
    outputs = { test: 'true', hooks_test: 'true' },
    results = {},
  }: Context) {
    const env = Object.fromEntries(
      Object.entries(stepMap(judge, 'env')).map(([key, value]) => [
        key,
        renderExpressions(value, (expression) => {
          const match = expression.match(/^needs\.([\w-]+)\.(?:(result)|outputs\.(\w+))$/);
          if (!match) throw new Error(`解釈できない式です: ${expression}`);
          const [, job, isResult, output] = match;
          // needs に無いジョブの参照は空文字になる
          if (!needs.includes(job)) return '';
          if (isResult) return job === 'changes' ? changes : (results[job] ?? 'success');
          return job === 'changes' ? ((outputs as Record<string, string>)[output] ?? '') : '';
        }),
      ]),
    );
    return runStep(judge, os.tmpdir(), env);
  }

  const DOCS_ONLY = { test: 'false', hooks_test: 'false' };
  const NO_HOOKS = { test: 'true', hooks_test: 'false' };
  const allResults = (result: Result): Record<string, Result> =>
    Object.fromEntries(GATED_JOBS.map((job) => [job, result]));

  test('必ず動かす（always()．スキップされると成功扱いになる）', () => {
    expect(jobValue(testJob, 'if')).toMatch(/^(\$\{\{ )?always\(\)( \}\})?$/);
    // 判定のステップ自体もスキップさせない
    expect(stepValue(judge, 'if')).toBeUndefined();
  });

  test('matrix にしない（チェックの名前が「test (1)」に変わり，必須チェックが待ちのままになる）', () => {
    expect(testJob.join('\n')).not.toMatch(/^\s+(strategy|matrix):/m);
  });

  test('needs は changes と，別に必須・任意と決めたもの（db-test・smoke）以外の全ジョブ', () => {
    // ジョブを足したときに，test でまとめるか決めずに素通りさせない
    const others = ['changes', 'test', 'db-test', 'smoke'];
    expect([...needs].sort()).toEqual(
      ['changes', ...jobNames.filter((job) => !others.includes(job))].sort(),
    );
    expect([...needs].sort()).toEqual(['changes', ...GATED_JOBS].sort());
  });

  test('needs のジョブと，判定（env と check の行）で見るジョブが一致する', () => {
    const gated = needs.filter((job) => job !== 'changes').sort();
    const inEnv = Object.values(stepMap(judge, 'env'))
      .map((value) => value.match(/needs\.([\w-]+)\.result/)?.[1])
      .filter((job) => job !== undefined && job !== 'changes');
    const inCheck = commandLines(judge)
      .map((line) => line.match(/^check ([\w-]+) /)?.[1])
      .filter((job) => job !== undefined);
    expect([...inEnv].sort()).toEqual(gated);
    expect([...inCheck].sort()).toEqual(gated);
  });

  test.each<[string, Context]>([
    ['全部動いて成功', {}],
    ['ドキュメントだけの変更で全部スキップ', { outputs: DOCS_ONLY, results: allResults('skipped') }],
    ['フックに無関係な変更で hooks-test だけスキップ', { outputs: NO_HOOKS, results: { 'hooks-test': 'skipped' } }],
    ['changes が失敗し，全部動いて成功', { changes: 'failure', outputs: { test: '', hooks_test: '' } }],
    ['changes が判定の後で失敗し，全部動いて成功', { changes: 'failure', outputs: DOCS_ONLY }],
  ])('成功させる: %s', (_name, context) => {
    const result = judgeWith(context);
    expect(result.stdout + result.stderr).not.toContain('::error::');
    expect(result.status).toBe(0);
  });

  test.each(
    GATED_JOBS.flatMap((job) =>
      (['failure', 'cancelled', 'skipped'] as const).map((result) => [job, result] as const),
    ),
  )('失敗させる: 動くはずの %s だけが %s', (job, result) => {
    const judged = judgeWith({ results: { [job]: result } });
    expect(judged.status).toBeGreaterThan(0);
    // どのジョブが原因かを注釈で示す
    const errors = judged.stdout.split('\n').filter((line) => line.startsWith('::error::'));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(`${job} の結果が ${result}`);
  });

  test.each(['failure', 'cancelled'] as const)(
    '失敗させる: フックに無関係な変更で，hooks-test はスキップされたが lint・unit-test が %s',
    (result) => {
      for (const job of ['lint', 'unit-test']) {
        const context = { outputs: NO_HOOKS, results: { 'hooks-test': 'skipped', [job]: result } as const };
        expect(judgeWith(context).status, job).toBeGreaterThan(0);
      }
    },
  );

  test.each(
    (['failure', 'cancelled', 'skipped'] as const).flatMap((changes) =>
      GATED_JOBS.map((job) => [changes, job] as const),
    ),
  )('失敗させる: changes が %s のときに %s がスキップ（判定結果が false でも全ジョブの成功を求める）', (changes, job) => {
    const judged = judgeWith({ changes, outputs: DOCS_ONLY, results: { [job]: 'skipped' } });
    expect(judged.status).toBeGreaterThan(0);
  });

  test.each(['failure', 'cancelled', 'skipped'] as const)(
    '失敗させる: changes が %s で，全ジョブがスキップ（ドキュメントだけの変更と取り違えない）',
    (changes) => {
      const judged = judgeWith({ changes, outputs: DOCS_ONLY, results: allResults('skipped') });
      expect(judged.status).toBeGreaterThan(0);
    },
  );

  test.each([
    ['両方とも空', { test: '', hooks_test: '' }, allResults('skipped')],
    ['test だけ空', { test: '', hooks_test: 'false' }, allResults('skipped')],
    ['hooks_test だけ空', { test: 'true', hooks_test: '' }, { 'hooks-test': 'skipped' }],
  ] as [string, { test: string; hooks_test: string }, Record<string, Result>][])(
    '失敗させる: changes は成功したが出力が空で，ジョブがスキップされた（%s）',
    (_name, outputs, results) => {
      expect(judgeWith({ outputs, results }).status).toBeGreaterThan(0);
    },
  );
});

describe('ci.yml: lint と型チェックの同時実行（Issue #327）', () => {
  // 偽の npm．互いの開始を待ち合わせるため，順番に実行すると相手を待ち切れず 90 で終わる
  const FAKE_NPM = `#!/bin/bash
case "$*" in
  "run lint") me=lint; other=typecheck; status=$FAKE_LINT_STATUS ;;
  "run typecheck") me=typecheck; other=lint; status=$FAKE_TYPECHECK_STATUS ;;
  *) echo "unexpected: npm $*" >&2; exit 91 ;;
esac
: > "$FAKE_DIR/$me.started"
for _ in {1..100}; do
  [ -e "$FAKE_DIR/$other.started" ] && break
  sleep 0.05
done
[ -e "$FAKE_DIR/$other.started" ] || { echo "$other が同時に動いていない" >&2; exit 90; }
echo "$me: stdout"
echo "$me: stderr" >&2
exit "$status"
`;
  const step = lintSteps.find(runsLine('npm run lint')) ?? [];
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'ci-lint-typecheck-'));
    installFake(dir, 'npm', FAKE_NPM);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test.each([
    ['両方成功', 0, 0],
    ['lint だけ失敗', 1, 0],
    ['型チェックだけ失敗', 0, 2],
    ['両方失敗', 1, 2],
  ])('%s: 同時に動かし，両方の出力を出して，失敗があればステップを失敗させる', (_name, lint, typecheck) => {
    const result = runStep(step, dir, {
      FAKE_DIR: dir,
      FAKE_LINT_STATUS: String(lint),
      FAKE_TYPECHECK_STATUS: String(typecheck),
    });
    const output = result.stdout + result.stderr;
    for (const line of ['lint: stdout', 'lint: stderr', 'typecheck: stdout', 'typecheck: stderr']) {
      expect(output).toContain(line);
    }
    // 90（同時に動いていない）・91（想定外の npm の呼び出し）になっていないこと
    expect(output).not.toMatch(/同時に動いていない|unexpected: npm/);
    if (lint === 0 && typecheck === 0) expect(result.status).toBe(0);
    else expect(result.status).toBeGreaterThan(0);
    // どちらが失敗したかを注釈で示す
    expect(/^::error::lint/m.test(output)).toBe(lint !== 0);
    expect(/^::error::型チェック/m.test(output)).toBe(typecheck !== 0);
  });
});

describe.each([
  ['db-test', dbTestSteps],
  ['smoke', smokeSteps],
] as const)('ci.yml: %s の Supabase のイメージの先読み（Issue #327）', (_job, steps) => {
  // 偽の node．release ができるまで終わらない（最長 10 秒）
  const FAKE_NODE = `#!/bin/bash
echo "args: $*"
echo "to stderr" >&2
for _ in {1..200}; do
  [ -e "$FAKE_DIR/release" ] && break
  sleep 0.05
done
: > "$FAKE_DIR/done"
exit 1
`;
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(path.join(os.tmpdir(), 'ci-prefetch-step-'));
    installFake(dir, 'node', FAKE_NODE);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  test('checkout・Supabase CLI の導入の後，npm ci と supabase start より前に 1 回だけ始める', () => {
    expect(steps.filter(isPrefetch)).toHaveLength(1);
    const prefetch = stepIndex(steps, isPrefetch);
    const npmCi = stepIndex(steps, runIs('npm ci'));
    expectInOrder([
      stepIndex(steps, usesAction('actions/checkout')),
      stepIndex(steps, usesAction('supabase/setup-cli')),
      prefetch,
      npmCi,
      stepIndex(steps, startsSupabase),
    ]);
  });

  test('バックグラウンドで動き，終わるのを待たずにステップが成功する．ログは supabase start の後に表示する', async () => {
    const env = { FAKE_DIR: dir, RUNNER_TEMP: dir };
    const result = runStep(steps.find(isPrefetch) ?? [], dir, env);
    const finishedBeforeStepEnd = existsSync(path.join(dir, 'done'));
    writeFileSync(path.join(dir, 'release'), '');
    await vi.waitFor(() => expect(existsSync(path.join(dir, 'done'))).toBe(true), {
      timeout: 8000,
      interval: 50,
    });
    expect(finishedBeforeStepEnd).toBe(false);
    expect(result.status).toBe(0);

    const show = stepIndex(steps, (step) => /^cat .*supabase-images\.log/.test(stepValue(step, 'run') ?? ''));
    expectInOrder([stepIndex(steps, startsSupabase), show]);
    const shown = runStep(steps[show], dir, env);
    expect(shown.status).toBe(0);
    expect(shown.stdout).toContain('args: scripts/ci-prefetch-images.mjs');
    expect(shown.stdout).toContain('to stderr');
  });
});

describe('ci.yml: Supabase のポートを OS の自動割り当てから外す（Issue #429）', () => {
  const RESERVE = 'sudo sysctl -w net.ipv4.ip_local_reserved_ports=';

  // 外への通信が 1 つでも先に始まると，そのポートを使われうる
  test('supabase start を使うすべてのジョブで，最初のステップにする', () => {
    const jobs = topLevelBlock(lines, 'jobs')
      .map((line) => line.match(/^ {2}([\w-]+):$/)?.[1])
      .filter((job) => job !== undefined);
    const startingJobs = jobs.filter((job) => jobSteps(jobBlock(lines, job)).some(startsSupabase));
    expect(startingJobs).toEqual(['db-test', 'smoke']);
    for (const job of startingJobs) {
      expect(stepIndex(jobSteps(jobBlock(lines, job)), runStartsWith(RESERVE)), job).toBe(0);
    }
  });

  test.each([
    ['db-test', dbTestSteps],
    ['smoke', smokeSteps],
  ] as const)('%s で外す範囲に，config.toml で開く 54321 番台のポートがすべて入る', (_job, steps) => {
    const range = stepValue(steps[0], 'run')?.replace(RESERVE, '').split('-').map(Number) ?? [];
    expect(range).toHaveLength(2);
    const config = readFileSync(path.resolve(__dirname, '../../supabase/config.toml'), 'utf-8');
    // 自動割り当ての範囲（Linux の既定で 32768〜60999）に入るポートだけが対象
    const ports = [...config.matchAll(/^(?:shadow_|inspector_)?port = (\d+)/gm)]
      .map((match) => Number(match[1]))
      .filter((port) => port >= 32768 && port <= 60999);
    expect(ports).toEqual(expect.arrayContaining([54321, 54322]));
    for (const port of ports) {
      expect(port).toBeGreaterThanOrEqual(range[0]);
      expect(port).toBeLessThanOrEqual(range[1]);
    }
  });
});

describe('ci.yml: db-test ジョブ', () => {
  test.each(['npm ci', 'npm run test:db'])('%s を実行する', (command) => {
    expect(stepIndex(dbTestSteps, runIs(command))).toBeGreaterThanOrEqual(0);
  });

  test('Supabase CLI を supabase/setup-cli で導入する', () => {
    expect(stepIndex(dbTestSteps, usesAction('supabase/setup-cli'))).toBeGreaterThanOrEqual(0);
  });

  test('supabase start を実行する', () => {
    expect(stepIndex(dbTestSteps, startsSupabase)).toBeGreaterThanOrEqual(0);
  });

  test('npm ci・Supabase CLI 導入 → supabase start → RLS テストの順に実行する', () => {
    const npmCi = stepIndex(dbTestSteps, runIs('npm ci'));
    const setupCli = stepIndex(dbTestSteps, usesAction('supabase/setup-cli'));
    const start = stepIndex(dbTestSteps, startsSupabase);
    const testDb = stepIndex(dbTestSteps, runIs('npm run test:db'));
    expectInOrder([npmCi, start, testDb]);
    expectInOrder([setupCli, start, testDb]);
  });

  test('Supabase CLI の版を固定し，devcontainer（post-create.sh の SUPABASE_VERSION）と揃える', () => {
    const setupCli = dbTestSteps.find(usesAction('supabase/setup-cli'));
    expect(setupCli).toBeDefined();
    const version = stepValue(setupCli ?? [], 'version')?.replace(/^['"]|['"]$/g, '');
    expect(version).toBeTruthy();
    expect(version).not.toBe('latest');
    const devcontainerVersion = readFileSync(postCreatePath, 'utf-8').match(
      /^SUPABASE_VERSION=["']?([^"'\s]+)["']?/m,
    )?.[1];
    expect(devcontainerVersion).toBeTruthy();
    expect(version).toBe(devcontainerVersion);
  });
});

/** ジョブ直下（インデント 4）のキーの値を返す */
function jobValue(job: string[], key: string): string | undefined {
  for (const line of job) {
    const match = line.match(new RegExp(`^ {4}${key}:\\s*(.*)$`));
    if (match) return match[1];
  }
  return undefined;
}

describe('ci.yml: changes ジョブ（変更ファイルによるスキップ．Issue #205）', () => {
  const changesJob = jobBlock(lines, 'changes');
  const changesCode = changesJob.join('\n');

  test('on に paths / paths-ignore を使わない（必須チェックが待ちのままになるため，ジョブ単位の if で絞る）', () => {
    const on = topLevelBlock(lines, 'on').join('\n');
    expect(on).not.toMatch(/paths(-ignore)?\s*:/);
  });

  test('changes の checkout は fetch-depth: 2（HEAD^1 との差分を取るため）・persist-credentials: false', () => {
    const checkouts = changesSteps.filter(usesAction('actions/checkout'));
    expect(checkouts.length).toBe(1);
    expect(stepValue(checkouts[0], 'fetch-depth')?.replace(/^['"]|['"]$/g, '')).toBe('2');
    expect(stepValue(checkouts[0], 'persist-credentials')).toBe('false');
  });

  test('changes で使う Action は actions/checkout だけ（サードパーティ製 Action を使わない）', () => {
    const uses = changesSteps
      .map((step) => stepValue(step, 'uses'))
      .filter((value): value is string => value !== undefined)
      .map((value) => value.replace(/@.*$/, ''));
    expect(uses).toEqual(['actions/checkout']);
  });

  test('changes は npm ci しない（ランナーの node だけで判定する）', () => {
    expect(changesCode).not.toMatch(/npm (ci|install)/);
  });

  test('PR では HEAD^1 と HEAD の差分を判定スクリプトに渡す', () => {
    expect(changesCode).toMatch(/pull_request/);
    expect(changesCode).toMatch(/git (-c [^\s]+ )*diff --name-only[^\n]*HEAD\^1 HEAD/);
    expect(changesCode).toMatch(/\|\s*node scripts\/ci-changes\.mjs\s*$/m);
  });

  test('差分の取得で core.quotePath=false を付ける（日本語のファイル名を引用・8 進エスケープさせない．Issue #216）', () => {
    expect(changesCode).toMatch(/git -c core\.quotePath=false diff --name-only[^\n]*HEAD\^1 HEAD/);
    // quotePath を付けない git diff が残っていない
    expect(changesCode).not.toMatch(/git diff --name-only/);
  });

  test('pull_request 以外・差分が取れないときは --all で全ジョブを実行する', () => {
    expect(changesCode).toMatch(/node scripts\/ci-changes\.mjs --all/);
  });

  test('outputs に test・db_test・hooks_test・smoke を判定ステップの出力から出す', () => {
    const id = changesSteps
      .map((step) => stepValue(step, 'id'))
      .find((value) => value !== undefined);
    expect(id).toBeTruthy();
    expect(changesCode).toMatch(
      new RegExp(`^ {6}test: \\$\\{\\{ steps\\.${id}\\.outputs\\.test \\}\\}$`, 'm'),
    );
    expect(changesCode).toMatch(
      new RegExp(`^ {6}db_test: \\$\\{\\{ steps\\.${id}\\.outputs\\.db_test \\}\\}$`, 'm'),
    );
    expect(changesCode).toMatch(
      new RegExp(`^ {6}hooks_test: \\$\\{\\{ steps\\.${id}\\.outputs\\.hooks_test \\}\\}$`, 'm'),
    );
    expect(changesCode).toMatch(
      new RegExp(`^ {6}smoke: \\$\\{\\{ steps\\.${id}\\.outputs\\.smoke \\}\\}$`, 'm'),
    );
  });

  test('changes は secrets を参照しない', () => {
    expect(changesCode).not.toMatch(/secrets/);
  });

  test.each([
    ['lint', 'test'],
    ['unit-test', 'test'],
    ['hooks-test', 'hooks_test'],
    // かるた会アプリの src/ を共有しているので，src/ だけの変更でも動かす
    ['personal', 'test'],
    ['db-test', 'db_test'],
    ['smoke', 'smoke'],
  ])('%s は needs: changes で，判定結果が true のときだけ実行する', (job, output) => {
    const block = jobBlock(lines, job);
    expect(jobValue(block, 'needs')?.replace(/[[\]\s]/g, '')).toBe('changes');
    const condition = jobValue(block, 'if') ?? '';
    expect(condition).toContain(`needs.changes.outputs.${output} == 'true'`);
  });

  test.each(['lint', 'unit-test', 'hooks-test', 'personal', 'db-test', 'smoke'])(
    '%s は changes が成功しなかったときも実行する（スキップ＝成功扱いにしない）．取り消し時は走らせない',
    (job) => {
      const condition = jobValue(jobBlock(lines, job), 'if') ?? '';
      expect(condition).toContain('!cancelled()');
      expect(condition).not.toMatch(/\balways\(\)/);
      expect(condition).toContain("needs.changes.result != 'success'");
      // 「changes が成功しなかった」と「判定結果が true」は OR で結ばれ，全体が !cancelled() と AND になる
      expect(condition.replace(/\s+/g, ' ')).toMatch(
        /^\$\{\{ !cancelled\(\) && \(needs\.changes\.result != 'success' \|\| needs\.changes\.outputs\.\w+ == 'true'\) \}\}$/,
      );
    },
  );
});

describe('ci.yml: pre-push フックのテスト（Issue #315）', () => {
  const HOOKS = 'npm run test:hooks';

  test('hooks-test ジョブで 1 回だけ，ステップの条件なしで実行する（動かすかはジョブの if で決める）', () => {
    const steps = hooksTestSteps.filter(runIs(HOOKS));
    expect(steps).toHaveLength(1);
    expect(stepValue(steps[0], 'if')).toBeUndefined();
    // 複数行の run や他のジョブを含め，ワークフロー全体でも 1 箇所だけ
    expect(code.match(/test:hooks/g)).toHaveLength(1);
  });

  // hooks-test の失敗が必須チェックの test を失敗させることは，「結果をまとめる必須チェックの test ジョブ」で検査する
  test('lint・ユニットテストは hooks_test の判定に関係なく実行する', () => {
    for (const job of ['lint', 'unit-test']) {
      expect(jobBlock(lines, job).join('\n'), job).not.toMatch(/hooks_test/);
    }
  });
});

describe('ci.yml: smoke ジョブ（ブラウザのスモーク．Issue #319）', () => {
  const SMOKE = 'node scripts/browser-verify/run.mjs --all scripts/browser-verify/smoke ';
  const CHROMIUM = 'npx playwright install --with-deps --only-shell chromium';
  const smokeCode = jobBlock(lines, 'smoke').join('\n');
  const isUpload = usesAction('actions/upload-artifact');
  /** .env.local へ書き込むステップ */
  const writesEnvLocal = (step: string[]) => />>?\s*["']?\.env\.local\b/.test(step.join('\n'));
  /** 本番ビルドのアプリを起動するステップ（複数行の run） */
  const startsApp = (step: string[]) => /^\s*npm (run )?start\b/m.test(step.join('\n'));

  test('依存・CLI の導入 → supabase start → .env.local → ビルド → 起動 → スモークの順に進む', () => {
    // NEXT_PUBLIC_* はビルド時に埋め込まれるため，.env.local はビルドより前に要る
    const flow = [
      stepIndex(smokeSteps, startsSupabase),
      stepIndex(smokeSteps, writesEnvLocal),
      stepIndex(smokeSteps, runIs('npm run build')),
      stepIndex(smokeSteps, startsApp),
      stepIndex(smokeSteps, runStartsWith(SMOKE)),
    ];
    expectInOrder([stepIndex(smokeSteps, runIs('npm ci')), ...flow]);
    expectInOrder([stepIndex(smokeSteps, usesAction('supabase/setup-cli')), ...flow]);
  });

  test('supabase start で除くサービスは db-test と同じ', () => {
    const command = (steps: string[][]) => supabaseStartCommand(steps.find(startsSupabase) ?? []);
    expect(command(smokeSteps)).toMatch(/^supabase start -x \S+$/);
    expect(command(smokeSteps)).toBe(command(dbTestSteps));
  });

  // 版そのものが SUPABASE_VERSION と一致することは「全ワークフロー: Supabase CLI の版」で検査する
  test('Supabase CLI の版は db-test と同じ', () => {
    const version = (steps: string[][]) =>
      stepValue(steps.find(usesAction('supabase/setup-cli')) ?? [], 'version');
    expect(version(smokeSteps)).toBeTruthy();
    expect(version(smokeSteps)).toBe(version(dbTestSteps));
  });

  test('接続先は起動したローカル Supabase（supabase status）から取り，リモート・staging を使わない', () => {
    const envStep = smokeSteps.find(writesEnvLocal) ?? [];
    expect(envStep.join('\n')).toMatch(/supabase status\b/);
    expect(smokeCode).not.toMatch(/VERIFY_ENV|VERIFY_BASE_URL|STAGING_|\.env\.verify/);
    expect(smokeCode).not.toMatch(/supabase\.co\b|netlify/i);
    expect(smokeCode).not.toMatch(/supabase (link|login|db push)|--linked|--db-url|--project-ref/);
    // リポジトリの変数（vars.*）で接続先を差し込まない（secrets.* はワークフロー全体で検査している）
    expect(smokeCode).not.toMatch(/\bvars\s*[.[]/);
  });

  test('スモークの失敗を隠さない（continue-on-error・ステップの if・|| true を使わない）', () => {
    expect(smokeCode).not.toMatch(/continue-on-error|\|\|\s*true\b/);
    for (const step of smokeSteps.filter((s) => !isUpload(s))) {
      expect(stepValue(step, 'if')).toBeUndefined();
    }
  });

  test('失敗したときだけ，スモークの後に結果を Artifacts へ残す', () => {
    const uploads = smokeSteps.filter(isUpload);
    expect(uploads).toHaveLength(1);
    expect(stepValue(uploads[0], 'if')).toMatch(/^(\$\{\{ )?failure\(\)( \}\})?$/);
    expectInOrder([stepIndex(smokeSteps, runStartsWith(SMOKE)), stepIndex(smokeSteps, isUpload)]);
  });

  test('Artifacts は .browser-verify を隠しファイル込みで上げ，7 日で消す', () => {
    const upload = smokeSteps.find(isUpload) ?? [];
    expect(stepValue(upload, 'path')).toMatch(/^\.browser-verify\/?$/);
    // 「.」で始まるディレクトリのため，付けないと 1 件も上がらない
    expect(stepValue(upload, 'include-hidden-files')).toBe('true');
    expect(stepValue(upload, 'retention-days')).toBe('7');
  });

  test('Artifacts の名前は台ごとに違う（同じ名前だと 2 つ目のアップロードが失敗する）', () => {
    const name = stepMap(smokeSteps.find(isUpload) ?? [], 'with').name;
    const shards = matrixShards(jobBlock(lines, 'smoke'));
    const names = shards.map((shard) => renderForShard(name, shard, shards.length));
    expect(new Set(names).size).toBe(shards.length);
  });

  describe('supabase start と Chromium の導入の同時実行（Issue #330）', () => {
    /** 偽のコマンド．互いの開始を待ち合わせるため，順番に実行すると相手を待ち切れず 90 で終わる */
    const fake = (me: string, other: string, args: string, statusVar: string) => `#!/bin/bash
[ "$*" = "${args}" ] || { echo "unexpected: ${me} $*" >&2; exit 91; }
: > "$FAKE_DIR/${me}.started"
for _ in {1..100}; do
  [ -e "$FAKE_DIR/${other}.started" ] && break
  sleep 0.05
done
[ -e "$FAKE_DIR/${other}.started" ] || { echo "${other} が同時に動いていない" >&2; exit 90; }
echo "${me}: stdout"
echo "${me}: stderr" >&2
exit "$${statusVar}"
`;
    const step = smokeSteps.find(startsSupabase) ?? [];
    let dir: string;

    beforeEach(() => {
      dir = mkdtempSync(path.join(os.tmpdir(), 'ci-supabase-chromium-'));
      const startArgs = (supabaseStartCommand(step) ?? '').replace(/^supabase /, '');
      installFake(dir, 'supabase', fake('supabase', 'npx', startArgs, 'FAKE_SUPABASE_STATUS'));
      const installArgs = CHROMIUM.replace(/^npx /, '');
      installFake(dir, 'npx', fake('npx', 'supabase', installArgs, 'FAKE_CHROMIUM_STATUS'));
    });

    afterEach(() => {
      rmSync(dir, { recursive: true, force: true });
    });

    test('Chromium の導入はワークフロー全体で 1 回だけ，条件なしで実行する', () => {
      expect(commandLines(step).filter((line) => line.startsWith(CHROMIUM))).toHaveLength(1);
      expect(code.match(/playwright install/g)).toHaveLength(1);
      expect(stepValue(step, 'if')).toBeUndefined();
    });

    test.each([
      ['両方成功', 0, 0],
      ['supabase start だけ失敗', 1, 0],
      ['Chromium の導入だけ失敗', 0, 2],
      ['両方失敗', 1, 2],
    ])('%s: 同時に動かし，両方の出力を出して，失敗があればステップを失敗させる', (_name, supabase, chromium) => {
      const result = runStep(step, dir, {
        FAKE_DIR: dir,
        FAKE_SUPABASE_STATUS: String(supabase),
        FAKE_CHROMIUM_STATUS: String(chromium),
      });
      const output = result.stdout + result.stderr;
      for (const line of ['supabase: stdout', 'supabase: stderr', 'npx: stdout', 'npx: stderr']) {
        expect(output).toContain(line);
      }
      expect(output).not.toMatch(/同時に動いていない|unexpected: /);
      if (supabase === 0 && chromium === 0) expect(result.status).toBe(0);
      else expect(result.status).toBeGreaterThan(0);
      expect(/^::error::supabase start/m.test(output)).toBe(supabase !== 0);
      expect(/^::error::Chromium/m.test(output)).toBe(chromium !== 0);
    });
  });
});

describe('ci.yml: マイグレーションの版の確認（Issue #234）', () => {
  const CHECK = 'node scripts/check-migrations.mjs --head HEAD --base HEAD^1 --github';
  const jobs = [
    ['changes', changesSteps],
    ['lint', lintSteps],
    ['db-test', dbTestSteps],
  ] as const;

  test.each(jobs)('%s で --head HEAD --base HEAD^1 --github の確認を 1 回実行する', (_job, steps) => {
    expect(steps.filter(runIs(CHECK))).toHaveLength(1);
  });

  test.each(jobs)('%s では checkout の後に実行する', (_job, steps) => {
    expectInOrder([stepIndex(steps, usesAction('actions/checkout')), stepIndex(steps, runIs(CHECK))]);
  });

  test.each([
    ['lint', lintSteps],
    ['db-test', dbTestSteps],
  ] as const)('%s では npm ci・setup-node より前（早い段階）に実行する', (_job, steps) => {
    const check = stepIndex(steps, runIs(CHECK));
    expectInOrder([check, stepIndex(steps, runIs('npm ci'))]);
    expectInOrder([check, stepIndex(steps, usesAction('actions/setup-node'))]);
  });

  test('db-test では Supabase CLI の導入・supabase start より前に実行する', () => {
    const check = stepIndex(dbTestSteps, runIs(CHECK));
    expectInOrder([check, stepIndex(dbTestSteps, usesAction('supabase/setup-cli'))]);
    expectInOrder([check, stepIndex(dbTestSteps, startsSupabase)]);
  });

  test.each([
    ['lint', lintSteps],
    ['db-test', dbTestSteps],
  ] as const)('%s の checkout は fetch-depth: 2（HEAD^1 と比べるため）・persist-credentials: false', (_job, steps) => {
    const checkouts = steps.filter(usesAction('actions/checkout'));
    expect(checkouts.length).toBe(1);
    expect(stepValue(checkouts[0], 'fetch-depth')?.replace(/^['"]|['"]$/g, '')).toBe('2');
    expect(stepValue(checkouts[0], 'persist-credentials')).toBe('false');
  });

  test.each(jobs)('%s の確認ステップは continue-on-error で失敗を握りつぶさない', (_job, steps) => {
    const step = steps.find(runIs(CHECK)) ?? [];
    expect(stepValue(step, 'continue-on-error')).toBeUndefined();
    expect(stepValue(step, 'if')).toBeUndefined();
  });

  test('確認を足しても lint・db-test の needs・if は変わらない（必須チェックに効く条件を保つ．lint の結果は test がまとめる）', () => {
    for (const [job, output] of [
      ['lint', 'test'],
      ['db-test', 'db_test'],
    ]) {
      const block = jobBlock(lines, job);
      expect(jobValue(block, 'needs')?.replace(/[[\]\s]/g, '')).toBe('changes');
      expect((jobValue(block, 'if') ?? '').replace(/\s+/g, ' ')).toBe(
        `\${{ !cancelled() && (needs.changes.result != 'success' || needs.changes.outputs.${output} == 'true') }}`,
      );
    }
  });

  test('test・db-test のジョブ名（name:）を付けない（必須チェックの名前はジョブ ID のまま）', () => {
    for (const job of ['test', 'db-test']) {
      expect(jobValue(jobBlock(lines, job), 'name')).toBeUndefined();
    }
  });
});

describe('package.json: CI から呼ぶスクリプト', () => {
  const scripts = (
    JSON.parse(readFileSync(packageJsonPath, 'utf-8')) as { scripts: Record<string, string> }
  ).scripts;

  test('typecheck は tsc --noEmit を実行する（型エラーで失敗する）', () => {
    expect(scripts.typecheck).toMatch(/\btsc\b[^&|;]*--noEmit/);
  });

  test('lint のスクリプトが定義されている', () => {
    expect(scripts.lint).toBeTruthy();
  });

  test('test:unit:main は supabase/tests（実 DB が必要な RLS テスト）を除外する', () => {
    expect(scripts['test:unit:main']).toMatch(/^vitest run\b/);
    expect(scripts['test:unit:main']).toMatch(
      /--exclude[ =]['"]?supabase\/tests(\/\*\*)?['"]?(\s|$)/,
    );
  });

  test('test:unit は全ユニットテスト（test:unit:main）と日本時間のテスト（test:tz）を，失敗を隠さず続けて実行する', () => {
    expect(scripts['test:unit']).toBe('npm run test:unit:main && npm run test:tz');
    // CI の台分け（--shard）を手元のコマンドに混ぜない
    expect(scripts['test:unit:main']).not.toMatch(/--shard|&&|\|\||;/);
    expect(scripts['test:tz']).toBe('vitest run -c vitest.tz-tokyo.config.ts');
  });

  // test:unit:main の除外と test:hooks の対象が食い違うと，どちらでも動かないテストができる（Issue #315）
  test('test:unit:main は scripts/setup-hooks を除外し，test:hooks がそのディレクトリを対象にする', () => {
    const excludes = [...scripts['test:unit:main'].matchAll(/--exclude[ =]['"]?([^'"\s]+)['"]?/g)].map(
      (match) => match[1],
    );
    // これ以外を除外すると，CI のどこでも動かないテストができる
    expect([...excludes].sort()).toEqual(['scripts/setup-hooks/**', 'supabase/tests/**']);
    expect(scripts['test:hooks']).toMatch(/^vitest run --dir[ =]['"]?scripts\/setup-hooks\/?['"]?$/);
  });

  test('scripts/setup-hooks にテストファイルがある（test:hooks が空振りしない）', () => {
    const files = readdirSync(path.resolve(__dirname, '../../scripts/setup-hooks'));
    expect(files.filter((file) => /\.test\.mjs$/.test(file)).length).toBeGreaterThan(0);
  });

  test('test（npm run test）は何も除外せず全部を実行する', () => {
    expect(scripts.test).toMatch(/^vitest run(\s*&&|$)/);
    expect(scripts.test).not.toMatch(/--exclude|--dir/);
  });

  test('test:db は supabase/tests だけを対象にする', () => {
    expect(scripts['test:db']).toMatch(/^vitest run (--dir[ =])?['"]?supabase\/tests\/?['"]?$/);
  });
});

describe('全ワークフロー: Supabase CLI の版', () => {
  const workflowsDir = __dirname;
  const devcontainerVersion = readFileSync(postCreatePath, 'utf-8').match(
    /^SUPABASE_VERSION=["']?([^"'\s]+)["']?/m,
  )?.[1];

  /** ワークフローの全ジョブのステップを返す */
  function allJobSteps(workflowLines: string[]): string[][] {
    return topLevelBlock(workflowLines, 'jobs')
      .filter((line) => /^ {2}[^\s-][^:]*:$/.test(line))
      .map((line) => line.trim().replace(/:$/, ''))
      .flatMap((job) => jobSteps(jobBlock(workflowLines, job)));
  }

  const setupCliWorkflows = readdirSync(workflowsDir)
    .filter((file) => /\.ya?ml$/.test(file))
    .sort()
    .map((file) => {
      const workflowLines = stripComments(readFileSync(path.join(workflowsDir, file), 'utf-8'));
      return { file, workflowLines };
    })
    .filter(({ workflowLines }) =>
      workflowLines.some((line) => /uses:\s*['"]?supabase\/setup-cli@/.test(line)),
    );

  test('post-create.sh に SUPABASE_VERSION が定義されている', () => {
    expect(devcontainerVersion).toBeTruthy();
    expect(devcontainerVersion).not.toBe('latest');
  });

  test('setup-cli を使う既知のワークフローを走査で拾えている', () => {
    const files = setupCliWorkflows.map(({ file }) => file);
    expect(files).toEqual(
      expect.arrayContaining([
        'ci.yml',
        'release.yml',
        'supabase-config.yml',
        'supabase-migrate.yml',
      ]),
    );
  });

  test.each(setupCliWorkflows.map(({ file, workflowLines }) => [file, workflowLines] as const))(
    '%s: すべての setup-cli の version が latest でなく SUPABASE_VERSION と一致する',
    (_file, workflowLines) => {
      const usesLines = workflowLines.filter((line) =>
        /uses:\s*['"]?supabase\/setup-cli@/.test(line),
      );
      const setupCliSteps = allJobSteps(workflowLines).filter(usesAction('supabase/setup-cli'));
      // ステップ分割の取りこぼしが無いこと（ファイル中の setup-cli の数とステップの数が一致する）
      expect(setupCliSteps.length).toBe(usesLines.length);
      for (const step of setupCliSteps) {
        const version = stepValue(step, 'version')?.replace(/^['"]|['"]$/g, '');
        expect(version).toBeTruthy();
        expect(version).not.toBe('latest');
        expect(version).toBe(devcontainerVersion);
      }
    },
  );
});
