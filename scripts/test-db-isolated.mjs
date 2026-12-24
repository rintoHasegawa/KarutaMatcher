// 共有のローカル Supabase とは別に，このワークツリー専用の Supabase を一時的に起動して DB テストを実行する
// （npm run test:db:isolated．Issue #371）．起動 → テスト → 片付けを 1 回で行う．
// ローカルの Supabase は全ワークツリーで 1 つを共有しているため，マイグレーションを含むブランチの DB テストを
// npm run test:db で実行するには共有の DB を作り直す必要がある．このコマンドは共有の DB に触れない．
//
// 使い方: npm run test:db:isolated [-- <vitest の引数>...]
//   例: npm run test:db:isolated -- keepalive   （ファイル名に keepalive を含むテストだけ）
// 終了コード: テストを実行したときは vitest の終了コード / 1 = 起動の失敗 / 2 = 前提不備（config.toml の形・依存・空きポート）
//   / 129・130・143 = 中断（SIGHUP・SIGINT・SIGTERM）．片付けの失敗では変わらない（片付けるコマンドを表示する）
//
// 使うのは，このワークツリーの supabase/ の今の中身（未コミットの変更を含む）．一時ディレクトリにコピーし，
// config.toml の project_id とポートを書き換えて起動する（リポジトリのファイルは書き換えない）．
// 共有の Supabase を守るため，次のようにしている:
//   - config.toml が想定した形でなければ，何も起動せずに止める（project_id が元のまま起動すると共有の DB に触れる）
//   - CLI に SUPABASE_* の環境変数を渡さない（SUPABASE_PROJECT_ID 等は config.toml より優先される）
//   - supabase stop には，このスクリプトが作った形の project_id だけを必ず渡す
// package.json では exec を付けて実行する（付けないと，npm に送られた SIGTERM が間の sh で止まり，中断されない）
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

export const EXIT_FAILED = 1;
export const EXIT_PRECONDITION = 2;

const P = '[test:db:isolated]';
const REPO_ROOT = path.resolve(fileURLToPath(import.meta.url), '../..');

// CI の db-test（.github/workflows/ci.yml）と同じ指定
const EXCLUDED_SERVICES =
  'storage-api,imgproxy,mailpit,postgres-meta,studio,edge-runtime,logflare,vector,supavisor';

/**
 * config.toml で書き換えるポートと，枠の先頭からの位置．
 * ここに無いポートの設定が config.toml に増えたら，書き換え漏れになるため止める（rewriteConfig）
 */
const PORT_OFFSETS = {
  'db.shadow_port': 0,
  'api.port': 1,
  'db.port': 2,
  'studio.port': 3,
  'inbucket.port': 4,
  'edge_runtime.inspector_port': 5,
  'analytics.port': 7,
  'db.pooler.port': 9,
};

/** 枠を使っている間このプロセスが待ち受けるポートの位置（同時に実行した別のプロセスに，同じ枠を選ばせない） */
const LOCK_OFFSET = 8;

// 1 回の実行が使うポートの枠（10 個ずつ）．外向きの通信に使われる範囲（Linux の既定は 32768〜）と，
// 共有の Supabase（5432x）を避ける
const SLOT_START = 25400;
const SLOT_SIZE = 10;
const SLOT_COUNT = 20;

// 長さはコンテナ名（supabase_edge_runtime_<project_id> 等）がホスト名の上限 63 文字に収まる 40 文字以内にする
const PROJECT_ID_PREFIX = 'KarutaDbTest';
const PROJECT_ID_PATTERN = /^KarutaDbTest_\d{5}_[0-9a-f]{6}$/;

const SIGNAL_EXIT_CODES = { SIGHUP: 129, SIGINT: 130, SIGTERM: 143 };
const KILL_GRACE_MS = 10_000;
const CLEANUP_ATTEMPTS = 3;
const FAILURE_LOG_LINES = 40;

/** 起動する前に見つかった，利用者が直す問題 */
class PreconditionError extends Error {}

/** シグナルで中断された */
class InterruptedError extends Error {}

