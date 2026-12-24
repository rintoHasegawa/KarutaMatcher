// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, test } from 'vitest';

import { createMockSupabaseClient } from '@/test-utils/supabase-mock';
import type { Database } from '@/types/database';

import { fetchNextMatchNo, fetchOrgMatches, fetchOrgRests } from './match';

/**
 * 仕様（TECH_01「ツールの引数と結果」get_next_match_number，SPEC_02「マルチテナント」）:
 * 指定日の次の試合番号（その日の最大の試合番号 + 1．対戦が無ければ 1）．対象かるた会の org_id で絞り込む．
 * 試合番号 API と MCP で共通に使う．
 */
function asClient(mock: ReturnType<typeof createMockSupabaseClient>) {
  return mock as unknown as SupabaseClient<Database>;
}

describe('fetchNextMatchNo', () => {
  test('その日の最大の試合番号 + 1 を返し，かるた会と日付で絞り込む', async () => {
    const mock = createMockSupabaseClient({ tables: { matches: [{ data: [{ match_no: 4 }] }] } });

    const result = await fetchNextMatchNo(asClient(mock), 'org-A', '2026-04-01');

    expect(result).toEqual({ matchNo: 5, error: null });
    expect(mock.calls.matches.eq).toContainEqual(['org_id', 'org-A']);
    expect(mock.calls.matches.eq).toContainEqual(['date', '2026-04-01']);
    // 最大の試合番号を取るため，試合番号の降順で 1 件
    expect(mock.calls.matches.order).toContainEqual(['match_no', { ascending: false }]);
    expect(mock.calls.matches.limit).toContainEqual([1]);
  });

  test('その日の対戦が無ければ 1', async () => {
    const mock = createMockSupabaseClient({ tables: { matches: [{ data: [] }] } });

    expect(await fetchNextMatchNo(asClient(mock), 'org-A', '2026-04-01')).toEqual({ matchNo: 1, error: null });
  });

  test('取得に失敗したら matchNo は null でエラーを返す', async () => {
    const error = { message: 'fail' };
    const mock = createMockSupabaseClient({ tables: { matches: [{ data: null, error }] } });

    const result = await fetchNextMatchNo(asClient(mock), 'org-A', '2026-04-01');

    expect(result.matchNo).toBeNull();
    expect(result.error).toEqual(error);
  });
});

/** 仕様: 対象かるた会の対戦・休みを新しい順に取得する．期間は両端を含み，指定が無ければ絞り込まない */
describe('fetchOrgMatches', () => {
  test('かるた会で絞り込み，日付降順 → 試合番号降順 → id 昇順で返す．期間が無ければ絞り込まない', async () => {
    const rows = [{ id: 'm2' }, { id: 'm1' }];
    const mock = createMockSupabaseClient({ tables: { matches: [{ data: rows }] } });

    expect(await fetchOrgMatches(asClient(mock), 'org-A')).toEqual({ matches: rows, error: null });
    expect(mock.calls.matches.eq).toEqual([['org_id', 'org-A']]);
    expect(mock.calls.matches.order).toEqual([
      ['date', { ascending: false }],
      ['match_no', { ascending: false }],
      ['id', { ascending: true }],
    ]);
    expect(mock.calls.matches.gte).toBeUndefined();
    expect(mock.calls.matches.lte).toBeUndefined();
  });

  test.each([
    { range: { dateFrom: '2026-01-01', dateTo: '2026-01-31' }, gte: [['date', '2026-01-01']], lte: [['date', '2026-01-31']] },
    { range: { dateFrom: '2026-01-01' }, gte: [['date', '2026-01-01']], lte: undefined },
    { range: { dateFrom: null, dateTo: '2026-01-31' }, gte: undefined, lte: [['date', '2026-01-31']] },
  ])('指定した側だけを，その日を含めて絞り込む（$range）', async ({ range, gte, lte }) => {
    const mock = createMockSupabaseClient({ tables: { matches: [{ data: [] }] } });

    await fetchOrgMatches(asClient(mock), 'org-A', range);

    expect(mock.calls.matches.gte).toEqual(gte);
    expect(mock.calls.matches.lte).toEqual(lte);
  });

  test('取得に失敗したらエラーを返す', async () => {
    const error = { message: 'fail' };
    const mock = createMockSupabaseClient({ tables: { matches: [{ data: null, error }] } });
    expect(await fetchOrgMatches(asClient(mock), 'org-A')).toEqual({ matches: null, error });
  });
});

describe('fetchOrgRests', () => {
  test('かるた会で絞り込み，日付・試合番号の降順で返す．期間が無ければ絞り込まない', async () => {
    const rows = [{ player_id: 'p1', date: '2026-04-01', match_no: 2 }];
    const mock = createMockSupabaseClient({ tables: { match_rests: [{ data: rows }] } });

    expect(await fetchOrgRests(asClient(mock), 'org-A')).toEqual({ rests: rows, error: null });
    expect(mock.calls.match_rests.select).toEqual([['player_id, date, match_no']]);
    expect(mock.calls.match_rests.eq).toEqual([['org_id', 'org-A']]);
    expect(mock.calls.match_rests.order).toEqual([
      ['date', { ascending: false }],
      ['match_no', { ascending: false }],
    ]);
    expect(mock.calls.match_rests.gte).toBeUndefined();
  });

  test('dateFrom の日を含めて，それ以降に絞り込む', async () => {
    const mock = createMockSupabaseClient({ tables: { match_rests: [{ data: [] }] } });

    await fetchOrgRests(asClient(mock), 'org-A', { dateFrom: '2026-01-01' });

    expect(mock.calls.match_rests.gte).toEqual([['date', '2026-01-01']]);
    expect(mock.calls.match_rests.lte).toBeUndefined();
  });

  test('取得に失敗したらエラーを返す', async () => {
    const error = { message: 'fail' };
    const mock = createMockSupabaseClient({ tables: { match_rests: [{ data: null, error }] } });
    expect(await fetchOrgRests(asClient(mock), 'org-A')).toEqual({ rests: null, error });
  });
});
