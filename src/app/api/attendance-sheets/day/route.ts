import { NextRequest, NextResponse } from 'next/server';

import {
  ATTENDANCE_ANSWER,
  ATTENDANCE_AUTO_REFRESH_INTERVAL_MS,
  ATTENDANCE_FORCE_REFRESH_MIN_INTERVAL_MS,
  ATTENDANCE_SOURCE,
  type AttendanceAnswer,
  type AttendanceSource,
} from '@/constants/attendance';
import { authenticate } from '@/lib/auth/authenticate';
import { isDateString } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { WRITE_ROLES } from '@/lib/auth/session';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  attendanceResponseStatus,
  loadAttendanceNameMatcher,
  refreshAttendanceSheet,
} from '@/lib/supabase/attendance';
import { fetchAllRows } from '@/lib/supabase/query';
import type { AttendanceDay, AttendanceDaySheet, AttendanceDaySlot } from '@/types/attendance';

/** 同じ選手に複数の回答者が対応づいたときに採る回答の優先度（参加の意思が強い方を採る） */
const ANSWER_PRIORITY: Record<AttendanceAnswer, number> = {
  [ATTENDANCE_ANSWER.YES]: 3,
  [ATTENDANCE_ANSWER.MAYBE]: 2,
  [ATTENDANCE_ANSWER.NO]: 1,
  [ATTENDANCE_ANSWER.NONE]: 0,
};

/**
 * 対戦の日の出欠を返す（対戦決定の参加者選択で使う．editor 以上）．
 * ボディ: { date: 'YYYY-MM-DD', refresh?: 'auto' | 'force' | 'none' }
 *
 * その日の候補を含む出欠表を調整さんから取り込み直してから返す（アプリで作った出欠表は取り込み直さない）．
 * - auto（既定）: 直前（ATTENDANCE_AUTO_REFRESH_INTERVAL_MS 以内）に取り込んだ出欠表は取り直さない
 * - force: 取り直す（「最新を取り込む」ボタン）．ただし ATTENDANCE_FORCE_REFRESH_MIN_INTERVAL_MS 以内に
 *   取り込んだ出欠表は取り直さず，保存済みの内容を返す
 * - none: 取り直さない（アプリの出欠表だけの日の「読み直す」ボタン）
 * 調整さんにつながらない出欠表は，前回の取り込み内容と取得時刻を返す（refreshError に理由）．
 */
