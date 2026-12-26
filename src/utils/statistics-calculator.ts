import { RANK_VALUES } from '@/constants/match';
import type {
  GradeStat,
  HeadToHead,
  MonthlyStat,
  PlayerStatistics,
  UnrecordedOpponent,
} from '@/types/statistics';
import type { Match, Player } from '@/types/tables';
import { mapById } from '@/utils/collection';
import { monthOfDate } from '@/utils/month';

type PlayerWithGradeOrder = Player & {
  grade_options?: { label: string; sort_order: number } | null;
};

/** 休みの記録のうち，集計に使う項目 */
type RestRecord = { player_id: string; date: string };

/** 勝率を百分率（小数第 1 位）で計算する．対戦数 0 のときは 0 を返す */
function toWinRate(wins: number, total: number): number {
  return total > 0 ? Math.round((wins / total) * 1000) / 10 : 0;
}

/**
 * 対戦データと選手データから選手ごとの統計を計算する
 * @param matches - 集計する対戦
 * @param players - 会の全選手（直接対決の相手の名前にも使うため，表示対象で絞り込まずに渡す）
 * @param isTarget - 統計に出す選手の条件（省略時は全員）
 * @param rests - 集計する休み（対戦と同じ期間のもの．休みの記録しか無い選手も結果に含める）
 */
export function calculateStatistics(
  matches: Match[],
  players: PlayerWithGradeOrder[],
  isTarget: (player: PlayerWithGradeOrder) => boolean = () => true,
  rests: readonly RestRecord[] = [],
): PlayerStatistics[] {
  const playerMap = mapById(players);

  // 結果が記録済みの対戦のみを統計対象とする
  const recordedMatches = matches.filter((m) => m.winner_id !== null);
  const allMatches = matches;

  const restDatesByPlayer = new Map<string, string[]>();
  for (const { player_id, date } of rests) {
    const dates = restDatesByPlayer.get(player_id);
    if (dates) dates.push(date);
    else restDatesByPlayer.set(player_id, [date]);
  }

  // 対戦か休みの記録がある選手IDを収集
  const participantIds = new Set<string>();
  for (const m of allMatches) {
    participantIds.add(m.player1_id);
    participantIds.add(m.player2_id);
  }
  for (const playerId of restDatesByPlayer.keys()) participantIds.add(playerId);

  const stats: PlayerStatistics[] = [];

  for (const playerId of participantIds) {
    const player = playerMap.get(playerId);
    // 選手データに無い選手・表示対象でない選手はスキップ
    if (!player || !isTarget(player)) continue;
    const playerName = player.name;
    const playerNameKana = player.name_kana;
    const rank = player.rank;

    // この選手が参加した全対戦
    const playerMatches = allMatches.filter(
      (m) => m.player1_id === playerId || m.player2_id === playerId,
    );

    // 結果記録済みの対戦
    const playerRecordedMatches = recordedMatches.filter(
      (m) => m.player1_id === playerId || m.player2_id === playerId,
    );

    const wins = playerRecordedMatches.filter((m) => m.winner_id === playerId).length;
    const losses = playerRecordedMatches.length - wins;
    const unrecorded = playerMatches.length - playerRecordedMatches.length;
    const winRate = toWinRate(wins, playerRecordedMatches.length);

    const headToHead = calculateHeadToHead(playerId, playerRecordedMatches, playerMap);
    const unrecordedOpponents = countUnrecordedOpponents(playerId, playerMatches);
    const gradeStats = calculateGradeStats(playerId, playerRecordedMatches);
    const restDates = restDatesByPlayer.get(playerId) ?? [];
    const monthlyStats = calculateMonthlyStats(playerId, playerMatches, restDates);

    stats.push({
      playerId,
      playerName,
      playerNameKana,
      isDeleted: player.deleted_at != null,
      rank,
      gradeLabel: player?.grade_options?.label,
      gradeSortOrder: player?.grade_options?.sort_order,
      matchesPlayed: playerMatches.length,
      wins,
      losses,
      unrecorded,
      winRate,
      attendanceDays: new Set([...playerMatches.map((m) => m.date), ...restDates]).size,
      rests: restDates.length,
      headToHead,
      ...(unrecordedOpponents.length > 0 && { unrecordedOpponents }),
      gradeStats,
      monthlyStats,
    });
  }

  // 対戦数の降順でソート
  stats.sort((a, b) => b.matchesPlayed - a.matchesPlayed);

  return stats;
}

