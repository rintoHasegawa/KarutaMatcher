import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/types/database';

/**
 * 指定した選手 ID 群について、選手 ID → 級（rank）のマップを取得する。
 *
 * 対戦保存・更新時に、ペイロードに級が含まれない選手の級をサーバー側で
 * 補完するために使う。ID が空、または取得結果が無い場合は空マップを返す。
 * RLS は所属するどのかるた会の選手も読めるため、orgId のかるた会の選手に絞る
 * （別の会の選手 ID はマップに含めない）。
 */
export async function fetchPlayerRankMap(
  supabase: SupabaseClient<Database>,
  orgId: string,
  playerIds: string[],
): Promise<Record<string, string>> {
  if (playerIds.length === 0) return {};

  const { data } = await supabase
    .from('players')
    .select('id, rank')
    .eq('org_id', orgId)
    .in('id', playerIds);

  return data ? Object.fromEntries(data.map((p) => [p.id, p.rank])) : {};
}

/** {@link fetchOrgPlayerRefs} が返す選手 1 人分の情報 */
export type OrgPlayerRef = { rank: string; deleted: boolean };

/**
 * 入力で受け取った選手 ID 群のうち、orgId のかるた会の選手を 1 回の問い合わせで取得する。
 *
 * 対戦・休みの登録や更新で、参照する選手 ID が対象かるた会のものかを確かめる
 * （RLS は所属するどの会の選手も通すため）のに使う。あわせて級も返すので、
 * 級の補完にもそのまま使える。別の会の選手・存在しない ID はマップに含めない。
 * 削除済みの選手は含め、deleted で区別する（新規登録では弾き、既存の対戦の編集では
 * 許すなど、呼び出し側ごとに扱いが異なるため）。
 *
 * @returns players は選手 ID → 情報のマップ。error は取得時のエラー（無ければ null）。
 */
export async function fetchOrgPlayerRefs(
  supabase: SupabaseClient<Database>,
  orgId: string,
  playerIds: string[],
): Promise<{ players: Map<string, OrgPlayerRef>; error: PostgrestError | null }> {
  if (playerIds.length === 0) return { players: new Map(), error: null };

  const { data, error } = await supabase
    .from('players')
    .select('id, rank, deleted_at')
    .eq('org_id', orgId)
    .in('id', [...new Set(playerIds)]);

  const players = new Map<string, OrgPlayerRef>(
    (data ?? []).map((p) => [p.id, { rank: p.rank, deleted: p.deleted_at !== null }]),
  );
  return { players, error };
}
