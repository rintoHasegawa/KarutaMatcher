import type { PostgrestError, SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/types/database';
import { createPlayerKeywordMatcher } from '@/utils/player-search';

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

/** {@link fetchOrgPlayerList} の絞り込み・並び順 */
export type OrgPlayerListOptions = {
  /** 検索語（前後の空白は除く．空なら絞り込まない） */
  search?: string;
  /** 並び順の項目（'name' | 'rank' | 'grade'．それ以外は名前順） */
  sortField?: string;
  /** 'asc' 以外は降順（区分順には効かない） */
  sortOrder?: string;
  /** 'active' | 'inactive' | それ以外（すべて） */
  activeFilter?: string;
  /** 論理削除済みの選手も含めるか */
  includeDeleted?: boolean;
};

/**
 * かるた会の選手一覧を、選手一覧 API（GET /api/players）と同じ絞り込み・並び順で取得する。
 * MCP サーバーの list_players も同じ結果になるよう、ここで共通化している。
 *
 * ローマ字・長音の表記ゆれを含む照合は SQL の ilike では表せないため，
 * 会の選手を取得してから画面側と同じ照合ロジックで絞り込む（1 つの会の選手数は多くない）。
 *
 * @returns players は区分（grade_options の label・sort_order）付きの選手。error は取得時のエラー（無ければ null）。
 */
export async function fetchOrgPlayerList(
  supabase: SupabaseClient<Database>,
  orgId: string,
  options: OrgPlayerListOptions = {},
) {
  const search = (options.search ?? '').trim();
  const sortField = options.sortField ?? 'name';
  const sortOrder = options.sortOrder ?? 'asc';
  const activeFilter = options.activeFilter ?? 'active';

  let query = supabase
    .from('players')
    .select('*, grade_options(label, sort_order)')
    .eq('org_id', orgId);

  if (!options.includeDeleted) {
    query = query.is('deleted_at', null);
  }

  if (activeFilter === 'active') {
    query = query.eq('is_active', true);
  } else if (activeFilter === 'inactive') {
    query = query.eq('is_active', false);
  }

  if (sortField !== 'grade') {
    query = query.order(parsePlayerSortColumn(sortField), { ascending: sortOrder === 'asc' });
  }

  const { data, error } = await query;

  const players = search && data ? data.filter(createPlayerKeywordMatcher(search)) : data;

  // 区分順: grade_options.sort_order でソート（設定画面と同じ順番）
  if (sortField === 'grade' && players) {
    players.sort((a, b) => {
      const aOrder = (a.grade_options as { sort_order?: number } | null)?.sort_order ?? Infinity;
      const bOrder = (b.grade_options as { sort_order?: number } | null)?.sort_order ?? Infinity;
      return aOrder - bOrder;
    });
  }

  return { players, error };
}

function parsePlayerSortColumn(sortField: string): string {
  switch (sortField) {
    case 'rank':
      return 'rank';
    case 'grade':
      return 'grade_option_id';
    default:
      return 'name_kana';
  }
}
