// @vitest-environment node
import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, test, vi } from 'vitest';

import type { Database } from '@/types/database';

import { findAuthUserByEmail, listAllAuthUsers } from './auth-user';

type Row = { id: string; email?: string };

function makeUsers(count: number): Row[] {
  return Array.from({ length: count }, (_, i) => ({ id: `u${i}`, email: `u${i}@example.com` }));
}

/** 実際の listUsers と同じく page・perPage（既定 50 件）で区切って返す．failPage のページはエラーにする */
function adminWith(users: Row[], failPage?: number) {
  const listUsers = vi.fn(async ({ page = 1, perPage = 50 }: { page?: number; perPage?: number } = {}) =>
    page === failPage
      ? { data: { users: [] }, error: { message: 'fail' } }
      : { data: { users: users.slice((page - 1) * perPage, page * perPage) }, error: null },
  );
  const admin = { auth: { admin: { listUsers } } } as unknown as SupabaseClient<Database>;
  return { admin, listUsers };
}

describe('listAllAuthUsers', () => {
  test.each([0, 1, 999, 1000, 1001, 2000, 2500])('%i 人を漏れも重複も無く取得する', async (count) => {
    const users = makeUsers(count);
    const result = await listAllAuthUsers(adminWith(users).admin);
    expect(result.error).toBeNull();
    expect(result.users.map((u) => u.id)).toEqual(users.map((u) => u.id));
  });

  test('途中のページで失敗したら，それまでの分と error を返して止まる', async () => {
    const { admin, listUsers } = adminWith(makeUsers(2500), 2);
    const { users, error } = await listAllAuthUsers(admin);
    expect(users).toHaveLength(1000);
    expect(error).toEqual({ message: 'fail' });
    expect(listUsers).toHaveBeenCalledTimes(2);
  });
});

describe('findAuthUserByEmail', () => {
  test.each([
    ['完全一致', 'taro@example.com', 'taro@example.com'],
    ['入力が大文字まじり', 'taro@example.com', 'Taro@Example.COM'],
    ['登録側が大文字まじり', 'Taro@Example.com', 'taro@example.com'],
    ['入力の前後に空白', 'taro@example.com', '  taro@example.com '],
  ])('%s でも見つける', async (_label, registered, input) => {
    const { admin } = adminWith([...makeUsers(3), { id: 'taro', email: registered }]);
    expect(await findAuthUserByEmail(admin, input)).toMatchObject({ user: { id: 'taro' }, error: null });
  });

  test('1000 件を超えた先にいる人も見つける', async () => {
    const { admin } = adminWith([...makeUsers(1000), { id: 'taro', email: 'taro@example.com' }]);
    expect((await findAuthUserByEmail(admin, 'taro@example.com')).user?.id).toBe('taro');
  });

  test('部分一致や，メールアドレスの無いユーザーは一致とみなさず null を返す', async () => {
    const { admin } = adminWith([{ id: 'none' }, { id: 'long', email: 'xtaro@example.com' }]);
    expect(await findAuthUserByEmail(admin, 'taro@example.com')).toEqual({ user: null, error: null });
  });

  test('全員を調べ終える前に失敗したら，「いない」と区別できるよう error を返す', async () => {
    const { admin } = adminWith(makeUsers(1500), 2);
    expect(await findAuthUserByEmail(admin, 'taro@example.com')).toEqual({
      user: null,
      error: { message: 'fail' },
    });
  });
});
