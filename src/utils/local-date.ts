/**
 * 利用者のローカル時刻（ブラウザのタイムゾーン）での日付を扱う
 * `toISOString()` は UTC の日付になり，日本時間 0:00〜8:59 に前日になるため使わない
 * 変更履歴（監査ログ）の日時は端末によらず日本時間で扱うため，こちらではなく `jst-time.ts` を使う
 */

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** ローカル時刻の日付（YYYY-MM-DD）．対戦の date 列と比べられる形 */
export function toLocalDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** 今日（ローカル時刻）の日付（YYYY-MM-DD） */
export function localToday(now: Date = new Date()): string {
  return toLocalDateKey(now);
}

/** 今日（ローカル時刻）から days 日前の日付（YYYY-MM-DD）．暦日で数える */
export function localDaysAgo(days: number, now: Date = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days);
  return toLocalDateKey(d);
}
