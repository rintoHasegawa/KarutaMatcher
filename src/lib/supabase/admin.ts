import { createClient } from '@supabase/supabase-js';

import { AUDIT_ACTOR_HEADER, AUDIT_OPERATION_HEADER } from '@/constants/audit';
import type { Database } from '@/types/database';

/** service role で書き込むときに変更履歴へ残す操作者と操作 ID */
export type AuditContext = {
  /** 操作した利用者（auth.users の ID） */
  actorId: string;
  /** 1 回の API リクエストを表す操作 ID（authenticate が発行する） */
  operationId: string;
};

/**
 * サービスロール用 Supabase クライアント（RLS バイパス、サーバーサイド専用）
 *
 * service role の JWT には利用者が載らないため、書き込みに使うときは audit を渡して
 * 変更履歴の操作者・操作 ID をヘッダーで DB に伝える（DB 側は service role のときだけ信用する）。
 * 渡さない場合、書き込みは操作者なし（「システム」）として記録される。
 */
export function createAdminClient(audit?: AuditContext) {
  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    audit
      ? {
          global: {
            headers: {
              [AUDIT_ACTOR_HEADER]: audit.actorId,
              [AUDIT_OPERATION_HEADER]: audit.operationId,
            },
          },
        }
      : undefined,
  );
}
