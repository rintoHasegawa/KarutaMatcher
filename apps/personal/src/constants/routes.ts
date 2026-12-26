/** 個人アプリの画面のパス */
export const ROUTES = {
  home: '/',
  trend: '/trend',
  history: '/history',
  opponents: '/opponents',
  settings: '/settings',
  login: '/login',
  authCallback: '/auth/callback',
  privacy: '/privacy',
} as const;

/** 自分の記録を返す API のパス */
export const RECORDS_API_PATH = '/api/records';

/** ログインに失敗してログイン画面へ戻すときのパス */
export const LOGIN_ERROR_PATH = `${ROUTES.login}?error=auth`;

/** 読み込み済みの記録だけで表示できる画面（相手ごとの画面は配下のパス） */
const SCREEN_PATHS: readonly string[] = [
  ROUTES.home,
  ROUTES.trend,
  ROUTES.history,
  ROUTES.opponents,
  ROUTES.settings,
];

/** 相手ごとの画面のパスから相手の ID を取り出す（それ以外のパスは null．壊れた文字は空の ID にする） */
export function opponentIdOf(pathname: string): string | null {
  const match = /^\/opponents\/([^/]+)$/.exec(pathname);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return '';
  }
}

/** 通信せずに切り替えられる画面のパスか */
export function isScreenPath(pathname: string): boolean {
  return SCREEN_PATHS.includes(pathname) || opponentIdOf(pathname) !== null;
}

/** 相手ごとの画面のパス */
export function opponentPath(opponentId: string): string {
  return `${ROUTES.opponents}/${encodeURIComponent(opponentId)}`;
}
