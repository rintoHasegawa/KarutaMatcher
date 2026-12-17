import type { Database } from '@/types/database';
import type { ReferencePeriodType } from '@/constants/match';

type PlayerRow = Database['public']['Tables']['players']['Row'];
type MatchRow = Database['public']['Tables']['matches']['Row'];

/** 対戦決定で使用する選手情報 */
export type MatchPlayer = Pick<PlayerRow, 'id' | 'name' | 'name_kana' | 'rank' | 'grade_option_id' | 'is_active'> & {
  gradeLabel?: string;
  gradeSortOrder?: number;
};

/** /api/players のレスポンス（区分を join した選手行） */
export type PlayerWithGrade = PlayerRow & {
  grade_options: { label: string; sort_order: number } | null;
};

/** /api/players のレスポンスを対戦決定用の選手情報に変換する */
export function toMatchPlayer(player: PlayerWithGrade): MatchPlayer {
  return {
    id: player.id,
    name: player.name,
    name_kana: player.name_kana,
    rank: player.rank,
    grade_option_id: player.grade_option_id,
    is_active: player.is_active,
    gradeLabel: player.grade_options?.label,
    gradeSortOrder: player.grade_options?.sort_order,
  };
}

/** 対戦履歴レコード */
export type MatchRecord = Pick<
  MatchRow,
  'id' | 'date' | 'match_no' | 'player1_id' | 'player2_id' | 'player1_rank' | 'player2_rank' | 'note'
>;

/** 対戦ペア */
export type MatchPair = {
  player1: MatchPlayer;
  player2: MatchPlayer;
  rankDiff: number;
  note: string;
  /** 団体戦に入れたペアは，入れた団体戦（TeamGroup）の id．個人戦のペアは undefined */
  teamGroupId?: string;
};

/**
 * 対戦決定画面でまとめた団体戦（保存前）．
 * 団体戦のペアは player1 がチーム A（team1Name），player2 がチーム B（team2Name）の選手
 */
export type TeamGroup = {
  id: string;
  team1Name: string;
  team2Name: string;
};

/** 対戦案（全ペアのセット） */
export type MatchProposal = {
  pairs: MatchPair[];
  score: number;
  restPlayer: MatchPlayer | null;
};

/** 対戦希望の種類 */
export type MatchPreference = 'coached' | 'stronger' | 'even' | 'weaker' | 'coach' | 'rest';

/** 選手ID → 対戦希望のマップ（未設定の選手はマップに含まない） */
export type PreferenceMap = Map<string, MatchPreference>;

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

/** calculateTotalScore のオプション引数 */
export type ScoreOptions = {
  settings?: SearchSettings;
  today?: Date;
  preferences?: PreferenceMap;
};

/** searchBestMatches のオプション引数 */
export type SearchOptions = {
  fixedPairs?: FixedPair[];
  restPlayer?: MatchPlayer | null;
  settings?: SearchSettings;
  excludePairing?: { player1Id: string; player2Id: string }[];
  preferences?: PreferenceMap;
};

/** 固定ペア（ユーザーが事前指定） */
export type FixedPair = {
  player1Id: string;
  player2Id: string;
};

/** ドラッグ&ドロップで転送するデータ */
export type DragData =
  | { playerId: string; source: 'sidebar' }
  | { playerId: string; source: 'pair'; pairIndex: number; position: 'player1' | 'player2' }
  | { playerId: string; source: 'rest' };

/** DragData の型ガード */
export function isDragData(data: unknown): data is DragData {
  if (typeof data !== 'object' || data === null) return false;
  const d = data as Record<string, unknown>;
  if (typeof d.playerId !== 'string') return false;
  if (d.source === 'sidebar') return true;
  if (d.source === 'rest') return true;
  if (d.source === 'pair' && typeof d.pairIndex === 'number' && (d.position === 'player1' || d.position === 'player2')) return true;
  return false;
}
