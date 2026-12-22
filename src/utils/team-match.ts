import { TEAM_NAME_MAX_LENGTH } from '@/constants/team-match';

/**
 * チーム名を検証し，前後の空白を除いた名前を返す（不正なら null）。
 * 対戦決定・履歴の編集画面（入力の即時チェック）と API（信頼境界）の両方で同じ基準を使う
 */
export function normalizeTeamName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  if (name.length === 0 || name.length > TEAM_NAME_MAX_LENGTH) return null;
  return name;
}

/**
 * ペアが個人戦として扱われるかを返す．
 * 団体戦の ID を持っていても，その団体戦が今の一覧に無い（解除された・別の試合のもの等）ときは個人戦として扱い，
 * どの欄にも出ないペアを作らない（対戦決定画面と試合の編集画面で同じ基準を使う）
 * @param teamId - ペアが入っている団体戦の ID（個人戦は null・undefined）
 * @param teamIds - 今表示している団体戦の ID
 */
export function isIndividualPair(teamId: string | null | undefined, teamIds: ReadonlySet<string>): boolean {
  return !teamId || !teamIds.has(teamId);
}

/** 団体戦全体の勝敗（ペアの勝敗から集計する．手での上書きはしない） */
export type TeamMatchOutcome = {
  /** チーム A（各ペアの player1 側）の勝ち数 */
  team1Wins: number;
  /** チーム B（各ペアの player2 側）の勝ち数 */
  team2Wins: number;
  /** 勝敗が未記録のペアの数 */
  unrecorded: number;
  /**
   * team1 / team2: 勝ったチーム．draw: 勝ち数が同じ．
   * undecided: 未記録のペアがある（記録が揃うまで勝敗を出さない）
   */
  result: 'team1' | 'team2' | 'draw' | 'undecided';
};

/** 集計に使うペアの項目 */
type OutcomePair = { player1_id: string; player2_id: string; winner_id: string | null };

/**
 * 団体戦に含まれるペアの勝敗から，団体戦全体の勝敗を集計する。
 * 団体戦では player1 がチーム A，player2 がチーム B の選手として扱う
 */
export function calculateTeamMatchOutcome(pairs: OutcomePair[]): TeamMatchOutcome {
  let team1Wins = 0;
  let team2Wins = 0;
  let unrecorded = 0;
  for (const pair of pairs) {
    if (pair.winner_id === null) unrecorded += 1;
    else if (pair.winner_id === pair.player1_id) team1Wins += 1;
    else if (pair.winner_id === pair.player2_id) team2Wins += 1;
    // どちらの選手でもない勝者（選手の差し替え後に結果が残った等）は数えない
  }
  let result: TeamMatchOutcome['result'];
  if (unrecorded > 0) result = 'undecided';
  else if (team1Wins > team2Wins) result = 'team1';
  else if (team2Wins > team1Wins) result = 'team2';
  else result = 'draw';
  return { team1Wins, team2Wins, unrecorded, result };
}

/**
 * 団体戦全体の勝敗を「3勝2敗でチームAの勝ち」の形の文にする
 * @param outcome - {@link calculateTeamMatchOutcome} の結果
 * @param team1Name - チーム A の名前
 * @param team2Name - チーム B の名前
 */
export function describeTeamMatchOutcome(
  outcome: TeamMatchOutcome,
  team1Name: string,
  team2Name: string,
): string {
  const score = `${outcome.team1Wins}勝${outcome.team2Wins}敗`;
  switch (outcome.result) {
    case 'team1':
      return `${score}で${team1Name}の勝ち`;
    case 'team2':
      return `${score}で${team2Name}の勝ち`;
    case 'draw':
      return `${score}で引き分け`;
    default:
      return `未決着（${score}・未記録${outcome.unrecorded}組）`;
  }
}
