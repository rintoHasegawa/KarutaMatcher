// @vitest-environment node
/* eslint-disable no-restricted-syntax -- ログインの確認ではなく，Supabase Auth の応答のモックを用意するため */
import { AuthRetryableFetchError } from '@supabase/supabase-js';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { createClient } from '@/lib/supabase/server';
import { createMatch } from '@/test-utils/fixtures/match';
import {
  createAccessToken,
  createMockSupabaseClient,
  createSessionResult,
} from '@/test-utils/supabase-mock';

import * as route from './route';

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));

/** ログイン済みで，1 つの会の選手 me に結びついている人のクライアント */
function useClient(tables: Parameters<typeof createMockSupabaseClient>[0] = {}) {
  const client = createMockSupabaseClient({
    ...tables,
    tables: {
      memberships: [
        { data: [{ org_id: 'club', player_id: 'me', organizations: { name: 'A会' } }] },
      ],
      matches: [
        {
          data: [createMatch({ id: 'm1', org_id: 'club', player1_id: 'me', player2_id: 'rival' })],
        },
      ],
      players: [{ data: [{ id: 'me', name: '自分', name_kana: '', deleted_at: null }] }],
      ...tables.tables,
    },
  });
  client.auth.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null });
  vi.mocked(createClient).mockResolvedValue(client as never);
  return client;
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function expectResponse(status: number, body: unknown) {
  const response = await route.GET();
  expect(response.status).toBe(status);
  expect(response.headers.get('cache-control')).toBe('private, no-store');
  expect(await response.json()).toEqual(body);
}

describe('GET /api/records', () => {
  test('本人の記録を 200 で返す', async () => {
    useClient();
    await expectResponse(200, {
      status: 'ok',
      records: expect.objectContaining({
        userId: 'user-1',
        matches: [expect.objectContaining({ id: 'm1' })],
      }),
    });
  });

  test('選手が未設定なら，会の名前を 200 で返す', async () => {
    useClient({
      tables: {
        memberships: [
          { data: [{ org_id: 'club', player_id: null, organizations: { name: 'A会' } }] },
        ],
      },
    });
    await expectResponse(200, { status: 'not-linked', clubNames: ['A会'] });
  });

  test('未ログインは 401', async () => {
    useClient().auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
    await expectResponse(401, { status: 'signed-out' });
  });

  test('AI クライアントのトークンは 401', async () => {
    useClient().auth.getSession.mockResolvedValue(
      createSessionResult(createAccessToken({ client_id: 'ai' })),
    );
    await expectResponse(401, { status: 'signed-out' });
  });

  test('読み込みの失敗は 503 で，エラーの中身を返さない', async () => {
    useClient({ tables: { matches: [{ error: { message: '内部の情報' } }] } });
    await expectResponse(503, { status: 'error' });
  });

  test('認証サーバーにつながらないときは 503（401 にしない）', async () => {
    useClient().auth.getUser.mockResolvedValue({
      data: { user: null },
      error: new AuthRetryableFetchError('fetch failed', 0),
    });
    await expectResponse(503, { status: 'error' });
  });

  test('会・選手の ID を渡されても，本人の選手だけを読む', async () => {
    const client = useClient();
    const get = route.GET as (request: Request) => Promise<Response>;
    const response = await get(
      new Request(
        'https://personal.example/api/records?clubId=other&playerId=stranger&userId=user-2',
      ),
    );

    expect(response.status).toBe(200);
    expect(client.calls.memberships.eq).toEqual([['user_id', 'user-1']]);
    expect(client.calls.matches.eq).toEqual([['org_id', 'club']]);
    expect(client.calls.matches.or).toEqual([['player1_id.eq.me,player2_id.eq.me']]);
  });

  test('GET のほかのメソッドは無い（閲覧専用）', () => {
    expect(Object.keys(route)).toEqual(['GET']);
  });
});
