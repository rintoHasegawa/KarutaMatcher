import { monthRange } from '@/utils/month';

/**
 * 年月（YYYY-MM）のカレンダーのマス目を返す（日曜始まり）．月の初日より前のマスは null
 */
export function calendarCells(month: string): (string | null)[] {
  const firstWeekday = new Date(`${month}-01T00:00:00Z`).getUTCDay();
  const daysInMonth = Number(monthRange(month).dateTo.slice(-2));
  const dates = Array.from(
    { length: daysInMonth },
    (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`,
  );
  return [...Array<null>(firstWeekday).fill(null), ...dates];
}
