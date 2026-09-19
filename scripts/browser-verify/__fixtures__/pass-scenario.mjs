// run.test.mjs 用のダミーシナリオ（ブラウザを起動せず PASS の result.json だけを書く）．
// テスト実行時に一時ディレクトリへコピーして使う（出力先がシナリオの隣に作られるため）．
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

const outDir = process.argv[2];
const summary = {
  env: process.env.VERIFY_ENV ?? 'local',
  baseUrl: process.env.VERIFY_BASE_URL ?? '',
  results: [{ name: 'ダミー判定', status: 'PASS', screenshot: null }],
  problems: [],
};
writeFileSync(path.join(outDir, 'result.json'), JSON.stringify(summary, null, 2));
console.log('dummy scenario finished');
