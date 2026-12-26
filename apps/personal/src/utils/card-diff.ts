import { CLOSE_GAME_MAX_DIFF } from '@personal/constants/records';
import type { MatchRecord } from '@personal/types/records';
import { summarize, type Summary } from '@personal/utils/summary';

/** 枚数差のまとめ */
export type CardDiffStats = {
  /** 対象にした対戦数（勝敗と枚数差の両方が記録されたもの） */
  count: number;
  /** 勝った試合の平均の枚数差（小数第 1 位．無ければ null） */
  averageWin: number | null;
  /** 負けた試合の平均の枚数差（小数第 1 位．無ければ null） */
  averageLoss: number | null;
  /** 勝った試合で最大の枚数差（無ければ null） */
  biggestWin: number | null;
  /** 接戦の成績 */
  close: Summary;
};

function average(values: number[]): number | null {
  if (values.length === 0) return null;
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 10) / 10;
}

/** 枚数差をまとめる．勝敗か枚数差のどちらかが未記録の対戦は数えない */
export function calculateCardDiffStats(records: MatchRecord[]): CardDiffStats {
  const targets = records.flatMap((record) =>
    record.result !== 'unrecorded' && record.cardDiff !== null
      ? [{ record, diff: record.cardDiff }]
      : [],
  );
  const diffsOf = (result: 'win' | 'loss') =>
    targets.filter((t) => t.record.result === result).map((t) => t.diff);
  const wins = diffsOf('win');

  return {
    count: targets.length,
    averageWin: average(wins),
    averageLoss: average(diffsOf('loss')),
    biggestWin: wins.length > 0 ? Math.max(...wins) : null,
    close: summarize(targets.filter((t) => t.diff <= CLOSE_GAME_MAX_DIFF).map((t) => t.record)),
  };
}
