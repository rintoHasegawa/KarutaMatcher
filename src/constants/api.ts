/** 選手の絞り込み条件（`active` クエリパラメータ） */
export type PlayerActiveFilter = 'all' | 'active';

/**
 * 選手一覧 API のパスを生成する（名前の昇順でソート）
 * @param active - 絞り込み条件（デフォルト: all）
 */
export function playersApiPath(active: PlayerActiveFilter = 'all'): string {
  return `/api/players?sort_field=name&sort_order=asc&active=${active}`;
}
