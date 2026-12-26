// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { createMockSupabaseClient, type QueryResult } from '@/test-utils/supabase-mock';
import type { Database } from '@/types/database';

const getUserById = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({ auth: { admin: { getUserById } } })),
}));

import { resolveMemberNames } from './member';

function resolve(result: QueryResult, userIds: string[]) {
  const client = createMockSupabaseClient({ rpcs: { list_member_player_names: result } });
  return {
    client,
    names: resolveMemberNames(client as unknown as SupabaseClient<Database>, 'org-1', userIds),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  getUserById.mockImplementation(async (id: string) =>
    id === 'gone'
      ? { data: { user: null }, error: { message: 'not found' } }
      : {
          data: { user: { email: `${id}-mail@example.com`, user_metadata: { full_name: '氏名', name: '名' } } },
          error: null,
        },
  );
});

describe('resolveMemberNames', () => {
  test('選手名を使い，未設定・会から外れた人はメールの @ より前（Google の氏名は使わない），退会済みは含めない', async () => {
    const { client, names } = resolve(
      {
        data: [
          { user_id: 'linked', player_name: '山田' },
          { user_id: 'unlinked', player_name: null },
        ],
      },
      ['linked', 'unlinked', 'left', 'gone'],
    );

    expect(await names).toEqual({ linked: '山田', unlinked: 'unlinked-mail', left: 'left-mail' });
    expect(client.rpc.mock.calls).toEqual([['list_member_player_names', { p_org_id: 'org-1' }]]);
    // メールアドレスは必要な人の分だけ読む
    expect(getUserById).not.toHaveBeenCalledWith('linked');
  });

  test('空なら問い合わせない', async () => {
    const { client, names } = resolve({ data: [] }, []);
    expect(await names).toEqual({});
    expect(client.rpc).not.toHaveBeenCalled();
    expect(getUserById).not.toHaveBeenCalled();
  });

  test('結びつきを読めなくても，未設定と同じ名前で返す', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { names } = resolve({ data: null, error: { message: 'boom' } }, ['linked']);
    expect(await names).toEqual({ linked: 'linked-mail' });
    spy.mockRestore();
  });
});
