import type { Database } from '@/types/database';

export type Match = Database['public']['Tables']['matches']['Row'];
export type Player = Database['public']['Tables']['players']['Row'];

/** 団体戦（GET /api/team-matches の 1 件） */
export type TeamMatch = Pick<
  Database['public']['Tables']['team_matches']['Row'],
  'id' | 'date' | 'team1_name' | 'team2_name' | 'created_at'
>;

/** 団体戦 ID → 団体戦 */
export type TeamMatchMap = Map<string, TeamMatch>;

/** プレイヤー情報付きの対戦データ */
export type MatchWithPlayers = Match & {
  player1: Player | null;
  player2: Player | null;
};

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

// ── 試合編集ページ用 ──

/** 編集ページ用の簡易選手型 */
export type EditPlayer = {
  id: string;
  name: string;
  name_kana: string;
  rank: string;
  deleted_at: string | null;
};

/** API から取得した生の対戦データ */
export type MatchRaw = {
  id: string;
  match_no: number;
  player1_id: string;
  player2_id: string;
  player1_rank: string;
  player2_rank: string;
  winner_id: string | null;
  card_diff: number | null;
  note: string;
  /** 団体戦に入っているペアは団体戦の ID（個人戦は null．団体戦の導入前の応答を扱う画面では省略されうる） */
  team_match_id?: string | null;
};

/** 選手情報を結合した対戦データ */
export type MatchEditData = MatchRaw & {
  player1: EditPlayer | null;
  player2: EditPlayer | null;
};

/** 結果編集の状態 */
export type ResultEditState = {
  winnerId: string | null;
  cardDiff: string;
  note: string;
};

/** 対戦編集の選択状態 */
export type PairingSelection = {
  matchId: string;
  position: 'player1' | 'player2';
} | null;

/** 対戦ペアの編集データ */
export type PairingEdit = {
  player1Id: string;
  player2Id: string;
};
