// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, test } from 'vitest';

import { createMockSupabaseClient } from '@/test-utils/supabase-mock';
import type { Database } from '@/types/database';

import { fetchNextMatchNo } from './match';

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
