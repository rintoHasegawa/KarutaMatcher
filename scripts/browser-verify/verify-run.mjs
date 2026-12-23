// ブラウザ検証の「実行」（ランナー 1 回分）と，その実行が作るデータの用意・後始末．
// ローカル DB は全ワークツリーで，staging は全員で共有するため，実行ごとに一意な識別子（実行 ID）を付け，
// 後始末ではその実行のものだけを消す（Issue #333・#334）．実行 ID は次の 2 箇所に入れる．
//   - かるた会の名前: verify-run-<実行 ID>（実行用の会），verify-run-<実行 ID>-<ラベル>（シナリオが追加で作る会）
//   - 検証用ユーザーのメールアドレス: browser-verify-<ロール>@run-<実行 ID>.example.test
// 選手・対戦・出欠表・下書き等は名前では見分けず，実行の会に属することで見分ける（選手名は 8 文字以内で ID が入らない）．
// 会の名前を verify- で始めるのは，後始末漏れがあっても scripts/dump-seed.sh が seed.sql に書き出さないようにするため．
//
// 読み込むだけでは接続しない．環境変数ファイルを読み込んだ後に呼ぶこと．
import { randomBytes } from 'node:crypto';
import process from 'node:process';

import { createClient } from '@supabase/supabase-js';

import { VERIFY_ENV, assertAllowed } from './guard.mjs';

/** 検証データの会の名前の接頭辞（dump-seed.sh の除外条件と同じ） */
const VERIFY_PREFIX = 'verify-';
/** 実行の会の名前の接頭辞．続けて実行 ID が入る */
const RUN_ORG_PREFIX = `${VERIFY_PREFIX}run-`;
/** 以前の方式で使っていた staging の固定の会．今は使わないが，誰の実行のものでもないので消さない */
const FIXTURE_ORG_NAME = 'verify-fixture';
/** seed.sql のテストかるた会（ローカルでは dev_autojoin トリガーが新しいユーザーを全員所属させる） */
const LOCAL_SEED_ORG_ID = 'c0000000-0000-0000-0000-000000000001';

/** 実行 ID の形: 開始日時（UTC．YYMMDDHHmmss）-乱数．長さが固定なので，ある ID が別の ID の前方に一致することはない */
const RUN_ID = '\\d{12}-[0-9a-f]{6}';
const RUN_ID_PATTERN = new RegExp(`^${RUN_ID}$`);
const RUN_ORG_PATTERN = new RegExp(`^${RUN_ORG_PREFIX}(${RUN_ID})(?:-|$)`);
const RUN_EMAIL_PATTERN = new RegExp(`^browser-verify-[^@]+@run-(${RUN_ID})\\.example\\.test$`);

const CLEANUP_ATTEMPTS = 3;
const USERS_PER_PAGE = 1000;

// 実行用の会の区分テンプレート（src/constants/grade.ts の「かるた会用」プリセットと同じ内容）．
// 本番コードは TypeScript のため直接 import できず，同じ値をここに写している．
const GRADE_OPTIONS = [
  { label: '社会人', sort_order: 1 },
  { label: '大学生', sort_order: 2 },
  { label: '高校生', sort_order: 3 },
  { label: '中学生', sort_order: 4 },
  { label: '小学生', sort_order: 5 },
];

// 級・区分をばらした 6 名（gradeIndex は GRADE_OPTIONS の添字）．
// シナリオが作る選手（verify-1・verify-a 等）と部分一致しないよう，かなにしている
const PLAYERS = [
  { name: 'verify-あ', nameKana: 'べりふぁいあ', rank: 'A', gradeIndex: 0 },
  { name: 'verify-い', nameKana: 'べりふぁいい', rank: 'B', gradeIndex: 1 },
  { name: 'verify-う', nameKana: 'べりふぁいう', rank: 'C', gradeIndex: 2 },
  { name: 'verify-え', nameKana: 'べりふぁいえ', rank: 'D', gradeIndex: 3 },
  { name: 'verify-お', nameKana: 'べりふぁいお', rank: 'E', gradeIndex: 4 },
  { name: 'verify-か', nameKana: 'べりふぁいか', rank: 'F', gradeIndex: null },
];

