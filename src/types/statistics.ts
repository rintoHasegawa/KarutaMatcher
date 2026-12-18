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
};
