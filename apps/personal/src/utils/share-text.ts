import { APP_NAME } from '@personal/constants/app';
import { formatWinLoss, formatWinRate } from '@personal/utils/format';
import type { Summary } from '@personal/utils/summary';

/** 成績を共有するときの文章（自分の数字だけを入れ，相手の名前は入れない） */
export function buildShareText({
  scopeLabel,
  summary,
  practiceDays,
}: {
  /** 「今年度」「全期間・○○かるた会」等 */
  scopeLabel: string;
  summary: Summary;
  practiceDays: number;
}): string {
  return [
    `競技かるたの練習の成績（${scopeLabel}）`,
    `勝率 ${formatWinRate(summary)}（${formatWinLoss(summary)}）`,
    `対戦数 ${summary.matches}・練習日数 ${practiceDays}日`,
    APP_NAME,
  ].join('\n');
}
