import { NextRequest, NextResponse } from 'next/server';

import { createApiClient } from '@/lib/supabase/api';

// TODO: 認証・マルチテナント対応時に動的に取得する
const ORG_ID = 'c0000000-0000-0000-0000-000000000001';

type RouteParams = { params: Promise<{ id: string }> };

/** 対戦結果を更新する（勝者・枚数差） */
export async function PUT(request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const supabase = createApiClient();
  const body = await request.json();

  const { winner_id, card_diff, note, player1_id, player2_id } = body;

  const updateData: Record<string, unknown> = {};
  if (winner_id !== undefined) updateData.winner_id = winner_id;
  if (card_diff !== undefined) updateData.card_diff = card_diff;
  if (note !== undefined) updateData.note = note;
  if (player1_id !== undefined) updateData.player1_id = player1_id;
  if (player2_id !== undefined) updateData.player2_id = player2_id;

  if (Object.keys(updateData).length === 0) {
    return NextResponse.json({ error: '更新するフィールドがありません' }, { status: 400 });
  }

  // 選手が変更された場合、対戦時の級もあわせて更新する
  const playerIdsToLookup: string[] = [];
  if (player1_id) playerIdsToLookup.push(player1_id);
  if (player2_id) playerIdsToLookup.push(player2_id);

  if (playerIdsToLookup.length > 0) {
    const { data: playerData } = await supabase
      .from('players')
      .select('id, rank')
      .in('id', playerIdsToLookup);
    if (playerData) {
      const rankMap = Object.fromEntries(playerData.map((p) => [p.id, p.rank]));
      if (player1_id && rankMap[player1_id]) updateData.player1_rank = rankMap[player1_id];
      if (player2_id && rankMap[player2_id]) updateData.player2_rank = rankMap[player2_id];
    }
  }

  const { data, error } = await supabase
    .from('matches')
    .update(updateData)
    .eq('id', id)
    .eq('org_id', ORG_ID)
    .select('*')
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  if (!data) {
    return NextResponse.json({ error: '対戦データが見つかりません' }, { status: 404 });
  }

  return NextResponse.json(data);
}

/** 対戦データを削除する */
export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const supabase = createApiClient();

  const { error } = await supabase
    .from('matches')
    .delete()
    .eq('id', id)
    .eq('org_id', ORG_ID);

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
