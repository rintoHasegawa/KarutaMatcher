/** 共通のソート項目（選手一覧・対戦決定・統計で使用） */
export const SORT_FIELDS = [
  { value: 'name', label: '名前順' },
  { value: 'rank', label: '級順' },
  { value: 'grade', label: '区分順' },
] as const;

export type SortField = (typeof SORT_FIELDS)[number]['value'];

/** デフォルトのソート項目の並び順 */
export const DEFAULT_SORT_ORDER: SortField[] = ['name', 'rank', 'grade'];
