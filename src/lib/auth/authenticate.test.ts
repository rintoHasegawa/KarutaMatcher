// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { NextResponse } from 'next/server';

import { createAuthUser, createAuthedMockClient, createMockSupabaseClient } from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));
const createApiClient = vi.hoisted(() => vi.fn<(operationId?: string) => Promise<unknown>>(async () => mockApiClient.current));
vi.mock('@/lib/supabase/api', () => ({ createApiClient }));

import { authenticate } from './authenticate';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

beforeEach(() => {
  vi.clearAllMocks();
});

describe('authenticate', () => {
  test('リクエストごとに操作 ID を発行してクライアントに渡し，同じ ID と利用者を audit に返す', async () => {
    const user = createAuthUser({ id: 'user-9', role: 'editor' });
    mockApiClient.current = createAuthedMockClient(user);

    const result = await authenticate();

    expect(result).not.toBeInstanceOf(NextResponse);
    const { audit } = result as Exclude<typeof result, NextResponse>;
    const operationId = createApiClient.mock.calls[0][0];
    expect(operationId).toMatch(UUID);
    expect(audit).toEqual({ actorId: 'user-9', operationId });
  });

  test('呼び出しごとに別の操作 ID になる', async () => {
    const user = createAuthUser();
    mockApiClient.current = createAuthedMockClient(user);
    await authenticate();
    mockApiClient.current = createAuthedMockClient(user);
    await authenticate();
    expect(createApiClient.mock.calls[0][0]).not.toBe(createApiClient.mock.calls[1][0]);
  });

  test('未認証は 401，ロール不足は 403', async () => {
    mockApiClient.current = createMockSupabaseClient();
    expect(((await authenticate()) as NextResponse).status).toBe(401);

    mockApiClient.current = createAuthedMockClient(createAuthUser({ role: 'editor' }));
    expect(((await authenticate(['admin', 'master'])) as NextResponse).status).toBe(403);
  });
});