/** 対象環境の Supabase の service role クライアント（検証データの用意と後始末に使う．接続先はガードで確かめる） */
export function adminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  assertAllowed(url, 'supabase');
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceRoleKey) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY が設定されていません');
  }
  return createClient(url, serviceRoleKey, { auth: { persistSession: false } });
}

export async function unwrap(query, label) {
  const { data, error } = await query;
  if (error) throw new Error(`${label}に失敗: ${error.message}`);
  return data;
}

// ── 実行 ID ──

export function newRunId(now = new Date()) {
  const startedAt = now.toISOString().replace(/\D/g, '').slice(2, 14);
  return `${startedAt}-${randomBytes(3).toString('hex')}`;
}

export const isRunId = (value) => RUN_ID_PATTERN.test(value ?? '');

/** 実行 ID の形でなければ例外にする（空や一部だけの値で，他の実行のデータまで対象にしないため） */
export function assertRunId(runId) {
  if (!isRunId(runId)) throw new Error(`実行 ID の形が不正です: ${runId}`);
  return runId;
}

/** 実行 ID に入っている開始日時 */
export function runStartedAt(runId) {
  const [yy, mo, dd, hh, mi, ss] = assertRunId(runId).slice(0, 12).match(/\d{2}/g).map(Number);
  return new Date(Date.UTC(2000 + yy, mo - 1, dd, hh, mi, ss));
}

/** 実行の会の名前．label を渡すと，シナリオが追加で作る会の名前になる */
export function runOrgName(runId, label) {
  const base = `${RUN_ORG_PREFIX}${assertRunId(runId)}`;
  return label ? `${base}-${label}` : base;
}

/** 検証用ユーザーのメールアドレス．画面に出る名前（@ より前）は実行によらず同じになる */
export const runUserEmail = (runId, role) =>
  `browser-verify-${role}@run-${assertRunId(runId)}.example.test`;

/** 会の名前から実行 ID を取り出す（実行の会でなければ null） */
export const runIdOfOrgName = (name) => RUN_ORG_PATTERN.exec(name)?.[1] ?? null;

/** メールアドレスから実行 ID を取り出す（実行のユーザーでなければ null） */
export const runIdOfEmail = (email) => RUN_EMAIL_PATTERN.exec(email ?? '')?.[1] ?? null;

/** 残ったデータを消すコマンド（案内に使う） */
export const cleanupCommand = (runId) =>
  `${VERIFY_ENV === 'local' ? '' : `VERIFY_ENV=${VERIFY_ENV} `}node scripts/browser-verify/cleanup.mjs ${runId}`;

// ── 用意 ──

/**
 * 実行用のかるた会（区分テンプレートと選手 6 名つき）を用意し，その id を返す．既にあれば不足分だけ補う．
 * かるた会の作成は運営用スクリプト scripts/create-org.mjs と同じく（id 以外は）name のみを指定する
 * （sort_order 等は DB 既定値，grade_template_id は後から紐付ける）．
 */
export async function ensureRunOrg(runId) {
  const admin = adminClient();
  const name = runOrgName(runId);

  const existing = await unwrap(
    admin.from('organizations').select('id, name, grade_template_id').eq('name', name).limit(1),
    '実行用のかるた会の検索',
  );
  const org =
    existing[0] ??
    (await unwrap(
      admin.from('organizations').insert({ name }).select('id, name, grade_template_id').single(),
      '実行用のかるた会の作成',
    ));

  const gradeOptionIds = await ensureGradeOptions(admin, org);
  await ensurePlayers(admin, org.id, gradeOptionIds);
  return org.id;
}

