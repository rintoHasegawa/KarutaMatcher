import { NextResponse } from 'next/server';

import { serverError } from '@/lib/api/response';
import { authenticate } from '@/lib/auth/authenticate';
import { resolveMemberNames } from '@/lib/supabase/member';

/**
 * かるた会のメンバーの名前（{ [利用者 ID]: 名前 }）を返す（全メンバー）。
 * 在席表示で，受け取った利用者 ID を名前にするために使う．
 * メールアドレス・権限を含む一覧（GET /api/members）は master 以上に限るため，別の API にしている。
 */
export async function GET() {
  const auth = await authenticate();
  if (auth instanceof NextResponse) return auth;
  const { supabase, session } = auth;

  const { data, error } = await supabase
    .from('memberships')
    .select('user_id')
    .eq('org_id', session.orgId);

  if (error) {
    return serverError(error);
  }

  const names = await resolveMemberNames(
    supabase,
    session.orgId,
    data.map((m) => m.user_id),
  );
  return NextResponse.json(names);
}
