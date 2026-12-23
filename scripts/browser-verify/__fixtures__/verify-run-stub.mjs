// run.test.mjs 用の verify-run.mjs スタブ（Supabase へ接続しない）．
// run.mjs が使うものだけを用意する．動作は環境変数で指定する．
//   FAKE_RUN_LOG … 会の用意・後始末の呼び出しを 1 行 1 JSON で追記するファイル
//   FAKE_ENSURE / FAKE_CLEANUP … fail なら失敗し，slow なら 300 ミリ秒，hang なら 20 秒かけて終わる
import { appendFileSync } from 'node:fs';
import process from 'node:process';
import { setTimeout as sleep } from 'node:timers/promises';

const RUN_ID = '260101000000-abcdef';
const WAIT_MS = { slow: 300, hang: 20_000 };

function log(entry) {
  if (process.env.FAKE_RUN_LOG) {
    appendFileSync(process.env.FAKE_RUN_LOG, `${JSON.stringify(entry)}\n`);
  }
}

async function act(event, runId, mode) {
  log({ event, runId });
  if (mode === 'fail') throw new Error(`fake ${event} failure`);
  if (WAIT_MS[mode]) await sleep(WAIT_MS[mode]);
  log({ event: `${event}-done`, runId });
}

export const newRunId = () => RUN_ID;
export const runOrgName = (runId) => `verify-run-${runId}`;
export const ensureRunOrg = async (runId) => {
  await act('ensure', runId, process.env.FAKE_ENSURE);
  return 'stub-org-id';
};
export const cleanupRun = async (runId) => {
  await act('cleanup', runId, process.env.FAKE_CLEANUP);
  return { organizations: 0, players: 0, attendanceSheets: 0, users: 0 };
};
export const cleanupCommand = (runId) => `node scripts/browser-verify/cleanup.mjs ${runId}`;
export const formatCounts = () => '0 件';
