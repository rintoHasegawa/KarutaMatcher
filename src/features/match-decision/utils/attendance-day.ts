import { ATTENDANCE_SOURCE } from '@/constants/attendance';
import type { AttendanceDay, AttendanceDaySheet } from '@/types/attendance';

/** アプリで作った出欠表か（取り込み元を省略した出欠表は調整さんとして扱う） */
export function isAppSheet(sheet: AttendanceDaySheet): boolean {
  return sheet.source === ATTENDANCE_SOURCE.APP;
}

/**
 * その日の出欠表の取り込み元の組み合わせ．
 * - chouseisan: 調整さんだけ（出欠表が無い日も含む）
 * - app: アプリの出欠表だけ（調整さんへ取りに行く操作を出さない）
 * - mixed: 両方がある
 */
export function attendanceDaySource(day: AttendanceDay): 'chouseisan' | 'app' | 'mixed' {
  const appCount = day.sheets.filter(isAppSheet).length;
  if (appCount === 0) return 'chouseisan';
  return appCount === day.sheets.length ? 'app' : 'mixed';
}
