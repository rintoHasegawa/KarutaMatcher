export const PLAYER_SORT_OPTIONS = [
  { value: 'name_asc', label: '名前順' },
  { value: 'rank_asc', label: '級順' },
] as const;

export type PlayerSortOption = (typeof PLAYER_SORT_OPTIONS)[number]['value'];
