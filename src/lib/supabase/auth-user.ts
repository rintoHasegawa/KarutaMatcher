import type { SupabaseClient, User } from '@supabase/supabase-js';

import type { Database } from '@/types/database';

/** listUsers の 1 ページの件数（既定の 50 件だと呼び出しが増えるため大きくする） */
const USERS_PER_PAGE = 1000;

/**
 * 認証ユーザー（auth.users）を全ページ分取得する。
 * listUsers は 1 ページずつしか返さず、1 回だけ呼ぶと残りのユーザーを取りこぼす。
 *
 * @param admin - service role のクライアント
 * @returns 途中で失敗した場合は、それまでに取得できたユーザーと error
 */
export async function listAllAuthUsers(
  admin: SupabaseClient<Database>,
): Promise<{ users: User[]; error: { message: string } | null }> {
  const users: User[] = [];
  for (let page = 1; ; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: USERS_PER_PAGE });
    if (error) return { users, error };
    users.push(...data.users);
    if (data.users.length < USERS_PER_PAGE) return { users, error: null };
  }
}

/**
 * メールアドレスで認証ユーザーを探す（大文字小文字と前後の空白は区別しない）。見つからなければ user は null。
 *
 * @param admin - service role のクライアント
 */
export async function findAuthUserByEmail(
  admin: SupabaseClient<Database>,
  email: string,
): Promise<{ user: User | null; error: { message: string } | null }> {
  const { users, error } = await listAllAuthUsers(admin);
  if (error) return { user: null, error };
  const target = email.trim().toLowerCase();
  return { user: users.find((u) => u.email?.toLowerCase() === target) ?? null, error: null };
}
