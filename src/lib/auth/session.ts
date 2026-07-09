import type { SupabaseClient } from '@supabase/supabase-js';
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';

import { ORG_ID_HEADER } from '@/constants/org';
import type { Database } from '@/types/database';

export type UserRole = 'admin' | 'master' | 'editor' | 'viewer';

export type UserSession = {
  userId: string;
  orgId: string;
  role: UserRole;
};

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
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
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

/** WRITE 操作が可能なロール */
export const WRITE_ROLES: UserRole[] = ['admin', 'master', 'editor'];

/** メンバー管理（権限変更・招待・削除）が可能なロール */
export const MANAGE_ROLES: UserRole[] = ['admin', 'master'];
