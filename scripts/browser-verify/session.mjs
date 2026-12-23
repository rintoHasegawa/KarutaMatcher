// ブラウザ検証ヘルパー: Google OAuth を通らずにテストユーザーのログイン済みブラウザコンテキストを作る．
// Supabase の Admin API でユーザーを作成し，magiclink の OTP を検証して得たセッションを
// @supabase/ssr と同じ形式の cookie として Playwright に注入する（本番コードは無変更）．
// 接続先は VERIFY_ENV（local / staging）で切り替わる．許可・拒否リストの判定は guard.mjs．
// 使い方（ロール・規約・シナリオ例）は検証プロファイル .claude/verify-profile.md を参照．
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import { chromium } from 'playwright';

import { VERIFY_ENV, assertAllowed, bypassHeaders, loadVerifyEnv } from './guard.mjs';

// 単体実行（ランナーを介さない `node scripts/browser-verify/smoke/xx.mjs <出力先>`）でも
// 同じ環境変数で動くよう，ここでも環境変数ファイルを読む．
loadVerifyEnv();

export { VERIFY_ENV, assertAllowed };

export const BASE_URL = process.env.VERIFY_BASE_URL ?? 'http://localhost:3000';
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;

assertAllowed(BASE_URL, 'app');
assertAllowed(SUPABASE_URL, 'supabase');

export const VIEWPORTS = {
  desktop: { width: 1280, height: 800 },
  mobile: { width: 390, height: 844 },
};
const ROLES = ['master', 'editor', 'viewer'];

/** seed.sql のテストかるた会（ローカル限定．staging には存在しない） */
const LOCAL_SEED_ORG_ID = 'c0000000-0000-0000-0000-000000000001';

/** staging 用フィクスチャのかるた会名（cleanupVerifyData の削除対象から除外される） */
export const FIXTURE_ORG_NAME = 'verify-fixture';
/** staging 用フィクスチャの選手名プレフィクス（cleanupVerifyData の削除対象から除外される） */
export const FIXTURE_PLAYER_PREFIX = 'verify-fixture-';

// フィクスチャの区分テンプレート（src/constants/grade.ts の「かるた会用」プリセットと同じ内容）．
// 本番コードは TypeScript のため直接 import できず，同じ値をここに写している．
const FIXTURE_GRADE_TEMPLATE = {
  name: FIXTURE_ORG_NAME,
  options: [
    { label: '社会人', sort_order: 1 },
    { label: '大学生', sort_order: 2 },
    { label: '高校生', sort_order: 3 },
    { label: '中学生', sort_order: 4 },
    { label: '小学生', sort_order: 5 },
  ],
};

// 級・区分をばらした 6 名（gradeIndex は FIXTURE_GRADE_TEMPLATE.options の添字）
const FIXTURE_PLAYERS = [
  { suffix: '1', nameKana: 'ふぃくすちゃ1', rank: 'A', gradeIndex: 0 },
  { suffix: '2', nameKana: 'ふぃくすちゃ2', rank: 'B', gradeIndex: 1 },
  { suffix: '3', nameKana: 'ふぃくすちゃ3', rank: 'C', gradeIndex: 2 },
  { suffix: '4', nameKana: 'ふぃくすちゃ4', rank: 'D', gradeIndex: 3 },
  { suffix: '5', nameKana: 'ふぃくすちゃ5', rank: 'E', gradeIndex: 4 },
  { suffix: '6', nameKana: 'ふぃくすちゃ6', rank: 'F', gradeIndex: null },
];

/**
 * staging の保護（アプリ側の Basic 認証）をヘッドレスから通すためのヘッダ．
 * シークレットが無い環境（ローカル）では空オブジェクトになる．
 */
export const BYPASS_HEADERS = bypassHeaders();

/** 対象環境の Supabase の service role クライアント（フィクスチャ・検証データの用意と後始末に使う．接続先はガードで確かめる） */
export function adminClient() {
  assertAllowed(SUPABASE_URL, 'supabase');
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY が設定されていません');
  }
  return createClient(SUPABASE_URL, serviceRoleKey, { auth: { persistSession: false } });
}

