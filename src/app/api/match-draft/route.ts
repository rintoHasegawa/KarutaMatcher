import { NextRequest, NextResponse } from 'next/server';

import { MATCH_DRAFT_MESSAGES } from '@/constants/match-draft';
import { parseDraft } from '@/features/match-decision/utils/draft-state';
import { matchDraftRpcErrorResponse, parseDraftTarget, type MatchDraftResponse } from '@/lib/api/match-draft';
import { INVALID_BODY_MESSAGE, readJsonObject } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { authenticate } from '@/lib/auth/authenticate';
import { WRITE_ROLES } from '@/lib/auth/session';

/** 対戦決定の下書き（かるた会ごとに 1 つ）を取得する．viewer も読める．まだ無ければ version は 0 */
export async function GET() {
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const { data, error } = await supabase
    .from('match_drafts')
    .select('version, date, state, updated_at')
    .eq('org_id', session.orgId)
    .maybeSingle();

  if (error) {
    return serverError(error);
  }

  const draft: MatchDraftResponse = {
    version: data?.version ?? 0,
    date: data?.date ?? null,
    state: data?.state ?? null,
    updatedAt: data?.updated_at ?? null,
  };
  return NextResponse.json(draft);
}

/**
 * 下書きを書き換える（楽観ロック）．
 * ボディ: { expectedVersion: number（最後に見た version．まだ無ければ 0）, date: string, state: DraftState }
 * 他の人が先に書いていたら 409 で最新の下書きを返す（画面は自分の操作を最新に適用し直して送り直す）
 */
export async function PUT(request: NextRequest) {
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }

  const target = parseDraftTarget(body);
  if (typeof target === 'string') {
    return NextResponse.json({ error: target }, { status: 400 });
  }

  const parsed = parseDraft(body.state);
  if (!parsed.ok) {
    return NextResponse.json({ error: MATCH_DRAFT_MESSAGES.invalidState }, { status: 400 });
  }

  const { data, error } = await supabase.rpc('save_match_draft', {
    p_org_id: session.orgId,
    p_expected_version: target.expectedVersion,
    p_date: target.date,
    p_state: parsed.draft,
  });

  if (error) {
    return matchDraftRpcErrorResponse(error);
  }

  const result = data as
    | { ok: true; version: number; updated_at: string }
    | { ok: false; version: number; date: string | null; state: unknown; updated_at: string | null };

  if (!result.ok) {
    const latest: MatchDraftResponse = {
      version: result.version,
      date: result.date,
      state: result.state,
      updatedAt: result.updated_at,
    };
    return NextResponse.json({ error: MATCH_DRAFT_MESSAGES.changedByOthers, ...latest }, { status: 409 });
  }

  return NextResponse.json({ version: result.version, updatedAt: result.updated_at });
}
