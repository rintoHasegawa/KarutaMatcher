import { NextRequest, NextResponse } from 'next/server';

import {
  AUDIT_LATEST_CHUNK_SIZE,
  AUDIT_LATEST_MAX_IDS,
  AUDIT_LATEST_TABLES,
} from '@/constants/audit';
import { serverError } from '@/lib/api/response';
import { authenticate } from '@/lib/auth/authenticate';
import { asDataRecord } from '@/lib/supabase/audit-log';
import { resolveMemberNames } from '@/lib/supabase/member';
import { isUuid } from '@/utils/uuid';

/** 1 行の最終変更 */
type LatestChange = { userId: string | null; actorType: string; createdAt: string };

/**
 * 複数の行（選手・対戦）の最終変更（だれが・いつ）をまとめて返す（かるた会の全メンバー）。
 * 本文: { table: 'players' | 'matches', ids: string[] }．
 * 応答: { latest: { [行 ID]: { userId, actorType, createdAt } }, users: { [利用者 ID]: 表示名 } }。
 * 変更履歴が無い行（記録を始める前のデータ等）は latest に含めない。
 * 行ごとに問い合わせず，ID をまとめて新しい順に読み，行ごとに最初の 1 件を採る
 * （応答の行数上限に収まるよう ID を小分けにして並列に問い合わせる）。
 */
export async function POST(request: NextRequest) {
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const body = asDataRecord(await request.json().catch(() => null));
  const table = body?.table;
  const ids = body?.ids;
  if (
    typeof table !== 'string' ||
    !(AUDIT_LATEST_TABLES as readonly string[]).includes(table) ||
    !Array.isArray(ids) ||
    ids.length > AUDIT_LATEST_MAX_IDS ||
    !ids.every(isUuid)
  ) {
    return NextResponse.json({ error: '指定が不正です' }, { status: 400 });
  }

  const unique = [...new Set(ids)];
  const chunks: string[][] = [];
  for (let i = 0; i < unique.length; i += AUDIT_LATEST_CHUNK_SIZE) {
    chunks.push(unique.slice(i, i + AUDIT_LATEST_CHUNK_SIZE));
  }

  const results = await Promise.all(
    chunks.map((chunk) =>
      supabase
        .from('audit_logs')
        .select('record_id, user_id, actor_type, created_at, seq')
        .eq('org_id', session.orgId)
        .eq('table_name', table)
        .in('record_id', chunk)
        .order('seq', { ascending: false }),
    ),
  );

  const latest: Record<string, LatestChange> = {};
  for (const { data, error } of results) {
    if (error) {
      return serverError(error);
    }
    for (const row of data) {
      if (row.record_id in latest) continue;
      latest[row.record_id] = { userId: row.user_id, actorType: row.actor_type, createdAt: row.created_at };
    }
  }

  const userIds = [...new Set(Object.values(latest).flatMap((l) => (l.userId ? [l.userId] : [])))];
  const users = await resolveMemberNames(supabase, session.orgId, userIds);

  return NextResponse.json({ latest, users });
}
