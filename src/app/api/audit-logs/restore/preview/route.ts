import { NextRequest, NextResponse } from 'next/server';

import { authenticate } from '@/lib/auth/authenticate';
import { ORG_SETTINGS_ROLES } from '@/lib/auth/session';
import {
  parseRestoreTarget,
  resolveAuditNames,
  restoreNameSources,
  restoreRpcArgs,
  toRestoreResult,
} from '@/lib/supabase/audit-log';
import { restoreErrorResponse } from '@/lib/api/audit-restore';
import { AUDIT_MESSAGES } from '@/constants/audit';

/**
 * 復元のプレビュー（何がどう変わるか・競合・スキップされるもの）を返す。何も書き込まない。
 * 判定は実行と同じ DB 関数（restore_audit_changes の dry run）で行う。
 * 応答の maxSeq を実行 API に渡すと、プレビュー後に対象が変更されていた場合に実行が中止される。
 */
export async function POST(request: NextRequest) {
  const auth = await authenticate(ORG_SETTINGS_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const body: unknown = await request.json().catch(() => null);
  const target = parseRestoreTarget(body);
  if (!target) {
    return NextResponse.json({ error: AUDIT_MESSAGES.invalidRequest }, { status: 400 });
  }
  const force = (body as { force?: unknown }).force === true;

  const { data, error } = await supabase.rpc('restore_audit_changes', {
    ...restoreRpcArgs(session.orgId, target),
    p_dry_run: true,
    p_force: force,
  });

  if (error) {
    return restoreErrorResponse(error);
  }

  const result = toRestoreResult(data);
  const names = await resolveAuditNames(supabase, session.orgId, restoreNameSources(result.items), []);

  return NextResponse.json({ maxSeq: result.maxSeq, items: result.items, names });
}
