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

/**
 * 対戦（matches）を新しい順（日付・試合番号の降順）に並べる共通ヘルパー。
 * 同じ試合の中のペアは並び順が決まらず読み込むたびに入れ替わりうるため，id の昇順で順序を固定する（Issue #165）
 */
export function orderMatchesNewestFirst<
  T extends { order(column: 'date' | 'match_no' | 'id', options: { ascending: boolean }): T },
>(query: T): T {
  return query
    .order('date', { ascending: false })
    .order('match_no', { ascending: false })
    .order('id', { ascending: true });
}
