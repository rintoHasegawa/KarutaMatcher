// @vitest-environment node
/**
 * /deploy-prod スキル（.claude/skills/deploy-prod/）と，それが参照する設定・ワークフロー・ドキュメントの整合の回帰テスト
 *
 * 仕様: Issue #221 の確定事項，docs/02_ENV/ENV_05「リリース手順」，ENV_06「デプロイ記録」，
 * .claude/skills/deploy-prod/SKILL.md・reference.md．
 * - /deploy-prod はユーザー起動限定（disable-model-invocation: true）で，最終確認（AskUserQuestion）の同意前にリリースを作らない
 * - 本番に出る操作（gh release create・タグの push）は permissions.ask に置き，allow に入れない
 * - reference.md が判定に使うワークフローのファイル名・ジョブ名・ステップ名は，ワークフローに実在する
 *   （ワークフロー側の名前を変えたときに手順書が古くなるのを検出する）
 * - gh release create は完全な SHA を --target に渡し，--generate-notes を付ける．タグの打ち直し・削除・force push を案内しない
 * - staging の確認は x-staging-bypass ヘッダーで行い，シークレットの値は書かない（STAGING_BYPASS_SECRET の名前の参照のみ）
 * - 本番・staging の URL はワークフローの値と一致する
 * - ENV_06 が存在し CLAUDE.md からリンクされる．/deploy-staging スキルは作らない
 * ワークフローを検査対象にするため deploy.test.ts と同じ場所に置く．YAML パーサーは依存に無いため，テキストとして検査する．
 */
import { existsSync, readFileSync } from 'fs';
import path from 'path';

// ---- ヘルパー（ci.test.ts・deploy.test.ts と同じもの．テストファイルからの import は相手のテストまで登録するため複製する） ----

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

/** ジョブ内の steps を 1 ステップずつに分けて返す */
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

