// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';

const createServerClient = vi.hoisted(() => vi.fn(() => ({})));
vi.mock('@supabase/ssr', () => ({ createServerClient }));
vi.mock('next/headers', () => ({
  cookies: async () => ({ getAll: () => [], set: vi.fn() }),
  headers: async () => new Headers(),
}));

import { createApiClient } from './api';

type Options = { global?: { headers?: Record<string, string> } };

beforeEach(() => {
  createServerClient.mockClear();
});

describe('createApiClient', () => {
  test('操作 ID を渡すと x-audit-operation ヘッダーに載せる', async () => {
    await createApiClient('op-1');
    const options = (createServerClient.mock.calls[0] as unknown[])[2] as Options;
    expect(options.global?.headers).toEqual({ 'x-audit-operation': 'op-1' });
  });

  test('利用者の JWT のクライアントには操作者ヘッダー（x-audit-actor）を載せない', async () => {
    await createApiClient('op-1');
    const options = (createServerClient.mock.calls[0] as unknown[])[2] as Options;
    expect(options.global?.headers?.['x-audit-actor']).toBeUndefined();
  });

  test('操作 ID が無ければヘッダーを付けない', async () => {
    await createApiClient();
    const options = (createServerClient.mock.calls[0] as unknown[])[2] as Options;
    expect(options.global?.headers?.['x-audit-operation']).toBeUndefined();
  });
});
