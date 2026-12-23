// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, test } from 'vitest';

import { createMockSupabaseClient } from '@/test-utils/supabase-mock';
import type { Database } from '@/types/database';

import { fetchOrgStatistics } from './statistics';

/**
 * 仕様（TECH_01「ファイル配置」fetchOrgStatistics，SPEC_02「マルチテナント」）:
 * 統計 API と MCP の get_statistics で同じ結果にする．対戦・選手とも対象かるた会の org_id で絞り込む．
 * 期間（日付の開始・終了．どちらも含む），選手の状態（active / inactive / それ以外は全員．既定は全員）で絞り込む．
 */
function asClient(mock: ReturnType<typeof createMockSupabaseClient>) {
  return mock as unknown as SupabaseClient<Database>;
}

const players = [
  { id: 'p1', name: 'A', name_kana: 'えー', rank: 'A', is_active: true, deleted_at: null, grade_options: null },
  { id: 'p2', name: 'B', name_kana: 'びー', rank: 'B', is_active: true, deleted_at: null, grade_options: null },
];
const matches = [
  { id: 'm1', date: '2026-04-01', match_no: 1, player1_id: 'p1', player2_id: 'p2', winner_id: 'p1', player1_rank: 'A', player2_rank: 'B' },
  { id: 'm2', date: '2026-04-02', match_no: 1, player1_id: 'p1', player2_id: 'p2', winner_id: null, player1_rank: 'A', player2_rank: 'B' },
];

describe('fetchOrgStatistics', () => {
  test('対戦・選手をかるた会で絞り込み，選手ごとの統計を計算する', async () => {
    const mock = createMockSupabaseClient({ tables: { matches: [{ data: matches }], players: [{ data: players }] } });

    const { statistics, error } = await fetchOrgStatistics(asClient(mock), 'org-A');

    expect(error).toBeNull();
    const p1 = statistics!.find((s) => s.playerId === 'p1')!;
    expect(p1).toMatchObject({ matchesPlayed: 2, wins: 1, losses: 0, unrecorded: 1 });
    expect(mock.calls.matches.eq).toContainEqual(['org_id', 'org-A']);
    expect(mock.calls.players.eq).toContainEqual(['org_id', 'org-A']);
  });

  test('既定は全員（is_active で絞り込まない）', async () => {
    const mock = createMockSupabaseClient({ tables: { matches: [{ data: [] }], players: [{ data: [] }] } });

    await fetchOrgStatistics(asClient(mock), 'org-A');

    expect((mock.calls.players.eq ?? []).filter((c) => c[0] === 'is_active')).toEqual([]);
  });

  test.each([
    ['active', true],
    ['inactive', false],
  ] as const)('activeFilter=%s なら is_active=%s で絞り込む', async (activeFilter, value) => {
    const mock = createMockSupabaseClient({ tables: { matches: [{ data: [] }], players: [{ data: [] }] } });

    await fetchOrgStatistics(asClient(mock), 'org-A', { activeFilter });

    expect(mock.calls.players.eq).toContainEqual(['is_active', value]);
  });

  test('期間を指定すると対戦を開始日以上・終了日以下で絞り込む', async () => {
    const mock = createMockSupabaseClient({ tables: { matches: [{ data: [] }], players: [{ data: [] }] } });

    await fetchOrgStatistics(asClient(mock), 'org-A', { dateFrom: '2026-04-01', dateTo: '2026-04-30' });

    expect(mock.calls.matches.gte).toContainEqual(['date', '2026-04-01']);
    expect(mock.calls.matches.lte).toContainEqual(['date', '2026-04-30']);
  });

  test('期間を指定しなければ日付で絞り込まない', async () => {
    const mock = createMockSupabaseClient({ tables: { matches: [{ data: [] }], players: [{ data: [] }] } });

    await fetchOrgStatistics(asClient(mock), 'org-A');

    expect(mock.calls.matches.gte).toBeUndefined();
    expect(mock.calls.matches.lte).toBeUndefined();
  });

  test('対戦の取得に失敗したら選手を読まずにエラーを返す', async () => {
    const mock = createMockSupabaseClient({ tables: { matches: [{ data: null, error: { message: 'fail' } }] } });

    const result = await fetchOrgStatistics(asClient(mock), 'org-A');

    expect(result.statistics).toBeNull();
    expect(result.error).toEqual({ message: 'fail' });
    expect(mock.from.mock.calls.map((c) => c[0])).not.toContain('players');
  });

  test('選手の取得に失敗したらエラーを返す', async () => {
    const mock = createMockSupabaseClient({
      tables: { matches: [{ data: [] }], players: [{ data: null, error: { message: 'fail2' } }] },
    });

    const result = await fetchOrgStatistics(asClient(mock), 'org-A');

    expect(result).toEqual({ statistics: null, error: { message: 'fail2' } });
  });
});
