import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';

import type { AuditContext } from '@/lib/supabase/admin';
import { createApiClient } from '@/lib/supabase/api';
import { requireAuth, requireRole } from '@/lib/auth/session';
import type { UserRole, UserSession } from '@/lib/auth/session';
import type { Database } from '@/types/database';

export type AuthResult = {
  supabase: SupabaseClient<Database>;
  session: UserSession;
  /**
   * このリクエストの変更履歴上の操作者・操作 ID。
   * service role で書き込む場合は `createAdminClient(audit)` に渡す
   * （渡さないと操作者なし＝「システム」として記録される）。
   */
  audit: AuditContext;
};

/**
 * API Route の共通認証プロローグ。
 * - Supabase クライアントを生成し、認証を必須とする（未認証は 401）。
 * - roles を渡した場合はロールチェックも行う（権限不足は 403）。
 * - リクエストごとに操作 ID を発行し、クライアントのヘッダーに載せる
 *   （このリクエストで行う書き込みが変更履歴で 1 つの操作にまとまる）。
 * 失敗時はエラー応答（NextResponse）を返すので、呼び出し側は
 * `if (auth instanceof NextResponse) return auth;` で早期 return する。
 */
export async function authenticate(
  roles?: UserRole[],
): Promise<AuthResult | NextResponse> {
  const operationId = crypto.randomUUID();
  const supabase = await createApiClient(operationId);
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;
  if (roles) {
    const roleError = requireRole(session, roles);
    if (roleError) return roleError;
  }
  return { supabase, session, audit: { actorId: session.userId, operationId } };
}
