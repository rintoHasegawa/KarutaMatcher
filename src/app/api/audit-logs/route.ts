import { NextRequest, NextResponse } from 'next/server';

import {
  AUDIT_PAGE_SIZE,
  AUDIT_RECORD_HISTORY_LIMIT,
  AUDIT_RETENTION_DAYS,
  AUDIT_TABLES,
  type AuditTable,
} from '@/constants/audit';
import { serverError } from '@/lib/api/response';
import { authenticate } from '@/lib/auth/authenticate';
import {
  asDataRecord,
  AUDIT_LOG_COLUMNS,
  groupLogRows,
  attachRestoredOperations,
  operationNameSources,
  resolveAuditNames,
  toAuditChange,
  toDbTimestamp,
  type AuditOperation,
} from '@/lib/supabase/audit-log';
import { isUuid } from '@/utils/uuid';

const DAY_MS = 24 * 60 * 60 * 1000;

function parseTimestamp(value: string | null): string | null | undefined {
  if (!value) return null;
  return toDbTimestamp(value) ?? undefined;
}

/**
 * 変更履歴を操作単位で新しい順に返す（かるた会の全メンバーが閲覧できる）。
 *
 * クエリ: before（前ページ末尾の seq．これより前を返す）・from / to（ISO 日時）・
 * user（操作者の ID）・table（テーブル名）・record（行の ID．table と組で指定し，その行だけの履歴を返す）。
 * 操作は (user_id, operation_id) でまとめる。operation_id はリクエストに付けられた値で
 * 詐称できるため、同じ ID でも操作者が違えば別の操作として扱う。
 */
export async function GET(request: NextRequest) {
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const params = request.nextUrl.searchParams;
  const before = params.get('before');
  const from = parseTimestamp(params.get('from'));
  const to = parseTimestamp(params.get('to'));
  const user = params.get('user');
  const table = params.get('table');
  const record = params.get('record');

  if (
    (before !== null && !(/^\d+$/.test(before) && Number.isSafeInteger(Number(before)))) ||
    from === undefined ||
    to === undefined ||
    (user !== null && user !== '' && !isUuid(user)) ||
    (table !== null && table !== '' && !AUDIT_TABLES.includes(table as AuditTable)) ||
    (record !== null && record !== '' && (!isUuid(record) || !table))
  ) {
    return NextResponse.json({ error: '絞り込みの指定が不正です' }, { status: 400 });
  }

  let operations: AuditOperation[];
  let nextCursor: number | null;

  if (record) {
    // 1 つの行だけの履歴: その行の変更だけを操作ごとにまとめる（ページングはせず上限まで）
    const { data, error } = await supabase
      .from('audit_logs')
      .select(AUDIT_LOG_COLUMNS)
      .eq('org_id', session.orgId)
      .eq('table_name', table!)
      .eq('record_id', record)
      .order('seq', { ascending: false })
      .limit(AUDIT_RECORD_HISTORY_LIMIT);
    if (error) {
      return serverError(error);
    }
    operations = groupLogRows(data);
    nextCursor = null;
  } else {
    const { data, error } = await supabase.rpc('list_audit_operations', {
      p_org_id: session.orgId,
      // 次のページがあるかを知るため 1 件多く取る
      p_limit: AUDIT_PAGE_SIZE + 1,
      p_before_seq: before !== null ? Number(before) : undefined,
      p_from: from ?? undefined,
      p_to: to ?? undefined,
      p_user_id: user || undefined,
      p_table: table || undefined,
    });
    if (error) {
      return serverError(error);
    }
    const page = data.slice(0, AUDIT_PAGE_SIZE);
    operations = page.map((op) => ({
      operationId: op.operation_id,
      userId: op.user_id,
      actorType: op.actor_type,
      lastSeq: op.last_seq,
      startedAt: op.started_at,
      changeCount: op.change_count,
      tables: op.tables,
      restoreOf: asDataRecord(op.restore_of),
      changes: (Array.isArray(op.changes) ? op.changes : []).map(toAuditChange),
    }));
    nextCursor = data.length > AUDIT_PAGE_SIZE ? page[page.length - 1].last_seq : null;
  }

  await attachRestoredOperations(supabase, session.orgId, operations);
  const { sources, userIds } = operationNameSources(operations);
  const names = await resolveAuditNames(supabase, session.orgId, sources, userIds);

  return NextResponse.json({
    operations,
    names,
    nextCursor,
    // 「日時を指定して戻す」で指定できる最も古い日時（保存期間より前は削除済みのログがあり得る）
    restorableSince: new Date(Date.now() - AUDIT_RETENTION_DAYS * DAY_MS).toISOString(),
  });
}