export async function POST(request: NextRequest) {
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session, audit } = auth;

  const body = await request.json().catch(() => null);
  const date: unknown = body?.date;
  const refresh: unknown = body?.refresh ?? 'auto';
  if (!isDateString(date)) {
    return NextResponse.json({ error: '日付が不正です' }, { status: 400 });
  }
  if (refresh !== 'auto' && refresh !== 'force' && refresh !== 'none') {
    return NextResponse.json({ error: '取り込みの指定が不正です' }, { status: 400 });
  }

  const { data: dayChoices, error: dayError } = await supabase
    .from('attendance_choices')
    .select('sheet_id')
    .eq('org_id', session.orgId)
    .eq('date', date);
  if (dayError) return serverError(dayError);
  const sheetIds = [...new Set((dayChoices ?? []).map((c) => c.sheet_id))];

  const empty: AttendanceDay = { date, slots: [], sheets: [] };
  if (sheetIds.length === 0) return NextResponse.json(empty);

  const { data: targets, error: targetsError } = await supabase
    .from('attendance_sheets')
    .select('id, source, source_hash, created_at, fetched_at')
    .eq('org_id', session.orgId)
    .in('id', sheetIds);
  if (targetsError) return serverError(targetsError);

  const refreshErrors = new Map<string, string>();
  if (refresh !== 'none') {
    const now = Date.now();
    // force でも直前に取り込んだ出欠表は取り直さない（連打・同時操作で調整さんへの取得が増えないように）
    const minInterval =
      refresh === 'force' ? ATTENDANCE_FORCE_REFRESH_MIN_INTERVAL_MS : ATTENDANCE_AUTO_REFRESH_INTERVAL_MS;
    const stale = (targets ?? [])
      .filter(
        (t): t is typeof t & { source_hash: string } =>
          t.source !== ATTENDANCE_SOURCE.APP && t.source_hash !== null,
      )
      // 取得日時が読めない(NaN)ときは取りこぼさないよう取りに行く（[id]/refresh と同じ向き）
      .filter((t) => !(now - Date.parse(t.fetched_at) < minInterval));
    if (stale.length > 0) {
      const admin = createAdminClient(audit);
      const results = await Promise.all(stale.map((t) => refreshAttendanceSheet(admin, session.orgId, t)));
      results.forEach((result, i) => {
        if (!result.ok) refreshErrors.set(stale[i].id, result.message);
      });
    }
  }

  // 取り込み直しで候補の日付が変わることがあるため，取り込んだ後の内容で組み立てる
  const [sheetsRes, choicesRes, responsesRes, matcherRes] = await Promise.all([
    supabase
      .from('attendance_sheets')
      .select('id, source, title, fetched_at')
      .eq('org_id', session.orgId)
      .in('id', sheetIds),
    supabase
      .from('attendance_choices')
      .select('id, sheet_id, position, label, time_label')
      .eq('org_id', session.orgId)
      .eq('date', date)
      .in('sheet_id', sheetIds)
      .order('position', { ascending: true }),
    // その日の候補を含む全出欠表の分をまとめて読むため，1 回の取得の上限を超えうる
    fetchAllRows(() =>
      supabase
        .from('attendance_responses')
        .select('id, sheet_id, position, name, answers, player_id', { count: 'exact' })
        .eq('org_id', session.orgId)
        .in('sheet_id', sheetIds),
    ),
    loadAttendanceNameMatcher(supabase, session.orgId),
  ]);
  const error = sheetsRes.error ?? choicesRes.error ?? responsesRes.error ?? matcherRes.error;
  if (error) return serverError(error);
  const { match } = matcherRes;

  const sheets = sheetsRes.data ?? [];
  // 全件取得は id の順で返るため，回答者の並び順に直す
  const responses = (responsesRes.data ?? []).sort((a, b) => a.position - b.position);
  const titleById = new Map(sheets.map((s) => [s.id, s.title]));

  const slots: AttendanceDaySlot[] = (choicesRes.data ?? []).map((choice) => {
    const answers: Record<string, AttendanceAnswer> = {};
    for (const r of responses) {
      if (r.sheet_id !== choice.sheet_id || !r.player_id) continue;
      const answer = (r.answers[choice.position] ?? ATTENDANCE_ANSWER.NONE) as AttendanceAnswer;
      const current = answers[r.player_id];
      if (current === undefined || ANSWER_PRIORITY[answer] > ANSWER_PRIORITY[current]) {
        answers[r.player_id] = answer;
      }
    }
    return {
      choiceId: choice.id,
      sheetId: choice.sheet_id,
      sheetTitle: titleById.get(choice.sheet_id) ?? '',
      label: choice.label,
      timeLabel: choice.time_label,
      answers,
    };
  });

  const daySheets: AttendanceDaySheet[] = sheets.map((s) => {
    const sheetResponses = responses.filter((r) => r.sheet_id === s.id);
    const namesWith = (status: 'unmatched' | 'ambiguous') =>
      sheetResponses.filter((r) => attendanceResponseStatus(r.player_id, r.name, match) === status).map((r) => r.name);
    return {
      id: s.id,
      title: s.title,
      source: s.source as AttendanceSource,
      fetchedAt: s.fetched_at,
      refreshError: refreshErrors.get(s.id) ?? null,
      unmatchedNames: namesWith('unmatched'),
      ambiguousNames: namesWith('ambiguous'),
    };
  });

  const result: AttendanceDay = { date, slots, sheets: daySheets };
  return NextResponse.json(result);
}
