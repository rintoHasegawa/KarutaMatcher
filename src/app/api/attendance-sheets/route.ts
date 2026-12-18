import { NextRequest, NextResponse } from 'next/server';

import { ATTENDANCE_MESSAGES, ATTENDANCE_SHEETS_MAX } from '@/constants/attendance';
import { authenticate } from '@/lib/auth/authenticate';
import { serverError } from '@/lib/api/response';
import { ORG_SETTINGS_ROLES } from '@/lib/auth/session';
import { chouseisanSheetUrl, parseChouseisanUrl } from '@/lib/chouseisan/url';
import { createAdminClient } from '@/lib/supabase/admin';
import { loadChouseisanSheet, saveAttendanceSnapshot } from '@/lib/supabase/attendance';
import type { AttendanceSheetSummary } from '@/types/attendance';
import { jstDateKey } from '@/utils/jst-time';

/** 出欠表の一覧（候補の日付の新しい順．閲覧はかるた会の全メンバー） */
export async function GET() {
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const [sheetsRes, choicesRes, responsesRes] = await Promise.all([
    supabase
      .from('attendance_sheets')
      .select('id, source_hash, title, fetched_at, created_at')
      .eq('org_id', session.orgId)
      .order('created_at', { ascending: false }),
    supabase.from('attendance_choices').select('sheet_id, date').eq('org_id', session.orgId),
    supabase.from('attendance_responses').select('sheet_id, player_id').eq('org_id', session.orgId),
  ]);
  const error = sheetsRes.error ?? choicesRes.error ?? responsesRes.error;
  if (error) return serverError(error);

  const summaries: AttendanceSheetSummary[] = (sheetsRes.data ?? []).map((sheet) => {
    const choices = (choicesRes.data ?? []).filter((c) => c.sheet_id === sheet.id);
    const dates = choices.map((c) => c.date).filter((d): d is string => d !== null).sort();
    const responses = (responsesRes.data ?? []).filter((r) => r.sheet_id === sheet.id);
    return {
      id: sheet.id,
      title: sheet.title,
      sourceUrl: chouseisanSheetUrl(sheet.source_hash),
      fetchedAt: sheet.fetched_at,
      firstDate: dates[0] ?? null,
      lastDate: dates[dates.length - 1] ?? null,
      choiceCount: choices.length,
      respondentCount: responses.length,
      unmatchedCount: responses.filter((r) => r.player_id === null).length,
    };
  });

  // 練習の新しい月を上にする（日付の無い出欠表は最後．同じなら新しく登録した順）
  summaries.sort((a, b) => (b.lastDate ?? '').localeCompare(a.lastDate ?? ''));
  return NextResponse.json(summaries);
}

/**
 * 調整さんの出欠表を登録して取り込む（master 以上）．
 * ボディ: { url: string }（https://chouseisan.com/s?h=<32 桁の 16 進>）
 * 取り込みに失敗したときは登録しない
 */
export async function POST(request: NextRequest) {
  const auth = await authenticate(ORG_SETTINGS_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session, audit } = auth;

  const body = await request.json().catch(() => null);
  const hash = parseChouseisanUrl(body?.url);
  if (!hash) {
    return NextResponse.json({ error: ATTENDANCE_MESSAGES.invalidUrl }, { status: 400 });
  }

  const { data: existing, error: existingError } = await supabase
    .from('attendance_sheets')
    .select('source_hash')
    .eq('org_id', session.orgId);
  if (existingError) return serverError(existingError);
  if (existing.some((s) => s.source_hash === hash)) {
    return NextResponse.json({ error: ATTENDANCE_MESSAGES.duplicate }, { status: 409 });
  }
  if (existing.length >= ATTENDANCE_SHEETS_MAX) {
    return NextResponse.json({ error: ATTENDANCE_MESSAGES.tooMany }, { status: 400 });
  }

  // 読み取れない URL を登録しないよう，先に取得して読み取る
  const registeredAt = new Date().toISOString();
  const loaded = await loadChouseisanSheet(hash, jstDateKey(registeredAt));
  if (!loaded.ok) {
    return NextResponse.json({ error: loaded.message }, { status: loaded.status });
  }

  const { data: sheet, error: insertError } = await supabase
    .from('attendance_sheets')
    .insert({
      org_id: session.orgId,
      source_hash: hash,
      title: loaded.sheet.title,
      created_at: registeredAt,
      updated_by: session.userId,
    })
    .select('id')
    .single();
  if (insertError) {
    // 同時に同じ出欠表を登録した場合（一意制約違反）
    if (insertError.code === '23505') {
      return NextResponse.json({ error: ATTENDANCE_MESSAGES.duplicate }, { status: 409 });
    }
    return serverError(insertError);
  }

  const saveError = await saveAttendanceSnapshot(createAdminClient(audit), session.orgId, sheet.id, loaded.sheet);
  if (saveError) {
    // 候補・回答の無い出欠表を残さない（DB 関数の外で作った行のため，失敗時に取り消す）
    await supabase.from('attendance_sheets').delete().eq('id', sheet.id).eq('org_id', session.orgId);
    return serverError(saveError);
  }

  return NextResponse.json({ id: sheet.id }, { status: 201 });
}
