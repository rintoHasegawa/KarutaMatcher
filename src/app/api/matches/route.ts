import { NextRequest, NextResponse } from 'next/server';

import { createApiClient } from '@/lib/supabase/api';

// TODO: 認証・マルチテナント対応時に動的に取得する
const ORG_ID = 'c0000000-0000-0000-0000-000000000001';

/** 対戦履歴を取得する（日付・試合番号の降順） */
export async function GET(request: NextRequest) {
  const supabase = createApiClient();
  const { searchParams } = request.nextUrl;

  const dateFrom = searchParams.get('date_from');
  const dateTo = searchParams.get('date_to');

  let query = supabase
    .from('matches')
    .select('*')
    .eq('org_id', ORG_ID)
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
  const supabase = createApiClient();
  const body = await request.json();

  const { date, matchNo, pairs } = body;

  if (!date || typeof date !== 'string') {
    return NextResponse.json({ error: '日付は必須です' }, { status: 400 });
  }

  if (!matchNo || typeof matchNo !== 'number' || matchNo < 1) {
    return NextResponse.json({ error: '試合番号が不正です' }, { status: 400 });
  }

  if (!Array.isArray(pairs) || pairs.length === 0) {
    return NextResponse.json({ error: 'ペアデータは必須です' }, { status: 400 });
  }

  const inserts = pairs.map(
    (pair: { player1Id: string; player2Id: string; note?: string }) => ({
      org_id: ORG_ID,
      date,
      match_no: matchNo,
      player1_id: pair.player1Id,
      player2_id: pair.player2Id,
      note: pair.note ?? '',
    }),
  );

  const { data, error } = await supabase.from('matches').insert(inserts).select('*');

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(data, { status: 201 });
}
