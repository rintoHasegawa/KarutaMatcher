import type { MatchRecord, ReferencePeriod } from './types';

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
      const days = period.days ?? 30;
      const cutoffDate = new Date();
      cutoffDate.setDate(cutoffDate.getDate() - days);
      const cutoffStr = cutoffDate.toISOString().split('T')[0];
      return history.filter((m) => m.date >= cutoffStr);
    }

    case 'recent_matches': {
      const limit = period.matches ?? 10;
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
