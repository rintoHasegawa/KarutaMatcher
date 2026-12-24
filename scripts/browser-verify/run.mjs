// ブラウザ検証シナリオのランナー．
//   node scripts/browser-verify/run.mjs <シナリオ.mjs>
//   node scripts/browser-verify/run.mjs --all scripts/browser-verify/smoke   （ディレクトリ配下を順に実行）
//   VERIFY_ENV=staging node scripts/browser-verify/run.mjs --all scripts/browser-verify/smoke
//   node scripts/browser-verify/run.mjs --all scripts/browser-verify/smoke --shard=1/2
//                                              （2 台に分けたうちの 1 台目の分だけを実行．CI の smoke 用）
//
// --all はディレクトリ指定と同義（ディレクトリを渡せば付けなくても一括実行する．互換のため受け付けるだけ）．
//
// 環境は VERIFY_ENV（local（既定）/ staging）で切り替える（許可・拒否リストは guard.mjs）．
//   local:   .env.local を読み，ローカル Supabase の稼働を確認し，dev サーバーが無ければ起動する
//            （自分で起動したものだけ終了時に停止する．人間が起動済みのものには触らない）
//   staging: .env.verify.staging を読み，対象 URL へ main の最新コミットが反映されるまで待ってから実行する
// 実行ごとに専用のかるた会を作り，シナリオには環境変数（VERIFY_RUN_ID・VERIFY_RUN_ORG_ID）で渡す．
// 終わったら，成否に関わらずその実行のデータだけを物理削除する（verify-run.mjs．他の実行のデータには触れない）．
// Ctrl-C 等で中断したときも後始末をしてから終わる．強制終了で残ったものは cleanup.mjs で消す．
// 出力先は実行ごとに run-<日時>-<乱数>/ を作り，そのパスを argv[2] としてシナリオに渡す
// （再実行しても前回のスクリーンショット・result.json を上書きしない）．
// ディレクトリ指定（一括実行）では，配下の本数に関わらず
// <出力ベース>/<シナリオ名>/run-<日時>-<乱数>/ とシナリオごとに分ける（出力の上書きを防ぐ）．
import { execFileSync, spawn } from 'node:child_process';
import { createWriteStream, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import {
  ENV_FILE,
  REPO_ROOT,
  VERIFY_ENV,
  assertAllowed,
  bypassHeaders as stagingBypassHeaders,
} from './guard.mjs';
import { parseShard, selectShard } from './shard.mjs';
import {
  cleanupCommand,
  cleanupRun,
  ensureRunOrg,
  formatCounts,
  newRunId,
  runOrgName,
} from './verify-run.mjs';

const SMOKE_DIR = path.join(REPO_ROOT, 'scripts/browser-verify/smoke');
/** staging のデプロイ待ちの上限（Actions 上のビルド・Netlify へのデプロイ + マイグレーション） */
const DEPLOY_WAIT_MS = 15 * 60_000;

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const target = args.find((a) => !a.startsWith('--'));
const dryRun = flags.has('--dry-run');
// staging は既定でデプロイ反映を待つ（--no-wait-deploy で無効化．local は --wait-deploy を無視する）
const waitDeploy = VERIFY_ENV === 'staging' && !flags.has('--no-wait-deploy');

if (!target) {
  console.error(
    'usage: node scripts/browser-verify/run.mjs <scenario.mjs|dir> [--all] [--shard=<n>/<total>] [--dry-run] [--no-wait-deploy]',
  );
  process.exit(2);
}

function fail(message) {
  console.error(message);
  process.exit(2);
}

let shard;
try {
  shard = parseShard(args);
} catch (err) {
  fail(err.message);
}

try {
  process.loadEnvFile(path.join(REPO_ROOT, ENV_FILE));
} catch {
  const hint =
    VERIFY_ENV === 'staging'
      ? '（雛形をコピーして値を埋めてください: cp .env.verify.staging.example .env.verify.staging．' +
        '値の入手先は docs/02_ENV/ENV_02_環境構築手順.md「staging 検証用の環境変数」）'
      : '（docs/02_ENV/ENV_02_環境構築手順.md を参照）';
  fail(`${ENV_FILE} が読めません${hint}`);
}

const BASE_URL = process.env.VERIFY_BASE_URL ?? 'http://localhost:3000';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
try {
  assertAllowed(BASE_URL, 'app');
  assertAllowed(SUPABASE_URL, 'supabase');
} catch (err) {
  fail(err.message);
}

// staging の保護（アプリ側の Basic 認証）を通り抜けるためのヘッダ（ローカルでは空）．
// 環境変数ファイルを読み込んだ後に作る
const bypassHeaders = stagingBypassHeaders();

/**
 * 実行対象のシナリオ（ファイル指定なら 1 件，ディレクトリ指定なら配下の *.mjs を名前順）．
 * @returns files（シナリオのパス）・isDirectory（ディレクトリ指定か = 一括実行か）
 */
function collectScenarios(targetPath) {
  const abs = path.resolve(targetPath);
  if (statSync(abs).isDirectory()) {
    const files = readdirSync(abs)
      .filter((f) => f.endsWith('.mjs'))
      .sort()
      .map((f) => path.join(abs, f));
    if (!files.length) fail(`シナリオが見つかりません: ${abs}`);
    return { files, isDirectory: true };
  }
  return { files: [abs], isDirectory: false };
}

/**
 * 出力先ディレクトリ．コミット済みのスモークスイートはリポジトリ内に書かず
 * .browser-verify/smoke/<シナリオ名>/run-<日時>-<乱数>/ に出す．
 * 一括実行（ディレクトリ指定）では，出力先が 1 つに重なって上書きされないよう
 * <出力ベース>/<シナリオ名>/run-<日時>-<乱数>/ とシナリオごとに分ける．
 */
function outDirFor(scenarioPath, stamp, isBatch) {
  const isSmoke = scenarioPath.startsWith(`${SMOKE_DIR}${path.sep}`);
  const base = isSmoke ? path.join(REPO_ROOT, '.browser-verify/smoke') : path.dirname(scenarioPath);
  if (isSmoke || isBatch) {
    return path.join(base, path.basename(scenarioPath, '.mjs'), `run-${stamp}`);
  }
  return path.join(base, `run-${stamp}`);
}

// 一括実行（ディレクトリ指定 = --all）かどうかは本数では判断しない
// （*.mjs が 1 本だけのディレクトリでも出力先をシナリオ名で分ける）
let scenarios;
let isBatch = false;
try {
  ({ files: scenarios, isDirectory: isBatch } = collectScenarios(target));
} catch (err) {
  fail(`シナリオを読めません: ${err.message}`);
}

if (shard) {
  if (!isBatch) fail('--shard はディレクトリを指定したときだけ使えます');
  const count = scenarios.length;
  scenarios = selectShard(scenarios, shard);
  const label = `--shard=${shard.index}/${shard.total}`;
  if (!scenarios.length) fail(`${label} に当たるシナリオがありません（全 ${count} 件）`);
  console.error(`${label}: 全 ${count} 件のうち ${scenarios.length} 件を実行します`);
}

if (dryRun) {
  console.error('--- dry run（接続せず設定と判定結果だけを出す） ---');
  console.error(
    JSON.stringify(
      {
        VERIFY_ENV,
        envFile: ENV_FILE,
        baseUrl: BASE_URL,
        supabaseUrl: SUPABASE_URL,
        protectionBypass: Object.keys(bypassHeaders).length > 0,
        waitDeploy,
        scenarios: scenarios.map((s) => path.relative(REPO_ROOT, s)),
        outDirs: scenarios.map((s) => path.relative(REPO_ROOT, outDirFor(s, '<stamp>', isBatch))),
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

const warned = new Set();

/** 握りつぶした失敗の理由を stderr に残す（ポーリングで何度も呼ばれるので同じ理由は 1 回だけ） */
function warnOnce(message) {
  if (warned.has(message)) return;
  warned.add(message);
  console.error(message);
}

/** fetch の失敗理由（TypeError: fetch failed だけでは原因が分からないので cause も添える） */
const reasonOf = (err) =>
  err.cause?.message ? `${err.message}（${err.cause.message}）` : err.message;

/**
 * 対象 URL が応答するか．
 * @param options.quiet 未応答が異常でない場合（dev サーバーの起動待ち等）に理由の出力を抑える
 */
async function isUp(url, { quiet = false } = {}) {
  try {
    await fetch(url, { headers: bypassHeaders, signal: AbortSignal.timeout(5000) });
    return true;
  } catch (err) {
    if (!quiet) warnOnce(`⚠ ${url} に接続できません: ${reasonOf(err)}`);
    return false;
  }
}

const git = (...gitArgs) => execFileSync('git', gitArgs, { cwd: REPO_ROOT }).toString().trim();

/** 対象 URL が返すコミット SHA（/api/health）．取得できなければ null */
async function deployedCommit() {
  try {
    const res = await fetch(`${BASE_URL}/api/health`, {
      headers: bypassHeaders,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      warnOnce(
        `⚠ /api/health が ${res.status} を返しました（デプロイ済みコミットを判定できません）`,
      );
      return null;
    }
    const body = await res.json();
    return body.commit ?? null;
  } catch (err) {
    warnOnce(`⚠ /api/health を取得できません: ${reasonOf(err)}`);
    return null;
  }
}

/** 今回 staging に出る差分にマイグレーションが含まれるか（比較元は現在デプロイ済みのコミット） */
function includesMigrations(fromCommit, toCommit) {
  const ranges = [];
  if (fromCommit) ranges.push(`${fromCommit}..${toCommit}`);
  try {
    ranges.push(`${git('describe', '--tags', '--abbrev=0', toCommit)}..${toCommit}`);
  } catch {
    // タグが無い場合は直前のコミットとの差分で見る
  }
  ranges.push(`${toCommit}~1..${toCommit}`);

  for (const range of ranges) {
    try {
      const changed = git('diff', '--name-only', range);
      return changed.split('\n').some((f) => f.startsWith('supabase/migrations/'));
    } catch {
      // その比較ができない場合（浅いクローン・未知のコミット等）は次の候補を試す
    }
  }
  console.error('⚠ 差分を判定できなかったため，マイグレーション適用の確認をスキップします');
  return false;
}

/** マイグレーション適用ワークフローが対象コミットで成功しているか */
function migrationSucceeded(sha) {
  try {
    const out = execFileSync(
      'gh',
      [
        'run',
        'list',
        '--workflow=supabase-migrate.yml',
        '--branch',
        'main',
        '--commit',
        sha,
        '--json',
        'status,conclusion',
      ],
      { cwd: REPO_ROOT },
    ).toString();
    const runs = JSON.parse(out);
    // 失敗後に再実行した場合は同じコミットに失敗と成功が並ぶため，1 つでも成功していれば適用済みとみなす
    return runs.some((r) => r.status === 'completed' && r.conclusion === 'success');
  } catch (err) {
    console.error(
      `⚠ gh run list に失敗しました（gh auth status を確認してください）: ${err.message}`,
    );
    return false;
  }
}

/** staging に main の最新コミットが反映される（必要ならマイグレーションも完了する）まで待つ */
async function waitForDeploy() {
  git('fetch', 'origin', 'main');
  const sha = git('rev-parse', 'origin/main');
  const before = await deployedCommit();
  const needsMigration = includesMigrations(before, sha);
  console.error(
    `staging への反映を待ちます: origin/main=${sha.slice(0, 7)}` +
      `（現在の staging=${before ? before.slice(0, 7) : '不明'}` +
      `${needsMigration ? '，マイグレーション適用の完了も待つ' : ''}）`,
  );

  const deadline = Date.now() + DEPLOY_WAIT_MS;
  let migrationDone = !needsMigration;
  for (;;) {
    const current = await deployedCommit();
    if (current === sha) {
      // gh を叩くのは未確認の間だけ（一度成功を確認したら再確認しない）
      if (!migrationDone) migrationDone = migrationSucceeded(sha);
      if (migrationDone) {
        console.error('staging への反映を確認しました');
        return;
      }
    }
    if (Date.now() > deadline) {
      fail(
        `staging への反映を ${DEPLOY_WAIT_MS / 60_000} 分待ちましたが完了しませんでした` +
          `（デプロイ済み=${current ?? '不明'} / 期待=${sha}` +
          `${migrationDone ? '' : '，マイグレーション未完了'}）．` +
          'Actions「Deploy Staging」「Supabase Migration」を確認してください',
      );
    }
    await new Promise((r) => setTimeout(r, 15_000));
  }
}

/** 中断のシグナルと，そのときの終了コード（128 + シグナル番号） */
const SIGNAL_EXIT_CODES = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
/** 中断したとき，シナリオが自分で終わるのを待つ時間 */
const KILL_WAIT_MS = 10_000;
/** 受け取った中断のシグナル（最初の 1 つ） */
let interruptedBy = null;
/** 実行中のシナリオの子プロセス */
let scenarioProcess = null;
/** この実行のデータを DB に作り始めたか（作り始めるまでは，中断されても後始末するデータが無い） */
let hasRunData = false;

/**
 * 中断されたら，実行中のシナリオを止めて後始末へ進む（以降のシナリオは実行しない）．
 * 準備中（dev サーバーの起動待ち）なら，起動した dev サーバーだけを止めてすぐに終わる．
 */
function handleInterrupts() {
  let interruptedAt = 0;
  for (const signal of Object.keys(SIGNAL_EXIT_CODES)) {
    process.on(signal, () => {
      if (interruptedBy) {
        // 後始末の途中でもう一度 Ctrl-C されたら，あきらめて終わる（1 回の操作で重ねて届いた分は無視する）
        if (signal !== 'SIGINT' || Date.now() - interruptedAt < 1000) return;
        scenarioProcess?.kill('SIGKILL');
        stopDevServer();
        console.error(`後始末を中止しました．残りは次のコマンドで消せます: ${cleanupCommand(runId)}`);
        process.exit(SIGNAL_EXIT_CODES[signal]);
      }
      interruptedBy = signal;
      interruptedAt = Date.now();
      // 端末が閉じられた（SIGHUP）後は表示に失敗しうるが，後始末は続ける
      process.stderr.on('error', () => {});
      if (!hasRunData) {
        stopDevServer();
        console.error(`\n${signal} を受け取りました．準備中のため，そのまま終了します`);
        process.exit(SIGNAL_EXIT_CODES[signal]);
      }
      console.error(`\n${signal} を受け取りました．後始末をしてから終了します`);
      const child = scenarioProcess;
      if (!child) return;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), KILL_WAIT_MS).unref();
    });
  }
}

let devServer = null;

function stopDevServer() {
  if (!devServer) return;
  try {
    process.kill(-devServer.pid, 'SIGTERM');
  } catch {
    // 既に終了している
  }
}

// これから起動する（または起動中の）dev サーバーの未応答は異常ではないので理由を出さない
const devServerUp = () => isUp(`${BASE_URL}/login`, { quiet: true });

/** local: ローカル Supabase の稼働確認と dev サーバーの起動 */
async function prepareLocal(logDir) {
  if (!(await isUp(`${SUPABASE_URL}/auth/v1/health`))) {
    fail('ローカル Supabase が起動していません．`supabase start` を実行してください');
  }
  if (await devServerUp()) return;

  mkdirSync(logDir, { recursive: true });
  const logPath = path.join(logDir, 'dev-server.log');
  devServer = spawn('npm', ['run', 'dev'], {
    cwd: REPO_ROOT,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const log = createWriteStream(logPath);
  devServer.stdout.pipe(log);
  devServer.stderr.pipe(log);
  const deadline = Date.now() + 90_000;
  while (!(await devServerUp())) {
    if (Date.now() > deadline || devServer.exitCode !== null) {
      stopDevServer();
      fail(`dev サーバーを起動できませんでした（${logPath} を参照）`);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

/**
 * シナリオを 1 件実行し，終了コードと結果の集計を返す．
 * runEnv は実行 ID と実行用のかるた会を渡す環境変数．
 * status は PASS / FAIL（判定の失敗あり）/ ERROR（結果不明: result.json が無い，
 * または判定に失敗が無いのに異常終了した．初期化・後始末で落ちた場合）．
 */
function runScenario(scenarioPath, outDir, runEnv) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [scenarioPath, outDir], {
      cwd: REPO_ROOT,
      env: { ...process.env, ...runEnv },
      stdio: 'inherit',
    });
    scenarioProcess = child;
    child.on('exit', (code) => {
      scenarioProcess = null;
      const exitCode = code ?? 1;
      let pass = 0;
      let failCount = 0;
      let hasResult = false;
      try {
        // 結果は必ず自分の出力先から読む（一括実行でも出力先はシナリオごとに分かれている）
        const summary = JSON.parse(readFileSync(path.join(outDir, 'result.json'), 'utf8'));
        pass = summary.results.filter((r) => r.status === 'PASS').length;
        failCount = summary.results.filter((r) => r.status === 'FAIL').length;
        hasResult = true;
      } catch {
        // result.json が無い・壊れている（シナリオが結果を書く前に落ちた）→ 結果不明
      }
      let status = 'PASS';
      if (!hasResult || (exitCode !== 0 && failCount === 0)) status = 'ERROR';
      else if (failCount > 0) status = 'FAIL';
      resolve({ code: exitCode, pass, fail: failCount, hasResult, status });
    });
  });
}

const runId = newRunId();
const startedAt = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
// 同じ秒に始めた別の実行と出力先が重ならないよう，実行 ID の乱数の部分を付ける
const stamp = `${startedAt}-${runId.split('-')[1]}`;
const plan = scenarios.map((scenarioPath) => ({
  scenarioPath,
  outDir: outDirFor(scenarioPath, stamp, isBatch),
}));
plan.forEach(({ outDir }) => mkdirSync(outDir, { recursive: true }));
console.error(`環境: ${VERIFY_ENV}（${BASE_URL}）`);
console.error(`出力先: ${plan.map(({ outDir }) => path.relative(REPO_ROOT, outDir)).join(', ')}`);

if (VERIFY_ENV === 'staging') {
  // 反映待ちの間は止めるものが無いので，中断はシグナルの既定の動き（その場で終了）に任せる．
  // ここで登録すると，同期実行の git・gh が終わるまで中断できず，git が先に落ちると異常終了に見える
  if (waitDeploy) await waitForDeploy();
  // 到達確認は /api/health の JSON で行う（保護を通れないと 401 が返るため，
  // 応答があるだけではアプリ本体に届いたか判定できない）
  if ((await deployedCommit()) === null) {
    fail(
      `対象 URL に接続できません: ${BASE_URL}` +
        '（原因の例: staging 保護の通り抜けシークレット STAGING_BYPASS_SECRET 不備（401）・' +
        'URL 誤り・ネットワーク．実際の理由は上の ⚠ 行を参照）',
    );
  }
  handleInterrupts();
} else {
  handleInterrupts();
  await prepareLocal(plan[0].outDir);
}

/** この実行のデータだけを消す．成否を返す */
async function cleanup() {
  try {
    const removed = await cleanupRun(runId);
    console.error(`後始末: 実行 ${runId} のデータを削除（${formatCounts(removed)}）`);
    return true;
  } catch (err) {
    console.error(
      `⚠ 後始末に失敗しました（実行 ${runId} のデータが残っています）: ${err.message}\n` +
        `次のコマンドで消してください: ${cleanupCommand(runId)}`,
    );
    return false;
  }
}

hasRunData = true;
console.error(`実行 ID: ${runId}（かるた会 ${runOrgName(runId)}）`);
let orgId;
try {
  orgId = await ensureRunOrg(runId);
} catch (err) {
  stopDevServer();
  await cleanup();
  fail(`実行用のかるた会を用意できませんでした: ${err.message}`);
}
const runEnv = { VERIFY_RUN_ID: runId, VERIFY_RUN_ORG_ID: orgId };

const summaries = [];
for (const { scenarioPath, outDir } of plan) {
  if (interruptedBy) break;
  if (isBatch) console.error(`\n--- ${path.relative(REPO_ROOT, scenarioPath)} ---`);
  const result = await runScenario(scenarioPath, outDir, runEnv);
  if (result.status === 'ERROR') {
    console.error(
      `⚠ ERROR（結果不明）: ${path.relative(REPO_ROOT, scenarioPath)}` +
        `（終了コード ${result.code}・result.json ${result.hasResult ? 'あり' : 'なし'}）．` +
        `初期化（ログイン等）で落ちていないか上のログと ` +
        `${path.relative(REPO_ROOT, outDir)} を確認してください`,
    );
  }
  summaries.push({ scenario: path.relative(REPO_ROOT, scenarioPath), ...result });
}

stopDevServer();

// FAIL（判定の失敗）と ERROR（結果不明）はどちらも失敗扱い
let exitCode = summaries.some((s) => s.status !== 'PASS') ? 1 : 0;

// 検証データは残さない（成否・中断に関わらず消す）
if (!(await cleanup())) exitCode = 1;

// 状態行は単発実行でも必ず出す（result.json を書く前に落ちた実行にも手掛かりを残す）
const showTotals = summaries.length > 1;
if (showTotals) console.error('\n--- 集計 ---');
for (const s of summaries) {
  const counts = s.hasResult ? `PASS ${s.pass} / FAIL ${s.fail}` : 'PASS - / FAIL -';
  const note =
    s.status === 'ERROR'
      ? `（結果不明: 終了コード ${s.code}${s.hasResult ? '' : '・result.json なし'}）`
      : '';
  console.error(`${s.status} ${s.scenario}: ${counts}${note}`);
}
if (showTotals) {
  const pass = summaries.reduce((n, s) => n + s.pass, 0);
  const failed = summaries.reduce((n, s) => n + s.fail, 0);
  const errored = summaries.filter((s) => s.status === 'ERROR').length;
  console.error(
    `合計: PASS ${pass} / FAIL ${failed} / ERROR ${errored} 件（シナリオ ${summaries.length} 件）`,
  );
}

if (interruptedBy) {
  console.error(`${interruptedBy} で中断しました（全 ${plan.length} 件のうち ${summaries.length} 件まで実行）`);
  exitCode = SIGNAL_EXIT_CODES[interruptedBy];
}

process.exit(exitCode);
