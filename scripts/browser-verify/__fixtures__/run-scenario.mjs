// run.test.mjs 用のダミーシナリオ（ブラウザを起動しない）．受け取った実行の環境変数を FAKE_RUN_LOG に記録する．
//   FAKE_SCENARIO … fail: 判定の失敗あり / crash: 結果を書かずに落ちる / hang: 止められるまで続く /
//                   stubborn: 続いたうえ SIGTERM も無視する（既定は PASS）
import { appendFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const mode = process.env.FAKE_SCENARIO;
if (mode === 'stubborn') process.on('SIGTERM', () => {});

const entry = {
  event: 'scenario',
  pid: process.pid,
  runId: process.env.VERIFY_RUN_ID,
  orgId: process.env.VERIFY_RUN_ORG_ID,
};
appendFileSync(process.env.FAKE_RUN_LOG, `${JSON.stringify(entry)}\n`);

if (mode === 'crash') throw new Error('dummy crash');
if (mode === 'hang' || mode === 'stubborn') {
  // 止められなかったときも残り続けないよう，20 秒で自分から終わる（止められたのと区別できるよう記録する）
  setTimeout(() => {
    appendFileSync(process.env.FAKE_RUN_LOG, `${JSON.stringify({ event: 'scenario-expired' })}\n`);
    process.exit(0);
  }, 20_000);
} else {
  const status = mode === 'fail' ? 'FAIL' : 'PASS';
  const summary = { results: [{ name: 'ダミー判定', status, screenshot: null }], problems: [] };
  writeFileSync(path.join(process.argv[2], 'result.json'), JSON.stringify(summary));
  if (status === 'FAIL') process.exitCode = 1;
}
