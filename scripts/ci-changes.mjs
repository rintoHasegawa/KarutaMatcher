// CI（.github/workflows/ci.yml）で，変更ファイルから実行が必要なジョブを判定する（Issue #205）．
// ドキュメントだけの変更で test（lint・型チェックの lint ジョブ，ユニットテストの unit-test ジョブ，個人アプリの personal ジョブ）を，DB に関係ない変更で
// db-test（ローカル Supabase での RLS テスト）をスキップし，待ち時間と Actions の実行時間を減らす．
// ブラウザのスモーク（smoke ジョブ）は，画面の動作に影響しうる変更のときだけ実行する（Issue #319）．
// 時間のかかる pre-push フックのテスト（npm run test:hooks．hooks-test ジョブ）は，関係する変更のときだけ実行する（Issue #315）．
// 個人アプリ（apps/personal）はかるた会アプリの src/ を共有しているため，別の判定を作らず test と同じ条件で動かす．
// 必須チェックの test ジョブは，ここで決めた test・hooks_test と各ジョブの結果を突き合わせて成否を決める（Issue #330）．
//
// 使い方:
//   git -c core.quotePath=false diff --name-only --no-renames HEAD^1 HEAD | node scripts/ci-changes.mjs
//                                                                     変更ファイル（1 行 1 件）から判定する
//   git の C スタイルの引用（"docs/\351..." のような 8 進エスケープ）が来ても復号して判定する（Issue #216）
//   node scripts/ci-changes.mjs --all                                 判定せずに全ジョブを実行する（main への push 等）
// 出力: GITHUB_OUTPUT（環境変数でファイルが指定されていればそこに追記，無ければ標準出力）へ
//   test=true|false・db_test=true|false・hooks_test=true|false・smoke=true|false を書く．
// 安全側に倒す: 変更ファイルが 1 件も無い（差分が取れなかった可能性がある）ときは全ジョブを実行する．
// GitHub Actions のランナーに入っている node だけで動くよう，node: の組み込みモジュール以外に依存しない．
import { appendFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

/** ドキュメントだけの変更か（アプリ・テストが読まないファイル）．src/ 配下等の .md はアプリが読みうるため含めない */
export function isDocOnly(file) {
  if (file.startsWith('docs/')) return true;
  // ルート直下の *.md（README.md・CLAUDE.md・PRIVACY.md 等）
  if (!file.includes('/') && file.endsWith('.md')) return true;
  // .claude/ 配下の .md（rules・skills・agents 等）．hooks 等の .md 以外は lint の対象のため含めない
  if (file.startsWith('.claude/') && file.endsWith('.md')) return true;
  if (file === 'LICENSE') return true;
  return false;
}

// db-test（RLS テスト）の結果に影響しうるファイル
const DB_TEST_PATH_PREFIXES = ['supabase/', 'src/test-utils/'];
const DB_TEST_FILES = [
  'package.json',
  'package-lock.json',
  'vitest.config.ts',
  'tsconfig.json',
  '.github/workflows/ci.yml',
  'scripts/ci-changes.mjs',
  // db-test の先頭で実行するマイグレーションの版の確認（Issue #234）
  'scripts/check-migrations.mjs',
  // Supabase のイメージの先読み（Issue #327）
  'scripts/ci-prefetch-images.mjs',
  // Supabase CLI の版（SUPABASE_VERSION）．ci.yml の setup-cli の版と揃える
  '.devcontainer/post-create.sh',
];

/** db-test（RLS テスト）の結果に影響しうるファイルか */
export function affectsDbTest(file) {
  return (
    DB_TEST_PATH_PREFIXES.some((prefix) => file.startsWith(prefix)) || DB_TEST_FILES.includes(file)
  );
}

// pre-push フックのテスト（scripts/setup-hooks/．npm run test:hooks）の結果に影響しうるファイル．
// テストがコピー・実行・読み込みする実リポジトリのファイルは，すべて scripts/ 配下にある
// （setup-hooks.sh・hooks/pre-push・check-seed-diff.mjs・check-migrations.mjs）．
// isDocOnly に当てはまるファイルは入れない（ドキュメントだけの変更ではテストを動かさない）
const HOOKS_TEST_PATH_PREFIXES = ['scripts/', 'src/test-utils/'];
const HOOKS_TEST_FILES = [
  'package.json',
  'package-lock.json',
  'vitest.config.ts',
  'tsconfig.json',
  '.github/workflows/ci.yml',
];

/** pre-push フックのテスト（npm run test:hooks）の結果に影響しうるファイルか */
export function affectsHooksTest(file) {
  return (
    HOOKS_TEST_PATH_PREFIXES.some((prefix) => file.startsWith(prefix)) ||
    HOOKS_TEST_FILES.includes(file)
  );
}

// ブラウザのスモーク（scripts/browser-verify/smoke/）の結果に影響しうるファイル．
// アプリ本体（src/・public/）・DB の中身（supabase/）・ランナーとシナリオ・依存とビルドの設定・CI の構成
const SMOKE_PATH_PREFIXES = ['src/', 'public/', 'supabase/', 'scripts/browser-verify/'];
const SMOKE_FILES = [
  'package.json',
  'package-lock.json',
  'next.config.ts',
  'postcss.config.mjs',
  'tsconfig.json',
  '.github/workflows/ci.yml',
  'scripts/ci-changes.mjs',
  // Supabase のイメージの先読み（Issue #327）
  'scripts/ci-prefetch-images.mjs',
  // Supabase CLI の版（SUPABASE_VERSION）．ci.yml の setup-cli の版と揃える
  '.devcontainer/post-create.sh',
];

/** Vitest のテストとその補助だけに使うファイルか（アプリの動作にもスモークの実行にも影響しない．型エラーは lint ジョブの型チェックで見つかる） */
function isVitestOnly(file) {
  return (
    /\.test\.(ts|tsx|mjs)$/.test(file) ||
    file.startsWith('src/test-utils/') ||
    file.startsWith('supabase/tests/')
  );
}

/** ブラウザのスモーク（smoke ジョブ）の結果に影響しうるファイルか */
export function affectsSmoke(file) {
  if (isVitestOnly(file)) return false;
  return (
    SMOKE_PATH_PREFIXES.some((prefix) => file.startsWith(prefix)) || SMOKE_FILES.includes(file)
  );
}

// git の C スタイルの引用で使われる 1 文字のエスケープ（git の quote.c と同じ組）
const GIT_QUOTE_ESCAPES = {
  a: 0x07,
  b: 0x08,
  t: 0x09,
  n: 0x0a,
  v: 0x0b,
  f: 0x0c,
  r: 0x0d,
  '"': 0x22,
  '\\': 0x5c,
};

/**
 * git の C スタイルで引用されたパス（core.quotePath が true のときの "docs/\351\226..." 等）を復号する．
 * 前後が " で囲まれていなければそのまま返す．\ooo（8 進）はバイトとして集め，UTF-8 として復号する．
 * 解釈できないエスケープはそのまま残す（判定は docs/ 等と一致しなくなり，test を実行する安全側に倒れる）
 */
export function unquoteGitPath(path) {
  if (path.length < 2 || !path.startsWith('"') || !path.endsWith('"')) return path;
  const body = path.slice(1, -1);
  const bytes = [];
  for (let i = 0; i < body.length; i++) {
    if (body[i] !== '\\') {
      // サロゲートペア（絵文字等）を分けないよう，コードポイント単位で UTF-8 にする
      const ch = String.fromCodePoint(body.codePointAt(i));
      bytes.push(...Buffer.from(ch, 'utf8'));
      i += ch.length - 1;
      continue;
    }
    const octal = body.slice(i + 1, i + 4);
    if (/^[0-3][0-7]{2}$/.test(octal)) {
      bytes.push(parseInt(octal, 8));
      i += 3;
    } else if (Object.hasOwn(GIT_QUOTE_ESCAPES, body[i + 1] ?? '')) {
      bytes.push(GIT_QUOTE_ESCAPES[body[i + 1]]);
      i += 1;
    } else {
      bytes.push(0x5c);
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

/** 改行区切りのファイル一覧を配列にする（空行・前後の空白・CR を除き，git の引用を復号する） */
export function parseFileList(text) {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map(unquoteGitPath);
}

/**
 * 変更ファイルから実行が必要なジョブ（hooksTest は hooks-test ジョブ）を判定する
 * @param {string[]} files 変更ファイルのリポジトリルートからのパス
 * @returns {{ test: boolean, dbTest: boolean, hooksTest: boolean, smoke: boolean }}
 */
export function decideJobs(files) {
  if (files.length === 0) return { test: true, dbTest: true, hooksTest: true, smoke: true };
  return {
    test: !files.every(isDocOnly),
    dbTest: files.some(affectsDbTest),
    hooksTest: files.some(affectsHooksTest),
    smoke: files.some(affectsSmoke),
  };
}

/** GITHUB_OUTPUT 形式の行にする */
export function formatOutputs({ test, dbTest, hooksTest, smoke }) {
  return `test=${test}\ndb_test=${dbTest}\nhooks_test=${hooksTest}\nsmoke=${smoke}\n`;
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

async function main() {
  const all = process.argv.includes('--all');
  const files = all ? [] : parseFileList(await readStdin());
  const decision = all
    ? { test: true, dbTest: true, hooksTest: true, smoke: true }
    : decideJobs(files);
  const outputs = formatOutputs(decision);

  if (!all) {
    console.error(`[ci-changes] 変更ファイル ${files.length} 件`);
    for (const file of files) console.error(`  ${file}`);
  }
  console.error(
    `[ci-changes] test=${decision.test} db_test=${decision.dbTest} hooks_test=${decision.hooksTest} smoke=${decision.smoke}`,
  );

  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, outputs);
  else process.stdout.write(outputs);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((err) => {
    console.error(`[ci-changes] 判定できません: ${err.message}`);
    process.exitCode = 1;
  });
}
