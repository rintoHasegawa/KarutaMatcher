// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, test } from 'vitest';

import { createFakePostgrestClient } from '@/test-utils/fake-postgrest';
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

/**
 * 新しい順（日付・試合番号の降順，id の昇順）に並んだ行を作る（2026-01-31 から 1 日ずつさかのぼる 31 日分）．
 * id の順（続きを読む順）と新しい順が食い違うよう，id の先頭はペアの番号，続きは散らした番号にする
 */
function buildSlots(count: number, pairsPerMatch = 5) {
  const matchesPerDay = Math.ceil(count / pairsPerMatch / 31);
  return Array.from({ length: count }, (_, i) => {
    const matchIndex = Math.floor(i / pairsPerMatch);
    const day = 31 - Math.floor(matchIndex / matchesPerDay);
    return {
      id: `${i % pairsPerMatch}-${String((i * 7919) % 100003).padStart(6, '0')}`,
      org_id: 'org-A',
      date: `2026-01-${String(day).padStart(2, '0')}`,
      match_no: matchesPerDay - (matchIndex % matchesPerDay),
    };
  });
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
    const newestFirst = [
      { id: 'm5', org_id: 'org-A', date: '2026-04-02', match_no: 1 },
      { id: 'm1', org_id: 'org-A', date: '2026-04-01', match_no: 10 },
      { id: 'm2', org_id: 'org-A', date: '2026-04-01', match_no: 2 },
      { id: 'm4', org_id: 'org-A', date: '2026-04-01', match_no: 2 },
      { id: 'm3', org_id: 'org-A', date: '1999-12-31', match_no: 3 },
    ];
    const other = { id: 'm0', org_id: 'org-B', date: '2026-04-01', match_no: 1 };
    const client = createFakePostgrestClient({ tables: { matches: [other, ...newestFirst].reverse() }, maxRows: 1000 });

    expect(await fetchOrgMatches(client, 'org-A')).toEqual({ matches: newestFirst, error: null });
  });

  test('1 回の応答の上限（1,000 行）を超えても，全件を新しい順で返す', async () => {
    const newestFirst = buildSlots(2500);
    const client = createFakePostgrestClient({ tables: { matches: newestFirst.toReversed() }, maxRows: 1000 });

    const { matches, error } = await fetchOrgMatches(client, 'org-A');

    expect(error).toBeNull();
    expect(matches?.map((m) => m.id)).toEqual(newestFirst.map((m) => m.id));
  });

  test('続きの取得でも期間の絞り込みを保つ', async () => {
    const rows = buildSlots(2500);
    const range = { dateFrom: '2026-01-05', dateTo: '2026-01-20' };
    const expected = rows.filter((m) => m.date >= range.dateFrom && m.date <= range.dateTo);
    expect(expected.length).toBeGreaterThan(1000);
    const client = createFakePostgrestClient({ tables: { matches: rows }, maxRows: 1000 });

    const { matches } = await fetchOrgMatches(client, 'org-A', range);

    expect(matches?.map((m) => m.id)).toEqual(expected.map((m) => m.id));
  });

  test('続きの取得に失敗したら，途中までの結果を返さずエラーを返す', async () => {
    const client = createFakePostgrestClient({ tables: { matches: buildSlots(1500) }, maxRows: 1000, failOnRequest: 2 });

    const { matches, error } = await fetchOrgMatches(client, 'org-A');

    expect(matches).toBeNull();
    expect(error?.message).toBe('fail');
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
  test('かるた会で絞り込み，日付・試合番号の降順で返す．id は結果に含めず，期間が無ければ絞り込まない', async () => {
    const match_rests = [
      { id: 'r1', org_id: 'org-A', player_id: 'p1', date: '1999-12-31', match_no: 1 },
      { id: 'r2', org_id: 'org-A', player_id: 'p2', date: '2026-04-01', match_no: 2 },
      { id: 'r3', org_id: 'org-B', player_id: 'p9', date: '2026-04-01', match_no: 3 },
      { id: 'r4', org_id: 'org-A', player_id: 'p3', date: '2026-04-01', match_no: 10 },
    ];
    const client = createFakePostgrestClient({ tables: { match_rests }, maxRows: 1000 });

    expect(await fetchOrgRests(client, 'org-A')).toEqual({
      rests: [
        { player_id: 'p3', date: '2026-04-01', match_no: 10 },
        { player_id: 'p2', date: '2026-04-01', match_no: 2 },
        { player_id: 'p1', date: '1999-12-31', match_no: 1 },
      ],
      error: null,
    });
  });

  test('1 回の応答の上限（1,000 行）を超えても，全件を新しい順で返す', async () => {
    const newestFirst = buildSlots(2500, 1).map((slot, i) => ({ ...slot, player_id: `p${i}` }));
    const client = createFakePostgrestClient({ tables: { match_rests: newestFirst.toReversed() }, maxRows: 1000 });

    const { rests, error } = await fetchOrgRests(client, 'org-A');

    expect(error).toBeNull();
    expect(rests).toEqual(newestFirst.map(({ player_id, date, match_no }) => ({ player_id, date, match_no })));
  });

  test('続きの取得に失敗したら，途中までの結果を返さずエラーを返す', async () => {
    const match_rests = buildSlots(1500, 1);
    const client = createFakePostgrestClient({ tables: { match_rests }, maxRows: 1000, failOnRequest: 2 });

    const { rests, error } = await fetchOrgRests(client, 'org-A');

    expect(rests).toBeNull();
    expect(error?.message).toBe('fail');
  });

  test('dateFrom の日を含めて，それ以降に絞り込む', async () => {
    const mock = createMockSupabaseClient({ tables: { match_rests: [{ data: [] }] } });

    await fetchOrgRests(asClient(mock), 'org-A', { dateFrom: '2026-01-01' });

    expect(mock.calls.match_rests.gte).toEqual([['date', '2026-01-01']]);
    expect(mock.calls.match_rests.lte).toBeUndefined();
  });

  test('dateFrom・dateTo の日をどちらも含めて絞り込む', async () => {
    const match_rests = ['2026-03-31', '2026-04-01', '2026-04-30', '2026-05-01'].map((date, i) => ({
      id: `r${i}`, org_id: 'org-A', player_id: 'p1', date, match_no: 1,
    }));
    const client = createFakePostgrestClient({ tables: { match_rests }, maxRows: 1000 });
    const dates = async (range: Parameters<typeof fetchOrgRests>[2]) =>
      (await fetchOrgRests(client, 'org-A', range)).rests!.map((r) => r.date);

    expect(await dates({ dateFrom: '2026-04-01', dateTo: '2026-04-30' })).toEqual(['2026-04-30', '2026-04-01']);
    expect(await dates({ dateTo: '2026-04-01' })).toEqual(['2026-04-01', '2026-03-31']);
  });

  test('取得に失敗したらエラーを返す', async () => {
    const error = { message: 'fail' };
    const mock = createMockSupabaseClient({ tables: { match_rests: [{ data: null, error }] } });
    expect(await fetchOrgRests(asClient(mock), 'org-A')).toEqual({ rests: null, error });
  });
});
