// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';

const createClient = vi.hoisted(() => vi.fn(() => ({})));
vi.mock('@supabase/supabase-js', () => ({ createClient }));

import { createAdminClient } from './admin';

beforeEach(() => {
  createClient.mockClear();
});

describe('createAdminClient', () => {
  test('audit を渡すと操作者・操作 ID をヘッダーに載せる（service role の書き込みの操作者）', () => {
    createAdminClient({ actorId: 'user-1', operationId: 'op-1' });
    const options = (createClient.mock.calls[0] as unknown[])[2] as { global: { headers: Record<string, string> } };
    expect(options.global.headers).toEqual({ 'x-audit-actor': 'user-1', 'x-audit-operation': 'op-1' });
  });

  test('audit を渡さなければヘッダーを付けない（操作者なし＝システム）', () => {
    createAdminClient();
    const options = (createClient.mock.calls[0] as unknown[])[2] as { global?: { headers?: Record<string, string> } } | undefined;
    expect(options?.global?.headers?.['x-audit-actor']).toBeUndefined();
  });
});
