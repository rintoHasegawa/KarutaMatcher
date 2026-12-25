import { NextRequest, NextResponse } from 'next/server';

import {
  ATTENDANCE_MESSAGES,
  ATTENDANCE_SHEETS_MAX,
  ATTENDANCE_SOURCE,
  type AttendanceSource,
} from '@/constants/attendance';
import { attendanceRpcErrorResponse } from '@/lib/api/attendance-error';
import { authenticate, type AuthResult } from '@/lib/auth/authenticate';
import { serverError } from '@/lib/api/response';
import { generateAnswerToken, hashAnswerToken } from '@/lib/attendance/answer-token';
import { ORG_SETTINGS_ROLES } from '@/lib/auth/session';
import { chouseisanSheetUrl, parseChouseisanUrl } from '@/lib/chouseisan/url';
import { createAdminClient } from '@/lib/supabase/admin';
import { loadChouseisanSheet, saveAttendanceSnapshot } from '@/lib/supabase/attendance';
import { saveAppAttendanceChoices } from '@/lib/supabase/attendance-app';
import { fetchAllRows } from '@/lib/supabase/query';
import type { AttendanceSheetSummary } from '@/types/attendance';
import { parseAppSheetInput } from '@/utils/attendance-choice';
import { jstDateKey } from '@/utils/jst-time';

/** 出欠表の一覧（候補の日付の新しい順．閲覧はかるた会の全メンバー） */
export async function GET() {
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const [sheetsRes, choicesRes, responsesRes] = await Promise.all([
    supabase
      .from('attendance_sheets')
      .select('id, source, source_hash, title, fetched_at, created_at')
      .eq('org_id', session.orgId)
      .order('created_at', { ascending: false }),
    // 会の全出欠表の分をまとめて読むため，1 回の取得の上限を超えうる
    fetchAllRows(() =>
      supabase.from('attendance_choices').select('id, sheet_id, date', { count: 'exact' }).eq('org_id', session.orgId),
    ),
    fetchAllRows(() =>
      supabase
        .from('attendance_responses')
        .select('id, sheet_id, player_id', { count: 'exact' })
        .eq('org_id', session.orgId),
    ),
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
      source: sheet.source as AttendanceSource,
      sourceUrl: sheet.source_hash ? chouseisanSheetUrl(sheet.source_hash) : null,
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
 * 出欠表を登録する（master 以上）．
 * - 調整さん: { url: string }（https://chouseisan.com/s?h=<32 桁の 16 進>）．取り込みに失敗したときは登録しない
 * - アプリ（Issue #274）: { source: 'app', title, choices: [{ date, timeLabel? }] }．回答用 URL も発行する
 */
export async function POST(request: NextRequest) {
  const auth = await authenticate(ORG_SETTINGS_ROLES);
  if (auth instanceof NextResponse) return auth;

  const body = await request.json().catch(() => null);
  if (body?.source === ATTENDANCE_SOURCE.APP) return createAppSheet(auth, body);
  return registerChouseisanSheet(auth, body);
}

/**
 * 登録の途中で失敗した出欠表を取り消す（候補・回答・回答用 URL の無い出欠表を残さない．DB 関数の外で作った行のため）．
 * 取り消しにも失敗したら，残った出欠表をログに残す
 */
async function rollbackSheet({ supabase, session }: AuthResult, sheetId: string): Promise<void> {
  const { error } = await supabase.from('attendance_sheets').delete().eq('id', sheetId).eq('org_id', session.orgId);
  if (error) console.error('Failed to delete the attendance sheet on rollback:', sheetId, error);
}

/** 調整さんの出欠表を登録して取り込む */
async function registerChouseisanSheet(auth: AuthResult, body: { url?: unknown } | null) {
  const { supabase, session, audit } = auth;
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
    await rollbackSheet(auth, sheet.id);
    return serverError(saveError);
  }

  return NextResponse.json({ id: sheet.id }, { status: 201 });
}

/** アプリの出欠表を作り，候補を保存して回答用 URL を発行する */
async function createAppSheet(auth: AuthResult, body: unknown) {
  const { supabase, session, audit } = auth;
  const parsed = parseAppSheetInput(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.message }, { status: 400 });
  const { title, choices } = parsed.value;
  if (choices.some((c) => c.id !== null)) {
    return NextResponse.json({ error: ATTENDANCE_MESSAGES.invalidChoice }, { status: 400 });
  }

  const { count, error: countError } = await supabase
    .from('attendance_sheets')
    .select('id', { count: 'exact', head: true })
    .eq('org_id', session.orgId);
  if (countError) return serverError(countError);
  if ((count ?? 0) >= ATTENDANCE_SHEETS_MAX) {
    return NextResponse.json({ error: ATTENDANCE_MESSAGES.tooMany }, { status: 400 });
  }

  const { data: sheet, error: insertError } = await supabase
    .from('attendance_sheets')
    .insert({
      org_id: session.orgId,
      source: ATTENDANCE_SOURCE.APP,
      source_hash: null,
      title,
      updated_by: session.userId,
    })
    .select('id')
    .single();
  if (insertError) return serverError(insertError);

  const saveError = await saveAppAttendanceChoices(createAdminClient(audit), session.orgId, sheet.id, title, choices);
  if (saveError) {
    await rollbackSheet(auth, sheet.id);
    return attendanceRpcErrorResponse(saveError);
  }

  const token = generateAnswerToken();
  const { error: linkError } = await supabase.from('attendance_answer_links').insert({
    sheet_id: sheet.id,
    org_id: session.orgId,
    token,
    token_hash: hashAnswerToken(token),
    created_by: session.userId,
  });
  if (linkError) {
    await rollbackSheet(auth, sheet.id);
    return serverError(linkError);
  }

  return NextResponse.json({ id: sheet.id }, { status: 201 });
}
