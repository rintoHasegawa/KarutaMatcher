import type { TeamMatchInput } from '../hooks/use-team-match-edit';
import type { MatchEditData, TeamMatch } from './types';

/** チーム名は今のまま，含めるペアだけを matchIds に置き換える入力を作る */
export function teamInputWithPairs(team: TeamMatch, matchIds: string[]): TeamMatchInput {
  return { team1Name: team.team1_name, team2Name: team.team2_name, matchIds };
}

type RemovePairParams = {
  team: TeamMatch;
  /** この試合の保存済みのペア */
  matches: MatchEditData[];
  matchId: string;
  onUpdate: (id: string, input: TeamMatchInput) => Promise<boolean>;
  onDissolve: (id: string) => Promise<boolean>;
};

/**
 * ペアを 1 組だけ団体戦から外す（ボタンとドラッグ＆ドロップで同じ扱いにする）．
 * 最後の 1 組なら団体戦ごと解除する（PUT は空の matchIds を受け付けないため）
 * @returns 保存に成功したら true
 */
export function removePairFromTeam({ team, matches, matchId, onUpdate, onDissolve }: RemovePairParams): Promise<boolean> {
  const rest = matches.filter((m) => m.team_match_id === team.id && m.id !== matchId).map((m) => m.id);
  return rest.length === 0 ? onDissolve(team.id) : onUpdate(team.id, teamInputWithPairs(team, rest));
}
