import type { Match } from '@/types/tables';
import type { MatchRecord, MatchResult } from '@personal/types/records';

type TeamNames = { team1_name: string; team2_name: string };

/** 自分が出ている対戦か */
export function isOwnMatch(
  match: Pick<Match, 'player1_id' | 'player2_id'>,
  playerId: string,
): boolean {
  return match.player1_id === playerId || match.player2_id === playerId;
}

/** 勝者が決まっていなければ未記録，自分でなければ負け（かるた会アプリの統計と同じ数え方） */
function toResult(winnerId: string | null, playerId: string): MatchResult {
  if (winnerId === null) return 'unrecorded';
  return winnerId === playerId ? 'win' : 'loss';
}

/**
 * matches の 1 行を，自分から見た対戦に変える
 * @param playerId - 自分の選手 ID（isOwnMatch が true の対戦に限る）
 */
export function toMatchRecord(
  match: Match,
  playerId: string,
  teams: ReadonlyMap<string, TeamNames>,
): MatchRecord {
  const isPlayer1 = match.player1_id === playerId;
  const team = match.team_match_id ? teams.get(match.team_match_id) : undefined;
  return {
    id: match.id,
    clubId: match.org_id,
    date: match.date,
    matchNo: match.match_no,
    result: toResult(match.winner_id, playerId),
    cardDiff: match.card_diff,
    myRank: isPlayer1 ? match.player1_rank : match.player2_rank,
    opponentId: isPlayer1 ? match.player2_id : match.player1_id,
    opponentRank: isPlayer1 ? match.player2_rank : match.player1_rank,
    teamMatchLabel: team ? `${team.team1_name} vs ${team.team2_name}` : null,
    note: match.note,
  };
}
