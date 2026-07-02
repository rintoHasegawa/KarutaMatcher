import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/types/database';

/**
 * 指定した選手 ID 群について、選手 ID → 級（rank）のマップを取得する。
 *
 * 対戦保存・更新時に、ペイロードに級が含まれない選手の級をサーバー側で
 * 補完するために使う。ID が空、または取得結果が無い場合は空マップを返す。
 */
export async function fetchPlayerRankMap(
  supabase: SupabaseClient<Database>,
  playerIds: string[],
): Promise<Record<string, string>> {
  if (playerIds.length === 0) return {};

  const { data } = await supabase.from('players').select('id, rank').in('id', playerIds);

  return data ? Object.fromEntries(data.map((p) => [p.id, p.rank])) : {};
}
