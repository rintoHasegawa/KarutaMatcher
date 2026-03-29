export const PLAYER_SORT_OPTIONS = [
  { value: 'name_asc', label: '名前（昇順）' },
  { value: 'name_desc', label: '名前（降順）' },
  { value: 'rank_asc', label: '級（昇順）' },
  { value: 'rank_desc', label: '級（降順）' },
] as const;

export type PlayerSortOption = (typeof PLAYER_SORT_OPTIONS)[number]['value'];
