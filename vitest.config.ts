import react from '@vitejs/plugin-react';
import path from 'path';
import { configDefaults, defineConfig } from 'vitest/config';

/**
 * 日本時間（Asia/Tokyo）に固定して実行するテスト（日付の境界の検証用．Issue #196）
 * このファイルでは実行せず，vitest.tz-tokyo.config.ts で実行する
 */
export const TOKYO_TZ_TESTS = ['**/*.tokyo.test.{ts,tsx}'];

/**
 * どの設定でも対象にしないファイル．
 * 元の作業ディレクトリで流したときに，並行作業のワークツリー（.claude/worktrees/）のテストを拾わない（Issue #403）．
 * 設定ファイルのあるディレクトリからの相対で比べるため，ワークツリーの中で流すときは，そのワークツリーのテストを実行する．
 * 個人アプリ（apps/personal）は `@personal/` のエイリアス等の設定が別なので，ここでは拾わない
 */
export const COMMON_EXCLUDE = [...configDefaults.exclude, '.claude/**', 'apps/**'];

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test-utils/setup.ts'],
    globals: true,
    pool: 'threads',
    // マシンの負荷が高いときの遅れで落とさないための余裕（Issue #372）．画面の待ち（setup.ts の asyncUtilTimeout 5 秒）と
    // DB テストの psql（20 秒）より長くし，何を待っていたかが分かるそちらのエラーが先に出るようにする
    testTimeout: 30000,
    hookTimeout: 30000,
    exclude: [...COMMON_EXCLUDE, ...TOKYO_TZ_TESTS],
  },
});
