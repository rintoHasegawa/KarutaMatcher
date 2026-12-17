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
    testTimeout: 10000,
    exclude: [...configDefaults.exclude, ...TOKYO_TZ_TESTS],
  },
});
