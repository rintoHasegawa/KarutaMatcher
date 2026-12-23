// ブラウザ検証ヘルパー: Google OAuth を通らずにテストユーザーのログイン済みブラウザコンテキストを作る．
// Supabase の Admin API でユーザーを作成し，magiclink の OTP を検証して得たセッションを
// @supabase/ssr と同じ形式の cookie として Playwright に注入する（本番コードは無変更）．
// 接続先は VERIFY_ENV（local / staging）で切り替わる．許可・拒否リストの判定は guard.mjs．
// 検証データは実行（ランナー 1 回分）ごとに専用のかるた会に作る．実行の用意・後始末は verify-run.mjs．
// ランナーを介さずに読み込むと（シナリオの直接実行），その場で新しい実行を始める（resolveRun）．
// 使い方（ロール・規約・シナリオ例）は検証プロファイル .claude/verify-profile.md を参照．
import { createServerClient } from '@supabase/ssr';
import { chromium } from 'playwright';

import { VERIFY_ENV, assertAllowed, bypassHeaders, loadVerifyEnv } from './guard.mjs';
import {
  adminClient,
  assertRunId,
  cleanupCommand,
  ensureRunOrg,
  leaveSeedOrg,
  newRunId,
  runOrgName,
  runUserEmail,
  unwrap,
} from './verify-run.mjs';

// 単体実行（ランナーを介さない `node scripts/browser-verify/smoke/xx.mjs <出力先>`）でも
// 同じ環境変数で動くよう，ここでも環境変数ファイルを読む．
loadVerifyEnv();

export { VERIFY_ENV, adminClient, assertAllowed };

export const BASE_URL = process.env.VERIFY_BASE_URL ?? 'http://localhost:3000';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;

assertAllowed(BASE_URL, 'app');
assertAllowed(SUPABASE_URL, 'supabase');

export const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  mobile: { width: 390, height: 844 },
};
const ROLES = ['master', 'editor', 'viewer'];

/**
 * staging の保護（アプリ側の Basic 認証）をヘッドレスから通すためのヘッダ．
 * シークレットが無い環境（ローカル）では空オブジェクトになる．
 */
export const BYPASS_HEADERS = bypassHeaders();

/**
 * この実行の ID と，実行用のかるた会の id．
 * ランナー経由なら，ランナーが用意したものを環境変数で受け取る（後始末もランナーが行う）．
 * シナリオの直接実行では，その場で新しい実行を始める．シナリオの終わりを確実には捕まえられないため後始末はせず，
 * 残るデータの消し方を表示する．VERIFY_RUN_ID だけを渡せば，直接実行を繰り返しても同じ会を使い回せる．
 */
async function resolveRun() {
  const { VERIFY_RUN_ID, VERIFY_RUN_ORG_ID } = process.env;
  if (VERIFY_RUN_ID && VERIFY_RUN_ORG_ID) {
    return { runId: assertRunId(VERIFY_RUN_ID), orgId: VERIFY_RUN_ORG_ID };
  }
  const runId = VERIFY_RUN_ID ? assertRunId(VERIFY_RUN_ID) : newRunId();
  console.error(
    `ランナーを介さない実行です．データは自動では消えません（かるた会 ${runOrgName(runId)} と検証用ユーザーが残ります）．\n` +
      `終わったら消してください: ${cleanupCommand(runId)}`,
  );
  return { runId, orgId: await ensureRunOrg(runId) };
}

const run = await resolveRun();

/** この実行の ID */
export const RUN_ID = run.runId;

/** 検証で使うかるた会の id（この実行専用．区分テンプレートと選手 6 名が入っている） */
export const TEST_ORG_ID = run.orgId;

/** シナリオが追加で作るかるた会の名前．実行 ID が入るので，ランナーの後始末で会ごと消える */
export const verifyOrgName = (label) => runOrgName(RUN_ID, label);

/** TEST_ORG_ID とは別のかるた会を（空の状態で）DB に作り，その id を返す（会は画面・API からは作れない） */
export async function createVerifyOrg(label) {
  const org = await unwrap(
    adminClient()
      .from('organizations')
      .insert({ name: verifyOrgName(label) })
      .select('id')
      .single(),
    `かるた会（${label}）の作成`,
  );
  return org.id;
}

/**
 * この実行の検証用ユーザーを用意し（既にあればそのまま）そのメールアドレスを返す．
 * 実行ごとに分けるのは，同じユーザーを共有すると，同時に走る実行どうしでログイン用のトークンを無効にし合い，
 * 相手の会が「所属するかるた会」の一覧に混ざるため
 */
async function ensureVerifyUser(admin, role) {
  const email = runUserEmail(RUN_ID, role);
  // 既存なら createUser は失敗するが，後続の generateLink が通れば問題ない
  const { data } = await admin.auth.admin.createUser({ email, email_confirm: true });
  if (data?.user) await leaveSeedOrg(admin, data.user.id);
  return email;
}

/** 検証用ユーザーをかるた会に指定ロールで所属させる */
async function ensureMembership(admin, userId, orgId, role) {
  await unwrap(admin.from('users').upsert({ id: userId }), '検証用ユーザー行の作成');
  await unwrap(
    admin
      .from('memberships')
      .upsert({ user_id: userId, org_id: orgId, role }, { onConflict: 'user_id,org_id' }),
    '検証用ユーザーのロール設定',
  );
}

async function createSessionCookies(role, orgId) {
  if (!ROLES.includes(role)) throw new Error(`role は ${ROLES.join(' / ')} のいずれか: ${role}`);

  const admin = adminClient();
  const email = await ensureVerifyUser(admin, role);
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email,
  });
  if (linkError) throw linkError;

  await ensureMembership(admin, link.user.id, orgId, role);

  const jar = new Map();
  const ssr = createServerClient(SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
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
 * かるた会（既定は TEST_ORG_ID）に指定ロールで所属するログイン済みの
 * { browser, context, page, problems } を返す．
 * problems にはコンソールエラー・ページ例外・HTTP 4xx/5xx が随時積まれる．
 * role: null で未ログインのブラウザを返す．
 * シナリオ専用のかるた会（createVerifyOrg() で作った会）を使うときは orgId に渡す．
 */
export async function launchLoggedIn({
  role = 'master',
  viewport = VIEWPORTS.desktop,
  orgId = TEST_ORG_ID,
} = {}) {
  const cookies = role ? await createSessionCookies(role, orgId) : [];
  const browser = await chromium.launch();
  // staging の保護を通すため，ページ・page.request の両方にヘッダを効かせる
  const context = await browser.newContext({
    viewport,
    locale: 'ja-JP',
    extraHTTPHeaders: BYPASS_HEADERS,
  });
  await context.setExtraHTTPHeaders(BYPASS_HEADERS);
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
    const summary = { env: VERIFY_ENV, baseUrl: BASE_URL, results, problems };
    await writeFile(`${outDir}/result.json`, JSON.stringify(summary, null, 2));
    console.log(JSON.stringify(summary, null, 2));
    if (results.some((r) => r.status === 'FAIL')) process.exitCode = 1;
  }

  return { check, screenshot, finish };
}
