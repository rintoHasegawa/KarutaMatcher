// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, test, vi } from 'vitest';

import type { Database } from '@/types/database';

import { deleteTeamMatchIfEmpty } from './team-match';

/**
 * count を返す問い合わせと delete を記録する簡易モック（共通モックは count を返さないため個別に作る）
 */
function createClient(count: number | null, countError: { message: string } | null = null) {
  const deleteEq = vi.fn();
  const deleteBuilder = {
    eq: vi.fn((...args: unknown[]) => {
      deleteEq(...args);
      return deleteBuilder;
    }),
    then: (resolve: (v: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve),
  };
  const remove = vi.fn(() => deleteBuilder);
  const countBuilder = {
    select: vi.fn(() => countBuilder),
    eq: vi.fn(() => countBuilder),
    then: (resolve: (v: unknown) => unknown) => Promise.resolve({ count, error: countError }).then(resolve),
  };
  const from = vi.fn((table: string) => (table === 'matches' ? countBuilder : { delete: remove }));
  return { client: { from } as unknown as SupabaseClient<Database>, remove, deleteEq, countBuilder };
}

describe('deleteTeamMatchIfEmpty', () => {
  test('ペアが残っていれば団体戦を消さない', async () => {
    const { client, remove } = createClient(2);
    expect(await deleteTeamMatchIfEmpty(client, 'org-1', 'team-1')).toBeNull();
    expect(remove).not.toHaveBeenCalled();
  });

  test('ペアが 0 組なら，この会の団体戦を消す', async () => {
    const { client, remove, deleteEq, countBuilder } = createClient(0);
    expect(await deleteTeamMatchIfEmpty(client, 'org-1', 'team-1')).toBeNull();
    expect(countBuilder.eq).toHaveBeenCalledWith('team_match_id', 'team-1');
    expect(countBuilder.eq).toHaveBeenCalledWith('org_id', 'org-1');
    expect(remove).toHaveBeenCalledTimes(1);
    expect(deleteEq).toHaveBeenCalledWith('id', 'team-1');
    expect(deleteEq).toHaveBeenCalledWith('org_id', 'org-1');
  });

  test('数えるのに失敗したらエラーを返し，消さない', async () => {
    const { client, remove } = createClient(null, { message: 'fail' });
    expect(await deleteTeamMatchIfEmpty(client, 'org-1', 'team-1')).toEqual({ message: 'fail' });
    expect(remove).not.toHaveBeenCalled();
  });
});
