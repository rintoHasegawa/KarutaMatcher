// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, test } from 'vitest';

// scripts/dump-seed.sh の書き出し（Issue #180: verify- の検証データとその従属行を書き出さない）を検証する．
// 本物の docker / DB には触れない．PATH の先頭に偽の docker を置き，
//   docker ps                 → FAKE_DOCKER_NAMES のコンテナ名
//   docker exec ... psql      → 標準入力（除外対象を集める SQL）を記録し，FAKE_PSQL_OUT の内容を返す
//                              （DB が返すはずの「exclude/conflict<TAB>テーブル<TAB>id」の行を与える）
//   docker exec ... pg_dump -t public.<table> → FAKE_DUMP_DIR/<table>.sql の内容を返す
// とする．除外対象の SQL 自体は実 DB でしか評価できないため，ここでは「DB が返した除外対象の行を
// 正しく落とすこと」「参照の衝突で中止すること」を検証する．

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DUMP = path.join(HERE, 'dump-seed.sh');
const CONTAINER = 'supabase_db_KarutaMatcher';

const FAKE_DOCKER = `#!/bin/bash
case "$1" in
  ps) printf '%s\\n' "\${FAKE_DOCKER_NAMES:-}" ;;
  exec)
    if [[ "$*" == *psql* ]]; then
      cat > "$FAKE_PSQL_LOG"
      if [ -n "\${FAKE_PSQL_FAIL:-}" ]; then echo "psql: error" >&2; exit 2; fi
      cat "$FAKE_PSQL_OUT"
      exit 0
    fi
    if [[ "$*" == *pg_dump* ]]; then
      for a in "$@"; do case "$a" in public.*) t=\${a#public.};; esac; done
      echo "--"
      echo "-- PostgreSQL database dump"
      [ -f "$FAKE_DUMP_DIR/$t.sql" ] && cat "$FAKE_DUMP_DIR/$t.sql"
      exit 0
    fi
    ;;
esac
`;

const ORG_OK = 'c0000000-0000-0000-0000-000000000001';
const ORG_VERIFY = 'c0000000-0000-0000-0000-0000000000ff';
const GT_OK = 'g0000000-0000-0000-0000-000000000001';
const GT_VERIFY = 'g0000000-0000-0000-0000-0000000000ff';
const GO_OK = 'o0000000-0000-0000-0000-000000000001';
const GO_VERIFY = 'o0000000-0000-0000-0000-0000000000ff';
const PL_OK1 = 'p0000000-0000-0000-0000-000000000001';
const PL_OK2 = 'p0000000-0000-0000-0000-000000000002';
const PL_VERIFY = 'p0000000-0000-0000-0000-0000000000ff';
const PL_VERIFY_ORG = 'p0000000-0000-0000-0000-0000000000fe';
const MA_OK = 'm0000000-0000-0000-0000-000000000001';
const MA_VERIFY = 'm0000000-0000-0000-0000-0000000000ff';

const ins = (table, id, rest) => `INSERT INTO public.${table} VALUES ('${id}', ${rest});`;

const DUMPS = {
  grade_templates: [
    ins('grade_templates', GT_OK, `'中高生用', '${ORG_OK}'`),
    ins('grade_templates', GT_VERIFY, `'verify-tmpl', '${ORG_VERIFY}'`),
  ],
  grade_options: [
    ins('grade_options', GO_OK, `'${GT_OK}', '高3', 1`),
    ins('grade_options', GO_VERIFY, `'${GT_VERIFY}', 'verify-opt', 1`),
  ],
  organizations: [
    ins('organizations', ORG_OK, `'テストかるた会', '${GT_OK}', '[]'`),
    ins('organizations', ORG_VERIFY, `'verify-org', '${GT_VERIFY}', '[]'`),
  ],
  players: [
    ins('players', PL_OK1, `'${ORG_OK}', '葵', '${GO_OK}', 'A'`),
    ins('players', PL_OK2, `'${ORG_OK}', '花音', NULL, 'B'`),
    ins('players', PL_VERIFY, `'${ORG_OK}', 'verify-a', NULL, 'C'`),
    ins('players', PL_VERIFY_ORG, `'${ORG_VERIFY}', '架空', '${GO_VERIFY}', 'C'`),
  ],
  matches: [
    ins('matches', MA_OK, `'${ORG_OK}', '${PL_OK1}', '${PL_OK2}'`),
    ins('matches', MA_VERIFY, `'${ORG_OK}', '${PL_OK1}', '${PL_VERIFY}'`),
  ],
};

