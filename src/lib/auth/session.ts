import type { SupabaseClient } from '@supabase/supabase-js';
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';

import { ORG_ID_HEADER } from '@/constants/org';
import type { Database } from '@/types/database';

import { getLoginUser } from './login-user';
import type { UserRole, UserSession } from './roles';

// ロールの型・定数は roles.ts（クライアント安全）に集約している。
// 既存のサーバー側 import 経路を維持するためここから再エクスポートする。
export type { UserRole, UserSession };
export { WRITE_ROLES, MANAGE_ROLES, ORG_SETTINGS_ROLES } from './roles';

/**
 * ユーザーの指定 org における membership ロールを解決する。
 * 所属していない（または取得失敗）の場合は null を返す。
 * org スコープの信頼境界検証で共通に使う（session / layout）。
 */
export async function fetchMembershipRole(
  supabase: SupabaseClient<Database>,
  userId: string,
  orgId: string,
): Promise<UserRole | null> {
  const { data: membership, error } = await supabase
    .from('memberships')
    .select('role')
    .eq('user_id', userId)
    .eq('org_id', orgId)
    .single();

  if (error || !membership) {
    return null;
  }

  return membership.role as UserRole;
}

/**
 * 認証済みユーザーのセッション情報を取得する。未認証なら null を返す。
 * アクティブな org は x-org-id ヘッダで受け取り、memberships で所属を検証する。
 * ヘッダが無い / 非メンバーの場合は null（＝401 扱い）を返す。
 */
export async function getSession(
  supabase: SupabaseClient<Database>,
): Promise<UserSession | null> {
  const user = await getLoginUser(supabase);

  if (!user) {
    return null;
  }

  const headerStore = await headers();
  const orgId = headerStore.get(ORG_ID_HEADER);

  if (!orgId) {
    return null;
  }

  // アクティブ org への所属とロールを memberships で解決する（信頼境界での検証）
  const role = await fetchMembershipRole(supabase, user.id, orgId);

  if (!role) {
    return null;
  }

  return { userId: user.id, orgId, role };
}

/** 認証を必須とし、未認証��ら 401 エラーレスポンスを返す */
export async function requireAuth(
  supabase: SupabaseClient<Database>,
): Promise<UserSession | NextResponse> {
  const session = await getSession(supabase);

  if (!session) {
    return NextResponse.json({ error: '認証が必要です' }, { status: 401 });
  }

  return session;
}

/** ロールチェック。権限不足なら 403 エラーレスポンスを返す */
export function requireRole(
  session: UserSession,
  allowedRoles: UserRole[],
): NextResponse | null {
  if (!allowedRoles.includes(session.role)) {
    return NextResponse.json({ error: '権限がありません' }, { status: 403 });
  }
  return null;
}
