import { OAUTH_SCOPE_DESCRIPTIONS } from '@/constants/mcp';

/**
 * 認可リクエスト ID の形（英数字・ハイフン・アンダースコアのみ）。
 * supabase-js は ID を Supabase Auth の URL のパスにそのまま埋め込むため，
 * `/`・`.` 等を含む値でパスを書き換えられないよう，問い合わせる前に弾く
 */
const AUTHORIZATION_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

/** 認可リクエスト ID として受け付けられる形か */
export function isValidAuthorizationId(value: unknown): value is string {
  return typeof value === 'string' && AUTHORIZATION_ID_PATTERN.test(value);
}

/**
 * 同意の決定（POST）が同じオリジンの画面から送られたか（CSRF 対策）。
 * Origin ヘッダーがあればリクエストのオリジンと一致を求める。
 * 無い（古いブラウザ等）ときは Sec-Fetch-Site が same-origin であることを求め，どちらも無ければ拒否する
 * @param headers - リクエストヘッダー
 * @param origin - リクエストのオリジン（`request.nextUrl.origin`）
 */
export function isSameOriginRequest(headers: Headers, origin: string): boolean {
  const requestOrigin = headers.get('origin');
  if (requestOrigin !== null) return requestOrigin === origin;
  return headers.get('sec-fetch-site') === 'same-origin';
}

/**
 * Supabase Auth が返した戻り先（AI クライアントの redirect URI に認可コード等を付けたもの）へ送ってよいか。
 * redirect URI は Supabase 側で登録済みのものに限られるが，javascript: 等のスキームには送らない
 */
export function isSafeRedirectUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const url = new URL(value);
    return !['javascript:', 'data:', 'vbscript:', 'file:'].includes(url.protocol);
  } catch {
    return false;
  }
}

/** 要求スコープ（空白区切り）を，同意画面に出す説明の一覧にする（知らないスコープは名前のまま出す） */
export function describeScopes(scope: string): { scope: string; description: string }[] {
  return scope
    .split(/\s+/)
    .filter(Boolean)
    .map((s) => ({ scope: s, description: OAUTH_SCOPE_DESCRIPTIONS[s] ?? s }));
}
