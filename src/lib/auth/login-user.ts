import type { SupabaseClient, User } from '@supabase/supabase-js';
import { decodeJwt } from 'jose';

import type { Database } from '@/types/database';

/**
 * AI クライアント（OAuth）に発行されたトークンか．
 * 条件は DB の public.is_oauth_client_request()（client_id が空でない）と揃える
 * @throws JWT として解釈できないとき
 */
function isOAuthClientToken(accessToken: string): boolean {
  return (decodeJwt(accessToken).client_id ?? '') !== '';
}

/**
 * アプリの画面・API にログインしている利用者を返す（Cookie のセッション）。未ログインなら null。
 * アプリのログイン判定は必ずこれを使い，`auth.getUser()` を直接呼ばない。
 *
 * AI 連携（OAuth）のトークンも Supabase Auth では有効な利用者のトークンのため，getUser だけで判定すると，
 * Cookie に入れるだけでアプリの API をログイン済みとして呼べる。service role で書き込む API には RLS の
 * 「OAuth は書き込み不可」が効かず，読み取り専用の制限を抜けられるので，ここで拒否する。
 * トークンを読めない・解釈できないときも拒否する。
 */
export async function getLoginUser(supabase: SupabaseClient<Database>): Promise<User | null> {
  // getSession の中身は Cookie の値そのままで信用できない．取り出したトークンを getUser に渡して検証させ，
  // 検証したトークンとクレームを読むトークンを必ず同じにする（引数なしの getUser は内部で読み直す）
  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) return null;

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser(accessToken);
  if (error || !user) return null;

  try {
    return isOAuthClientToken(accessToken) ? null : user;
  } catch (decodeError) {
    console.error('Failed to decode the access token:', decodeError);
    return null;
  }
}
