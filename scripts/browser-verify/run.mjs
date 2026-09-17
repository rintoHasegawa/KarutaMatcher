// ブラウザ検証シナリオのランナー．
//   node scripts/browser-verify/run.mjs <シナリオ.mjs>
// ローカル Supabase の稼働を確認し，dev サーバーが無ければ起動してからシナリオを実行する．
// 自分で起動した dev サーバーだけを終了時に停止する（人間が起動済みのものには触らない）．
// シナリオ終了後，名前が verify- で始まる検証データをローカル DB から物理削除する．
// 実行ごとにシナリオと同じ場所へ run-<日時>/ を作り，そのパスを argv[2] としてシナリオに渡す
// （再実行しても前回のスクリーンショット・result.json を上書きしない）．
import { spawn } from 'node:child_process';
import { createWriteStream, mkdirSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import { BASE_URL, assertLocal, cleanupVerifyData } from './session.mjs';

const scenario = process.argv[2];
if (!scenario) {
  console.error('usage: node scripts/browser-verify/run.mjs <scenario.mjs>');
  process.exit(2);
}
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
const outDir = path.join(path.dirname(path.resolve(scenario)), `run-${stamp}`);
mkdirSync(outDir, { recursive: true });
console.error(`出力先: ${outDir}`);

try {
  process.loadEnvFile('.env.local');
} catch {
  console.error('.env.local が読めません（docs/02_ENV/ENV_02_環境構築手順.md を参照）');
  process.exit(2);
}
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
assertLocal(supabaseUrl);
assertLocal(BASE_URL);

const isUp = (url) =>
  fetch(url, { signal: AbortSignal.timeout(3000) }).then(
    () => true,
    () => false,
  );

if (!(await isUp(`${supabaseUrl}/auth/v1/health`))) {
  console.error('ローカル Supabase が起動していません．`supabase start` を実行してください');
  process.exit(2);
}

let devServer = null;
if (!(await isUp(`${BASE_URL}/login`))) {
  devServer = spawn('npm', ['run', 'dev'], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const log = createWriteStream(path.join(outDir, 'dev-server.log'));
  devServer.stdout.pipe(log);
  devServer.stderr.pipe(log);
  const deadline = Date.now() + 90_000;
  while (!(await isUp(`${BASE_URL}/login`))) {
    if (Date.now() > deadline || devServer.exitCode !== null) {
      console.error(`dev サーバーを起動できませんでした（${outDir}/dev-server.log を参照）`);
      stopDevServer();
      process.exit(2);
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
}

function stopDevServer() {
  if (!devServer) return;
  try {
    process.kill(-devServer.pid, 'SIGTERM');
  } catch {
    // 既に終了している
  }
}

const child = spawn(process.execPath, [path.resolve(scenario), outDir], { stdio: 'inherit' });
child.on('exit', async (code) => {
  stopDevServer();
  // 検証データを残すと pre-push フックが seed.sql に書き出してしまうため，成否に関わらず消す
  try {
    const removed = await cleanupVerifyData();
    console.error(`後始末: verify- データを削除（選手 ${removed.players} 件・かるた会 ${removed.organizations} 件）`);
  } catch (err) {
    console.error(`⚠ ${err.message}（verify- で始まるデータがローカル DB に残っています．push 前に手動で削除してください）`);
    code = code || 1;
  }
  process.exit(code ?? 1);
});
