import type { SupabaseClient } from '@supabase/supabase-js';

import { createAdminClient } from '@/lib/supabase/admin';
import type { Database } from '@/types/database';

/**
 * 同じかるた会のメンバーに見せるユーザーの名前を引く（在席表示・変更履歴の操作者で共通）。
 *
 * この会で結びついた選手の名前とし，未設定（会から外れた人を含む）ならメールアドレスの @ より前にする
 * （メールアドレス全体と Google の氏名は，他のメンバーに見せない）。
 * アカウントが無い（退会済み）利用者は含めない。
 *
 * @param supabase - 利用者の JWT のクライアント（memberships・players はその会のメンバーだけが読める）
 */
export async function resolveMemberNames(
  supabase: SupabaseClient<Database>,
  orgId: string,
  userIds: string[],
): Promise<Record<string, string>> {
  if (userIds.length === 0) return {};

  const { data, error } = await supabase
    .from('memberships')
    .select('user_id, players(name)')
    .eq('org_id', orgId)
    .in('user_id', userIds);
  // 選手名が引けなくても履歴・在席の表示は続ける（未設定と同じ名前で出す）
  if (error) console.error('Failed to fetch linked players:', error);

  const names: Record<string, string> = {};
  for (const m of data ?? []) {
    if (m.players) names[m.user_id] = m.players.name;
  }

  const unlinked = userIds.filter((id) => !(id in names));
  if (unlinked.length === 0) return names;

  // メールアドレスは auth にしか無く，service role でしか読めない
  const admin = createAdminClient();
  await Promise.all(
    unlinked.map(async (id) => {
      const { data: found, error: userError } = await admin.auth.admin.getUserById(id);
      if (userError || !found?.user) return;
      const localPart = (found.user.email ?? '').split('@')[0];
      if (localPart) names[id] = localPart;
    }),
  );
  return names;
}
