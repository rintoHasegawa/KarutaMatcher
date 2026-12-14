import { describe, expect, test } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { createMockSupabaseClient } from '@/test-utils/supabase-mock';
import type { Database } from '@/types/database';

import { fetchOrgPlayerRefs, fetchPlayerRankMap } from './player';

/**
 * 仕様（SPEC_02「マルチテナント」）:
 * RLS は所属するどのかるた会の行も通すため，クエリを対象かるた会の org_id で絞り込む．
 * 対戦保存時の級の補完で，別の会の選手の級を拾わない．
 */
function asClient(mock: ReturnType<typeof createMockSupabaseClient>) {
  return mock as unknown as SupabaseClient<Database>;
}

describe('fetchPlayerRankMap', () => {
  test('指定したかるた会と選手 ID 群で絞り込み，選手 ID → 級のマップを返す', async () => {
    const mock = createMockSupabaseClient({
      tables: { players: [{ data: [{ id: 'p1', rank: 'A' }, { id: 'p2', rank: 'C' }] }] },
    });

    const map = await fetchPlayerRankMap(asClient(mock), 'org-A', ['p1', 'p2']);

    expect(map).toEqual({ p1: 'A', p2: 'C' });
    expect(mock.calls.players.eq).toContainEqual(['org_id', 'org-A']);
    expect(mock.calls.players.in).toContainEqual(['id', ['p1', 'p2']]);
  });

  test('別の会の選手（絞り込みで返らない ID）はマップに含めない', async () => {
    const mock = createMockSupabaseClient({
      tables: { players: [{ data: [{ id: 'p1', rank: 'B' }] }] },
    });

    const map = await fetchPlayerRankMap(asClient(mock), 'org-A', ['p1', 'other-org-player']);

    expect(map).toEqual({ p1: 'B' });
    expect(map).not.toHaveProperty('other-org-player');
  });

  test('選手 ID が空なら問い合わせずに空マップを返す', async () => {
    const mock = createMockSupabaseClient();

    const map = await fetchPlayerRankMap(asClient(mock), 'org-A', []);

    expect(map).toEqual({});
    expect(mock.from).not.toHaveBeenCalled();
  });

  test('取得結果が無い（data が null）なら空マップを返す', async () => {
    const mock = createMockSupabaseClient({
      tables: { players: [{ data: null, error: { message: 'fail' } }] },
    });

    const map = await fetchPlayerRankMap(asClient(mock), 'org-A', ['p1']);

    expect(map).toEqual({});
  });
});

/**
 * 仕様（SPEC_02「マルチテナント」）: 入力で受け取る選手 ID は，対象かるた会の org_id で確かめる．
 * 新規作成では削除済みを弾き，既存の対戦の更新では許すため，削除済みかを区別して返す．
 */
describe('fetchOrgPlayerRefs', () => {
  test('指定したかるた会と選手 ID 群で絞り込み，ID → { rank, deleted } のマップを返す', async () => {
    const mock = createMockSupabaseClient({
      tables: {
        players: [
          {
            data: [
              { id: 'p1', rank: 'A', deleted_at: null },
              { id: 'p2', rank: 'C', deleted_at: '2026-01-01T00:00:00Z' },
            ],
          },
        ],
      },
    });

    const { players, error } = await fetchOrgPlayerRefs(asClient(mock), 'org-A', ['p1', 'p2']);

    expect(error).toBeNull();
    expect(players.get('p1')).toEqual({ rank: 'A', deleted: false });
    expect(players.get('p2')).toEqual({ rank: 'C', deleted: true });
    expect(mock.calls.players.eq).toContainEqual(['org_id', 'org-A']);
    expect(mock.calls.players.in).toContainEqual(['id', ['p1', 'p2']]);
    // 削除済みも含めて取得する（deleted_at で絞り込まない）
    expect(mock.calls.players.is).toBeUndefined();
  });

  test('別の会の選手（絞り込みで返らない ID）はマップに含めない', async () => {
    const mock = createMockSupabaseClient({
      tables: { players: [{ data: [{ id: 'p1', rank: 'B', deleted_at: null }] }] },
    });

    const { players } = await fetchOrgPlayerRefs(asClient(mock), 'org-A', ['p1', 'other-org-player']);

    expect(players.has('p1')).toBe(true);
    expect(players.has('other-org-player')).toBe(false);
  });

  test('重複した選手 ID は 1 つにまとめて 1 回で問い合わせる', async () => {
    const mock = createMockSupabaseClient({
      tables: { players: [{ data: [{ id: 'p1', rank: 'B', deleted_at: null }] }] },
    });

    await fetchOrgPlayerRefs(asClient(mock), 'org-A', ['p1', 'p1', 'p2', 'p1']);

    expect(mock.from).toHaveBeenCalledTimes(1);
    expect(mock.calls.players.in).toEqual([['id', ['p1', 'p2']]]);
  });

  test('選手 ID が空なら問い合わせずに空マップを返す', async () => {
    const mock = createMockSupabaseClient();

    const { players, error } = await fetchOrgPlayerRefs(asClient(mock), 'org-A', []);

    expect(players.size).toBe(0);
    expect(error).toBeNull();
    expect(mock.from).not.toHaveBeenCalled();
  });

  test('取得でエラーなら error を返し，マップは空', async () => {
    const mock = createMockSupabaseClient({
      tables: { players: [{ data: null, error: { message: 'fail' } }] },
    });

    const { players, error } = await fetchOrgPlayerRefs(asClient(mock), 'org-A', ['p1']);

    expect(error).toEqual({ message: 'fail' });
    expect(players.size).toBe(0);
  });
});
