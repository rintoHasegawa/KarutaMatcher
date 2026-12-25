import { DEFAULT_RECENT_DAYS, DEFAULT_RECENT_MATCHES } from '@/constants/match';
import { localDaysAgo } from '@/utils/local-date';

import type { MatchRecord, ReferencePeriod } from './types';

/** 日付の計算に使う日数の上限（約 270 年）．これより大きいと開始日が 4 桁の年にならず，対戦の日付と比べられない */
const MAX_RECENT_DAYS = 100_000;

/** 1 以上の数でなければ既定値にする（入力欄には負の数も入り，下書きにもそのまま残る） */
function positiveOr(value: number | undefined, defaultValue: number): number {
  return value !== undefined && value >= 1 ? value : defaultValue;
}

/** 「直近 n 日」の計算に使う日数．おかしな値は既定値・上限に直す */
export function resolveRecentDays(days: number | undefined): number {
  return Math.min(positiveOr(days, DEFAULT_RECENT_DAYS), MAX_RECENT_DAYS);
}

/**
 * 参照期間に基づいて対戦履歴をフィルタする
 * @param history - 全対戦履歴（日付・試合番号の降順でソート済み想定）
 * @param period - 参照期間の設定
 * @returns フィルタ済みの対戦履歴
 */
export function filterHistoryByPeriod(
  history: MatchRecord[],
  period: ReferencePeriod,
): MatchRecord[] {
  switch (period.type) {
    case 'all':
      return history;

    case 'recent_days': {
      const days = resolveRecentDays(period.days);
      // 今日を含めて days 日分（例: 7 日なら 6 日前〜今日）．days 日前からにすると days + 1 日分になる
      const cutoffStr = localDaysAgo(days - 1);
      return history.filter((m) => m.date >= cutoffStr);
    }

    case 'recent_matches': {
      const limit = positiveOr(period.matches, DEFAULT_RECENT_MATCHES);
      // match_no ごとにグループ化して直近 N 試合分を取得
      const matchDays = new Set<string>();
      const matchKeys = new Set<string>();

      for (const m of history) {
        const key = `${m.date}_${m.match_no}`;
        if (!matchKeys.has(key)) {
          matchKeys.add(key);
          matchDays.add(key);
          if (matchDays.size > limit) break;
        }
      }

      // limit を超えた最後のキーを除去
      const validKeys = new Set([...matchDays].slice(0, limit));
      return history.filter((m) => validKeys.has(`${m.date}_${m.match_no}`));
    }

    default:
      return history;
  }
}
