// run.test.mjs 用のプリロード（node --import で run.mjs より先に読み込む）．
// 実ネットワーク・実 Supabase に一切触れずに run.mjs を通しで動かすための差し替えをまとめる．
//   - globalThis.fetch を Vercel（Deployment Protection）の模倣に差し替える
//   - .env ファイルの読み込みを無効化する（CI には .env.verify.staging が無いため）
//   - ./session.mjs（Supabase へ接続する）をスタブに差し替える
//   - FAKE_FAST_TIMERS=1 のときはポーリングの待ち時間を詰める
//
// 動作は環境変数で指定する．
//   FAKE_FETCH_LOG        … 受け取ったリクエスト（URL・ヘッダ）を 1 行 1 JSON で追記するファイル
//   FAKE_EXPECTED_SECRET  … 正しい Bypass シークレット（不一致なら SSO ログイン画面を HTTP 200 で返す）
//   FAKE_HEALTH_SEQUENCE  … /api/health の応答を , 区切りで指定（最後の要素は以降ずっと繰り返す）
//                           json:<sha> / html / <ステータス番号> / neterr
import { appendFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// テストは .env ファイルの有無に依存しない（必要な値は子プロセスの env で渡す）
process.loadEnvFile = () => {};

// session.mjs は読み込み時に Supabase へ接続するためスタブへ差し替える
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './session.mjs') {
      return {
        url: pathToFileURL(path.join(HERE, 'session-stub.mjs')).href,
        shortCircuit: true,
      };
    }
    return nextResolve(specifier, context);
  },
});

if (process.env.FAKE_FAST_TIMERS === '1') {
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...rest) => realSetTimeout(fn, Math.min(ms ?? 0, 10), ...rest);
}

const LOG = process.env.FAKE_FETCH_LOG;
const EXPECTED_SECRET = process.env.FAKE_EXPECTED_SECRET ?? '';
const SEQUENCE = (process.env.FAKE_HEALTH_SEQUENCE ?? `json:${'0'.repeat(40)}`).split(',');

/** Vercel の Deployment Protection が未認証時に HTTP 200 で返すログイン画面 */
const SSO_HTML =
  '<!DOCTYPE html><html><head><title>Authentication Required</title></head>' +
  '<body>Vercel Authentication</body></html>';

const htmlResponse = (body, status = 200) =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });

const networkError = (detail) => new TypeError('fetch failed', { cause: new Error(detail) });

function plainHeaders(init) {
  const headers = init?.headers ?? {};
  if (typeof headers.entries === 'function') return Object.fromEntries(headers.entries());
  return { ...headers };
}

let healthCalls = 0;

globalThis.fetch = async (input, init) => {
  const url = String(input);
  const headers = plainHeaders(init);
  if (LOG) appendFileSync(LOG, `${JSON.stringify({ url, headers })}\n`);

  // 実際の Vercel は cookie 発行のため同じ URL へ 307 を返す．cookie を保持しない素の fetch は
  // 同じヘッダで再送し続けるため，リダイレクト上限で失敗する（この挙動を再現する）
  if ('x-vercel-set-bypass-cookie' in headers) {
    throw networkError('redirect count exceeded');
  }

  // シークレットが違えば，どの URL でも SSO ログイン画面が HTTP 200 で返る
  if (EXPECTED_SECRET && headers['x-vercel-protection-bypass'] !== EXPECTED_SECRET) {
    return htmlResponse(SSO_HTML);
  }

  if (!url.endsWith('/api/health')) return htmlResponse('<!DOCTYPE html><html></html>');

  const token = SEQUENCE[Math.min(healthCalls++, SEQUENCE.length - 1)];
  if (token === 'html') return htmlResponse(SSO_HTML);
  if (token === 'neterr') throw networkError('getaddrinfo ENOTFOUND example.invalid');
  if (token.startsWith('json:')) {
    return new Response(JSON.stringify({ commit: token.slice('json:'.length), env: 'staging' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
  return new Response('', { status: Number(token) });
};
