/** ソート項目 */
export const PLAYER_SORT_FIELDS = [
  { value: 'name', label: '名前順' },
  { value: 'rank', label: '級順' },
  { value: 'grade', label: '区分順' },
] as const;

export type PlayerSortField = (typeof PLAYER_SORT_FIELDS)[number]['value'];

/** ソート方向 */
export type PlayerSortOrder = 'asc' | 'desc';

/** デフォルトのソート方向 */
export const DEFAULT_SORT_ORDER: PlayerSortOrder = 'desc';

/** デフォルトのソート項目 */
export const DEFAULT_SORT_FIELD: PlayerSortField = 'name';
