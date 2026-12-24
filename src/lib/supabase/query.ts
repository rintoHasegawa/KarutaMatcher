import type { PostgrestError } from '@supabase/supabase-js';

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

/** 全件取得の 1 ページ分の応答．count は残りの件数（`{ count: 'exact' }` を付けた取得で返る） */
type PageResponse<Row> = { data: Row[] | null; error: PostgrestError | null; count: number | null };

/** id の順に読み進められるクエリ */
type IdPagedQuery<Row> = PromiseLike<PageResponse<Row>> & {
  order(column: 'id', options: { ascending: boolean }): IdPagedQuery<Row>;
  gt(column: 'id', value: string): IdPagedQuery<Row>;
};

/**
 * 条件に合う行を全件取得する共通ヘルパー（結果は id の昇順）。
 * PostgREST は 1 回の応答を max_rows 行で黙って切り捨てるため，残りが無くなるまで続きを取得する。
 * 位置（range）ではなく直前の id より後ろを読むので，途中で行が増減しても，ほかの行が重複・欠落しない
 *
 * @param buildQuery - ページごとに新しいクエリを作る関数．select に id 列と `{ count: 'exact' }` を必ず含め，
 *   並び順は付けない（count が無いと続きの有無が分からず，1 ページで終わる）
 * @returns 途中で失敗した場合は，不完全な結果を使わないよう data を null にして error を返す
 */
export async function fetchAllRows<Row extends { id: string }>(
  buildQuery: () => IdPagedQuery<Row>,
): Promise<{ data: Row[]; error: null } | { data: null; error: PostgrestError }> {
  const rows: Row[] = [];
  for (;;) {
    let query = buildQuery().order('id', { ascending: true });
    if (rows.length > 0) query = query.gt('id', rows[rows.length - 1].id);

    const { data, error, count } = await query;
    if (error) return { data: null, error };
    const page = data ?? [];
    for (const row of page) rows.push(row);
    // count は「直前の id より後ろ」の件数なので，このページで足りていれば続きは無い
    if (page.length === 0 || page.length >= (count ?? 0)) return { data: rows, error: null };
  }
}

/** {@link orderMatchesNewestFirst} と同じ順（日付・試合番号の降順，id の昇順）に，取得済みの対戦を並べる比較関数 */
export function compareMatchesNewestFirst(
  a: { date: string; match_no: number; id: string },
  b: { date: string; match_no: number; id: string },
): number {
  if (a.date !== b.date) return a.date < b.date ? 1 : -1;
  if (a.match_no !== b.match_no) return b.match_no - a.match_no;
  if (a.id === b.id) return 0;
  return a.id < b.id ? -1 : 1;
}
