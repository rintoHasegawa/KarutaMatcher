/**
 * 自動検証ツール（scripts/browser-verify/）が staging の Basic 認証を通り抜けるためのヘッダー名．
 * 値は環境変数 STAGING_BYPASS_SECRET と一致させる．
 * browser-verify は .mjs で本ファイルを import できないため，同じ文字列を guard.mjs に写している．
 */
export const STAGING_BYPASS_HEADER = 'x-staging-bypass';

/**
 * staging の 401 応答の WWW-Authenticate に入れる realm．
 * staging デプロイのワークフロー（.github/workflows/deploy-staging.yml）が，
 * 保護が外れていないか（この realm の 401 が返るか）の確認に使う．
 */
export const STAGING_AUTH_REALM = 'KarutaMatcher staging';
