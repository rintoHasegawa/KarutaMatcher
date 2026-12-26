import { isDateString } from '@/lib/api/request-body';
import type { DateRange } from '@/utils/month';

/** 絞り込みの条件と URL のクエリの対応（`useFilterUrl` に渡す） */
export type FilterQuery<T> = {
  /** 使えない値を「指定なし」にそろえる */
  normalize: (filter: T) => T;
  /** URL のクエリから条件を読む */
  parse: (params: Pick<URLSearchParams, 'get'>) => T;
  /** 条件を反映したクエリ（「?」を含む．無ければ空文字）を作る．search は今のクエリ */
  toSearch: (filter: T, search?: string) => string;
  /** 2 つの条件の中身が同じか */
  isSame: (a: T, b: T) => boolean;
};

/** 期間を残す URL のクエリの名前 */
export const DATE_RANGE_QUERY_KEYS: Record<keyof DateRange, string> = {
  dateFrom: 'date_from',
  dateTo: 'date_to',
};

/** 実在しない日付を「指定なし」にする（そのまま問い合わせると API が 400 を返し，一覧が出なくなるため） */
export function normalizeDateRange({ dateFrom, dateTo }: DateRange): DateRange {
  return {
    dateFrom: isDateString(dateFrom) ? dateFrom : '',
    dateTo: isDateString(dateTo) ? dateTo : '',
  };
}

/**
 * 今のクエリに値を反映したクエリ（「?」を含む．項目が無ければ空文字）を作る
 * @param search - 今のクエリ（values に無い項目はそのまま残す）
 * @param values - クエリの名前と値（空文字の項目は消す）
 */
export function mergeSearch(search: string, values: Record<string, string>): string {
  const params = new URLSearchParams(search);
  for (const [key, value] of Object.entries(values)) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  const query = params.toString();
  return query ? `?${query}` : '';
}
