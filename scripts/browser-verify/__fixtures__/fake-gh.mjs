// run.test.mjs 用の gh の偽物（run.mjs の migrationSucceeded が叩く gh run list を返す）．
//   FAKE_GH_RUNS … gh run list --json status,conclusion が返す JSON（既定は成功 1 件）
import process from 'node:process';

process.stdout.write(
  process.env.FAKE_GH_RUNS ?? '[{"status":"completed","conclusion":"success"}]\n',
);
