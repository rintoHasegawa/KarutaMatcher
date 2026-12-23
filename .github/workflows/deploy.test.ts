// @vitest-environment node
/**
 * デプロイのワークフロー（.github/workflows/deploy-staging.yml・release.yml）の回帰テスト
 *
 * 仕様: docs/02_ENV/ENV_03「Netlify プロジェクトの作成」「リリース」，ENV_05「リリース」．
 * - staging は main への push（と手動実行）で `netlify deploy --build --context deploy-preview --alias staging`
 *   を実行し，デプロイ後に staging の保護（realm 付きの 401）を確認する
 * - 本番はリリースタグで，マイグレーションの後に `netlify deploy --build --prod --context production` を実行し，
 *   本番の /api/health がタグのコミットを返すことを確認する
 * - 両方とも `--env APP_COMMIT_SHA=<コミット> --env APP_ENV=<staging|production>` を渡す
 * - Netlify CLI の版は固定（latest にしない）で，両ワークフローで揃える
 * - フォークの PR からは起動しない（pull_request / pull_request_target を使わない）
 * YAML パーサーは依存に無いため，ci.test.ts と同じくコメントを除いたテキストとして検査する．
 * deploy コマンドは `run: >-` の折り返し複数行で書かれるため，ステップのブロック全体を検査する．
 */
import { readdirSync, readFileSync } from 'fs';
import path from 'path';

// ---- ヘルパー（ci.test.ts と同じもの．テストファイルからの import は相手のテストまで登録するため複製する） ----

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

/** ステップのキーの値（`- key: value` または `  key: value`）を返す（1 行目のみ） */
function stepValue(step: string[], key: string): string | undefined {
  for (const line of step) {
    const match = line.match(new RegExp(`^\\s+(?:-\\s+)?${key}:\\s*(.*)$`));
    if (match) return match[1];
  }
  return undefined;
}

const usesAction = (action: string) => (step: string[]) =>
  (stepValue(step, 'uses') ?? '').startsWith(`${action}@`);

/** ワークフローの全ジョブのステップを返す */
function allJobSteps(workflowLines: string[]): string[][] {
  return topLevelBlock(workflowLines, 'jobs')
    .filter((line) => /^ {2}[^\s-][^:]*:$/.test(line))
    .map((line) => line.trim().replace(/:$/, ''))
    .flatMap((job) => jobSteps(jobBlock(workflowLines, job)));
}

// ---- 本テスト用のヘルパー ----

/** ステップのブロック全体（折り返しの run を含む）を 1 つの文字列にする */
const stepText = (step: string[]): string => step.join('\n');

/** Netlify CLI を呼び出すステップか */
const isNetlifyStep = (step: string[]): boolean => /netlify-cli/.test(stepText(step));

/** netlify deploy を実行するステップか */
const isNetlifyDeployStep = (step: string[]): boolean =>
  /netlify-cli@\S+\s+deploy\b/.test(stepText(step));

/** ステップの env（`env:` 配下）のキーの値を返す */
function stepEnv(step: string[], key: string): string | undefined {
  const envIndex = step.findIndex((line) => /^\s+env:$/.test(line));
  if (envIndex === -1) return undefined;
  const envIndent = step[envIndex].match(/^(\s*)/)?.[1].length ?? 0;
  for (const line of step.slice(envIndex + 1)) {
    const indent = line.match(/^(\s*)/)?.[1].length ?? 0;
    if (indent <= envIndent) break;
    const match = line.match(new RegExp(`^\\s+${key}:\\s*(.*)$`));
    if (match) return match[1];
  }
  return undefined;
}

/** on 配下のトリガー名（インデント 2 のキー）を返す */
function triggerNames(lines: string[]): string[] {
  return topLevelBlock(lines, 'on')
    .filter((line) => /^ {2}\S/.test(line))
    .map((line) => line.trim().replace(/:.*$/, ''));
}

