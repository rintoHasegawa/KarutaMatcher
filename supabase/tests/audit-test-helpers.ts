/**
 * 変更履歴（audit_logs）の統合テスト用ヘルパー（ローカル Supabase の実 DB を叩く）。
 *
 * audit_logs_history.test.ts / audit_logs_restore.test.ts から使う。
 * ここで使う anon key / service role key はローカル固定のデモキーであり、秘密情報ではない。
 * ファイル並列実行でも衝突しないよう、かるた会・ユーザーはすべてテストごとに一意に作り、
 * cleanup で後始末する（かるた会の削除で audit_logs も CASCADE で消える）。
 */
import { execFileSync } from 'node:child_process';

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { expect } from 'vitest';

export const SUPABASE_URL = process.env.SUPABASE_TEST_URL ?? 'http://127.0.0.1:54321';
export const ANON_KEY =
  process.env.SUPABASE_TEST_ANON_KEY ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
export const SERVICE_ROLE_KEY =
  process.env.SUPABASE_TEST_SERVICE_ROLE_KEY ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU';

/** seed.sql のテストかるた会（dev seed のトリガーが新規ユーザーを自動参加させる先） */
const DEV_TEST_ORG_ID = 'c0000000-0000-0000-0000-000000000001';

const NO_SESSION = { autoRefreshToken: false, persistSession: false } as const;

/** RLS をバイパスする service role クライアント（ヘッダー無し） */
export const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: NO_SESSION });

/** service role クライアントに任意のヘッダー（x-audit-actor / x-audit-operation）を付ける */
export function serviceClient(headers: Record<string, string> = {}): SupabaseClient {
  return createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: NO_SESSION,
    global: { headers },
  });
}

/** 未ログイン（anon）クライアント */
export function anonClient(): SupabaseClient {
  return createClient(SUPABASE_URL, ANON_KEY, { auth: NO_SESSION });
}

export interface TestUser {
  id: string;
  email: string;
  token: string;
}

/** 利用者の JWT を載せたクライアント（ブラウザ／createApiClient 相当）．任意のヘッダーも付けられる */
export function userClient(user: TestUser, headers: Record<string, string> = {}): SupabaseClient {
  return createClient(SUPABASE_URL, ANON_KEY, {
    auth: NO_SESSION,
    global: { headers: { Authorization: `Bearer ${user.token}`, ...headers } },
  });
}

/** 1 回の API リクエスト（= 1 操作）を模して x-audit-operation を付けたクライアント */
export function opClient(user: TestUser, operationId: string): SupabaseClient {
  return userClient(user, { 'x-audit-operation': operationId });
}

export async function createTestUser(label: string): Promise<TestUser> {
  const email = `audit-${label}-${crypto.randomUUID()}@example.test`;
  // パスワードは付けない．パスワードのログインは Custom Access Token Hook が 403 で拒否する
  // （20261218060334_reject_password_login_hook.sql）．マジックリンクの検証でログインする
  const { data: created, error } = await admin.auth.admin.createUser({
    email,
    email_confirm: true,
  });
  expect(error).toBeNull();
  const id = created!.user!.id;
  // public.users 行を用意する（dev seed のトリガーが無い環境でも成立させる）
  await admin.from('users').upsert({ id }, { onConflict: 'id' });

  const session = await signInWithMagicLink(email);
  return { id, email, token: session.access_token };
}

/**
 * admin の generateLink で作ったリンク（マジックリンク・招待）を検証してセッションを得る（メールは送らない）．
 * 返すセッションの access_token / refresh_token をテストで使う
 */
export async function signInWithMagicLink(
  email: string,
  type: 'magiclink' | 'invite' = 'magiclink',
): Promise<{ access_token: string; refresh_token: string }> {
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type, email });
  expect(linkError).toBeNull();
  const { data, error } = await anonClient().auth.verifyOtp({
    type,
    token_hash: link!.properties!.hashed_token,
  });
  expect(error).toBeNull();
  return data!.session!;
}

export async function createOrg(label: string): Promise<string> {
  const id = crypto.randomUUID();
  const { error } = await admin
    .from('organizations')
    .insert({ id, name: `audit-${label}-${id.slice(0, 8)}` });
  expect(error).toBeNull();
  return id;
}

export async function addMember(userId: string, orgId: string, role: string): Promise<void> {
  const { error } = await admin
    .from('memberships')
    .insert({ user_id: userId, org_id: orgId, role });
  expect(error).toBeNull();
}

