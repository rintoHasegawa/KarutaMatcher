import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/types/database';

/**
 * MCP サーバー用の Supabase クライアント（検証済みのアクセストークンで，ユーザー本人として DB を読み書きする）。
 *
 * service role キーは使わない。Authorization ヘッダーにトークンを付けるので，既存の RLS がそのまま効く
 * （RLS は OAuth のトークンからの書き込みを全て拒否するため，書き込みは AI 専用の DB 関数だけで行う．write-data.ts）。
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
