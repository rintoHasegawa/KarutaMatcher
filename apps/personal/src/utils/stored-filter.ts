import type { PersonalRecords } from '@personal/types/records';
import { PERIOD_OPTIONS, type DateRange, type PeriodKey } from '@personal/utils/period';

/** すべてのかるた会を合わせて見るときの選択 */
export const ALL_CLUBS = 'all';

/** 画面をまたいで共通の絞り込み */
export type RecordsFilter = {
  /** 選んでいるかるた会（ALL_CLUBS は合算） */
  clubId: string;
  period: PeriodKey;
  /** 「期間を指定」の入力 */
  customRange: DateRange;
};

export const DEFAULT_FILTER: RecordsFilter = {
  clubId: ALL_CLUBS,
  period: 'all',
  customRange: { from: null, to: null },
};

/** 実在する日付（YYYY-MM-DD）か，空欄（null）か */
function isDateOrNull(value: unknown): value is string | null {
  if (value === null) return true;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

function isPeriodKey(value: unknown): value is PeriodKey {
  return PERIOD_OPTIONS.some((option) => option.value === value);
}

/** 絞り込みを保存する形にする（だれの選択かも入れる） */
export function serializeFilter(filter: RecordsFilter, userId: string): string {
  return JSON.stringify({ userId, ...filter });
}

/**
 * 保存した絞り込みを読む．
 * 値が壊れている・別の人のもの・今は見られないかるた会を選んでいるときは，すべて初期値に戻す
 */
export function parseStoredFilter(
  stored: string | null,
  { userId, clubs }: Pick<PersonalRecords, 'userId' | 'clubs'>,
): RecordsFilter {
  if (stored === null) return DEFAULT_FILTER;
  try {
    const { userId: owner, clubId, period, customRange } = JSON.parse(stored);
    const isClub = clubId === ALL_CLUBS || clubs.some((club) => club.id === clubId);
    const { from, to } = customRange;
    if (owner !== userId || !isClub || !isPeriodKey(period)) return DEFAULT_FILTER;
    if (!isDateOrNull(from) || !isDateOrNull(to)) return DEFAULT_FILTER;
    return { clubId, period, customRange: { from, to } };
  } catch {
    return DEFAULT_FILTER;
  }
}
