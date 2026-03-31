/** 対戦決定アルゴリズムのデフォルト重み */
export const DEFAULT_WEIGHTS = {
  /** 連続対戦違反（最優先） */
  W1: 1000,
  /** 級差 */
  W2: 10,
  /** 対戦経験スコア */
  W3: 5,
  /** 級差偏りスコア */
  W4: 3,
} as const;

/** 級を数値に変換するマッピング（A=0 が最上位） */
export const RANK_VALUES: Record<string, number> = {
  A: 0,
  B: 1,
  C: 2,
  D: 3,
  E: 4,
  F: 5,
} as const;

/** 連続対戦違反の判定対象とする直近試合数 */
export const CONSECUTIVE_MATCH_LOOKBACK = 2;

/** 連続対戦違反時に付与する注釈 */
export const CONSECUTIVE_MATCH_NOTE = '連続対戦（止むを得ず）';

/** デフォルトの探索時間上限（ミリ秒） */
export const DEFAULT_SEARCH_TIME_LIMIT_MS = 3000;

/** 探索時間の選択肢（ミリ秒） */
export const SEARCH_TIME_OPTIONS = [
  { value: 1000, label: '1秒' },
  { value: 3000, label: '3秒' },
  { value: 5000, label: '5秒' },
  { value: 10000, label: '10秒' },
] as const;

/** 参照期間の種類 */
export const REFERENCE_PERIOD_TYPES = {
  ALL: 'all',
  RECENT_DAYS: 'recent_days',
  RECENT_MATCHES: 'recent_matches',
} as const;

export type ReferencePeriodType =
  (typeof REFERENCE_PERIOD_TYPES)[keyof typeof REFERENCE_PERIOD_TYPES];

/** 参照期間のデフォルト値 */
export const DEFAULT_RECENT_DAYS = 30;
export const DEFAULT_RECENT_MATCHES = 10;

/** 対戦決定画面の並べ替え項目 */
export const PARTICIPANT_SORT_FIELDS = [
  { value: 'name', label: '名前順' },
  { value: 'rank', label: '級順' },
  { value: 'grade', label: '区分順' },
] as const;

export type ParticipantSortField = (typeof PARTICIPANT_SORT_FIELDS)[number]['value'];
