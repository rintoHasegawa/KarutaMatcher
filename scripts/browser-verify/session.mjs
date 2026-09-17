// ローカル検証専用: Google OAuth を通らずにテストユーザーのログイン済みブラウザコンテキストを作る．
// ローカル Supabase の Admin API でユーザーを作成し，magiclink の OTP を検証して得たセッションを
// @supabase/ssr と同じ形式の cookie として Playwright に注入する．
// 使い方は .claude/agents/verifier.md を参照．
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright';

export const BASE_URL = process.env.VERIFY_BASE_URL ?? 'http://localhost:3000';
/** seed.sql のテストかるた会 */
export const TEST_ORG_ID = 'c0000000-0000-0000-0000-000000000001';
export const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  mobile: { width: 390, height: 844 },
};
const ROLES = ['master', 'editor', 'viewer'];

export function assertLocal(url) {
  const { hostname } = new URL(url);
  if (hostname !== '127.0.0.1' && hostname !== 'localhost') {
    throw new Error(`ローカル以外の環境では実行できません: ${url}`);
  }
}

async function createSessionCookies(role) {
  if (!ROLES.includes(role)) throw new Error(`role は ${ROLES.join(' / ')} のいずれか: ${role}`);
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  assertLocal(supabaseUrl);
  assertLocal(BASE_URL);

  const email = `browser-verify-${role}@example.test`;
  const admin = createClient(supabaseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });
  // 既存なら createUser は失敗するが，後続の generateLink が通れば問題ない
  await admin.auth.admin.createUser({ email, email_confirm: true });
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email,
  });
  if (linkError) throw linkError;

  // dev_autojoin トリガーは常に master で所属させるため，指定ロールに揃える
  const userId = link.user.id;
  const { error: userError } = await admin.from('users').upsert({ id: userId });
  if (userError) throw userError;
  const { error: roleError } = await admin
    .from('memberships')
    .upsert({ user_id: userId, org_id: TEST_ORG_ID, role }, { onConflict: 'user_id,org_id' });
  if (roleError) throw roleError;

  const jar = new Map();
  const ssr = createServerClient(supabaseUrl, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (cookies) => cookies.forEach(({ name, value }) => jar.set(name, value)),
    },
  });
  const { error: otpError } = await ssr.auth.verifyOtp({
    type: 'magiclink',
    token_hash: link.properties.hashed_token,
  });
  if (otpError) throw otpError;

  return [...jar]
    .filter(([, value]) => value)
    .map(([name, value]) => ({ name, value, url: BASE_URL }));
}

/**
 * テストかるた会に指定ロールで所属するログイン済みの { browser, context, page, problems } を返す．
 * problems にはコンソールエラー・ページ例外・HTTP 4xx/5xx が随時積まれる．
 * role: null で未ログインのブラウザを返す．
 */
export async function launchLoggedIn({ role = 'master', viewport = VIEWPORTS.desktop } = {}) {
  const cookies = role ? await createSessionCookies(role) : [];
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport, locale: 'ja-JP' });
  await context.addCookies(cookies);
  const page = await context.newPage();

  const problems = [];
  page.on('console', (msg) => msg.type() === 'error' && problems.push(`console: ${msg.text()}`));
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));
  page.on('response', (res) => {
    if (res.status() >= 400) {
      problems.push(`http ${res.status()}: ${res.request().method()} ${res.url()}`);
    }
  });

  return { browser, context, page, problems };
}

/** 条件が偽なら例外を投げる（依存は playwright 本体のみで expect は無いため，これで検証する） */
export function assert(condition, message) {
  if (!condition) throw new Error(message);
}

/**
 * チェック結果を集計するレポーター．
 * check(name, page, fn) は fn が例外を投げたら FAIL として記録し，スクショを残して次へ進む．
 * 画面を伴わないチェック（API のみ等）は page に null を渡すとスクショを省略する．
 * finish() は結果の JSON を標準出力と outDir/result.json に書き，FAIL があれば終了コード 1 にする．
 */
export function createReporter(outDir) {
  const results = [];
  let shot = 0;

  async function screenshot(page, label) {
    if (!page) return null;
    const file = `${outDir}/${String(++shot).padStart(2, '0')}-${label}.png`;
    // caret: 'initial' … 既定の caret 非表示はスタイルを注入し，hydration mismatch の誤検知を起こす
    await page.screenshot({ path: file, fullPage: true, caret: 'initial' });
    return file;
  }

  async function check(name, page, fn) {
    try {
      await fn();
      results.push({ name, status: 'PASS', screenshot: await screenshot(page, 'pass') });
    } catch (err) {
      const file = await screenshot(page, 'fail').catch(() => null);
      results.push({ name, status: 'FAIL', error: err.message.split('\n')[0], screenshot: file });
    }
  }

  async function finish(problems = []) {
    const { writeFile } = await import('node:fs/promises');
    const summary = { results, problems };
    await writeFile(`${outDir}/result.json`, JSON.stringify(summary, null, 2));
    console.log(JSON.stringify(summary, null, 2));
    if (results.some((r) => r.status === 'FAIL')) process.exitCode = 1;
  }

  return { check, screenshot, finish };
}
