// @vitest-environment node
import { describe, expect, test } from 'vitest';

import type { AuditChange } from '@/lib/supabase/audit-log';

import {
  ATTENTION_REASON_LABELS,
  attentionReasonsForChange,
  attentionReasonsForOperation,
} from './audit-attention';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';

function matchRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'm1',
    date: '2026-12-15',
    match_no: 1,
    player1_id: P1,
    player2_id: P2,
    winner_id: null,
    card_diff: null,
    note: null,
    ...overrides,
  };
}

function change(overrides: Partial<AuditChange>): AuditChange {
  return {
    seq: 1,
    action: 'UPDATE',
    tableName: 'matches',
    recordId: 'm1',
    oldData: null,
    newData: null,
    // 日本時間 2026-12-16 10:00（対戦日 12/15 の翌日）
    createdAt: '2026-12-16T01:00:00Z',
    ...overrides,
  };
}

describe('attentionReasonsForChange: 過去の対戦結果の書き換え', () => {
  test('記録済みの勝者を別の選手に変えた（翌日）→ 対象', () => {
    const c = change({
      oldData: matchRow({ winner_id: P1, card_diff: 3 }),
      newData: matchRow({ winner_id: P2, card_diff: 3 }),
    });
    expect(attentionReasonsForChange(c)).toEqual(['result_rewritten']);
  });

  test('記録済みの枚数差だけを変えた（翌日）→ 対象', () => {
    const c = change({
      oldData: matchRow({ winner_id: P1, card_diff: 3 }),
      newData: matchRow({ winner_id: P1, card_diff: 5 }),
    });
    expect(attentionReasonsForChange(c)).toEqual(['result_rewritten']);
  });

  test('値 → 未記録（NULL）に消した（翌日）→ 対象', () => {
    const c = change({
      oldData: matchRow({ winner_id: P1, card_diff: 3 }),
      newData: matchRow({ winner_id: null, card_diff: null }),
    });
    expect(attentionReasonsForChange(c)).toEqual(['result_rewritten']);
  });

  test('未記録 → 記録の初回入力は（翌日でも）対象外', () => {
    const c = change({
      oldData: matchRow(),
      newData: matchRow({ winner_id: P1, card_diff: 3 }),
    });
    expect(attentionReasonsForChange(c)).toEqual([]);
  });

  test('対戦当日（日本時間）の書き換えは対象外', () => {
    const c = change({
      oldData: matchRow({ date: '2026-12-16', winner_id: P1, card_diff: 3 }),
      newData: matchRow({ date: '2026-12-16', winner_id: P2, card_diff: 3 }),
      createdAt: '2026-12-16T05:00:00Z',
    });
    expect(attentionReasonsForChange(c)).toEqual([]);
  });

  test('日付の境界は日本時間: UTC 14:59（= 当日 23:59）は対象外，UTC 15:00（= 翌日 0:00）は対象', () => {
    const base = {
      oldData: matchRow({ date: '2026-12-15', winner_id: P1, card_diff: 3 }),
      newData: matchRow({ date: '2026-12-15', winner_id: P2, card_diff: 3 }),
    };
    expect(attentionReasonsForChange(change({ ...base, createdAt: '2026-12-15T14:59:59Z' }))).toEqual([]);
    expect(attentionReasonsForChange(change({ ...base, createdAt: '2026-12-15T15:00:00Z' }))).toEqual([
      'result_rewritten',
    ]);
  });

  test('備考だけの変更は（翌日でも）対象外', () => {
    const c = change({
      oldData: matchRow({ winner_id: P1, card_diff: 3, note: '' }),
      newData: matchRow({ winner_id: P1, card_diff: 3, note: 'お手つき多め' }),
    });
    expect(attentionReasonsForChange(c)).toEqual([]);
  });

  test('対戦の作成（INSERT）は対象外', () => {
    const c = change({ action: 'INSERT', newData: matchRow({ winner_id: P1, card_diff: 3 }) });
    expect(attentionReasonsForChange(c)).toEqual([]);
  });
});

describe('attentionReasonsForChange: 削除', () => {
  test('対戦の削除は対象（当日でも）', () => {
    const c = change({
      action: 'DELETE',
      oldData: matchRow({ date: '2026-12-16' }),
      createdAt: '2026-12-16T05:00:00Z',
    });
    expect(attentionReasonsForChange(c)).toEqual(['match_deleted']);
  });

  test('選手を削除済みにした（deleted_at NULL → 値）は対象', () => {
    const c = change({
      tableName: 'players',
      oldData: { id: P1, name: '山田', deleted_at: null },
      newData: { id: P1, name: '山田', deleted_at: '2026-12-16T01:00:00Z' },
    });
    expect(attentionReasonsForChange(c)).toEqual(['player_deleted']);
  });

  test('選手の物理削除は対象', () => {
    const c = change({ tableName: 'players', action: 'DELETE', oldData: { id: P1, name: '山田' } });
    expect(attentionReasonsForChange(c)).toEqual(['player_deleted']);
  });

  test('選手の削除の取り消し（値 → NULL）・通常の編集は対象外', () => {
    const undelete = change({
      tableName: 'players',
      oldData: { id: P1, name: '山田', deleted_at: '2026-12-16T01:00:00Z' },
      newData: { id: P1, name: '山田', deleted_at: null },
    });
    const edit = change({
      tableName: 'players',
      oldData: { id: P1, name: '山田', rank: 'B', deleted_at: null },
      newData: { id: P1, name: '山田', rank: 'A', deleted_at: null },
    });
    expect(attentionReasonsForChange(undelete)).toEqual([]);
    expect(attentionReasonsForChange(edit)).toEqual([]);
  });

  test('休み・区分などその他のテーブルの削除は対象外', () => {
    expect(
      attentionReasonsForChange(change({ tableName: 'match_rests', action: 'DELETE', oldData: { id: 'r1' } })),
    ).toEqual([]);
    expect(
      attentionReasonsForChange(change({ tableName: 'grade_options', action: 'DELETE', oldData: { id: 'g1' } })),
    ).toEqual([]);
  });
});

describe('attentionReasonsForOperation', () => {
  test('元に戻す操作（restore_of 付き）は restore', () => {
    const reasons = attentionReasonsForOperation({
      restoreOf: { mode: 'operation', operation_id: 'x', user_id: null },
      changes: [change({ action: 'INSERT', newData: matchRow() })],
    });
    expect(reasons).toEqual(['restore']);
  });

  test('複数の理由を重複なしで返す', () => {
    const reasons = attentionReasonsForOperation({
      restoreOf: null,
      changes: [
        change({ seq: 1, action: 'DELETE', oldData: matchRow() }),
        change({ seq: 2, action: 'DELETE', oldData: matchRow({ id: 'm2' }) }),
        change({ seq: 3, tableName: 'players', action: 'DELETE', oldData: { id: P1 } }),
      ],
    });
    expect(reasons).toHaveLength(2);
    expect(reasons).toEqual(expect.arrayContaining(['match_deleted', 'player_deleted']));
  });

  test('確認が不要な操作は空', () => {
    const reasons = attentionReasonsForOperation({
      restoreOf: null,
      changes: [change({ action: 'INSERT', newData: matchRow() })],
    });
    expect(reasons).toEqual([]);
  });
});

describe('ATTENTION_REASON_LABELS', () => {
  test('仕様の理由の文言', () => {
    expect(ATTENTION_REASON_LABELS).toEqual({
      result_rewritten: '過去の対戦結果を書き換え',
      match_deleted: '対戦を削除',
      player_deleted: '選手を削除',
      restore: '元に戻す操作',
    });
  });
});
