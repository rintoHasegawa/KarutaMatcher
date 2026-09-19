// run.test.mjs 用の git の偽物（PATH 経由で run.mjs の execFileSync('git', ...) に拾わせる）．
//   FAKE_GIT_LOG  … 実行された引数を 1 行 1 JSON で追記するファイル
//   FAKE_GIT_SHA  … rev-parse が返すコミット SHA
//   FAKE_GIT_DIFF … diff --name-only が返すファイル一覧（改行区切り．既定は空）
import { appendFileSync } from 'node:fs';
import process from 'node:process';

const args = process.argv.slice(2);
if (process.env.FAKE_GIT_LOG) {
  appendFileSync(process.env.FAKE_GIT_LOG, `${JSON.stringify(args)}\n`);
}

const [command] = args;
if (command === 'fetch') {
  process.exit(0);
}
if (command === 'rev-parse') {
  process.stdout.write(`${process.env.FAKE_GIT_SHA ?? ''}\n`);
  process.exit(0);
}
if (command === 'describe') {
  // タグが無い状態を再現する（includesMigrations は次の候補にフォールバックする）
  process.stderr.write('fatal: No names found, cannot describe anything.\n');
  process.exit(128);
}
if (command === 'diff') {
  process.stdout.write(`${process.env.FAKE_GIT_DIFF ?? ''}\n`);
  process.exit(0);
}
process.stderr.write(`fake-git: unsupported command: ${args.join(' ')}\n`);
process.exit(1);