/** トップレベル env のキーの値を返す */
function topLevelEnv(lines: string[], key: string): string | undefined {
  for (const line of topLevelBlock(lines, 'env')) {
    const match = line.match(new RegExp(`^ {2}${key}:\\s*(.*)$`));
    if (match) return match[1].replace(/^['"]|['"]$/g, '');
  }
  return undefined;
}

const SEMVER = /^\d+\.\d+\.\d+$/;
const COMMIT_SHA_ENV = /--env[ =]["']?APP_COMMIT_SHA=(\$\{GITHUB_SHA\}|\$GITHUB_SHA|\$\{\{\s*github\.sha\s*\}\})["']?(\s|$)/;
const appEnvFlag = (value: string) => new RegExp(`--env[ =]["']?APP_ENV=${value}["']?(\\s|$)`);

const workflowsDir = __dirname;
const workflows = readdirSync(workflowsDir)
  .filter((file) => /\.ya?ml$/.test(file))
  .sort()
  .map((file) => {
    const raw = readFileSync(path.join(workflowsDir, file), 'utf-8');
    const lines = stripComments(raw);
    return { file, raw, lines, code: lines.join('\n'), steps: allJobSteps(lines) };
  });

function loadWorkflow(file: string) {
  const workflow = workflows.find((w) => w.file === file);
  if (!workflow) throw new Error(`${file} が見つからない`);
  return workflow;
}

// ---- 全ワークフロー ----

describe('全ワークフロー: Netlify CLI の版', () => {
  const netlifyWorkflows = workflows.filter(({ code }) => /netlify-cli/.test(code));

  test('netlify-cli を使う既知のワークフロー（deploy-staging.yml・release.yml）を走査で拾えている', () => {
    expect(netlifyWorkflows.map(({ file }) => file)).toEqual(
      expect.arrayContaining(['deploy-staging.yml', 'release.yml']),
    );
  });

  test.each(netlifyWorkflows.map(({ file, lines, steps }) => [file, lines, steps] as const))(
    '%s: すべての netlify-cli の指定が固定の semver（latest・範囲指定でない）',
    (_file, lines, steps) => {
      const mentions = lines.filter((line) => /netlify-cli/.test(line));
      // ステップ分割の取りこぼしが無いこと（netlify-cli を書いた行がすべてステップ内にある）
      const mentionsInSteps = steps.filter(isNetlifyStep).flat().filter((l) => /netlify-cli/.test(l));
      expect(mentionsInSteps.length).toBe(mentions.length);
      for (const line of mentions) {
        const versions = [...line.matchAll(/netlify-cli(@(\S*))?/g)].map((m) => m[2]);
        for (const version of versions) {
          expect(version).toBeDefined();
          expect(version).toMatch(SEMVER);
        }
      }
    },
  );

  test('netlify-cli の版がすべてのワークフローで一致する', () => {
    const versions = netlifyWorkflows.flatMap(({ code }) =>
      [...code.matchAll(/netlify-cli@(\S+)/g)].map((m) => m[1]),
    );
    expect(versions.length).toBeGreaterThanOrEqual(2);
    expect(new Set(versions).size).toBe(1);
    expect(versions[0]).toMatch(SEMVER);
  });

  test.each(workflows.map(({ file, code }) => [file, code] as const))(
    '%s: 版を固定しない Netlify CLI の呼び出し（npx netlify / グローバルの netlify コマンド）が無い',
    (_file, code) => {
      expect(code).not.toMatch(/npx\s+(--yes\s+|-y\s+)?netlify(\s|$)/);
      expect(code).not.toMatch(/(^|[\s;&|(]|run:\s*)netlify\s+(deploy|build|link)\b/m);
      expect(code).not.toMatch(/npm\s+(install|i)\s+(-g\s+)?netlify-cli(?!@\d)/);
    },
  );
});

describe('全ワークフロー: Vercel の痕跡', () => {
  test.each(workflows.map(({ file, code }) => [file, code] as const))(
    '%s: コメント以外に vercel の文字列が残っていない',
    (_file, code) => {
      expect(code).not.toMatch(/vercel/i);
    },
  );
});

describe('全ワークフロー: デプロイのシークレット', () => {
  test('NETLIFY_AUTH_TOKEN を参照するのは deploy-staging.yml と release.yml だけ', () => {
    const files = workflows
      .filter(({ code }) => /secrets\.NETLIFY_AUTH_TOKEN/.test(code))
      .map(({ file }) => file);
    expect(files).toEqual(['deploy-staging.yml', 'release.yml']);
  });

  test.each(
    workflows
      .filter(({ code }) => /secrets\.NETLIFY_/.test(code))
      .map(({ file, lines }) => [file, lines] as const),
  )('%s: Netlify のシークレットを使うワークフローは PR から起動しない', (_file, lines) => {
    const triggers = triggerNames(lines);
    expect(triggers).not.toContain('pull_request');
    expect(triggers).not.toContain('pull_request_target');
    expect(triggers).not.toContain('workflow_run');
  });
});

// ---- deploy-staging.yml ----

describe('deploy-staging.yml', () => {
  const { lines, code, steps } = loadWorkflow('deploy-staging.yml');
  const deploySteps = steps.filter(isNetlifyDeployStep);
  const deployStep = deploySteps[0] ?? [];
  const deployText = stepText(deployStep);
  const deployIndex = steps.findIndex(isNetlifyDeployStep);

  describe('トリガー', () => {
    test('トリガーは push と workflow_dispatch のみ', () => {
      expect(triggerNames(lines).sort()).toEqual(['push', 'workflow_dispatch']);
    });

    test('push は main ブランチのみ（タグでは起動しない）', () => {
      const on = topLevelBlock(lines, 'on').join('\n');
      expect(on).toMatch(/^\s+push:\s*\n\s+branches:\s*\n\s+-\s+['"]?main['"]?\s*$/m);
      expect(on).not.toMatch(/tags:/);
      const branchEntries = topLevelBlock(lines, 'on').filter((line) => /^\s+-\s+/.test(line));
      expect(branchEntries.map((l) => l.replace(/^\s+-\s+/, '').replace(/['"]/g, ''))).toEqual([
        'main',
      ]);
    });

    test('pull_request / pull_request_target / workflow_run を使わない', () => {
      expect(code).not.toMatch(/pull_request/);
      expect(code).not.toMatch(/workflow_run/);
    });
  });

  describe('権限', () => {
    test('トップレベルの permissions は contents: read のみ', () => {
      expect(topLevelBlock(lines, 'permissions')).toEqual(['permissions:', '  contents: read']);
    });

    test('permissions の指定はトップレベルの 1 箇所だけ', () => {
      expect(lines.filter((line) => /^\s*permissions:/.test(line))).toEqual(['permissions:']);
    });

    test('write 権限・write-all を付与しない', () => {
      expect(code).not.toMatch(/:\s*write\b/);
      expect(code).not.toMatch(/write-all/);
    });

    test('すべての checkout が persist-credentials: false', () => {
      const checkoutLines = lines.filter((line) => /uses:\s*actions\/checkout@/.test(line));
      const checkouts = steps.filter(usesAction('actions/checkout'));
      expect(checkouts.length).toBeGreaterThan(0);
      expect(checkouts.length).toBe(checkoutLines.length);
      for (const step of checkouts) {
        expect(stepValue(step, 'persist-credentials')).toBe('false');
      }
    });
  });

  describe('Netlify デプロイ', () => {
    test('netlify deploy のステップがちょうど 1 つある', () => {
      expect(deploySteps.length).toBe(1);
    });

    test('--build でランナー上でビルドする', () => {
      expect(deployText).toMatch(/--build(\s|$)/);
    });

    test('--alias staging を付ける（固定 URL の下書きデプロイ）', () => {
      expect(deployText).toMatch(/--alias[ =]["']?staging["']?(\s|$)/);
    });

    test('--context deploy-preview を付ける（staging の環境変数でビルドする）', () => {
      expect(deployText).toMatch(/--context[ =]["']?deploy-preview["']?(\s|$)/);
    });

    test('--prod を付けない（本番に出さない）', () => {
      expect(deployText).not.toMatch(/--prod\b/);
      expect(code).not.toMatch(/--prod\b/);
    });

    test('--env APP_COMMIT_SHA にコミットを渡す', () => {
      expect(deployText).toMatch(COMMIT_SHA_ENV);
    });

    test('--env APP_ENV=staging を渡す', () => {
      expect(deployText).toMatch(appEnvFlag('staging'));
      expect(deployText).not.toMatch(appEnvFlag('production'));
    });

    test('シークレット NETLIFY_AUTH_TOKEN・NETLIFY_SITE_ID を渡す', () => {
      expect(stepEnv(deployStep, 'NETLIFY_AUTH_TOKEN')).toMatch(
        /^\$\{\{\s*secrets\.NETLIFY_AUTH_TOKEN\s*\}\}$/,
      );
      expect(stepEnv(deployStep, 'NETLIFY_SITE_ID')).toMatch(
        /^\$\{\{\s*secrets\.NETLIFY_SITE_ID\s*\}\}$/,
      );
    });

    test('依存のインストール（npm ci）の後にデプロイする', () => {
      const npmCi = steps.findIndex((step) => stepValue(step, 'run') === 'npm ci');
      expect(npmCi).toBeGreaterThanOrEqual(0);
      expect(deployIndex).toBeGreaterThan(npmCi);
    });
  });

  describe('保護の確認', () => {
    test('STAGING_URL は staging の固定 URL', () => {
      expect(topLevelEnv(lines, 'STAGING_URL')).toBe('https://staging--karuta-matcher.netlify.app');
    });

    test('デプロイ後に，認証なしで 401 と realm 付きの Basic 認証を返すことを確かめるステップがある', () => {
      const verifyIndex = steps.findIndex(
        (step, index) =>
          index > deployIndex &&
          /401/.test(stepText(step)) &&
          /www-authenticate/i.test(stepText(step)) &&
          /Basic realm="KarutaMatcher staging"/.test(stepText(step)),
      );
      expect(deployIndex).toBeGreaterThanOrEqual(0);
      expect(verifyIndex).toBeGreaterThan(deployIndex);
      const verifyText = stepText(steps[verifyIndex]);
      // staging の URL に対して確認し，満たさなければ失敗させる
      expect(verifyText).toMatch(/\$\{?STAGING_URL\}?/);
      expect(verifyText).toMatch(/exit 1/);
      // 認証情報（バイパス用のシークレット等）を付けずに確認する
      expect(verifyText).not.toMatch(/secrets\./);
      expect(verifyText).not.toMatch(/STAGING_BYPASS_SECRET\s*=|-u\s|--user\b|Authorization:/i);
    });
  });
});

// ---- release.yml ----

describe('release.yml', () => {
  const { lines, code, steps } = loadWorkflow('release.yml');
  const deploySteps = steps.filter(isNetlifyDeployStep);
  const deployStep = deploySteps[0] ?? [];
  const deployText = stepText(deployStep);
  const deployIndex = steps.findIndex(isNetlifyDeployStep);

  describe('トリガー', () => {
    test('トリガーは v* タグの push のみ', () => {
      expect(triggerNames(lines)).toEqual(['push']);
      const on = topLevelBlock(lines, 'on').join('\n');
      expect(on).toMatch(/^\s+push:\s*\n\s+tags:\s*\n\s+-\s+['"]v\*['"]\s*$/m);
      expect(on).not.toMatch(/branches:/);
    });

    test('pull_request / pull_request_target / workflow_run を使わない', () => {
      expect(code).not.toMatch(/pull_request/);
      expect(code).not.toMatch(/workflow_run/);
    });

    test('permissions は contents: read のみ', () => {
      expect(topLevelBlock(lines, 'permissions')).toEqual(['permissions:', '  contents: read']);
      expect(code).not.toMatch(/:\s*write\b/);
    });
  });

  describe('Netlify 本番デプロイ', () => {
    test('netlify deploy のステップがちょうど 1 つある', () => {
      expect(deploySteps.length).toBe(1);
    });

    test('--build でランナー上でビルドする', () => {
      expect(deployText).toMatch(/--build(\s|$)/);
    });

    test('--prod を付ける', () => {
      expect(deployText).toMatch(/--prod(\s|$)/);
    });

    test('--context production を付ける（省略すると dev コンテキストになる）', () => {
      expect(deployText).toMatch(/--context[ =]["']?production["']?(\s|$)/);
    });

    test('--alias を付けない（本番は下書きデプロイではない）', () => {
      expect(deployText).not.toMatch(/--alias\b/);
    });

    test('--env APP_COMMIT_SHA にコミットを渡す', () => {
      expect(deployText).toMatch(COMMIT_SHA_ENV);
    });

    test('--env APP_ENV=production を渡す', () => {
      expect(deployText).toMatch(appEnvFlag('production'));
      expect(deployText).not.toMatch(appEnvFlag('staging'));
    });

    test('シークレット NETLIFY_AUTH_TOKEN・NETLIFY_SITE_ID を渡す', () => {
      expect(stepEnv(deployStep, 'NETLIFY_AUTH_TOKEN')).toMatch(
        /^\$\{\{\s*secrets\.NETLIFY_AUTH_TOKEN\s*\}\}$/,
      );
      expect(stepEnv(deployStep, 'NETLIFY_SITE_ID')).toMatch(
        /^\$\{\{\s*secrets\.NETLIFY_SITE_ID\s*\}\}$/,
      );
    });
  });

  describe('実行順', () => {
    const runStartsWith = (prefix: string) => (step: string[]) =>
      (stepValue(step, 'run') ?? '').startsWith(prefix);

    test('タグが main 上にあることの確認 → supabase link → supabase db push → Netlify デプロイ の順', () => {
      const guard = steps.findIndex((step) => /merge-base --is-ancestor/.test(stepText(step)));
      const link = steps.findIndex(runStartsWith('supabase link'));
      const push = steps.findIndex(runStartsWith('supabase db push'));
      const indices = [guard, link, push, deployIndex];
      expect(indices.every((index) => index >= 0)).toBe(true);
      expect([...indices].sort((a, b) => a - b)).toEqual(indices);
    });

    test('マイグレーション（supabase db push）は 1 回だけで，デプロイより前', () => {
      const pushes = steps.filter(runStartsWith('supabase db push'));
      expect(pushes.length).toBe(1);
      expect(steps.indexOf(pushes[0])).toBeLessThan(deployIndex);
    });
  });

  describe('本番の確認', () => {
    test('PRODUCTION_URL は Netlify の本番 URL', () => {
      expect(topLevelEnv(lines, 'PRODUCTION_URL')).toBe('https://karuta-matcher.netlify.app');
    });

    test('デプロイ後に，本番の /api/health がタグのコミットを返すことを確かめるステップがある', () => {
      const verifyIndex = steps.findIndex(
        (step, index) =>
          index > deployIndex &&
          /\$\{?PRODUCTION_URL\}?\/api\/health/.test(stepText(step)) &&
          /GITHUB_SHA/.test(stepText(step)),
      );
      expect(deployIndex).toBeGreaterThanOrEqual(0);
      expect(verifyIndex).toBeGreaterThan(deployIndex);
      const verifyText = stepText(steps[verifyIndex]);
      expect(verifyText).toMatch(/\.commit\b/);
      expect(verifyText).toMatch(/exit 1/);
    });
  });
});
