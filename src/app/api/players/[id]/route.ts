import { NextRequest, NextResponse } from 'next/server';

import { EDIT_CONFLICT_MESSAGES } from '@/constants/messages';
import { PLAYER_NAME_MAX_LENGTH, PLAYER_NAME_KANA_MAX_LENGTH } from '@/constants/player';
import { parseExpectedPlayer, updatePlayerIfUnchanged } from '@/lib/api/player-conflict';
import { INVALID_GUEST_MESSAGE, isRank, parseGuestOrgName } from '@/lib/api/player-validation';
import { INVALID_BODY_MESSAGE, readJsonObject } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { authenticate } from '@/lib/auth/authenticate';
import { WRITE_ROLES } from '@/lib/auth/session';
import { createAdminClient } from '@/lib/supabase/admin';
import { rematchAttendanceResponses } from '@/lib/supabase/attendance';
import { isOrgGradeOption } from '@/lib/supabase/organization';
import type { TablesUpdate } from '@/types/database';
import { isHiraganaOnly, toHiragana } from '@/utils/kana';
import { isUuid } from '@/utils/uuid';

type RouteParams = { params: Promise<{ id: string }> };

const NOT_FOUND_MESSAGE = '選手が見つかりません';

/** 選手を 1 件取得する */
export async function GET(_request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  // UUID の形でない ID は DB に問い合わせると 500 になるため、存在しない選手として 404
  if (!isUuid(id)) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  // RLS は所属するどのかるた会の選手も読めるため，x-org-id のかるた会で絞り込む。
  // 別の会の選手は存在を明かさないよう「見つからない」（404）として扱う
  const { data, error } = await supabase
    .from('players')
    .select('*, grade_options(label)')
    .eq('id', id)
    .eq('org_id', session.orgId)
    .is('deleted_at', null)
    .single();

  if (error) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  return NextResponse.json(data);
}

/**
 * 選手を更新する（名前・読みを変えたときは，変更前後の名前の出欠の回答を照合し直す）．
 * ボディに expected（編集を始めたときの値．項目名は更新する値と同じ）を付けると，そこから変えた項目だけを保存する．
 * その項目をほかの人が先に別の値で保存していたら，何も変えずに 409 { error, conflicts: { <項目>: 今の値 } } を返す
 */
export async function PATCH(request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session, audit } = auth;

  // UUID の形でない ID は DB に問い合わせると 500 になるため、存在しない選手として 404
  if (!isUuid(id)) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  // 壊れた JSON は例外で 500 にせず，入力の誤りとして 400 を返す
  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }

  const { name, nameKana: rawNameKana, rank, gradeOptionId, isGuest, isActive, guestOrgName, expected: rawExpected } = body;
  // 読みはひらがなで保存する．カタカナで送られてきた場合（古い画面・API の直接利用）はひらがなに直してから検証する
  const nameKana = typeof rawNameKana === 'string' ? toHiragana(rawNameKana.trim()) : rawNameKana;

  const expected = rawExpected === undefined ? null : parseExpectedPlayer(rawExpected);
  if (rawExpected !== undefined && !expected) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }

  if (name !== undefined && (typeof name !== 'string' || name.trim() === '')) {
    return NextResponse.json({ error: '名前は必須です' }, { status: 400 });
  }

  if (name !== undefined && typeof name === 'string' && name.trim().length > PLAYER_NAME_MAX_LENGTH) {
    return NextResponse.json({ error: `名前は${PLAYER_NAME_MAX_LENGTH}文字以内で入力してください` }, { status: 400 });
  }

  if (nameKana !== undefined && (typeof nameKana !== 'string' || nameKana === '')) {
    return NextResponse.json({ error: 'よみは必須です' }, { status: 400 });
  }

  if (nameKana !== undefined && typeof nameKana === 'string' && nameKana.length > PLAYER_NAME_KANA_MAX_LENGTH) {
    return NextResponse.json({ error: `よみは${PLAYER_NAME_KANA_MAX_LENGTH}文字以内で入力してください` }, { status: 400 });
  }

  if (nameKana !== undefined && typeof nameKana === 'string' && !isHiraganaOnly(nameKana)) {
    return NextResponse.json({ error: 'よみはひらがなで入力してください' }, { status: 400 });
  }

  if (rank !== undefined && !isRank(rank)) {
    return NextResponse.json({ error: '級が不正です' }, { status: 400 });
  }

  if (isActive !== undefined && typeof isActive !== 'boolean') {
    return NextResponse.json({ error: 'アクティブの指定が不正です' }, { status: 400 });
  }

  if (isGuest !== undefined && typeof isGuest !== 'boolean') {
    return NextResponse.json({ error: INVALID_GUEST_MESSAGE }, { status: 400 });
  }

  // 所属かるた会名は，ゲストにする更新か，ゲストを指定せず会名だけ変える更新のときに保存する
  // （ゲストでなくす更新では送られてきても捨てるため，形は問わない）
  const savesGuestOrgName = isGuest === true || (isGuest === undefined && guestOrgName !== undefined);
  const guestOrg = savesGuestOrgName ? parseGuestOrgName(guestOrgName) : { value: null };
  if ('error' in guestOrg) {
    return NextResponse.json({ error: guestOrg.error }, { status: 400 });
  }

  // 区分は null・空なら未設定に戻す。指定されていれば、この会のテンプレートの区分かを確かめる
  // （RLS は所属するどの会のテンプレートの区分も通すため）
  // UUID の形でない ID は DB に問い合わせると 500 になるため、ここで弾く
  if (gradeOptionId !== undefined && gradeOptionId !== null && gradeOptionId !== '' && !isUuid(gradeOptionId)) {
    return NextResponse.json({ error: '区分の指定が不正です' }, { status: 400 });
  }

  if (gradeOptionId) {
    const { owned, error: gradeError } = await isOrgGradeOption(supabase, session.orgId, gradeOptionId);

    if (gradeError) {
      return serverError(gradeError);
    }

    if (!owned) {
      return NextResponse.json({ error: '区分の指定が不正です' }, { status: 400 });
    }
  }

  const updateData: TablesUpdate<'players'> = { updated_by: session.userId };
  if (name !== undefined) updateData.name = name.trim();
  if (nameKana !== undefined) updateData.name_kana = nameKana;
  if (rank !== undefined) updateData.rank = rank;
  if (gradeOptionId !== undefined) updateData.grade_option_id = gradeOptionId || null;
  if (isActive !== undefined) updateData.is_active = isActive;
  if (isGuest !== undefined) updateData.is_guest = isGuest;
  if (isGuest !== undefined || guestOrgName !== undefined) updateData.guest_org_name = guestOrg.value;

  if (expected) {
    const result = await updatePlayerIfUnchanged(
      supabase,
      { orgId: session.orgId, playerId: id },
      updateData,
      expected,
    );
    switch (result.kind) {
      case 'error':
        return serverError(result.error);
      case 'not_found':
        return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
      case 'conflict':
        return NextResponse.json(
          { error: EDIT_CONFLICT_MESSAGES.changedByOthers, conflicts: result.conflicts },
          { status: 409 },
        );
      case 'unchanged':
        return NextResponse.json(result.data);
      case 'updated':
        if (result.data.name !== result.before.name || result.data.name_kana !== result.before.name_kana) {
          await rematchRenamedPlayer(audit, session.orgId, id, result.data, result.before);
        }
        return NextResponse.json(result.data);
    }
  }

  // 名前・読みを変えると出欠の照合が変わるため，変更前の名前を控えておく（照合し直しに使うだけで，読めなくても更新は進める）
  const renaming = name !== undefined || nameKana !== undefined;
  const { data: before } = renaming
    ? await supabase
        .from('players')
        .select('name, name_kana')
        .eq('id', id)
        .eq('org_id', session.orgId)
        .is('deleted_at', null)
        .maybeSingle()
    : { data: null };

  const { data, error } = await supabase
    .from('players')
    .update(updateData)
    .eq('id', id)
    .eq('org_id', session.orgId)
    .is('deleted_at', null)
    .select('*, grade_options(label)')
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: '更新に失敗しました' }, { status: 500 });
  }

  // 0 件（別の会の選手・存在しない・削除済み）は 404
  if (!data) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  if (renaming) await rematchRenamedPlayer(audit, session.orgId, id, data, before);

  return NextResponse.json(data);
}

