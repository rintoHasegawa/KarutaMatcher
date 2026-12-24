import react from '@vitejs/plugin-react';
import path from 'path';
import { configDefaults, defineConfig } from 'vitest/config';

/**
 * 日本時間（Asia/Tokyo）に固定して実行するテスト（日付の境界の検証用．Issue #196）
 * このファイルでは実行せず，vitest.tz-tokyo.config.ts で実行する
 */
export const TOKYO_TZ_TESTS = ['**/*.tokyo.test.{ts,tsx}'];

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
    exclude: [...configDefaults.exclude, ...TOKYO_TZ_TESTS],
  },
});
