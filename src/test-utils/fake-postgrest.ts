import { createClient, type SupabaseClient } from '@supabase/supabase-js';

import type { Database } from '@/types/database';

type Row = Record<string, unknown>;

type FakePostgrestOptions = {
  /** テーブル名 -> 行（リクエストのたびに参照するため，途中で書き換えると次の取得に反映される） */
  tables: Record<string, Row[]>;
  /** 1 回の応答で返す行数の上限（PostgREST の max_rows） */
  maxRows: number;
  /** 応答を作った後に呼ばれる（取得の途中の増減を再現するのに使う） */
  onResponse?: (table: string) => void;
  /** この回数目のリクエストを 400 で失敗させる（1 始まり） */
  failOnRequest?: number;
};

const compare = (a: unknown, b: unknown): number => (a === b ? 0 : (a as string) < (b as string) ? -1 : 1);

const CONDITIONS: Record<string, (value: unknown, operand: string) => boolean> = {
  eq: (value, operand) => String(value) === operand,
  gt: (value, operand) => String(value) > operand,
  gte: (value, operand) => String(value) >= operand,
  lte: (value, operand) => String(value) <= operand,
  // in.(a,b)（引用符が要る値には対応しない）
  in: (value, operand) => operand.slice(1, -1).split(',').includes(String(value)),
};

const RESERVED_PARAMS = ['select', 'order', 'limit', 'offset'];

/**
 * 行数の上限（max_rows）で黙って切り捨てる PostgREST を再現したクライアントを作る（読み取りのみ）。
 * 共通モック（supabase-mock）は絞り込み・並び順・上限を適用しないため，全件を取得できるかの確認にはこちらを使う。
 * 列の選択（select）は適用せず，行をそのまま返す
 */
export function createFakePostgrestClient({
  tables,
  maxRows,
  onResponse,
  failOnRequest,
}: FakePostgrestOptions): SupabaseClient<Database> {
  let requestCount = 0;
  const fakeFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    requestCount += 1;
    if (requestCount === failOnRequest) return Response.json({ message: 'fail' }, { status: 400 });

    const url = new URL(String(input));
    const table = url.pathname.split('/').pop()!;

    let rows = [...(tables[table] ?? [])];
    for (const [column, condition] of url.searchParams) {
      if (RESERVED_PARAMS.includes(column)) continue;
      const [, operator, operand] = /^(\w+)\.(.*)$/.exec(condition)!;
      const matches = CONDITIONS[operator];
      if (!matches) throw new Error(`未対応の条件: ${column}=${condition}`);
      rows = rows.filter((row) => matches(row[column], operand));
    }

    const orders = (url.searchParams.get('order') ?? '').split(',').filter(Boolean);
    rows.sort((a, b) => {
      for (const order of orders) {
        const [column, direction] = order.split('.');
        const result = compare(a[column], b[column]);
        if (result !== 0) return direction === 'desc' ? -result : result;
      }
      return 0;
    });

    const offset = Number(url.searchParams.get('offset') ?? 0);
    const limit = Math.min(Number(url.searchParams.get('limit') ?? maxRows), maxRows);
    const page = rows.slice(offset, offset + limit);

    const wantsCount = (new Headers(init?.headers).get('Prefer') ?? '').includes('count=exact');
    const range = page.length > 0 ? `${offset}-${offset + page.length - 1}` : '*';
    const response = Response.json(page, {
      headers: { 'Content-Range': `${range}/${wantsCount ? rows.length : '*'}` },
    });
    onResponse?.(table);
    return response;
  };
  return createClient<Database>('http://supabase.test', 'test-key', { global: { fetch: fakeFetch } });
}