/** 区分テンプレートを用意し，sort_order 順の grade_options.id 配列を返す */
async function ensureGradeOptions(admin, org) {
  let templateId = org.grade_template_id;

  if (!templateId) {
    // src/app/api/grade-templates/apply/route.ts と同じ手順（テンプレート作成 → 選択肢 → org へ紐付け）
    const template = await unwrap(
      admin
        .from('grade_templates')
        .insert({ name: org.name, org_id: org.id })
        .select('id')
        .single(),
      '実行用の区分テンプレートの作成',
    );
    templateId = template.id;
    await unwrap(
      admin
        .from('grade_options')
        .insert(GRADE_OPTIONS.map((o) => ({ ...o, template_id: templateId }))),
      '実行用の区分選択肢の作成',
    );
    await unwrap(
      admin.from('organizations').update({ grade_template_id: templateId }).eq('id', org.id),
      '実行用のかるた会への区分テンプレートの紐付け',
    );
  }

  const options = await unwrap(
    admin.from('grade_options').select('id').eq('template_id', templateId).order('sort_order'),
    '実行用の区分選択肢の取得',
  );
  return options.map((o) => o.id);
}

/** 選手を不足分だけ補充する */
async function ensurePlayers(admin, orgId, gradeOptionIds) {
  const existing = await unwrap(
    admin.from('players').select('name').eq('org_id', orgId),
    '実行用の選手の取得',
  );
  const existingNames = new Set(existing.map((p) => p.name));

  const missing = PLAYERS.filter((p) => !existingNames.has(p.name)).map((p) => ({
    org_id: orgId,
    name: p.name,
    name_kana: p.nameKana,
    rank: p.rank,
    grade_option_id: p.gradeIndex === null ? null : (gradeOptionIds[p.gradeIndex] ?? null),
    is_guest: false,
    is_active: true,
  }));

  if (missing.length) {
    await unwrap(admin.from('players').insert(missing), '実行用の選手の作成');
  }
}

/**
 * 検証用ユーザーの所属と，その変更履歴を消す．
 * 変更履歴も消すのは，実行のたびにテストかるた会の履歴へ検証用ユーザーの出入りが積もらないようにするため．
 * @param orgId - 渡すとその会の所属だけを消す（省略するとすべての所属）
 */
async function removeMemberships(admin, userIds, orgId) {
  let query = admin.from('memberships').delete().in('user_id', userIds);
  if (orgId) query = query.eq('org_id', orgId);
  const removed = await unwrap(query.select('id'), '検証用ユーザーの所属の削除');
  if (!removed.length) return;
  await unwrap(
    admin
      .from('audit_logs')
      .delete()
      .eq('table_name', 'memberships')
      .in('record_id', removed.map((m) => m.id)),
    '検証用ユーザーの所属の変更履歴の削除',
  );
}

/** 作ったばかりの検証用ユーザーを，dev_autojoin トリガーが所属させたテストかるた会から外す（staging には無い） */
export const leaveSeedOrg = (admin, userId) => removeMemberships(admin, [userId], LOCAL_SEED_ORG_ID);

// ── 後始末 ──

/** 会を従属データごと消し，消した件数を removed に足す．会は呼び出し側で絞り込む */
async function deleteOrgs(admin, orgIds, removed) {
  if (!orgIds.length) return;
  // 会を CASCADE なしで参照している表を，参照の順（参照している側が先）に消す．
  // 下書き・所属・変更履歴・出欠表の候補と回答・区分の選択肢は CASCADE で消える
  const deleteFrom = async (table) =>
    (await unwrap(admin.from(table).delete().in('org_id', orgIds).select('id'), `${table} の削除`))
      .length;

  removed.attendanceSheets += await deleteFrom('attendance_sheets');
  for (const table of ['match_rests', 'matches', 'team_matches']) await deleteFrom(table);
  removed.players += await deleteFrom('players');
  await deleteFrom('invitations');
  // organizations ↔ grade_templates は循環参照のため，参照を外してから消す
  await unwrap(
    admin.from('organizations').update({ grade_template_id: null }).in('id', orgIds),
    '区分テンプレートの紐付けの解除',
  );
  await deleteFrom('grade_templates');
  removed.organizations += (
    await unwrap(
      admin.from('organizations').delete().in('id', orgIds).select('id'),
      'organizations の削除',
    )
  ).length;
}

/** 検証用ユーザー（実行 ID つき）の一覧．Admin API はメールアドレスで絞れないため，全件から選ぶ */
async function listRunUsers(admin) {
  const found = [];
  for (let page = 1; ; page++) {
    const { users } = await unwrap(
      admin.auth.admin.listUsers({ page, perPage: USERS_PER_PAGE }),
      'ユーザーの一覧の取得',
    );
    for (const { id, email } of users) {
      const runId = runIdOfEmail(email);
      if (runId) found.push({ id, email, runId });
    }
    if (users.length < USERS_PER_PAGE) return found;
  }
}

