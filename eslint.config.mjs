import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([
    '.next/**',
    'out/**',
    'build/**',
    'coverage/**',
    'next-env.d.ts',
    '.browser-verify/**',
    '.netlify/**',
    // 個人アプリは apps/personal/eslint.config.mjs で調べる（npm run personal:lint）
    'apps/**',
  ]),
]);

export default eslintConfig;
