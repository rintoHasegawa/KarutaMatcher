import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

import { createAdminClient } from '@/lib/supabase/admin';
import type { Database } from '@/types/database';

/** メンバーと，結びついた選手の名前（未設定なら null）．DB 関数 list_member_player_names の 1 行 */
type MemberPlayerName = { user_id: string; player_name: string | null };

/**
 * 利用者 ID ごとの名前を決める。結びついた選手の名前とし，無ければメールアドレスの @ より前にする
 * （メールアドレス全体と Google の氏名は，他のメンバーに見せない）。
 * アカウントが無い（退会済み）利用者は含めない。
 */
async function buildNames(
  members: MemberPlayerName[],
  userIds: string[],
): Promise<Record<string, string>> {
  const playerNames = new Map(members.map((m) => [m.user_id, m.player_name]));

  const names: Record<string, string> = {};
  for (const id of userIds) {
    const playerName = playerNames.get(id);
    if (playerName) names[id] = playerName;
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

/**
 * 指定した利用者の，同じかるた会のメンバーに見せる名前を引く（変更履歴の操作者）。
 *
 * この会で結びついた選手の名前とし，未設定（会から外れた人を含む）ならメールアドレスの @ より前にする。
 * アカウントが無い（退会済み）利用者は含めない。
 *
 * @param supabase - 利用者の JWT のクライアント（memberships はほかの人の分を master 以上しか読めないため，
 *   メンバーなら誰でも名前だけを引ける DB 関数を使う）
 */
export async function resolveMemberNames(
  supabase: SupabaseClient<Database>,
  orgId: string,
  userIds: string[],
): Promise<Record<string, string>> {
  if (userIds.length === 0) return {};

  const { data, error } = await supabase.rpc('list_member_player_names', { p_org_id: orgId });
  // 選手名が引けなくても履歴の表示は続ける（未設定と同じ名前で出す）
  if (error) console.error('Failed to fetch linked players:', error);

  return buildNames(data ?? [], userIds);
}

/**
 * かるた会の今のメンバー全員の名前を引く（在席表示）。名前の決め方は {@link resolveMemberNames} と同じ。
 *
 * @returns names は { [利用者 ID]: 名前 }（メンバーを読めなかったときは null）。error は取得時のエラー（無ければ null）。
 */
export async function fetchMemberNames(
  supabase: SupabaseClient<Database>,
  orgId: string,
): Promise<{ names: Record<string, string> | null; error: PostgrestError | null }> {
  const { data, error } = await supabase.rpc('list_member_player_names', { p_org_id: orgId });
  if (error) return { names: null, error };

  return { names: await buildNames(data, data.map((m) => m.user_id)), error: null };
}