async function unwrap(query, label) {
  const { data, error } = await query;
  if (error) throw new Error(`${label}に失敗: ${error.message}`);
  return data;
}

/**
 * staging のフィクスチャ（かるた会 verify-fixture と選手 verify-fixture-N）を用意し，その org id を返す．
 * staging にはシードも dev_autojoin トリガーも無いため，検証側で冪等に作る．
 * かるた会の作成は運営用スクリプト scripts/create-org.mjs と同じく（id 以外は）name のみを指定する
 * （sort_order 等は DB 既定値，grade_template_id は後から紐付ける）．
 */
async function ensureFixtureOrg() {
  const admin = adminClient();

  const existing = await unwrap(
    admin.from('organizations').select('id, grade_template_id').eq('name', FIXTURE_ORG_NAME).limit(1),
    'フィクスチャのかるた会の検索',
  );
  const org =
    existing[0] ??
    (await unwrap(
      admin
        .from('organizations')
        .insert({ name: FIXTURE_ORG_NAME })
        .select('id, grade_template_id')
        .single(),
      'フィクスチャのかるた会の作成',
    ));

  const gradeOptionIds = await ensureFixtureGradeOptions(admin, org);
  await ensureFixturePlayers(admin, org.id, gradeOptionIds);
  return org.id;
}

/** フィクスチャの区分テンプレートを用意し，sort_order 順の grade_options.id 配列を返す */
async function ensureFixtureGradeOptions(admin, org) {
  let templateId = org.grade_template_id;

  if (!templateId) {
    // src/app/api/grade-templates/apply/route.ts と同じ手順（テンプレート作成 → 選択肢 → org へ紐付け）
    const template = await unwrap(
      admin
        .from('grade_templates')
        .insert({ name: FIXTURE_GRADE_TEMPLATE.name, org_id: org.id })
        .select('id')
        .single(),
      'フィクスチャの区分テンプレートの作成',
    );
    templateId = template.id;
    await unwrap(
      admin
        .from('grade_options')
        .insert(FIXTURE_GRADE_TEMPLATE.options.map((o) => ({ ...o, template_id: templateId }))),
      'フィクスチャの区分選択肢の作成',
    );
    await unwrap(
      admin.from('organizations').update({ grade_template_id: templateId }).eq('id', org.id),
      'フィクスチャへの区分テンプレートの紐付け',
    );
  }

  const options = await unwrap(
    admin.from('grade_options').select('id').eq('template_id', templateId).order('sort_order'),
    'フィクスチャの区分選択肢の取得',
  );
  return options.map((o) => o.id);
}

/** フィクスチャの選手を不足分だけ補充する */
async function ensureFixturePlayers(admin, orgId, gradeOptionIds) {
  const existing = await unwrap(
    admin.from('players').select('name').eq('org_id', orgId).like('name', `${FIXTURE_PLAYER_PREFIX}%`),
    'フィクスチャの選手の取得',
  );
  const existingNames = new Set(existing.map((p) => p.name));

  const missing = FIXTURE_PLAYERS.filter(
    (p) => !existingNames.has(`${FIXTURE_PLAYER_PREFIX}${p.suffix}`),
  ).map((p) => ({
    org_id: orgId,
    name: `${FIXTURE_PLAYER_PREFIX}${p.suffix}`,
    name_kana: p.nameKana,
    rank: p.rank,
    grade_option_id: p.gradeIndex === null ? null : (gradeOptionIds[p.gradeIndex] ?? null),
    is_guest: false,
    is_active: true,
  }));

  if (missing.length) {
    await unwrap(admin.from('players').insert(missing), 'フィクスチャの選手の作成');
  }
}

/**
 * 検証で使う「固定のかるた会」の id．
 * local はシードのテストかるた会，staging はフィクスチャ（無ければ作る）．
 * 環境で値が変わるため，モジュール読み込み時に解決する．
 */
export const TEST_ORG_ID = VERIFY_ENV === 'local' ? LOCAL_SEED_ORG_ID : await ensureFixtureOrg();

