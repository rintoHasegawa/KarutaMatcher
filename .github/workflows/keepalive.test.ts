// @vitest-environment node
/**
 * Supabase Keepalive ワークフロー（.github/workflows/supabase-keepalive.yml）の回帰テスト
 *
 * 無料プランの一時停止を防ぐ定期アクセス（Issue #211．ENV_05「無料プランの一時停止」，SPEC_02「認証不要な公開エンドポイント」）が，
 * - schedule（7 日未満の間隔）と手動実行だけで起動し，PR からは起動しない
 * - 権限は contents: read だけ
 * - 本番・staging の両方の POST /rest/v1/rpc/keepalive を apikey ヘッダーだけで呼ぶ（Authorization を付けない）
 * - 成功は HTTP 200．両方を試してから，どちらかが失敗していれば失敗する
 * - 結果を Summary に表で残し，鍵をログに出さない
 * 構成が将来崩れないことを守る．
 * YAML パーサーは依存に無いため，コメントを除いたテキストとして検査する（ヘルパーは ci.test.ts・deploy.test.ts から複製．
 * import するとあちらのテストまで登録されるため）．
 * run スクリプトは切り出して，PATH の先頭に置いた偽の curl で実行する（ネットワークに出ない）．
 */
import { spawnSync } from 'child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'fs';
import os from 'os';
import path from 'path';

const workflowPath = path.resolve(__dirname, 'supabase-keepalive.yml');
const raw = readFileSync(workflowPath, 'utf-8');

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

