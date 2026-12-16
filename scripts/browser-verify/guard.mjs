// ブラウザ検証の接続先ガードと環境切り替え．
// VERIFY_ENV（local（既定）/ staging）で「読み込む .env ファイル」と「接続してよいホスト」を決める．
// 本番（karuta-matcher.netlify.app / fbgoamakfiijmcjhozzu.supabase.co）は環境に関わらず拒否する．
// ランナー（run.mjs）と ヘルパー（session.mjs）の両方から呼び，どちらの経路でも必ず判定が走るようにする．
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

/**
 * どの環境でも接続を禁止するホスト（本番）．許可リストより先に評価する．
 * karuta-matcher.vercel.app は Netlify へ移す前の本番（移行後も誤接続を防ぐため残す）
 */
const DENY_HOSTS = [
  'karuta-matcher.netlify.app',
  'karuta-matcher.vercel.app',
  'fbgoamakfiijmcjhozzu.supabase.co',
];

/** 環境ごとの許可ホスト．kind は 'app'（対象 URL）/ 'supabase'（Supabase の URL） */
const ALLOW_HOSTS = {
  local: {
    app: ['localhost', '127.0.0.1'],
    supabase: ['localhost', '127.0.0.1'],
  },
  staging: {
    app: ['staging--karuta-matcher.netlify.app'],
    supabase: ['iyqxjjopmjjnbgpsuiby.supabase.co'],
  },
};

/** 環境ごとに読み込む環境変数ファイル（リポジトリルートからの相対パス） */
const ENV_FILES = {
  local: '.env.local',
  staging: '.env.verify.staging',
};

export const VERIFY_ENVS = Object.keys(ALLOW_HOSTS);

export const VERIFY_ENV = (() => {
  const env = process.env.VERIFY_ENV ?? 'local';
  if (!VERIFY_ENVS.includes(env)) {
    // 環境の指定ミスは前提不備（終了コード 2）として即座に止める．
    // ランナー・シナリオ単体のどちらから読まれても同じ扱いにするため，ここで終了させる．
    console.error(`VERIFY_ENV は ${VERIFY_ENVS.join(' / ')} のいずれかを指定してください: ${env}`);
    process.exit(2);
  }
  return env;
})();

export const ENV_FILE = ENV_FILES[VERIFY_ENV];

export const REPO_ROOT = path.resolve(fileURLToPath(import.meta.url), '../../..');

/**
 * 接続先が現在の VERIFY_ENV で許可されているかを判定し，許可されていなければ例外を投げる．
 * @param url - 判定する URL（未設定なら例外）
 * @param kind - 'app'（アプリの URL）/ 'supabase'（Supabase の URL）
 */
export function assertAllowed(url, kind = 'app') {
  if (!url) {
    throw new Error(`接続先 URL（${kind}）が設定されていません（${ENV_FILE} を確認してください）`);
  }
  let hostname;
  try {
    ({ hostname } = new URL(url));
  } catch {
    throw new Error(`接続先 URL（${kind}）が不正です: ${url}`);
  }

  if (DENY_HOSTS.includes(hostname)) {
    throw new Error(`本番環境への接続は禁止されています: ${url}`);
  }

  const allowed = ALLOW_HOSTS[VERIFY_ENV][kind];
  if (!allowed) throw new Error(`未知の接続先種別: ${kind}`);
  if (!allowed.includes(hostname)) {
    throw new Error(
      `VERIFY_ENV=${VERIFY_ENV} で許可されていない接続先（${kind}）です: ${url}` +
        `（許可: ${allowed.join(' / ')}）`,
    );
  }
}

/**
 * VERIFY_ENV に対応する環境変数ファイルを読み込む（既に読み込み済みなら何もしない）．
 * ランナー経由でも単体実行でも同じ値になるよう，ヘルパーの読み込み時にも呼ぶ．
 * @returns 実際に読み込んだ場合は true
 */
export function loadVerifyEnv() {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return false;
  }
  process.loadEnvFile(path.join(REPO_ROOT, ENV_FILE));
  return true;
}

/**
 * staging の保護（src/proxy.ts の Basic 認証）を自動検証から通り抜けるためのヘッダー名．
 * src/constants/staging.ts の STAGING_BYPASS_HEADER と同じ値（.mjs から TypeScript を import できないため写している）
 */
const STAGING_BYPASS_HEADER = 'x-staging-bypass';

/**
 * staging の保護を通り抜けるためのヘッダー（STAGING_BYPASS_SECRET が無い環境（ローカル）では空オブジェクト）．
 * 環境変数ファイルを読み込んだ後に呼ぶこと（読み込み前に評価すると空になる）．
 * ランナーの素の fetch と Playwright のコンテキストの両方で同じものを使う．
 */
export function bypassHeaders() {
  const secret = process.env.STAGING_BYPASS_SECRET;
  return secret ? { [STAGING_BYPASS_HEADER]: secret } : {};
}