/** 枠の先頭のポートから，この実行だけの project_id を作る */
export function createProjectId(basePort) {
  return `${PROJECT_ID_PREFIX}_${basePort}_${randomBytes(3).toString('hex')}`;
}

/** このスクリプトが作った project_id でなければ止める（共有の Supabase を起動・停止しないための確認） */
export function assertOwnProjectId(projectId) {
  if (!PROJECT_ID_PATTERN.test(projectId)) {
    throw new Error(`このコマンドが作った project_id ではありません: ${projectId}`);
  }
}

/** 枠の先頭のポートから，config.toml の設定名ごとのポートを決める */
export function portsForSlot(basePort) {
  return Object.fromEntries(
    Object.entries(PORT_OFFSETS).map(([key, offset]) => [key, basePort + offset]),
  );
}

/**
 * config.toml の project_id とポートを書き換えた内容を返す．想定した形でなければ例外を投げる
 * （TOML のパーサーは依存に無いため，行単位で読む．読み違えうる書き方は受け付けない）
 * @param {string} toml
 * @param {{ projectId: string, ports: Record<string, number> }} values ports は portsForSlot の形
 */
export function rewriteConfig(toml, { projectId, ports }) {
  assertOwnProjectId(projectId);
  if (/"""|'''/.test(toml)) {
    throw new PreconditionError('config.toml に複数行の文字列があり，安全に書き換えられません');
  }
  const replaced = new Map();
  let table = '';
  const lines = toml.split('\n').map((line) => {
    const header = line.match(/^\s*\[\[?\s*([^[\]]+?)\s*\]\]?\s*(?:#.*)?$/);
    // 配列の中の行（["a"] 等）は，引用符で始まるので見出しと区別できる
    if (header && !/^["']/.test(header[1])) {
      table = header[1];
      return line;
    }
    const entry = line.match(/^(\s*([\w.-]+)\s*=\s*)([^#]*?)(\s*(?:#.*)?)$/);
    if (!entry) return line;
    const [, head, name, value, tail] = entry;
    const key = table === '' ? name : `${table}.${name}`;

    let next;
    if (key === 'project_id') {
      if (!/^"[^"\\]+"$/.test(value)) {
        throw new PreconditionError(
          `config.toml の project_id が想定した形ではありません: ${line}`,
        );
      }
      next = `"${projectId}"`;
    } else if (/(?:^|[._])port$/.test(name)) {
      if (!Object.hasOwn(ports, key) || !/^\d+$/.test(value)) {
        throw new PreconditionError(
          `config.toml に，このコマンドが書き換え方を知らないポートの設定があります: ${key} = ${value}` +
            '（scripts/test-db-isolated.mjs の PORT_OFFSETS を見直してください）',
        );
      }
      next = String(ports[key]);
    } else {
      return line;
    }
    if (replaced.has(key)) {
      throw new PreconditionError(`config.toml に ${key} が 2 回以上あります`);
    }
    replaced.set(key, next);
    return `${head}${next}${tail}`;
  });
  const missing = ['project_id', ...Object.keys(ports)].filter((key) => !replaced.has(key));
  if (missing.length > 0) {
    throw new PreconditionError(
      `config.toml に，書き換えるはずの設定が見つかりません: ${missing.join(', ')}`,
    );
  }
  return lines.join('\n');
}

/** `supabase status -o env` の出力から，テストに渡す接続先と鍵を取り出す */
export function parseStatus(output) {
  const value = (name) => output.match(new RegExp(`^${name}="?([^"\\r\\n]*)"?\\r?$`, 'm'))?.[1];
  const result = {
    apiUrl: value('API_URL'),
    anonKey: value('ANON_KEY'),
    serviceRoleKey: value('SERVICE_ROLE_KEY'),
  };
  const missing = Object.keys(result).filter((key) => !result[key]);
  if (missing.length > 0) {
    throw new Error(`supabase status から接続先と鍵を取れませんでした（${missing.join(', ')}）`);
  }
  return result;
}

/** 鍵（JWT・sb_ で始まる鍵・長い 16 進数）を伏せる．失敗したときに CLI の出力を見せるために使う */
export function redactSecrets(text) {
  return text
    .replace(/eyJ[\w-]+\.[\w-]+(?:\.[\w-]*)?/g, '***')
    .replace(/\bsb_(?:publishable|secret)_[\w-]+/g, '***')
    .replace(/\b[0-9a-f]{32,}\b/gi, '***');
}

/** SUPABASE_* を除いた環境変数を返す（SUPABASE_INTERNAL_* はイメージの取得元等なので残す） */
export function withoutSupabaseEnv(env) {
  return Object.fromEntries(
    Object.entries(env).filter(
      ([name]) => !name.startsWith('SUPABASE_') || name.startsWith('SUPABASE_INTERNAL_'),
    ),
  );
}

/** 手で片付けるコマンド */
export function manualCleanupCommand(projectId) {
  return `supabase stop --no-backup --project-id ${projectId}`;
}

function log(message) {
  console.log(`${P} ${message}`);
}

/** 待ち受けられたらサーバーを，使用中なら null を返す */
function tryListen(port) {
  return new Promise((resolve, reject) => {
    // つないできたもの（エディタのポート検出等）は切る．残っていると閉じるときに待たされる
    const server = net.createServer((socket) => socket.destroy());
    server.once('error', (err) => {
      if (err.code === 'EADDRINUSE') resolve(null);
      else reject(err);
    });
    server.listen(port, () => resolve(server));
  });
}

function closeServer(server) {
  return new Promise((resolve) => server.close(resolve));
}

/**
 * 空いているポートの枠を 1 つ確保する．確保はこのプロセスが終わるまで（または release まで）続く
 * （ロックのポートは，プロセスが強制終了されても OS が解放する）
 */
export async function reserveSlot() {
  for (let i = 0; i < SLOT_COUNT; i += 1) {
    const basePort = SLOT_START + i * SLOT_SIZE;
    const lock = await tryListen(basePort + LOCK_OFFSET);
    if (!lock) continue;
    let free = true;
    for (const port of Object.values(portsForSlot(basePort))) {
      const server = await tryListen(port);
      if (!server) {
        free = false;
        break;
      }
      await closeServer(server);
    }
    if (free) return { basePort, release: () => closeServer(lock) };
    await closeServer(lock);
  }
  const last = SLOT_START + SLOT_COUNT * SLOT_SIZE - 1;
  throw new PreconditionError(`空いているポートの枠がありません（${SLOT_START}〜${last}）`);
}

/** supabase/ を一時ディレクトリにコピーし，config.toml を書き換える */
export function prepareWorkdir(workdir, { projectId, ports }) {
  const source = path.join(REPO_ROOT, 'supabase');
  const target = path.join(workdir, 'supabase');
  fs.cpSync(source, target, {
    recursive: true,
    // .temp はリンク先のプロジェクトの情報，.branches はブランチの状態，.env* は CLI が自動で読む環境変数
    filter: (file) => !/^\.(?:temp|branches|env.*)$/.test(path.basename(file)),
  });
  const config = path.join(target, 'config.toml');
  fs.writeFileSync(config, rewriteConfig(fs.readFileSync(config, 'utf8'), { projectId, ports }));
}

/**
 * 子プロセスを動かす．端末の Ctrl+C が直接届かないよう別のプロセスグループにする
 * （止めるかどうかは main の中断の処理で決める．片付けの途中で Ctrl+C を重ねても片付けを続けるため）
 * @param {{ cwd: string, env: NodeJS.ProcessEnv, inherit?: boolean, onSpawn?: (child: import('node:child_process').ChildProcess) => void }} options
 * @returns {Promise<{ code: number, stdout: string, stderr: string }>}
 */
function run(command, args, { cwd, env, inherit = false, onSpawn }) {
  return new Promise((resolve, reject) => {
    const output = inherit ? 'inherit' : 'pipe';
    // 標準入力は閉じる（CLI が入力を待って止まることがある）
    const child = spawn(command, args, {
      cwd,
      env,
      detached: true,
      stdio: ['ignore', output, output],
    });
    onSpawn?.(child);
    let stdout = '';
    let stderr = '';
    child.stdout?.setEncoding('utf8').on('data', (chunk) => (stdout += chunk));
    child.stderr?.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
    child.on('error', (err) => reject(new Error(`${command} を実行できません: ${err.message}`)));
    child.on('close', (code) => resolve({ code: code ?? EXIT_FAILED, stdout, stderr }));
  });
}

function killGroup(child, signal) {
  try {
    process.kill(-child.pid, signal);
  } catch (err) {
    if (err.code !== 'ESRCH') throw err;
  }
}

/** 失敗した CLI の出力の終わりの部分を，鍵を伏せて返す */
function failureLog({ stdout, stderr }) {
  // 進み具合は stderr，原因のエラーは stdout に出ることがあるため，原因が切り捨てられないよう stdout を後にする
  return redactSecrets(`${stderr}\n${stdout}`)
    .split(/[\r\n]+/)
    .filter((line) => line.trim() !== '')
    .slice(-FAILURE_LOG_LINES)
    .map((line) => `  ${line}`)
    .join('\n');
}

/** この実行の project_id が付いたコンテナ・ボリューム・ネットワークのうち，残っているものの名前を返す */
async function listLeftovers(projectId, options) {
  const queries = [
    ['ps', '-a', '--format', '{{.Names}}'],
    ['volume', 'ls', '--format', '{{.Name}}'],
    ['network', 'ls', '--format', '{{.Name}}'],
  ];
  const names = [];
  for (const query of queries) {
    const result = await run('docker', [...query, '--filter', `name=${projectId}`], options);
    if (result.code !== 0) throw new Error(`docker ${query[0]} が失敗しました: ${result.stderr}`);
    names.push(...result.stdout.split('\n').filter(Boolean));
  }
  return names;
}

/** 起動した Supabase を片付ける．残っていれば理由を返し，片付いたら null を返す */
async function stopSupabase(projectId, options) {
  assertOwnProjectId(projectId);
  let problem = null;
  for (let attempt = 1; attempt <= CLEANUP_ATTEMPTS; attempt += 1) {
    // 起動の途中で中断したときは，止めた後にコンテナの作成が終わることがあるため，残っていれば繰り返す
    if (attempt > 1) await sleep(2000);
    try {
      const args = ['stop', '--no-backup', '--project-id', projectId];
      const stopped = await run('supabase', args, options);
      const leftovers = await listLeftovers(projectId, options);
      if (stopped.code === 0 && leftovers.length === 0) return null;
      problem =
        leftovers.length > 0 ? `残っているもの: ${leftovers.join(', ')}` : failureLog(stopped);
    } catch (err) {
      problem = err.message;
    }
  }
  return problem;
}

async function main(argv) {
  const startedAt = Date.now();
  const elapsed = () => `${Math.round((Date.now() - startedAt) / 1000)} 秒`;
  const vitest = path.join(REPO_ROOT, 'node_modules/vitest/vitest.mjs');
  const cliEnv = withoutSupabaseEnv(process.env);

  let interruptedBy = null;
  let cleaning = false;
  let activeChild = null;
  const onSignal = (signal) => {
    if (cleaning || interruptedBy) {
      log('片付けています．終わるまで待ってください');
      return;
    }
    interruptedBy = signal;
    log(`中断しました（${signal}）．片付けます`);
    if (activeChild) {
      const child = activeChild;
      killGroup(child, 'SIGTERM');
      setTimeout(() => {
        if (activeChild === child) killGroup(child, 'SIGKILL');
      }, KILL_GRACE_MS).unref();
    }
  };
  for (const signal of Object.keys(SIGNAL_EXIT_CODES)) process.on(signal, onSignal);
  // 端末やパイプの先が閉じても，書き込みの失敗で落ちずに片付けまで進む
  for (const stream of [process.stdout, process.stderr]) stream.on('error', () => {});

  /** 中断できる処理を 1 つ動かす */
  const step = async (command, args, options) => {
    if (interruptedBy) throw new InterruptedError();
    try {
      const onSpawn = (child) => (activeChild = child);
      const result = await run(command, args, { ...options, onSpawn });
      if (interruptedBy) throw new InterruptedError();
      return result;
    } finally {
      activeChild = null;
    }
  };

  let slot = null;
  let workdir = null;
  let projectId = null;
  let startAttempted = false;
  let exitCode;
  try {
    if (!fs.existsSync(vitest)) {
      throw new PreconditionError('依存がインストールされていません．npm ci を実行してください');
    }
    for (const [command, arg] of [
      ['supabase', '--version'],
      ['docker', 'ps'],
    ]) {
      const checked = await step(command, [arg], { cwd: os.tmpdir(), env: cliEnv }).catch((err) => {
        throw err instanceof InterruptedError ? err : new PreconditionError(err.message);
      });
      if (checked.code !== 0) {
        throw new PreconditionError(`${command} が使えません\n${failureLog(checked)}`);
      }
    }
    slot = await reserveSlot();
    projectId = createProjectId(slot.basePort);
    const ports = portsForSlot(slot.basePort);
    workdir = fs.mkdtempSync(path.join(os.tmpdir(), 'karuta-db-test-'));
    prepareWorkdir(workdir, { projectId, ports });

    log(`専用の Supabase を起動しています（${projectId}．API のポート ${ports['api.port']}）...`);
    startAttempted = true;
    const cli = { cwd: workdir, env: cliEnv };
    const started = await step(
      'supabase',
      ['start', '--workdir', workdir, '-x', EXCLUDED_SERVICES],
      cli,
    );
    if (started.code !== 0) {
      throw new Error(`supabase start が失敗しました\n${failureLog(started)}`);
    }
    const status = await step('supabase', ['status', '--workdir', workdir, '-o', 'env'], cli);
    if (status.code !== 0) {
      throw new Error(`supabase status が失敗しました\n${failureLog(status)}`);
    }
    const { apiUrl, anonKey, serviceRoleKey } = parseStatus(status.stdout);
    if (new URL(apiUrl).port !== String(ports['api.port'])) {
      throw new Error(`起動した Supabase の接続先が想定と違います: ${apiUrl}`);
    }

    log(`起動しました（${elapsed()}）．DB テストを実行します`);
    const tested = await step(
      process.execPath,
      [vitest, 'run', '--dir', 'supabase/tests', ...argv],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          SUPABASE_TEST_URL: apiUrl,
          SUPABASE_TEST_ANON_KEY: anonKey,
          SUPABASE_TEST_SERVICE_ROLE_KEY: serviceRoleKey,
          SUPABASE_TEST_DB_CONTAINER: `supabase_db_${projectId}`,
        },
        inherit: true,
      },
    );
    exitCode = tested.code;
  } catch (err) {
    if (interruptedBy) {
      exitCode = SIGNAL_EXIT_CODES[interruptedBy];
    } else {
      console.error(`${P} ${err.message}`);
      exitCode = err instanceof PreconditionError ? EXIT_PRECONDITION : EXIT_FAILED;
    }
  }

  cleaning = true;
  if (startAttempted) {
    log('専用の Supabase を片付けています...');
    const problem = await stopSupabase(projectId, { cwd: workdir, env: cliEnv });
    if (problem) {
      console.error(`${P} 片付けに失敗しました．${problem}`);
      console.error(`${P} 次のコマンドで片付けてください: ${manualCleanupCommand(projectId)}`);
    } else {
      log(`片付けました（全体で ${elapsed()}）`);
    }
  }
  if (workdir) {
    try {
      fs.rmSync(workdir, { recursive: true, force: true });
    } catch (err) {
      console.error(`${P} 一時ディレクトリを消せませんでした（${err.message}）: ${workdir}`);
    }
  }
  await slot?.release();
  return exitCode;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      console.error(`${P} 失敗しました: ${err.message}`);
      process.exitCode = EXIT_FAILED;
    },
  );
}
