/**
 * 変更履歴（監査ログ）の日時を日本時間で扱う（端末のタイムゾーンに依存させない）
 * 対戦の日付（「今日」等）は利用者のローカル時刻で求めるため，こちらではなく `local-date.ts` を使う（Issue #196）
 */
const TIME_ZONE = 'Asia/Tokyo';

const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

const partsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  weekday: 'short',
  hourCycle: 'h23',
});

const WEEKDAY_INDEX: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

type JstParts = { year: string; month: string; day: string; hour: string; minute: string; weekday: number };

function jstParts(date: Date): JstParts {
  const parts = Object.fromEntries(partsFormatter.formatToParts(date).map((p) => [p.type, p.value]));
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour,
    minute: parts.minute,
    weekday: WEEKDAY_INDEX[parts.weekday] ?? 0,
  };
}

function toDate(value: string | Date): Date | null {
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 日本時間の日付（YYYY-MM-DD）．対戦の date 列と比べられる形 */
export function jstDateKey(value: string | Date): string {
  const d = toDate(value);
  if (!d) return '';
  const p = jstParts(d);
  return `${p.year}-${p.month}-${p.day}`;
}

/** 日付キー（YYYY-MM-DD）を n 日ずらす */
export function shiftDateKey(key: string, days: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 正確な日時（日本時間）「2026/12/16 14:20」 */
export function formatJstDateTime(value: string): string {
  const d = toDate(value);
  if (!d) return value;
  const p = jstParts(d);
  return `${p.year}/${p.month}/${p.day} ${p.hour}:${p.minute}`;
}

/** 短い日付（日本時間）「12/16」 */
export function formatJstShortDate(value: string): string {
  const d = toDate(value);
  if (!d) return value;
  const p = jstParts(d);
  return `${Number(p.month)}/${Number(p.day)}`;
}

/**
 * 相対的な時刻（日本時間）
 * 1 分未満「たった今」，1 時間未満「3 分前」，今日「今日 14:20」，昨日「昨日 14:20」，
 * 今年「12/16 14:20」，それより前「2025/12/16」
 */
export function formatRelativeTime(value: string, now: Date = new Date()): string {
  const d = toDate(value);
  if (!d) return value;
  const diff = now.getTime() - d.getTime();
  if (diff >= 0 && diff < MINUTE_MS) return 'たった今';
  if (diff >= 0 && diff < HOUR_MS) return `${Math.floor(diff / MINUTE_MS)} 分前`;
  const p = jstParts(d);
  const time = `${p.hour}:${p.minute}`;
  const key = jstDateKey(d);
  const todayKey = jstDateKey(now);
  if (key === todayKey) return `今日 ${time}`;
  if (key === shiftDateKey(todayKey, -1)) return `昨日 ${time}`;
  if (p.year === jstParts(now).year) return `${Number(p.month)}/${Number(p.day)} ${time}`;
  return `${p.year}/${p.month}/${p.day}`;
}

/** 日ごとの見出し（日本時間）「今日 12月16日（水）」「12月14日（月）」「2025年12月14日（日）」 */
export function formatDateHeading(key: string, now: Date = new Date()): string {
  const d = new Date(`${key}T12:00:00+09:00`);
  if (Number.isNaN(d.getTime())) return key;
  const p = jstParts(d);
  const label = `${Number(p.month)}月${Number(p.day)}日（${WEEKDAYS[p.weekday]}）`;
  const todayKey = jstDateKey(now);
  if (key === todayKey) return `今日 ${label}`;
  if (key === shiftDateKey(todayKey, -1)) return `昨日 ${label}`;
  return p.year === jstParts(now).year ? label : `${p.year}年${label}`;
}
