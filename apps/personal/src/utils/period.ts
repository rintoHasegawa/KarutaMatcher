import { monthOfDate, monthRange, shiftMonth } from '@/utils/month';
import { FISCAL_YEAR_START_MONTH } from '@personal/constants/records';

/** 期間の選択肢（表示順） */
export const PERIOD_OPTIONS = [
  { value: 'all', label: '全期間' },
  { value: 'this-month', label: '今月' },
  { value: 'last-month', label: '先月' },
  { value: 'this-fiscal-year', label: '今年度' },
  { value: 'last-fiscal-year', label: '昨年度' },
  { value: 'custom', label: '期間を指定' },
] as const;

export type PeriodKey = (typeof PERIOD_OPTIONS)[number]['value'];

/** 日付の範囲（どちらも含む．null は制限なし） */
export type DateRange = { from: string | null; to: string | null };

/** 日付（YYYY-MM-DD）が入る年度（4 月始まり） */
export function fiscalYearOf(date: string): number {
  const [year, month] = date.split('-').map(Number);
  return month >= FISCAL_YEAR_START_MONTH ? year : year - 1;
}

function rangeOfMonth(month: string): DateRange {
  const { dateFrom, dateTo } = monthRange(month);
  return { from: dateFrom, to: dateTo };
}

function fiscalYearRange(year: number): DateRange {
  const startMonth = `${year}-${String(FISCAL_YEAR_START_MONTH).padStart(2, '0')}`;
  return { from: `${startMonth}-01`, to: rangeOfMonth(shiftMonth(startMonth, 11)).to };
}

/**
 * 期間の選択を日付の範囲にする
 * @param today - 今日（日本時間．YYYY-MM-DD）
 * @param custom - 「期間を指定」の入力（空欄は制限なし）．前後が逆なら入れ替える
 */
export function periodRange(period: PeriodKey, today: string, custom: DateRange): DateRange {
  switch (period) {
    case 'all':
      return { from: null, to: null };
    case 'this-month':
      return rangeOfMonth(monthOfDate(today));
    case 'last-month':
      return rangeOfMonth(shiftMonth(monthOfDate(today), -1));
    case 'this-fiscal-year':
      return fiscalYearRange(fiscalYearOf(today));
    case 'last-fiscal-year':
      return fiscalYearRange(fiscalYearOf(today) - 1);
    case 'custom':
      return custom.from && custom.to && custom.from > custom.to
        ? { from: custom.to, to: custom.from }
        : custom;
  }
}

/** 日付が範囲に入っているか */
export function isInRange(date: string, { from, to }: DateRange): boolean {
  return (from === null || date >= from) && (to === null || date <= to);
}