/** トップレベル env のキーの値を返す */
function topLevelEnv(lines: string[], key: string): string | undefined {
  for (const line of topLevelBlock(lines, 'env')) {
    const match = line.match(new RegExp(`^ {2}${key}:\\s*(.*)$`));
    if (match) return match[1].replace(/^['"]|['"]$/g, '');
  }
  return undefined;
}

/** on 配下のトリガー名（インデント 2 のキー）を返す */
function triggerNames(lines: string[]): string[] {
  return topLevelBlock(lines, 'on')
    .filter((line) => /^ {2}\S/.test(line))
    .map((line) => line.trim().replace(/:.*$/, ''));
}

/** トップレベルのジョブ名を返す */
function jobNames(lines: string[]): string[] {
  return topLevelBlock(lines, 'jobs')
    .filter((line) => /^ {2}[^\s-][^:]*:$/.test(line))
    .map((line) => line.trim().replace(/:$/, ''));
}

// ---- 本テスト用のヘルパー ----

const repoRoot = path.resolve(__dirname, '../..');
const read = (relative: string) => readFileSync(path.join(repoRoot, relative), 'utf-8');

const WORKFLOW_FILES = ['release.yml', 'deploy-staging.yml', 'supabase-migrate.yml'] as const;
type WorkflowFile = (typeof WORKFLOW_FILES)[number];

function loadWorkflow(file: WorkflowFile) {
  const lines = stripComments(read(`.github/workflows/${file}`));
  const jobs = jobNames(lines);
  const stepNames = jobs.flatMap((job) =>
    jobSteps(jobBlock(lines, job))
      .map((step) => stepValue(step, 'name'))
      .filter((name): name is string => name !== undefined),
  );
  return { lines, code: lines.join('\n'), jobs, stepNames };
}

/** ステップ名の `${{ ... }}` を任意の文字列に当てはまる形にした正規表現 */
function stepNamePattern(name: string): RegExp {
  const parts = name.split(/\$\{\{[^}]*\}\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${parts.join('.+')}$`);
}

/** 参照された名前が，ワークフローのステップ名（完全一致，または「Link Supabase project」のような括弧の前までの省略）に当たるか */
function matchesStep(reference: string, stepNames: string[]): boolean {
  return stepNames.some((name) => {
    if (stepNamePattern(name).test(reference)) return true;
    const base = name.replace(/\s*\(.*\)$/, '');
    return base !== name && base === reference;
  });
}

/** Markdown のコードブロック（```bash 等）の中身を返す */
function codeBlocks(markdown: string): string[] {
  return [...markdown.matchAll(/```[a-z]*\n([\s\S]*?)```/g)].map((match) => match[1]);
}

/** frontmatter（先頭の --- から --- まで）のキーと値 */
function frontmatter(markdown: string): Record<string, string> {
  const match = markdown.match(/^---\n([\s\S]*?)\n---\n/);
  if (!match) return {};
  return Object.fromEntries(
    match[1]
      .split('\n')
      .map((line) => line.match(/^([\w-]+):\s*(.*)$/))
      .filter((m): m is RegExpMatchArray => m !== null)
      .map((m) => [m[1], m[2].replace(/^['"]|['"]$/g, '')]),
  );
}

/** reference.md の節（## 見出しから次の ## 見出しの前まで）を返す */
function section(markdown: string, heading: string): string {
  const start = markdown.indexOf(`## ${heading}`);
  if (start === -1) return '';
  const next = markdown.indexOf('\n## ', start + 1);
  return markdown.slice(start, next === -1 ? undefined : next);
}

const skillPath = '.claude/skills/deploy-prod/SKILL.md';
const referencePath = '.claude/skills/deploy-prod/reference.md';
const env05Path = 'docs/02_ENV/ENV_05_環境とリリース運用.md';
const env06Path = 'docs/02_ENV/ENV_06_デプロイ記録.md';

const skill = read(skillPath);
const reference = read(referencePath);
const workflows = Object.fromEntries(WORKFLOW_FILES.map((file) => [file, loadWorkflow(file)])) as Record<
  WorkflowFile,
  ReturnType<typeof loadWorkflow>
>;
const allStepNames = WORKFLOW_FILES.flatMap((file) => workflows[file].stepNames);

const PRODUCTION_URL = topLevelEnv(workflows['release.yml'].lines, 'PRODUCTION_URL');
const STAGING_URL = topLevelEnv(workflows['deploy-staging.yml'].lines, 'STAGING_URL');

// ---- テスト ----

describe('/deploy-prod スキルの起動条件 (SKILL.md)', () => {
  const meta = frontmatter(skill);

  it('frontmatter の name が deploy-prod である', () => {
    expect(meta.name).toBe('deploy-prod');
  });

  it('disable-model-invocation: true でユーザー起動限定になっている', () => {
    expect(meta['disable-model-invocation']).toBe('true');
  });

  it('最終確認（AskUserQuestion）のステップがリリース作成のステップより前にある', () => {
    const confirm = skill.indexOf('## ステップ 3: 最終確認');
    const create = skill.indexOf('## ステップ 4: リリースの作成');
    expect(confirm).toBeGreaterThan(-1);
    expect(create).toBeGreaterThan(confirm);
    expect(skill.slice(confirm, create)).toContain('AskUserQuestion');
    expect(skill.slice(confirm, create)).toMatch(/同意が得られなければ何もせず終了/);
  });

  it('不変条件に「最終確認の同意前にリリースを作成しない」がある', () => {
    expect(section(skill, '不変条件')).toMatch(/最終確認.*同意を得る前に.*リリース.*作成しない/);
  });

  it('参照する reference.md と ENV_05・ENV_06 が実在する', () => {
    expect(skill).toContain(referencePath);
    expect(skill).toContain(env06Path);
    for (const [, link] of skill.matchAll(/\]\((\.\.\/[^)]+)\)/g)) {
      expect(existsSync(path.resolve(repoRoot, path.dirname(skillPath), link)), link).toBe(true);
    }
  });
});

describe('本番に出る操作の権限 (.claude/settings.json)', () => {
  const settings = JSON.parse(read('.claude/settings.json')) as {
    permissions?: { allow?: string[]; ask?: string[]; deny?: string[] };
  };
  const allow = settings.permissions?.allow ?? [];
  const ask = settings.permissions?.ask ?? [];

  it.each([
    'Bash(gh release create:*)',
    'Bash(git push origin v:*)',
    'Bash(git push --tags:*)',
    'Bash(git push origin --tags:*)',
  ])('ask に %s がある（確認なしで本番に出さない）', (rule) => {
    expect(ask).toContain(rule);
  });

  it('allow に gh release・git push・git tag・gh workflow run が入っていない', () => {
    const risky = allow.filter((rule) =>
      /^Bash\((gh release|git push|git tag|gh workflow run|gh api)/.test(rule),
    );
    expect(risky).toEqual([]);
  });

  it('allow は gh pr merge のまま（ops-runner のマージ用）', () => {
    expect(allow).toContain('Bash(gh pr merge:*)');
  });
});

describe('reference.md が参照するワークフローの名前', () => {
  it.each(WORKFLOW_FILES)('%s が実在し，reference.md から参照されている', (file) => {
    expect(existsSync(path.join(__dirname, file))).toBe(true);
    expect(reference).toContain(file);
  });

  it('reference.md が `--workflow` / `gh workflow run` に渡すファイル名はすべて実在する', () => {
    const files = [...reference.matchAll(/(?:--workflow|gh workflow run)\s+([\w.-]+\.ya?ml)/g)].map((m) => m[1]);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) expect(existsSync(path.join(__dirname, file)), file).toBe(true);
  });

  it('reference.md が書くステップ名（`...` と「...」の英語の名前）は，いずれかのワークフローに実在する', () => {
    const quoted = [
      ...[...reference.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]),
      ...[...reference.matchAll(/「([^」\n]+)」/g)].map((m) => m[1]),
    ];
    // ステップ名の形: 大文字で始まる英単語 2 語以上（括弧の補足を許す）
    const candidates = [...new Set(quoted.filter((text) => /^[A-Z][a-z]+( [A-Za-z]+)+( \([a-z]+\))?$/.test(text)))];
    expect(candidates.length).toBeGreaterThan(5);
    const missing = candidates.filter((name) => !matchesStep(name, allStepNames));
    expect(missing).toEqual([]);
  });

  it('「ジョブ `release` の主なステップ」の一覧が release.yml のステップに実在し，その順に並ぶ', () => {
    const listStart = reference.indexOf('ジョブ `release` の主なステップ');
    expect(listStart).toBeGreaterThan(-1);
    const list = reference.slice(listStart, reference.indexOf('\n\n- ', listStart));
    const names = [...list.matchAll(/^\d+\. (.*)$/gm)].flatMap((m) =>
      [...m[1].matchAll(/`([^`]+)`/g)].map((n) => n[1]).filter((n) => /^[A-Z]/.test(n)),
    );
    expect(names).toEqual([
      'Verify tag is on main',
      'Link Supabase project (production)',
      'Push migrations (production)',
      'Install dependencies',
      'Deploy to Netlify (production)',
      'Verify production deployment',
      'Summary',
    ]);
    const { stepNames } = workflows['release.yml'];
    const indexes = names.map((name) => stepNames.indexOf(name));
    expect(indexes.every((index) => index !== -1), JSON.stringify({ names, stepNames })).toBe(true);
    expect([...indexes].sort((a, b) => a - b)).toEqual(indexes);
  });

  it('staging の判定に使うステップ名が deploy-staging.yml に実在し，その順に並ぶ', () => {
    const { stepNames } = workflows['deploy-staging.yml'];
    expect(reference).toContain('「Deploy to Netlify (staging)」→「Verify staging protection」');
    const deploy = stepNames.indexOf('Deploy to Netlify (staging)');
    const verify = stepNames.indexOf('Verify staging protection');
    expect(deploy).toBeGreaterThan(-1);
    expect(verify).toBeGreaterThan(deploy);
  });

  it('reference.md が書くジョブ名（ジョブ `release`・ジョブ `deploy`）が各ワークフローに実在する', () => {
    expect(reference).toContain('ジョブ `release`');
    expect(workflows['release.yml'].jobs).toContain('release');
    expect(reference).toContain('ジョブ `deploy`');
    expect(workflows['deploy-staging.yml'].jobs).toContain('deploy');
  });

  it('監視の jq の絞り込み（test("...")）が release.yml・staging の判定に使うステップをすべて拾う', () => {
    const filters = [...reference.matchAll(/select\(\.name \| test\("([^"]+)"\)\)/g)].map((m) => m[1]);
    expect(filters.length).toBe(2);
    const [releaseFilter, stagingFilter] = filters.map((f) => new RegExp(f));
    for (const name of [
      'Verify tag is on main',
      'Link Supabase project (production)',
      'Push migrations (production)',
      'Deploy to Netlify (production)',
      'Verify production deployment',
    ]) {
      expect(workflows['release.yml'].stepNames).toContain(name);
      expect(releaseFilter.test(name), name).toBe(true);
    }
    for (const name of ['Deploy to Netlify (staging)', 'Verify staging protection']) {
      expect(stagingFilter.test(name), name).toBe(true);
    }
  });

  it('reference.md が書くワークフローの挙動（トリガー・concurrency・ref の条件）がワークフローと一致する', () => {
    const release = workflows['release.yml'];
    const staging = workflows['deploy-staging.yml'];
    const migrate = workflows['supabase-migrate.yml'];

    expect(reference).toContain('`concurrency: release`');
    expect(topLevelBlock(release.lines, 'concurrency').join('\n')).toMatch(/group:\s*release\b/);

    expect(reference).toContain('`concurrency: deploy-staging`（`cancel-in-progress: false`）');
    const stagingConcurrency = topLevelBlock(staging.lines, 'concurrency').join('\n');
    expect(stagingConcurrency).toMatch(/group:\s*deploy-staging\b/);
    expect(stagingConcurrency).toMatch(/cancel-in-progress:\s*false/);

    // 出し直しは workflow_dispatch．ジョブ deploy は main 以外の ref では動かない
    expect(reference).toContain('gh workflow run deploy-staging.yml --ref main');
    expect(triggerNames(staging.lines)).toEqual(expect.arrayContaining(['push', 'workflow_dispatch']));
    expect(reference).toContain("`github.ref == 'refs/heads/main'`");
    expect(stepValue(jobBlock(staging.lines, 'deploy'), 'if')).toBe("github.ref == 'refs/heads/main'");
    // パスの絞り込みが無い（main への push のたびに走る）
    expect(topLevelBlock(staging.lines, 'on').join('\n')).not.toMatch(/paths(-ignore)?:/);

    // supabase-migrate.yml は supabase/migrations/** の変更でだけ走る
    expect(topLevelBlock(migrate.lines, 'on').join('\n')).toContain("'supabase/migrations/**'");

    // release.yml はタグの push で起動する
    expect(topLevelBlock(release.lines, 'on').join('\n')).toMatch(/tags:\s*\n\s*-\s*'v\*'/);
  });
});

describe('リリースの作成コマンド (reference.md)', () => {
  const blocks = codeBlocks(reference);
  const createCommand = blocks
    .flatMap((block) => block.split(/\n(?=\S)/))
    .find((command) => command.startsWith('gh release create'));

  it('gh release create が --target（完全な SHA）と --generate-notes を使う', () => {
    expect(createCommand).toBeDefined();
    expect(createCommand).toMatch(/--target\s+"<対象コミットの完全な SHA>"/);
    expect(createCommand).not.toMatch(/--target\s+["']?main\b/);
    expect(createCommand).toMatch(/--generate-notes/);
  });

  it('コマンドの中に gh release create は 1 か所だけ（作成は 1 回）', () => {
    const count = blocks.join('\n').match(/gh release create/g)?.length ?? 0;
    expect(count).toBe(1);
  });

  it.each([
    ['git push --force / -f', /git push\b[^\n]*(--force|\s-f\b)/],
    ['git tag -d / --delete', /git tag\b[^\n]*(\s-d\b|--delete)/],
    ['git push --delete（タグの削除）', /git push\b[^\n]*(--delete|\s-d\b|\s:refs\/tags)/],
    ['gh release delete', /gh release delete/],
    ['git push（そもそも push しない）', /git push\b/],
  ])('SKILL.md・reference.md のコマンドに %s が無い', (_, pattern) => {
    for (const block of [...codeBlocks(skill), ...blocks]) expect(block).not.toMatch(pattern);
  });

  it('タグの打ち直し・削除・force push をしない旨が書かれている', () => {
    expect(section(reference, '失敗時の対処')).toMatch(/タグの打ち直し・削除・force push はしない/);
    expect(section(skill, '不変条件')).toMatch(/タグの打ち直し・削除・force push はしない/);
  });
});

describe('staging の確認とシークレット (reference.md)', () => {
  const headerLines = reference.split('\n').filter((line) => /x-staging-bypass/i.test(line));

  it('staging の /api/health を x-staging-bypass ヘッダー付きで読む', () => {
    expect(headerLines.length).toBeGreaterThan(0);
    expect(reference).toMatch(/x-staging-bypass[\s\S]{0,200}staging--karuta-matcher\.netlify\.app\/api\/health/);
  });

  it('ヘッダーの値は STAGING_BYPASS_SECRET をファイルから読む式で，値そのものを書いていない', () => {
    for (const line of headerLines) {
      const value = line.match(/x-staging-bypass:\s*([^"]*)/i)?.[1] ?? '';
      expect(value, line).toMatch(/^\$\(.*STAGING_BYPASS_SECRET/);
    }
  });

  it('STAGING_BYPASS_SECRET に値を代入した記述が SKILL.md・reference.md・ENV_06 に無い', () => {
    for (const text of [skill, reference, read(env06Path)]) {
      expect(text).not.toMatch(/STAGING_BYPASS_SECRET\s*=\s*[^/\s'"]/);
      expect(text).not.toMatch(/STAGING_BASIC_AUTH_PASSWORD\s*=\s*\S/);
    }
  });

  it('シークレットを echo・cat・set -x で表示するコマンドが無い', () => {
    for (const block of codeBlocks(reference)) {
      expect(block).not.toMatch(/set -x/);
      expect(block).not.toMatch(/(echo|cat)\b[^\n]*(STAGING_BYPASS_SECRET|\.env\.verify\.staging)/);
    }
  });
});

describe('公開 URL (SKILL.md・reference.md・ENV_06 とワークフローの一致)', () => {
  it('release.yml の PRODUCTION_URL と deploy-staging.yml の STAGING_URL が想定の値である', () => {
    expect(PRODUCTION_URL).toBe('https://karuta-matcher.netlify.app');
    expect(STAGING_URL).toBe('https://staging--karuta-matcher.netlify.app');
  });

  it.each([
    ['SKILL.md', skill],
    ['reference.md', reference],
    ['ENV_06', read(env06Path)],
  ])('%s に出てくる netlify.app の URL は本番か staging のどちらか', (_, text) => {
    const urls = [...text.matchAll(/https:\/\/[\w.-]+\.netlify\.app/g)].map((m) => m[0]);
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect([PRODUCTION_URL, STAGING_URL]).toContain(url);
  });

  it('本番の確認で /api/health・/・/login・/privacy を本番 URL で読む', () => {
    const verify = section(reference, '公開 URL での確認');
    expect(verify).toContain(`${PRODUCTION_URL}/api/health`);
    expect(verify).toMatch(/for p in \/ \/login \/privacy;/);
    expect(verify).toContain(`"${PRODUCTION_URL}$p"`);
  });

  it('/api/health・/login・/privacy のルートが実在する', () => {
    expect(existsSync(path.join(repoRoot, 'src/app/(auth)/login/page.tsx'))).toBe(true);
    expect(existsSync(path.join(repoRoot, 'src/app/privacy/page.tsx'))).toBe(true);
    expect(existsSync(path.join(repoRoot, 'src/app/api/health/route.ts'))).toBe(true);
  });
});

describe('デプロイ記録 (ENV_06) とドキュメントのつながり', () => {
  it('ENV_06 が存在し，CLAUDE.md のドキュメント一覧からリンクされている', () => {
    expect(existsSync(path.join(repoRoot, env06Path))).toBe(true);
    expect(read('CLAUDE.md')).toContain(`- デプロイ記録: ${env06Path}`);
  });

  it('ENV_05 から ENV_06 と /deploy-prod が参照されている', () => {
    const env05 = read(env05Path);
    expect(env05).toContain('](ENV_06_デプロイ記録.md)');
    expect(env05).toContain('/deploy-prod');
  });

  it('ENV_06 に記録ルールと一覧表があり，各リリースが一覧と詳細の両方に新しい順で載っている', () => {
    const env06 = read(env06Path);
    expect(env06).toContain('## 記録ルール');
    expect(env06).toContain('| 日時（JST） | バージョン | コミット | 結果 | 所要 | 実行ログ |');
    const rows = section(env06, '一覧')
      .split('\n')
      .filter((line) => /^\| \d{4}-\d{2}-\d{2} \d{2}:\d{2} \|/.test(line));
    // リリースのたびに 1 行ずつ増える（件数は固定しない）
    expect(rows.length).toBeGreaterThanOrEqual(1);
    const versions = rows.map((row) => row.match(/\[(v\d+\.\d+\.\d+)\]/)?.[1]);
    expect(versions.every(Boolean)).toBe(true);
    // 初回リリースは常に最下行に残る
    expect(versions[versions.length - 1]).toBe('v1.0.0');
    // 新しいものを上に書く（日時の降順）
    const dates = rows.map((row) => row.slice(2, 18));
    expect([...dates].sort().reverse()).toEqual(dates);
    for (const row of rows) {
      expect(row).toMatch(/\| (成功|失敗（[^|]+）) \|/);
    }
    const details = section(env06, '詳細');
    for (const version of versions) {
      expect(details).toContain(`### ${version} (`);
    }
  });

  it('reference.md の記録先と記録ルールが ENV_06 の節を指している', () => {
    const record = section(reference, 'デプロイ記録の追記');
    expect(record).toContain(env06Path);
    expect(record).toMatch(/「一覧」表の先頭行と「詳細」節の先頭/);
    expect(record).toMatch(/コミットはしない/);
  });
});

describe('作らないもの', () => {
  it('/deploy-staging スキルが存在しない（staging は main への push で自動配信する）', () => {
    expect(existsSync(path.join(repoRoot, '.claude/skills/deploy-staging'))).toBe(false);
  });
});
