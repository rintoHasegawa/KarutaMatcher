import type { Database } from '@/types/database';

export type Match = Database['public']['Tables']['matches']['Row'];
export type Player = Database['public']['Tables']['players']['Row'];

/** プレイヤー情報付きの対戦データ */
export type MatchWithPlayers = Match & {
  player1: Player | null;
  player2: Player | null;
};

/** 対戦相手との直接対決統計 */
export type HeadToHead = {
  opponentId: string;
  opponentName: string;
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

/** 統計フィルター */
export type StatisticsFilter = {
  dateFrom: string;
  dateTo: string;
};

/** 履歴フィルター */
export type HistoryFilter = {
  dateFrom: string;
  dateTo: string;
  playerName: string;
};
