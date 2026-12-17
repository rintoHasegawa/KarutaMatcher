import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/types/database';

/**
 * MCP サーバー用の Supabase クライアント（検証済みのアクセストークンで，ユーザー本人として DB を読む）。
 *
 * service role キーは使わない。Authorization ヘッダーにトークンを付けるので，既存の RLS がそのまま効く。
 * Cookie もセッションの保存・更新も使わない（リクエストごとに作り捨てる）。
 * @param accessToken - verifyMcpAccessToken で検証済みのアクセストークン
 */
export function createMcpSupabaseClient(accessToken: string): SupabaseClient<Database> {
  return createClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    },
  );
}