const emptyCounts = () => ({ organizations: 0, players: 0, attendanceSheets: 0, users: 0 });

/**
 * 実行 runId のデータ（会と従属データ・検証用ユーザー）だけを物理削除し，消した件数を返す．
 * 中断の直後はアプリが処理中の書き込みと重なって外部キー違反になりうるため，失敗したら少し待ってやり直す．
 */
export async function cleanupRun(runId) {
  assertRunId(runId);
  const admin = adminClient();
  const removed = emptyCounts();
  for (let attempt = 1; ; attempt++) {
    try {
      const candidates = await unwrap(
        admin.from('organizations').select('id, name').like('name', `${runOrgName(runId)}%`),
        '実行のかるた会の検索',
      );
      const orgIds = candidates.filter((o) => runIdOfOrgName(o.name) === runId).map((o) => o.id);
      await deleteOrgs(admin, orgIds, removed);

      // ユーザーは会の行（updated_by・invited_by）から参照されるため，会の後に消す
      const users = (await listRunUsers(admin)).filter((u) => u.runId === runId);
      if (users.length) await removeMemberships(admin, users.map((u) => u.id));
      for (const user of users) {
        await unwrap(admin.auth.admin.deleteUser(user.id), `検証用ユーザー ${user.email} の削除`);
        removed.users += 1;
      }
      return removed;
    } catch (err) {
      if (attempt >= CLEANUP_ATTEMPTS) throw err;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

/**
 * 実行 ID を持たない verify- の会（adminClient() で直接作ったもの等）を 1 つ，従属データごと消す．
 * verify- で始まらない会・固定の会・実行の会は拒否する．
 */
export async function cleanupOrg(orgId) {
  const admin = adminClient();
  const [org] = await unwrap(
    admin.from('organizations').select('id, name').eq('id', orgId),
    'かるた会の検索',
  );
  if (!org) throw new Error(`かるた会が見つかりません: ${orgId}`);
  if (!org.name.startsWith(VERIFY_PREFIX) || org.name === FIXTURE_ORG_NAME) {
    throw new Error(`検証データではないため削除できません: ${org.name}（${orgId}）`);
  }
  const runId = runIdOfOrgName(org.name);
  if (runId) throw new Error(`実行の会です．実行 ID で指定してください: ${runId}`);

  const removed = emptyCounts();
  await deleteOrgs(admin, [org.id], removed);
  return removed;
}

/**
 * 残っている検証データの一覧．消すことはしない．
 * @returns runs（実行ごとの会の名前とユーザー数．古い順）・otherOrgs（実行 ID を持たない verify- の会．固定の会は除く）
 */
export async function listLeftovers() {
  const admin = adminClient();
  const orgs = await unwrap(
    admin
      .from('organizations')
      .select('id, name')
      .like('name', `${VERIFY_PREFIX}%`)
      .order('name'),
    '検証データのかるた会の検索',
  );
  const runs = new Map();
  const runOf = (runId) => {
    if (!runs.has(runId)) runs.set(runId, { runId, orgNames: [], users: 0 });
    return runs.get(runId);
  };
  const otherOrgs = [];
  for (const org of orgs) {
    const runId = runIdOfOrgName(org.name);
    if (runId) runOf(runId).orgNames.push(org.name);
    else if (org.name !== FIXTURE_ORG_NAME) otherOrgs.push(org);
  }
  for (const { runId } of await listRunUsers(admin)) runOf(runId).users += 1;
  return {
    runs: [...runs.values()].sort((a, b) => a.runId.localeCompare(b.runId)),
    otherOrgs,
  };
}

/** 削除した件数の表示 */
export const formatCounts = ({ organizations, players, attendanceSheets, users }) =>
  `かるた会 ${organizations} 件・選手 ${players} 件・出欠表 ${attendanceSheets} 件・検証用ユーザー ${users} 件`;
