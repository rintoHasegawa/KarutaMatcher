import { isAuthRetryableFetchError, type SupabaseClient, type User } from '@supabase/supabase-js';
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

/** ログインの確認の結果．unavailable は，認証サーバーにつながらず確かめられなかったとき */
export type LoginState =
  | { status: 'signed-in'; user: User }
  | { status: 'signed-out' }
  | { status: 'unavailable' };

/**
 * アプリの画面・API にログインしているかを確かめる（Cookie のセッション）。
 * 「未ログイン」と「確かめられない」を分けて扱う必要が無ければ getLoginUser を使う。
 *
 * AI 連携（OAuth）のトークンも Supabase Auth では有効な利用者のトークンのため，getUser だけで判定すると，
 * Cookie に入れるだけでアプリの API をログイン済みとして呼べる。service role で書き込む API には RLS の
 * 「OAuth は書き込み不可」が効かず，読み取り専用の制限を抜けられるので，ここで拒否する。
 * トークンを読めない・解釈できないときも拒否する。
 */
export async function getLoginState(supabase: SupabaseClient<Database>): Promise<LoginState> {
  // getSession の中身は Cookie の値そのままで信用できない．取り出したトークンを getUser に渡して検証させ，
  // 検証したトークンとクレームを読むトークンを必ず同じにする（引数なしの getUser は内部で読み直す）
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;
  if (!accessToken) {
    // 期限の切れたトークンを更新できなかったとき
    return { status: isAuthRetryableFetchError(sessionError) ? 'unavailable' : 'signed-out' };
  }

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser(accessToken);
  if (isAuthRetryableFetchError(error)) return { status: 'unavailable' };
  if (error || !user) return { status: 'signed-out' };

  try {
    return isOAuthClientToken(accessToken)
      ? { status: 'signed-out' }
      : { status: 'signed-in', user };
  } catch (decodeError) {
    console.error('Failed to decode the access token:', decodeError);
    return { status: 'signed-out' };
  }
}

/**
 * アプリの画面・API にログインしている利用者を返す。未ログイン・確かめられないときは null。
 * アプリのログイン判定は必ずこれか getLoginState を使い，`auth.getUser()` を直接呼ばない。
 */
export async function getLoginUser(supabase: SupabaseClient<Database>): Promise<User | null> {
  const login = await getLoginState(supabase);
  return login.status === 'signed-in' ? login.user : null;
}
