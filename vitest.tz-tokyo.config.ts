import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';

import baseConfig, { TOKYO_TZ_TESTS } from './vitest.config';

/**
 * 日本時間（Asia/Tokyo）に固定して実行するテスト（*.tokyo.test.ts(x)．Issue #196 の日付の境界）
 * Node はタイムゾーンを最初の日付処理で読み込み，worker スレッドの中で process.env.TZ を変えても反映されない．
 * そのため，TZ を渡した子プロセス（forks）で実行する．テスト全体のタイムゾーンは変えない
 */
const merged = mergeConfig(
  baseConfig,
  defineConfig({
    test: {
      pool: 'forks',
      env: { TZ: 'Asia/Tokyo' },
    },
  }),
);

// mergeConfig は配列を連結するため，include・exclude は置き換える
// （ワークツリー .claude/worktrees/ のテストは拾わない）
merged.test = {
  ...merged.test,
  include: TOKYO_TZ_TESTS,
  exclude: [...configDefaults.exclude, '.claude/**'],
};

export default merged;
