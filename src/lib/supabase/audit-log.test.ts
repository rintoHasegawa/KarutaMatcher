import { beforeEach, describe, expect, test, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { createMockSupabaseClient } from '@/test-utils/supabase-mock';
import type { Database } from '@/types/database';

const mockAdmin = vi.hoisted(() => ({ getUserById: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(() => ({ auth: { admin: { getUserById: mockAdmin.getUserById } } })),
}));

import {
  asDataRecord,
  attachRestoredOperations,
  groupLogRows,
  operationNameSources,
  parseRestoreTarget,
  resolveAuditNames,
  resolveUserNames,
  restoreRpcArgs,
  toAuditChange,
  toRestoreResult,
  type AuditOperation,
} from './audit-log';

const OP_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const OP_B = 'aaaaaaaa-0000-4000-8000-000000000002';
const U1 = 'bbbbbbbb-1111-4111-8111-111111111111';
const U2 = 'bbbbbbbb-2222-4222-8222-222222222222';
const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';

type Row = Parameters<typeof groupLogRows>[0][number];

function row(overrides: Partial<Row>): Row {
  return {
    seq: 1,
    action: 'INSERT',
    table_name: 'matches',
    record_id: 'r1',
    old_data: null,
    new_data: { id: 'r1' },
    created_at: '2026-12-16T05:00:00Z',
    operation_id: OP_A,
    user_id: U1,
    actor_type: 'user',
    restore_of: null,
    ...overrides,
  };
}

function asClient(mock: unknown): SupabaseClient<Database> {
  return mock as SupabaseClient<Database>;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('asDataRecord', () => {
  test('オブジェクトだけを返し，配列・スカラー・null は null', () => {
    expect(asDataRecord({ a: 1 })).toEqual({ a: 1 });
    expect(asDataRecord([1])).toBeNull();
    expect(asDataRecord('x')).toBeNull();
    expect(asDataRecord(null)).toBeNull();
  });
});

describe('toAuditChange', () => {
  test('snake_case の jsonb を AuditChange にする（old/new がオブジェクトでなければ null）', () => {
    expect(
      toAuditChange({
        seq: '5',
        action: 'UPDATE',
        table_name: 'players',
        record_id: P1,
        old_data: { name: 'a' },
        new_data: 'broken',
        created_at: '2026-12-16T05:00:00Z',
      }),
    ).toEqual({
      seq: 5,
      action: 'UPDATE',
      tableName: 'players',
      recordId: P1,
      oldData: { name: 'a' },
      newData: null,
      createdAt: '2026-12-16T05:00:00Z',
    });
  });
});

describe('groupLogRows', () => {
  test('同じ操作 ID・同じ操作者の行を 1 操作にまとめ，変更は seq 順・操作は新しい順', () => {
    const ops = groupLogRows([
      row({ seq: 12, operation_id: OP_B, table_name: 'players', created_at: '2026-12-16T06:00:00Z' }),
      row({ seq: 11, operation_id: OP_A, table_name: 'match_rests', created_at: '2026-12-16T05:00:01Z' }),
      row({ seq: 10, operation_id: OP_A, table_name: 'matches', created_at: '2026-12-16T05:00:00Z' }),
    ]);
    expect(ops.map((o) => o.operationId)).toEqual([OP_B, OP_A]);
    const a = ops[1];
    expect(a.changeCount).toBe(2);
    expect(a.lastSeq).toBe(11);
    expect(a.startedAt).toBe('2026-12-16T05:00:00Z');
    expect(a.tables).toEqual(expect.arrayContaining(['matches', 'match_rests']));
    expect(a.changes.map((c) => c.seq)).toEqual([10, 11]);
  });

  test('操作 ID が同じでも操作者が違えば別の操作（操作 ID は詐称できる）', () => {
    const ops = groupLogRows([
      row({ seq: 2, operation_id: OP_A, user_id: U2 }),
      row({ seq: 1, operation_id: OP_A, user_id: U1 }),
    ]);
    expect(ops).toHaveLength(2);
    expect(ops.map((o) => o.userId)).toEqual([U2, U1]);
  });

  test('restore_of を操作に付ける', () => {
    const restoreOf = { mode: 'since', since: '2026-12-01T00:00:00Z' };
    const [op] = groupLogRows([row({ restore_of: restoreOf })]);
    expect(op.restoreOf).toEqual(restoreOf);
  });

  test('空なら空', () => {
    expect(groupLogRows([])).toEqual([]);
  });
});

describe('attachRestoredOperations', () => {
  function restoreOp(restoreOf: Record<string, unknown> | null): AuditOperation {
    return {
      operationId: 'cccccccc-0000-4000-8000-000000000000',
      userId: U2,
      actorType: 'user',
      lastSeq: 99,
      startedAt: '2026-12-16T07:00:00Z',
      changeCount: 1,
      tables: ['matches'],
      restoreOf,
      changes: [],
    };
  }

  test('元の操作をまとめて 1 回で読み，restore_of の user_id と一致する操作を付ける', async () => {
    const client = createMockSupabaseClient({
      tables: {
        audit_logs: [
          {
            data: [
              // 同じ操作 ID を別の利用者が詐称した行
              row({ seq: 6, operation_id: OP_A, user_id: U2 }),
              row({ seq: 5, operation_id: OP_A, user_id: U1 }),
            ],
          },
        ],
      },
    });
    const op1 = restoreOp({ mode: 'operation', operation_id: OP_A, user_id: U1 });
    const op2 = restoreOp({ mode: 'operation', operation_id: OP_A, user_id: U1 });

    await attachRestoredOperations(asClient(client), 'org-1', [op1, op2]);

    expect(client.from).toHaveBeenCalledTimes(1);
    expect(client.calls.audit_logs.eq).toContainEqual(['org_id', 'org-1']);
    expect(client.calls.audit_logs.in).toContainEqual(['operation_id', [OP_A]]);
    expect(op1.restoredOperation?.userId).toBe(U1);
    expect(op1.restoredOperation?.lastSeq).toBe(5);
    expect(op2.restoredOperation?.userId).toBe(U1);
  });

  test('元の操作が見つからなければ null', async () => {
    const client = createMockSupabaseClient({ tables: { audit_logs: [{ data: [] }] } });
    const op = restoreOp({ mode: 'operation', operation_id: OP_A, user_id: U1 });
    await attachRestoredOperations(asClient(client), 'org-1', [op]);
    expect(op.restoredOperation).toBeNull();
  });

  test('日時指定の復元・通常の操作・不正な operation_id では問い合わせない', async () => {
    const client = createMockSupabaseClient();
    await attachRestoredOperations(asClient(client), 'org-1', [
      restoreOp(null),
      restoreOp({ mode: 'since', since: '2026-12-01T00:00:00Z' }),
      restoreOp({ mode: 'operation', operation_id: 'not-a-uuid', user_id: U1 }),
    ]);
    expect(client.from).not.toHaveBeenCalled();
  });
});

describe('operationNameSources', () => {
  test('戻した元の操作の変更・操作者も名前の解決対象に含める', () => {
    const original = groupLogRows([row({ seq: 1, user_id: U1, new_data: { player1_id: P1 } })])[0];
    const op = { ...groupLogRows([row({ seq: 2, user_id: U2 })])[0], restoredOperation: original };
    const { sources, userIds } = operationNameSources([op]);
    expect(userIds).toEqual([U2, U1]);
    expect(sources).toHaveLength(2);
  });
});

describe('parseRestoreTarget', () => {
  test('操作を選んで戻す', () => {
    expect(parseRestoreTarget({ mode: 'operation', operationId: OP_A, userId: U1 })).toEqual({
      mode: 'operation',
      operationId: OP_A,
      userId: U1,
    });
    // 操作者なし（システム）の操作
    expect(parseRestoreTarget({ mode: 'operation', operationId: OP_A })).toEqual({
      mode: 'operation',
      operationId: OP_A,
      userId: null,
    });
  });

  test('日時を指定して戻す（ISO に正規化する）', () => {
    expect(parseRestoreTarget({ mode: 'since', since: '2026-12-16T09:00:00+09:00' })).toEqual({
      mode: 'since',
      since: '2026-12-16T00:00:00.000Z',
    });
  });

  test.each([
    ['本文なし', null],
    ['配列', []],
    ['mode 不明', { mode: 'all' }],
    ['operationId が UUID でない', { mode: 'operation', operationId: 'x' }],
    ['userId が UUID でない', { mode: 'operation', operationId: OP_A, userId: 'x' }],
    ['since が無い', { mode: 'since' }],
    ['since が日時でない', { mode: 'since', since: 'yesterday' }],
    ['since が文字列でない', { mode: 'since', since: 1700000000 }],
  ])('不正な指定は null（%s）', (_label, body) => {
    expect(parseRestoreTarget(body)).toBeNull();
  });
});

describe('restoreRpcArgs', () => {
  test('操作指定は p_operation_id と p_operation_user_id を渡す', () => {
    expect(restoreRpcArgs('org-1', { mode: 'operation', operationId: OP_A, userId: null })).toEqual({
      p_org_id: 'org-1',
      p_mode: 'operation',
      p_operation_id: OP_A,
      p_operation_user_id: null,
    });
  });

  test('日時指定は p_since を渡す', () => {
    expect(restoreRpcArgs('org-1', { mode: 'since', since: '2026-12-16T00:00:00.000Z' })).toEqual({
      p_org_id: 'org-1',
      p_mode: 'since',
      p_since: '2026-12-16T00:00:00.000Z',
    });
  });
});

describe('toRestoreResult', () => {
  test('DB 関数の戻り値を API の形にする', () => {
    expect(
      toRestoreResult({
        max_seq: 42,
        applied_count: 3,
        items: [
          {
            table_name: 'matches',
            record_id: 'r1',
            kind: 'delete',
            status: 'conflict',
            reason: 'changed_after_operation',
            current: { id: 'r1' },
            target: null,
          },
        ],
      }),
    ).toEqual({
      maxSeq: 42,
      appliedCount: 3,
      items: [
        {
          tableName: 'matches',
          recordId: 'r1',
          kind: 'delete',
          status: 'conflict',
          reason: 'changed_after_operation',
          current: { id: 'r1' },
          target: null,
        },
      ],
    });
  });

  test('欠けた値は既定値にする', () => {
    expect(toRestoreResult(null)).toEqual({ maxSeq: 0, appliedCount: 0, items: [] });
  });
});

describe('resolveUserNames', () => {
  test('Google の表示名 → name → メールアドレスの順に使い，引けない利用者は含めない', async () => {
    mockAdmin.getUserById.mockImplementation(async (id: string) => {
      if (id === 'u-full') return { data: { user: { email: 'a@x', user_metadata: { full_name: '山田太郎', name: 'n' } } }, error: null };
      if (id === 'u-name') return { data: { user: { email: 'b@x', user_metadata: { name: '佐藤' } } }, error: null };
      if (id === 'u-mail') return { data: { user: { email: 'c@x', user_metadata: {} } }, error: null };
      return { data: { user: null }, error: { message: 'not found' } };
    });
    expect(await resolveUserNames(['u-full', 'u-name', 'u-mail', 'u-gone'])).toEqual({
      'u-full': '山田太郎',
      'u-name': '佐藤',
      'u-mail': 'c@x',
    });
  });

  test('空なら問い合わせない', async () => {
    expect(await resolveUserNames([])).toEqual({});
    expect(mockAdmin.getUserById).not.toHaveBeenCalled();
  });
});

describe('resolveAuditNames', () => {
  test('行の値 → 現在のテーブル → 変更履歴の過去の値 の順に名前を引く（いずれもこの会に限る）', async () => {
    const DELETED = '33333333-3333-4333-8333-333333333333';
    const client = createMockSupabaseClient({
      tables: {
        players: [{ data: [{ id: P2, name: '佐藤（現在）' }] }],
        audit_logs: [
          {
            data: [{ table_name: 'players', record_id: DELETED, old_data: { name: '鈴木' }, new_data: null }],
          },
        ],
      },
    });
    mockAdmin.getUserById.mockResolvedValue({ data: { user: { email: 'u@x', user_metadata: {} } }, error: null });

    const names = await resolveAuditNames(
      asClient(client),
      'org-1',
      [
        { tableName: 'players', records: [{ id: P1, name: '山田' }] },
        { tableName: 'matches', records: [{ player1_id: P2, player2_id: DELETED }] },
      ],
      [U1, null],
    );

    expect(names.players[P1]).toBe('山田');
    expect(names.players[P2]).toBe('佐藤（現在）');
    expect(names.players[DELETED]).toBe('鈴木');
    expect(names.users).toEqual({ [U1]: 'u@x' });
    expect(client.calls.players.eq).toContainEqual(['org_id', 'org-1']);
    expect(client.calls.audit_logs.eq).toContainEqual(['org_id', 'org-1']);
  });

  describe('出欠表の取り込み元（attendanceSheetSources．Issue #300）', () => {
    const S1 = 'dddddddd-1111-4111-8111-111111111111';
    const S2 = 'dddddddd-2222-4222-8222-222222222222';
    const S3 = 'dddddddd-3333-4333-8333-333333333333';
    const S4 = 'dddddddd-4444-4444-8444-444444444444';
    const choices = (...sheetIds: string[]) => [
      { tableName: 'attendance_choices', records: sheetIds.map((sheet_id) => ({ sheet_id })) },
    ];

    test('候補の変更が無ければ引かない', async () => {
      const client = createMockSupabaseClient();
      const names = await resolveAuditNames(
        asClient(client),
        'org-1',
        [
          { tableName: 'attendance_sheets', records: [{ id: S1 }] },
          { tableName: 'attendance_responses', records: [{ sheet_id: S1 }] },
        ],
        [],
      );

      expect(client.from).not.toHaveBeenCalled();
      expect(names).not.toHaveProperty('attendanceSheetSources');
    });

    test('今ある出欠表はこの会のテーブルから引き，全部引ければ変更履歴は読まない', async () => {
      const client = createMockSupabaseClient({
        tables: { attendance_sheets: [{ data: [{ id: S1, source: 'app' }, { id: S2, source: 'chouseisan' }] }] },
      });
      const names = await resolveAuditNames(asClient(client), 'org-1', choices(S1, S2, S1), []);

      expect(names.attendanceSheetSources).toEqual({ [S1]: 'app', [S2]: 'chouseisan' });
      expect(client.calls.attendance_sheets.eq).toContainEqual(['org_id', 'org-1']);
      expect(client.calls.attendance_sheets.in).toContainEqual(['id', [S1, S2]]);
      expect(client.from).toHaveBeenCalledTimes(1);
    });

    test('削除済みの出欠表は変更履歴から引く（source の無い記録は調整さん，記録も無ければ含めない）', async () => {
      const client = createMockSupabaseClient({
        tables: {
          attendance_sheets: [{ data: [{ id: S1, source: 'chouseisan' }] }],
          audit_logs: [
            {
              data: [
                { record_id: S2, old_data: { title: 'アプリ', source: 'app' }, new_data: null },
                // 新しい記録を優先する
                { record_id: S2, old_data: null, new_data: { title: 'アプリ' } },
                { record_id: S3, old_data: { title: '古い表' }, new_data: null },
              ],
            },
          ],
        },
      });
      const names = await resolveAuditNames(asClient(client), 'org-1', choices(S1, S2, S3, S4), []);

      expect(names.attendanceSheetSources).toEqual({ [S1]: 'chouseisan', [S2]: 'app', [S3]: 'chouseisan' });
      const { eq, in: inCalls, order } = client.calls.audit_logs;
      expect(eq).toEqual(expect.arrayContaining([['org_id', 'org-1'], ['table_name', 'attendance_sheets']]));
      expect(inCalls).toContainEqual(['record_id', [S2, S3, S4]]);
      expect(order).toContainEqual(['seq', { ascending: false }]);
    });
  });
});
