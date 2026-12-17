// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  test('引数を省略すると supabase/seed.sql に書き出し，「seed.sql に書き出しました」と表示する（「更新しました」とは言わない）', () => {
    const r = runDump();
    expect(r.status).toBe(0);
    expect(readSeed()).not.toBe(ORIGINAL_SEED);
    expect(r.stdout).toContain('seed.sql に書き出しました');
    expect(r.stdout).not.toContain('更新しました');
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
    expect(r.stdout).not.toContain('seed.sql に書き出しました');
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

// Issue #247: auth スキーマ（auth.users 等）を参照する列は NULL にして書き出す．
// 偽の psql は「authref<TAB>テーブル<TAB>列の位置<TAB>列名<TAB>NOT NULL か(t/f)<TAB>列の数」の行を返す
// （DB のカタログから引いた結果の代わり）．
describe('dump-seed.sh: auth スキーマを参照する列を NULL にする（Issue #247）', () => {
  const USER1 = 'a1b2c3d4-1111-4aaa-8bbb-000000000001';
  const USER2 = 'a1b2c3d4-2222-4aaa-8bbb-000000000002';

  // players: (id, org_id, name, grade_option_id, rank, updated_by) の 6 列．updated_by は 6 列目
  // matches: (id, org_id, player1_id, updated_by, player2_id) の 5 列．updated_by は 4 列目
  const AUTH_REFS = [
    ['authref', 'matches', '4', 'updated_by', 'f', '5'],
    ['authref', 'players', '6', 'updated_by', 'f', '6'],
  ];

  function setDump(table, lines) {
    writeFileSync(path.join(env.FAKE_DUMP_DIR, `${table}.sql`), lines.join('\n') + '\n');
  }

  function setAuthDumps() {
    setDump('players', [
      ins('players', PL_OK1, `'${ORG_OK}', '葵', '${GO_OK}', 'A', '${USER1}'`),
      ins('players', PL_OK2, `'${ORG_OK}', '花音', NULL, 'B', NULL`),
    ]);
    setDump('matches', [ins('matches', MA_OK, `'${ORG_OK}', '${PL_OK1}', '${USER2}', '${PL_OK2}'`)]);
  }

  const seedLines = (text) => text.split('\n');

  test('auth 参照列の UUID を NULL にし，他の列はそのまま書き出す', () => {
    setAuthDumps();
    setPsqlOut(AUTH_REFS);
    const r = runDump();
    expect(r.status).toBe(0);
    const seed = readSeed();
    expect(seed).not.toContain(USER1);
    expect(seed).not.toContain(USER2);
    const lines = seedLines(seed);
    expect(lines).toContain(ins('players', PL_OK1, `'${ORG_OK}', '葵', '${GO_OK}', 'A', NULL`));
    expect(lines).toContain(ins('players', PL_OK2, `'${ORG_OK}', '花音', NULL, 'B', NULL`));
    expect(lines).toContain(ins('matches', MA_OK, `'${ORG_OK}', '${PL_OK1}', NULL, '${PL_OK2}'`));
  });

  test('auth 参照列が無いテーブルの行は 1 文字も変えない', () => {
    setAuthDumps();
    setPsqlOut(AUTH_REFS);
    expect(runDump().status).toBe(0);
    const lines = seedLines(readSeed());
    for (const t of ['grade_templates', 'grade_options', 'organizations']) {
      for (const line of DUMPS[t]) expect(lines).toContain(line);
    }
  });

  test('auth 参照列がどのテーブルにも無ければ，UUID らしき値もそのまま書き出す', () => {
    setAuthDumps();
    setPsqlOut([]);
    expect(runDump().status).toBe(0);
    const seed = readSeed();
    expect(seed).toContain(USER1);
    expect(seed).toContain(USER2);
  });

  test('対象はテーブルごと: matches の列の位置で players の行を書き換えない', () => {
    setAuthDumps();
    // players には auth 参照列が無い（matches だけ）
    setPsqlOut([AUTH_REFS[0]]);
    expect(runDump().status).toBe(0);
    const lines = seedLines(readSeed());
    expect(lines).toContain(ins('players', PL_OK1, `'${ORG_OK}', '葵', '${GO_OK}', 'A', '${USER1}'`));
    expect(lines).toContain(ins('matches', MA_OK, `'${ORG_OK}', '${PL_OK1}', NULL, '${PL_OK2}'`));
  });

  test('引用符の中のカンマ・\'\'・配列リテラル・NULL・数値・真偽値が混ざっても列の位置がずれない', () => {
    // (id, name, tags, note, num, flag, updated_by, empty, tail) の 9 列．updated_by は 7 列目
    const tricky = `INSERT INTO public.players VALUES ('${PL_OK1}', 'O''Brien, Jr.', '{1,2}', 'a, b); c', 3, true, '${USER1}', '', '''x'',''y''');`;
    const expected = `INSERT INTO public.players VALUES ('${PL_OK1}', 'O''Brien, Jr.', '{1,2}', 'a, b); c', 3, true, NULL, '', '''x'',''y''');`;
    setDump('players', [tricky]);
    setPsqlOut([['authref', 'players', '7', 'updated_by', 'f', '9']]);
    const r = runDump();
    expect(r.status).toBe(0);
    const seed = readSeed();
    expect(seedLines(seed)).toContain(expected);
    expect(seed).not.toContain(USER1);
  });

  test('先頭列・最後の列が auth 参照列でも NULL にする', () => {
    setDump('players', [`INSERT INTO public.players VALUES ('${USER1}', 'x', '${USER2}');`]);
    setPsqlOut([
      ['authref', 'players', '1', 'created_by', 'f', '3'],
      ['authref', 'players', '3', 'updated_by', 'f', '3'],
    ]);
    const r = runDump();
    expect(r.status).toBe(0);
    expect(seedLines(readSeed())).toContain(`INSERT INTO public.players VALUES (NULL, 'x', NULL);`);
  });

  test('1 つのテーブルに auth 参照列が複数あると，すべて NULL にする', () => {
    setDump('matches', [
      `INSERT INTO public.matches VALUES ('${MA_OK}', '${USER1}', 'keep', '${USER2}', 0);`,
    ]);
    setPsqlOut([
      ['authref', 'matches', '2', 'created_by', 'f', '5'],
      ['authref', 'matches', '4', 'updated_by', 'f', '5'],
    ]);
    expect(runDump().status).toBe(0);
    const seed = readSeed();
    expect(seedLines(seed)).toContain(`INSERT INTO public.matches VALUES ('${MA_OK}', NULL, 'keep', NULL, 0);`);
    expect(seed).not.toContain(USER1);
    expect(seed).not.toContain(USER2);
  });

  test('検証データの除外と併せて動く（除外した行は出ず，残る行の auth 参照列は NULL）', () => {
    setDump('players', [
      ins('players', PL_OK1, `'${ORG_OK}', '葵', '${GO_OK}', 'A', '${USER1}'`),
      ins('players', PL_VERIFY, `'${ORG_OK}', 'verify-a', NULL, 'C', '${USER2}'`),
    ]);
    setDump('matches', [
      ins('matches', MA_OK, `'${ORG_OK}', '${PL_OK1}', '${USER1}', '${PL_OK2}'`),
      ins('matches', MA_VERIFY, `'${ORG_OK}', '${PL_OK1}', '${USER2}', '${PL_VERIFY}'`),
    ]);
    setPsqlOut([...EXCLUDED_ROWS, ...AUTH_REFS]);
    expect(runDump().status).toBe(0);
    const seed = readSeed();
    expect(seed).not.toContain(PL_VERIFY);
    expect(seed).not.toContain(USER1);
    expect(seed).not.toContain(USER2);
    expect(seed).not.toContain(MA_VERIFY);
    expect(seedLines(seed)).toContain(ins('players', PL_OK1, `'${ORG_OK}', '葵', '${GO_OK}', 'A', NULL`));
    expect(seedLines(seed)).toContain(ins('matches', MA_OK, `'${ORG_OK}', '${PL_OK1}', NULL, '${PL_OK2}'`));
  });

  test('引数で書き出し先を指定しても NULL にして書き出す', () => {
    setAuthDumps();
    setPsqlOut(AUTH_REFS);
    const out = path.join(work, 'snapshot.sql');
    expect(runDump({}, [out]).status).toBe(0);
    const written = readFileSync(out, 'utf8');
    expect(written).not.toContain(USER1);
    expect(written).not.toContain(USER2);
  });

  test('auth 参照列を引く SQL を，除外対象の SQL と同じ psql に流す（auth スキーマへの外部キーを引く）', () => {
    runDump();
    const sql = readFileSync(path.join(work, 'psql-in.sql'), 'utf8');
    expect(sql).toContain("'verify-%'");
    expect(sql).toContain('pg_constraint');
    expect(sql).toMatch(/contype\s*=\s*'f'/);
    expect(sql).toMatch(/nspname\s*=\s*'auth'/);
    expect(sql).toContain("'authref'");
    for (const t of ['grade_templates', 'grade_options', 'organizations', 'players', 'matches']) {
      expect(sql).toContain(`'public.${t}'`);
    }
    // 列の位置は削除済みの列・生成列を数えない（pg_dump の VALUES の並びに合わせる）
    expect(sql).toContain('attisdropped');
    expect(sql).toContain('attgenerated');
  });

  describe('中止して書き出し先を書き換えない', () => {
    function expectAborted(r) {
      expect(r.status).not.toBe(0);
      expect(readSeed()).toBe(ORIGINAL_SEED);
    }

    test('NOT NULL の auth 参照列があると中止し，列名を表示する', () => {
      setAuthDumps();
      setPsqlOut([AUTH_REFS[0], ['authref', 'players', '6', 'updated_by', 't', '6']]);
      const r = runDump();
      expectAborted(r);
      expect(r.stderr).toContain('players.updated_by');
    });

    test('NOT NULL で中止するとき，引数の書き出し先も書き換えない', () => {
      setAuthDumps();
      setPsqlOut([['authref', 'players', '6', 'updated_by', 't', '6']]);
      const out = path.join(work, 'snapshot.sql');
      writeFileSync(out, '-- 元の内容\n');
      const r = runDump({}, [out]);
      expect(r.status).not.toBe(0);
      expect(readFileSync(out, 'utf8')).toBe('-- 元の内容\n');
    });

    test('INSERT 行の列の数がカタログより多いと中止する', () => {
      setAuthDumps();
      setPsqlOut([['authref', 'players', '6', 'updated_by', 'f', '5']]);
      expectAborted(runDump());
    });

    test('INSERT 行の列の数がカタログより少ないと中止する', () => {
      setAuthDumps();
      setPsqlOut([['authref', 'players', '6', 'updated_by', 'f', '7']]);
      expectAborted(runDump());
    });

    test('列の並びを書いた INSERT が来ると中止する', () => {
      setDump('players', [
        `INSERT INTO public.players (id, updated_by) VALUES ('${PL_OK1}', '${USER1}');`,
      ]);
      setPsqlOut([['authref', 'players', '2', 'updated_by', 'f', '2']]);
      expectAborted(runDump());
    });

    test('行末が ); でない INSERT 行（値が複数行にまたがる等）が来ると中止する', () => {
      setDump('players', [`INSERT INTO public.players VALUES ('${PL_OK1}', '一行目`, `二行目', '${USER1}');`]);
      setPsqlOut([['authref', 'players', '3', 'updated_by', 'f', '3']]);
      expectAborted(runDump());
    });

    test('行末が ); でない INSERT 行（後ろに余計な文字がある）が来ると中止する', () => {
      // 末尾の 2 文字を ); とみなして削ると，列の数も引用符も合ってしまう形
      setDump('players', [`INSERT INTO public.players VALUES ('${PL_OK1}', 'a', '${USER1}');;`]);
      setPsqlOut([['authref', 'players', '3', 'updated_by', 'f', '3']]);
      expectAborted(runDump());
    });

    test('引用符が閉じていない INSERT 行が来ると中止する', () => {
      // 引用符の外のカンマで数えると 3 列（列の数は合う）だが，最後の値の引用符が閉じていない
      setDump('players', [`INSERT INTO public.players VALUES ('${PL_OK1}', '${USER1}', 'b, c);`]);
      setPsqlOut([['authref', 'players', '2', 'updated_by', 'f', '3']]);
      expectAborted(runDump());
    });

    test('後ろのテーブル（matches）で中止しても，前のテーブルまでの途中の内容を書き出さない', () => {
      setAuthDumps();
      setPsqlOut([['authref', 'matches', '4', 'updated_by', 'f', '9']]);
      expectAborted(runDump());
    });
  });

  describe('一時ファイルを残さない', () => {
    let tmp;
    beforeEach(() => {
      tmp = path.join(work, 'tmp');
      mkdirSync(tmp);
    });
    const leftovers = () => readdirSync(tmp);

    test('成功したとき', () => {
      setAuthDumps();
      setPsqlOut(AUTH_REFS);
      expect(runDump({ TMPDIR: tmp }).status).toBe(0);
      expect(leftovers()).toEqual([]);
    });

    test('書き出しの途中（列の数が合わない）で中止したとき', () => {
      setAuthDumps();
      setPsqlOut([['authref', 'matches', '4', 'updated_by', 'f', '9']]);
      expect(runDump({ TMPDIR: tmp }).status).not.toBe(0);
      expect(leftovers()).toEqual([]);
    });

    test('NOT NULL で中止したとき', () => {
      setAuthDumps();
      setPsqlOut([['authref', 'players', '6', 'updated_by', 't', '6']]);
      expect(runDump({ TMPDIR: tmp }).status).not.toBe(0);
      expect(leftovers()).toEqual([]);
    });
  });
});
