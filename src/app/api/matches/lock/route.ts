import { NextRequest, NextResponse } from 'next/server';

import { authenticate } from '@/lib/auth/authenticate';
import { INVALID_BODY_MESSAGE, isDateString, readJsonObject } from '@/lib/api/request-body';
import { serverError } from '@/lib/api/response';
import { WRITE_ROLES } from '@/lib/auth/session';

/** match_no 列（integer）の上限 */
const MAX_MATCH_NO = 2_147_483_647;

/** 試合グループのロック状態を切り替える */
export async function PUT(request: NextRequest) {
  const auth = await authenticate(WRITE_ROLES);
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  // 壊れた JSON は例外で 500 にせず，入力の誤りとして 400 を返す
  const body = await readJsonObject(request);
  if (!body) {
    return NextResponse.json({ error: INVALID_BODY_MESSAGE }, { status: 400 });
  }
  const { date, matchNo, isLocked } = body;

  // matchNo は POST /api/matches と同じく正の整数のみ受理する。
  // 0・負数・非整数を許すと .eq('match_no', ...) が何も一致せず、
  // 更新が空振りしたまま success を返す（誤成功）ため弾く。
  // 実在しない日付・integer の範囲外の番号は、DB に渡すと 500 になるため弾く。
  if (
    !isDateString(date) ||
    typeof matchNo !== 'number' ||
    !Number.isInteger(matchNo) ||
    matchNo < 1 ||
    matchNo > MAX_MATCH_NO ||
    typeof isLocked !== 'boolean'
  ) {
    return NextResponse.json({ error: 'パラメータが不正です' }, { status: 400 });
  }

  const { error } = await supabase
    .from('matches')
    .update({ is_locked: isLocked })
    .eq('org_id', session.orgId)
    .eq('date', date)
    .eq('match_no', matchNo);

  if (error) {
    return serverError(error);
  }

  return NextResponse.json({ success: true });
}
