/** 対戦相手との直接対決統計 */
export type HeadToHead = {
  opponentId: string;
  opponentName: string;
  /** 相手が論理削除済みか */
  opponentDeleted: boolean;
  matches: number;
  wins: number;
  losses: number;
};

/** 級別の勝率統計 */
export type GradeStat = {
  rank: string;
  matches: number;
  wins: number;
  winRate: number;
};

/** 月別の統計（数え方は選手ごとの統計と同じ） */
export type MonthlyStat = {
  /** 月（YYYY-MM） */
  month: string;
  /** 対戦数（未記録の対戦を含む） */
  matchesPlayed: number;
  wins: number;
  losses: number;
  /** 記録済みの対戦に対する勝率（記録済みの対戦が無い月は 0） */
  winRate: number;
};

/** 選手ごとの統計データ */
export type PlayerStatistics = {
  playerId: string;
  playerName: string;
  playerNameKana: string;
  /** 選手が論理削除済みか */
  isDeleted: boolean;
  rank: string;
  gradeLabel?: string;
  gradeSortOrder?: number;
  matchesPlayed: number;
  wins: number;
  losses: number;
  unrecorded: number;
  winRate: number;
  headToHead: HeadToHead[];
  gradeStats: GradeStat[];
  /** 対戦のある月だけ．新しい月が先 */
  monthlyStats: MonthlyStat[];
};
