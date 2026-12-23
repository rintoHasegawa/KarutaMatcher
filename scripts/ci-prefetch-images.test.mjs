// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

import { imagesFromServices } from './ci-prefetch-images.mjs';

// CI のイメージの先読み（Issue #327）を仕様に沿って検証する．
//   - 版は Supabase CLI（supabase services -o json）から得る
//   - 先読みに失敗しても supabase start が取り直すので，ジョブを失敗させない（常に終了コード 0）
// 本物の docker・supabase は動かさない．スクリプトに渡す PATH は偽のコマンドを置いたディレクトリだけにする．

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, 'ci-prefetch-images.mjs');

// CLI 2.117.0 の出力の形．remote は常に空，先読みしないサービスも含まれる
const SERVICES = [
  { local: '17.6.1.167', name: 'supabase/postgres', remote: '' },
  { local: 'v2.196.0', name: 'supabase/gotrue', remote: '' },
  { local: 'v16.2', name: 'postgrest/postgrest', remote: '' },
  { local: 'v2.130.0', name: 'supabase/realtime', remote: '' },
  { local: 'v1.72.1', name: 'supabase/storage-api', remote: '' },
  { local: '2026.08.24-sha-8ec45b2', name: 'supabase/studio', remote: '' },
];

const IMAGES = [
  'public.ecr.aws/supabase/gotrue:v2.196.0',
  'public.ecr.aws/supabase/postgres:17.6.1.167',
  'public.ecr.aws/supabase/postgrest:v16.2',
  'public.ecr.aws/supabase/realtime:v2.130.0',
  'public.ecr.aws/supabase/storage-api:v1.72.1',
];

/** gotrue の版だけを差し替えた出力 */
function withGotrue(local) {
  return JSON.stringify(
    SERVICES.map((service) => (service.name === 'supabase/gotrue' ? { ...service, local } : service)),
  );
}

describe('imagesFromServices: 先に取得するイメージの決定', () => {
  test('CLI の版から，supabase start で使うサービスのイメージだけを返す', () => {
    const { images, missing } = imagesFromServices(JSON.stringify(SERVICES));
    expect([...images].sort()).toEqual(IMAGES);
    expect(missing).toEqual([]);
  });

  test('サービスが出力に無ければ missing に入れ，残りは返す', () => {
    const services = SERVICES.filter(({ name }) => name !== 'supabase/realtime');
    const { images, missing } = imagesFromServices(JSON.stringify(services));
    expect([...images].sort()).toEqual(IMAGES.filter((image) => !image.includes('realtime')));
    expect(missing).toEqual(['supabase/realtime']);
  });

  test('空の配列・null の要素でも例外にせず，すべて missing にする', () => {
    for (const json of ['[]', '[null, 1, "x"]']) {
      const { images, missing } = imagesFromServices(json);
      expect(images).toEqual([]);
      expect(missing).toHaveLength(IMAGES.length);
    }
  });

  test.each([undefined, null, '', 123, '-v1', '--all-tags', 'v1 v2', 'v1;id', 'v1\n', 'a/b', 'v1:2'])(
    '版が %j なら取得の対象にせず missing に入れる',
    (local) => {
      const { images, missing } = imagesFromServices(withGotrue(local));
      expect([...images].sort()).toEqual(IMAGES.filter((image) => !image.includes('gotrue')));
      expect(missing).toEqual(['supabase/gotrue']);
    },
  );

  test.each(['{}', 'null', '"v1"', '1'])('配列でない JSON（%s）は例外にする', (json) => {
    expect(() => imagesFromServices(json)).toThrow();
  });

  test.each(['', 'not json', '[{'])('JSON でない出力（%j）は例外にする', (json) => {
    expect(() => imagesFromServices(json)).toThrow();
  });
});

