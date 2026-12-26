import { monthOfDate, shiftMonth } from '@/utils/month';
import type { MatchRecord } from '@personal/types/records';
import { fiscalYearOf } from '@personal/utils/period';
import { summarize, summarizeBy, type GroupSummary } from '@personal/utils/summary';

/** 月ごとの成績を新しい順に返す．最初と最後の対戦の間で対戦の無い月も，0 件として入れる */
export function monthlyTrend(records: MatchRecord[]): GroupSummary<string>[] {
  if (records.length === 0) return [];
  const byMonth = new Map(
    summarizeBy(records, (record) => monthOfDate(record.date)).map((g) => [g.key, g.summary]),
  );
  const months = [...byMonth.keys()].sort();
  const oldest = months[0];
  const trend: GroupSummary<string>[] = [];
  for (let month = months[months.length - 1]; month >= oldest; month = shiftMonth(month, -1)) {
    trend.push({ key: month, summary: byMonth.get(month) ?? summarize([]) });
  }
  return trend;
}

/** 年度（4 月始まり）ごとの成績を新しい順に返す（対戦の無い年度は出さない） */
export function fiscalYearTrend(records: MatchRecord[]): GroupSummary<number>[] {
  return summarizeBy(records, (record) => fiscalYearOf(record.date)).sort((a, b) => b.key - a.key);
}
