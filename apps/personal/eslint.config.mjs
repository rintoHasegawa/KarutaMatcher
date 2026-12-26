import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // RLS を通らない読み取りを個人アプリに持ち込まない（ログインした本人の権限だけで読む）
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@/lib/supabase/admin',
              message: '個人アプリでは service role を使わず，本人のセッションで読む',
            },
          ],
        },
      ],
      // AI 連携のトークンをログインとして受け付けないため，共通の確認（login-user.ts）だけを使う
      'no-restricted-syntax': [
        'error',
        {
          selector: 'MemberExpression[property.name=/^(getUser|getClaims|getSession)$/]',
          message: 'ログインの確認は @/lib/auth/login-user の関数を使う',
        },
      ],
    },
  },
  globalIgnores(['.next/**', 'coverage/**', 'next-env.d.ts', '.netlify/**']),
]);

export default eslintConfig;
