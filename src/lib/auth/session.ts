import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';

import type { Database } from '@/types/database';

export type UserRole = 'admin' | 'master' | 'editor' | 'viewer';

export type UserSession = {
  userId: string;
  orgId: string;
  role: UserRole;
};

/** 認証済みユーザーのセッション情報を取得する。未認証なら null を返す */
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

  const { data: userData, error: userError } = await supabase
    .from('users')
    .select('org_id, role')
    .eq('id', user.id)
    .single();

  if (userError || !userData) {
    return null;
  }

  return {
    userId: user.id,
    orgId: userData.org_id,
    role: userData.role as UserRole,
  };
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
