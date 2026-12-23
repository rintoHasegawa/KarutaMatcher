// 残っている検証データの確認と削除（ランナーの異常終了・シナリオの直接実行の後に使う）．
//   node scripts/browser-verify/cleanup.mjs                          一覧だけを出す（何も消さない）
//   node scripts/browser-verify/cleanup.mjs <実行 ID> [...]          その実行のデータだけを消す
//   node scripts/browser-verify/cleanup.mjs <かるた会の id> [...]    実行 ID を持たない verify- の会を消す
//   VERIFY_ENV=staging node scripts/browser-verify/cleanup.mjs       対象を staging にする
// 一覧には他のセッションが実行中のものも出る．まとめて消す指定は用意していない（自分のものだけを指定する）．
import process from 'node:process';

import { VERIFY_ENV, loadVerifyEnv } from './guard.mjs';
import {
  cleanupOrg,
  cleanupRun,
  formatCounts,
  isRunId,
  listLeftovers,
  runStartedAt,
} from './verify-run.mjs';

const UUID_PATTERN = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const targets = process.argv.slice(2);
const invalid = targets.filter((t) => !isRunId(t) && !UUID_PATTERN.test(t));
if (invalid.length) {
  console.error(`指定が不正です: ${invalid.join(' ')}`);
  console.error('usage: node scripts/browser-verify/cleanup.mjs [<実行 ID>|<かるた会の id> ...]');
  process.exit(2);
}

async function printLeftovers() {
  const { runs, otherOrgs } = await listLeftovers();
  console.log(`残っている検証データ（${VERIFY_ENV}）:`);
  if (!runs.length && !otherOrgs.length) console.log('  なし');
  for (const { runId, orgNames, users } of runs) {
    const minutes = Math.round((Date.now() - runStartedAt(runId).getTime()) / 60_000);
    console.log(
      `  実行 ${runId}（${minutes} 分前に開始）: 会 ${orgNames.join('，') || 'なし'}・検証用ユーザー ${users} 件`,
    );
  }
  for (const { id, name } of otherOrgs) console.log(`  実行 ID の無い会 ${id}: ${name}`);
  if (runs.length || otherOrgs.length) {
    console.log(
      '他のセッションが実行中のものも含みます．自分のものだけを，実行 ID（無い会は id）を引数に渡して消してください',
    );
  }
}

try {
  loadVerifyEnv();
  if (!targets.length) await printLeftovers();
  for (const target of targets) {
    const removed = isRunId(target) ? await cleanupRun(target) : await cleanupOrg(target);
    console.log(`${target}: ${formatCounts(removed)}を削除しました`);
  }
} catch (err) {
  console.error(`⚠ ${err.message}`);
  process.exitCode = 1;
}
