// run.test.mjs 用の npm の偽物（PATH 経由で run.mjs の spawn('npm', ['run', 'dev']) に拾わせる）．
// 本物の dev サーバーと同じく子プロセスを持ち，止められるまで動き続ける．
//   FAKE_RUN_LOG    … 起動（自分と子の pid）と /login の受信を 1 行 1 JSON で追記するファイル
//   FAKE_DEV_SERVER … up: VERIFY_BASE_URL で応答する / stuck: 接続は受けるが応答しない（既定は何も待ち受けない）
import { spawn } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { createServer } from 'node:http';
import process from 'node:process';

// 止められなかったときも残り続けないよう，自分も子も 40 秒で終わる
const LIFETIME_MS = 40_000;

const log = (entry) => appendFileSync(process.env.FAKE_RUN_LOG, `${JSON.stringify(entry)}\n`);

function start() {
  const child = spawn(process.execPath, ['-e', `setTimeout(() => {}, ${LIFETIME_MS})`], {
    stdio: 'ignore',
  });
  log({ event: 'dev-server', pid: process.pid, childPid: child.pid });
}

setTimeout(() => process.exit(0), LIFETIME_MS);
const mode = process.env.FAKE_DEV_SERVER;
if (mode) {
  createServer((_req, res) => {
    if (mode === 'up') res.end('ok');
    else log({ event: 'login' });
  }).listen(Number(new URL(process.env.VERIFY_BASE_URL).port), '127.0.0.1', start);
} else {
  start();
}
