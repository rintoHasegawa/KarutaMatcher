/**
 * 月単位の期間（対戦履歴・統計の絞り込み）の計算
 * 日付（YYYY-MM-DD）と月（YYYY-MM）の文字列だけで計算し，タイムゾーンの影響を受けないようにする
 * 「今月」は `local-date.ts` の `localToday()` を `monthOfDate` に渡して求める
 */

/** 日付の期間（YYYY-MM-DD．どちらも含む．空文字は指定なし） */
export type DateRange = { dateFrom: string; dateTo: string };

const MONTHS_PER_YEAR = 12;
const FEBRUARY = 2;
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function parseMonth(month: string): { year: number; monthNo: number } {
  const [year, monthNo] = month.split('-').map(Number);
  return { year, monthNo };
}

function lastDayOfMonth(month: string): number {
  const { year, monthNo } = parseMonth(month);
  const isLeapYear = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return monthNo === FEBRUARY && isLeapYear ? 29 : DAYS_IN_MONTH[monthNo - 1];
}

/** 日付（YYYY-MM-DD）の月（YYYY-MM） */
export function monthOfDate(date: string): string {
  return date.slice(0, 'YYYY-MM'.length);
}

/** 月（YYYY-MM）を n か月ずらす（年をまたぐ） */
export function shiftMonth(month: string, n: number): string {
  const { year, monthNo } = parseMonth(month);
  const index = year * MONTHS_PER_YEAR + (monthNo - 1) + n;
  const shiftedYear = String(Math.floor(index / MONTHS_PER_YEAR)).padStart(4, '0');
  return `${shiftedYear}-${String((index % MONTHS_PER_YEAR) + 1).padStart(2, '0')}`;
}

/** 月（YYYY-MM）の 1 日から末日までの期間 */
export function monthRange(month: string): DateRange {
  return { dateFrom: `${month}-01`, dateTo: `${month}-${lastDayOfMonth(month)}` };
}

/** 期間がちょうど 1 か月（1 日〜末日）ならその月（YYYY-MM）．それ以外は null */
export function monthOfRange({ dateFrom, dateTo }: DateRange): string | null {
  if (!dateFrom || !dateTo) return null;
  const month = monthOfDate(dateFrom);
  const range = monthRange(month);
  return range.dateFrom === dateFrom && range.dateTo === dateTo ? month : null;
}

/** 月（YYYY-MM）の表記「2026年12月」 */
export function formatMonth(month: string): string {
  const { year, monthNo } = parseMonth(month);
  return `${year}年${monthNo}月`;
}

/**
 * 期間の表記（出力するファイルの名前に使うため，ファイル名に使えない文字を含めない）
 * 「2026年12月」「全期間」「2026-12-01〜2026-12-15」「2026-12-01以降」「2026-12-15以前」．1 日だけなら「2026-12-01」
 */
export function formatDateRange(range: DateRange): string {
  const { dateFrom, dateTo } = range;
  const month = monthOfRange(range);
  if (month) return formatMonth(month);
  if (!dateFrom && !dateTo) return '全期間';
  if (!dateTo) return `${dateFrom}以降`;
  if (!dateFrom) return `${dateTo}以前`;
  return dateFrom === dateTo ? dateFrom : `${dateFrom}〜${dateTo}`;
}
