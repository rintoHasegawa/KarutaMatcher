import { createBrowserClient } from '@supabase/ssr';

import type { Database } from '@/types/database';

/** ブラウザ用 Supabase クライアントを生成する */
export function createClient() {
  return createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );
}
