import { NextRequest, NextResponse } from 'next/server';

import { AUDIT_MESSAGES } from '@/constants/audit';
import { restoreErrorResponse } from '@/lib/api/audit-restore';
import { authenticate } from '@/lib/auth/authenticate';
import { ORG_SETTINGS_ROLES } from '@/lib/auth/session';
import { parseRestoreTarget, restoreRpcArgs, toRestoreResult } from '@/lib/supabase/audit-log';

/**
 * 復元を実行する（master 以上）。1 トランザクションで行い、戻せない行が 1 つでもあれば何も変更しない。
 *
 * 本文: プレビューと同じ指定に加え、expectedMaxSeq（プレビューの maxSeq）と force（競合した行も戻すか）。
 * 利用者の JWT（RLS 適用のクライアント）で DB 関数を呼び、権限は関数内でも検証する。
 * 復元自体も 1 つの操作として変更履歴に残る（その操作を戻せば「復元の取り消し」になる）。
 */
export async function POST(request: NextRequest) {
  const auth = await authenticate(ORG_SETTINGS_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const body: unknown = await request.json().catch(() => null);
  const target = parseRestoreTarget(body);
  const { expectedMaxSeq, force } = (body ?? {}) as { expectedMaxSeq?: unknown; force?: unknown };
  if (!target || typeof expectedMaxSeq !== 'number' || !Number.isSafeInteger(expectedMaxSeq) || expectedMaxSeq < 0) {
    return NextResponse.json({ error: AUDIT_MESSAGES.invalidRequest }, { status: 400 });
  }

  const { data, error } = await supabase.rpc('restore_audit_changes', {
    ...restoreRpcArgs(session.orgId, target),
    p_dry_run: false,
    p_expected_max_seq: expectedMaxSeq,
    p_force: force === true,
  });

  if (error) {
    return restoreErrorResponse(error);
  }

  const { appliedCount } = toRestoreResult(data);
  return NextResponse.json({ appliedCount });
}
