/** 対戦決定アルゴリズムのデフォルト重み */
export const DEFAULT_WEIGHTS = {
  /** 連続対戦違反（最優先） */
  W1: 1000,
  /** 対戦経験スコア（同じ相手との重複回避） */
  W2: 5,
  /** 級差偏りスコア（長期バランス） */
  W3: 10,
  /** 対戦希望スペクトルスコア */
  W4: 15,
} as const;

/** 指導ペア（coached + coach）の結合/不一致ペナルティ */
export const COACH_BINDING_PENALTY = 800;

/** 対戦希望のラベル */
export const MATCH_PREFERENCE_LABELS = {
  coached: '指導される',
  stronger: '強い相手',
  even: '同じくらい',
  weaker: '弱い相手',
  coach: '指導する',
  rest: '休み',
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

/** 対戦を組める最小の参加者数 */
export const MIN_PARTICIPANTS = 2;

/** 連続対戦違反の判定対象とする直近試合数 */
export const CONSECUTIVE_MATCH_LOOKBACK = 2;

/** W2・W3 で参照する直近試合数 */
export const BIAS_LOOKBACK = 10;

/** W2（対戦経験）の日数減衰: この日数で重みがゼロになる */
export const DAY_DECAY_DAYS = 30;

/** 連続対戦違反時に付与する注釈 */
export const CONSECUTIVE_MATCH_NOTE = '連続対戦（止むを得ず）';

/** 枚数差の上限値 */
export const MAX_CARD_DIFF = 50;

/** デフォルトの探索時間上限（ミリ秒） */
export const DEFAULT_SEARCH_TIME_LIMIT_MS = 3000;

/** 探索時間の選択肢（ミリ秒） */
export const SEARCH_TIME_OPTIONS = [
  { value: 1000, label: '1秒' },
  { value: 3000, label: '3秒' },
  { value: 5000, label: '5秒' },
  { value: 10000, label: '10秒' },
] as const;

/** 全部の組み合わせを調べる最大の人数（14 人で約 13.5 万通り，16 人で約 200 万通り） */
export const EXHAUSTIVE_SEARCH_MAX_PLAYERS = 14;

/** 局所探索で，一度に混ぜる組の数 */
export const LOCAL_SEARCH_SHUFFLE_PAIRS = 3;

/** 局所探索で，良くならないまま混ぜ直す回数の上限（1 組あたり） */
export const LOCAL_SEARCH_STALL_PER_PAIR = 100;

/** 局所探索で，新しい案から始めても良くならなければ終える回数 */
export const LOCAL_SEARCH_MAX_STALE_RESTARTS = 10;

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

/**
 * match_rests の休み upsert で使う onConflict 対象カラム。
 * UNIQUE(org_id, date, match_no)（1 試合 1 休み）に対応し、衝突時は既存行を置換する。
 */
export const MATCH_REST_CONFLICT_TARGET = 'org_id,date,match_no';
