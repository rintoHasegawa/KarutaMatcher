import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database, Json } from '@/types/database';

type AuditAction = 'INSERT' | 'UPDATE' | 'DELETE';

/**
 * audit_logs にレコードを追加する。
 *
 * 必ず service role クライアント（`createAdminClient`）を渡すこと。
 * audit_logs にはクライアント向けの INSERT ポリシーが無い
 * （20260805010000_drop_audit_logs_client_insert_policy.sql）。
 * Undo は本テーブルの table_name / record_id / old_data を service role で
 * そのまま実行するため，中身をクライアントに書かせてはならない。
 */
export async function createAuditLog(
  supabase: SupabaseClient<Database>,
  params: {
    orgId: string;
    userId: string;
    action: AuditAction;
    tableName: string;
    recordId: string;
    oldData?: Json | null;
    newData?: Json | null;
  },
) {
  return supabase.from('audit_logs').insert({
    org_id: params.orgId,
    user_id: params.userId,
    action: params.action,
    table_name: params.tableName,
    record_id: params.recordId,
    old_data: params.oldData ?? null,
    new_data: params.newData ?? null,
  }).select('id').single();
}