/** 検証用ユーザーを用意し（既にあればそのまま）そのメールアドレスを返す */
async function ensureVerifyUser(admin, role) {
  const email = `browser-verify-${role}@example.test`;
  // 既存なら createUser は失敗するが，後続の generateLink が通れば問題ない
  await admin.auth.admin.createUser({ email, email_confirm: true });
  return email;
}

/** 検証用ユーザーをかるた会に指定ロールで所属させる（TEST_ORG_ID では dev_autojoin が常に master にするため上書きする） */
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
 * シナリオ専用のかるた会（adminClient() で作った verify- の会）を使うときは orgId に渡す．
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

/**
 * 検証で作られたデータ（名前が verify- で始まる選手・かるた会・出欠表と，その従属行）を物理削除する．
 * ローカルでは，画面からの削除がソフトデリートで行が残り，pre-push フックの scripts/dump-seed.sh が
 * それを supabase/seed.sql に書き出してしまうため，ランナーがシナリオ実行後に必ず呼ぶ．
 * staging でも同様に呼ぶ（検証データを共有環境に残さない）．
 * フィクスチャ（verify-fixture のかるた会・verify-fixture- で始まる選手）は削除しない．
 * 削除した件数を返す．
 */
export async function cleanupVerifyData() {
  const admin = adminClient();
  // delete/update は data が null で返るため，unwrap の結果を配列に揃える
  const run = async (query) => (await unwrap(query, '検証データの削除')) ?? [];
  const ids = (rows) => rows.map((r) => r.id);

  const orgIds = ids(
    (await run(admin.from('organizations').select('id, name').like('name', 'verify-%'))).filter(
      (o) => o.name !== FIXTURE_ORG_NAME,
    ),
  );
  const playerFilter = orgIds.length
    ? `name.like.verify-%,org_id.in.(${orgIds.join(',')})`
    : 'name.like.verify-%';
  const playerIds = ids(
    (await run(admin.from('players').select('id, name').or(playerFilter))).filter(
      (p) => !p.name.startsWith(FIXTURE_PLAYER_PREFIX),
    ),
  );

  // 出欠表（smoke/06-attendance 等が作る）を，会や選手より先に消す．
  // attendance_sheets.org_id は ON DELETE CASCADE なしで organizations を参照しているため，
  // 会を消す前に消さないと外部キー違反になる．候補・回答・回答用 URL は出欠表の削除で連鎖して消える．
  // 検証の会（シード・フィクスチャ）に作った出欠表は名前（verify- で始まる）で，検証で作った会の出欠表は会で引く
  const sheetFilter = orgIds.length
    ? `title.like.verify-%,org_id.in.(${orgIds.join(',')})`
    : 'title.like.verify-%';
  const sheetIds = ids(await run(admin.from('attendance_sheets').select('id').or(sheetFilter)));
  if (sheetIds.length) {
    await run(admin.from('attendance_sheets').delete().in('id', sheetIds));
  }

  if (playerIds.length) {
    const list = `(${playerIds.join(',')})`;
    await run(admin.from('match_rests').delete().in('player_id', playerIds));
    await run(
      admin
        .from('matches')
        .delete()
        .or(`player1_id.in.${list},player2_id.in.${list},winner_id.in.${list}`),
    );
    await run(admin.from('players').delete().in('id', playerIds));
  }
  if (orgIds.length) {
    for (const table of ['match_rests', 'matches', 'audit_logs', 'invitations']) {
      await run(admin.from(table).delete().in('org_id', orgIds));
    }
    // organizations ↔ grade_templates は循環参照のため，参照を外してから消す
    await run(admin.from('organizations').update({ grade_template_id: null }).in('id', orgIds));
    const templateIds = ids(
      await run(admin.from('grade_templates').select('id').in('org_id', orgIds)),
    );
    if (templateIds.length) {
      await run(admin.from('grade_options').delete().in('template_id', templateIds));
      await run(admin.from('grade_templates').delete().in('id', templateIds));
    }
    await run(admin.from('organizations').delete().in('id', orgIds));
  }
  return { players: playerIds.length, organizations: orgIds.length, attendanceSheets: sheetIds.length };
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
