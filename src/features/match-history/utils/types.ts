import type { ActiveFilter } from '@/constants/player';
import type { Database } from '@/types/database';
import type { Match, Player } from '@/types/tables';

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

/** 統計フィルター */
export type StatisticsFilter = {
  dateFrom: string;
  dateTo: string;
};

/** URL に残す統計の絞り込みの条件（期間・選手の状態） */
export type StatisticsCondition = StatisticsFilter & { activeFilter: ActiveFilter };

/** 履歴フィルター */
export type HistoryFilter = {
  dateFrom: string;
  dateTo: string;
  playerName: string;
  /** 結果（勝者）が未記録の対戦だけにするか（省略は絞り込みなし） */
  unrecordedOnly?: boolean;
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