const EXCLUDED_ROWS = [
  ['exclude', 'organizations', ORG_VERIFY],
  ['exclude', 'grade_templates', GT_VERIFY],
  ['exclude', 'grade_options', GO_VERIFY],
  ['exclude', 'players', PL_VERIFY],
  ['exclude', 'players', PL_VERIFY_ORG],
  ['exclude', 'matches', MA_VERIFY],
];

let work;
let env;
const ORIGINAL_SEED = '-- 元の seed.sql\n';

beforeEach(() => {
  work = mkdtempSync(path.join(os.tmpdir(), 'dump-seed-'));
  const bin = path.join(work, 'bin');
  const dumpDir = path.join(work, 'dumps');
  mkdirSync(bin);
  mkdirSync(dumpDir);
  mkdirSync(path.join(work, 'repo', 'supabase'), { recursive: true });
  writeFileSync(path.join(bin, 'docker'), FAKE_DOCKER);
  chmodSync(path.join(bin, 'docker'), 0o755);
  for (const [table, lines] of Object.entries(DUMPS)) {
    writeFileSync(path.join(dumpDir, `${table}.sql`), lines.join('\n') + '\n');
  }
  writeFileSync(path.join(work, 'repo', 'supabase', 'seed.sql'), ORIGINAL_SEED);
  setPsqlOut(EXCLUDED_ROWS);
  env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    FAKE_DOCKER_NAMES: `other_container\n${CONTAINER}`,
    FAKE_PSQL_OUT: path.join(work, 'psql-out.tsv'),
    FAKE_PSQL_LOG: path.join(work, 'psql-in.sql'),
    FAKE_DUMP_DIR: dumpDir,
  };
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

function setPsqlOut(rows) {
  writeFileSync(
    path.join(work, 'psql-out.tsv'),
    rows.map((r) => r.join('\t')).join('\n') + (rows.length ? '\n' : ''),
  );
}

function runDump(extraEnv = {}, args = []) {
  return spawnSync('bash', [DUMP, ...args], {
    cwd: path.join(work, 'repo'),
    env: { ...env, ...extraEnv },
    encoding: 'utf8',
    timeout: 30000,
  });
}

const readSeed = () => readFileSync(path.join(work, 'repo', 'supabase', 'seed.sql'), 'utf8');

describe('dump-seed.sh: 検証データの除外', () => {
  test('除外対象（verify- の行と従属する行）を書き出さず，それ以外は書き出す', () => {
    const r = runDump();
    expect(r.status).toBe(0);
    const seed = readSeed();

    for (const id of [ORG_VERIFY, GT_VERIFY, GO_VERIFY, PL_VERIFY, PL_VERIFY_ORG, MA_VERIFY]) {
      expect(seed).not.toContain(id);
    }
    expect(seed).not.toContain('verify-');
    for (const id of [ORG_OK, GT_OK, GO_OK, PL_OK1, PL_OK2, MA_OK]) {
      expect(seed).toContain(`VALUES ('${id}'`);
    }
  });

  test('除外対象が無ければ全行を書き出す', () => {
    setPsqlOut([]);
    const r = runDump();
    expect(r.status).toBe(0);
    const seed = readSeed();
    for (const lines of Object.values(DUMPS)) {
      for (const line of lines) expect(seed).toContain(line);
    }
  });

  test('除外はテーブルごと: 同じ id でも別テーブルの行は落とさない', () => {
    setPsqlOut([['exclude', 'matches', PL_OK1]]);
    const r = runDump();
    expect(r.status).toBe(0);
    expect(readSeed()).toContain(`INSERT INTO public.players VALUES ('${PL_OK1}'`);
  });

  test('id の前方一致で別の行を落とさない（境界）', () => {
    // PL_OK1 の先頭部分だけを除外対象にしても PL_OK1 は残る
    setPsqlOut([['exclude', 'players', PL_OK1.slice(0, -1)]]);
    const r = runDump();
    expect(r.status).toBe(0);
    expect(readSeed()).toContain(`VALUES ('${PL_OK1}'`);
  });

  test('INSERT 行以外（pg_dump のコメント等）は書き出さない', () => {
    runDump();
    expect(readSeed()).not.toContain('PostgreSQL database dump');
  });

  test('テーブルの順序は grade_templates → grade_options → organizations → players → matches', () => {
    setPsqlOut([]);
    runDump();
    const seed = readSeed();
    const pos = ['grade_templates', 'grade_options', 'organizations', 'players', 'matches'].map(
      (t) => seed.indexOf(`INSERT INTO public.${t} `),
    );
    expect(pos.every((p) => p >= 0)).toBe(true);
    expect([...pos].sort((a, b) => a - b)).toEqual(pos);
  });

  test('除外対象を集める SQL は 4 テーブルの verify- を対象にする', () => {
    runDump();
    const sql = readFileSync(path.join(work, 'psql-in.sql'), 'utf8');
    for (const t of ['organizations', 'grade_templates', 'grade_options', 'players', 'matches']) {
      expect(sql).toContain(`public.${t}`);
    }
    expect(sql).toContain("'verify-%'");
  });
});

describe('dump-seed.sh: 書き出しを中止して seed.sql を書き換えない', () => {
  test('残る行が除外対象を参照している（conflict）と中止し，該当行を表示する', () => {
    setPsqlOut([
      ...EXCLUDED_ROWS,
      ['conflict', 'players', PL_OK1],
      ['conflict', 'organizations', ORG_OK],
    ]);
    const r = runDump();
    expect(r.status).not.toBe(0);
    expect(readSeed()).toBe(ORIGINAL_SEED);
    expect(r.stderr).toContain(PL_OK1);
    expect(r.stderr).toContain(ORG_OK);
  });

  test('除外対象の取得（psql）に失敗すると中止する', () => {
    const r = runDump({ FAKE_PSQL_FAIL: '1' });
    expect(r.status).not.toBe(0);
    expect(readSeed()).toBe(ORIGINAL_SEED);
  });

  test('DB コンテナが起動していないと中止する', () => {
    const r = runDump({ FAKE_DOCKER_NAMES: 'other_container' });
    expect(r.status).not.toBe(0);
    expect(readSeed()).toBe(ORIGINAL_SEED);
  });
});

describe('dump-seed.sh: 書き出し先の指定（Issue #233）', () => {
  test('引数を省略すると supabase/seed.sql に書き出し，「seed.sql を更新しました」と表示する', () => {
    const r = runDump();
    expect(r.status).toBe(0);
    expect(readSeed()).not.toBe(ORIGINAL_SEED);
    expect(r.stdout).toContain('seed.sql を更新しました');
  });

  test('引数のパスに書き出し，seed.sql は変えず，「<パス> に書き出しました」と表示する', () => {
    const out = path.join(work, 'snapshot.sql');
    const r = runDump({}, [out]);
    expect(r.status).toBe(0);
    expect(readSeed()).toBe(ORIGINAL_SEED);
    const written = readFileSync(out, 'utf8');
    expect(written).toContain(`VALUES ('${PL_OK1}'`);
    expect(written).not.toContain('verify-');
    expect(r.stdout).toContain(`${out} に書き出しました`);
    expect(r.stdout).not.toContain('seed.sql を更新しました');
  });

  test('引数ありでも，省略時と同じ内容を書き出す', () => {
    const out = path.join(work, 'snapshot.sql');
    expect(runDump({}, [out]).status).toBe(0);
    expect(runDump().status).toBe(0);
    expect(readFileSync(out, 'utf8')).toBe(readSeed());
  });

  test('相対パスは実行したディレクトリから解決する', () => {
    const r = runDump({}, ['out.sql']);
    expect(r.status).toBe(0);
    expect(readFileSync(path.join(work, 'repo', 'out.sql'), 'utf8')).toContain(`VALUES ('${PL_OK1}'`);
    expect(r.stdout).toContain('out.sql に書き出しました');
  });

  test('引数ありで中止（conflict）しても seed.sql は変えない', () => {
    setPsqlOut([...EXCLUDED_ROWS, ['conflict', 'players', PL_OK1]]);
    const out = path.join(work, 'snapshot.sql');
    const r = runDump({}, [out]);
    expect(r.status).not.toBe(0);
    expect(readSeed()).toBe(ORIGINAL_SEED);
  });
});

describe('supabase/seed.sql（リポジトリに入っている現物）', () => {
  const seed = readFileSync(path.join(HERE, '..', 'supabase', 'seed.sql'), 'utf8');

  test('検証データ（verify-）を含まない', () => {
    expect(seed).not.toContain('verify-');
  });

  test('メールアドレスらしき文字列を含まない', () => {
    expect(seed).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  });
});
