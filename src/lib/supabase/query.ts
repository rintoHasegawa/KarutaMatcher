/**
 * `date` カラムに対する日付レンジ（date_from / date_to）フィルタを
 * Supabase クエリビルダに適用する共通ヘルパー。
 *
 * dateFrom があれば `gte('date', dateFrom)`、dateTo があれば `lte('date', dateTo)`
 * を適用する。いずれも未指定なら元のクエリをそのまま返す。
 */
export function applyDateRange<
  T extends { gte(column: 'date', value: string): T; lte(column: 'date', value: string): T },
>(query: T, dateFrom: string | null, dateTo?: string | null): T {
  if (dateFrom) query = query.gte('date', dateFrom);
  if (dateTo) query = query.lte('date', dateTo);
  return query;
}