/** 直接対決統計を計算する */
function calculateHeadToHead(
  playerId: string,
  recordedMatches: Match[],
  playerMap: Map<string, Player>,
): HeadToHead[] {
  const h2hMap = new Map<string, { matches: number; wins: number }>();

  for (const m of recordedMatches) {
    const opponentId = m.player1_id === playerId ? m.player2_id : m.player1_id;
    const current = h2hMap.get(opponentId) ?? { matches: 0, wins: 0 };
    current.matches += 1;
    if (m.winner_id === playerId) {
      current.wins += 1;
    }
    h2hMap.set(opponentId, current);
  }

  const result: HeadToHead[] = [];
  for (const [opponentId, data] of h2hMap) {
    const opponent = playerMap.get(opponentId);
    result.push({
      opponentId,
      opponentName: opponent ? opponent.name : '不明',
      opponentDeleted: opponent?.deleted_at != null,
      matches: data.matches,
      wins: data.wins,
      losses: data.matches - data.wins,
    });
  }

  // 対戦数の降順でソート
  result.sort((a, b) => b.matches - a.matches);
  return result;
}

/** 未記録の対戦を相手ごとに数える */
function countUnrecordedOpponents(playerId: string, playerMatches: Match[]): UnrecordedOpponent[] {
  const counts = new Map<string, number>();
  for (const m of playerMatches) {
    if (m.winner_id !== null) continue;
    const opponentId = m.player1_id === playerId ? m.player2_id : m.player1_id;
    counts.set(opponentId, (counts.get(opponentId) ?? 0) + 1);
  }
  return [...counts].map(([opponentId, matches]) => ({ opponentId, matches }));
}

/** 級別勝率を計算する（対戦時点の級を使用） */
function calculateGradeStats(
  playerId: string,
  recordedMatches: Match[],
): GradeStat[] {
  const gradeMap = new Map<string, { matches: number; wins: number }>();

  for (const m of recordedMatches) {
    const isPlayer1 = m.player1_id === playerId;
    const rank = isPlayer1 ? m.player2_rank : m.player1_rank;

    const current = gradeMap.get(rank) ?? { matches: 0, wins: 0 };
    current.matches += 1;
    if (m.winner_id === playerId) {
      current.wins += 1;
    }
    gradeMap.set(rank, current);
  }

  const result: GradeStat[] = [];
  for (const [rank, data] of gradeMap) {
    result.push({
      rank,
      matches: data.matches,
      wins: data.wins,
      winRate: toWinRate(data.wins, data.matches),
    });
  }

  // 級の昇順でソート
  result.sort((a, b) => (RANK_VALUES[a.rank] ?? 99) - (RANK_VALUES[b.rank] ?? 99));
  return result;
}

/**
 * 月別の統計を計算する（新しい月が先）
 * @param playerMatches - この選手の全対戦（対戦数の数え方を選手の合計とそろえるため，未記録も含めて渡す）
 * @param restDates - この選手の休みの日付（休み 1 回につき 1 つ）
 */
function calculateMonthlyStats(
  playerId: string,
  playerMatches: Match[],
  restDates: readonly string[],
): MonthlyStat[] {
  type MonthTotal = { matchesPlayed: number; wins: number; losses: number; rests: number; dates: Set<string> };
  const monthMap = new Map<string, MonthTotal>();

  /** その日の月の集計を返す（無ければ作る）．対戦も休みも参加した日として数える */
  const attend = (date: string): MonthTotal => {
    const month = monthOfDate(date);
    const total = monthMap.get(month) ?? { matchesPlayed: 0, wins: 0, losses: 0, rests: 0, dates: new Set() };
    total.dates.add(date);
    monthMap.set(month, total);
    return total;
  };

  for (const m of playerMatches) {
    const total = attend(m.date);
    total.matchesPlayed += 1;
    if (m.winner_id === playerId) total.wins += 1;
    else if (m.winner_id !== null) total.losses += 1;
  }
  for (const date of restDates) attend(date).rests += 1;

  return [...monthMap]
    .map(([month, { dates, ...total }]) => ({
      month,
      ...total,
      winRate: toWinRate(total.wins, total.wins + total.losses),
      attendanceDays: dates.size,
    }))
    .sort((a, b) => b.month.localeCompare(a.month));
}
