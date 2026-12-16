import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';

import { AUDIT_OPERATION_HEADER } from '@/constants/audit';
import type { Database } from '@/types/database';

/**
 * API Route 用の Supabase クライアント（Cookie 対応、認証セッションあり）
 * @param operationId - 変更履歴で 1 つの操作にまとめるための ID（1 リクエストに 1 つ）。
 *   同じリクエスト内の複数の書き込みが同じ操作として表示される。
 */
export async function createApiClient(operationId?: string) {
  const cookieStore = await cookies();

  return createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        },
      },
      ...(operationId ? { global: { headers: { [AUDIT_OPERATION_HEADER]: operationId } } } : {}),
    },
  );
}