/** かるた会と配下のデータを消す（FK の順）．audit_logs は会の削除で CASCADE される */
export async function cleanupOrgs(orgIds: string[]): Promise<void> {
  if (orgIds.length === 0) return;
  await admin.from('match_rests').delete().in('org_id', orgIds);
  await admin.from('matches').delete().in('org_id', orgIds);
  // 団体戦（team_matches）は organizations を参照するため，会より先に消す
  await admin.from('team_matches').delete().in('org_id', orgIds);
  // 出欠表（attendance_sheets）も organizations を ON DELETE CASCADE なしで参照するため，会より先に消す
  await admin.from('attendance_sheets').delete().in('org_id', orgIds);
  await admin.from('players').delete().in('org_id', orgIds);
  await admin.from('organizations').update({ grade_template_id: null }).in('id', orgIds);
  await admin.from('grade_templates').delete().in('org_id', orgIds);
  await admin.from('invitations').delete().in('org_id', orgIds);
  await admin.from('memberships').delete().in('org_id', orgIds);
  await admin.from('organizations').delete().in('id', orgIds);
}

/**
 * テストユーザーを消す．dev seed のトリガーで共有のテストかるた会に自動参加した記録
 * （memberships の INSERT / DELETE のログ）も，人間が見る変更履歴を汚さないよう消す．
 */
export async function deleteUsers(userIds: string[]): Promise<void> {
  for (const id of userIds) {
    await admin.from('memberships').delete().eq('user_id', id);
    await admin.auth.admin.deleteUser(id);
  }
  for (const id of userIds) {
    await admin
      .from('audit_logs')
      .delete()
      .eq('org_id', DEV_TEST_ORG_ID)
      .eq('table_name', 'memberships')
      .or(`new_data->>user_id.eq.${id},old_data->>user_id.eq.${id}`);
  }
}

export interface AuditLogRow {
  id: string;
  seq: number;
  org_id: string;
  user_id: string | null;
  actor_type: 'user' | 'system';
  operation_id: string;
  action: 'INSERT' | 'UPDATE' | 'DELETE';
  table_name: string;
  record_id: string;
  old_data: Record<string, unknown> | null;
  new_data: Record<string, unknown> | null;
  restore_of: Record<string, unknown> | null;
  created_at: string;
}

/** service role で会のログを seq 昇順に読む（検証用） */
export async function logsOf(
  orgId: string,
  filter: { recordId?: string; table?: string } = {},
): Promise<AuditLogRow[]> {
  let q = admin.from('audit_logs').select('*').eq('org_id', orgId);
  if (filter.recordId) q = q.eq('record_id', filter.recordId);
  if (filter.table) q = q.eq('table_name', filter.table);
  const { data, error } = await q.order('seq', { ascending: true });
  expect(error).toBeNull();
  return (data ?? []) as AuditLogRow[];
}

export async function countLogs(orgId: string): Promise<number> {
  const { count, error } = await admin
    .from('audit_logs')
    .select('id', { count: 'exact', head: true })
    .eq('org_id', orgId);
  expect(error).toBeNull();
  return count ?? 0;
}

// ------------------------------------------------------------
// PostgREST から届かない検証（TRUNCATE・内部関数の挙動）用の psql
// ------------------------------------------------------------
// ローカルスタックの DB コンテナ（supabase_db_<project_id>）に docker exec で入る．
// docker が使えない環境ではこの検証だけスキップする．

const DB_CONTAINER = process.env.SUPABASE_TEST_DB_CONTAINER ?? 'supabase_db_KarutaMatcher';

function detectPsql(): boolean {
  try {
    execFileSync(
      'docker',
      ['exec', DB_CONTAINER, 'psql', '-U', 'postgres', '-At', '-c', 'select 1'],
      {
        stdio: 'pipe',
        timeout: 10000,
      },
    );
    return true;
  } catch {
    return false;
  }
}

export const psqlAvailable = detectPsql();

/** スーパーユーザーで SQL を実行し，結果（-At 形式）を返す．失敗すると例外（stderr を message に含む） */
export function psql(sql: string): string {
  try {
    return execFileSync(
      'docker',
      [
        'exec',
        '-i',
        DB_CONTAINER,
        'psql',
        '-U',
        'postgres',
        '-d',
        'postgres',
        '-At',
        '-v',
        'ON_ERROR_STOP=1',
      ],
      { input: sql, stdio: 'pipe', timeout: 20000 },
    )
      .toString()
      .trim();
  } catch (e) {
    const err = e as { stderr?: Buffer; message: string };
    throw new Error(err.stderr?.toString() || err.message);
  }
}
