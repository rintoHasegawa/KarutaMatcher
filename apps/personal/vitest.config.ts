import path from 'node:path';

import react from '@vitejs/plugin-react';
import { configDefaults, defineConfig } from 'vitest/config';

/** かるた会アプリのコードと，テストの共通の準備（src/test-utils/）がある場所 */
const CLUB_SRC = path.resolve(import.meta.dirname, '../../src');

/** 個人アプリのユニットテスト（リポジトリ直下の vitest.config.ts と同じ条件で動かす） */
export default defineConfig({
  // 直下の src/（共有のコードとテストの準備ファイル）は root の外にあるので，読み込みを許す
  server: { fs: { allow: [path.resolve(import.meta.dirname, '../..')] } },
  root: import.meta.dirname,
  plugins: [react()],
  resolve: {
    alias: {
      '@': CLUB_SRC,
      '@personal': path.resolve(import.meta.dirname, 'src'),
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: [path.join(CLUB_SRC, 'test-utils/setup.ts')],
    globals: true,
    pool: 'threads',
    testTimeout: 30000,
    hookTimeout: 30000,
    exclude: [...configDefaults.exclude, '.next/**'],
  },
});