type PlayerNames = { name: string; name_kana: string };

/** 名前・読みが変わった選手の，変更前後の名前の出欠の回答を照合し直す */
async function rematchRenamedPlayer(
  audit: Parameters<typeof createAdminClient>[0],
  orgId: string,
  playerId: string,
  after: PlayerNames,
  before: PlayerNames | null,
): Promise<void> {
  // 出欠の回答は master 以上しか書き換えられない（RLS）ため，選手を編集できるロールを確かめたうえで service role で書く
  const matchError = await rematchAttendanceResponses(
    createAdminClient(audit),
    orgId,
    [after.name, after.name_kana, ...(before ? [before.name, before.name_kana] : [])],
    playerId,
  );
  // 選手の更新は済んでいるため失敗にはしない（次の「最新を取り込む」で照合し直される）
  if (matchError) console.error('Failed to rematch attendance responses after updating player:', matchError);
}

/** 選手をソフトデリートする（この選手に当たっていた出欠の回答と，同じ名前の回答を照合し直す） */
export async function DELETE(_request: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session, audit } = auth;

  // UUID の形でない ID は DB に問い合わせると 500 になるため、存在しない選手として 404
  if (!isUuid(id)) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  const { data, error } = await supabase
    .from('players')
    .update({ deleted_at: new Date().toISOString(), updated_by: session.userId })
    .eq('id', id)
    .eq('org_id', session.orgId)
    .is('deleted_at', null)
    .select('id, name, name_kana');

  if (error) {
    return NextResponse.json({ error: '削除に失敗しました' }, { status: 500 });
  }

  // 0 件（別の会の選手・存在しない・削除済み）は 404
  if (!data || data.length === 0) {
    return NextResponse.json({ error: NOT_FOUND_MESSAGE }, { status: 404 });
  }

  // 削除した選手に当たっていた回答を外し，同じ名前の選手が 1 人に減ったならその選手に当てる
  // （出欠の回答は master 以上しか書き換えられない（RLS）ため，ロールを確かめたうえで service role で書く）
  const matchError = await rematchAttendanceResponses(
    createAdminClient(audit),
    session.orgId,
    [data[0].name, data[0].name_kana],
    id,
  );
  // 選手の削除は済んでいるため失敗にはしない（次の「最新を取り込む」で照合し直される）
  if (matchError) console.error('Failed to rematch attendance responses after deleting player:', matchError);

  return NextResponse.json({ success: true });
}
