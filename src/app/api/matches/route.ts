import { NextRequest, NextResponse } from 'next/server';

import { createApiClient } from '@/lib/supabase/api';
import { requireAuth, requireRole, WRITE_ROLES } from '@/lib/auth/session';


/** 対戦履歴を取得する（日付・試合番号の降順） */
export async function GET(request: NextRequest) {
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;

  const { searchParams } = request.nextUrl;

  const dateFrom = searchParams.get('date_from');
  const dateTo = searchParams.get('date_to');

  let query = supabase
    .from('matches')
    .select('*')
    .eq('org_id', session.orgId)
    .order('date', { ascending: false })
    .order('match_no', { ascending: false });

  if (dateFrom) {
    query = query.gte('date', dateFrom);
  }
  if (dateTo) {
    query = query.lte('date', dateTo);
  }

  const { data, error } = await query;

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(data);
}

/**
 * 対戦データを一括保存する
 * ボディ: { date: string, matchNo: number, pairs: { player1Id, player2Id, note }[] }
 */
export async function POST(request: NextRequest) {
  const supabase = await createApiClient();
  const session = await requireAuth(supabase);
  if (session instanceof NextResponse) return session;
  const roleError = requireRole(session, WRITE_ROLES);
  if (roleError) return roleError;

  const body = await request.json();

  const { date, matchNo, pairs, shiftExisting, restPlayerId } = body;

  if (!date || typeof date !== 'string') {
    return NextResponse.json({ error: '日付は必須です' }, { status: 400 });
  }

  if (!matchNo || typeof matchNo !== 'number' || matchNo < 1) {
    return NextResponse.json({ error: '試合番号が不正です' }, { status: 400 });
  }

  if (!Array.isArray(pairs) || pairs.length === 0) {
    return NextResponse.json({ error: 'ペアデータは必須です' }, { status: 400 });
  }

  // 指定された試合番号以降の既存レコードを +1 ずらす（途中挿入対応、明示的に要求された場合のみ）
  if (shiftExisting) {
    const { data: existing } = await supabase
      .from('matches')
      .select('match_no')
      .eq('org_id', session.orgId)
      .eq('date', date)
      .eq('match_no', matchNo)
      .limit(1);

    if (existing && existing.length > 0) {
      const { data: toShift } = await supabase
        .from('matches')
        .select('id, match_no')
        .eq('org_id', session.orgId)
        .eq('date', date)
        .gte('match_no', matchNo)
        .order('match_no', { ascending: false });

      if (toShift) {
        // 大きい番号から順に +1 する（ユニーク制約違反を防ぐ）
        const affectedNos = [...new Set(toShift.map((r) => r.match_no))].sort((a, b) => b - a);

        for (const row of toShift) {
          await supabase
            .from('matches')
            .update({ match_no: row.match_no + 1 })
            .eq('id', row.id);
        }

        // match_rests も連動して +1 ずらす
        for (const oldNo of affectedNos) {
          await supabase
            .from('match_rests')
            .update({ match_no: oldNo + 1 })
            .eq('org_id', session.orgId)
            .eq('date', date)
            .eq('match_no', oldNo);
        }
      }
    }
  }

  // player1Rank / player2Rank がペイロードに含まれない場合、サーバー側で取得する
  const playerIds = new Set<string>();
  for (const pair of pairs) {
    if (!pair.player1Rank) playerIds.add(pair.player1Id);
    if (!pair.player2Rank) playerIds.add(pair.player2Id);
  }

  let rankMap: Record<string, string> = {};
  if (playerIds.size > 0) {
    const { data: playerData } = await supabase
      .from('players')
      .select('id, rank')
      .in('id', [...playerIds]);
    if (playerData) {
      rankMap = Object.fromEntries(playerData.map((p) => [p.id, p.rank]));
    }
  }

  const inserts = pairs.map(
    (pair: { player1Id: string; player2Id: string; player1Rank?: string; player2Rank?: string; note?: string }) => ({
      org_id: session.orgId,
      date,
      match_no: matchNo,
      player1_id: pair.player1Id,
      player2_id: pair.player2Id,
      player1_rank: pair.player1Rank ?? rankMap[pair.player1Id] ?? 'F',
      player2_rank: pair.player2Rank ?? rankMap[pair.player2Id] ?? 'F',
      note: pair.note ?? '',
      updated_by: session.userId,
    }),
  );

  const { data, error } = await supabase.from('matches').insert(inserts).select('*');

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // 休み選手を記録
  if (restPlayerId && typeof restPlayerId === 'string') {
    await supabase.from('match_rests').insert({
      org_id: session.orgId,
      date,
      match_no: matchNo,
      player_id: restPlayerId,
      updated_by: session.userId,
    });
  }

  return NextResponse.json(data, { status: 201 });
}
