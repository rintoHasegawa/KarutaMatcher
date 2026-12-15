/** 選手の絞り込み条件（`active` クエリパラメータ） */
export type PlayerActiveFilter = 'all' | 'active';

/** 選手一覧 API のパス生成オプション */
type PlayersApiPathOptions = {
  /**
   * 論理削除済みの選手も含める場合は true（`include_deleted=1` を付ける）
   * 過去の対戦の選手名を解決する画面（対戦履歴の一覧・編集）だけで使い，候補一覧には使わない
   */
  includeDeleted?: boolean;
};

/**
 * 選手一覧 API のパスを生成する（名前の昇順でソート）
 * @param active - 絞り込み条件（デフォルト: all）
 * @param options - 削除済みの選手を含めるか等
 */
export function playersApiPath(
  active: PlayerActiveFilter = 'all',
  { includeDeleted = false }: PlayersApiPathOptions = {},
): string {
  const path = `/api/players?sort_field=name&sort_order=asc&active=${active}`;
  return includeDeleted ? `${path}&include_deleted=1` : path;
}