/** jobs 配下のジョブ名 */
function jobNames(lines: string[]): string[] {
  return topLevelBlock(lines, 'jobs')
    .filter((line) => /^ {2}[^\s-][^:]*:$/.test(line))
    .map((line) => line.trim().replace(/:$/, ''));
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

/** on: 配下のトリガー名（インデント 2 のキー） */
function triggerNames(lines: string[]): string[] {
  return topLevelBlock(lines, 'on')
    .slice(1)
    .map((line) => line.match(/^ {2}([a-z_]+):/)?.[1])
    .filter((name): name is string => name !== undefined);
}

/**
 * 生の YAML から，`run: |` のブロックスカラーを取り出す（インデントを除いた本文）．
 * 実行に使うため，コメントを除かない生のテキストから取り出す
 */
function runScripts(yaml: string): string[] {
  const lines = yaml.split('\n');
  const scripts: string[] = [];
  lines.forEach((line, i) => {
    const match = line.match(/^(\s*)(?:-\s+)?run:\s*\|\s*$/);
    if (!match) return;
    const body: string[] = [];
    let indent: number | undefined;
    for (const next of lines.slice(i + 1)) {
      if (next.trim() === '') {
        body.push('');
        continue;
      }
      const nextIndent = next.match(/^(\s*)/)![1].length;
      if (nextIndent <= match[1].length) break;
      indent ??= nextIndent;
      if (nextIndent < indent) break;
      body.push(next.slice(indent));
    }
    scripts.push(body.join('\n').replace(/\n+$/, '\n'));
  });
  return scripts;
}

const lines = stripComments(raw);
const code = lines.join('\n');
const jobs = jobNames(lines);
const allSteps = jobs.flatMap((job) => jobSteps(jobBlock(lines, job)));

// ---- 静的な検査 ----

describe('supabase-keepalive.yml: トリガー', () => {
  const triggers = triggerNames(lines);

  test('起動は schedule と workflow_dispatch だけ', () => {
    expect([...triggers].sort()).toEqual(['schedule', 'workflow_dispatch']);
  });

  test.each(['push', 'pull_request', 'pull_request_target', 'workflow_run'])(
    '%s では起動しない（フォークの PR 等から Secrets を使わせない）',
    (trigger) => {
      expect(triggers).not.toContain(trigger);
    },
  );

  test('cron は 1 つで，3 日ごと（*/3）の毎日の指定（7 日未満の間隔）', () => {
    const crons = [...code.matchAll(/cron:\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    expect(crons).toHaveLength(1);
    const fields = crons[0].trim().split(/\s+/);
    expect(fields).toHaveLength(5);
    const [minute, hour, dayOfMonth, month, dayOfWeek] = fields;
    expect(minute).toMatch(/^\d+$/);
    expect(hour).toMatch(/^\d+$/);
    expect(month).toBe('*');
    expect(dayOfWeek).toBe('*');
    const step = dayOfMonth.match(/^\*\/(\d+)$/)?.[1];
    expect(step).toBeDefined();
    // 月末をまたいでも間隔が 7 日未満になること（*/n は 1 日起点のため，月末→1 日の間隔は最大 n 日）
    expect(Number(step)).toBeGreaterThanOrEqual(1);
    expect(Number(step)).toBeLessThan(7);
    expect(Number(step)).toBeLessThanOrEqual(3);
  });
});

describe('supabase-keepalive.yml: 権限・実行設定', () => {
  test('トップレベルの permissions は contents: read だけ', () => {
    const permissions = topLevelBlock(lines, 'permissions');
    expect(permissions).toEqual(['permissions:', '  contents: read']);
  });

  test('write 権限・write-all をどこにも書かない', () => {
    expect(code).not.toMatch(/:\s*write\b/);
    expect(code).not.toMatch(/write-all/);
  });

  test.each(jobs)('%s ジョブで permissions を上書きしない', (job) => {
    expect(jobBlock(lines, job).some((line) => /^\s+permissions:/.test(line))).toBe(false);
  });

  test('concurrency を設定し，実行中の呼び出しを取り消さない', () => {
    const concurrency = topLevelBlock(lines, 'concurrency');
    expect(concurrency.some((line) => /^\s+group:\s*\S+/.test(line))).toBe(true);
    expect(concurrency).toContain('  cancel-in-progress: false');
  });

  test.each(jobs)('%s ジョブに timeout-minutes を設定する（短い上限）', (job) => {
    const timeout = jobBlock(lines, job)
      .map((line) => line.match(/^\s+timeout-minutes:\s*(\d+)$/)?.[1])
      .find((v) => v !== undefined);
    expect(timeout).toBeDefined();
    expect(Number(timeout)).toBeGreaterThan(0);
    expect(Number(timeout)).toBeLessThanOrEqual(10);
  });

  test('checkout しない（する場合は persist-credentials: false）', () => {
    const checkouts = allSteps.filter((step) =>
      (stepValue(step, 'uses') ?? '').startsWith('actions/checkout@'),
    );
    for (const step of checkouts) {
      expect(step.some((line) => /persist-credentials:\s*false/.test(line))).toBe(true);
    }
    expect(checkouts).toHaveLength(0);
  });

  test('サードパーティのアクションを使わない（curl だけ）', () => {
    expect(allSteps.filter((step) => stepValue(step, 'uses') !== undefined)).toHaveLength(0);
  });
});

describe('supabase-keepalive.yml: 呼び出し', () => {
  test.each([
    ['vars.SUPABASE_URL'],
    ['vars.SUPABASE_URL_STAGING'],
    ['secrets.SUPABASE_PUBLISHABLE_KEY'],
    ['secrets.SUPABASE_PUBLISHABLE_KEY_STAGING'],
  ])('%s を参照する', (ref) => {
    const escaped = ref.replace('.', '\\.');
    expect(code).toMatch(new RegExp(`\\$\\{\\{\\s*${escaped}\\s*\\}\\}`));
  });

  test('参照する Secrets は publishable key の 2 つだけ（service_role 等を使わない）', () => {
    const secrets = new Set([...code.matchAll(/secrets\.([A-Z0-9_]+)/g)].map((m) => m[1]));
    expect([...secrets].sort()).toEqual([
      'SUPABASE_PUBLISHABLE_KEY',
      'SUPABASE_PUBLISHABLE_KEY_STAGING',
    ]);
    expect(code).not.toMatch(/service_role|SERVICE_ROLE|SECRET_KEY|ACCESS_TOKEN/);
  });

  test('Secrets は env 経由で渡し，run の本文に ${{ secrets.* }} を直接埋め込まない', () => {
    for (const script of runScripts(raw)) {
      expect(script).not.toMatch(/\$\{\{\s*(secrets|vars)\./);
    }
  });

  test('呼ぶ先は /rest/v1/rpc/keepalive で，POST する', () => {
    expect(code).toMatch(/\/rest\/v1\/rpc\/keepalive/);
    expect(code).toMatch(/-X\s+POST/);
  });

  test('鍵は apikey ヘッダーで送り，Authorization ヘッダーを付けない', () => {
    expect(code).toMatch(/-H\s+["']apikey:\s*\$\{?\w+\}?["']/);
    expect(code).not.toMatch(/authorization/i);
    expect(code).not.toMatch(/Bearer/i);
  });

  test('成功判定は HTTP 200', () => {
    expect(code).toMatch(/%\{http_code\}/);
    expect(code).toMatch(/=\s*["']?200["']?/);
  });

  test('set -x を使わない（鍵がログに出ない）', () => {
    expect(code).not.toMatch(/set\s+-[a-wyz]*x/);
    expect(code).not.toMatch(/set\s+-o\s+xtrace/);
  });

  test('鍵を echo / printf しない', () => {
    for (const line of lines) {
      if (/\b(echo|printf)\b/.test(line)) {
        expect(line).not.toMatch(/KEY|\$\{?key\}?/);
      }
    }
  });

  test('$GITHUB_STEP_SUMMARY に結果を書く', () => {
    expect(code).toMatch(/>>\s*["']?\$GITHUB_STEP_SUMMARY["']?/);
  });
});

// ---- run スクリプトを偽の curl で実行する ----

type CurlBehavior = { status: string; exitCode?: number; body?: string };

const PROD_URL = 'https://prod.example.test';
const STAGING_URL = 'https://staging.example.test';
const PROD_KEY = 'sb_publishable_PRODKEY_secretish';
const STAGING_KEY = 'sb_publishable_STAGINGKEY_secretish';

/** keepalive を呼ぶ run スクリプト（ステップの run 本文）を取り出す */
const scripts = runScripts(raw);
const keepaliveScript = scripts.find((s) => s.includes('/rest/v1/rpc/keepalive'));

/**
 * 偽の curl を PATH の先頭に置いてスクリプトを実行する．
 * 偽の curl は受け取った引数を 1 呼び出し 1 行（タブ区切り）で記録し，URL のホストに応じた HTTP コードを返す
 */
function runKeepalive(options: {
  env: Partial<Record<'PRODUCTION_URL' | 'PRODUCTION_KEY' | 'STAGING_URL' | 'STAGING_KEY', string>>;
  prod?: CurlBehavior;
  staging?: CurlBehavior;
}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'keepalive-test-'));
  try {
    const binDir = path.join(dir, 'bin');
    const callLog = path.join(dir, 'calls.log');
    const summary = path.join(dir, 'summary.md');
    const scriptPath = path.join(dir, 'run.sh');
    writeFileSync(summary, '');
    writeFileSync(scriptPath, keepaliveScript ?? '');
    const prod = options.prod ?? { status: '200' };
    const staging = options.staging ?? { status: '200' };
    mkdirSync(binDir);
    writeFileSync(
      path.join(binDir, 'curl'),
      `#!/usr/bin/env bash
out=""; url=""; fmt=""; args=()
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; args+=("-o" "<file>"); shift 2 ;;
    -w) fmt="$2"; args+=("-w" "$2"); shift 2 ;;
    -X|-H|-d|--max-time|--data|--header|--request) args+=("$1" "$2"); shift 2 ;;
    http*) url="$1"; args+=("$1"); shift ;;
    *) args+=("$1"); shift ;;
  esac
done
(IFS=$'\\t'; echo "\${args[*]}") >> "${callLog}"
case "$url" in
  ${PROD_URL}*) status="${prod.status}"; code=${prod.exitCode ?? 0}; body='${prod.body ?? '"2026-12-16T00:00:00+00:00"'}' ;;
  ${STAGING_URL}*) status="${staging.status}"; code=${staging.exitCode ?? 0}; body='${staging.body ?? '"2026-12-16T00:00:00+00:00"'}' ;;
  *) status="000"; code=6; body="" ;;
esac
[ -n "$out" ] && printf '%s' "$body" > "$out"
[ -n "$fmt" ] && printf '%s' "$status"
exit "$code"
`,
    );
    chmodSync(path.join(binDir, 'curl'), 0o755);

    const result = spawnSync('bash', ['-e', scriptPath], {
      encoding: 'utf-8',
      env: {
        PATH: `${binDir}:${process.env.PATH ?? ''}`,
        HOME: dir,
        GITHUB_STEP_SUMMARY: summary,
        ...options.env,
      },
      timeout: 20_000,
    });
    const calls = existsSync(callLog)
      ? readFileSync(callLog, 'utf-8')
          .split('\n')
          .filter((l) => l !== '')
          .map((l) => l.split('\t'))
      : [];
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      output: `${result.stdout}${result.stderr}`,
      summary: readFileSync(summary, 'utf-8'),
      calls,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const fullEnv = {
  PRODUCTION_URL: PROD_URL,
  PRODUCTION_KEY: PROD_KEY,
  STAGING_URL: STAGING_URL,
  STAGING_KEY: STAGING_KEY,
};

/** Summary の表の行（`| 環境 | 結果 | HTTP |`）を環境名で引く */
function summaryRow(summary: string, env: string): string[] | undefined {
  const row = summary.split('\n').find((line) => line.startsWith(`| ${env} |`));
  return row?.split('|').slice(1, -1).map((c) => c.trim());
}

describe('supabase-keepalive.yml: run スクリプト（偽の curl で実行）', () => {
  test('keepalive を呼ぶ run スクリプトが 1 つだけある', () => {
    expect(scripts.filter((s) => s.includes('/rest/v1/rpc/keepalive'))).toHaveLength(1);
    expect(keepaliveScript).toBeDefined();
  });

  test('env で PRODUCTION_* / STAGING_* を渡している（スクリプトの前提と一致する）', () => {
    expect(code).toMatch(/PRODUCTION_URL:\s*\$\{\{\s*vars\.SUPABASE_URL\s*\}\}/);
    expect(code).toMatch(/PRODUCTION_KEY:\s*\$\{\{\s*secrets\.SUPABASE_PUBLISHABLE_KEY\s*\}\}/);
    expect(code).toMatch(/STAGING_URL:\s*\$\{\{\s*vars\.SUPABASE_URL_STAGING\s*\}\}/);
    expect(code).toMatch(/STAGING_KEY:\s*\$\{\{\s*secrets\.SUPABASE_PUBLISHABLE_KEY_STAGING\s*\}\}/);
  });

  test('両方 200: 成功し，本番 → staging の順に keepalive を POST で 1 回ずつ呼ぶ', () => {
    const r = runKeepalive({ env: fullEnv });
    expect(r.status).toBe(0);
    expect(r.calls).toHaveLength(2);
    const urls = r.calls.map((args) => args.find((a) => a.startsWith('http')));
    expect(urls).toEqual([
      `${PROD_URL}/rest/v1/rpc/keepalive`,
      `${STAGING_URL}/rest/v1/rpc/keepalive`,
    ]);
    for (const args of r.calls) {
      expect(args[args.indexOf('-X') + 1]).toBe('POST');
    }
    expect(summaryRow(r.summary, 'production')).toEqual(['production', '成功', '200']);
    expect(summaryRow(r.summary, 'staging')).toEqual(['staging', '成功', '200']);
    expect(r.output).not.toMatch(/::error::/);
    expect(r.summary).not.toMatch(/Restore/);
  });

  test('各環境の鍵を apikey ヘッダーで送り，Authorization ヘッダーを送らない', () => {
    const r = runKeepalive({ env: fullEnv });
    const headers = r.calls.map((args) =>
      args.flatMap((a, i) => (args[i - 1] === '-H' || args[i - 1] === '--header' ? [a] : [])),
    );
    expect(headers[0]).toContain(`apikey: ${PROD_KEY}`);
    expect(headers[1]).toContain(`apikey: ${STAGING_KEY}`);
    for (const h of headers.flat()) {
      expect(h).not.toMatch(/^authorization:/i);
    }
  });

  test('URL の末尾のスラッシュは二重にならない', () => {
    const r = runKeepalive({
      env: { ...fullEnv, PRODUCTION_URL: `${PROD_URL}/`, STAGING_URL: `${STAGING_URL}/` },
    });
    expect(r.status).toBe(0);
    const urls = r.calls.map((args) => args.find((a) => a.startsWith('http')));
    expect(urls).toEqual([
      `${PROD_URL}/rest/v1/rpc/keepalive`,
      `${STAGING_URL}/rest/v1/rpc/keepalive`,
    ]);
  });

  test('鍵をログ（stdout / stderr）と Summary に出さない', () => {
    for (const r of [
      runKeepalive({ env: fullEnv }),
      runKeepalive({ env: fullEnv, prod: { status: '401' }, staging: { status: '000', exitCode: 7 } }),
    ]) {
      expect(r.output).not.toContain(PROD_KEY);
      expect(r.output).not.toContain(STAGING_KEY);
      expect(r.summary).not.toContain(PROD_KEY);
      expect(r.summary).not.toContain(STAGING_KEY);
    }
  });

  test('本番が 404: staging も呼んだうえで失敗し，「keepalive 関数が無い」と Restore の案内を残す', () => {
    const r = runKeepalive({ env: fullEnv, prod: { status: '404' } });
    expect(r.status).not.toBe(0);
    expect(r.calls).toHaveLength(2);
    const prodRow = summaryRow(r.summary, 'production');
    expect(prodRow?.[1]).toMatch(/^失敗/);
    expect(prodRow?.[1]).toMatch(/keepalive 関数が無い/);
    expect(prodRow?.[2]).toBe('404');
    expect(summaryRow(r.summary, 'staging')).toEqual(['staging', '成功', '200']);
    expect(r.output).toMatch(/::error::production/);
    expect(r.summary).toMatch(/Restore/);
  });

  test('本番が接続できない（curl が非 0 終了・000）: staging も呼んだうえで失敗する', () => {
    const r = runKeepalive({ env: fullEnv, prod: { status: '000', exitCode: 7 } });
    expect(r.status).not.toBe(0);
    expect(r.calls).toHaveLength(2);
    expect(summaryRow(r.summary, 'production')?.[1]).toMatch(/^失敗/);
    expect(summaryRow(r.summary, 'production')?.[2]).toBe('000');
    expect(summaryRow(r.summary, 'staging')).toEqual(['staging', '成功', '200']);
  });

  test('staging だけ失敗（503）: 失敗する', () => {
    const r = runKeepalive({ env: fullEnv, staging: { status: '503' } });
    expect(r.status).not.toBe(0);
    expect(summaryRow(r.summary, 'production')).toEqual(['production', '成功', '200']);
    expect(summaryRow(r.summary, 'staging')?.[1]).toMatch(/^失敗/);
    expect(summaryRow(r.summary, 'staging')?.[2]).toBe('503');
    expect(r.output).toMatch(/::error::staging/);
    expect(r.summary).toMatch(/Restore/);
  });

  test.each(['201', '204', '301', '401', '500', '540'])(
    'HTTP %s は 200 でないので失敗扱い',
    (status) => {
      const r = runKeepalive({ env: fullEnv, prod: { status } });
      expect(r.status).not.toBe(0);
      expect(summaryRow(r.summary, 'production')?.[1]).toMatch(/^失敗/);
      expect(summaryRow(r.summary, 'production')?.[2]).toBe(status);
    },
  );

  test('両方とも失敗: 両方を試して失敗し，両方の行を Summary に残す', () => {
    const r = runKeepalive({ env: fullEnv, prod: { status: '503' }, staging: { status: '000', exitCode: 28 } });
    expect(r.status).not.toBe(0);
    expect(r.calls).toHaveLength(2);
    expect(summaryRow(r.summary, 'production')?.[1]).toMatch(/^失敗/);
    expect(summaryRow(r.summary, 'staging')?.[1]).toMatch(/^失敗/);
  });

  test.each([
    ['本番の URL', { PRODUCTION_URL: '' }, 'production'],
    ['本番の鍵', { PRODUCTION_KEY: '' }, 'production'],
    ['staging の URL', { STAGING_URL: '' }, 'staging'],
    ['staging の鍵', { STAGING_KEY: '' }, 'staging'],
  ] as const)(
    '%s が未登録: その環境は呼ばずに「未登録」で失敗し，もう片方は呼ぶ',
    (_label, override, missing) => {
      const r = runKeepalive({ env: { ...fullEnv, ...override } });
      expect(r.status).not.toBe(0);
      expect(r.output).toMatch(/Variables \/ Secrets が未登録です/);
      expect(r.output).toMatch(new RegExp(`::error::${missing}`));
      expect(summaryRow(r.summary, missing)?.[1]).toMatch(/未登録/);
      const other = missing === 'production' ? 'staging' : 'production';
      expect(summaryRow(r.summary, other)).toEqual([other, '成功', '200']);
      expect(r.calls).toHaveLength(1);
    },
  );

  test('すべて未登録: curl を呼ばずに失敗する', () => {
    const r = runKeepalive({ env: {} });
    expect(r.status).not.toBe(0);
    expect(r.calls).toHaveLength(0);
    expect(summaryRow(r.summary, 'production')?.[1]).toMatch(/未登録/);
    expect(summaryRow(r.summary, 'staging')?.[1]).toMatch(/未登録/);
  });

  test('Summary に見出しと表のヘッダーを書く', () => {
    const r = runKeepalive({ env: fullEnv });
    expect(r.summary).toMatch(/\| 環境 \| 結果 \| HTTP \|/);
    expect(r.summary).toMatch(/\| --- \| --- \| --- \|/);
  });
});
