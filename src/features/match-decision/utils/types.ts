import type { Database } from '@/types/database';
import type { ReferencePeriodType } from '@/constants/match';

type PlayerRow = Database['public']['Tables']['players']['Row'];
type MatchRow = Database['public']['Tables']['matches']['Row'];

/** 対戦決定で使用する選手情報 */
export type MatchPlayer = Pick<PlayerRow, 'id' | 'name' | 'name_kana' | 'rank' | 'grade_option_id' | 'is_active'> & {
  gradeLabel?: string;
  gradeSortOrder?: number;
};

/** 対戦履歴レコード */
export type MatchRecord = Pick<
  MatchRow,
  'id' | 'date' | 'match_no' | 'player1_id' | 'player2_id' | 'note'
>;

/** 対戦ペア */
export type MatchPair = {
  player1: MatchPlayer;
  player2: MatchPlayer;
  rankDiff: number;
  note: string;
};

/** 対戦案（全ペアのセット） */
export type MatchProposal = {
  pairs: MatchPair[];
  score: number;
  restPlayer: MatchPlayer | null;
};

/** 探索設定 */
export type SearchSettings = {
  timeLimitMs: number;
  weights: {
    W1: number;
    W2: number;
    W3: number;
    W4: number;
  };
};

/** 参照期間の設定 */
export type ReferencePeriod = {
  type: ReferencePeriodType;
  days?: number;
  matches?: number;
};

/** 固定ペア（ユーザーが事前指定） */
export type FixedPair = {
  player1Id: string;
  player2Id: string;
};