describe('CLI: 失敗しても終了コード 0', () => {
  // PATH に外部コマンドが無いので，bash の組み込みだけで書く
  const FAKE_SUPABASE = `#!/bin/bash
echo "$*" >> "$FAKE_DIR/supabase.log"
printf '%s' "$FAKE_SERVICES"
echo "A new version of Supabase CLI is available" >&2
exit "\${FAKE_SUPABASE_STATUS:-0}"
`;
  const FAKE_DOCKER = `#!/bin/bash
echo "$*" >> "$FAKE_DIR/docker.log"
if [[ -n "\${FAKE_DOCKER_FAIL:-}" && "$*" == *"$FAKE_DOCKER_FAIL"* ]]; then
  echo "pull error" >&2
  exit 1
fi
`;

  let tmp;
  let bin;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(os.tmpdir(), 'ci-prefetch-images-'));
    bin = path.join(tmp, 'bin');
    mkdirSync(bin);
  });

  afterEach(() => {
    rmSync(tmp, { recursive: true, force: true });
  });

  function install(name, script) {
    writeFileSync(path.join(bin, name), script);
    chmodSync(path.join(bin, name), 0o755);
  }

  function run(env = {}) {
    return spawnSync(process.execPath, [SCRIPT], {
      env: { PATH: bin, FAKE_DIR: tmp, FAKE_SERVICES: JSON.stringify(SERVICES), ...env },
      encoding: 'utf8',
    });
  }

  function readLog(name) {
    const file = path.join(tmp, `${name}.log`);
    return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : [];
  }

  /** docker pull されたイメージ（オプションは問わない） */
  function pulled() {
    const calls = readLog('docker').map((line) => line.split(' '));
    expect(calls.every(([command]) => command === 'pull')).toBe(true);
    return calls.map((args) => args.at(-1)).sort();
  }

  test('supabase services -o json の版で，対象のイメージを 1 回ずつ取得する', () => {
    install('supabase', FAKE_SUPABASE);
    install('docker', FAKE_DOCKER);
    const result = run();
    expect(result.status).toBe(0);
    expect(readLog('supabase')).toEqual(['services -o json']);
    expect(pulled()).toEqual(IMAGES);
  });

  test.each(IMAGES)('%s の取得に失敗しても，残りを取得して 0 で終わる', (image) => {
    install('supabase', FAKE_SUPABASE);
    install('docker', FAKE_DOCKER);
    const result = run({ FAKE_DOCKER_FAIL: image });
    expect(result.status).toBe(0);
    expect(pulled()).toEqual(IMAGES);
    // 失敗したイメージがログから分かる
    const failed = result.stdout.split('\n').filter((line) => line.includes('失敗'));
    expect(failed).toHaveLength(1);
    expect(failed[0]).toContain(image);
  });

  test('すべての取得に失敗しても 0 で終わる', () => {
    install('supabase', FAKE_SUPABASE);
    install('docker', FAKE_DOCKER);
    expect(run({ FAKE_DOCKER_FAIL: 'public.ecr.aws' }).status).toBe(0);
    expect(pulled()).toEqual(IMAGES);
  });

  test('版が分からないサービスはログに出し，残りを取得する', () => {
    install('supabase', FAKE_SUPABASE);
    install('docker', FAKE_DOCKER);
    const result = run({ FAKE_SERVICES: withGotrue('') });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('supabase/gotrue');
    expect(pulled()).toEqual(IMAGES.filter((image) => !image.includes('gotrue')));
  });

  test('docker が無くても 0 で終わる', () => {
    install('supabase', FAKE_SUPABASE);
    expect(run().status).toBe(0);
  });

  test('supabase が無くても 0 で終わり，何も取得しない', () => {
    install('docker', FAKE_DOCKER);
    expect(run().status).toBe(0);
    expect(pulled()).toEqual([]);
  });

  test('supabase が失敗したら，出力があっても使わずに 0 で終わる', () => {
    install('supabase', FAKE_SUPABASE);
    install('docker', FAKE_DOCKER);
    expect(run({ FAKE_SUPABASE_STATUS: '1' }).status).toBe(0);
    expect(pulled()).toEqual([]);
  });

  test.each(['', 'not json', '{}', 'null', '[]'])(
    'supabase の出力が %j でも 0 で終わり，何も取得しない',
    (services) => {
      install('supabase', FAKE_SUPABASE);
      install('docker', FAKE_DOCKER);
      expect(run({ FAKE_SERVICES: services }).status).toBe(0);
      expect(pulled()).toEqual([]);
    },
  );

  test('import しただけでは実行されない', () => {
    install('supabase', FAKE_SUPABASE);
    install('docker', FAKE_DOCKER);
    const result = spawnSync(
      process.execPath,
      ['--input-type=module', '-e', `await import(${JSON.stringify(SCRIPT)});`],
      { env: { PATH: bin, FAKE_DIR: tmp, FAKE_SERVICES: JSON.stringify(SERVICES) }, encoding: 'utf8' },
    );
    expect(result.status).toBe(0);
    expect(readLog('supabase')).toEqual([]);
    expect(readLog('docker')).toEqual([]);
  });
});
