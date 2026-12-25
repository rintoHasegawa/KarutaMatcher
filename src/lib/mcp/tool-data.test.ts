// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, test } from 'vitest';

import { MCP_MAX_HEAD_TO_HEAD } from '@/constants/mcp';
import { createMockSupabaseClient } from '@/test-utils/supabase-mock';
import type { Database } from '@/types/database';

import { getStatistics, isOrgPlayer, McpDataError, resolveOrgRole } from './tool-data';

/**
 * 仕様（TECH_01「かるた会の境界」「ツールの引数と結果」）:
 * - かるた会 ID は UUID の形か・memberships で所属しているかを確かめる
 * - 選手 ID はその会の選手か確かめる
 * - get_statistics は player_id を指定したときだけ直接対決（最大 50 人）と級別勝率を付ける
 */
function asClient(mock: ReturnType<typeof createMockSupabaseClient>) {
  return mock as unknown as SupabaseClient<Database>;
}

const ORG_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const PLAYER_ID = '22222222-3333-4444-8555-666666666666';

describe('resolveOrgRole', () => {
  test('UUID の形でなければ問い合わせずに null', async () => {
    const mock = createMockSupabaseClient();

    expect(await resolveOrgRole(asClient(mock), 'user-1', 'org-A')).toBeNull();
    expect(mock.from).not.toHaveBeenCalled();
  });

  test('所属していれば自分の権限を返す（ユーザーとかるた会で絞り込む）', async () => {
    const mock = createMockSupabaseClient({ tables: { memberships: [{ data: { role: 'viewer' } }] } });

    expect(await resolveOrgRole(asClient(mock), 'user-1', ORG_ID)).toBe('viewer');
    expect(mock.calls.memberships.eq).toContainEqual(['user_id', 'user-1']);
    expect(mock.calls.memberships.eq).toContainEqual(['org_id', ORG_ID]);
  });

  test('所属していなければ null', async () => {
    const mock = createMockSupabaseClient({ tables: { memberships: [{ data: null, error: { message: 'no rows' } }] } });

    expect(await resolveOrgRole(asClient(mock), 'user-1', ORG_ID)).toBeNull();
  });
});

describe('isOrgPlayer', () => {
  test('UUID の形でなければ問い合わせずに false', async () => {
    const mock = createMockSupabaseClient();

    expect(await isOrgPlayer(asClient(mock), ORG_ID, 'x,or(1=1)')).toBe(false);
    expect(mock.from).not.toHaveBeenCalled();
  });

  test('その会の選手なら true（かるた会と ID で絞り込む）', async () => {
    const mock = createMockSupabaseClient({ tables: { players: [{ data: { id: PLAYER_ID } }] } });

    expect(await isOrgPlayer(asClient(mock), ORG_ID, PLAYER_ID)).toBe(true);
    expect(mock.calls.players.eq).toContainEqual(['org_id', ORG_ID]);
    expect(mock.calls.players.eq).toContainEqual(['id', PLAYER_ID]);
  });

  test('別の会の選手なら false', async () => {
    const mock = createMockSupabaseClient({ tables: { players: [{ data: null }] } });

    expect(await isOrgPlayer(asClient(mock), ORG_ID, PLAYER_ID)).toBe(false);
  });

  test('DB のエラーは McpDataError（呼び出し側で定型文にする）', async () => {
    const mock = createMockSupabaseClient({ tables: { players: [{ data: null, error: { message: 'boom' } }] } });

    await expect(isOrgPlayer(asClient(mock), ORG_ID, PLAYER_ID)).rejects.toBeInstanceOf(McpDataError);
  });
});

describe('getStatistics', () => {
  const page = { limit: 50, offset: 0, status: 'all' as const };

  test('指定した選手が期間内に対戦していなければ player は null', async () => {
    const mock = createMockSupabaseClient({
      tables: {
        matches: [{ data: [] }],
        players: [{ data: [{ id: PLAYER_ID, name: 'A', name_kana: 'えー', rank: 'A', is_active: true, deleted_at: null }] }],
      },
    });

    expect(await getStatistics(asClient(mock), ORG_ID, { ...page, playerId: PLAYER_ID })).toEqual({ player: null });
  });

  test(`直接対決は最大 ${MCP_MAX_HEAD_TO_HEAD} 人まで返し，全体の人数を head_to_head_total に入れる`, async () => {
    const opponents = Array.from({ length: MCP_MAX_HEAD_TO_HEAD + 5 }, (_, i) => ({
      id: `o-${i}`,
      name: `相手${i}`,
      name_kana: `あいて${i}`,
      rank: 'B',
      is_active: true,
      deleted_at: null,
    }));
    const players = [{ id: PLAYER_ID, name: 'A', name_kana: 'えー', rank: 'A', is_active: true, deleted_at: null }, ...opponents];
    const matches = opponents.map((o, i) => ({
      id: `m-${i}`,
      date: '2026-04-01',
      match_no: i + 1,
      player1_id: PLAYER_ID,
      player2_id: o.id,
      winner_id: PLAYER_ID,
      player1_rank: 'A',
      player2_rank: 'B',
    }));
    const mock = createMockSupabaseClient({ tables: { matches: [{ data: matches }], players: [{ data: players }] } });

    const result = (await getStatistics(asClient(mock), ORG_ID, { ...page, playerId: PLAYER_ID })) as {
      player: { head_to_head: unknown[]; head_to_head_total: number; matches_played: number };
    };

    expect(result.player.head_to_head).toHaveLength(MCP_MAX_HEAD_TO_HEAD);
    expect(result.player.head_to_head_total).toBe(MCP_MAX_HEAD_TO_HEAD + 5);
    expect(result.player.matches_played).toBe(MCP_MAX_HEAD_TO_HEAD + 5);
  });

  test('大文字で渡された player_id も同じ選手として扱う（DB の UUID は小文字で返る）', async () => {
    const playerId = 'abcdef00-3333-4444-8555-666666666666';
    const mock = createMockSupabaseClient({
      tables: {
        matches: [
          {
            data: [
              {
                id: 'm-1',
                date: '2026-04-01',
                match_no: 1,
                player1_id: playerId,
                player2_id: 'o-1',
                winner_id: playerId,
                player1_rank: 'A',
                player2_rank: 'B',
              },
            ],
          },
        ],
        players: [
          {
            data: [
              { id: playerId, name: 'A', name_kana: 'えー', rank: 'A', is_active: true, deleted_at: null },
              { id: 'o-1', name: 'B', name_kana: 'びー', rank: 'B', is_active: true, deleted_at: null },
            ],
          },
        ],
      },
    });

    expect(await getStatistics(asClient(mock), ORG_ID, { ...page, playerId: playerId.toUpperCase() })).toMatchObject({
      player: { player_id: playerId, matches_played: 1, wins: 1 },
    });
  });

  test('DB のエラーは McpDataError', async () => {
    const mock = createMockSupabaseClient({ tables: { matches: [{ data: null, error: { message: 'boom' } }] } });

    await expect(getStatistics(asClient(mock), ORG_ID, page)).rejects.toBeInstanceOf(McpDataError);
  });
});
