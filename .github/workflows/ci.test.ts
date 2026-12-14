/**
 * CI ワークフロー（.github/workflows/ci.yml）の回帰テスト
 *
 * フォークからの PR でシークレットが渡らない構成と，PR・main への push で
 * lint・型チェック・ユニットテストを実行する構成が将来崩れないことを守る．
 * YAML パーサーは依存に無いため，コメントを除いたテキストとして検査する．
 */
import { readFileSync } from 'fs';
import path from 'path';

const ciPath = path.resolve(__dirname, 'ci.yml');
const packageJsonPath = path.resolve(__dirname, '../../package.json');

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

const raw = readFileSync(ciPath, 'utf-8');
const lines = stripComments(raw);
const code = lines.join('\n');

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

  test('checkout は persist-credentials: false で GITHUB_TOKEN を作業ツリーに残さない', () => {
    expect(code).toMatch(/uses:\s*actions\/checkout@/);
    expect(code).toMatch(/persist-credentials:\s*false/);
  });
});

describe('ci.yml: 実行内容', () => {
  test.each(['npm run lint', 'npm run typecheck', 'npm run test'])('%s を実行する', (command) => {
    const runs = lines
      .filter((line) => /^\s+(-\s+)?run:/.test(line))
      .map((line) => line.replace(/^\s+(-\s+)?run:\s*/, ''));
    expect(runs).toContain(command);
  });

  test('依存は npm ci でインストールする', () => {
    expect(code).toMatch(/^\s+(-\s+)?run:\s*npm ci$/m);
  });

  test('依存のインストール → lint → 型チェック → テストの順に実行する', () => {
    const order = ['npm ci', 'npm run lint', 'npm run typecheck', 'npm run test'].map((command) =>
      lines.findIndex((line) => line.trim().replace(/^-\s+/, '') === `run: ${command}`),
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});

describe('package.json: CI から呼ぶスクリプト', () => {
  const scripts = (
    JSON.parse(readFileSync(packageJsonPath, 'utf-8')) as { scripts: Record<string, string> }
  ).scripts;

  test('typecheck は tsc --noEmit を実行する（型エラーで失敗する）', () => {
    expect(scripts.typecheck).toMatch(/\btsc\b[^&|;]*--noEmit/);
  });

  test('lint と test のスクリプトが定義されている', () => {
    expect(scripts.lint).toBeTruthy();
    expect(scripts.test).toBeTruthy();
  });
});
