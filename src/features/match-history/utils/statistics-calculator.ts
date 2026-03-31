import type { Match, Player, PlayerStatistics, HeadToHead, GradeStat } from './types';

/**
 * 対戦データと選手データから選手ごとの統計を計算する
 */
type PlayerWithGradeOrder = Player & {
  grade_options?: { label: string; sort_order: number } | null;
};

export function calculateStatistics(
  matches: Match[],
  players: PlayerWithGradeOrder[],
): PlayerStatistics[] {
  const playerMap = new Map(players.map((p) => [p.id, p]));

  // 結果が記録済みの対戦のみを統計対象とする
  const recordedMatches = matches.filter((m) => m.winner_id !== null);
  const allMatches = matches;

  // 対戦に参加している選手IDを収集
  const participantIds = new Set<string>();
  for (const m of allMatches) {
    participantIds.add(m.player1_id);
    participantIds.add(m.player2_id);
  }

  const stats: PlayerStatistics[] = [];

  for (const playerId of participantIds) {
    const player = playerMap.get(playerId);
    // フィルタで除外された選手はスキップ
    if (!player) continue;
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
    const winRate = playerRecordedMatches.length > 0
      ? Math.round((wins / playerRecordedMatches.length) * 1000) / 10
      : 0;

    const headToHead = calculateHeadToHead(playerId, playerRecordedMatches, playerMap);
    const gradeStats = calculateGradeStats(playerId, playerRecordedMatches, playerMap);

    stats.push({
      playerId,
      playerName,
      playerNameKana,
      rank,
      gradeLabel: player?.grade_options?.label,
      gradeSortOrder: player?.grade_options?.sort_order,
      matchesPlayed: playerMatches.length,
      wins,
      losses,
      unrecorded,
      winRate,
      headToHead,
      gradeStats,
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
      matches: data.matches,
      wins: data.wins,
      losses: data.matches - data.wins,
    });
  }

  // 対戦数の降順でソート
  result.sort((a, b) => b.matches - a.matches);
  return result;
}

/** 級別勝率を計算する */
function calculateGradeStats(
  playerId: string,
  recordedMatches: Match[],
  playerMap: Map<string, Player>,
): GradeStat[] {
  const gradeMap = new Map<string, { matches: number; wins: number }>();

  for (const m of recordedMatches) {
    const opponentId = m.player1_id === playerId ? m.player2_id : m.player1_id;
    const opponent = playerMap.get(opponentId);
    const rank = opponent ? opponent.rank : '不明';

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
      winRate: data.matches > 0
        ? Math.round((data.wins / data.matches) * 1000) / 10
        : 0,
    });
  }

  // 級の昇順でソート
  const rankOrder: Record<string, number> = { A: 0, B: 1, C: 2, D: 3, E: 4, F: 5 };
  result.sort((a, b) => (rankOrder[a.rank] ?? 99) - (rankOrder[b.rank] ?? 99));
  return result;
}
