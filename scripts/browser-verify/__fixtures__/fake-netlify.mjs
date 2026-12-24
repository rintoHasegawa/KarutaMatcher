// run.test.mjs 用のプリロード（node --import で run.mjs より先に読み込む）．
// 実ネットワーク・実 Supabase に一切触れずに run.mjs を通しで動かすための差し替えをまとめる．
//   - globalThis.fetch を staging（Netlify 上のアプリ．src/proxy.ts の Basic 認証で保護）の模倣に差し替える
//   - .env ファイルの読み込みを無効化する（CI には .env.verify.staging が無いため）
//   - ./verify-run.mjs（Supabase へ接続する）をスタブに差し替える
//   - FAKE_FAST_TIMERS=1 のときはポーリングの待ち時間を詰める
//
// 動作は環境変数で指定する．
//   FAKE_FETCH=off        … fetch を差し替えない（テストが 127.0.0.1 に立てた偽のサーバーへ接続させる）
//   FAKE_FETCH_LOG        … 受け取ったリクエスト（URL・ヘッダ）を 1 行 1 JSON で追記するファイル
//   FAKE_EXPECTED_SECRET  … 正しい通り抜けシークレット（x-staging-bypass が不一致・無しなら全ルートで 401）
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

// verify-run.mjs は検証データの用意・後始末で Supabase へ接続するためスタブへ差し替える
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './verify-run.mjs') {
      return {
        url: pathToFileURL(path.join(HERE, 'verify-run-stub.mjs')).href,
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

/** staging の保護（アプリ側の Basic 認証）を通れなかったときの応答 */
const unauthorized = () =>
  new Response('Authentication required', {
    status: 401,
    headers: { 'www-authenticate': 'Basic realm="KarutaMatcher staging"' },
  });

const htmlResponse = (body, status = 200) =>
  new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });

const networkError = (detail) => new TypeError('fetch failed', { cause: new Error(detail) });

function plainHeaders(init) {
  const headers = init?.headers ?? {};
  if (typeof headers.entries === 'function') return Object.fromEntries(headers.entries());
  return { ...headers };
}

let healthCalls = 0;

async function fakeFetch(input, init) {
  const url = String(input);
  const headers = plainHeaders(init);
  if (LOG) appendFileSync(LOG, `${JSON.stringify({ url, headers })}\n`);

  // シークレットが違う・無ければ，/api/health を含むどの URL でも 401 が返る
  if (EXPECTED_SECRET && headers['x-staging-bypass'] !== EXPECTED_SECRET) {
    return unauthorized();
  }

  if (!url.endsWith('/api/health')) return htmlResponse('<!DOCTYPE html><html></html>');

  const token = SEQUENCE[Math.min(healthCalls++, SEQUENCE.length - 1)];
  if (token === 'html') return htmlResponse('<!DOCTYPE html><html></html>');
  if (token === 'neterr') throw networkError('getaddrinfo ENOTFOUND example.invalid');
  if (token.startsWith('json:')) {
    return new Response(JSON.stringify({ commit: token.slice('json:'.length), env: 'staging' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }
  return new Response('', { status: Number(token) });
}

if (process.env.FAKE_FETCH !== 'off') globalThis.fetch = fakeFetch;
