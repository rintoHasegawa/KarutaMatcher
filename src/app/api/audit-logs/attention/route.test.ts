// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { AUDIT_ATTENTION_DAYS } from '@/constants/audit';
import { createAuthUser, createAuthedMockClient, createMockSupabaseClient } from '@/test-utils/supabase-mock';

const mockApiClient = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('@/lib/supabase/api', () => ({
  createApiClient: vi.fn(async () => mockApiClient.current),
}));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({
    auth: { admin: { getUserById: vi.fn(async () => ({ data: { user: null }, error: { message: 'x' } })) } },
  })),
}));

import { GET } from './route';

const VIEWER = createAuthUser({ role: 'viewer' });
const U1 = 'bbbbbbbb-1111-4111-8111-111111111111';
const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';

let seq = 100;
function row(overrides: Record<string, unknown>) {
  seq -= 1;
  return {
    seq,
    action: 'UPDATE',
    table_name: 'matches',
    record_id: `rec-${seq}`,
    old_data: null,
    new_data: null,
    created_at: '2026-12-16T05:00:00Z',
    operation_id: `aaaaaaaa-0000-4000-8000-${String(seq).padStart(12, '0')}`,
    user_id: U1,
    actor_type: 'user',
    restore_of: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/audit-logs/attention', () => {
  test('未認証なら 401', async () => {
    mockApiClient.current = createMockSupabaseClient();
    expect((await GET()).status).toBe(401);
  });

  test('DB の候補から，判定関数で対象になる変更を含む操作だけを返す', async () => {
    const rewritten = row({
      old_data: { date: '2026-12-15', winner_id: P1, card_diff: 3 },
      new_data: { date: '2026-12-15', winner_id: P2, card_diff: 3 },
      created_at: '2026-12-16T01:00:00Z',
    });
    // 当日の書き換え（DB の候補には入るが対象外）
    const sameDay = row({
      old_data: { date: '2026-12-16', winner_id: P1, card_diff: 3 },
      new_data: { date: '2026-12-16', winner_id: P2, card_diff: 3 },
      created_at: '2026-12-16T05:00:00Z',
    });
    const matchDeleted = row({ action: 'DELETE', old_data: { date: '2026-12-16', player1_id: P1, player2_id: P2 } });
    const restore = row({
      action: 'INSERT',
      table_name: 'match_rests',
      new_data: { player_id: P1 },
      restore_of: { mode: 'since', since: '2026-12-10T00:00:00Z' },
    });
    const client = createAuthedMockClient(VIEWER, {
      tables: {
        audit_logs: [{ data: [rewritten, sameDay, matchDeleted, restore] }],
      },
      rpcs: { list_member_player_names: { data: [{ user_id: U1, player_name: '山田' }] } },
    });
    mockApiClient.current = client;

    const res = await GET();

    expect(res.status).toBe(200);
    const body = await res.json();
    const seqs = body.operations.map((o: { lastSeq: number }) => o.lastSeq);
    expect(seqs).toEqual([rewritten.seq, matchDeleted.seq, restore.seq]);
    expect(seqs).not.toContain(sameDay.seq);
    // 操作者名は結びついた選手の名前
    expect(body.names.users).toEqual({ [U1]: '山田' });
  });

  test('この会の直近 30 日に限って問い合わせる', async () => {
    const client = createAuthedMockClient(VIEWER, { tables: { audit_logs: [{ data: [] }] } });
    mockApiClient.current = client;

    await GET();

    expect(client.calls.audit_logs.eq).toContainEqual(['org_id', VIEWER.orgId]);
    const [[column, since]] = client.calls.audit_logs.gte as [string, string][];
    expect(column).toBe('created_at');
    const expected = Date.now() - AUDIT_ATTENTION_DAYS * 24 * 60 * 60 * 1000;
    expect(Math.abs(Date.parse(since) - expected)).toBeLessThan(60 * 1000);
  });

  test('DB エラーは 500', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    mockApiClient.current = createAuthedMockClient(VIEWER, {
      tables: { audit_logs: [{ data: null, error: { message: 'boom' } }] },
    });
    expect((await GET()).status).toBe(500);
    spy.mockRestore();
  });
});
