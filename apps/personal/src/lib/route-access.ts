import { RECORDS_API_PATH, ROUTES } from '@personal/constants/routes';

/**
 * 未ログインでもログイン画面へ送らないパス．
 * プライバシーポリシーはログインの前に読めるようにし，API はログイン画面の HTML ではなく 401 を自分で返す
 */
const PUBLIC_PATHS: readonly string[] = [
  ROUTES.login,
  ROUTES.authCallback,
  ROUTES.privacy,
  RECORDS_API_PATH,
];

/**
 * ログイン状態に応じて送る先を決める（送らないときは null）．
 * 送り先は固定のパスだけで，URL から戻り先を受け取らない（オープンリダイレクトを作らないため）
 */
export function redirectPathFor(pathname: string, isLoggedIn: boolean): string | null {
  if (!isLoggedIn) return PUBLIC_PATHS.includes(pathname) ? null : ROUTES.login;
  return pathname === ROUTES.login ? ROUTES.home : null;
}

/** パスの % の書き方が壊れていないか（壊れていると Next.js が画面を出せず，素の 500 になる） */
export function isDecodablePath(pathname: string): boolean {
  try {
    decodeURIComponent(pathname);
    return true;
  } catch {
    return false;
  }
}
