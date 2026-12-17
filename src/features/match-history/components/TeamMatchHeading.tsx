import { calculateTeamMatchOutcome, describeTeamMatchOutcome } from '@/utils/team-match';

type TeamMatchHeadingProps = {
  team1Name: string;
  team2Name: string;
  /** 団体戦に入っているペア（全体の勝敗の集計に使う） */
  pairs: { player1_id: string; player2_id: string; winner_id: string | null }[];
};

/** 団体戦の見出し（チーム名・人数・ペアの勝敗から集計した全体の勝敗） */
export function TeamMatchHeading({ team1Name, team2Name, pairs }: TeamMatchHeadingProps) {
  const outcome = calculateTeamMatchOutcome(pairs);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-xs font-medium text-indigo-700">団体戦</span>
      <span className="font-medium text-gray-900 wrap-anywhere">
        {team1Name} vs {team2Name}
      </span>
      <span className="text-xs text-gray-500">
        （{pairs.length}対{pairs.length}）
      </span>
      <span className={`text-xs ${outcome.result === 'undecided' ? 'text-amber-700' : 'font-medium text-gray-800'}`}>
        {describeTeamMatchOutcome(outcome, team1Name, team2Name)}
      </span>
    </div>
  );
}
