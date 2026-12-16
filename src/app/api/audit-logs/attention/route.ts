import { NextResponse } from 'next/server';

import { AUDIT_ATTENTION_DAYS, AUDIT_ATTENTION_MAX_OPERATIONS } from '@/constants/audit';
import { serverError } from '@/lib/api/response';
import { authenticate } from '@/lib/auth/authenticate';
import {
  attachRestoredOperations,
  AUDIT_LOG_COLUMNS,
  groupLogRows,
  operationNameSources,
  resolveAuditNames,
} from '@/lib/supabase/audit-log';
import { attentionReasonsForChange } from '@/utils/audit-attention';

const DAY_MS = 24 * 60 * 60 * 1000;

/** 候補として読む行の上限（PostgREST の max_rows 以下） */
const CANDIDATE_LIMIT = 1000;

/**
 * 直近の「確認が必要な変更」を含む操作を新しい順に返す（かるた会の全メンバーが閲覧できる）。
 * 判定は src/utils/audit-attention.ts（画面のカードの目印と同じ関数）で行い，ここでは候補を DB で絞るだけ。
 * 各操作の changes は目印の付いた変更と，元に戻す操作ではその操作の変更に限る。
 */
export async function GET() {
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const since = new Date(Date.now() - AUDIT_ATTENTION_DAYS * DAY_MS).toISOString();

  // 候補: 対戦の削除，記録済みの結果がある対戦の更新，選手の更新・削除，元に戻す操作
  const { data, error } = await supabase
    .from('audit_logs')
    .select(AUDIT_LOG_COLUMNS)
    .eq('org_id', session.orgId)
    .gte('created_at', since)
    .or(
      [
        'and(table_name.eq.matches,action.eq.DELETE)',
        'and(table_name.eq.matches,action.eq.UPDATE,or(old_data->>winner_id.not.is.null,old_data->>card_diff.not.is.null))',
        'and(table_name.eq.players,action.eq.DELETE)',
        'and(table_name.eq.players,action.eq.UPDATE,old_data->>deleted_at.is.null,new_data->>deleted_at.not.is.null)',
        'restore_of.not.is.null',
      ].join(','),
    )
    .order('seq', { ascending: false })
    .limit(CANDIDATE_LIMIT);

  if (error) {
    return serverError(error);
  }

  const flagged = data.filter((row) => {
    if (row.restore_of) return true;
    return (
      attentionReasonsForChange({
        seq: row.seq,
        action: row.action as 'INSERT' | 'UPDATE' | 'DELETE',
        tableName: row.table_name,
        recordId: row.record_id,
        oldData: row.old_data as Record<string, unknown> | null,
        newData: row.new_data as Record<string, unknown> | null,
        createdAt: row.created_at,
      }).length > 0
    );
  });

  const operations = groupLogRows(flagged).slice(0, AUDIT_ATTENTION_MAX_OPERATIONS);
  await attachRestoredOperations(supabase, session.orgId, operations);
  const { sources, userIds } = operationNameSources(operations);
  const names = await resolveAuditNames(supabase, session.orgId, sources, userIds);

  return NextResponse.json({ operations, names });
}
