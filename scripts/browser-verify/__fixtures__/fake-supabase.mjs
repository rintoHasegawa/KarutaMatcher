// cleanup.test.mjs 用のプリロード（node --import で cleanup.mjs より先に読み込む）．
//   - @supabase/supabase-js を偽の DB（fake-db.mjs）に差し替える
//     FAKE_DB_FILE の JSON を中身として読み，操作のたびに書き戻す（終了後にテストが残った行を見る）
//   - fetch と .env ファイルの読み込みを塞ぐ（実際の DB・staging に接続しない）
//   - やり直しの待ち時間を詰める
import { readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import process from 'node:process';

import { createFakeClient } from './fake-db.mjs';

process.loadEnvFile = () => {
  throw new Error('テスト中に環境変数ファイルを読もうとしました');
};
globalThis.fetch = () => {
  throw new Error('テスト中に実ネットワークへ接続しようとしました');
};
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...rest) => realSetTimeout(fn, Math.min(ms ?? 0, 10), ...rest);

const file = process.env.FAKE_DB_FILE;
globalThis.fakeCreateClient = () => {
  const db = JSON.parse(readFileSync(file, 'utf8'));
  return createFakeClient(db, () => writeFileSync(file, JSON.stringify(db)));
};

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@supabase/supabase-js') {
      return {
        url: 'data:text/javascript,export const createClient = globalThis.fakeCreateClient;',
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});
