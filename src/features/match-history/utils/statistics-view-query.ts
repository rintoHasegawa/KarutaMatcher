import { mergeSearch, type FilterQuery } from './filter-query';

/** 統計の表示の切り替えの項目（表示順） */
export const STATISTICS_VIEW_MODES = [
  { value: 'players', label: '成績' },
  { value: 'cross', label: '対戦表' },
] as const;

/** 統計の表示（players: 選手ごとの成績，cross: 対戦表） */
export type StatisticsViewMode = (typeof STATISTICS_VIEW_MODES)[number]['value'];

/** 何も指定しないときの表示 */
export const DEFAULT_STATISTICS_VIEW_MODE: StatisticsViewMode = 'players';

const VIEW_QUERY_KEY = 'view';

/** 統計の表示と URL の対応（既定の「成績」は URL に書かない） */
export const STATISTICS_VIEW_QUERY: FilterQuery<StatisticsViewMode> = {
  normalize: (viewMode) => viewMode,
  parse: (params) => {
    const value = params.get(VIEW_QUERY_KEY);
    return STATISTICS_VIEW_MODES.find((mode) => mode.value === value)?.value ?? DEFAULT_STATISTICS_VIEW_MODE;
  },
  toSearch: (viewMode, search = '') =>
    mergeSearch(search, { [VIEW_QUERY_KEY]: viewMode === DEFAULT_STATISTICS_VIEW_MODE ? '' : viewMode }),
  isSame: (a, b) => a === b,
};
