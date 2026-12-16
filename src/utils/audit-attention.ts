import { jstDateKey } from '@/utils/jst-time';
import type { AuditChange, AuditOperation } from '@/lib/supabase/audit-log';

/**
 * 「確認が必要な変更」の理由．
 * - result_rewritten: 記録済みの対戦結果（勝者・枚数差）を，対戦日（日本時間）より後の日に書き換えた
 *   （未記録 → 記録の初回入力は対象外．値 → 別の値・値 → 未記録が対象）
 * - match_deleted: 対戦を削除した
 * - player_deleted: 選手を削除した（削除済みにした，または完全に削除した）
 * - restore: 変更履歴から元に戻した
 */
export type AttentionReason = 'result_rewritten' | 'match_deleted' | 'player_deleted' | 'restore';

/** 目印に添える短い説明 */
export const ATTENTION_REASON_LABELS: Record<AttentionReason, string> = {
  result_rewritten: '過去の対戦結果を書き換え',
  match_deleted: '対戦を削除',
  player_deleted: '選手を削除',
  restore: '元に戻す操作',
};

/** 対戦結果を表す列 */
const RESULT_FIELDS = ['winner_id', 'card_diff'] as const;

function isSet(value: unknown): boolean {
  return value !== null && value !== undefined;
}

function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/** 記録済みの結果を，対戦日より後の日（日本時間）に書き換えたか */
function isPastResultRewrite(change: AuditChange): boolean {
  const { oldData, newData } = change;
  if (!oldData || !newData) return false;
  const rewritten = RESULT_FIELDS.some((f) => isSet(oldData[f]) && !sameJson(oldData[f], newData[f]));
  if (!rewritten) return false;
  const matchDate = typeof oldData.date === 'string' ? oldData.date : null;
  if (!matchDate) return false;
  // 文字列（YYYY-MM-DD）の大小で日付を比べる
  return jstDateKey(change.createdAt) > matchDate;
}

/** 変更履歴の 1 行に付く「確認が必要」の理由（無ければ空） */
export function attentionReasonsForChange(change: AuditChange): AttentionReason[] {
  if (change.tableName === 'matches') {
    if (change.action === 'DELETE') return ['match_deleted'];
    if (change.action === 'UPDATE' && isPastResultRewrite(change)) return ['result_rewritten'];
    return [];
  }
  if (change.tableName === 'players') {
    if (change.action === 'DELETE') return ['player_deleted'];
    if (change.action === 'UPDATE' && !isSet(change.oldData?.deleted_at) && isSet(change.newData?.deleted_at)) {
      return ['player_deleted'];
    }
  }
  return [];
}

/** 操作に付く「確認が必要」の理由（重複なし．元に戻す操作は restore） */
export function attentionReasonsForOperation(
  operation: Pick<AuditOperation, 'changes' | 'restoreOf'>,
): AttentionReason[] {
  const reasons = new Set<AttentionReason>();
  if (operation.restoreOf) reasons.add('restore');
  for (const change of operation.changes) {
    attentionReasonsForChange(change).forEach((r) => reasons.add(r));
  }
  return [...reasons];
}
